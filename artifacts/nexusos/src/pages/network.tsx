import { useAuth } from "@/hooks/use-auth";
import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  ArrowLeft, Radio, Wifi, Plus, Zap, Eye, RefreshCw, Atom, Globe, Activity, LogIn, AlertCircle, Layers, Signal
} from "lucide-react";
import { getAuthHeaders } from "@/lib/queryClient";

// ── Physics helpers ───────────────────────────────────────────────────────────
function nmToColor(nm: number): string {
  if (nm < 450) return "#6600cc";
  if (nm < 495) return "#0044ff";
  if (nm < 520) return "#00aaff";
  if (nm < 565) return "#00cc44";
  if (nm < 590) return "#aacc00";
  if (nm < 625) return "#ffaa00";
  return "#ff3300";
}

function nmToband(nm: number): string {
  if (nm < 450) return "VIOLET";
  if (nm < 495) return "BLUE";
  if (nm < 520) return "CYAN";
  if (nm < 565) return "GREEN";
  if (nm < 590) return "YELLOW";
  if (nm < 625) return "ORANGE";
  return "RED";
}

function ceEncode(name: string): { nm: number; thz: number; psi: string; band: string } {
  if (!name) return { nm: 580, thz: 517, psi: "Ψ(100,0,H)", band: "YELLOW" };
  const codes = name.toUpperCase().split("").map(c => c.charCodeAt(0)).filter(c => c >= 32 && c <= 126);
  const avg = codes.reduce((a, b) => a + b, 0) / codes.length;
  const nm = 380 + ((avg - 32) / 94) * 400;
  const thz = parseFloat((299792458 / (nm * 1e-9) / 1e12).toFixed(2));
  const wdm = Math.floor((nm - 380) / 4) + 1;
  const oam = codes.reduce((a, b) => a + b, 0) % 100;
  const pol = codes.length % 2 === 0 ? "H" : "V";
  return { nm: parseFloat(nm.toFixed(2)), thz, psi: `Ψ(${wdm},${oam},${pol})`, band: nmToband(nm) };
}

function fmtBeacon(ts: string): string {
  const diff = Date.now() - new Date(ts).getTime();
  if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  return `${Math.floor(diff / 3600000)}h ago`;
}

interface Node {
  id: string;
  name: string;
  purpose?: string;
  wavelengthNm: string;
  frequencyThz: string;
  psiChannel: string;
  emissionBand: string;
  status: string;
  capabilities: string[];
  lastBeaconAt: string;
  createdAt: string;
}

interface MyPhysics {
  username: string;
  channel: { wdm: number; oam: number; pol: string; nm: number; band: string; psi: string };
}

