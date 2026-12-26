import { executePythonModule, type ModuleRunOptions } from "@shared/wls-python-module-runtime";
// The worker has no interpreter bindings for fetch, sockets, imports or browser objects.
self.onmessage = (event: MessageEvent<{ source: string; options: ModuleRunOptions }>) => {
  try {
    const { source, options } = event.data;
    self.postMessage({ ok: true, result: executePythonModule(source, options) });
  } catch (error) {
    self.postMessage({ ok: false, error: (error as Error).message });
  } finally {
    self.close();
  }
};
