// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MultiLaneWaveHub } from "./multi-lane-wave-hub";
import {
  HUB_EXTENDED_SUBLANES,
  SUBLANE_STATUSES,
  isWorkingSubLaneStatus,
  subLaneCarrierNm,
} from "@shared/wls-hub-sublanes";
import { unpackExtendedLaneWavelength } from "@shared/wls-spectral-gap-v2";
import { decodeCanonicalSpectralText } from "@shared/wls-spectral-resilience";
import { SpectralGapKeyCheck } from "./spectral-gap-key-check";

describe("MultiLaneWaveHub", () => {
  it("renders user wave channel, wallet, P2P readiness, and all 6 primary orthogonal lanes", () => {
    render(
      <MultiLaneWaveHub
        waveAddress="wnsp://Ψ(110,7,V)/lotrxz"
        walletAddress="NXT-1234-ABCD"
      />,
    );

    expect(screen.getByTestId("hub-p2p-status")).toHaveTextContent("P2P Hub Ready");
    expect(screen.getByTestId("hub-wave-address")).toHaveTextContent("wnsp://Ψ(110,7,V)/lotrxz");
    expect(screen.getByTestId("hub-wallet-address")).toHaveTextContent("NXT-1234-ABCD");
    for (let lane = 0; lane <= 5; lane++) {
      expect(screen.getByTestId(`hub-lane-card-${lane}`)).toBeInTheDocument();
    }
    expect(screen.getByText(/Cryptography stays in charge/i)).toBeInTheDocument();
  });

  it("shows WLS Files QR link without opening extended lanes", () => {
    render(<MultiLaneWaveHub />);

    expect(screen.getByRole("link", { name: /WLS Files & QR/ })).toHaveAttribute("href", "/workspace/wls-files");
  });

  it("shows live WLS_SPECTRAL_GAP/2 encoding and Hamming(47,41) 1-bit error recovery in the inspector", () => {
    render(
      <MultiLaneWaveHub
        waveAddress="wnsp://Ψ(110,7,V)/lotrxz"
        walletAddress="NXT-1234-ABCD"
      />,
    );

    fireEvent.click(screen.getByTestId("toggle-hub-inspector"));
    expect(screen.getByTestId("hub-frame-inspector")).toBeInTheDocument();
    expect(screen.getByText(/0 bit errors/i)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Simulate 1-bit flip/i));
    expect(screen.getByText(/Hamming\(47,41\) auto-repaired 1 bit flip/i)).toBeInTheDocument();
  });

  it("assigns every extended ecosystem tool a unique 12-bit Lane 15 sub-lane with a valid availability status", () => {
    const seen = new Set<number>();
    const statusCounts = new Map<string, number>();
    for (const entry of HUB_EXTENDED_SUBLANES) {
      expect(entry.subLaneId).toBeGreaterThanOrEqual(1);
      expect(entry.subLaneId).toBeLessThanOrEqual(4095);
      expect(seen.has(entry.subLaneId)).toBe(false);
      seen.add(entry.subLaneId);
      expect(SUBLANE_STATUSES).toContain(entry.status);
      statusCounts.set(entry.status, (statusCounts.get(entry.status) ?? 0) + 1);
      const decoded = unpackExtendedLaneWavelength(subLaneCarrierNm(entry.subLaneId));
      expect(decoded.subLaneId).toBe(entry.subLaneId);
      expect(decoded.payload29).toBe(1n);
      expect(decoded.correctedBitPosition).toBeNull();
    }
    expect(HUB_EXTENDED_SUBLANES.length).toBeGreaterThanOrEqual(80);
    for (const status of SUBLANE_STATUSES) {
      expect(statusCounts.get(status) ?? 0).toBeGreaterThan(0);
    }
  });

  it("keeps extended sub-lanes collapsed by default and opens on search or filter", () => {
    render(
      <MultiLaneWaveHub
        waveAddress="wnsp://Ψ(110,7,V)/lotrxz"
        walletAddress="NXT-1234-ABCD"
        username="lotrxz"
      />,
    );

    expect(screen.queryByTestId("hub-sublanes-grid")).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-search-sublanes"), { target: { value: "Shareholders" } });
    expect(screen.getByTestId("hub-sublanes-grid")).toBeInTheDocument();
    expect(screen.getByTestId("hub-sublane-500")).toHaveTextContent("L15.500");
    expect(screen.getByTestId("hub-sublane-500")).toHaveTextContent("Shareholders");
    expect(screen.getByTestId("hub-sublane-status-500")).toHaveTextContent("Live");
  });

  it("toggles between Live & Local tools and All tools while rendering honest status badges", () => {
    render(
      <MultiLaneWaveHub
        waveAddress="wnsp://Ψ(110,7,V)/lotrxz"
        walletAddress="NXT-1234-ABCD"
        username="lotrxz"
      />,
    );

    const workingCount = HUB_EXTENDED_SUBLANES.filter((e) => isWorkingSubLaneStatus(e.status)).length;
    expect(screen.getByTestId("sublane-availability-working")).toHaveTextContent(
      `Live & Local tools (${workingCount})`,
    );
    expect(screen.getByTestId("sublane-availability-all")).toHaveTextContent(
      `All tools (${HUB_EXTENDED_SUBLANES.length})`,
    );

    // Opening in default Live & Local mode shows Live and Local tools, hides Spec and Archive
    fireEvent.click(screen.getByTestId("sublane-availability-working"));
    expect(screen.getByTestId("hub-sublane-status-2")).toHaveTextContent("Live");
    expect(screen.getByTestId("hub-sublane-status-304")).toHaveTextContent("Local");
    expect(screen.queryByTestId("hub-sublane-527")).not.toBeInTheDocument(); // Evidence (Spec)
    expect(screen.queryByTestId("hub-sublane-601")).not.toBeInTheDocument(); // Telegram Hub (Archive)

    // One tap switches to All tools and reveals Spec and Archive entries with badges
    fireEvent.click(screen.getByTestId("sublane-availability-all"));
    expect(screen.getByTestId("hub-sublane-status-527")).toHaveTextContent("Spec");
    expect(screen.getByTestId("hub-sublane-status-601")).toHaveTextContent("Archive");

    // Searching for an Archive tool while in Live & Local mode offers a one-tap reveal
    fireEvent.click(screen.getByTestId("sublane-availability-working"));
    fireEvent.change(screen.getByTestId("input-search-sublanes"), { target: { value: "Telegram Hub" } });
    expect(screen.queryByTestId("hub-sublane-601")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("sublane-switch-to-all"));
    expect(screen.getByTestId("hub-sublane-status-601")).toHaveTextContent("Archive");
  });

  it("displays a plain-language Privacy & Security strip explaining real protection and visibility boundaries", () => {
    render(
      <MultiLaneWaveHub
        waveAddress="wnsp://Ψ(110,7,V)/lotrxz"
        walletAddress="NXT-1234-ABCD"
      />,
    );

    const strip = screen.getByTestId("hub-privacy-strip");
    expect(strip).toHaveTextContent(/Privacy & Security Boundaries/i);
    expect(strip).toHaveTextContent(/Locked files/i);
    expect(strip).toHaveTextContent(/WebRTC transit encryption/i);
    expect(strip).toHaveTextContent(/metadata stored on the server/i);
    expect(strip).toHaveTextContent(/public ledger or chain records/i);
    expect(strip.textContent).not.toMatch(/zero[- ]tracking/i);
  });

  it("renders perceptual CIELAB swatches, Reed-Solomon dropped-wavelength recovery, and canonical exact text in the inspector", () => {
    render(
      <MultiLaneWaveHub
        waveAddress="wnsp://Ψ(110,7,V)/lotrxz"
        walletAddress="NXT-1234-ABCD"
      />,
    );

    fireEvent.click(screen.getByTestId("toggle-hub-inspector"));
    expect(screen.getByTestId("hub-inspector-swatches")).toBeInTheDocument();
    expect(screen.getByTestId("hub-key-check-resilience")).toBeInTheDocument();
    expect(screen.getByTestId("hub-key-check-swatches").children).toHaveLength(7);
    expect(screen.getByTestId("hub-key-check-rs-status")).toHaveTextContent(/0 dropped symbols/i);

    const canonicalText = screen.getByTestId("hub-key-check-canonical-text").textContent ?? "";
    expect(canonicalText.startsWith("WLS2:L0:P2:")).toBe(true);
    const decoded = decodeCanonicalSpectralText(canonicalText);
    expect(decoded.frame.length).toBe(7);

    fireEvent.click(screen.getByLabelText(/Simulate dropped wavelength/i));
    expect(screen.getByTestId("hub-key-check-rs-status")).toHaveTextContent(
      /Reed-Solomon \(\+2 parity\) recovered 1 dropped wavelength bit-exact/i,
    );
  });

  it("renders 6 perceptual CIELAB swatches in Wave Vault SpectralGapKeyCheck without breaking verification text", () => {
    const fp = "a3f90b12c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f";
    render(
      <SpectralGapKeyCheck
        hexDigest={fp}
        label="Your spectral key check"
        testId="vault-own-spectral-key-check"
      />,
    );

    const container = screen.getByTestId("vault-own-spectral-key-check");
    expect(container).toHaveTextContent("Your spectral key check:");
    expect(container).toHaveTextContent("WLS_SPECTRAL_GAP/1");
    expect(screen.getByTestId("vault-own-spectral-key-check-swatches").children).toHaveLength(6);
  });
});
