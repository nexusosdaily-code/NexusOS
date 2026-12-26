import { useState, useEffect } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Waves, MessageSquare, Video, Share2, Copy, Check, ShieldCheck, Code2, ArrowRight,
} from "lucide-react";

interface PublicLaneAction {
  id: "message" | "video_call" | "p2p_file";
  label: string;
  path: string;
}

interface PublicConnectInvite {
  username: string;
  canonicalUrl: string;
  lanes: PublicLaneAction[];
}

export default function ConnectPage() {
  const [, params] = useRoute("/connect/:username");
  const username = params?.username ? decodeURIComponent(params.username) : "";
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();

  const [invite, setInvite] = useState<PublicConnectInvite | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "not_found" | "error">("loading");
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedHtml, setCopiedHtml] = useState(false);

  useEffect(() => {
    if (!username) {
      setStatus("not_found");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    fetch(`/api/public/connect/${encodeURIComponent(username)}`)
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404 || res.status === 400) {
          setStatus("not_found");
          return;
        }
        if (!res.ok) {
          setStatus("error");
          return;
        }
        const data = (await res.json()) as PublicConnectInvite;
        setInvite(data);
        setStatus("ready");
        document.title = `Connect with @${data.username} — NexusOS`;
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [username]);

  const openLane = (path: string) => {
    if (user) {
      setLocation(path);
      return;
    }
    sessionStorage.setItem("auth_redirect", path);
    setLocation("/auth");
  };

  const copyText = async (text: string, kind: "url" | "html") => {
    try {
      await navigator.clipboard.writeText(text);
      if (kind === "url") {
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 2000);
      } else {
        setCopiedHtml(true);
        setTimeout(() => setCopiedHtml(false), 2000);
      }
      toast({ title: kind === "url" ? "Invite link copied" : "Website link HTML copied" });
    } catch {
      toast({ title: "Copy failed", description: text, variant: "destructive" });
    }
  };

  const laneMeta = (id: PublicLaneAction["id"]) => {
    if (id === "message") {
      return {
        icon: MessageSquare,
        accent: "border-purple-500/40 bg-purple-950/40 hover:bg-purple-900/50 text-purple-100",
        sub: "Private encrypted messaging inside NexusOS",
      };
    }
    if (id === "video_call") {
      return {
        icon: Video,
        accent: "border-emerald-500/40 bg-emerald-950/40 hover:bg-emerald-900/50 text-emerald-100",
        sub: "Direct 1-to-1 private video call lane",
      };
    }
    return {
      icon: Share2,
      accent: "border-cyan-500/40 bg-cyan-950/40 hover:bg-cyan-900/50 text-cyan-100",
      sub: "Direct peer-to-peer file sharing lane",
    };
  };

  const backlinkHtml = invite
    ? `<a href="${invite.canonicalUrl}" rel="noopener">Connect with @${invite.username} on NexusOS</a>`
    : "";

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="border-b border-slate-800 px-4 py-3 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2 text-white font-semibold text-sm">
          <Waves className="w-5 h-5 text-purple-400" />
          <span>NexusOS</span>
        </Link>
        <div className="flex items-center gap-2">
          {user ? (
            <Link href="/inbox">
              <Button size="sm" variant="outline" className="border-slate-700 text-slate-200 text-xs h-8">
                Open Messages
              </Button>
            </Link>
          ) : (
            <Link href="/auth">
              <Button size="sm" variant="outline" className="border-purple-500/40 text-purple-200 text-xs h-8">
                Sign in
              </Button>
            </Link>
          )}
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-6 space-y-5 shadow-xl">
          {status === "loading" && (
            <div className="text-center py-8 space-y-3">
              <Waves className="w-10 h-10 text-purple-400 mx-auto animate-pulse" />
              <p className="text-sm text-slate-400">Loading public lane invite…</p>
            </div>
          )}

          {status === "not_found" && (
            <div className="text-center py-6 space-y-4">
              <div className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center mx-auto">
                <Waves className="w-6 h-6 text-slate-500" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-semibold text-white">Invite not found</h1>
                <p className="text-sm text-slate-400">
                  We could not find a public NexusOS connect link for that username.
                </p>
              </div>
              <Link href="/">
                <Button variant="outline" className="border-slate-700 text-slate-200">
                  Explore NexusOS
                </Button>
              </Link>
            </div>
          )}

          {status === "error" && (
            <div className="text-center py-6 space-y-3">
              <h1 className="text-lg font-semibold text-white">Could not load invite</h1>
              <p className="text-sm text-slate-400">Please try again in a moment.</p>
            </div>
          )}

          {status === "ready" && invite && (
            <>
              <div className="space-y-2 text-center">
                <Badge className="bg-purple-500/15 text-purple-300 border border-purple-500/30">
                  NexusOS Public Lane Invite
                </Badge>
                <h1 className="text-2xl font-bold text-white" data-testid="connect-username">
                  @{invite.username}
                </h1>
                <p className="text-xs text-slate-400">
                  Choose a NexusOS lane below to connect directly on wnsp.io.
                </p>
              </div>

              <div className="space-y-2.5">
                {invite.lanes.map((lane) => {
                  const meta = laneMeta(lane.id);
                  const Icon = meta.icon;
                  return (
                    <button
                      key={lane.id}
                      type="button"
                      onClick={() => openLane(lane.path)}
                      data-testid={`btn-connect-lane-${lane.id}`}
                      className={`w-full flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition ${meta.accent}`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon className="w-5 h-5 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{lane.label}</div>
                          <div className="text-[11px] opacity-75 truncate">{meta.sub}</div>
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 shrink-0 opacity-75" />
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-slate-800 space-y-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void copyText(invite.canonicalUrl, "url")}
                    className="flex-1 border-slate-700 bg-slate-950/60 text-slate-200 text-xs h-9"
                    data-testid="btn-copy-connect-url"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5 mr-1.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 mr-1.5" />}
                    {copiedUrl ? "Link copied" : "Copy Share Link"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void copyText(backlinkHtml, "html")}
                    className="flex-1 border-slate-700 bg-slate-950/60 text-slate-200 text-xs h-9"
                    data-testid="btn-copy-connect-html"
                  >
                    {copiedHtml ? <Check className="w-3.5 h-3.5 mr-1.5 text-emerald-400" /> : <Code2 className="w-3.5 h-3.5 mr-1.5" />}
                    {copiedHtml ? "HTML copied" : "Website Backlink"}
                  </Button>
                </div>
                <p className="text-[11px] text-slate-400 flex items-start gap-1.5 leading-relaxed">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    Private messages, video calls, and P2P transfers require signing in and recipient permission. Strangers cannot contact a member without acceptance.
                  </span>
                </p>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
