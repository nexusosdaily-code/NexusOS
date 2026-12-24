import React from "react";
import { createRoot } from "react-dom/client";
import LearnPage from "../../../client/src/pages/learn";
import "./style.css";
import "./text-sizing";

// The real profile selector and workspaces, not App: no auth, providers,
// analytics script, accounts, API server, storage or financial services.
// Keep the real example catalogue/VM: release cases are selected through the
// workspace UI, not a fixture interpreter or a global execution test hook.
createRoot(document.getElementById("root")!).render(
  <>
    <LearnPage />
    <label className="clipboard-donor">
      Native clipboard donor (fixture only)
      <textarea aria-label="Native clipboard donor" spellCheck={false} />
    </label>
  </>,
);
