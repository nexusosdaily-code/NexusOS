import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
const { input } = createRequire(import.meta.url)("./export-imports-isolation-guard.cjs");

// Fault probes deliberately catch errors: the parent's independent fd-3 audit
// must still reject them. No actual connection, installer or credential is used.
if (input.probe) {
  try {
    await import(`node:${input.probe.module}`)
      .then(module => input.probe.async
        ? module.promises[input.probe.method](...input.probe.args)
        : module[input.probe.method](...input.probe.args));
  } catch {}
  console.log("caught probe");
} else if (input.fetchProbe) {
  try { await fetch("https://example.invalid/never-contact"); } catch {}
  console.log("caught probe");
} else {
  const checker = await import(input.checkerURL);
  const fixture = input.data;
  let result;
  try {
    if (input.mode === "direct") result = checker.validateExportImports(fixture);
    else if (input.mode === "local") {
      result = await checker.checkLocalExportImports(input.tree, input.baseTree, [input.path], input.cwd);
    } else {
      const replies = {};
      const makeTree = sources => Object.entries(sources).map(([path, source]) => {
        const bytes = Buffer.from(source);
        // nosemgrep: javascript.node-stdlib.cryptography.crypto-weak-algorithm.crypto-weak-algorithm
        const sha = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
        replies[`git/blobs/${sha}`] = {
          sha, size: bytes.length, encoding: "base64", content: bytes.toString("base64"),
        };
        return { path, sha, type: "blob", mode: "100644" };
      });
      replies[`git/trees/${input.tree}?recursive=1`] = {
        sha: input.tree, truncated: false, tree: makeTree({
          [input.path]: fixture.files[0].after,
          "package.json": fixture.manifest, "package-lock.json": fixture.lockfile,
        }),
      };
      replies[`git/trees/${input.baseTree}?recursive=1`] = {
        sha: input.baseTree, truncated: false, tree: makeTree({ [input.path]: "export {};" }),
      };
      const calls = [];
      try {
        result = await checker.checkGitHubExportImports(input.tree, async endpoint => {
          calls.push(endpoint);
          assert.ok(Object.hasOwn(replies, endpoint), "Only explicit synthetic Git reads allowed");
          if (input.remoteFailure) throw new Error("synthetic adapter unavailable");
          return replies[endpoint];
        }, { baseTree: input.baseTree, paths: [input.path] });
      } finally {
        const expected = [
          `git/trees/${input.tree}?recursive=1`,
          `git/trees/${input.baseTree}?recursive=1`,
          ...[replies[`git/trees/${input.baseTree}?recursive=1`].tree[0],
            ...replies[`git/trees/${input.tree}?recursive=1`].tree]
            .map(entry => `git/blobs/${entry.sha}`),
        ];
        assert.deepEqual(calls, input.remoteFailure ? expected.slice(0, 1) : expected);
      }
    }
    assert.equal(input.error, null, "expected rejection");
    assert.deepEqual(result.checked, [{ path: input.path, specifier: "yaml", package: "yaml" }]);
    console.log("accepted");
  } catch (error) {
    if (!input.error) throw error;
    assert.match(error.message, new RegExp(input.error));
    assert.doesNotMatch(error.message, /synthetic-user|synthetic-password|synthetic-token/);
    console.log("rejected as expected");
  }
}
