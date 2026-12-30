import { useState, useEffect, useRef, useCallback } from "react";
import { MAX_PRIVATE_MESSAGE_CHARS } from "@shared/locked-private-message";
import { PrivateMessageNotice, PrivateMessageText } from "@/components/private-message";
import { lockForContact, type MessageKeys } from "@/lib/private-messages";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";
import {
  Send, Check, X, Waves, Lock, Unlock, Radio,
  MessageSquare, Users, ChevronLeft, Search, ShieldCheck, Video, Link2,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { getAuthHeaders } from "@/lib/queryClient";
import WaveRecipientPicker from "@/components/wave-recipient-picker";

// ── helpers ──────────────────────────────────────────────────────────────────
function authFetch(url: string, opts: RequestInit = {}) {
  return fetch(url, {
    ...opts,
    credentials: "include",
    headers: opts.headers,
  });
}

function nmToHue(nm: number) {
  return Math.round(((nm - 380) / 400) * 270);
}

function SpectralBar({ min, max }: { min?: string | null; max?: string | null }) {
  if (!min || !max) return null;
  const h1 = nmToHue(parseFloat(min));
  const h2 = nmToHue(parseFloat(max));
  return (
    <div className="h-1 w-16 rounded-full mt-0.5 opacity-70"
      style={{ background: `linear-gradient(to right, hsl(${h1},80%,55%), hsl(${h2},80%,55%))` }} />
  );
}

// ── types ─────────────────────────────────────────────────────────────────────
interface Friend {
  id: string;         // friendship id
  userId: string;     // user id (for thread)
  username: string;
  wavelength?: string;
  spectralBond?: string;
}
interface PendingReq { id: string; username: string; requestedAt: string; }
interface SentReq { id: string; username: string; sentAt: string; }
interface ThreadMsg {
  id: string;
  senderId: string;
  recipientId: string;
  content: string | null;
  laneTag?: string | null;
  wavelengthMin?: string | null;
  wavelengthMax?: string | null;
  totalLambdaMass?: string | null;
  spectralHash?: string | null;
  isRead: boolean;
  createdAt: string;
}

// ── Left sidebar: contacts ─────────────────────────────────────────────────
function ContactList({
  friends, pending, sent, selectedUserId, onSelect, onRefresh, isAuthenticated, myUserId, myUsername,
  multiSelectMode, selectedForStream, onToggleMultiSelectMode, onToggleStreamContact, onLaunchPrivateLivestream, launchingStream,
  onLaunchSelectedVideoCall, callingContact,
}: {
  friends: Friend[];
  pending: PendingReq[];
  sent: SentReq[];
  selectedUserId: string | null;
  onSelect: (f: Friend) => void;
  onRefresh: () => void;
  isAuthenticated: boolean;
  myUserId: string;
  myUsername?: string;
  multiSelectMode: boolean;
  selectedForStream: string[];
  onToggleMultiSelectMode: () => void;
  onToggleStreamContact: (userId: string) => void;
  onLaunchPrivateLivestream: () => void;
  launchingStream: boolean;
  onLaunchSelectedVideoCall: () => void;
  callingContact: boolean;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");

  const addMut = useMutation({
    mutationFn: async (username: string) => {
      const res = await authFetch("/api/friends/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber: username }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Request failed");
      return { data: d, username };
    },
    onSuccess: ({ username }) => {
      toast({ title: "Connection request sent", description: `Waiting for ${username} to accept.` });
      qc.invalidateQueries({ queryKey: ["/api/friends"] });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const handleSelectDirectoryRecipient = (recipient: { username: string; waveAddress: string }) => {
    const existing = friends.find(f => f.username.toLowerCase() === recipient.username.toLowerCase());
    if (existing) {
      onSelect(existing);
      return;
    }
    const alreadySent = sent.find(s => s.username.toLowerCase() === recipient.username.toLowerCase());
    if (alreadySent) {
      toast({ title: "Request already pending", description: `Waiting for ${recipient.username} to accept.` });
      return;
    }
    addMut.mutate(recipient.username);
  };

  const acceptMut = useMutation({
    mutationFn: async (friendshipId: string) => {
      const res = await authFetch("/api/friends/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ friendshipId }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Accept failed");
      return d;
    },
    onSuccess: () => {
      toast({ title: "Friend request accepted" });
      qc.invalidateQueries({ queryKey: ["/api/friends"] });
      onRefresh();
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const rejectMut = useMutation({
    mutationFn: async (friendshipId: string) => {
      const res = await authFetch("/api/friends/reject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ friendshipId }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Reject failed");
      return d;
    },
    onSuccess: () => {
      toast({ title: "Request rejected" });
      qc.invalidateQueries({ queryKey: ["/api/friends"] });
    },
  });

  const filtered = friends.filter(f =>
    f.username.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b border-slate-700 space-y-2.5">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <h2 className="text-sm font-semibold text-slate-200 flex items-center gap-2 min-w-0">
            <MessageSquare className="w-4 h-4 text-purple-400 shrink-0" />
            <span className="truncate">Messages</span>
          </h2>
          <span className="text-[10px] text-emerald-400/90 flex items-center gap-1 shrink-0">
            <ShieldCheck className="w-3 h-3" />
            Ecosystem only
          </span>
        </div>
        {myUsername && (
          <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/25 p-2.5 space-y-1.5 min-w-0" data-testid="card-share-public-link">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-cyan-300 flex items-center gap-1">
                <Link2 className="w-3 h-3 shrink-0" />
                Share to public link
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const url = `https://wnsp.io/connect/${encodeURIComponent(myUsername)}`;
                    try {
                      await navigator.clipboard.writeText(url);
                      toast({ title: "Public link copied", description: url });
                    } catch {
                      toast({ title: "Your public link", description: url });
                    }
                  }}
                  className="h-6 px-2 text-[10px] border-cyan-500/40 bg-cyan-950/50 text-cyan-200 hover:bg-cyan-900/60"
                  data-testid="btn-sidebar-copy-public-link"
                >
                  Copy
                </Button>
                <Link href={`/connect/${encodeURIComponent(myUsername)}`}>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[10px] text-slate-300 hover:text-white"
                    data-testid="btn-sidebar-open-public-link"
                  >
                    Open
                  </Button>
                </Link>
              </div>
            </div>
            <p className="text-[11px] font-mono text-slate-300 truncate" title={`https://wnsp.io/connect/${myUsername}`}>
              wnsp.io/connect/{myUsername}
            </p>
          </div>
        )}
        <WaveRecipientPicker
          isAuthenticated={isAuthenticated}
          accountKey={myUserId}
          excludeUsername={myUsername}
          buttonLabel={addMut.isPending ? "Sending request…" : "Search Directory"}
          onSelect={() => {}}
          onSelectRecipient={handleSelectDirectoryRecipient}
        />
        <div className="relative">
          <Search className="absolute left-2 top-1.5 w-3 h-3 text-slate-500" />
          <Input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Filter contacts…"
            className="bg-slate-800 border-slate-600 text-slate-200 text-xs h-7 pl-6"
            data-testid="input-search-contacts" />
        </div>
        {friends.length > 0 && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={onToggleMultiSelectMode}
              className="text-[11px] text-purple-300 hover:text-purple-200 underline-offset-2 hover:underline"
              data-testid="btn-toggle-multi-invite"
            >
              {multiSelectMode ? "Done selecting" : "Select multiple for private livestream"}
            </button>
            {multiSelectMode && selectedForStream.length > 0 && (
              <div className="flex items-center gap-1.5">
                {selectedForStream.length === 1 && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={callingContact}
                    onClick={onLaunchSelectedVideoCall}
                    className="h-7 px-2 text-[11px] bg-emerald-600 hover:bg-emerald-500 text-white"
                    data-testid="btn-launch-selected-video-call"
                  >
                    <Video className="w-3 h-3 mr-1" />
                    Video Call
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={launchingStream}
                  onClick={onLaunchPrivateLivestream}
                  className="h-7 px-2.5 text-[11px] bg-purple-700 hover:bg-purple-600 text-white"
                  data-testid="btn-launch-multi-livestream"
                >
                  <Radio className="w-3 h-3 mr-1" />
                  {launchingStream ? "Opening…" : `Private Live (${selectedForStream.length})`}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pending requests */}
      {pending.length > 0 && (
        <div className="border-b border-slate-700">
          <div className="px-4 py-2 text-xs text-purple-400 font-medium flex items-center gap-1">
            <Users className="w-3 h-3" />
            Friend requests ({pending.length})
          </div>
          {pending.map(r => (
            <div key={r.id} className="flex items-center gap-2 px-4 py-2 hover:bg-slate-800 transition-colors"
              data-testid={`pending-req-${r.id}`}>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium text-slate-200 truncate">{r.username}</div>
                <div className="text-xs text-slate-500">{formatDistanceToNow(new Date(r.requestedAt), { addSuffix: true })}</div>
              </div>
              <button onClick={() => acceptMut.mutate(r.id)}
                className="p-1 rounded bg-green-800/50 hover:bg-green-700/60 text-green-400"
                data-testid={`btn-accept-${r.id}`}>
                <Check className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => rejectMut.mutate(r.id)}
                className="p-1 rounded bg-red-800/50 hover:bg-red-700/60 text-red-400"
                data-testid={`btn-reject-${r.id}`}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Sent requests */}
      {sent.length > 0 && (
        <div className="border-b border-slate-700">
          <div className="px-4 py-2 text-xs text-slate-400 font-medium flex items-center gap-1">
            <Users className="w-3 h-3" />
            Pending sent ({sent.length})
          </div>
          {sent.map(r => (
            <div key={r.id} className="flex items-center justify-between gap-2 px-4 py-2 text-xs"
              data-testid={`sent-req-${r.id}`}>
              <span className="text-slate-300 truncate">{r.username}</span>
              <span className="text-slate-500 shrink-0">Waiting</span>
            </div>
          ))}
        </div>
      )}

      {/* Contacts */}
      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="p-6 text-center text-slate-400 text-xs space-y-1.5">
            {friends.length === 0
              ? <>
                  <p className="text-slate-300 font-medium">No contacts yet.</p>
                  <p>Search the NexusOS directory above to connect and message privately inside our ecosystem.</p>
                </>
              : "No contacts match your search."
            }
          </div>
        ) : (
          filtered.map(f => {
            const checked = selectedForStream.includes(f.userId);
            return (
            <button key={f.id} onClick={() => multiSelectMode ? onToggleStreamContact(f.userId) : onSelect(f)}
              className={`w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-slate-800/70 transition-colors border-b border-slate-800/50 ${
                multiSelectMode
                  ? (checked ? "bg-purple-950/50 border-l-2 border-l-purple-400" : "")
                  : (selectedUserId === f.userId ? "bg-slate-800 border-l-2 border-l-purple-500" : "")
              }`}
              data-testid={`contact-${f.userId}`}>
              {multiSelectMode && (
                <span
                  aria-checked={checked}
                  role="checkbox"
                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                    checked ? "bg-purple-600 border-purple-400 text-white" : "border-slate-500 bg-slate-900"
                  }`}
                >
                  {checked && <Check className="w-3 h-3" />}
                </span>
              )}
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-purple-700 to-cyan-700 flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
                {f.username[0].toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-slate-200 truncate">{f.username}</div>
                {f.wavelength && (
                  <div className="text-xs text-slate-500 font-mono truncate">λ {parseFloat(f.wavelength).toFixed(0)} nm bond</div>
                )}
              </div>
              {f.spectralBond && (
                <div className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ background: `hsl(${nmToHue(parseFloat(f.wavelength ?? "550"))},70%,55%)` }} />
              )}
            </button>
            );
          })
        )}
      </div>
    </div>
  );
}

// ── Right panel: thread ────────────────────────────────────────────────────
function ThreadPanel({
  contact, myUserId, onBack, onStartPrivateCall, callingContact,
}: {
  contact: Friend;
  myUserId: string;
  onBack: () => void;
  onStartPrivateCall: (contact: Friend) => void;
  callingContact: boolean;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const threadKey = ["/api/messages/thread", contact.userId];

  const { data, isLoading, error } = useQuery<{ messages: ThreadMsg[]; contact: { id: string; username: string }; keys?: MessageKeys }>({
    queryKey: threadKey,
    queryFn: async () => {
      const res = await authFetch(`/api/messages/thread/${contact.userId}`);
      if (!res.ok) throw new Error("Failed to load conversation");
      return res.json();
    },
    refetchInterval: 8000,
  });

  // Auto-scroll on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [data?.messages.length]);

  // Mark unread messages as read
  useEffect(() => {
    if (!data?.messages) return;
    data.messages
      .filter(m => m.recipientId === myUserId && !m.isRead)
      .forEach(m => {
        authFetch(`/api/messages/${m.id}/read`, { method: "POST" }).catch(() => {});
      });
  }, [data?.messages, myUserId]);

  const sendRetry = useRef<{ recipientId: string; content: string; key: string; locked: string } | null>(null);
  const sendMut = useMutation({
    mutationFn: async (content: string) => {
      const recipientId = contact.userId;
      // A retry must resend the same locked bytes under the same key.
      if (sendRetry.current?.recipientId !== recipientId || sendRetry.current.content !== content) {
        const fresh = await authFetch(`/api/messages/thread/${recipientId}`);
        if (!fresh.ok) throw new Error("Could not check encryption keys. Nothing was sent.");
        const locked = await lockForContact(content, (await fresh.json()).keys, contact.username);
        sendRetry.current = { recipientId, content, key: crypto.randomUUID(), locked };
      }
      const res = await authFetch("/api/messages/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientId, content: sendRetry.current.locked, idempotencyKey: sendRetry.current.key }),
      });
      const d = await res.json();
      // A definite refusal stored nothing, so lock again next time with fresh keys.
      if (res.status === 409) sendRetry.current = null;
      if (!res.ok) throw new Error(d.error || "Send failed");
      return d;
    },
    onSuccess: () => {
      sendRetry.current = null;
      setText("");
      qc.invalidateQueries({ queryKey: threadKey });
    },
    onError: (e: Error) => toast({ title: "Send failed", description: e.message, variant: "destructive" }),
  });

  const decodeMut = useMutation({
    mutationFn: async (msgId: string) => {
      const res = await authFetch(`/api/messages/${msgId}/decode`, { method: "POST" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Decode failed");
      return d;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: threadKey }),
    onError: (e: Error) => toast({ title: "Decode failed", description: e.message, variant: "destructive" }),
  });

  const handleSend = () => {
    const t = text.trim();
    if (!t) return;
    sendMut.mutate(t);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-700">
        <button onClick={onBack} className="md:hidden p-1 text-slate-400 hover:text-white" data-testid="btn-back">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-purple-700 to-cyan-700 flex items-center justify-center text-white text-xs font-bold">
          {contact.username[0].toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-slate-100">{contact.username}</div>
          {contact.wavelength && (
            <div className="text-xs text-slate-500 font-mono">
              λ {parseFloat(contact.wavelength).toFixed(1)} nm · spectral bond active
            </div>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          disabled={callingContact}
          onClick={() => onStartPrivateCall(contact)}
          className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs h-8 px-2.5 shrink-0"
          data-testid="btn-thread-private-call"
        >
          <Video className="w-3.5 h-3.5 mr-1.5" />
          {callingContact ? "Opening…" : "Video Call"}
        </Button>
        <Badge variant="outline" className="border-purple-700/50 text-purple-400 text-xs hidden sm:flex">
          <Radio className="w-3 h-3 mr-1" />
          Locked on device
        </Badge>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {isLoading && (
          <div className="text-center py-12 text-slate-500">
            <Waves className="w-8 h-8 mx-auto mb-2 animate-pulse text-purple-500" />
            <p className="text-xs">Loading conversation…</p>
          </div>
        )}
        {error && (
          <div className="text-center py-12 text-red-400 text-xs">{(error as Error).message}</div>
        )}
        {data?.messages.length === 0 && (
          <div className="text-center py-12 text-slate-500">
            <MessageSquare className="w-8 h-8 mx-auto mb-2 text-slate-700" />
            <p className="text-xs">No messages yet. Say hello!</p>
          </div>
        )}
        {data?.messages.map(msg => {
          const isMe = msg.senderId === myUserId;
          const locked = !isMe && !msg.content;
          return (
            <div key={msg.id} className={`flex ${isMe ? "justify-end" : "justify-start"}`}
              data-testid={`msg-${msg.id}`}>
              <div className={`max-w-[75%] space-y-1 ${isMe ? "items-end" : "items-start"} flex flex-col`}>
                <div className={`px-3 py-2 rounded-2xl text-sm ${
                  isMe
                    ? "bg-purple-700 text-white rounded-tr-sm"
                    : "bg-slate-800 text-slate-100 rounded-tl-sm"
                }`}>
                  {locked ? (
                    <div className="flex items-center gap-2 text-slate-400">
                      <Lock className="w-3.5 h-3.5 text-yellow-500" />
                      <span className="text-xs italic">Spectral message — tap to decode</span>
                    </div>
                  ) : (
                    <PrivateMessageText content={msg.content ?? ""} laneTag={msg.laneTag}
                      expectedFrom={(isMe ? data.keys?.mine : data.keys?.contact)?.address} />
                  )}
                </div>

                <div className={`flex items-center gap-1.5 ${isMe ? "flex-row-reverse" : "flex-row"}`}>
                  <span className="text-xs text-slate-600">
                    {formatDistanceToNow(new Date(msg.createdAt), { addSuffix: true })}
                  </span>
                  {(msg.wavelengthMin || msg.wavelengthMax) && (
                    <SpectralBar min={msg.wavelengthMin} max={msg.wavelengthMax} />
                  )}
                  {msg.totalLambdaMass && (
                    <span className="text-xs text-slate-600 font-mono">
                      Λ {parseFloat(msg.totalLambdaMass).toExponential(2)} kg
                    </span>
                  )}
                  {locked && (
                    <button onClick={() => decodeMut.mutate(msg.id)}
                      disabled={decodeMut.isPending}
                      className="text-xs text-yellow-400 hover:text-yellow-300 flex items-center gap-0.5"
                      data-testid={`btn-decode-${msg.id}`}>
                      <Unlock className="w-3 h-3" />
                      Decode
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="px-4 py-3 border-t border-slate-700">
        <div className="flex gap-2 items-end">
          <Textarea
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder={`Message ${contact.username}…`}
            maxLength={MAX_PRIVATE_MESSAGE_CHARS}
            className="flex-1 bg-slate-800 border-slate-600 text-slate-200 text-sm min-h-[40px] max-h-32 resize-none"
            rows={1}
            data-testid="input-message"
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }
            }}
          />
          <Button onClick={handleSend}
            disabled={!text.trim() || sendMut.isPending}
            className="bg-purple-700 hover:bg-purple-600 h-10 px-3"
            data-testid="btn-send">
            {sendMut.isPending ? <Waves className="w-4 h-4 animate-pulse" /> : <Send className="w-4 h-4" />}
          </Button>
        </div>
        {data && !data.keys?.contact && (
          <p role="status" className="text-xs text-amber-300 mt-1.5">
            {contact.username} has no up-to-date encryption key yet, so messages cannot be sent. Ask them to open Wave Vault and publish their key.
          </p>
        )}
        <PrivateMessageNotice className="text-xs text-slate-400 mt-1.5" />
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function InboxPage() {
  const [selectedFriend, setSelectedFriend] = useState<Friend | null>(null);
  const [callingContact, setCallingContact] = useState(false);
  const [launchingStream, setLaunchingStream] = useState(false);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedForStream, setSelectedForStream] = useState<string[]>([]);
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const { user, isLoading: authLoading } = useAuth();

  // Decode my user ID from auth endpoint (fallback if hook doesn't have it)
  const { data: meData } = useQuery<{ user: { id: string; username: string } }>({
    queryKey: ["/api/auth/me"],
    queryFn: async () => {
      const res = await authFetch("/api/auth/me");
      if (!res.ok) throw new Error("Not logged in");
      return res.json();
    },
    enabled: !!user,
  });

  const myUserId = user?.id ?? meData?.user.id ?? "";
  const myUsername = user?.username ?? meData?.user.username;
  const [connectTarget, setConnectTarget] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const raw = new URLSearchParams(window.location.search).get("connect")?.trim() ?? "";
    return /^[A-Za-z0-9_.-]{2,48}$/.test(raw) ? raw : null;
  });
  const [connectSending, setConnectSending] = useState(false);

  const { data: friendsData, refetch: refetchFriends } = useQuery<{
    friends: Friend[];
    pendingRequests: PendingReq[];
    sentRequests?: SentReq[];
  }>({
    queryKey: ["/api/friends"],
    queryFn: async () => {
      const res = await authFetch("/api/friends");
      if (!res.ok) throw new Error("Failed to load contacts");
      return res.json();
    },
    enabled: !!user,
    refetchInterval: 15000,
  });

  // Auto-select friend when opened via /inbox?connect=<username>
  useEffect(() => {
    if (!connectTarget || !friendsData) return;
    if (myUsername && connectTarget.toLowerCase() === myUsername.toLowerCase()) {
      setConnectTarget(null);
      return;
    }
    const existing = friendsData.friends.find(
      (f) => f.username.toLowerCase() === connectTarget.toLowerCase(),
    );
    if (existing) {
      setSelectedFriend(existing);
      setConnectTarget(null);
    }
  }, [connectTarget, friendsData, myUsername]);

  // WebSocket: live alerts for new messages + friend requests
  const { toast } = useToast();
  useEffect(() => {
    if (!user) return;
    const wsProto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${wsProto}//${location.host}/ws/signaling`);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "new_message") {
          qc.invalidateQueries({ queryKey: ["/api/messages/thread"] });
          qc.invalidateQueries({ queryKey: ["/api/friends"] });
        } else if (msg.type === "friend_request") {
          qc.invalidateQueries({ queryKey: ["/api/friends"] });
          toast({
            title: "Friend request received",
            description: `${msg.from?.username ?? "Someone"} wants to connect`,
            duration: 8000,
          });
        }
      } catch {}
    };
    return () => ws.close();
  }, [user, qc, toast]);

  const lookupWaveAddress = useCallback(async (username: string): Promise<string | null> => {
    const res = await fetch(`/api/directory/recipients?q=${encodeURIComponent(username)}`, {
      credentials: "include",
      cache: "no-store",
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error("Could not look up contact wave channel.");
    const body = await res.json() as { recipients?: Array<{ username: string; waveAddress: string }> };
    const match = (body.recipients ?? []).find(
      r => r.username.toLowerCase() === username.toLowerCase() && r.waveAddress,
    );
    return match?.waveAddress ?? null;
  }, []);

  const startPrivateCallForContact = useCallback(async (contact: Friend) => {
    setCallingContact(true);
    try {
      const waveAddress = await lookupWaveAddress(contact.username);
      if (!waveAddress) {
        toast({
          title: "Wave channel not found",
          description: `Opening Private Calling so you can select ${contact.username}.`,
        });
        setLocation("/streaming?create=private#private-call-setup");
        return;
      }
      setLocation(`/streaming?create=call&lane=video&recipient=${encodeURIComponent(waveAddress)}`);
    } catch (e: any) {
      toast({ title: "Private call unavailable", description: e.message || "Could not open private call.", variant: "destructive" });
    } finally {
      setCallingContact(false);
    }
  }, [lookupWaveAddress, setLocation, toast]);

  const startPrivateLivestreamForContacts = useCallback(async (contacts: Friend[]) => {
    if (contacts.length === 0) {
      setLocation("/streaming?create=private");
      return;
    }
    setLaunchingStream(true);
    try {
      const resolved = await Promise.all(contacts.slice(0, 20).map(c => lookupWaveAddress(c.username)));
      const addresses = Array.from(new Set(resolved.filter((a): a is string => Boolean(a))));
      if (addresses.length === 0) {
        toast({
          title: "Wave channels not found",
          description: "Opening Private Livestream so you can select recipients from the directory.",
        });
        setLocation("/streaming?create=private");
        return;
      }
      const qs = new URLSearchParams();
      qs.set("create", "private");
      for (const addr of addresses) qs.append("recipient", addr);
      setLocation(`/streaming?${qs.toString()}`);
    } catch (e: any) {
      toast({ title: "Private livestream unavailable", description: e.message || "Could not open private livestream.", variant: "destructive" });
    } finally {
      setLaunchingStream(false);
    }
  }, [lookupWaveAddress, setLocation, toast]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="text-center space-y-4">
          <Waves className="w-12 h-12 text-purple-500 mx-auto animate-pulse" />
          <p className="text-slate-400 text-sm">Loading messages…</p>
        </div>
      </div>
    );
  }

  const friends = friendsData?.friends ?? [];
  const pending = friendsData?.pendingRequests ?? [];
  const sent = friendsData?.sentRequests ?? [];
  const showThread = !!selectedFriend;
  const selectedStreamFriends = friends.filter(f => selectedForStream.includes(f.userId));
  const toggleStreamContact = (userId: string) => {
    setSelectedForStream(prev => prev.includes(userId) ? prev.filter(id => id !== userId) : [...prev, userId].slice(0, 20));
  };

  return (
    <div className="h-screen w-full max-w-full overflow-x-hidden bg-slate-950 flex flex-col">
      {/* Top bar */}
      <div className="border-b border-slate-800 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <Waves className="w-5 h-5 text-purple-400 shrink-0" />
          <span className="text-white font-semibold text-sm truncate">NexusOS Messages</span>
          {pending.length > 0 && (
            <Badge className="bg-red-600 text-white text-xs">{pending.length}</Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
          {myUsername && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                const url = `https://wnsp.io/connect/${encodeURIComponent(myUsername)}`;
                try {
                  await navigator.clipboard.writeText(url);
                  toast({ title: "Public connect link copied", description: url });
                } catch {
                  toast({ title: "Your connect link", description: url });
                }
              }}
              className="border-cyan-500/40 bg-cyan-950/30 text-cyan-300 hover:bg-cyan-900/50 hover:text-cyan-200 text-xs h-8"
              data-testid="btn-copy-my-connect-link"
            >
              <Link2 className="w-3.5 h-3.5 mr-1.5" />
              Copy Invite Link
            </Button>
          )}
          {selectedFriend ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={callingContact}
              onClick={() => void startPrivateCallForContact(selectedFriend)}
              className="border-emerald-500/40 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/50 hover:text-emerald-200 text-xs h-8"
              data-testid="tab-private-call"
            >
              <Video className="w-3.5 h-3.5 mr-1.5" />
              {callingContact ? "Opening…" : `Video Call ${selectedFriend.username}`}
            </Button>
          ) : (
            <Link href="/streaming?create=call&lane=video#private-call-setup">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-emerald-500/40 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/50 hover:text-emerald-200 text-xs h-8"
                data-testid="tab-private-call"
              >
                <Video className="w-3.5 h-3.5 mr-1.5" />
                Private Video Call
              </Button>
            </Link>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={launchingStream}
            onClick={() => void startPrivateLivestreamForContacts(
              selectedStreamFriends.length > 0 ? selectedStreamFriends : (selectedFriend ? [selectedFriend] : []),
            )}
            className="border-purple-500/40 bg-purple-950/40 text-purple-300 hover:bg-purple-900/50 hover:text-purple-200 text-xs h-8"
            data-testid="tab-private-livestream"
          >
            <Radio className="w-3.5 h-3.5 mr-1.5" />
            {launchingStream
              ? "Opening…"
              : selectedStreamFriends.length > 0
                ? `Private Live (${selectedStreamFriends.length})`
                : "Private Live"}
          </Button>
          <Link href="/">
            <Button variant="ghost" size="sm" className="text-slate-400 hover:text-white text-xs">
              ← NexusOS
            </Button>
          </Link>
        </div>
      </div>

      {/* Split panel */}
      {connectTarget && (
        <div className="border-b border-purple-500/30 bg-purple-950/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2" data-testid="banner-connect-handoff">
          <span className="text-xs text-purple-200">
            Invited to connect with <strong>@{connectTarget}</strong>. Send a connection request to start messaging privately.
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={connectSending}
              onClick={async () => {
                setConnectSending(true);
                try {
                  const res = await authFetch("/api/friends/request", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ phoneNumber: connectTarget }),
                  });
                  const d = await res.json();
                  if (!res.ok) throw new Error(d.error || "Request failed");
                  toast({ title: "Connection request sent", description: `Waiting for @${connectTarget} to accept.` });
                  setConnectTarget(null);
                  qc.invalidateQueries({ queryKey: ["/api/friends"] });
                } catch (e: any) {
                  toast({ title: "Error", description: e?.message || "Request failed", variant: "destructive" });
                } finally {
                  setConnectSending(false);
                }
              }}
              className="bg-purple-600 hover:bg-purple-500 text-white text-xs h-7"
              data-testid="btn-send-connect-request"
            >
              {connectSending ? "Sending…" : "Send Request"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setConnectTarget(null)}
              className="text-slate-400 hover:text-white text-xs h-7"
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}
      <div className="flex-1 min-h-0 w-full min-w-0 flex overflow-hidden">
        {/* Contacts sidebar */}
        <div className={`${showThread ? "hidden md:flex" : "flex"} w-full max-w-full min-w-0 md:w-72 lg:w-80 border-r border-slate-800 bg-slate-950 flex-col md:flex-shrink-0 overflow-x-hidden`}>
          <ContactList
            friends={friends}
            pending={pending}
            sent={sent}
            selectedUserId={selectedFriend?.userId ?? null}
            onSelect={setSelectedFriend}
            onRefresh={() => refetchFriends()}
            isAuthenticated={!!user}
            myUserId={myUserId}
            myUsername={myUsername}
            multiSelectMode={multiSelectMode}
            selectedForStream={selectedForStream}
            onToggleMultiSelectMode={() => {
              setMultiSelectMode(v => {
                if (v) setSelectedForStream([]);
                return !v;
              });
            }}
            onToggleStreamContact={toggleStreamContact}
            onLaunchPrivateLivestream={() => void startPrivateLivestreamForContacts(selectedStreamFriends)}
            launchingStream={launchingStream}
            onLaunchSelectedVideoCall={() => {
              if (selectedStreamFriends[0]) void startPrivateCallForContact(selectedStreamFriends[0]);
            }}
            callingContact={callingContact}
          />
        </div>

        {/* Thread panel */}
        <div className={`${showThread ? "flex" : "hidden md:flex"} flex-1 flex-col bg-slate-900`}>
          {selectedFriend && myUserId ? (
            <ThreadPanel
              contact={selectedFriend}
              myUserId={myUserId}
              onBack={() => setSelectedFriend(null)}
              onStartPrivateCall={contact => void startPrivateCallForContact(contact)}
              callingContact={callingContact}
            />
          ) : (
            <div className="flex-1 flex items-center justify-center text-center p-8">
              <div className="space-y-3">
                <div className="w-16 h-16 rounded-full bg-slate-800 flex items-center justify-center mx-auto">
                  <MessageSquare className="w-8 h-8 text-slate-600" />
                </div>
                <h3 className="text-slate-300 font-medium">Select a conversation</h3>
                <p className="text-slate-500 text-sm max-w-xs">
                  Choose a contact from the left to open a spectrally encoded conversation.
                </p>
                {friends.length === 0 && (
                  <p className="text-purple-400 text-xs max-w-xs mx-auto">
                    <ShieldCheck className="w-3.5 h-3.5 inline mr-1" />
                    Search the NexusOS directory to connect — messaging stays private inside our ecosystem, with no phone numbers required.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
