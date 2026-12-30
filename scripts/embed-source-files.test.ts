import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareEmbedding } from "./embed-source-files.mjs";

describe("explicit local spectral source imports", () => {
  let root: string;
  const command = (args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  const options = () => ({ cwd: root, token: "test-only", prefixes: ["wnsp_v7"] });
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "spectral-source-import-"));
    command(["init", "-q"]);
    await mkdir(join(root, "wnsp_v7"));
    await writeFile(join(root, "wnsp_v7", "example.py"), "print(2)\n");
    await writeFile(join(root, "wnsp_v7", "untracked.py"), "untracked\n");
    await writeFile(join(root, "wnsp_v7", ".local.md"), "fixture\n");
    await symlink("example.py", join(root, "wnsp_v7", "linked.py"));
    command(["add", "--", "wnsp_v7/example.py", "wnsp_v7/.local.md", "wnsp_v7/linked.py"]);
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("reads only an exact, deliberately selected tracked source file", async () => {
    await expect(prepareEmbedding(["wnsp_v7/example.py"], options())).resolves.toEqual([
      { label: "wnsp_v7/example.py", content: "print(2)\n" },
    ]);
  });
  it("requires both an explicit source list and an independently configured session", async () => {
    await expect(prepareEmbedding([], options())).rejects.toThrow(/Recursive import is disabled/);
    await expect(prepareEmbedding(["wnsp_v7/example.py"], { ...options(), token: undefined })).rejects.toThrow(/session token is required/);
  });
  it.each([
    "wnsp_v7/linked.py", "wnsp_v7/../wnsp_v7/example.py", "wnsp_v7/.local.md", "wnsp_v7/untracked.py", "wnsp_v7",
  ])("refuses unsafe or untracked selection %s", async (label) => {
    await expect(prepareEmbedding([label], options())).rejects.toThrow();
  });
});
