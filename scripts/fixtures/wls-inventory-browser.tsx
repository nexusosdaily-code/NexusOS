import React from "react";
import { createRoot } from "react-dom/client";
import { WlsCapabilityInventory } from "../../client/src/components/wls-capability-inventory";
import "../../client/src/index.css";

// No application shell, session, database or background services in this fixture.
createRoot(document.getElementById("root")!).render(
  <main className="mx-auto max-w-5xl p-4"><WlsCapabilityInventory /></main>
);
