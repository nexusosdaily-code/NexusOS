// Fixture-only probe; executes normally in a worker, not through a debugger.
let blocked = false;
try { new Function("return 1")(); } catch { blocked = true; }
self.postMessage({ blocked });
