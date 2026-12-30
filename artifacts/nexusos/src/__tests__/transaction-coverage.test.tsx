import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WlsCapabilityInventory } from "../components/wls-capability-inventory";
import coverage from "@shared/transaction-coverage.json";

describe("source-derived transaction disclosure",()=>{
  it("shows present foundations, coverage states and readable downloadable evidence",()=>{
    render(<WlsCapabilityInventory />);
    expect(screen.getByText(coverage.summary)).toBeInTheDocument();
    expect(screen.getByText(coverage.status)).toBeInTheDocument();
    expect(screen.getByText(/Optional downloads are not a substitute/)).toBeInTheDocument();
    for(const row of coverage.families)
      expect(screen.getByText(`${row.name}:`,{exact:false})).toBeInTheDocument();
    expect(screen.getByRole("link",{name:"Download transaction coverage and restrictions"}))
      .toHaveAttribute("href","/transaction-coverage-register.md");
    expect(screen.getByRole("link",{name:"Download integration contract and migration gates"}))
      .toHaveAttribute("href","/transaction-integration-contract.md");
    expect(screen.getByRole("link",{name:"Download source pins and unresolved entry-point traces"}))
      .toHaveAttribute("href","/transaction-coverage-census.json");
  });
});
