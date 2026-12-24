import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getQueryFn } from "../../../client/src/lib/queryClient";
import P2PFileExchange from "../../../client/src/components/p2p-file-exchange";
import { WlsFileWorkspace } from "../../../client/src/components/wls-file-workspace";
import LightningWallet from "../../../client/src/pages/lightning-wallet";
import WaveVaultPage from "../../../client/src/pages/wave-vault";
import { UniSatProvider } from "../../../client/src/hooks/use-unisat";
import "./style.css";

const client = new QueryClient({ defaultOptions: { queries: { queryFn: getQueryFn({ on401: "throw" }), retry: false } } });
const surface = new URLSearchParams(location.search).get("surface");
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><UniSatProvider>
  {surface === "wallet" ? <LightningWallet /> : surface === "vault" ? <WaveVaultPage />
    : surface === "wls" ? <WlsFileWorkspace ownerId="synthetic-owner"
      createPeer={() => { throw new Error("Synthetic peer startup failure"); }} /> : <P2PFileExchange />}
</UniSatProvider></QueryClientProvider>);
