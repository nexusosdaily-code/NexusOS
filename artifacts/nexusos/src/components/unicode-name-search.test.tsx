import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { UnicodeCoordinatePanel } from "./unicode-coordinate-panel";
import { UnicodeNameSearch } from "./unicode-name-search";
import * as catalogue from "@shared/unicode-catalogue";
import * as names from "@shared/unicode-character-names";

// DOM tests control the async boundary; real worker/CSP loading is tested by
// the production-bundled browser fixture, not emulated by happy-dom.
const worker = vi.hoisted(() => ({ search: vi.fn(), cancel: vi.fn(), dispose: vi.fn() }));
vi.mock("../lib/unicode-name-search-client", () => ({ createUnicodeNameSearchClient: () => worker }));
beforeEach(() => {
  vi.clearAllMocks();
  worker.search.mockImplementation(async (query: string, offset: number) => names.searchUnicodeNames(query, offset));
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function openNameSearch() {
  render(<UnicodeCoordinatePanel />);
  fireEvent.click(screen.getByRole("button", { name: "Browse Unicode writing-system catalogue" }));
  return screen.findByLabelText("Search official character names or aliases");
}
async function submitName(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Search names" }));
  await waitFor(() => expect(screen.queryByText("Searching official names…")).toBeNull());
}
describe("Unicode name search", () => {
  it("searches official names and aliases, inspects exact coordinates and uses or appends the result", async () => {
    const input = await openNameSearch();
    await submitName(input, "EGYPTIAN HIEROGLYPH A001");
    fireEvent.click(screen.getByRole("button", { name: "Inspect U+13000 — EGYPTIAN HIEROGLYPH A001" }));
    const details = screen.getByTestId("unicode-point-details");
    expect(details.textContent).toContain("EGYPTIAN HIEROGLYPH A001");
    expect(details.textContent).toContain("Ψ(112,1,H)");
    expect(details.textContent).toContain("DECODE ROUNDTRIP VERIFIED");
    fireEvent.click(screen.getByRole("button", { name: "Use symbol in preview" }));
    expect(screen.getByTestId("unicode-input")).toHaveValue("𓀀");
    fireEvent.click(screen.getByRole("button", { name: "Append symbol to preview" }));
    expect(screen.getByTestId("unicode-input")).toHaveValue("𓀀𓀀");
    await submitName(input, "line feed");
    fireEvent.click(screen.getByRole("button", { name: "Inspect U+000A — <control>" }));
    expect(details.textContent).toContain("No Unicode character name");
    expect(details.textContent).toContain("LINE FEED");
    expect(details.textContent).toContain("(control)");
    await submitName(input, "PRESENTATION FORM FOR VERTICAL RIGHT WHITE LENTICULAR BRACKET");
    fireEvent.click(within(screen.getByTestId("unicode-name-results")).getByRole("button"));
    expect(details.textContent).toContain("LENTICULAR BRAKCET");
    expect(details.textContent).toContain("LENTICULAR BRACKET");
    expect(details.textContent).toContain("(correction)");
    expect(screen.getByRole("link", { name: "UnicodeData.txt" })).toHaveAttribute("href", "https://www.unicode.org/Public/17.0.0/ucd/UnicodeData.txt");
    expect(screen.getByRole("link", { name: "NameAliases.txt" })).toHaveAttribute("href", "https://www.unicode.org/Public/17.0.0/ucd/NameAliases.txt");
  });
  it("bounds name results, resets pagination and distinguishes empty from no matches", async () => {
    const input = await openNameSearch();
    expect(input).toHaveAttribute("maxlength", "120");
    await submitName(input, "CJK UNIFIED IDEOGRAPH");
    const results = screen.getByTestId("unicode-name-results");
    expect(within(results).getAllByRole("button")).toHaveLength(64);
    expect(within(results).getAllByRole("button")[0].textContent).toContain("U+3400");
    fireEvent.click(screen.getByRole("button", { name: "Next name results" }));
    await waitFor(() => expect(screen.queryByText("Searching official names…")).toBeNull());
    expect(within(results).getAllByRole("button")[0].textContent).toContain("U+3440");
    await submitName(input, "hangul syllable hih");
    expect(screen.getByRole("button", { name: "Previous name results" })).toBeDisabled();
    fireEvent.click(within(results).getByRole("button"));
    expect(screen.getByTestId("unicode-point-details").textContent).toContain("HANGUL SYLLABLE HIH");
    await submitName(input, "not an official character name");
    expect(within(results).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Next name results" })).toBeDisabled();
    await submitName(input, "  ");
    expect(screen.getByText("Enter an official character name or alias.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Code point lookup"), { target: { value: "E000" } });
    fireEvent.click(screen.getByRole("button", { name: "Look up code point" }));
    expect(screen.getByTestId("unicode-point-details").textContent).toContain("No Unicode character name");
    expect(screen.queryByRole("button", { name: "Use symbol in preview" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Append symbol to preview" })).toBeNull();
  });
  it("keeps typing explicit, clears old results and ignores superseded or cancelled responses", async () => {
    const onInspect = vi.fn();
    const pending: { resolve: (page: { points: number[]; total: number }) => void; reject: (error: Error) => void }[] = [];
    worker.search.mockImplementation(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
    const mounted = render(<UnicodeNameSearch names={names} onInspect={onInspect} />);
    const input = screen.getByLabelText("Search official character names or aliases");
    const submit = (query: string) => {
      fireEvent.change(input, { target: { value: query } });
      fireEvent.click(screen.getByRole("button", { name: "Search names" }));
    };
    fireEvent.change(input, { target: { value: "CJK" } });
    expect(worker.search).not.toHaveBeenCalled();
    submit("CJK");
    expect(screen.getByText("Searching official names…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next name results" })).toBeDisabled();
    submit("SNOWMAN");
    await act(async () => pending[1].resolve({ points: [0x2603], total: 1 }));
    await act(async () => pending[0].resolve({ points: [0x3400], total: 100 }));
    const snowman = screen.getByRole("button", { name: "Inspect U+2603 — SNOWMAN" });
    expect(screen.queryByRole("button", { name: /Inspect U\+3400/ })).toBeNull();
    fireEvent.click(snowman);
    expect(onInspect).toHaveBeenCalledWith(0x2603);
    submit("CUNEIFORM");
    expect(screen.queryByRole("button", { name: "Inspect U+2603 — SNOWMAN" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel name search" }));
    expect(worker.cancel).toHaveBeenCalledOnce();
    await act(async () => pending[2].resolve({ points: [0x12000], total: 1 }));
    expect(screen.queryByTestId("unicode-name-results")).toBeNull();
    submit("CJK");
    submit(" ");
    await act(async () => pending[3].reject(new Error("Late obsolete error")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Enter an official character name or alias.")).toBeInTheDocument();
    submit("CJK");
    mounted.unmount();
    await act(async () => pending[4].resolve({ points: [0x3400], total: 1 }));
    expect(worker.dispose).toHaveBeenCalledOnce();
  });
  it("shows worker failure explicitly and retries the submitted query", async () => {
    render(<UnicodeNameSearch names={names} onInspect={vi.fn()} />);
    worker.search.mockRejectedValueOnce(new Error("Worker blocked"));
    const input = screen.getByLabelText("Search official character names or aliases");
    await submitName(input, "SNOWMAN");
    expect(screen.getByRole("alert")).toHaveTextContent("Worker blocked");
    expect(screen.getByRole("button", { name: "Next name results" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "CJK" } });
    fireEvent.click(screen.getByRole("button", { name: "Retry name search" }));
    await screen.findByRole("button", { name: "Inspect U+2603 — SNOWMAN" });
    expect(worker.search).toHaveBeenLastCalledWith("SNOWMAN", 0);
  });
  it("keeps lookup available on a name chunk failure and allows retry", async () => {
    const names = await catalogue.loadUnicodeNames();
    vi.spyOn(catalogue, "loadUnicodeNames")
      .mockResolvedValueOnce(names) // Whole-preview metadata is independent of inspector loading.
      .mockRejectedValueOnce(new Error("Fixture chunk failure"));
    render(<UnicodeCoordinatePanel />);
    fireEvent.click(screen.getByRole("button", { name: "Browse Unicode writing-system catalogue" }));
    await screen.findByRole("button", { name: "Retry name loading" });
    fireEvent.change(screen.getByLabelText("Code point lookup"), { target: { value: "41" } });
    fireEvent.click(screen.getByRole("button", { name: "Look up code point" }));
    expect(screen.getByTestId("unicode-point-details").textContent).toContain("Name data unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry name loading" }));
    await screen.findByLabelText("Search official character names or aliases");
    expect(screen.getByTestId("unicode-point-details").textContent).toContain("LATIN CAPITAL LETTER A");
  });
});
