import { Server } from "node:http";
import { Server as NativeServer } from "node:net";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";

const { listen, logger } = vi.hoisted(() => ({
  listen: vi.fn(),
  logger: { info: vi.fn(), error: vi.fn() },
}));

// Keep the real startup entry point, but never load database-backed routes,
// application jobs, or the real logger.
vi.mock("../artifacts/api-server/src/app", () => ({
  default: { listen },
}));
vi.mock("../artifacts/api-server/src/lib/logger", () => ({ logger }));

let nativeListenGuard: MockInstance<NativeServer["listen"]>;
const nativeListenError = new Error("Native Server.listen is forbidden in startup tests");

beforeEach(() => {
  // HTTP servers inherit this method. Throw before calling any native binding
  // code, so even a listener opened and closed within a test cannot escape.
  nativeListenGuard = vi.spyOn(NativeServer.prototype, "listen").mockImplementation(() => {
    throw nativeListenError;
  });
});

afterEach(() => {
  try {
    // Also catch attempts whose exception was swallowed by the code under test.
    expect(nativeListenGuard).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
    vi.resetModules();
  }
});

it("rejects a deliberate native listen attempt before binding", () => {
  const server = new Server();
  const onListening = vi.fn();

  try {
    expect(server.listening).toBe(false);
    expect(() => server.listen(0, "127.0.0.1", onListening)).toThrow(nativeListenError);
    expect(nativeListenGuard).toHaveBeenCalledExactlyOnceWith(0, "127.0.0.1", onListening);
    expect(nativeListenGuard.mock.contexts[0]).toBe(server);
    expect(server.listening).toBe(false);
    expect(server.address()).toBeNull();
    expect(onListening).not.toHaveBeenCalled();
    // Only this guard sensitivity check permits an intercepted attempt.
    // Clear its proven call so teardown still enforces zero unexpected calls.
    nativeListenGuard.mockClear();
  } finally {
    server.removeAllListeners();
  }
});

it.each([
  {
    label: "missing",
    port: undefined,
    error: "PORT environment variable is required but was not provided.",
  },
  {
    label: "empty",
    port: "",
    error: "PORT environment variable is required but was not provided.",
  },
  {
    label: "nonnumeric",
    port: "not-a-port",
    error: 'Invalid PORT value: "not-a-port"',
  },
  {
    label: "zero",
    port: "0",
    error: 'Invalid PORT value: "0"',
  },
  {
    label: "negative",
    port: "-1",
    error: 'Invalid PORT value: "-1"',
  },
  ...[
    { label: "spaces-only", port: "   " },
    { label: "tabs-only", port: "\t\t" },
    { label: "newlines-only", port: "\n\n" },
    { label: "mixed-whitespace-only", port: " \t\r\n " },
    { label: "fractional", port: "1.5" },
    { label: "fractional just below the upper limit", port: "65534.5" },
    { label: "positive infinity", port: "Infinity" },
    { label: "negative infinity", port: "-Infinity" },
    { label: "numeric overflow", port: "1e309" },
    { label: "above the upper limit", port: "65536" },
    { label: "far above the upper limit", port: "1000000" },
  ].map(({ label, port }) => ({
    label,
    port,
    error: `Invalid PORT value: "${port}"`,
  })),
])("rejects a $label PORT before listening", async ({ port, error }) => {
  vi.resetModules();
  vi.stubEnv("PORT", port);

  await expect(import("../artifacts/api-server/src/index")).rejects.toThrow(
    new Error(error),
  );

  expect(listen).not.toHaveBeenCalled();
  expect(logger.info).not.toHaveBeenCalled();
  expect(logger.error).not.toHaveBeenCalled();
  expect(nativeListenGuard).not.toHaveBeenCalled();
});

it.each([1, 65535])("accepts the valid boundary PORT %i", async (port) => {
  vi.resetModules();
  vi.stubEnv("PORT", String(port));
  const on = vi.fn();
  listen.mockReturnValue({ on });

  await import("../artifacts/api-server/src/index");

  expect(listen).toHaveBeenCalledExactlyOnceWith(port, expect.any(Function));
  expect(on).toHaveBeenCalledExactlyOnceWith("error", expect.any(Function));
  expect(logger.info).not.toHaveBeenCalled();
  expect(logger.error).not.toHaveBeenCalled();
});

it("preserves a synchronous listen exception without reporting startup success", async () => {
  vi.resetModules();
  vi.stubEnv("PORT", "43123");
  const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  const listenError = new Error("synthetic synchronous listen failure");
  listen.mockImplementation(() => {
    throw listenError;
  });

  // Identity also rules out a wrapped exception or a secondary .on access error.
  await expect(import("../artifacts/api-server/src/index")).rejects.toBe(listenError);

  expect(listen).toHaveBeenCalledExactlyOnceWith(43123, expect.any(Function));
  expect(logger.info).not.toHaveBeenCalled();
  expect(logger.error).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();
});

