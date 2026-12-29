// Native failure fixture: activates and receives fixture-ping, but deliberately
// never answers its MessagePort. The separate client message is observation only.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("message", event => {
  if (event.data === "fixture-ping") event.source.postMessage("fixture-ping-received");
});
