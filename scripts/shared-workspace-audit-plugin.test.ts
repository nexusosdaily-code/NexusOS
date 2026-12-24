import { describe, expect, it, vi } from "vitest";
import path from "node:path";
import { sharedWorkspaceAuditPlugin } from "./shared-workspace-audit-plugin";

describe("shared workspace report packaging", () => {
  const plugin = sharedWorkspaceAuditPlugin();
  const resolve = plugin.resolveId as Function;
  const source = "../../../reports/shared-workspace-audit.html?raw";
  const importer = path.resolve("client/src/pages/shared-workspace-audit.tsx");
  it("packages only the exact approved report import", () => {
    expect(resolve(source, importer)).toBe("\0wnsp-shared-workspace-audit.js");
    expect(resolve(source, path.resolve("client/src/pages/hub.tsx"))).toBeNull();
    expect(resolve("../../../reports/other.html?raw", importer)).toBeNull();
    expect(resolve(source)).toBeNull();
  });
  it("embeds current report content without requesting a private filesystem URL", async () => {
    const watch = vi.fn();
    const load = plugin.load as Function;
    const output = await load.call({ addWatchFile: watch }, "\0wnsp-shared-workspace-audit.js");
    expect(output).toContain("Learning Lab implementation update");
    expect(output).toContain("4. Connection and transfer diagnostics");
    expect(watch).toHaveBeenCalledWith(path.resolve("reports/shared-workspace-audit.html"));
    expect(await load.call({}, "\0wnsp-shared-workspace-audit-other.js")).toBeNull();
  });
});
