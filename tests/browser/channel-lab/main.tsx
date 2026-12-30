import { createRoot } from "react-dom/client";
import { WlsChannelLab } from "../../../client/src/components/wls-channel-lab";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <main className="mx-auto max-w-5xl p-4">
    <WlsChannelLab />
    <button type="button" onClick={() => setTimeout(() => window.location.reload(), 0)}>Refresh test page</button>
  </main>,
);
