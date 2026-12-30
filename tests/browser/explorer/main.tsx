import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import NexusExplorerPage from "../../../client/src/pages/nexus-explorer";
import ContractAppPage from "../../../client/src/pages/contract-app";
import WlsFilesPage from "../../../client/src/pages/wls-files";
import { Route, useLocation } from "wouter";
import { FixtureAuth } from "./auth";
import "./style.css";
const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
function FixturePage(){
  const [pathname]=useLocation();
  if(pathname==="/workspace/wls-files")return <WlsFilesPage/>;
  if(pathname==="/auth")return <h1>Fixture sign-in destination</h1>;
  if(pathname.startsWith("/app/"))return <Route path="/app/:slug"><ContractAppPage/></Route>;
  return <NexusExplorerPage/>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <FixtureAuth><FixturePage/></FixtureAuth>
</QueryClientProvider>);