it("preserves an error-listener registration exception without reporting startup success", async () => {
  vi.resetModules();
  vi.stubEnv("PORT", "43123");
  const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  const registrationError = new Error("synthetic error-listener registration failure");
  const on = vi.fn(() => {
    throw registrationError;
  });
  listen.mockReturnValue({ on });

  await expect(import("../artifacts/api-server/src/index")).rejects.toBe(registrationError);

  expect(listen).toHaveBeenCalledExactlyOnceWith(43123, expect.any(Function));
  expect(on).toHaveBeenCalledExactlyOnceWith("error", expect.any(Function));
  expect(logger.info).not.toHaveBeenCalled();
  expect(logger.error).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();
});

it("logs startup success only after the listening callback runs", async () => {
  vi.resetModules();
  const port = 43123;
  vi.stubEnv("PORT", String(port));
  const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  const on = vi.fn();
  listen.mockReturnValue({ on });

  await import("../artifacts/api-server/src/index");

  expect(listen).toHaveBeenCalledExactlyOnceWith(port, expect.any(Function));
  const onListening = listen.mock.calls[0][1] as () => void;
  expect(on).toHaveBeenCalledExactlyOnceWith("error", expect.any(Function));
  expect(logger.info).not.toHaveBeenCalled();
  expect(logger.error).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();

  onListening();

  expect(logger.info).toHaveBeenCalledExactlyOnceWith({ port }, "Server listening");
  expect(logger.error).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();
});

it("preserves a success-logging exception without treating it as a bind failure", async () => {
  vi.resetModules();
  const port = 43123;
  vi.stubEnv("PORT", String(port));
  const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  const on = vi.fn();
  listen.mockReturnValue({ on });
  const loggingError = new Error("synthetic success-logging failure");
  logger.info.mockImplementation(() => {
    throw loggingError;
  });

  await import("../artifacts/api-server/src/index");

  expect(listen).toHaveBeenCalledExactlyOnceWith(port, expect.any(Function));
  const onListening = listen.mock.calls[0][1] as () => void;
  expect(on).toHaveBeenCalledExactlyOnceWith("error", expect.any(Function));
  expect(logger.info).not.toHaveBeenCalled();
  expect(logger.error).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();

  // Capture the callback's throw without losing the original exception identity.
  await expect(Promise.resolve().then(onListening)).rejects.toBe(loggingError);

  expect(logger.info).toHaveBeenCalledExactlyOnceWith({ port }, "Server listening");
  expect(logger.error).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();
});

it("preserves an immediate success-logging exception during startup import", async () => {
  vi.resetModules();
  const port = 43123;
  vi.stubEnv("PORT", String(port));
  const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  const on = vi.fn();
  const loggingError = new Error("synthetic immediate success-logging failure");
  logger.info.mockImplementation(() => {
    throw loggingError;
  });
  listen.mockImplementation((_port: number, onListening: () => void) => {
    onListening();
    return { on };
  });

  // The callback runs inside listen, before import or listener registration
  // can finish. Preserve its exact error rather than classifying it as a bind failure.
  await expect(import("../artifacts/api-server/src/index")).rejects.toBe(loggingError);

  expect(listen).toHaveBeenCalledExactlyOnceWith(port, expect.any(Function));
  expect(logger.info).toHaveBeenCalledExactlyOnceWith({ port }, "Server listening");
  expect(on).not.toHaveBeenCalled();
  expect(logger.error).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();
});

it("exits with status 1 even when logging an asynchronous bind error throws", async () => {
  vi.resetModules();
  vi.stubEnv("PORT", "43123");
  const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  const server = new Server();
  listen.mockReturnValue(server);
  const bindError = Object.assign(new Error("synthetic permission denied"), {
    code: "EACCES",
    syscall: "listen",
    port: 43123,
  });
  const loggingError = new Error("synthetic logger failure");
  logger.error.mockImplementation(() => {
    throw loggingError;
  });

  try {
    await import("../artifacts/api-server/src/index");

    expect(listen).toHaveBeenCalledExactlyOnceWith(43123, expect.any(Function));
    expect(server.listening).toBe(false);
    expect(logger.error).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    // Deliver the native event on a later turn, without ever binding a socket.
    // Catch inside the task so Vitest never receives an uncaught exception.
    await expect(new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        try {
          server.emit("error", bindError);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    })).rejects.toBe(bindError);

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      { err: bindError },
      "Error listening on port",
    );
    expect(logger.error.mock.calls[0][0].err).toBe(bindError);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(logger.error.mock.invocationCallOrder[0]).toBeLessThan(
      exit.mock.invocationCallOrder[0],
    );
    expect(logger.info).not.toHaveBeenCalled();
    expect(server.listening).toBe(false);
  } finally {
    server.removeAllListeners();
  }
});

