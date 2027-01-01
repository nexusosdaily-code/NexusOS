import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Event } from "nostr-tools";
import { RelayCore } from "@shared/nostr-relay-core";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";

/** The notes stay in this browser's own database. */
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("nexusos-nostr-relay", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("notes");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function readNotes(): Promise<Event[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction("notes").objectStore("notes").get("all");
    request.onsuccess = () => { db.close(); resolve(request.result ?? []); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}
async function writeNotes(notes: Event[]) {
  const db = await database();
  const transaction = db.transaction("notes", "readwrite");
  transaction.objectStore("notes").put(notes, "all");
  transaction.oncomplete = () => db.close();
}

export function NostrRelayHost() {
  const isFounder = useAuth().user?.role === "admin";
  const [running, setRunning] = useState(false);
  const [state, setState] = useState("Stopped");
  const [kept, setKept] = useState(0);
  const socket = useRef<WebSocket | null>(null);
  const { data } = useQuery<{ online: boolean; apps: number; owner: string }>({
    queryKey: ["/api/nostr/relay-status"], refetchInterval: 10_000,
  });
  const address = `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws/relay`;
  const owner = data?.owner;

  useEffect(() => {
    if (!running || !owner) return;
    let stopped = false;
    let retry: number | undefined;
    const core = new RelayCore(owner,
      (c, m) => socket.current?.send(JSON.stringify({ c, m })),
      notes => { writeNotes(notes).catch(() => setState("Running, but notes are not being saved")); });

    function connect() {
      const ws = new WebSocket(address + "-host");
      socket.current = ws;
      ws.onmessage = ({ data }) => {
        const frame = JSON.parse(data);
        if (frame.ready) setState("Running. Keep this page open.");
        else if (frame.own) core.accept(frame.own);
        else if (frame.closed) core.drop(frame.c);
        else if (frame.m) core.handle(frame.c, frame.m);
        setKept(core.size);
      };
      ws.onclose = ({ code }) => {
        if (stopped) return;
        if (code === 1008 || code === 4000) {
          setRunning(false);
          setState(code === 4000 ? "Stopped: started on another device" : "Stopped: sign in as the founder");
          return;
        }
        setState("Reconnecting…");
        retry = window.setTimeout(connect, 5000);
      };
    }

    setState("Starting…");
    (async () => {
      core.load(await readNotes().catch(() => []));
      // Fill in our recent public notes; each one is checked like any other.
      const recent = await fetch("/api/nostr/feed").then(r => r.ok ? r.json() : []).catch(() => []);
      for (const event of Array.isArray(recent) ? recent : []) core.accept(event);
      if (stopped) return;
      setKept(core.size);
      connect();
    })();

    return () => { stopped = true; window.clearTimeout(retry); socket.current?.close(); };
  }, [running, owner, address]);

  return (
    <Card className="bg-slate-900/60 border-purple-500/20 p-4 mb-4" data-testid="card-own-relay">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h2 className="text-sm font-semibold text-white">Our own relay</h2>
        <span className="text-xs text-slate-400" data-testid="text-relay-online">{data?.online ? "Online" : "Offline"}</span>
      </div>
      <p className="font-mono text-xs text-purple-300 break-all mb-1">{address}</p>
      <p className="text-xs text-slate-400">It holds NexusOS notes and is online only while our relay browser is open.</p>
      {isFounder && (
        <div className="mt-3">
          <Button className="w-full" variant={running ? "outline" : "default"} data-testid="button-relay-toggle"
            onClick={() => { if (running) setState("Stopped"); setRunning(!running); }}>
            {running ? "Stop relay" : "Run the relay in this browser"}
          </Button>
          <p className="text-xs text-slate-400 mt-2" role="status">{state} · {kept} notes kept · {data?.apps ?? 0} apps connected</p>
        </div>
      )}
    </Card>
  );
}
