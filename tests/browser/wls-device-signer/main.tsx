import { createRoot } from "react-dom/client";
import { WlsDeviceSignerPanel } from "../../../client/src/components/WlsDeviceSignerPanel";
import { Toaster } from "../../../client/src/components/ui/toaster";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <>
    <WlsDeviceSignerPanel />
    <Toaster />
  </>,
);
