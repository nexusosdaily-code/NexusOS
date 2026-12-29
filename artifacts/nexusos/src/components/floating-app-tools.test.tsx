import { StrictMode, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FloatingAppTools } from "./FloatingAppTools";
import { useSuppressFloatingTools } from "@/lib/floating-tools-visibility";
import { readFileSync } from "node:fs";

afterEach(cleanup);

function MediaSurface() {
  useSuppressFloatingTools();
  return <button>Microphone</button>;
}
function Guide() {
  const [draft, setDraft] = useState("");
  return <input aria-label="Guide draft" value={draft} onChange={e => setDraft(e.target.value)} />;
}
const tools = <FloatingAppTools><button>Ask NexusOS</button><a href="#telegram">Join Telegram</a><Guide /></FloatingAppTools>;

describe("floating tools during media", () => {
  it("hides visual and keyboard interference and restores the guide without losing its draft", () => {
    const view = render(<>{tools}</>);
    fireEvent.change(screen.getByLabelText("Guide draft"), { target: { value: "Unsent question" } });
    view.rerender(<>{tools}<MediaSurface /></>);
    const wrapper = screen.getByTestId("floating-app-tools");
    expect(wrapper.hidden).toBe(true);
    expect(wrapper.style.display).toBe("none");
    expect(wrapper.hasAttribute("inert")).toBe(true);
    expect(screen.queryByRole("button", { name: "Ask NexusOS" })).toBeNull();
    expect(screen.getByRole("button", { name: "Microphone" })).toBeTruthy();
    view.rerender(<>{tools}</>);
    expect(wrapper.hidden).toBe(false);
    expect(wrapper.hasAttribute("inert")).toBe(false);
    expect(screen.getByRole("button", { name: "Ask NexusOS" })).toBeTruthy();
    expect((screen.getByLabelText("Guide draft") as HTMLInputElement).value).toBe("Unsent question");
  });

  it("restores only after the last surface closes, including StrictMode cleanup", () => {
    const view = render(<StrictMode>{tools}<MediaSurface key="broadcast" /><MediaSurface key="call" /></StrictMode>);
    view.rerender(<StrictMode>{tools}<MediaSurface key="call" /></StrictMode>);
    expect(screen.getByTestId("floating-app-tools").hidden).toBe(true);
    view.rerender(<StrictMode>{tools}</StrictMode>);
    expect(screen.getByTestId("floating-app-tools").hidden).toBe(false);
    view.unmount();
    render(tools);
    expect(screen.getByTestId("floating-app-tools").hidden).toBe(false);
  });

  it("wires the real global guide and all call/broadcast surfaces to the shared policy", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    expect(app).toMatch(/<FloatingAppTools>\s*<Suspense[^>]*><GuideBot\s*\/><\/Suspense>\s*<\/FloatingAppTools>/);
    for (const file of ["VideoStreaming.tsx", "VideoCall.tsx"]) {
      const source = readFileSync(`client/src/components/${file}`, "utf8");
      expect(source).toContain("useSuppressFloatingTools();");
    }
  });
});
