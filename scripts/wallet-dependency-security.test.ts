import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The dependency scanner resolves this nested manifest on its own, and the
// packages of both manifests were removed with the founder's approval. A new
// Python package in either needs a fresh decision and security floors.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("removed Python packages stay removed", () => {
  it("declares none in the old wallet app's manifest", () => {
    expect(read("../nexus_wallet_package/requirements.txt").split(/\r?\n/)
      .map(line => line.split("#")[0].trim()).filter(Boolean)).toEqual([]);
  });

  it("declares and locks none for the project", () => {
    expect(read("../pyproject.toml")).toMatch(/^dependencies = \[\]$/m);
    expect(read("../uv.lock").match(/^\[\[package\]\]$/gm)).toHaveLength(1);
  });
});
