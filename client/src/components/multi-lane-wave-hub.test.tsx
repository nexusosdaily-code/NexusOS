// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MultiLaneWaveHub } from "./multi-lane-wave-hub";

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
});
