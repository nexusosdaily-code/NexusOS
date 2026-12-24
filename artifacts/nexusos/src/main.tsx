import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { captureOpenedWlsInvite } from "./lib/wls-invite-link";
import { installWalletWorkflowObserver } from "./lib/wallet-workflow";
import { installChunkRecoveryListeners } from "./lib/chunk-recovery";

captureOpenedWlsInvite(window.location, window.history);
installWalletWorkflowObserver(window);
installChunkRecoveryListeners(window);
createRoot(document.getElementById("root")!).render(<App />);
