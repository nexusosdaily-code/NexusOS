// Synthetic auth and isolated storage are installed by the integration fixture.
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Route, Switch } from "wouter";
import { AuthProvider } from "@/hooks/use-auth";
import { queryClient } from "@/lib/queryClient";
import LearnPage from "@/pages/learn";
import WavelengthLangPage from "@/pages/wavelength-lang";
import WnspVMPage from "@/pages/wnsp-vm";
import NexusExplorerPage from "@/pages/nexus-explorer";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}><AuthProvider><Switch>
    <Route path="/ce-se-pipeline" component={LearnPage} />
    <Route path="/wavelength-lang" component={WavelengthLangPage} />
    <Route path="/wnsp-vm" component={WnspVMPage} />
    <Route path="/nexus-explorer" component={NexusExplorerPage} />
  </Switch></AuthProvider></QueryClientProvider>,
);
