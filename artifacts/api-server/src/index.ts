import app from "./app";
import { logger } from "./lib/logger";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (!Number.isFinite(port) || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app
  .listen(port, () => {
    logger.info({ port }, "Server listening");
  })
  .on("error", (err: Error) => {
    try {
      logger.error({ err }, "Error listening on port");
    } catch {
      // Keep the bind failure, not a secondary logging failure, as context
      // if control escapes the fatal exit (for example in an isolated test).
      throw err;
    } finally {
      // A broken logger must never leave a server alive after a bind failure.
      process.exit(1);
    }
  });
