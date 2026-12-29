// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setUpEncryptionKey } from "./AutoEncryptionKey";

const crypto = vi.hoisted(() => ({
  stored: null as { address: string } | null,
  create: vi.fn(),
}));
vi.mock("@/lib/private-vault-crypto", () => ({
  loadStoredDeviceIdentity: () => crypto.stored,
  createAndStoreDeviceIdentity: crypto.create,
  ensureStoredPairedDeviceIdentity: async () => crypto.stored,
  exportDevicePqPublicBundle: (identity: unknown) => identity,
  verifyDevicePqPublicBundle: async (bundle: unknown) => ({ bundle }),
}));
vi.mock("@shared/wave-vault-pq-v2", () => ({ exportDevicePqV2PublicBundle: async () => ({ v: 2 }) }));

let history: { everPublished: boolean };
const posts: unknown[] = [];
beforeEach(() => {
  history = { everPublished: false }; posts.length = 0; crypto.stored = null; localStorage.clear();
  crypto.create.mockReset().mockImplementation(async () => (crypto.stored = { address: "wls1new" }));
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") { posts.push(JSON.parse(String(init.body))); return new Response("{}"); }
    return new Response(JSON.stringify({ pqPublishHistory: history, publishedPqBundle: null }));
  }));
});
afterEach(() => vi.unstubAllGlobals());
const run = (user = "person") => setUpEncryptionKey(user, new AbortController().signal);

it("creates and publishes a key once for someone who never published", async () => {
  expect(await run()).toBe(true);
  expect(posts).toEqual([{ bundle: { address: "wls1new" }, bundleV2: { v: 2 }, automatic: true }]);
});
it("never publishes again after a person has published or unpublished", async () => {
  history = { everPublished: true };
  expect(await run()).toBe(false);
  expect(crypto.create).not.toHaveBeenCalled();
  expect(posts).toEqual([]);
});
it("never publishes a key already on the device for a different account", async () => {
  await run("first"); posts.length = 0;
  expect(await run("second")).toBe(false);
  expect(posts).toEqual([]);
});
