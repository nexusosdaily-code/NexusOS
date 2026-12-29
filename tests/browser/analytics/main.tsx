import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Route, Switch } from "wouter";
import { AuthProvider, ProtectedRoute } from "@/hooks/use-auth";
import { queryClient } from "@/lib/queryClient";
import AnalyticsPage from "../../../client/src/pages/analytics";
import "./style.css";

function FixtureApp() {
  return (
    <Switch>
      <Route path="/auth">
        <main className="min-h-screen bg-slate-950 text-white p-6">
          <h1>Fixture sign-in destination</h1>
        </main>
      </Route>
      <Route path="/workspace/analytics">
        <ProtectedRoute>
          <AnalyticsPage />
        </ProtectedRoute>
      </Route>
      <Route>
        <main className="min-h-screen bg-slate-950 text-white p-6">
          <h1>Fixture fallback</h1>
        </main>
      </Route>
    </Switch>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <FixtureApp />
    </AuthProvider>
  </QueryClientProvider>,
);
