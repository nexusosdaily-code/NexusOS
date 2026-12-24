import { createWithdrawalEvidenceReader } from "./withdrawal-evidence-reader";
import type { WithdrawalEvidenceReader } from "./withdrawal-reconciliation";

export interface VerifiedLightningProvider {
  account(): Promise<string>;
  submit(account: string, invoice: string): Promise<void>;
  reader: WithdrawalEvidenceReader;
}

/** Fixed mainnet endpoint. Never fall back to a different custody provider or
 * wallet after preparation. Payment responses are NOT settlement evidence.
 * Contract: https://dev.blink.sv/api/btc-ln-send (BTC units are sats).
 * Blink does not expose a caller-enforced max fee on this mutation. The local
 * fee reserve is an accounting budget, not a provider routing-fee guarantee. */
export function createVerifiedBlinkProvider(key: () => string | null | undefined, http: typeof fetch = fetch): VerifiedLightningProvider {
  async function query(query: string, variables: Record<string, unknown> = {}) {
    const apiKey = key();
    if (!apiKey) throw new Error("Verified Blink payments are not configured");
    const response = await http("https://api.blink.sv/graphql", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) throw new Error("Provider outcome unavailable");
    const data = await response.json();
    if (data.errors?.length || !data.data) throw new Error("Provider outcome unavailable");
    return data.data;
  }
  return {
    async account() {
      const data = await query(`query VerifiedPaymentAccount { me { defaultAccount { wallets { id walletCurrency } } } }`);
      const wallets = data.me?.defaultAccount?.wallets?.filter((w: any) => w.walletCurrency === "BTC");
      if (wallets?.length !== 1 || typeof wallets[0].id !== "string" || !wallets[0].id) {
        throw new Error("Unique authenticated BTC provider account required");
      }
      return wallets[0].id;
    },
    async submit(account, invoice) {
      const data = await query(`mutation VerifiedPaymentSend($input: LnInvoicePaymentInput!) {
        lnInvoicePaymentSend(input:$input) { status errors { code } }
      }`, { input: { walletId: account, paymentRequest: invoice } });
      if (data.lnInvoicePaymentSend?.status !== "SUCCESS" || data.lnInvoicePaymentSend?.errors?.length) {
        throw new Error("Payment outcome requires reconciliation");
      }
    },
    reader: createWithdrawalEvidenceReader(() => key() ?? undefined, http),
  };
}
