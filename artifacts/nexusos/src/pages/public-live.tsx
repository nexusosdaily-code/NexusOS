import { useState, useEffect } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Waves, Radio, Users, Copy, Check, Code2, Lock, ArrowRight,
} from "lucide-react";

interface PublicStreamResponse {
  stream: {
    id: string;
    title: string;
    description?: string | null;
    status: string;
    viewerCount: number;
    quality: string;
    isPublic: boolean;
    startedAt?: string | null;
  };
  broadcaster?: {
    username: string;
  } | null;
}

export default function PublicLivePage() {
  const [, params] = useRoute("/live/:streamId");
  const streamId = params?.streamId ? decodeURIComponent(params.streamId) : "";
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();

  const [data, setData] = useState<PublicStreamResponse | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedHtml, setCopiedHtml] = useState(false);

  useEffect(() => {
    if (!streamId) {
      setStatus("unavailable");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    fetch(`/api/streams/${encodeURIComponent(streamId)}`, { credentials: "include" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 403 || res.status === 404 || res.status === 400) {
          setStatus("unavailable");
          return;
        }
        if (!res.ok) {
          setStatus("error");
          return;
        }
        const json = (await res.json()) as PublicStreamResponse;
        if (!json.stream?.isPublic) {
          setStatus("unavailable");
          return;
        }
        setData(json);
        setStatus("ready");
        document.title = `${json.stream.title} — NexusOS Live`;
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [streamId]);

  const joinStream = () => {
    const target = `/streaming/${encodeURIComponent(streamId)}`;
    if (user) {
      setLocation(target);
      return;
    }
    sessionStorage.setItem("auth_redirect", target);
    setLocation("/auth");
  };

  const canonicalUrl = `https://wnsp.io/live/${encodeURIComponent(streamId)}`;
  const backlinkHtml = data
    ? `<a href="${canonicalUrl}" rel="noopener">Watch "${data.stream.title.replace(/"/g, "&quot;")}" on NexusOS</a>`
    : "";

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
      toast({ title: kind === "url" ? "Public stream link copied" : "Website link HTML copied" });
    } catch {
      toast({ title: "Copy failed", description: text, variant: "destructive" });
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="border-b border-slate-800 px-4 py-3 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2 text-white font-semibold text-sm">
          <Waves className="w-5 h-5 text-purple-400" />
          <span>NexusOS Live</span>
        </Link>
        <div className="flex items-center gap-2">
          <Link href="/live-guide">
            <Button size="sm" variant="ghost" className="text-slate-400 hover:text-white text-xs h-8">
              How it works
            </Button>
          </Link>
          {!user && (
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
              <Radio className="w-10 h-10 text-red-400 mx-auto animate-pulse" />
              <p className="text-sm text-slate-400">Checking livestream…</p>
            </div>
          )}

          {status === "unavailable" && (
            <div className="text-center py-6 space-y-4">
              <div className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6 text-slate-400" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-semibold text-white">Private or unavailable livestream</h1>
                <p className="text-sm text-slate-400">
                  This stream is either invitation-only or no longer available. If you were invited, sign in to open it.
                </p>
              </div>
              <div className="flex justify-center gap-2">
                <Button onClick={joinStream} className="bg-purple-600 hover:bg-purple-500 text-white text-xs">
                  {user ? "Open Stream Room" : "Sign in to open"}
                </Button>
                <Link href="/">
                  <Button variant="outline" className="border-slate-700 text-slate-200 text-xs">
                    Home
                  </Button>
                </Link>
              </div>
            </div>
          )}

          {status === "error" && (
            <div className="text-center py-6 space-y-3">
              <h1 className="text-lg font-semibold text-white">Could not load livestream</h1>
              <p className="text-sm text-slate-400">Please try again in a moment.</p>
            </div>
          )}

          {status === "ready" && data && (
            <>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Badge className={
                    data.stream.status === "live"
                      ? "bg-red-500/20 text-red-300 border border-red-500/40"
                      : data.stream.status === "ended"
                        ? "bg-slate-800 text-slate-400 border border-slate-700"
                        : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                  }>
                    <Radio className={`w-3 h-3 mr-1 ${data.stream.status === "live" ? "animate-pulse" : ""}`} />
                    {data.stream.status === "live" ? "LIVE NOW" : data.stream.status === "ended" ? "ENDED" : "WAITING TO START"}
                  </Badge>
                  <span className="text-xs text-slate-400 flex items-center gap-1">
                    <Users className="w-3.5 h-3.5" />
                    {data.stream.viewerCount} watching
                  </span>
                </div>
                <h1 className="text-xl font-bold text-white" data-testid="public-live-title">
                  {data.stream.title}
                </h1>
                {data.broadcaster?.username && (
                  <p className="text-xs text-slate-400">
                    Hosted by{" "}
                    <Link href={`/connect/${encodeURIComponent(data.broadcaster.username)}`} className="text-purple-300 hover:underline">
                      @{data.broadcaster.username}
                    </Link>
                  </p>
                )}
                {data.stream.description && (
                  <p className="text-sm text-slate-300 leading-relaxed">{data.stream.description}</p>
                )}
              </div>

              <Button
                type="button"
                onClick={joinStream}
                data-testid="btn-join-public-live"
                className="w-full bg-red-600 hover:bg-red-500 text-white font-semibold h-11"
              >
                {user ? "Join Livestream" : "Sign in to Join Livestream"}
                <ArrowRight className="w-4 h-4 ml-2" />
              </Button>

              <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText(canonicalUrl, "url")}
                  className="flex-1 border-slate-700 bg-slate-950/60 text-slate-200 text-xs h-9"
                  data-testid="btn-copy-live-url"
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
                  data-testid="btn-copy-live-html"
                >
                  {copiedHtml ? <Check className="w-3.5 h-3.5 mr-1.5 text-emerald-400" /> : <Code2 className="w-3.5 h-3.5 mr-1.5" />}
                  {copiedHtml ? "HTML copied" : "Website Backlink"}
                </Button>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
