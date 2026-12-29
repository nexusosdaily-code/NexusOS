// Subprocess-only observer: keep the real HTTP servers and cleanup methods.
const fs = require("node:fs");
const http = require("node:http");
const { syncBuiltinESMExports } = require("node:module");

const record = event => fs.appendFileSync(process.env.WLS_SETUP_EVIDENCE, JSON.stringify(event) + "\n");
const existsSync = fs.existsSync;
// Exercise the Nix setup branch even on hosts without Nix. No other path changes.
fs.existsSync = path => path === "/nix/store" || existsSync(path);
syncBuiltinESMExports();

const servers = [];
const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function (...args) {
  const id = servers.push(this) - 1;
  this.once("listening", () => record({ event: "listening", id, address: this.address() }));
  return listen.apply(this, args);
};
for (const method of ["close", "closeAllConnections"]) {
  const original = http.Server.prototype[method];
  http.Server.prototype[method] = function (...args) {
    record({ event: method, id: servers.indexOf(this) });
    return original.apply(this, args);
  };
}
process.on("exit", code => record({
  event: "exit", code, listening: servers.map(server => server.listening),
}));
