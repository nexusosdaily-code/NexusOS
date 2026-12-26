import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import semver from "semver";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const storageRequire = createRequire(require.resolve("@google-cloud/storage"));

describe("fast-xml-parser GHSA-474x-hrwr-fgx4 regression", () => {
  it("keeps every locked parser patched and compatible with its storage caller", () => {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
    const callersRange = lock.packages["node_modules/@google-cloud/storage"].dependencies["fast-xml-parser"];
    const parsers = Object.entries(lock.packages).filter(([path]) =>
      path.endsWith("node_modules/fast-xml-parser"));
    expect(parsers.length).toBeGreaterThan(0);
    for (const [, entry] of parsers) {
      const { version } = entry as { version: string };
      expect(semver.satisfies(version, ">=5.12.0 <6")).toBe(true);
      expect(semver.satisfies(version, callersRange)).toBe(true);
      expect(semver.satisfies(version, manifest.overrides["fast-xml-parser"])).toBe(true);
    }
    expect(storageRequire.resolve("fast-xml-parser")).toBe(require.resolve("fast-xml-parser"));
  });

  for (const mode of ["import", "require"] as const) {
    it(`bounds unterminated stop-node scanning through ${mode}`, () => {
      // A separate, credential-free process bounds CPU/memory even if the
      // vulnerable scanner returns. Never import application startup or queues.
      const child = spawnSync(process.execPath, [
        "--max-old-space-size=96", "--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import { createRequire } from "node:module";
          const require = createRequire(import.meta.url);
          const { XMLParser } = ${mode === "import"
            ? 'await import("fast-xml-parser")'
            : 'createRequire(require.resolve("@google-cloud/storage"))("fast-xml-parser")'};
          const parser = new XMLParser({ stopNodes: ["*.script"] });
          for (const fragment of ["<a ", '<a x="']) {
            assert.throws(
              () => parser.parse("<root><script>" + fragment.repeat(100_000)),
              /Unexpected end of script/
            );
          }
          assert.deepEqual(
            parser.parse("<root><script>raw <a> &amp; text</script></root>"),
            { root: { script: "raw <a> &amp; text" } }
          );
          console.log("stop-node-regression-passed");
        `,
      ], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
        encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
      });
      expect(child.error).toBeUndefined();
      expect(child.signal).toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("stop-node-regression-passed");
    }, 10_000);

    it.each([
      { label: "one saved part smaller than a chunk", partCount: 1, finalChunkSize: 5 },
      { label: "one saved part exactly one chunk long", partCount: 1, finalChunkSize: 16 },
      { label: "two saved parts and a one-byte final chunk", partCount: 2, finalChunkSize: 1 },
      { label: "12 saved parts and a short final chunk", partCount: 12, finalChunkSize: 5 },
      { label: "12 saved parts and an exact chunk boundary", partCount: 12, finalChunkSize: 16 },
    ])(`completes a fully uploaded file with $label without resending parts through ${mode}`, ({ partCount, finalChunkSize }) => {
      // Exercise the real manager and XML helper with all chunks already saved.
      // No provider credentials, application startup, or funded queues are used.
      const child = spawnSync(process.execPath, [
        "--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
          import { createRequire } from "node:module";
          import { Socket } from "node:net";
          import { tmpdir } from "node:os";
          import { join } from "node:path";
          let networkAttempts = 0;
          const unexpectedNetwork = () => {
            networkAttempts++;
            throw new Error("Network access forbidden in fully uploaded fixture");
          };
          Socket.prototype.connect = unexpectedNetwork;
          globalThis.fetch = unexpectedNetwork;
          const require = createRequire(import.meta.url);
          const { Storage, TransferManager } = ${mode === "import"
            ? 'await import("@google-cloud/storage")'
            : 'require("@google-cloud/storage")'};
          const storage = new Storage({
            projectId: "xml-fixture", retryOptions: { autoRetry: false },
          });
          const directory = mkdtempSync(join(tmpdir(), "xml-parser-complete-fixture-"));
          try {
            const chunkSize = 16;
            const partNumbers = Array.from({ length: ${partCount} }, (_, i) => i + 1);
            const chunks = partNumbers.map(n =>
              Buffer.alloc(n === ${partCount} ? ${finalChunkSize} : chunkSize, n));
            const etag = n => '"' + "part-" + n + "&<>'" + '"';
            // Scrambled insertion order and double-digit numbers distinguish
            // numerical sorting from insertion order and lexicographic sorting.
            const savedOrder = ${partCount} === 1
              ? [1] : ${partCount} === 2
                ? [2, 1] : [12, 3, 10, 1, 8, 5, 11, 2, 9, 6, 4, 7];
            const partsMap = new Map(savedOrder.map(n => [n, etag(n)]));
            const savedEntries = [...partsMap];
            const requests = [];
            storage.authClient.request = async options => {
              requests.push(options);
              assert.equal(options.method, "POST", "completed parts must not be sent again");
              assert.ok(options.url.endsWith("?uploadId=fixture&id"),
                "only completion is allowed; no initiation or other requests");
              assert.equal(requests.length, 1, "completion must happen exactly once");
              // A literal oracle catches missing, duplicated, mispaired and
              // double-escaped ETags (and extra empty parts) without reusing
              // the SDK's XML builder.
              assert.equal(options.body,
                "<CompleteMultipartUpload>" +
                partNumbers.map(n => "<Part><PartNumber>" + n +
                  "</PartNumber><ETag>&quot;part-" + n +
                  "&amp;&lt;&gt;&apos;&quot;</ETag></Part>").join("") +
                "</CompleteMultipartUpload>");
              return { data: "completed" };
            };
            storage.authClient.getClient = unexpectedNetwork;
            const file = join(directory, "fixture.bin");
            writeFileSync(file, Buffer.concat(chunks));
            const manager = new TransferManager(storage.bucket("xml-fixture"));
            const result = await manager.uploadFileInChunks(file, {
              autoAbortFailure: false, chunkSizeBytes: chunkSize,
              uploadId: "fixture&id", partsMap,
            });
            assert.equal(result.data, "completed");
            assert.equal(requests.length, 1);
            assert.equal(requests.filter(r => r.method === "PUT").length, 0);
            assert.equal(requests.filter(r => r.url.endsWith("?uploads")).length, 0);
            assert.deepEqual([...partsMap], savedEntries, "saved parts must remain intact");
            assert.equal(networkAttempts, 0);
            console.log("fully-uploaded-regression-passed");
          } finally {
            rmSync(directory, { recursive: true, force: true });
          }
        `,
      ], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
        encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
      });
      expect(child.error).toBeUndefined();
      expect(child.signal).toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("fully-uploaded-regression-passed");
    }, 10_000);

    it.each([
      { label: "a missing source file", isDirectory: false, isSymlink: false, errorCode: "ENOENT" },
      { label: "an existing directory source", isDirectory: true, isSymlink: false, errorCode: "EISDIR" },
      { label: "a symbolic link to an existing directory", isDirectory: true, isSymlink: true, errorCode: "EISDIR" },
    ])(`rejects $label without losing saved upload progress through ${mode}`, ({ isDirectory, isSymlink, errorCode }) => {
      const child = spawnSync(process.execPath, [
        "--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import { existsSync, lstatSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
          import { createRequire } from "node:module";
          import { Socket } from "node:net";
          import { tmpdir } from "node:os";
          import { join } from "node:path";
          let networkAttempts = 0;
          const unexpectedNetwork = () => {
            networkAttempts++;
            throw new Error("Network access forbidden in invalid source fixture");
          };
          Socket.prototype.connect = unexpectedNetwork;
          globalThis.fetch = unexpectedNetwork;
          const require = createRequire(import.meta.url);
          const { Storage, TransferManager } = ${mode === "import"
            ? 'await import("@google-cloud/storage")'
            : 'require("@google-cloud/storage")'};
          const storage = new Storage({
            projectId: "xml-fixture", retryOptions: { autoRetry: false, maxRetries: 0 },
          });
          const requests = [];
          storage.authClient.request = async options => {
            requests.push({ method: options.method, url: options.url });
            throw new Error("Unexpected storage request in invalid source fixture");
          };
          storage.authClient.getClient = unexpectedNetwork;
          const directory = mkdtempSync(join(tmpdir(), "invalid-source-fixture-"));
          const link = join(directory, "directory-link");
          try {
            // Saved metadata must not substitute for opening the local source,
            // even when every part might already have been uploaded.
            ${isSymlink ? 'symlinkSync(directory, link, "dir");' : ""}
            const file = ${isSymlink ? "link" : isDirectory ? "directory" : 'join(directory, "nonexistent.bin")'};
            assert.equal(existsSync(file), ${isDirectory});
            ${isDirectory ? 'assert.equal(statSync(file).isDirectory(), true);' : ""}
            ${isSymlink ? 'assert.equal(lstatSync(file).isSymbolicLink(), true);' : ""}
            const partsMap = new Map([[1, '"saved-part-1&<>"']]);
            const savedEntries = [...partsMap];
            const options = {
              autoAbortFailure: false, chunkSizeBytes: 16,
              uploadId: "saved-upload-id", partsMap,
            };
            const manager = new TransferManager(storage.bucket("xml-fixture"));
            await assert.rejects(manager.uploadFileInChunks(file, options), error => {
              assert.ok(error instanceof Error);
              assert.match(error.message, /${errorCode}/);
              ${isDirectory
                ? 'assert.match(error.message, /read/, "error must come from reading the local directory");'
                : 'assert.ok(error.message.includes(file), "error must identify the missing local source");'}
              assert.equal(error.uploadId, "saved-upload-id");
              assert.deepEqual([...error.partsMap], savedEntries,
                "rejection must retain resumable part numbers and ETags");
              return true;
            });
            assert.equal(options.uploadId, "saved-upload-id");
            assert.strictEqual(options.partsMap, partsMap);
            assert.deepEqual([...partsMap], savedEntries, "caller saved progress must remain intact");
            // No initiation, PUT, completion or abort; transport errors are
            // deliberately distinct from the required local-file error.
            assert.deepEqual(requests, []);
            assert.equal(networkAttempts, 0);
            console.log("invalid-source-resume-rejection-passed");
          } finally {
            rmSync(link, { force: true });
            rmSync(directory, { recursive: true, force: true });
          }
        `,
      ], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
        encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
      });
      expect(child.error).toBeUndefined();
      expect(child.signal).toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("invalid-source-resume-rejection-passed");
    }, 10_000);

    it.each([
      { label: "cleanup disabled", autoAbortFailure: false },
      { label: "cleanup explicitly enabled but failing", autoAbortFailure: true },
      { label: "default cleanup failing", autoAbortFailure: undefined },
    ].flatMap(fixture => [
      { chunkLabel: "a short final chunk", finalChunkSize: 5 },
      { chunkLabel: "an exact chunk boundary", finalChunkSize: 16 },
    ].map(chunk => ({ ...fixture, ...chunk }))))(
      `rejects an unreadable regular file without losing progress then resumes after restoring access with $chunkLabel through ${mode} with $label`,
      ({ autoAbortFailure, finalChunkSize }) => {
      const child = spawnSync(process.execPath, [
        "--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
          import { createRequire } from "node:module";
          import { Socket } from "node:net";
          import { tmpdir } from "node:os";
          import { join } from "node:path";
          let networkAttempts = 0;
          const unexpectedNetwork = () => {
            networkAttempts++;
            throw new Error("Network access forbidden in unreadable source fixture");
          };
          Socket.prototype.connect = unexpectedNetwork;
          globalThis.fetch = unexpectedNetwork;
          const require = createRequire(import.meta.url);
          const { Storage, TransferManager } = ${mode === "import"
            ? 'await import("@google-cloud/storage")'
            : 'require("@google-cloud/storage")'};
          const storage = new Storage({
            projectId: "xml-fixture", retryOptions: { autoRetry: false, maxRetries: 0 },
          });
          const cleanupEnabled = ${autoAbortFailure !== false};
          const cleanupError = new Error("Synthetic unreadable-source abort failure");
          const requests = [];
          let accessRestored = false;
          const uploaded = new Map();
          const chunkSize = 16;
          const partNumbers = Array.from({ length: 5 }, (_, i) => i + 1);
          const chunks = partNumbers.map(n =>
            Buffer.alloc(n === 5 ? ${finalChunkSize} : chunkSize, n));
          const etag = n => '"' + "part-" + n + "&<>'" + '"';
          const partsMap = new Map([3, 1, 2].map(n => [n, etag(n)]));
          const savedEntries = [...partsMap];
          let completions = 0;
          storage.authClient.request = async options => {
            requests.push({ method: options.method, url: options.url });
            if (cleanupEnabled && options.method === "DELETE") {
              assert.equal(options.url,
                "https://xml-fixture.storage.googleapis.com/fixture.bin?uploadId=saved-upload-id");
              throw cleanupError;
            }
            assert.equal(accessRestored, true, "unreadable source must not send requests");
            if (options.method === "PUT") {
              const url = new URL(options.url);
              assert.equal(url.searchParams.get("uploadId"), "saved-upload-id");
              const n = Number(url.searchParams.get("partNumber"));
              assert.ok(n === 4 || n === 5, "saved parts must not be reuploaded");
              assert.equal(uploaded.has(n), false, "remaining parts must upload only once");
              assert.ok(Buffer.isBuffer(options.body));
              assert.deepEqual(options.body, chunks[n - 1], "part must contain exact remaining bytes");
              uploaded.set(n, Buffer.from(options.body));
              return { data: "", headers: { etag: etag(n) } };
            }
            if (options.method === "POST" && options.url.endsWith("?uploadId=saved-upload-id")) {
              completions++;
              assert.equal(completions, 1);
              assert.deepEqual([...uploaded.keys()].sort((a, b) => a - b), [4, 5]);
              assert.equal(options.body,
                "<CompleteMultipartUpload>" +
                partNumbers.map(n => "<Part><PartNumber>" + n +
                  "</PartNumber><ETag>&quot;part-" + n +
                  "&amp;&lt;&gt;&apos;&quot;</ETag></Part>").join("") +
                "</CompleteMultipartUpload>",
                "completion must preserve saved ETags and include remaining parts exactly once");
              return { data: "completed-after-access-restored" };
            }
            throw new Error("Unexpected storage request in unreadable source fixture");
          };
          storage.authClient.getClient = unexpectedNetwork;
          // chmod alone does not deny root. Drop privileges before creating the
          // fixture, so it remains owned by this process and can be cleaned up.
          // Unsupported privilege changes or readable files fail, never skip.
          assert.equal(typeof process.getuid, "function");
          if (process.getuid() === 0) {
            process.setgroups([]);
            process.setgid(65534);
            process.setuid(65534);
          }
          assert.notEqual(process.getuid(), 0);
          assert.notEqual(process.geteuid(), 0);
          const directory = mkdtempSync(join(tmpdir(), "unreadable-source-fixture-"));
          const file = join(directory, "fixture.bin");
          try {
            const source = Buffer.concat(chunks);
            writeFileSync(file, source);
            assert.deepEqual(readFileSync(file), source,
              "positive control must read the same existing file before chmod");
            chmodSync(file, 0);
            assert.equal(statSync(file).isFile(), true);
            assert.equal(statSync(file).mode & 0o777, 0);
            let permissionError;
            assert.throws(() => readFileSync(file), error => {
              assert.equal(error.code, "EACCES");
              assert.equal(error.syscall, "open");
              assert.equal(error.path, file);
              permissionError = error;
              return true;
            }, "the actual subprocess must lack read permission");
            const options = {
              ${autoAbortFailure === undefined ? "" : `autoAbortFailure: ${autoAbortFailure},`}
              chunkSizeBytes: chunkSize,
              uploadId: "saved-upload-id", partsMap,
            };
            assert.equal(Object.hasOwn(options, "autoAbortFailure"), ${autoAbortFailure !== undefined},
              "default cleanup must be exercised by omitting the option");
            const manager = new TransferManager(storage.bucket("xml-fixture"));
            let failure;
            await assert.rejects(manager.uploadFileInChunks(file, options), error => {
              assert.ok(error instanceof Error);
              assert.equal(error.constructor.name, "MultiPartUploadError");
              // Failed automatic cleanup must reject, not report success or
              // discard resume state; the native manager wraps the abort error.
              assert.equal(error.message, cleanupEnabled ? cleanupError.message : permissionError.message);
              assert.notStrictEqual(error, cleanupError, "native manager must wrap the transport error");
              assert.equal(error.uploadId, "saved-upload-id");
              assert.strictEqual(error.partsMap, partsMap);
              assert.deepEqual([...error.partsMap], savedEntries);
              failure = error;
              return true;
            });
            assert.equal(options.uploadId, "saved-upload-id");
            assert.strictEqual(options.partsMap, partsMap);
            assert.deepEqual([...partsMap], savedEntries, "caller saved progress must remain intact");
            assert.equal(statSync(file).isFile(), true);
            assert.equal(statSync(file).mode & 0o777, 0);
            // Exactly one failed abort when enabled; never initiate, upload a
            // part or complete. Disabled cleanup must still make no requests.
            assert.deepEqual(requests, cleanupEnabled ? [{
              method: "DELETE",
              url: "https://xml-fixture.storage.googleapis.com/fixture.bin?uploadId=saved-upload-id",
            }] : []);
            assert.equal(networkAttempts, 0);
            chmodSync(file, 0o600);
            assert.equal(statSync(file).isFile(), true);
            assert.deepEqual(readFileSync(file), source,
              "restoring permission must make the same unchanged file readable");
            accessRestored = true;
            const result = await manager.uploadFileInChunks(file, {
              autoAbortFailure: false, chunkSizeBytes: chunkSize,
              uploadId: failure.uploadId, partsMap: failure.partsMap,
            });
            assert.equal(result.data, "completed-after-access-restored");
            assert.equal(completions, 1);
            assert.equal(requests.length, cleanupEnabled ? 4 : 3,
              "only the initial failed cleanup, two remaining PUTs and completion are allowed");
            assert.equal(requests.filter(r => r.method === "PUT").length, 2);
            assert.equal(requests.filter(r => r.method === "DELETE").length, cleanupEnabled ? 1 : 0);
            assert.equal(requests.filter(r => r.url.endsWith("?uploads")).length, 0);
            assert.deepEqual(Buffer.concat([uploaded.get(4), uploaded.get(5)]),
              source.subarray(3 * chunkSize), "retry must send all and only the remaining bytes");
            for (const [n, savedEtag] of savedEntries) {
              assert.equal(failure.partsMap.get(n), savedEtag);
              assert.equal(partsMap.get(n), savedEtag, "saved ETags must never change");
            }
            assert.deepEqual([...failure.partsMap].sort((a, b) => a[0] - b[0]),
              partNumbers.map(n => [n, etag(n)]));
            assert.equal(networkAttempts, 0);
            console.log("unreadable-source-resume-recovery-passed");
          } finally {
            chmodSync(file, 0o600);
            rmSync(directory, { recursive: true, force: true });
          }
        `,
      ], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
        encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
      });
      expect(child.error).toBeUndefined();
      expect(child.signal).toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("unreadable-source-resume-recovery-passed");
    }, 10_000);

    it(`rejects failed completion of a fully saved single-part file without losing progress through ${mode}`, () => {
      // Use the native manager and completion helper; only transport is stubbed.
      // No credentials, application startup, or network access are available.
      const child = spawnSync(process.execPath, [
        "--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
          import { createRequire } from "node:module";
          import { Socket } from "node:net";
          import { tmpdir } from "node:os";
          import { join } from "node:path";
          let networkAttempts = 0;
          const unexpectedNetwork = () => {
            networkAttempts++;
            throw new Error("Network access forbidden in saved completion failure fixture");
          };
          Socket.prototype.connect = unexpectedNetwork;
          globalThis.fetch = unexpectedNetwork;
          const require = createRequire(import.meta.url);
          const { Storage, TransferManager } = ${mode === "import"
            ? 'await import("@google-cloud/storage")'
            : 'require("@google-cloud/storage")'};
          const storage = new Storage({
            projectId: "xml-fixture",
            retryOptions: { autoRetry: false, maxRetries: 0 },
          });
          const directory = mkdtempSync(join(tmpdir(), "xml-parser-saved-completion-failure-"));
          try {
            const partsMap = new Map([[1, '"saved-part&<>' + "'" + '"']]);
            const savedEntries = [...partsMap];
            const options = {
              autoAbortFailure: false, chunkSizeBytes: 16,
              uploadId: "saved-upload-id", partsMap,
            };
            const completionError = new Error("synthetic saved upload completion failure");
            const requests = [];
            storage.authClient.request = async request => {
              requests.push(request);
              assert.equal(request.method, "POST", "no PUT or DELETE is allowed");
              assert.ok(request.url.endsWith("?uploadId=saved-upload-id"),
                "only completion is allowed; no initiation or other requests");
              assert.equal(requests.length, 1, "completion must be attempted exactly once");
              assert.equal(request.body,
                "<CompleteMultipartUpload><Part><PartNumber>1</PartNumber>" +
                "<ETag>&quot;saved-part&amp;&lt;&gt;&apos;&quot;</ETag>" +
                "</Part></CompleteMultipartUpload>");
              throw completionError;
            };
            storage.authClient.getClient = unexpectedNetwork;
            const file = join(directory, "fixture.bin");
            writeFileSync(file, Buffer.from("saved"));
            const manager = new TransferManager(storage.bucket("xml-fixture"));
            await assert.rejects(
              manager.uploadFileInChunks(file, options),
              error => {
                // The native manager wraps transport errors with resumable state.
                assert.ok(error instanceof Error);
                assert.equal(error.message, completionError.message);
                assert.equal(error.uploadId, "saved-upload-id");
                assert.strictEqual(error.partsMap, partsMap);
                assert.deepEqual([...error.partsMap], savedEntries);
                return true;
              },
              "failed completion must never return a successful result",
            );
            assert.equal(requests.length, 1);
            assert.equal(requests.filter(r => r.url.endsWith("?uploads")).length, 0);
            assert.equal(requests.filter(r => r.method === "PUT").length, 0);
            assert.equal(requests.filter(r => r.method === "DELETE").length, 0);
            assert.equal(options.uploadId, "saved-upload-id");
            assert.strictEqual(options.partsMap, partsMap);
            assert.deepEqual([...partsMap], savedEntries, "saved parts must remain intact");
            assert.equal(networkAttempts, 0);
            console.log("saved-completion-failure-regression-passed");
          } finally {
            rmSync(directory, { recursive: true, force: true });
          }
        `,
      ], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
        encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
      });
      expect(child.error).toBeUndefined();
      expect(child.signal).toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("saved-completion-failure-regression-passed");
    }, 10_000);

    it.each([
      { label: "an empty file", fileSize: 0 },
      { label: "less than the first saved chunk", fileSize: 15 },
      { label: "exactly the first saved chunk", fileSize: 16 },
    ].flatMap(fixture => [false, true, undefined].map(autoAbortFailure => ({
      ...fixture, autoAbortFailure,
    }))))(`rejects shortened resume source with $label and preserves saved progress through ${mode} (autoAbortFailure=$autoAbortFailure)`, ({ fileSize, autoAbortFailure }) => {
      const child = spawnSync(process.execPath, [
        "--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
          import { createRequire } from "node:module";
          import { Socket } from "node:net";
          import { tmpdir } from "node:os";
          import { join } from "node:path";
          let networkAttempts = 0;
          const unexpectedNetwork = () => {
            networkAttempts++;
            throw new Error("Network access forbidden in shortened source fixture");
          };
          Socket.prototype.connect = unexpectedNetwork;
          globalThis.fetch = unexpectedNetwork;
          const require = createRequire(import.meta.url);
          const { Storage, TransferManager } = ${mode === "import"
            ? 'await import("@google-cloud/storage")'
            : 'require("@google-cloud/storage")'};
          const storage = new Storage({
            projectId: "xml-fixture", retryOptions: { autoRetry: false, maxRetries: 0 },
          });
          const requests = [];
          storage.authClient.request = async options => {
            requests.push({ method: options.method, url: options.url });
            // Let an unsafe completion resolve rather than disguising it as a
            // transport rejection. No real provider or credentials are used.
            assert.equal(options.method, "POST", "no parts or abort may be sent");
            assert.ok(options.url.endsWith("?uploadId=saved-upload-id"),
              "resume must not initiate a new upload");
            return { data: "unsafe-metadata-only-completion" };
          };
          storage.authClient.getClient = unexpectedNetwork;
          const directory = mkdtempSync(join(tmpdir(), "shortened-source-fixture-"));
          try {
            const file = join(directory, "shortened.bin");
            const chunkSize = 16;
            writeFileSync(file, Buffer.alloc(${fileSize}, 7));
            const partsMap = new Map([[2, '"saved-part-2&<>"'], [1, '"saved-part-1&<>"']]);
            const savedEntries = [...partsMap];
            // Two saved parts require at least 17 bytes, even allowing a
            // short final part. These files cannot represent valid completion.
            assert.ok(statSync(file).size <= (partsMap.size - 1) * chunkSize);
            const options = {
              ${autoAbortFailure === undefined ? "" : `autoAbortFailure: ${autoAbortFailure},`}
              chunkSizeBytes: chunkSize,
              uploadId: "saved-upload-id", partsMap,
            };
            const manager = new TransferManager(storage.bucket("xml-fixture"));
            await assert.rejects(manager.uploadFileInChunks(file, options), error => {
              assert.ok(error instanceof Error);
              assert.match(error.message, /short|size|offset|resume/i,
                "failure must explain inconsistent local source size");
              assert.equal(error.uploadId, "saved-upload-id");
              assert.deepEqual([...error.partsMap], savedEntries,
                "rejection must preserve saved part numbers and ETags");
              return true;
            }, "shortened source must fail explicitly, not complete from saved metadata");
            assert.equal(options.uploadId, "saved-upload-id");
            assert.strictEqual(options.partsMap, partsMap);
            assert.deepEqual([...partsMap], savedEntries);
            assert.deepEqual(requests, [], "no initiation, part, completion or abort is allowed");
            assert.equal(networkAttempts, 0);
            console.log("shortened-source-resume-rejection-passed");
          } finally {
            rmSync(directory, { recursive: true, force: true });
          }
        `,
      ], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
        encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
      });
      expect(child.error).toBeUndefined();
      expect(child.signal).toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("shortened-source-resume-rejection-passed");
    }, 10_000);

    it.each([
      { label: "a short final chunk", finalChunkSize: 5 },
      { label: "an exact chunk boundary", finalChunkSize: 16 },
    ])(`retries failed completion with every saved part intact and no reupload for $label through ${mode}`, ({ finalChunkSize }) => {
      // Keep both attempts in the real installed manager. Only the authenticated
      // transport is synthetic; the retry must use the error's recovery state.
      const child = spawnSync(process.execPath, [
        "--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
          import { createRequire } from "node:module";
          import { Socket } from "node:net";
          import { tmpdir } from "node:os";
          import { join } from "node:path";
          let networkAttempts = 0;
          const unexpectedNetwork = () => {
            networkAttempts++;
            throw new Error("Network access forbidden in completion retry fixture");
          };
          Socket.prototype.connect = unexpectedNetwork;
          globalThis.fetch = unexpectedNetwork;
          const require = createRequire(import.meta.url);
          const { Storage, TransferManager } = ${mode === "import"
            ? 'await import("@google-cloud/storage")'
            : 'require("@google-cloud/storage")'};
          const storage = new Storage({
            projectId: "xml-fixture",
            retryOptions: { autoRetry: false, maxRetries: 0 },
          });
          storage.authClient.getClient = unexpectedNetwork;
          const directory = mkdtempSync(join(tmpdir(), "xml-parser-completion-retry-"));
          try {
            const chunkSize = 16;
            const partNumbers = Array.from({ length: 12 }, (_, i) => i + 1);
            const chunks = partNumbers.map(n =>
              Buffer.alloc(n === 12 ? ${finalChunkSize} : chunkSize, n));
            const savedOrder = [12, 3, 10, 1, 8, 5, 11, 2, 9, 6, 4, 7];
            const partsMap = new Map(savedOrder.map(n =>
              [n, '"' + "part-" + n + "&<>'" + '"']));
            const savedEntries = [...partsMap];
            const uploadId = "completion-retry-fixture";
            const expectedBody = "<CompleteMultipartUpload>" +
              partNumbers.map(n => "<Part><PartNumber>" + n +
                "</PartNumber><ETag>&quot;part-" + n +
                "&amp;&lt;&gt;&apos;&quot;</ETag></Part>").join("") +
              "</CompleteMultipartUpload>";
            const requests = [];
            let successfulCompletions = 0;
            storage.authClient.request = async options => {
              requests.push({ method: options.method, url: options.url, body: options.body });
              assert.equal(options.method, "POST", "no PUT or abort is allowed");
              assert.ok(options.url.endsWith("?uploadId=" + uploadId),
                "only completion is allowed; no initiation or other requests");
              assert.equal(options.body, expectedBody,
                "each completion must contain every original ETag, numerically ordered");
              assert.ok(requests.length <= 2, "unexpected automatic or duplicate retry");
              if (requests.length === 1) {
                throw new Error("synthetic completion failure");
              }
              successfulCompletions++;
              return { data: "completed-after-retry" };
            };
            const file = join(directory, "fixture.bin");
            writeFileSync(file, Buffer.concat(chunks));
            const manager = new TransferManager(storage.bucket("xml-fixture"));
            const failure = await manager.uploadFileInChunks(file, {
              autoAbortFailure: false, chunkSizeBytes: chunkSize,
              uploadId, partsMap,
            }).then(() => {
              assert.fail("failed completion must reject, not report success");
            }, error => error);
            assert.ok(failure instanceof Error);
            assert.equal(failure.message, "synthetic completion failure");
            assert.equal(failure.uploadId, uploadId, "failure must preserve the upload ID");
            assert.ok(failure.partsMap instanceof Map, "failure must return resumable parts");
            assert.deepEqual([...failure.partsMap], savedEntries);
            assert.deepEqual([...partsMap], savedEntries);
            assert.equal(requests.length, 1, "failure must not initiate, retry or abort");
            assert.equal(successfulCompletions, 0);
            const result = await manager.uploadFileInChunks(file, {
              autoAbortFailure: false, chunkSizeBytes: chunkSize,
              uploadId: failure.uploadId, partsMap: failure.partsMap,
            });
            assert.equal(result.data, "completed-after-retry");
            assert.equal(requests.length, 2, "exactly two completion attempts are required");
            assert.equal(successfulCompletions, 1);
            assert.equal(requests.filter(r => r.method === "PUT").length, 0);
            assert.equal(requests.filter(r => r.method === "DELETE").length, 0);
            assert.equal(requests.filter(r => r.url.endsWith("?uploads")).length, 0);
            assert.deepEqual(requests[1], requests[0], "retry must resend only the same completion");
            assert.deepEqual([...failure.partsMap], savedEntries);
            assert.deepEqual([...partsMap], savedEntries, "saved ETags must never change");
            assert.equal(networkAttempts, 0);
            console.log("multipart-completion-retry-regression-passed");
          } finally {
            rmSync(directory, { recursive: true, force: true });
          }
        `,
      ], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
        encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
      });
      expect(child.error).toBeUndefined();
      expect(child.signal).toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("multipart-completion-retry-regression-passed");
    }, 10_000);

    it.each([
      { label: "one batch", concurrencyLimit: 12, maxQueueSize: 12 },
      { label: "multiple queued batches", concurrencyLimit: 3, maxQueueSize: 5 },
    ].flatMap(fixture => [false, true].map(resumed => ({ ...fixture, resumed }))))(
      `preserves numerically ordered multipart XML after out-of-order responses in $label through ${mode} (resumed=$resumed)`,
      ({ concurrencyLimit, maxQueueSize, resumed }) => {
      // Native entry points run without provider credentials or application
      // imports. Even an accidental escape from the auth stub cannot use TCP.
      const child = spawnSync(process.execPath, [
        "--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
          import { createRequire } from "node:module";
          import { Socket } from "node:net";
          import { tmpdir } from "node:os";
          import { join } from "node:path";
          import { setImmediate } from "node:timers/promises";
          let networkAttempts = 0;
          const unexpectedNetwork = () => {
            networkAttempts++;
            throw new Error("Network access forbidden in XML fixture");
          };
          Socket.prototype.connect = unexpectedNetwork;
          globalThis.fetch = unexpectedNetwork;
          const require = createRequire(import.meta.url);
          const { Storage, TransferManager } = ${mode === "import"
            ? 'await import("@google-cloud/storage")'
            : 'require("@google-cloud/storage")'};
          const storage = new Storage({
            projectId: "xml-fixture", retryOptions: { autoRetry: false },
          });
          const directory = mkdtempSync(join(tmpdir(), "xml-parser-fixture-"));
          try {
            const chunkSize = 16;
            const concurrencyLimit = ${concurrencyLimit};
            const maxQueueSize = ${maxQueueSize};
            // Include double-digit parts and a short final chunk. Every part
            // has distinct bytes and an ETag containing all XML metacharacters.
            const partNumbers = Array.from({ length: 12 }, (_, i) => i + 1);
            const chunks = partNumbers.map(n => Buffer.alloc(n === 12 ? 5 : chunkSize, n));
            const etag = n => '"' + "part-" + n + "&<>'" + '"';
            const escapedEtag = n => "&quot;part-" + n + "&amp;&lt;&gt;&apos;&quot;";
            // The saved prefix is contiguous but deliberately not inserted in
            // numerical order. Resume must retain it without uploading it again.
            const resumed = ${resumed};
            const existingParts = resumed ? [3, 1, 2] : [];
            const partsMap = new Map(existingParts.map(n => [n, etag(n)]));
            const remainingParts = partNumbers.filter(n => !partsMap.has(n));
            const pending = new Map();
            const started = [];
            const finished = [];
            const requests = [];
            let active = 0;
            let peakActive = 0;
            let completions = 0;
            const startWaiters = new Map();
            const batches = [];
            const expectedFinished = [];
            for (let i = 0; i < remainingParts.length; i += maxQueueSize) {
              const batch = remainingParts.slice(i, i + maxQueueSize);
              batches.push(batch);
              // Complete the highest active part first; newly admitted parts
              // finish before the remaining initial requests in each batch.
              const initial = batch.slice(0, concurrencyLimit);
              expectedFinished.push(
                ...batch.slice(initial.length - 1),
                ...initial.slice(0, -1).reverse(),
              );
            }
            // Stub the authentication transport before any SDK operation.
            // Route by method and part number, never by concurrent call order.
            storage.authClient.request = async options => {
              requests.push(options);
              if (options.method === "POST" && options.url.endsWith("?uploads")) {
                assert.equal(resumed, false, "resumed upload must not initiate again");
                assert.equal(requests.length, 1);
                return {
                  data: "<InitiateMultipartUploadResult><UploadId>fixture&amp;id</UploadId></InitiateMultipartUploadResult>",
                };
              }
              if (options.method === "PUT") {
                const n = Number(new URL(options.url).searchParams.get("partNumber"));
                assert.ok(partNumbers.includes(n), "unexpected part number");
                assert.ok(!started.includes(n), "duplicate part request");
                assert.ok(!existingParts.includes(n), "already-completed part uploaded again: " + n);
                assert.ok(options.url.endsWith("&uploadId=fixture&id"));
                assert.deepEqual(options.body, chunks[n - 1]);
                active++;
                peakActive = Math.max(peakActive, active);
                assert.ok(active <= concurrencyLimit, "upload concurrency exceeded");
                started.push(n);
                await new Promise(resolve => {
                  pending.set(n, resolve);
                  startWaiters.get(started.length)?.();
                });
                pending.delete(n);
                active--;
                finished.push(n);
                return { data: "", headers: { etag: etag(n) } };
              }
              if (options.method === "POST" && options.url.endsWith("?uploadId=fixture&id")) {
                completions++;
                assert.equal(active, 0);
                assert.equal(pending.size, 0);
                assert.deepEqual(started, remainingParts);
                assert.deepEqual(finished, expectedFinished);
                // An independent, literal escaping oracle also catches omitted,
                // duplicated, mispaired or double-escaped ETags and part numbers.
                assert.equal(options.body,
                  "<CompleteMultipartUpload>" +
                  partNumbers.map(n => "<Part><PartNumber>" + n +
                    "</PartNumber><ETag>" + escapedEtag(n) + "</ETag></Part>").join("") +
                  "</CompleteMultipartUpload>");
                return { data: "completed" };
              }
              throw new Error("Unexpected storage request in XML fixture");
            };
            storage.authClient.getClient = unexpectedNetwork;
            const file = join(directory, "fixture.bin");
            writeFileSync(file, Buffer.concat(chunks));
            const manager = new TransferManager(storage.bucket("xml-fixture"));
            const upload = manager.uploadFileInChunks(file, {
              autoAbortFailure: false, chunkSizeBytes: chunkSize,
              concurrencyLimit, maxQueueSize,
              ...(resumed ? { uploadId: "fixture&id", partsMap } : {}),
            });
            const waitForStarted = async count => {
              if (started.length >= count) return;
              // Propagate early SDK failures rather than hanging on a gate.
              await Promise.race([
                new Promise(resolve => { startWaiters.set(count, resolve); }),
                upload.then(() => {
                  throw new Error("Upload completed before expected parts started");
                }),
              ]);
              startWaiters.delete(count);
            };
            for (const batch of batches) {
              const first = batch[0];
              const last = batch.at(-1);
              await waitForStarted(remainingParts.indexOf(first) + Math.min(concurrencyLimit, batch.length));
              assert.deepEqual(
                [...pending.keys()],
                batch.slice(0, concurrencyLimit),
                "each batch must fill the available concurrency slots",
              );
              for (const n of expectedFinished.filter(n => batch.includes(n))) {
                await waitForStarted(remainingParts.indexOf(n) + 1);
                assert.equal(typeof pending.get(n), "function");
                pending.get(n)();
                // Flush real SDK continuations, including queue refills, before
                // the next release. No sleeps or multipart-helper mocks.
                await setImmediate();
                if (!batch.every(n => finished.includes(n))) {
                  assert.ok(started.every(n => n <= last),
                    "next batch started before the current queue drained");
                  assert.equal(completions, 0, "upload completed before queue drained");
                }
              }
            }
            assert.equal((await upload).data, "completed");
            assert.deepEqual(finished, expectedFinished);
            assert.equal(peakActive, Math.min(concurrencyLimit, remainingParts.length));
            assert.equal(active, 0);
            assert.equal(completions, 1);
            assert.equal(networkAttempts, 0);
            assert.equal(requests.filter(r => r.method === "PUT").length, remainingParts.length);
            assert.equal(requests.filter(r => r.url.endsWith("?uploads")).length, resumed ? 0 : 1);
            assert.equal(requests.length, remainingParts.length + (resumed ? 1 : 2));
            assert.equal(requests.at(-1).method, "POST");
            console.log("multipart-order-regression-passed");
          } finally {
            rmSync(directory, { recursive: true, force: true });
          }
        `,
      ], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
        encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
      });
      expect(child.error).toBeUndefined();
      expect(child.signal).toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("multipart-order-regression-passed");
    }, 10_000);

    it(`rejects a failed part in a later queued batch without completing through ${mode}`, () => {
      // Exercise the installed manager and its real queue, not a replacement
      // multipart generator. Only the authenticated transport is synthetic.
      const child = spawnSync(process.execPath, [
        "--unhandled-rejections=strict", "--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import fs, { mkdtempSync, rmSync, writeFileSync } from "node:fs";
          import { createRequire, syncBuiltinESMExports } from "node:module";
          import { Socket } from "node:net";
          import { tmpdir } from "node:os";
          import { join } from "node:path";
          import { setImmediate } from "node:timers/promises";
          let networkAttempts = 0;
          const unexpectedNetwork = () => {
            networkAttempts++;
            throw new Error("Network access forbidden in queued failure fixture");
          };
          Socket.prototype.connect = unexpectedNetwork;
          globalThis.fetch = unexpectedNetwork;
          const require = createRequire(import.meta.url);
          const { Storage, TransferManager } = ${mode === "import"
            ? 'await import("@google-cloud/storage")'
            : 'require("@google-cloud/storage")'};
          const storage = new Storage({
            projectId: "xml-fixture",
            retryOptions: { autoRetry: false, maxRetries: 0 },
          });
          const directory = mkdtempSync(join(tmpdir(), "xml-parser-queued-failure-"));
          const createReadStream = fs.createReadStream;
          try {
            const chunkSize = 16;
            const concurrencyLimit = 3;
            const maxQueueSize = 5;
            const chunks = Array.from({ length: 12 }, (_, i) =>
              Buffer.alloc(i === 11 ? 5 : chunkSize, i + 1));
            const pending = new Map();
            const startWaiters = new Map();
            const started = [];
            const succeeded = [];
            const requests = [];
            let active = 0;
            let peakActive = 0;
            let completions = 0;
            let aborts = 0;
            storage.authClient.request = async options => {
              requests.push({ method: options.method, url: options.url });
              if (options.method === "POST" && options.url.endsWith("?uploads")) {
                assert.equal(requests.length, 1);
                return {
                  data: "<InitiateMultipartUploadResult><UploadId>queued-fixture</UploadId></InitiateMultipartUploadResult>",
                };
              }
              if (options.method === "PUT") {
                const n = Number(new URL(options.url).searchParams.get("partNumber"));
                assert.ok(n >= 1 && n <= chunks.length, "unexpected part number");
                assert.ok(!started.includes(n), "part retried despite disabled retries");
                assert.ok(options.url.endsWith("&uploadId=queued-fixture"));
                assert.deepEqual(options.body, chunks[n - 1]);
                active++;
                peakActive = Math.max(peakActive, active);
                assert.ok(active <= concurrencyLimit, "upload concurrency exceeded");
                started.push(n);
                try {
                  await new Promise((resolve, reject) => {
                    pending.set(n, { resolve, reject });
                    startWaiters.get(started.length)?.();
                  });
                  succeeded.push(n);
                  return { data: "", headers: { etag: '"part-' + n + '"' } };
                } finally {
                  pending.delete(n);
                  active--;
                }
              }
              if (options.method === "POST") completions++;
              if (options.method === "DELETE") aborts++;
              throw new Error("Unexpected storage request in queued failure fixture");
            };
            storage.authClient.getClient = unexpectedNetwork;
            const file = join(directory, "fixture.bin");
            writeFileSync(file, Buffer.concat(chunks));
            // Pause the real file's reads before chunk 11. The second batch's
            // promises have started but the manager cannot await the batch yet.
            const pause = Promise.withResolvers();
            const resume = Promise.withResolvers();
            let paused = false;
            fs.createReadStream = (path, options) => {
              const stream = createReadStream(path, options);
              if (path !== file) return stream;
              return (async function* () {
                let read = 0;
                for await (const chunk of stream) {
                  if (++read === 11) {
                    paused = true;
                    pause.resolve();
                    await resume.promise;
                  }
                  yield chunk;
                }
              })();
            };
            syncBuiltinESMExports();
            const manager = new TransferManager(storage.bucket("xml-fixture"));
            // Attach both handlers immediately, so a premature rejection is
            // reported by the assertions rather than as an unhandled promise.
            const outcome = manager.uploadFileInChunks(file, {
              autoAbortFailure: false, chunkSizeBytes: chunkSize,
              concurrencyLimit, maxQueueSize,
            }).then(value => ({ value }), error => ({ error }));
            const waitForStarted = async count => {
              if (started.length >= count) return;
              await Promise.race([
                new Promise(resolve => { startWaiters.set(count, resolve); }),
                outcome.then(() => {
                  throw new Error("Upload settled before expected parts started");
                }),
              ]);
              startWaiters.delete(count);
            };
            const release = async n => {
              await waitForStarted(n);
              assert.ok(pending.has(n), "expected a gated part request");
              pending.get(n).resolve();
              await setImmediate();
              assert.equal(completions, 0, "upload completed before failure");
            };
            await waitForStarted(3);
            assert.deepEqual([...pending.keys()], [1, 2, 3]);
            for (const n of [1, 2, 3, 4]) {
              await release(n);
              assert.ok(started.every(n => n <= 5),
                "second batch started before first queue drained");
            }
            await release(5);
            await waitForStarted(8);
            assert.deepEqual(succeeded, [1, 2, 3, 4, 5]);
            assert.deepEqual([...pending.keys()], [6, 7, 8]);
            // Part 9 is queued behind the second batch's first three parts.
            // Let its peers finish first so rejection leaves no live requests.
            await release(6);
            await waitForStarted(9);
            await release(7);
            await waitForStarted(10);
            await release(8);
            await release(10);
            assert.deepEqual([...pending.keys()], [9]);
            await pause.promise;
            assert.equal(paused, true);
            pending.get(9).reject(new Error("synthetic queued part 9 failure"));
            // Leave the batch unattended across an event-loop turn. An
            // unobserved rejection fails the child in strict mode.
            await setImmediate();
            resume.resolve();
            const result = await outcome;
            assert.ok(result.error instanceof Error, "failed upload reported success");
            assert.equal(result.error.message, "synthetic queued part 9 failure");
            assert.equal(result.error.uploadId, "queued-fixture");
            assert.deepEqual([...result.error.partsMap.keys()].sort((a, b) => a - b),
              [1, 2, 3, 4, 5, 6, 7, 8, 10]);
            await setImmediate();
            assert.deepEqual(started, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
            assert.equal(peakActive, concurrencyLimit);
            assert.equal(active, 0);
            assert.equal(pending.size, 0);
            assert.equal(completions, 0);
            assert.equal(aborts, 0, "autoAbortFailure=false must not send DELETE");
            assert.equal(networkAttempts, 0);
            assert.deepEqual(requests.map(({ method }) => method),
              ["POST", ...Array(10).fill("PUT")]);
            console.log("multipart-queued-failure-regression-passed");
          } finally {
            fs.createReadStream = createReadStream;
            syncBuiltinESMExports();
            rmSync(directory, { recursive: true, force: true });
          }
        `,
      ], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
        encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
      });
      expect(child.error).toBeUndefined();
      expect(child.signal).toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("multipart-queued-failure-regression-passed");
    }, 10_000);

    it.each([
      { label: "a missing first part", saved: [2] },
      { label: "an internal gap", saved: [1, 3] },
      { label: "an unordered later gap", saved: [4, 1, 2] },
      { label: "multiple gaps including a saved final part", saved: [12, 1, 3] },
      { label: "only the final short part", saved: [12] },
      { label: "a zero part number", saved: [0, 1] },
      { label: "a negative part number", saved: [-1, 1] },
      { label: "a fractional part number", saved: [1, 1.5] },
      { label: "a string part number", saved: [1, "2"] },
    ].flatMap(fixture => [false, true, undefined].map(autoAbortFailure => ({
      ...fixture, autoAbortFailure,
    }))))(
      `rejects $label without changing saved progress through ${mode} (autoAbortFailure=$autoAbortFailure)`,
      ({ saved, autoAbortFailure }) => {
        const child = spawnSync(process.execPath, [
          "--input-type=module", "-e", `
            import assert from "node:assert/strict";
            import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
            import { createRequire } from "node:module";
            import { Socket } from "node:net";
            import { tmpdir } from "node:os";
            import { join } from "node:path";
            let networkAttempts = 0;
            const unexpectedNetwork = () => {
              networkAttempts++;
              throw new Error("Network access forbidden in sparse resume fixture");
            };
            Socket.prototype.connect = unexpectedNetwork;
            globalThis.fetch = unexpectedNetwork;
            const require = createRequire(import.meta.url);
            const { Storage, TransferManager } = ${mode === "import"
              ? 'await import("@google-cloud/storage")'
              : 'require("@google-cloud/storage")'};
            const storage = new Storage({
              projectId: "xml-fixture", retryOptions: { autoRetry: false, maxRetries: 0 },
            });
            const requests = [];
            storage.authClient.request = async options => {
              requests.push(options);
              throw new Error("Unexpected storage request in sparse resume fixture");
            };
            storage.authClient.getClient = unexpectedNetwork;
            const directory = mkdtempSync(join(tmpdir(), "sparse-resume-fixture-"));
            try {
              const chunkSize = 16;
              // Distinct chunks include a short final part: skipping by map
              // size or renumbering after a hole would corrupt this object.
              const chunks = Array.from({ length: 12 }, (_, i) =>
                Buffer.alloc(i === 11 ? 5 : chunkSize, i + 1));
              const file = join(directory, "fixture.bin");
              writeFileSync(file, Buffer.concat(chunks));
              const saved = ${JSON.stringify(saved)};
              const partsMap = new Map(saved.map(n => [n, '"saved-' + n + '&<>"']));
              const before = [...partsMap];
              const options = {
                uploadId: "saved-upload-id", partsMap,
                chunkSizeBytes: chunkSize, concurrencyLimit: 3, maxQueueSize: 5,
                ${autoAbortFailure === undefined ? "" : `autoAbortFailure: ${autoAbortFailure},`}
              };
              const manager = new TransferManager(storage.bucket("xml-fixture"));
              await assert.rejects(manager.uploadFileInChunks(file, options), {
                name: "Error",
                message: "Invalid multipart resume partsMap: expected a contiguous prefix starting at part 1",
              });
              assert.deepEqual([...partsMap], before, "saved part numbers and ETags must remain unchanged");
              assert.equal(options.uploadId, "saved-upload-id");
              // No initiation, PUT overwrite, completion or automatic DELETE.
              // An arbitrary transport failure must not count as safe rejection.
              assert.deepEqual(requests, []);
              assert.equal(networkAttempts, 0);
              console.log("sparse-resume-rejection-passed");
            } finally {
              rmSync(directory, { recursive: true, force: true });
            }
          `,
        ], {
          cwd: fileURLToPath(new URL("../", import.meta.url)),
          env: { PATH: process.env.PATH, NODE_NO_WARNINGS: "1" },
          encoding: "utf8", timeout: 5_000, maxBuffer: 4096,
        });
        expect(child.error).toBeUndefined();
        expect(child.signal).toBeNull();
        expect(child.status, child.stderr).toBe(0);
        expect(child.stdout.trim()).toBe("sparse-resume-rejection-passed");
      }, 10_000,
    );

    it.each([
      {
        label: "malformed XML",
        xml: '<InitiateMultipartUploadResult><UploadId value="',
        error: /Attributes for 'UploadId' have open quote/,
      },
      {
        label: "mismatched XML tags",
        xml: "<InitiateMultipartUploadResult><UploadId>fixture</InitiateMultipartUploadResult>",
        error: /Expected closing tag 'UploadId'/,
      },
      {
        label: "a response missing InitiateMultipartUploadResult",
        xml: "<Error><Message>Missing upload identifier</Message></Error>",
        error: /Invalid multipart initiation response: missing or invalid UploadId/,
      },
      ...[
        { label: "a result missing UploadId", contents: "<Bucket>xml-fixture</Bucket>" },
        { label: "an empty UploadId", contents: "<UploadId/>" },
        { label: "a whitespace-only UploadId", contents: "<UploadId>   </UploadId>" },
        { label: "a nested UploadId", contents: "<UploadId><Value>fixture</Value></UploadId>" },
        { label: "duplicate UploadIds", contents: "<UploadId>one</UploadId><UploadId>two</UploadId>" },
      ].map(({ label, contents }) => ({
        label,
        xml: `<InitiateMultipartUploadResult>${contents}</InitiateMultipartUploadResult>`,
        error: /Invalid multipart initiation response: missing or invalid UploadId/,
      })),
    ].flatMap((fixture) => [false, true].map((autoAbortFailure) => ({
      ...fixture, autoAbortFailure,
    }))))(`rejects $label before sending file bytes through ${mode} with autoAbortFailure=$autoAbortFailure`, async ({ xml, error, autoAbortFailure }) => {
      const { Storage, TransferManager } = mode === "import"
        ? await import("@google-cloud/storage")
        : require("@google-cloud/storage") as typeof import("@google-cloud/storage");
      const storage = new Storage({
        projectId: "xml-fixture",
        retryOptions: { autoRetry: false, maxRetries: 0 },
      });
      // Stub the entire authenticated request boundary, not just initiation.
      // An unexpected follow-up must fail without reaching a real network.
      const request = vi.spyOn(storage.authClient, "request")
        .mockResolvedValueOnce({ data: xml } as never)
        .mockRejectedValue(new Error("Unexpected storage request in XML fixture"));
      const directory = mkdtempSync(join(tmpdir(), "xml-parser-rejection-fixture-"));
      try {
        const file = join(directory, "fixture.txt");
        writeFileSync(file, "synthetic upload bytes");
        const manager = new TransferManager(storage.bucket("xml-fixture"));
        // Cover both cleanup policies: invalid initiation must reject, not
        // resolve undefined as the SDK does after a successful automatic abort.
        await expect(manager.uploadFileInChunks(file, {
          autoAbortFailure, chunkSizeBytes: 1024,
        })).rejects.toThrow(error);
        const calls = request.mock.calls.map(([options]) =>
          options as { method: string; url: string; body?: unknown });
        expect(calls.filter(({ method }) => method === "PUT")).toEqual([]);
        // Exact request evidence prevents a fallback-stub rejection from
        // masquerading as safe initiation failure (or hiding completion/abort).
        expect(calls).toEqual([expect.objectContaining({
          method: "POST",
          url: "https://xml-fixture.storage.googleapis.com/fixture.txt?uploads",
        })]);
        expect(calls[0].body).toBeUndefined();
      } finally {
        request.mockRestore();
        rmSync(directory, { recursive: true, force: true });
      }
    });

    it.each([
      { xmlId: "fixture&amp;id", uploadId: "fixture&id" },
      { xmlId: "000123", uploadId: "000123" },
    ])(`preserves the real storage multipart XML caller with $uploadId through ${mode}`, async ({ xmlId, uploadId }) => {
      const { Storage, TransferManager } = mode === "import"
        ? await import("@google-cloud/storage")
        : require("@google-cloud/storage") as typeof import("@google-cloud/storage");
      const storage = new Storage({ projectId: "xml-fixture", retryOptions: { autoRetry: false } });
      // Replace the authentication client's request before invoking any SDK
      // operation. All upload bytes and responses stay in this local fixture.
      const request = vi.spyOn(storage.authClient, "request")
        .mockResolvedValueOnce({
          data: `<InitiateMultipartUploadResult><UploadId>${xmlId}</UploadId></InitiateMultipartUploadResult>`,
        } as never)
        .mockResolvedValueOnce({ data: "", headers: { etag: '"fixture&etag"' } } as never)
        .mockResolvedValueOnce({ data: "completed" } as never)
        .mockRejectedValue(new Error("Unexpected storage request in XML fixture"));
      const directory = mkdtempSync(join(tmpdir(), "xml-parser-fixture-"));
      try {
        const file = join(directory, "fixture.txt");
        writeFileSync(file, "synthetic upload bytes");
        const manager = new TransferManager(storage.bucket("xml-fixture"));
        const response = await manager.uploadFileInChunks(file, {
          autoAbortFailure: false, chunkSizeBytes: 1024,
        });
        expect(response?.data).toBe("completed");
        expect(request).toHaveBeenCalledTimes(3);
        const [initiate, part, complete] = request.mock.calls.map(([options]) =>
          options as { method: string; url: string; body?: string | Buffer });
        expect(initiate.method).toBe("POST");
        expect(initiate.url).toMatch(/\?uploads$/);
        expect(part.method).toBe("PUT");
        expect(part.url).toContain(`uploadId=${uploadId}`);
        expect(part.body).toEqual(Buffer.from("synthetic upload bytes"));
        expect(complete.method).toBe("POST");
        expect(complete.body).toBe(
          "<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>&quot;fixture&amp;etag&quot;</ETag></Part></CompleteMultipartUpload>",
        );
      } finally {
        request.mockRestore();
        rmSync(directory, { recursive: true, force: true });
      }
    });
  }
});
