import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ActivityIndicator, activityAttributes } from "./ui/activity-feedback";
import { Button } from "./ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import { readFileSync } from "node:fs";

afterEach(cleanup);

describe("activity controls", () => {
  it.each(["waiting", "working", "verifying", "success", "error"] as const)("announces %s with text and an icon, not colour alone", state => {
    render(<ActivityIndicator state={state} />);
    expect(screen.getByRole("status")).toHaveAttribute("data-activity", state);
    expect(screen.getByRole("status").textContent?.length).toBeGreaterThan(0);
    expect(screen.getByRole("status").querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("only reports busy while work or verification is active", () => {
    expect(activityAttributes("waiting")["aria-busy"]).toBe(false);
    expect(activityAttributes("working")["aria-busy"]).toBe(true);
    expect(activityAttributes("verifying")["aria-busy"]).toBe(true);
    expect(activityAttributes("success")["aria-busy"]).toBe(false);
  });

  it("keeps native button and slot link behaviour without inventing completion", () => {
    const view = render(<Button activity="working" disabled>Send</Button>);
    expect(screen.getByRole("button")).toBeDisabled();
    expect(screen.getByRole("button")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Complete")).not.toBeInTheDocument();
    view.rerender(<Button asChild activity="waiting"><a href="/wave-vault">Vault</a></Button>);
    expect(screen.getByRole("link", { name: "Vault" })).toHaveAttribute("href", "/wave-vault");
  });

  it("keeps tab selection separate from operation activity", () => {
    render(<Tabs defaultValue="send"><TabsList><TabsTrigger value="send" activity="waiting">Send</TabsTrigger>
      <TabsTrigger value="receive" activity="working" activityLabel="Receiving">Receive</TabsTrigger></TabsList>
      <TabsContent value="send">Send panel</TabsContent><TabsContent value="receive">Receive panel</TabsContent></Tabs>);
    const send = screen.getByRole("tab", { name: /Send/ });
    const receive = screen.getByRole("tab", { name: /Receive/ });
    expect(send).toHaveAttribute("aria-selected", "true");
    expect(receive).toHaveAttribute("data-activity", "working");
    fireEvent.mouseDown(receive, { button: 0, ctrlKey: false });
    expect(receive).toHaveAttribute("aria-selected", "true");
    expect(send).toHaveAttribute("data-activity", "waiting");
  });

  it("has static reduced-motion states and scoped keyboard focus", () => {
    const css = readFileSync("client/src/components/ui/activity-feedback.css", "utf8");
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
    expect(css).toMatch(/animation:\s*none/);
    expect(css).toContain(".activity-control:focus-visible");
  });
});
