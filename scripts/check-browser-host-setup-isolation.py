"""Private mount namespace helper; never invoke to modify the managed host.

The managed store's current entries are read-only bind mounts in a disposable
directory. New outputs and copied registration state belong only to scratch.
No store deletion, garbage collection, or manufactured missing paths.
"""
import ctypes
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys

scratch, node = Path(sys.argv[1]), sys.argv[2]
assert os.getuid() == 0, "Must run inside an unprivileged user namespace"
assert os.readlink("/proc/self/ns/mnt") != sys.argv[3]
assert os.readlink("/proc/self/ns/user") != sys.argv[4]
libc = ctypes.CDLL(None, use_errno=True)
libc.mount.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_ulong, ctypes.c_void_p]
libc.mount.restype = ctypes.c_int
BIND, REMOUNT, RDONLY, REC, PRIVATE = 4096, 32, 1, 16384, 1 << 18


def mount(source, target, flags):
    a = os.fsencode(source) if source is not None else None
    if libc.mount(a, os.fsencode(target), None, flags, None):
        raise OSError(ctypes.get_errno(), "Disposable mount failed")


def readonly(source, target):
    mount(source, target, BIND)
    mount(None, target, BIND | REMOUNT | RDONLY)


# Refuse a different store configuration rather than guessing where it writes.
store = subprocess.check_output(["nix", "config", "show", "store"], text=True).strip()
assert store == (
    "local-overlay://?check-mount=false&lower-store=local?root%3D/mnt/nix-system"
    "%26read-only%3Dtrue&real=/nix/store&state=/nix/var/nix-local&upper-layer=/mnt/nix/store"
), "Unsupported managed store layout; no mounts or builds performed"
mount(None, "/", REC | PRIVATE)
original, clone, state = (scratch / part for part in ("original", "store", "state"))
for directory in (original, clone, state / "db"):
    directory.mkdir(parents=True)
readonly("/nix/store", original)
# The pinned lower-store URI already enforces read-only access. Do not remount
# that platform-owned tree (its mounts need not permit rebinding).
# Read-only SQLite backup captures consistent registration state, including WAL.
with sqlite3.connect("file:/nix/var/nix-local/db/db.sqlite?mode=ro", uri=True) as source:
    with sqlite3.connect(state / "db/db.sqlite") as target:
        source.backup(target)
shutil.copyfile("/nix/var/nix-local/db/schema", state / "db/schema")
(state / "disposable-browser-setup").write_text("isolated\n")
entries = list(original.iterdir())
for entry in entries:
    destination = clone / entry.name
    if entry.is_symlink():
        destination.symlink_to(os.readlink(entry))
    else:
        if entry.is_dir():
            destination.mkdir()
        else:
            destination.touch()
        readonly(entry, destination)
# Both paths named by the pinned store configuration must resolve to scratch.
mount(clone, "/nix/store", BIND | REC)
mount(clone, "/mnt/nix/store", BIND | REC)
mount(state, "/nix/var/nix-local", BIND)
for path in ("/nix/store", "/mnt/nix/store"):
    assert os.stat(path).st_ino == os.stat(clone).st_ino
    assert os.stat(path).st_dev == os.stat(clone).st_dev
assert Path("/nix/var/nix-local/disposable-browser-setup").read_text() == "isolated\n"
result = subprocess.run([node, "--import", "tsx", "scripts/check-browser-host-restoration.ts",
                         "--inside-disposable"], check=False)
sys.exit(result.returncode)
