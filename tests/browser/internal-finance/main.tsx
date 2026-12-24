import React from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {InternalFinancePanel,PublicFinanceRecords} from "../../../client/src/components/internal-finance-panel";
import {FinancialEvidenceCheck} from "../../../artifacts/wls-verifier/src/FinancialEvidenceCheck";
import {setOwner} from "./auth";
import "./style.css";
const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <div className="mx-auto max-w-3xl p-3 text-white">
    <p>Isolated synthetic internal finance fixture. No real accounts, funds, or providers.</p>
    <nav className="my-3 flex flex-wrap gap-2">
      <button onClick={()=>setOwner("synthetic-a")}>Use owner A</button>
      <button onClick={()=>setOwner("synthetic-b")}>Use owner B</button>
    </nav>
    <InternalFinancePanel/>
    <FinancialEvidenceCheck/>
    <div className="mt-6"><PublicFinanceRecords/></div>
  </div>
</QueryClientProvider>);
