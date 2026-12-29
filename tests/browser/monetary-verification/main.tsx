import React from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {MonetaryVerificationPanel} from "../../../client/src/components/monetary-verification-panel";
import "./style.css";
const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <p>Isolated synthetic receipt fixture — no real accounts, funds or providers.</p>
  <MonetaryVerificationPanel/>
</QueryClientProvider>);
