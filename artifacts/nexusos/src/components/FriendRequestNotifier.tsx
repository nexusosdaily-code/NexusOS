import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";

export default function FriendRequestNotifier() {
  const { isAuthenticated, user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  useEffect(() => {
    if (!isAuthenticated) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/signaling`);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "private_call_inbox_changed") {
          window.dispatchEvent(new Event("nexus-private-call-inbox"));
        }
        if (msg.type === "friend_request") {
          qc.invalidateQueries({ queryKey: ["/api/friends"] });
          toast({
            title: "📡 Friend request received",
            description: `${msg.from?.username ?? "Someone"} wants to connect`,
            duration: 10000,
          });
        }
      } catch {}
    };
    return () => ws.close();
  }, [toast, qc, isAuthenticated, user?.id]);
  return null;
}
