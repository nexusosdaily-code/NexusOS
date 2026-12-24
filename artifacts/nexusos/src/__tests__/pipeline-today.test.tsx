// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PipelinePage from "@/pages/pipeline";

describe("Complete Stack page — current-implementation disclosure", () => {
  it("labels the diagram as a design direction and states what runs today for each data type", () => {
    render(<PipelinePage />);
    expect(screen.getByText(/Design direction: every service/)).toBeTruthy();
    expect(screen.queryByText(/flows through the same physics pipeline/)).toBeNull();
    expect(screen.queryByText(/replaces PKI with physics/)).toBeNull();
    const today = screen.getByTestId("pipeline-today");
    expect(today.textContent).toMatch(/ordinary technology/);
    fireEvent.click(screen.getByTestId("filter-database"));
    expect(today.textContent).toMatch(/ordinary PostgreSQL tables/);
    fireEvent.click(screen.getByTestId("filter-livestream"));
    expect(today.textContent).toMatch(/standard WebRTC/);
    fireEvent.click(screen.getByTestId("filter-code"));
    expect(today.textContent).toMatch(/bounded VM/);
  });
});
