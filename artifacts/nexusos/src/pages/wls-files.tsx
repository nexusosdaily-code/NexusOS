import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowUpRight, LockKeyhole } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { WlsFileWorkspace } from "@/components/wls-file-workspace";
import { readWlsReceiptId, readWlsRequestId, takeOpenedWlsInvite, watchWlsFileLinks, wlsReceiptPath, wlsRequestPath } from "@/lib/wls-invite-link";
import { WLS_NEARBY_RECEIPTS_PATH } from "@shared/wls-offline-links";

export default function WlsFilesPage() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const [openedInvite, setOpenedInvite] = useState<{ owner: string; token: string } | null>(null);
  const [rescan, setRescan] = useState(false);
  const [requestId, setRequestId] = useState(() => readWlsRequestId(window.location.hash));
  const [receiptId, setReceiptId] = useState(() => readWlsReceiptId(window.location.hash));
  const [openNearby, setOpenNearby] = useState(() => window.location.hash === "#nearby-receipts");
  useEffect(() => {
    const updateLink = () => {
      setRequestId(readWlsRequestId(window.location.hash));
      setReceiptId(readWlsReceiptId(window.location.hash));
      setOpenNearby(window.location.hash === "#nearby-receipts");
      if (isLoading) return;
      const token = takeOpenedWlsInvite();
      if (token && user?.id && isAuthenticated) setOpenedInvite({ owner: user.id, token });
      else if (!isAuthenticated || !user?.id) {
        setOpenedInvite(null);
        if (token) setRescan(true);
      }
    };
    const stop = watchWlsFileLinks(window, updateLink);
    updateLink();
    return stop;
  }, [isLoading, isAuthenticated, user?.id]);

  if (isLoading) {
    return <main className="min-h-[100dvh] bg-[#edf3eb] px-4 py-8 sm:px-7">
      <section aria-label="Loading WLS file workspace" className="mx-auto max-w-5xl animate-pulse space-y-4">
        <div className="h-40 rounded-2xl bg-[#dce8dc]" />
        <div className="grid gap-4 md:grid-cols-2"><div className="h-80 rounded-2xl bg-[#e4ede3]" /><div className="h-80 rounded-2xl bg-[#e4ede3]" /></div>
      </section>
    </main>;
  }

  if (!isAuthenticated || !user) {
    return <main className="min-h-[100dvh] bg-[#edf3eb] px-4 py-10 sm:px-7">
      <section className="mx-auto max-w-3xl rounded-2xl border border-[#cbd9cd] bg-[#f9fbf7] p-6 sm:p-9">
        <div className="grid h-11 w-11 place-items-center rounded-xl border border-[#c7d9c8] bg-[#e9f2e7] text-[#3d7652]"><LockKeyhole size={19} /></div>
        <p className="mt-5 text-[10px] font-bold uppercase tracking-[.16em] text-[#708978]">NexusOS · WLS files</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#203b30]">Sign in to inspect file requests</h1>
        <p className="mt-2 max-w-xl text-sm leading-6 text-[#637a69]">This workspace displays private request details and file verification for your account. Sign in to continue.</p>
        {requestId && <p className="mt-2 text-sm text-[#637a69]">Sign in to the account this file request was sent to. Opening the link does not accept it.</p>}
        {receiptId && <p className="mt-2 text-sm text-[#637a69]">Only the sender or recipient can open this receipt. Sign in to the account that took part in the transfer.</p>}
        {rescan && <p className="mt-2 text-sm text-[#637a69]">After signing in, tap the original receive link again or scan the QR code again.</p>}
        <Link href="/auth" onClick={() => {
          const target = requestId ? wlsRequestPath(requestId) : wlsReceiptPath(receiptId) ??
            (openNearby ? WLS_NEARBY_RECEIPTS_PATH : undefined);
          if (!target) return;
          try { sessionStorage.setItem("auth_redirect", target); }
          catch { /* Sign-in still works; the user can reopen the original link. */ }
        }} className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#315f46] px-4 py-2 text-sm font-semibold text-[#f4f8f2] hover:bg-[#28543d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a] focus-visible:ring-offset-2">
          Sign in <ArrowUpRight size={15} />
        </Link>
      </section>
    </main>;
  }

  return <WlsFileWorkspace key={user.id} ownerId={user.id}
    openedRequest={requestId}
    openedReceipt={receiptId}
    openNearby={openNearby}
    openedInvite={openedInvite?.owner === user.id ? openedInvite.token : undefined}
    onOpenedInviteHandled={() => setOpenedInvite(null)} />;
}
