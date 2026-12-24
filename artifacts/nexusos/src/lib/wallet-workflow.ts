/**
 * Closed legacy balance routes answer 423 with `workflow: { label, url, notice }`
 * naming the Wallet tab that replaces them. This passive observer surfaces that
 * pointer for every caller (raw fetch or helpers) without altering responses.
 */
export type WalletWorkflow = { label: string; url: string; notice?: string };
export const WALLET_WORKFLOW_EVENT = "nexus:wallet-workflow-required";

export function readWalletWorkflow(body: unknown): WalletWorkflow | null {
  const w = body && typeof body === "object" ? (body as { workflow?: unknown }).workflow : null;
  if (!w || typeof w !== "object") return null;
  const { label, url, notice } = w as Record<string, unknown>;
  // Only same-site Wallet paths are followed; never an arbitrary URL from a response.
  if (typeof label !== "string" || typeof url !== "string" || !/^\/lightning\?tab=[a-z]+$/.test(url)) return null;
  return { label, url, ...(typeof notice === "string" ? { notice } : {}) };
}

let installed = false;
export function installWalletWorkflowObserver(target: typeof globalThis = globalThis) {
  if (installed || typeof target.fetch !== "function") return;
  installed = true;
  const original = target.fetch.bind(target);
  target.fetch = async (...args: Parameters<typeof fetch>) => {
    const response = await original(...args);
    if (response.status === 423 && (response.headers.get("content-type") ?? "").includes("application/json")) {
      void response.clone().json().then(body => {
        const workflow = readWalletWorkflow(body);
        if (workflow) target.dispatchEvent?.(new CustomEvent(WALLET_WORKFLOW_EVENT, { detail: workflow }));
      }).catch(() => {});
    }
    return response;
  };
}
