// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import WalletMediaLinks from "./wallet-media-links";

vi.mock("wouter", () => ({
  Link: ({ href, ...props }: React.ComponentProps<"a">) => <a href={href} {...props} />,
}));

afterEach(cleanup);

describe("WalletMediaLinks", () => {
  it("provides the seven clearly labelled destinations as plain navigation", () => {
    render(<WalletMediaLinks surface="wallet" />);
    const expected = [
      ["/workspace/transmission", "P2P send or receive files"],
      ["/workspace/transmission?offer=broadcast", "Offer a file publicly"],
      ["/streaming?create=public", "Set up a public livestream"],
      ["/streaming?create=private#private-call-setup", "Set up a private two-way call"],
      ["/streaming?create=private", "Set up a private livestream"],
      ["/lightning-wallet?tab=send", "Send sats or make a payment"],
      ["/p2p", "Browse the held-payment marketplace"],
    ];

    for (const [href, label] of expected) {
      const link = screen.getByRole("link", { name: new RegExp(label, "i") });
      expect(link).toHaveAttribute("href", href);
    }
    expect(screen.getByText(/navigation never sends files, starts media, or moves money/i)).toBeInTheDocument();
    expect(screen.getByText(/files are shared only after receiver acceptance/i)).toBeInTheDocument();
    expect(screen.getByText(/visible to anyone who can access this website/i)).toBeInTheDocument();
    expect(screen.getByText(/purchases and tips require confirmation/i)).toBeInTheDocument();
  });

  it("shows only a supplied wave address and never fabricates one", () => {
    const { rerender } = render(<WalletMediaLinks surface="live" />);
    expect(screen.queryByText(/wnsp:\/\//i)).not.toBeInTheDocument();

    rerender(<WalletMediaLinks surface="p2p" waveAddress="wnsp://account-owned" />);
    expect(screen.getByText("wnsp://account-owned")).toBeInTheDocument();
  });

  it.each(["p2p", "live"] as const)("opens destinations in a new tab from the %s surface", (surface) => {
    render(<WalletMediaLinks surface={surface} />);

    for (const link of screen.getAllByRole("link")) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link).toHaveAccessibleName(/opens in a new tab/i);
    }
    expect(screen.getByRole("note")).toHaveTextContent("Each destination opens in a new tab");
  });

  it("keeps wallet-origin navigation in the current tab", () => {
    render(<WalletMediaLinks surface="wallet" />);
    for (const link of screen.getAllByRole("link")) {
      expect(link).not.toHaveAttribute("target", "_blank");
      expect(link).not.toHaveAttribute("rel", "noopener noreferrer");
      expect(link).not.toHaveAccessibleName(/opens in a new tab/i);
    }
  });

  it("renders navigation only without transaction or camera side effects", () => {
    const fetchSpy = vi.spyOn(window, "fetch");
    const cameraSpy = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: cameraSpy, getDisplayMedia: cameraSpy },
    });

    render(<WalletMediaLinks surface="wallet" waveAddress="wnsp://fixture" />);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(cameraSpy).not.toHaveBeenCalled();
    expect(screen.getAllByRole("link")).toHaveLength(7);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
