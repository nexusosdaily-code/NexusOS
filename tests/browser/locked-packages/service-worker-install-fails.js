// Native failure fixture: installation executes but its lifetime promise rejects.
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    for (const client of await self.clients.matchAll({ includeUncontrolled: true })) {
      client.postMessage("fixture-install-rejected");
    }
    throw new Error("Synthetic worker installation failure");
  })());
});
