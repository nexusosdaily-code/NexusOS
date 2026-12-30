import React from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {VerifiedSatsStaking} from "../../../client/src/components/verified-sats-staking";
import {setOwner} from "./auth";
import "./style.css";
const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <div className="mx-auto max-w-4xl p-3 text-white">
    <p>Isolated synthetic staking fixture. No real accounts, funds, or providers.</p>
    <nav className="my-3 flex flex-wrap gap-2">
      <button onClick={()=>setOwner("synthetic-a")}>Use owner A</button>
      <button onClick={()=>setOwner("synthetic-b")}>Use owner B</button>
      <button onClick={()=>setOwner(undefined)}>Sign out fixture</button>
    </nav>
    <VerifiedSatsStaking/>
  </div>
</QueryClientProvider>);
