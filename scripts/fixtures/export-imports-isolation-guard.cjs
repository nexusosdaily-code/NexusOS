// Test-only capability tripwires, not a hostile-code/OS sandbox.
// Bootstrap reads only a synthetic fixture, before any checker code executes.
const fs = require("node:fs");
const cp = require("node:child_process");
const Module = require("node:module");
const { resolve, dirname } = require("node:path");
const { fileURLToPath } = require("node:url");
const input = JSON.parse(fs.readFileSync(process.env.EXPORT_IMPORTS_FIXTURE, "utf8"));
const write = fs.writeSync.bind(fs);
const nativeGit = cp.execFileSync;
const audit = event => write(3, JSON.stringify(event) + "\n");
const deny = operation => function () {
  audit({ violation: operation });
  throw new Error(`Export isolation denied: ${operation}`);
};
const block = (object, names, prefix) => {
  for (const name of names) {
    if (typeof object[name] === "function") object[name] = deny(`${prefix}.${name}`);
  }
};

// Preload the two parsing libraries, so no installed-package inspection is
// necessary after the guard starts. ESM still needs its own source bytes.
require("semver");
require("typescript");
// Node's ESM-to-CJS bridge lexes these entrypoints even when CJS cached them.
const readable = new Set([
  input.checker, input.runner, require.resolve("semver"), require.resolve("typescript"),
  // Exact checker implementation sources only, not arbitrary sibling files,
  // package metadata, credential paths or installed dependency trees.
  resolve(dirname(input.checker), "export-file-resolution.mjs"),
  resolve(dirname(input.checker), "check-export-subpaths.mjs"),
].map(path => resolve(path)));
function checkRead(path) {
  const normalized = path instanceof URL ? fileURLToPath(path) :
    typeof path === "string" || Buffer.isBuffer(path) ? resolve(String(path)) : null;
  if (!readable.has(normalized)) return deny("credential-or-ambient-file-read")();
}
let approvedSyncRead = 0;
const nativeReadSync = fs.readSync;
fs.readSync = function (...args) {
  if (!approvedSyncRead) return deny("fs.readSync")();
  return nativeReadSync(...args);
};
for (const object of [fs, fs.promises]) {
  for (const name of ["readFile", "readFileSync", "open", "openSync", "createReadStream"]) {
    if (typeof object[name] !== "function") continue;
    const original = object[name].bind(object);
    object[name] = function (path, ...args) {
      checkRead(path);
      if (name !== "readFileSync") return original(path, ...args);
      approvedSyncRead++;
      try { return original(path, ...args); }
      finally { approvedSyncRead--; }
    };
  }
}
// No alternative file-copy, descriptor, directory or metadata lookup path.
block(fs, ["read", "readv", "readvSync", "copyFile", "copyFileSync",
  "cp", "cpSync", "readdir", "readdirSync", "opendir", "opendirSync",
  "stat", "statSync", "lstat", "lstatSync", "access", "accessSync",
  "exists", "existsSync", "readlink", "readlinkSync"], "fs");
block(fs.promises, ["read", "copyFile", "cp", "readdir", "opendir", "stat", "lstat",
  "access", "readlink"], "fs.promises");
for (const protocol of ["http", "https"]) {
  block(require(`node:${protocol}`), ["request", "get"], protocol);
}
const net = require("node:net");
block(net, ["connect", "createConnection"], "net");
block(net.Socket.prototype, ["connect"], "net.Socket");
block(net.Server.prototype, ["listen"], "net.Server");
block(require("node:tls"), ["connect"], "tls");
block(require("node:dgram"), ["createSocket"], "dgram");
const dns = require("node:dns");
const dnsMethods = Object.keys(dns).filter(name =>
  name.startsWith("resolve") || ["lookup", "lookupService", "reverse"].includes(name));
for (const object of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  block(object, dnsMethods, "dns");
}
globalThis.fetch = deny("fetch");
if (globalThis.WebSocket) globalThis.WebSocket = deny("WebSocket");
block(cp, ["spawn", "spawnSync", "exec", "execSync", "execFile", "fork"], "child_process");
block(cp.ChildProcess.prototype, ["spawn"], "ChildProcess");
// Exact, ordered reads only: no extra git command, cwd, flags or environment.
let gitIndex = 0;
cp.execFileSync = (command, args, options) => {
  const expected = input.gitReads?.[gitIndex];
  if (command !== "git" || !expected || JSON.stringify(args) !== JSON.stringify(expected) ||
      options?.cwd !== input.cwd || options.encoding !== "utf8" ||
      options.maxBuffer !== 8 * 1024 * 1024 ||
      Object.keys(options).sort().join(",") !== "cwd,encoding,maxBuffer") {
    return deny("child_process.execFileSync")();
  }
  gitIndex++;
  audit({ git: args });
  return nativeGit(input.git, args, {
    ...options,
    env: {
      PATH: dirname(input.git), HOME: input.cwd, XDG_CONFIG_HOME: input.cwd,
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1",
    },
  });
};
block(require("node:worker_threads"), ["Worker"], "worker_threads");
block(Module, ["register", "registerHooks"], "module");
Module.syncBuiltinESMExports();
let drained = false;
process.on("beforeExit", () => { drained = true; });
process.on("exit", code => audit({ exit: code, drained, gitReads: gitIndex }));
audit({ ready: true });
module.exports = { input };
