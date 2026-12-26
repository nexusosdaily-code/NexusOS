import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Crosshair } from "lucide-react";

/**
 * Signed-in view of the Compression Explorer: the account's own spectral
 * channel and the exact sats it currently pays for each paid service.
 * Read-only: quotes come from the same server calculation that charges the
 * fee, and nothing here can charge, reserve or move funds.
 */

export type MyPhysics = {
  username: string;
  channel: { wdm: number; oam: number; pol: string; nm: number; band: string; psi: string; frequencyTHz: string };
};

type Quote = { service: string; amountSats: string; payTo: string; asset: "SATS"; notice: string };

const QUOTES = [
  { key: "document_create", query: "service=document_create", label: "Create a secure document", note: "" },
  { key: "file_upload", query: `service=file_upload&size=${10 * 1024 * 1024}`, label: "Upload a 10 MB file", note: "Files up to 5 MB are free." },
  { key: "api_key", query: "service=api_key", label: "Create an API key", note: "Flat fee, the same on every channel." },
] as const;

async function getJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  const r = await fetch(url, { credentials: "include", signal });
  if (r.status === 401 || r.status === 403) return null;
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json() as Promise<T>;
}

export function useMyPhysics() {
  return useQuery<MyPhysics | null>({
    queryKey: ["/api/physics/my"],
    queryFn: ({ signal }) => getJson<MyPhysics>("/api/physics/my", signal),
    staleTime: 60_000,
    retry: false,
  });
}

function sats(v: string) {
  try { return BigInt(v).toLocaleString("en-US"); } catch { return v; }
}

function FeeRow({ q }: { q: typeof QUOTES[number] }) {
  const { data, isPending, isError } = useQuery<Quote | null>({
    queryKey: ["/api/service-fees/quote", q.key],
    queryFn: ({ signal }) => getJson<Quote>(`/api/service-fees/quote?${q.query}`, signal),
    staleTime: 0,
    retry: false,
  });
  const value = isPending ? "…" : isError || !data ? "Unavailable" : data.amountSats === "0" ? "Free" : `${sats(data.amountSats)} sats`;
  return (
    <div className="flex items-start justify-between gap-3 border border-white/5 rounded-lg px-3 py-2" data-testid={`fee-${q.key}`}>
      <div>
        <div className="text-[10px] text-white/60">{q.label}</div>
        {q.note && <div className="text-[8px] text-white/25 mt-0.5">{q.note}</div>}
      </div>
      <div className={`text-[11px] font-bold whitespace-nowrap ${isError ? "text-amber-400" : "text-emerald-400"}`}>{value}</div>
    </div>
  );
}

export function MyChannelFees({ me, loading, color, onJump }: {
  me: MyPhysics | null | undefined; loading: boolean; color: string; onJump: (nm: number) => void;
}) {
  if (loading) return <div className="border border-white/10 rounded-xl p-5 text-[10px] text-white/30" data-testid="my-channel-loading">Loading your channel…</div>;
  if (!me) return (
    <div className="border border-white/10 rounded-xl p-5 text-[11px] text-white/50" data-testid="my-channel-signed-out">
      <Link href="/auth"><span className="text-orange-400 underline cursor-pointer">Sign in</span></Link> to see your own channel on the curve and the exact sats you pay for each service.
    </div>
  );
  const { channel } = me;
  return (
    <section className="border rounded-xl p-5" style={{ borderColor: color + "40", background: color + "08" }} data-testid="my-channel" aria-labelledby="my-channel-title">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 id="my-channel-title" className="text-[9px] uppercase tracking-widest text-white/40">Your channel and fees</h2>
        <button type="button" onClick={() => onJump(channel.nm)} data-testid="button-jump-my-channel"
          className="min-h-11 inline-flex items-center gap-2 px-3 rounded-lg border text-[10px] font-bold hover:bg-white/5 transition-colors"
          style={{ borderColor: color + "66", color }}>
          <Crosshair size={12} /> Show my channel on the curve
        </button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        {[
          { label: "Channel", value: channel.psi },
          { label: "Wavelength", value: `${channel.nm.toFixed(2)} nm` },
          { label: "Band", value: channel.band },
          { label: "Frequency", value: `${channel.frequencyTHz} THz` },
        ].map(({ label, value }) => (
          <div key={label} className="border border-white/5 rounded-lg px-3 py-2">
            <div className="text-[8px] text-white/25 mb-0.5">{label}</div>
            <div className="text-[11px] font-bold" style={{ color }} data-testid={`my-channel-${label.toLowerCase()}`}>{value}</div>
          </div>
        ))}
      </div>
      <div className="space-y-2">
        {QUOTES.map(q => <FeeRow key={q.key} q={q} />)}
      </div>
      <p className="text-[9px] text-white/30 mt-3 leading-relaxed">
        These are live quotes from the same calculation used when you pay. Viewing them charges nothing. Paid actions go from your internal sats to the public reserve and are recorded by wallet address in Explorer with a .wlsproof and block link.
      </p>
    </section>
  );
}
