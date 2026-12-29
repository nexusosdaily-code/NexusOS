import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { SourceCharacterMapPanel } from "./source-character-map-panel";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("character → wavelength map panel", () => {
  it("maps nothing until opened, then shows an exact rebuild check without any request", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<SourceCharacterMapPanel source={"def f():\n    return '中'"} label="Python source" />);
    expect(screen.queryByTestId("source-character-map-wls")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Character → wavelength map/ }));
    expect(screen.getByTestId("source-character-map-exact").textContent).toBe("Exact rebuild check passed");
    expect(screen.getByTestId("source-character-map-summary").textContent).toContain("23 characters · 25 coordinates · 2 lines");
    expect((screen.getByTestId("source-character-map-wls") as HTMLTextAreaElement).value).toContain("// L2 32 32 32 32 114");
    expect(screen.getByText("U+4E2D")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rebuilds pasted maps exactly and refuses changed ones", () => {
    render(<SourceCharacterMapPanel source="ab" />);
    fireEvent.click(screen.getByRole("button", { name: /Character → wavelength map/ }));
    const map = (screen.getByTestId("source-character-map-wls") as HTMLTextAreaElement).value;
    fireEvent.change(screen.getByTestId("source-character-map-paste"), { target: { value: map.replace("L1 97 98", "L1 120 121") } });
    fireEvent.click(screen.getByRole("button", { name: "Rebuild" }));
    expect(screen.getByTestId("source-character-map-rebuilt").textContent).toBe("xy");
    fireEvent.change(screen.getByTestId("source-character-map-paste"), { target: { value: map.replace("chars=2", "chars=3") } });
    fireEvent.click(screen.getByRole("button", { name: "Rebuild" }));
    expect(screen.getByTestId("source-character-map-rebuild-error").textContent).toMatch(/Refused: Declared 3 characters/);
  });

  it("explains unmappable text instead of guessing", () => {
    render(<SourceCharacterMapPanel source={"a\uD800"} />);
    fireEvent.click(screen.getByRole("button", { name: /Character → wavelength map/ }));
    expect(screen.getByTestId("source-character-map-error").textContent).toMatch(/surrogate/);
  });

  it("is present on every page that builds or encodes programs", () => {
    const pages: Record<string, string[]> = {
      learn: ["source={code}"], "spectral-ide": ["source={importSrc}", "source={code}"], "wnsp-vm": ["source={src}"],
      "wavelength-lang": ["source={source}", "source={compilerSrc}"], "contract-app": ["source={contract.source_code"],
      "ce-code-writer": ["source={text}", "source={code}", "source={source}"], encode: ["source={input}"],
    };
    for (const [page, sources] of Object.entries(pages)) {
      const file = readFileSync(`${process.cwd()}/artifacts/nexusos/src/pages/${page}.tsx`, "utf8");
      expect(file, page).toContain('from "@/components/source-character-map-panel"');
      for (const s of sources) expect(file, `${page} ${s}`).toContain(`<SourceCharacterMapPanel ${s}`);
    }
  });
});
