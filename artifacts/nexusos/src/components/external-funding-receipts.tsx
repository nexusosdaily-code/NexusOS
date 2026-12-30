import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getPublicBitcoinFundingReceipts, getGetPublicBitcoinFundingReceiptsQueryKey } from "@workspace/api-client-react";
import { externalReceipt, EXTERNAL_FUNDING_NOTICE } from "@shared/external-funding";
import { FinanceWlsExports } from "./finance-wls-exports";

export function ExternalFundingReceipts({ ownerId }: { ownerId?: string } = {}) {
  const [before, setBefore] = useState<number | undefined>();
  const params = before === undefined ? undefined : {before};
  // Keep the host app's React/Query runtime. The portable generated package
  // currently has a distinct React peer graph; its request/key helpers are
  // safe here, but executing its hooks would create a second hook dispatcher.
  const receipts = useQuery({
    queryKey: getGetPublicBitcoinFundingReceiptsQueryKey(params), staleTime: 0, retry: false,
    queryFn: ({signal}) => getPublicBitcoinFundingReceipts(params, {signal}),
    select: data => {
      if (!Array.isArray(data.records) || !data.records.every((r: any) => externalReceipt.safeParse(r.record).success &&
          Number.isSafeInteger(r.blockNumber) && r.blockNumber >= 0) ||
          !(data.nextCursor === null || Number.isSafeInteger(data.nextCursor) && data.nextCursor >= 0)) throw new Error("Invalid public receipt evidence");
      return data;
    },
  });
  return <section aria-label="Prospective Bitcoin receipts" className="mt-4 rounded border border-zinc-700 p-3 text-sm">
    <h3 className="font-semibold">Prospective Bitcoin receipts</h3>
    <p className="my-2 text-zinc-300">{EXTERNAL_FUNDING_NOTICE} Participant links use wallet addresses only; these are pseudonymous, not anonymous.</p>
    {receipts.isError ? <p role="alert">Public Bitcoin receipt evidence is unavailable. No funding or settlement is confirmed by this view.</p> :
      receipts.isLoading ? <p>Checking prospective receipts…</p> :
      !receipts.data?.records.length ? <p>No prospective Bitcoin receipts. Older private payments are not republished or reclassified.</p> :
      <ul className="space-y-2">{receipts.data.records.map(({record:r,blockNumber}) =>
        <li key={r.receiptId} className="break-words rounded border border-zinc-700 p-2 [overflow-wrap:anywhere]">
          <p>{r.operation === "funding_verified" ? "Funding evidence checked" : r.operation === "payment_reserved" ? "Bitcoin funding reserved" : "Provider settlement checked"}: {r.amountSats} sats{r.operation === "payment_settled" ? `; fee ${r.feeSats} sats` : ""}</p>
          <p>Wallet: {r.address}</p><p>Receipt: {r.receiptId} · Block: {blockNumber}</p>
          {r.priorReceiptId && <p>Original reservation receipt: {r.priorReceiptId}</p>}
          {ownerId && <div className="mt-2 flex flex-wrap gap-2">
            <FinanceWlsExports receiptId={r.receiptId} ownerId={ownerId} receiptKind="external_funding"
              buttonClass="inline-flex min-h-11 items-center gap-2 rounded border border-zinc-600 px-3 disabled:opacity-50" />
          </div>}
        </li>)}</ul>}
    <div className="mt-2 flex flex-wrap gap-2">
      <button type="button" className="min-h-11 rounded border border-zinc-600 px-3" disabled={receipts.isFetching}
        onClick={() => { if (before === undefined) void receipts.refetch(); else setBefore(undefined); }}>Refresh latest receipts</button>
      {receipts.data?.nextCursor !== null && receipts.data?.nextCursor !== undefined &&
        <button type="button" className="min-h-11 rounded border border-zinc-600 px-3" disabled={receipts.isFetching}
          onClick={() => setBefore(receipts.data!.nextCursor!)}>Older receipts</button>}
    </div>
  </section>;
}
