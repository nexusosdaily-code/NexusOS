// Disposable native positive control: no fetch, cache, storage or application access.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("message", event => {
  if (event.data === "fixture-ping") event.ports[0].postMessage("fixture-worker-executed");
});
