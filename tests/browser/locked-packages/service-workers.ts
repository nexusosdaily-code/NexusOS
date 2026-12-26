// Runs in a real page. No API shims, app imports, network probes or participant data.
export async function probeServiceWorker(input: "allow" | "block" | { mode: "block"; expectCspBlock: true }
  | { mode: "allow"; sentinel: { transport: "http" | "websocket"; url: string } }) {
  const mode = typeof input === "string" ? input : input.mode;
  const expectCspBlock = typeof input !== "string" && "expectCspBlock" in input && input.expectCspBlock;
  const sentinel = typeof input !== "string" && "sentinel" in input ? input.sentinel : undefined;
  if (!isSecureContext || !("serviceWorker" in navigator)) {
    throw new Error("Native service-worker prerequisites unavailable. Not a pass.");
  }
  const workers = navigator.serviceWorker;
  if ((await workers.getRegistrations()).length || workers.controller) {
    throw new Error("Disposable context must start without service workers");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onViolation: ((event: SecurityPolicyViolationEvent) => void) | undefined;
  const cspBlocked = expectCspBlock ? new Promise<void>(resolve => {
    // Array indirection avoids tsx's inferred-name helper in this serialized
    // native page callback (there is no __name helper in the browser).
    onViolation = [(event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective === "worker-src" &&
        event.blockedURI === new URL("/service-worker.js", location.href).href &&
        event.disposition === "enforce") resolve();
    }][0];
    document.addEventListener("securitypolicyviolation", onViolation);
  }) : undefined;
  try {
    return await Promise.race([
      (async () => {
        let registration: ServiceWorkerRegistration | undefined;
        let rejection: string | undefined;
        try {
          registration = await workers.register("/service-worker.js", { scope: "/" });
        } catch (error) {
          rejection = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        }
        if (mode === "allow") {
          if (!registration) throw new Error(`Positive registration failed: ${rejection}`);
          const ready = await workers.ready;
          if (!ready.active) throw new Error("Positive worker did not activate");
          // An executed message handler, not registration alone, proves native startup.
          const reply = await new Promise<unknown>(resolve => {
            const channel = new MessageChannel();
            channel.port1.onmessage = event => {
              channel.port1.close();
              resolve(event.data);
            };
            ready.active!.postMessage(sentinel ? { sentinel } : "fixture-ping", [channel.port2]);
          });
          const unsupported = sentinel?.transport === "websocket" && reply === "fixture-worker-websocket-unavailable";
          if (reply !== "fixture-worker-executed" && !unsupported) throw new Error("Invalid worker reply");
          const unregistered = await ready.unregister();
          if (!unregistered || (await workers.getRegistrations()).length || workers.controller) {
            throw new Error("Positive worker cleanup failed");
          }
          return { mode, outcome: "executed-and-unregistered", registrations: 0, controlled: false,
            ...(sentinel ? { sentinelSupported: !unsupported } : {}) };
        }
        // Chromium's Playwright block can resolve undefined instead of rejecting.
        // Neither fulfillment with a registration nor an active controller is safe.
        const registrations = (await workers.getRegistrations()).length;
        const controlled = workers.controller !== null;
        if (registration || registrations || controlled) {
          throw new Error("Service worker escaped the real package-check policy");
        }
        // Registration failure alone is insufficient for the CSP-only control:
        // require the native browser to attribute it to enforced worker-src.
        if (cspBlocked) {
          if (!rejection) throw new Error("CSP control did not reject registration");
          await cspBlocked;
        }
        return {
          mode, outcome: rejection ? `rejected:${rejection}` : "blocked-without-registration",
          registrations, controlled,
          ...(expectCspBlock ? { cspWorkerSrcBlocked: true } : {}),
        };
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Native service-worker probe timed out. Not a pass.")), 10_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onViolation) document.removeEventListener("securitypolicyviolation", onViolation);
  }
}
