// Subprocess-only fixture: replace browser acquisition, not the caller or its
// real loopback servers. Never launch a native browser or change host settings.
const fs = require("node:fs");
const http = require("node:http");
const { chromium } = require("playwright-core");

const record = event => fs.appendFileSync(process.env.WLS_CONTEXT_EVIDENCE, JSON.stringify(event) + "\n");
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

let browserClosed = false;
chromium.launch = async () => {
  record({ event: "launch", listening: servers.map(server => server.listening) });
  return {
    async newContext(options) {
      record({ event: "newContext", options });
      throw new Error("Synthetic verifier newContext rejection");
    },
    async close() {
      record({ event: "browserClose" });
      await new Promise(resolve => setImmediate(resolve));
      browserClosed = true;
      record({ event: "browserClosed" });
    },
  };
};
process.on("exit", code => record({
  event: "exit", code, browserClosed, listening: servers.map(server => server.listening),
}));
