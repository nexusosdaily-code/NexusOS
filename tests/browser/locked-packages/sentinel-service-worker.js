// Synthetic sentinel sensitivity only. Never loaded by the real package runner.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("message", event => {
  event.waitUntil((async () => {
    const { transport, url } = event.data.sentinel;
    if (transport === "websocket") {
      if (typeof WebSocket === "undefined") {
        event.ports[0].postMessage("fixture-worker-websocket-unavailable");
        return;
      }
      // The sentinel destroys the upgrade socket. Wait for the native close
      // before replying, so accounting never depends on a sleep or a race.
      await new Promise(resolve => {
        const socket = new WebSocket(url);
        socket.onclose = resolve;
      });
    } else {
      await fetch(url, { mode: "no-cors", cache: "no-store" });
    }
    event.ports[0].postMessage("fixture-worker-executed");
  })());
});
