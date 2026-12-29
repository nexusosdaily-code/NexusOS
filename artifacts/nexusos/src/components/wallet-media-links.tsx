import { Link } from "wouter";
import {
  ArrowDownToLine,
  ArrowUpRight,
  Radio,
  Phone,
  Send,
  ShieldCheck,
  ShoppingBag,
  Wallet,
  Waves,
} from "lucide-react";

type WalletMediaLinksProps = {
  surface: "wallet" | "p2p" | "live";
  waveAddress?: string;
};

const destinations = [
  {
    href: "/workspace/transmission",
    label: "P2P send or receive files",
    detail: "Choose a recipient or receive a file.",
    icon: ArrowDownToLine,
    tone: "text-cyan-200",
  },
  {
    href: "/workspace/transmission?offer=broadcast",
    label: "Offer a file publicly",
    detail: "Offer to online accounts with broadcast reception on; each receiver must accept.",
    icon: ArrowUpRight,
    tone: "text-sky-200",
  },
  {
    href: "/streaming?create=public",
    label: "Set up a public livestream",
    detail: "Public means visible to anyone who can access this website.",
    icon: Radio,
    tone: "text-rose-200",
  },
  {
    href: "/streaming?create=private#private-call-setup",
    label: "Set up a private two-way call",
    detail: "Invite a person to a private room, then invite them to a call once they join. Each participant chooses their devices.",
    icon: Phone,
    tone: "text-purple-200",
  },
  {
    href: "/streaming?create=private",
    label: "Set up a private livestream",
    detail: "Choose invitees in the existing setup flow.",
    icon: Waves,
    tone: "text-violet-200",
  },
  {
    href: "/lightning-wallet?tab=send",
    label: "Send sats or make a payment",
    detail: "Uses the existing wallet confirmation flow.",
    icon: Send,
    tone: "text-amber-200",
  },
  {
    href: "/p2p",
    label: "Browse the held-payment marketplace",
    detail: "Purchases use the existing buyer-accepted sats hold.",
    icon: ShoppingBag,
    tone: "text-emerald-200",
  },
];

const surfaceHeading = {
  wallet: "Move between wallet, files, calls & live",
  p2p: "Files, calls, live & sats",
  live: "Files, calls, live & sats",
};

export function WalletMediaLinks({ surface, waveAddress }: WalletMediaLinksProps) {
  const ownAddress = waveAddress?.trim();

  return (
    <section
      aria-labelledby={`wallet-media-links-${surface}`}
      className="mb-5 rounded-xl border border-cyan-900/60 bg-slate-950/50 p-4 text-slate-100 sm:p-5"
      data-testid="wallet-media-links"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
            <h2
              id={`wallet-media-links-${surface}`}
              className="text-sm font-semibold tracking-wide text-slate-100"
            >
              {surfaceHeading[surface]}
            </h2>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            These links only open setup pages. Navigation never sends files, starts media, or moves money.
          </p>
        </div>
        {ownAddress && (
          <div className="min-w-0 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 sm:max-w-[45%]">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Your wave address</div>
            <div className="mt-1 break-all font-mono text-xs text-cyan-100">{ownAddress}</div>
          </div>
        )}
      </div>

      <nav aria-label="Wallet, file sharing, private calling, and livestream destinations" className="mt-4 grid gap-2 sm:grid-cols-2">
        {destinations.map(({ href, label, detail, icon: Icon, tone }) => (
          <Link
            key={href}
            href={href}
            target={surface === "wallet" ? undefined : "_blank"}
            rel={surface === "wallet" ? undefined : "noopener noreferrer"}
            aria-label={surface === "wallet" ? label : `${label} (opens in a new tab)`}
            className="group flex min-w-0 items-start gap-3 rounded-lg border border-slate-800/90 bg-slate-900/55 p-3 transition-colors hover:border-cyan-700/70 hover:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone}`} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-slate-200 group-hover:text-white">{label}</span>
              <span className="mt-1 block text-[11px] leading-relaxed text-slate-500">{detail}</span>
            </span>
          </Link>
        ))}
      </nav>

      {surface !== "wallet" && (
        <p className="mt-3 text-[11px] leading-relaxed text-cyan-200/70" role="note">
          Each destination opens in a new tab so this workspace stays open. Mobile browsers may pause background transfers or live media; keep the sending or broadcasting tab active until finished.
        </p>
      )}

      <p className="mt-3 flex items-start gap-2 text-[11px] leading-relaxed text-slate-500">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-700" aria-hidden="true" />
        <span>Files are shared only after receiver acceptance. Purchases and tips require confirmation in their existing flows.</span>
      </p>
    </section>
  );
}

export default WalletMediaLinks;
