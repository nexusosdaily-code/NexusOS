import NexusExplorerPage from "@/pages/nexus-explorer";
import { ProjectDirection } from "@/components/project-direction";

/** Backwards-compatible route; all browsing now uses the read-only explorer. */
export default function BlockchainPage() {
  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-7xl p-4 sm:p-6">
        <ProjectDirection />
      </div>
      <NexusExplorerPage />
    </div>
  );
}
