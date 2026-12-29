import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { VerifiedLightningPayments } from "../../../client/src/components/verified-lightning-payments";
import "./style.css";
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <main className="mx-auto max-w-3xl px-3">
    <p>Synthetic fixture only. No real accounts, wallets, providers or payments.</p>
    <VerifiedLightningPayments />
  </main>
</QueryClientProvider>);