export default function NetworkPage() {
  const qc = useQueryClient();
  const [showRegister, setShowRegister] = useState(false);
  const [form, setForm] = useState({ name: "", purpose: "", endpoint: "", capabilities: "" });
  const [preview, setPreview] = useState<ReturnType<typeof ceEncode> | null>(null);
  const { isAuthenticated: isLoggedIn } = useAuth();

  // Fetch the logged-in user's spectral identity
  const { data: myPhysics } = useQuery<MyPhysics>({
    queryKey: ["/api/physics/my"],
    enabled: isLoggedIn,
    queryFn: async () => {
      const res = await fetch("/api/physics/my", {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Not authenticated");
      return res.json();
    },
  });

  // IDs of the signed-in user's own nodes (the public list carries no owner info)
  const { data: mine } = useQuery<{ ids: string[] }>({
    queryKey: ["/api/network/nodes/mine"],
    enabled: isLoggedIn,
    refetchInterval: 8_000,
    queryFn: async () => {
      const res = await fetch("/api/network/nodes/mine", {
        credentials: "include",
        headers: { ...getAuthHeaders() },
      });
      if (!res.ok) throw new Error("Failed to load your nodes");
      return res.json();
    },
  });
  const myNodeIds = new Set(mine?.ids ?? []);

  const { data, isLoading, dataUpdatedAt } = useQuery<{ nodes: Node[]; total: number; active: number }>({
    queryKey: ["/api/network/nodes"],
    refetchInterval: 8_000,
    queryFn: async () => {
      const res = await fetch("/api/network/nodes");
      if (!res.ok) throw new Error("Failed to load nodes");
      return res.json();
    },
  });

  const registerMutation = useMutation({
    mutationFn: async (body: object) => {
      if (!isLoggedIn) throw new Error("LOGIN_REQUIRED");
      const res = await fetch("/api/network/nodes/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) throw new Error("LOGIN_REQUIRED");
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ error: "Registration failed" }));
        throw new Error(errBody.error || "Registration failed");
      }
      return res.json();
    },
    onSuccess: async (data) => {
      setShowRegister(false);
      setForm({ name: "", purpose: "", endpoint: "", capabilities: "" });
      setPreview(null);
      // Force immediate refetch so the new node appears instantly
      await qc.refetchQueries({ queryKey: ["/api/network/nodes"] });
      await qc.refetchQueries({ queryKey: ["/api/network/nodes/mine"] });
    },
  });

  const beaconMutation = useMutation({
    mutationFn: async (nodeId: string) => {
      const res = await fetch(`/api/network/nodes/${encodeURIComponent(nodeId)}/beacon`, {
        method: "POST",
        headers: { ...getAuthHeaders() },
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/api/network/nodes"] }),
  });

  const nodes: Node[] = data?.nodes ?? [];

  // Spectrum position for each node
  const spectrumNodes = nodes.map(n => ({
    ...n,
    pct: ((parseFloat(n.wavelengthNm) - 380) / 400) * 100,
  }));

  return (
    <div className="min-h-screen bg-black text-white flex flex-col" style={{ fontFamily: "monospace" }}>

      {/* Header */}
      <div className="border-b border-white/10 px-4 sm:px-6 py-3 sm:py-4 flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
          <Link href="/nexus-command" aria-label="Back to Nexus Command" className="text-white/30 hover:text-white/60 transition-colors inline-flex"><ArrowLeft size={15} /><span className="sr-only">Back to Nexus Command</span></Link>
          <div className="flex items-center gap-2">
            <Globe size={13} className="text-emerald-400 flex-shrink-0" />
            <h1 className="text-xs sm:text-sm font-bold tracking-wider text-emerald-400 m-0 p-0 leading-none">SPECTRAL NETWORK</h1>
            <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse flex-shrink-0" />
          </div>
          <span className="text-white/20 text-[9px] sm:text-[10px]">Node visibility via CE→SE emission · Λ=hf/c²</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <span className="text-white/20 text-[9px]">
            {data ? `${data.active} active · ${data.total} total` : "Loading…"}
          </span>
          <button onClick={() => qc.invalidateQueries({ queryKey: ["/api/network/nodes"] })}
            aria-label="Refresh network nodes"
            className="text-white/30 hover:text-white/60 transition-colors">
            <RefreshCw size={12} aria-hidden="true" />
          </button>
          {isLoggedIn ? (
            <button
              onClick={() => setShowRegister(v => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400/30 text-emerald-400/70 hover:text-emerald-400 hover:border-emerald-400/50 transition-all text-[10px] whitespace-nowrap"
              data-testid="button-register-node"
            >
              <Plus size={10} /> Register node
            </button>
          ) : (
            <Link href="/auth">
              <button
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/20 text-white/40 hover:text-white/70 hover:border-white/30 transition-all text-[10px] whitespace-nowrap"
                data-testid="button-login-to-register"
              >
                <LogIn size={10} /> Log in to register
              </button>
            </Link>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 sm:space-y-6">

        {/* Your Spectral Identity — shown when logged in */}
        {myPhysics && (() => {
          const { channel, username } = myPhysics;
          const nm = channel.nm;
          const col = nmToColor(nm);
          const uri = `wnsp://${channel.psi}/${username.toLowerCase()}`;
          return (
            <div className="border rounded-xl p-4 sm:p-5" style={{ borderColor: col + "35", background: col + "07" }}>
              <div className="flex flex-wrap items-center justify-between gap-2.5 mb-4">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <div className="w-2 h-2 rounded-full animate-pulse flex-shrink-0" style={{ background: col, boxShadow: `0 0 8px ${col}` }} />
                  <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: col }}>Your Spectral Identity</span>
                  <span className="text-white/20 text-[9px]">— your node name IS your wavelength address, derived from physics</span>
                </div>
                <button
                  onClick={() => {
                    setForm(f => ({ ...f, name: username, purpose: `${username}'s node — ${channel.band} band`, capabilities: "messaging,storage" }));
                    setPreview(ceEncode(username));
                    setShowRegister(true);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[10px] font-bold hover:opacity-90 transition-all flex-shrink-0 whitespace-nowrap"
                  style={{ borderColor: col + "50", color: col, background: col + "15" }}
                  data-testid="button-announce-my-node"
                >
                  <Radio size={10} /> Announce My Node
                </button>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3 mb-4">
                {[
                  { label: "Username → Node Name", value: username, color: col },
                  { label: "Ψ Channel", value: channel.psi, color: "#06b6d4" },
                  { label: "λ emission", value: `${nm.toFixed(2)}nm`, color: col },
                  { label: "Band", value: channel.band, color: col },
                ].map(({ label, value, color }) => (
                  <div key={label} className="border border-white/5 rounded-lg px-2.5 sm:px-3 py-2 sm:py-2.5 min-w-0">
                    <div className="text-[8px] text-white/25 mb-1 truncate">{label}</div>
                    <div className="text-[11px] font-bold truncate" style={{ color }}>{value}</div>
                  </div>
                ))}
              </div>

              <div className="h-1 rounded-full mb-3" style={{ background: `linear-gradient(to right, ${nmToColor(nm - 30)}, ${col}, ${nmToColor(nm + 30)})` }} />

              <div className="flex flex-wrap items-center gap-2 px-2.5 py-2 rounded-lg border border-white/6 mb-3" style={{ background: "rgba(0,0,0,0.35)" }}>
                <Radio size={9} style={{ color: col }} className="flex-shrink-0" />
                <span className="font-mono text-[10px] font-bold break-all" style={{ color: col + "cc" }}>{uri}</span>
                <span className="text-white/15 text-[8px] sm:ml-auto">Your permanent DNS-free address · No IP · No server</span>
              </div>

              {/* Spectral proximity — nearby nodes */}
              {(() => {
                const nearby = nodes
                  .filter(n => Math.abs(parseFloat(n.wavelengthNm) - nm) <= 60)
                  .sort((a, b) => Math.abs(parseFloat(a.wavelengthNm) - nm) - Math.abs(parseFloat(b.wavelengthNm) - nm))
                  .slice(0, 5);
                if (!nearby.length) return null;
                return (
                  <div>
                    <div className="text-white/20 text-[8px] uppercase tracking-widest mb-2 flex items-center gap-1">
                      <Signal size={8} /> Spectral peers within ±60nm of your channel ({nearby.length})
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {nearby.map(n => {
                        const pnm = parseFloat(n.wavelengthNm);
                        const pcol = nmToColor(pnm);
                        const delta = (pnm - nm).toFixed(1);
                        return (
                          <div key={n.id} className="flex items-center gap-1.5 border border-white/6 rounded-full px-2.5 py-1" style={{ background: pcol + "0a" }}>
                            <div className="w-1.5 h-1.5 rounded-full" style={{ background: pcol, boxShadow: `0 0 4px ${pcol}` }} />
                            <span className="text-[9px] font-bold" style={{ color: pcol }}>{n.name}</span>
                            <span className="text-white/20 text-[8px]">{parseFloat(delta) >= 0 ? "+" : ""}{delta}nm</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          );
        })()}

        {/* Register form */}
        {showRegister && (
          <div className="border border-emerald-400/20 rounded-xl p-5" style={{ background: "rgba(52,211,153,0.03)" }}>
            <div className="text-emerald-400/60 text-[10px] uppercase tracking-widest mb-4">Register Your Node</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-3">
                <div>
                  <label className="text-white/30 text-[9px] uppercase tracking-widest block mb-1">Node name *</label>
                  <input
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-[11px] text-white outline-none placeholder-white/20 focus:border-emerald-400/40"
                    placeholder="e.g. MyDataNode, AuthService, MediaHub"
                    value={form.name}
                    onChange={e => {
                      setForm(f => ({ ...f, name: e.target.value }));
                      setPreview(e.target.value ? ceEncode(e.target.value) : null);
                    }}
                    data-testid="input-node-name"
                  />
                </div>
                <div>
                  <label className="text-white/30 text-[9px] uppercase tracking-widest block mb-1">Purpose</label>
                  <input
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-[11px] text-white outline-none placeholder-white/20 focus:border-white/20"
                    placeholder="What does this node do?"
                    value={form.purpose}
                    onChange={e => setForm(f => ({ ...f, purpose: e.target.value }))}
                    data-testid="input-node-purpose"
                  />
                </div>
                <div>
                  <label className="text-white/30 text-[9px] uppercase tracking-widest block mb-1">Endpoint (optional)</label>
                  <input
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-[11px] text-white outline-none placeholder-white/20 focus:border-white/20"
                    placeholder="https://mynode.example.com"
                    value={form.endpoint}
                    onChange={e => setForm(f => ({ ...f, endpoint: e.target.value }))}
                    data-testid="input-node-endpoint"
                  />
                </div>
                <div>
                  <label className="text-white/30 text-[9px] uppercase tracking-widest block mb-1">Capabilities (comma-separated)</label>
                  <input
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-[11px] text-white outline-none placeholder-white/20 focus:border-white/20"
                    placeholder="messaging, storage, compute"
                    value={form.capabilities}
                    onChange={e => setForm(f => ({ ...f, capabilities: e.target.value }))}
                    data-testid="input-node-capabilities"
                  />
                </div>
              </div>

              {/* CE→SE preview */}
              <div className="border border-white/5 rounded-xl p-4 flex flex-col justify-between" style={{ background: "rgba(255,255,255,0.02)" }}>
                <div className="text-white/30 text-[9px] uppercase tracking-widest mb-3">CE→SE Preview</div>
                {preview ? (
                  <div className="space-y-3">
                    <div className="h-3 rounded-full w-full" style={{ background: `linear-gradient(to right, ${nmToColor(preview.nm - 20)}, ${nmToColor(preview.nm)}, ${nmToColor(preview.nm + 20)})` }} />
                    <div className="space-y-1.5">
                      {[
                        { label: "Wavelength", value: `${preview.nm}nm`, color: nmToColor(preview.nm) },
                        { label: "Frequency",  value: `${preview.thz} THz`, color: "#a78bfa" },
                        { label: "Ψ Channel",  value: preview.psi, color: "#06b6d4" },
                        { label: "Band",       value: preview.band, color: nmToColor(preview.nm) },
                      ].map(({ label, value, color }) => (
                        <div key={label} className="flex justify-between items-center">
                          <span className="text-white/30 text-[9px]">{label}</span>
                          <span className="text-[10px] font-bold" style={{ color }}>{value}</span>
                        </div>
                      ))}
                    </div>
                    {/* Spectral URI preview */}
                    <div className="border border-white/8 rounded-lg px-2.5 py-2 space-y-0.5" style={{ background: "rgba(0,0,0,0.3)" }}>
                      <div className="text-white/20 text-[8px] uppercase tracking-wider">Spectral URI</div>
                      <div className="font-mono text-[9px] font-bold truncate" style={{ color: nmToColor(preview.nm) }}>
                        wnsp://{preview.psi}/{form.name.toLowerCase().replace(/[^a-z0-9]/g, "-") || "node"}
                      </div>
                    </div>
                    <div className="text-white/20 text-[9px] leading-relaxed">
                      This node will be visible to other nodes listening in the {preview.band.toLowerCase()} band of the spectrum.
                    </div>
                  </div>
                ) : (
                  <div className="text-white/15 text-[10px] text-center py-6">
                    Type a node name to see its spectral address
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-3 mt-4">
              <button
                onClick={() => {
                  if (!form.name) return;
                  const caps = form.capabilities.split(",").map(s => s.trim()).filter(Boolean);
                  registerMutation.mutate({
                    name: form.name,
                    purpose: form.purpose || undefined,
                    endpoint: form.endpoint || undefined,
                    capabilities: caps,
                  });
                }}
                disabled={!form.name || registerMutation.isPending}
                className="px-4 py-2 rounded-lg border border-emerald-400/40 text-emerald-400 text-[11px] font-bold hover:border-emerald-400/70 disabled:opacity-40 transition-all"
                data-testid="button-submit-node"
              >
                {registerMutation.isPending ? "Registering…" : "Register & Emit"}
              </button>
              <button onClick={() => setShowRegister(false)} className="text-white/30 text-[10px] hover:text-white/50">Cancel</button>
              {registerMutation.isError && (
                <div className="flex items-center gap-1.5">
                  <AlertCircle size={11} className="text-red-400 flex-shrink-0" />
                  {(registerMutation.error as Error).message === "LOGIN_REQUIRED" ? (
                    <span className="text-red-400 text-[10px]">
                      You need to{" "}
                      <Link href="/auth">
                        <span className="underline cursor-pointer hover:text-red-300">log in</span>
                      </Link>{" "}
                      to register a node.
                    </span>
                  ) : (
                    <span className="text-red-400 text-[10px]">{(registerMutation.error as Error).message}</span>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Spectrum visibility bar */}
        <div className="border border-white/10 rounded-xl p-5" style={{ background: "rgba(255,255,255,0.01)" }}>
          <div className="text-white/30 text-[10px] uppercase tracking-widest mb-4 flex items-center gap-2">
            <Eye size={11} /> Spectrum Visibility — Active Nodes by Emission Wavelength
          </div>

          {/* Spectrum gradient bar */}
          <div className="relative h-12 rounded-lg overflow-visible mb-6" style={{
            background: "linear-gradient(to right, #8b00ff, #6600cc, #0044ff, #00aaff, #00cc44, #aacc00, #ffaa00, #ff3300)"
          }}>
            {/* Node indicators */}
            {spectrumNodes.map(node => {
              const col = nmToColor(parseFloat(node.wavelengthNm));
              const isActive = node.status === "active";
              return (
                <div
                  key={node.id}
                  className="absolute -top-1 flex flex-col items-center"
                  style={{ left: `${node.pct}%`, transform: "translateX(-50%)" }}
                  title={`${node.name} · ${node.psiChannel} · ${parseFloat(node.wavelengthNm).toFixed(1)}nm`}
                >
                  {/* Emission glow */}
                  <div className={`w-3 h-3 rounded-full border-2 border-white/60 ${isActive ? "animate-pulse" : "opacity-40"}`}
                    style={{ background: col, boxShadow: isActive ? `0 0 8px ${col}` : "none" }} />
                  {/* Downward line */}
                  <div className="w-px h-4" style={{ background: col + "80" }} />
                </div>
              );
            })}
          </div>

          {/* Wavelength ruler */}
          <div className="flex justify-between text-[8px] text-white/20 -mt-2">
            <span>380nm · VIOLET</span>
            <span>450nm · BLUE</span>
            <span>530nm · GREEN</span>
            <span>590nm · YELLOW</span>
            <span>625nm · ORANGE</span>
            <span>780nm · RED</span>
          </div>
        </div>

        {/* Band distribution stats */}
        {nodes.length > 0 && (() => {
          const BANDS = [
            { name: "VIOLET",  min: 380, max: 450, color: "#6600cc", auth: "SYSTEM" },
            { name: "BLUE",    min: 450, max: 495, color: "#0044ff", auth: "AUTH"   },
            { name: "CYAN",    min: 495, max: 520, color: "#00aaff", auth: "STREAM" },
            { name: "GREEN",   min: 520, max: 565, color: "#00cc44", auth: "LOGIC"  },
            { name: "YELLOW",  min: 565, max: 590, color: "#aacc00", auth: "INTERFACE" },
            { name: "ORANGE",  min: 590, max: 625, color: "#ffaa00", auth: "EVENT"  },
            { name: "RED",     min: 625, max: 780, color: "#ff3300", auth: "STORAGE"},
          ];
          const counts = BANDS.map(b => ({
            ...b,
            count: nodes.filter(n => {
              const nm = parseFloat(n.wavelengthNm);
              return nm >= b.min && nm < b.max;
            }).length,
          }));
          const maxCount = Math.max(...counts.map(b => b.count), 1);
          return (
            <div className="border border-white/10 rounded-xl p-5" style={{ background: "rgba(255,255,255,0.01)" }}>
              <div className="text-white/30 text-[10px] uppercase tracking-widest mb-4 flex items-center gap-2">
                <Layers size={11} /> Authority Band Distribution — {nodes.length} node{nodes.length !== 1 ? "s" : ""}
              </div>
              <div className="space-y-2">
                {counts.map(({ name, count, color, auth }) => (
                  <div key={name} className="flex items-center gap-3">
                    <div className="text-[8px] font-bold w-14 flex-shrink-0" style={{ color }}>{name}</div>
                    <div className="flex-1 h-3 rounded-full overflow-hidden bg-white/5">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: count > 0 ? `${Math.max(6, (count / maxCount) * 100)}%` : "0%",
                          background: count > 0 ? color : "transparent",
                          boxShadow: count > 0 ? `0 0 6px ${color}60` : "none",
                        }}
                      />
                    </div>
                    <div className="text-[9px] font-bold w-6 text-right flex-shrink-0" style={{ color: count > 0 ? color : "#374151" }}>{count}</div>
                    <div className="text-[8px] text-white/20 w-20 flex-shrink-0">{auth}</div>
                  </div>
                ))}
              </div>
              <div className="mt-3 text-[8px] text-white/15 flex items-center gap-1">
                <Signal size={8} /> Shorter wavelength = higher authority = higher energy = higher fee multiplier (E=hf)
              </div>
            </div>
          );
        })()}

        {/* Node list */}
        {isLoading && (
          <div className="text-white/20 text-[11px] text-center py-16 animate-pulse">Scanning spectral bands…</div>
        )}

        {!isLoading && nodes.length === 0 && (
          <div className="border border-white/5 rounded-xl p-10 text-center" style={{ background: "rgba(255,255,255,0.01)" }}>
            <Globe size={28} className="text-white/10 mx-auto mb-3" />
            <div className="text-white/30 text-sm font-bold mb-1">No nodes visible yet</div>
            <div className="text-white/15 text-[11px] leading-relaxed max-w-sm mx-auto mb-4">
              Be the first to register a node. Once registered it will emit at its CE→SE wavelength and become visible to all other nodes on the spectral network.
            </div>
            {isLoggedIn ? (
              <button
                onClick={() => setShowRegister(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-emerald-400/30 text-emerald-400/70 hover:text-emerald-400 hover:border-emerald-400/50 transition-all text-[11px]"
              >
                <Plus size={11} /> Register the first node
              </button>
            ) : (
              <Link href="/auth">
                <button className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-white/20 text-white/40 hover:text-white/60 transition-all text-[11px]">
                  <LogIn size={11} /> Log in to register
                </button>
              </Link>
            )}
          </div>
        )}

        {nodes.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {nodes.map(node => {
              const nm = parseFloat(node.wavelengthNm);
              const thz = parseFloat(node.frequencyThz);
              const col = nmToColor(nm);
              const isActive = node.status === "active";
              const caps = Array.isArray(node.capabilities) ? node.capabilities : [];
              return (
                <div key={node.id} className="border rounded-xl p-4 transition-all hover:border-white/20"
                  style={{ borderColor: isActive ? col + "30" : "rgba(255,255,255,0.06)", background: isActive ? col + "06" : "rgba(255,255,255,0.01)" }}
                  data-testid={`node-${node.id}`}>

                  {/* Node header */}
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <div className={`w-2 h-2 rounded-full flex-shrink-0 ${isActive ? "animate-pulse" : ""}`}
                        style={{ background: isActive ? col : "#374151", boxShadow: isActive ? `0 0 6px ${col}` : "none" }} />
                      <div>
                        <div className="text-[11px] font-bold" style={{ color: isActive ? col : "#6b7280" }}>{node.name}</div>
                        <div className="text-[9px] text-white/30">{node.psiChannel}</div>
                      </div>
                    </div>
                    <div className="text-[8px] px-1.5 py-0.5 rounded-full" style={{ background: col + "15", color: col }}>
                      {node.emissionBand}
                    </div>
                  </div>

                  {/* Spectral URI */}
                  <div className="flex items-center gap-1.5 mb-2.5 px-2 py-1.5 rounded-lg border border-white/6" style={{ background: "rgba(0,0,0,0.3)" }}>
                    <Radio size={8} style={{ color: col }} className="flex-shrink-0" />
                    <span className="font-mono text-[8px] truncate" style={{ color: col + "cc" }}>
                      {node.psiChannel ? `wnsp://${node.psiChannel}/${node.name.toLowerCase().replace(/[^a-z0-9]/g, "-")}` : "—"}
                    </span>
                  </div>

                  {/* Emission bar */}
                  <div className="h-1 rounded-full mb-3" style={{
                    background: `linear-gradient(to right, ${nmToColor(nm - 30)}, ${col}, ${nmToColor(nm + 30)})`
                  }} />

                  {/* Physics */}
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    {[
                      { label: "λ emission", value: `${nm.toFixed(1)}nm`, color: col },
                      { label: "Frequency",  value: `${thz} THz`,         color: "#a78bfa" },
                    ].map(({ label, value, color }) => (
                      <div key={label} className="border border-white/5 rounded-lg px-2 py-1.5">
                        <div className="text-[8px] text-white/30">{label}</div>
                        <div className="text-[10px] font-bold" style={{ color }}>{value}</div>
                      </div>
                    ))}
                  </div>

                  {/* Purpose */}
                  {node.purpose && (
                    <div className="text-[9px] text-white/30 mb-2 leading-relaxed">{node.purpose}</div>
                  )}

                  {/* Capabilities */}
                  {caps.length > 0 && (
                    <div className="flex flex-wrap gap-1 mb-3">
                      {caps.map(cap => (
                        <span key={cap} className="text-[8px] px-1.5 py-0.5 rounded-full border border-white/10 text-white/40">
                          {cap}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Footer */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1 text-white/20 text-[8px]">
                      <Activity size={8} />
                      <span>beacon {fmtBeacon(node.lastBeaconAt)}</span>
                    </div>
                    {myNodeIds.has(node.id) && <button
                      onClick={() => beaconMutation.mutate(node.id)}
                      className="flex items-center gap-1 text-[8px] px-2 py-1 rounded border border-white/10 text-white/30 hover:text-white/60 hover:border-white/20 transition-all"
                      data-testid={`button-beacon-${node.id}`}
                    >
                      <Zap size={8} /> Beacon
                    </button>}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Foundation note */}
        <div className="border border-amber-400/10 rounded-xl p-5 text-center" style={{ background: "rgba(251,191,36,0.02)" }}>
          <div className="text-amber-400/50 text-[9px] uppercase tracking-widest mb-2 flex items-center justify-center gap-2">
            <Atom size={9} /> Layer 0 Substrate · November 2025 · AGPL-3.0
          </div>
          <div className="text-white/25 text-[10px] leading-relaxed max-w-lg mx-auto">
            Each node's name is CE→SE encoded to produce its emission wavelength. Nodes become visible by emitting at that frequency.
            No central registry. No IP allocation. The name of a node <em className="text-white/40">is</em> its address, derived from physics.
          </div>
        </div>
      </div>
    </div>
  );
}
