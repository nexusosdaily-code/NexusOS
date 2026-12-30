import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ProjectDirection } from "./project-direction";

afterEach(cleanup);

describe("public project direction", () => {
  it("separates selected development tests from future capabilities", () => {
    render(<ProjectDirection />);
    const section = screen.getByRole("region", { name: "Current tests and future development" });
    expect(within(section).getByRole("heading", { name: "Demonstrated development tests" })).toBeTruthy();
    expect(section.textContent).toContain("future development goals");
    expect(section.textContent).toContain("not evidence of a");
    expect(section.textContent).toContain("There is no promised completion date");
    expect(section.textContent).toContain("does not validate the wider research");
  });

  it("links visitors to the language, blockchain and public evidence record", () => {
    render(<ProjectDirection />);
    for (const [name, href] of [
      ["WavelengthScript", "/wavelength-lang"],
      ["Blockchain", "/blockchain"],
      ["Read the evidence record", "/research-transparency"],
    ]) {
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
    }
  });
});
