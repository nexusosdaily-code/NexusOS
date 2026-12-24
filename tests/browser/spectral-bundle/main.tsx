import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "../../../client/src/lib/queryClient";
import SpectralBundlePage from "../../../client/src/pages/spectral-bundle";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <p>Isolated synthetic fixture — no real funds or accounts</p>
    <nav>
      <a href="/?account=synthetic-a">Synthetic account A</a>{" "}
      <a href="/?account=synthetic-b">Synthetic account B</a>{" "}
      {/* An explicit opener lets the browser initialize the new tab's sessionStorage. */}
      <a href={location.search || "?account=synthetic-a"} target="_blank" rel="opener">
        Open recovery tab
      </a>
    </nav>
    <output data-testid="feedback" data-notification="0" aria-live="polite" />
    <SpectralBundlePage />
  </QueryClientProvider>,
);