it("exits with status 1 for an asynchronous plain server Error without an errno code", async () => {
  vi.resetModules();
  vi.stubEnv("PORT", "43123");
  const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  const server = new Server();
  listen.mockReturnValue(server);
  const serverError = new Error("synthetic unexpected server failure");

  try {
    await import("../artifacts/api-server/src/index");

    expect(listen).toHaveBeenCalledExactlyOnceWith(43123, expect.any(Function));
    expect(server.listening).toBe(false);
    expect(serverError).not.toHaveProperty("code");
    expect(logger.error).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    // Exercise the native error listener on a later turn, without binding.
    await new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        try {
          server.emit("error", serverError);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      { err: serverError },
      "Error listening on port",
    );
    expect(logger.error.mock.calls[0][0].err).toBe(serverError);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(logger.error.mock.invocationCallOrder[0]).toBeLessThan(
      exit.mock.invocationCallOrder[0],
    );
    expect(logger.info).not.toHaveBeenCalled();
    expect(server.listening).toBe(false);
  } finally {
    server.removeAllListeners();
  }
});

it("propagates the fatal exit sentinel even when logging the bind error throws", async () => {
  vi.resetModules();
  vi.stubEnv("PORT", "43123");
  const exitSentinel = new Error("synthetic non-returning exit");
  const exit = vi.spyOn(process, "exit").mockImplementation(() => {
    throw exitSentinel;
  });
  const server = new Server();
  listen.mockReturnValue(server);
  const bindError = new Error("synthetic bind failure");
  const loggingError = new Error("synthetic logger failure");
  logger.error.mockImplementation(() => {
    throw loggingError;
  });

  try {
    await import("../artifacts/api-server/src/index");

    expect(listen).toHaveBeenCalledExactlyOnceWith(43123, expect.any(Function));
    expect(server.listening).toBe(false);
    expect(exit).not.toHaveBeenCalled();

    // Catch the later native event's exception within the task, so the
    // sentinel reaches the assertion rather than Vitest's uncaught handler.
    await expect(new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        try {
          server.emit("error", bindError);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    })).rejects.toBe(exitSentinel);

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      { err: bindError },
      "Error listening on port",
    );
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(logger.error.mock.invocationCallOrder[0]).toBeLessThan(
      exit.mock.invocationCallOrder[0],
    );
    expect(logger.info).not.toHaveBeenCalled();
    expect(server.listening).toBe(false);
  } finally {
    server.removeAllListeners();
  }
});

it("propagates the fatal exit sentinel when logging the bind error succeeds", async () => {
  vi.resetModules();
  vi.stubEnv("PORT", "43123");
  const exitSentinel = new Error("synthetic non-returning exit");
  const exit = vi.spyOn(process, "exit").mockImplementation(() => {
    throw exitSentinel;
  });
  const server = new Server();
  listen.mockReturnValue(server);
  const bindError = new Error("synthetic bind failure");
  logger.error.mockImplementation(() => undefined);

  try {
    await import("../artifacts/api-server/src/index");

    expect(listen).toHaveBeenCalledExactlyOnceWith(43123, expect.any(Function));
    expect(server.listening).toBe(false);
    expect(logger.error).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    // Catch the later native event's exception within the task, so the
    // sentinel reaches the assertion rather than Vitest's uncaught handler.
    await expect(new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        try {
          server.emit("error", bindError);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    })).rejects.toBe(exitSentinel);

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      { err: bindError },
      "Error listening on port",
    );
    expect(logger.error.mock.calls[0][0].err).toBe(bindError);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(logger.error.mock.invocationCallOrder[0]).toBeLessThan(
      exit.mock.invocationCallOrder[0],
    );
    expect(logger.info).not.toHaveBeenCalled();
    expect(server.listening).toBe(false);
  } finally {
    server.removeAllListeners();
  }
});

it("logs the original HTTP bind error before requesting exit status 1", async () => {
  vi.resetModules();
  vi.stubEnv("PORT", "43123");
  const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  // A real HTTP server provides native error-event behavior without opening
  // a socket: only the mocked app.listen returns it.
  const server = new Server();
  listen.mockReturnValue(server);
  const bindError = Object.assign(new Error("synthetic address already in use"), {
    code: "EADDRINUSE",
    syscall: "listen",
    port: 43123,
  });

  try {
    await import("../artifacts/api-server/src/index");

    expect(listen).toHaveBeenCalledExactlyOnceWith(43123, expect.any(Function));
    expect(server.listening).toBe(false);
    expect(logger.error).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    server.emit("error", bindError);

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      { err: bindError },
      "Error listening on port",
    );
    expect(logger.error.mock.calls[0][0].err).toBe(bindError);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(logger.error.mock.invocationCallOrder[0]).toBeLessThan(
      exit.mock.invocationCallOrder[0],
    );
  } finally {
    server.removeAllListeners();
  }
});
