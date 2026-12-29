import { useQuery } from "@tanstack/react-query";
import type { BuildReceipt } from "@shared/wls-build-contract";
import type { ExplorerProofTarget } from "@shared/wls-verifier-handoff";
import { validateBlockEnvelope } from "@/lib/explorer-read";
import { OpenBuildInWlsVerifier } from "./open-wls-verifier";

async function readTarget(receipt: BuildReceipt, signal: AbortSignal) {
  const response = await fetch(`/api/explorer/blocks/${encodeURIComponent(receipt.publicBlockId!)}`, {
    signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error("Public block unavailable");
  const { block } = validateBlockEnvelope(await response.json());
  if (block.id !== receipt.publicBlockId || block.kind !== "wls_build" || block.version !== 2 ||
      block.integrity !== "public_linkage_checked" || !block.hash || !block.proofCommitment) {
    throw new Error("This is not the selected build's supported public block");
  }
  return { kind: "build", number: block.blockNumber, hash: block.hash,
    commitment: block.proofCommitment } satisfies ExplorerProofTarget;
}

export function BuildReceiptVerification({ receipt, owner }: { receipt: BuildReceipt; owner: string }) {
  const linked = receipt.inclusion === "included" && !!receipt.publicBlockId && receipt.blockLinkAvailable === true;
  const target = useQuery({
    queryKey: ["explorer", "build-verifier-target", owner, receipt.id, receipt.publicBlockId],
    queryFn: ({ signal }) => readTarget(receipt, signal),
    enabled: linked, retry: false, staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  return <section aria-label="Verify your private build proof" className="space-y-2 border-t border-[#40585b] pt-3">
    <h4 className="font-semibold">Verify your private build proof</h4>
    <p>You do not need to return to the compiler. Open WLS Verifier below; it opens in a new tab so this receipt stays available.</p>
    <ol className="list-decimal space-y-1 pl-5">
      <li>In Verifier's Evidence section, choose the original <code>wls-private-build.wlsproof</code> file saved on your device, then select <strong>Verify proof</strong>.</li>
      <li>Select <strong>Run and compare</strong> to check the saved program's result.</li>
      {linked && <li>Download this receipt's <strong>WLS block link</strong> below. In Verifier, choose that file under <strong>Check NexusOS block link</strong> and select <strong>Check block link</strong>.</li>}
    </ol>
    {linked ? target.isFetching ? <p role="status">Checking the exact public build block…</p>
      : target.isError || !target.data ? <div role="alert">
          <p>The exact public build block could not be loaded. No matching Verifier link is available yet.</p>
          <button type="button" className="min-h-10 underline" onClick={() => void target.refetch()}>Retry Verifier link</button>
        </div>
        : <div className="space-y-2">
            <p>Verifier will compare against Explorer block #{target.data.number} after you verify the proof and check its block-link file. Opening the link alone does not verify a match.</p>
            <OpenBuildInWlsVerifier target={target.data} newTab />
          </div>
      : <div className="space-y-2">
          <a className="inline-flex min-h-11 items-center rounded-lg border border-current px-3 font-semibold"
            href="/wls-verifier/" target="_blank" rel="noopener noreferrer">Open in WLS Verifier</a>
          <p>{receipt.inclusion === "private" ? "This receipt is private. Proof verification does not include a public block comparison until you separately choose inclusion."
            : "This receipt does not support an exact build-to-block comparison. No block match is claimed."}</p>
        </div>}
    <p>If the original proof was not saved, keep the original compiler tab open. Its launch panel can export the proof for the same receipt. This receipt stores hashes, not the compiled program, and cannot recreate a missing proof. Do not launch a replacement build to compare with this receipt.</p>
    <p>Save both files locally and prepare Verifier while online before repeating this check offline. Private code is not exported or passed in the Verifier link.</p>
  </section>;
}
