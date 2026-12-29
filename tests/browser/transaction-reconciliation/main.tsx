import React from "react";
import {createRoot} from "react-dom/client";
import {TransactionReconciliation} from "../../../shared/TransactionReconciliation";
const surface=location.pathname.startsWith("/wls-verifier")?"wls-verifier":
  location.pathname.startsWith("/spectral-mirror")?"spectral-mirror":"explorer";
createRoot(document.getElementById("root")!).render(<TransactionReconciliation surface={surface}/>);
