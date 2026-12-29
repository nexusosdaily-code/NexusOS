// Disposable native failure control: activates and answers the real reply port,
// but the payload must not satisfy the probe's execution-evidence contract.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("message", event => {
  if (event.data === "fixture-ping") {
    event.source.postMessage("fixture-invalid-reply-sent");
    event.ports[0].postMessage("fixture-worker-not-executed");
  }
});
