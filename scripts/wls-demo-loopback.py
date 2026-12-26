"""Enable only lo inside a fresh user/network namespace, then execute the fixture."""
import fcntl
import os
import socket
import struct
import sys

interfaces = {line.split(":")[0].strip() for line in open("/proc/net/dev") if ":" in line}
if not interfaces.issubset({"lo", "sit0"}) or "lo" not in interfaces:
    raise SystemExit("Refusing native test outside a loopback-only network namespace")
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as control:
    # Linux may create a dormant IP-in-IP pseudo-interface in new namespaces.
    # It must stay down; there is no physical interface, tunnel endpoint or route.
    if "sit0" in interfaces:
        flags = struct.unpack("16sh", fcntl.ioctl(control.fileno(), 0x8913, struct.pack("16sh", b"sit0", 0))[:18])[1]
        if flags & 1:
            raise SystemExit("Unexpected active tunnel interface")
    fcntl.ioctl(control.fileno(), 0x8914, struct.pack("16sh", b"lo", 0x49))
os.execv(sys.argv[1], sys.argv[1:])
