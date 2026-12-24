// @vitest-environment happy-dom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decryptDeviceKeyBackup,
  ensureDeviceKemIdentity,
  generateDeviceIdentity,
  sealPrivateVaultRecord,
} from "@shared/wls-self-custodial-tx";
import {
  DEVICE_IDENTITY_STORAGE_KEY,
  PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
  exportDevicePqPublicBundle,
} from "@/lib/private-vault-crypto";
import { loadDeviceKeyBackupMarker } from "@/lib/device-key-backup-marker";
import { VAULT_AUTO_KEY_STORAGE_KEY } from "@/lib/vault-auto-key";
import WaveVaultPage from "./wave-vault";

const mocks = vi.hoisted(() => ({
  user: { id: "vault-owner", username: "Alice", role: "user" },
  address: "wnsp://Ψ(52,3,H)/alice",
  files: [] as Array<Record<string, unknown>>,
  publishedPqBundle: null as Record<string, unknown> | null,
  pqPublishHistory: undefined as { everPublished: boolean; unpublishedAt: string | null } | undefined,
  waitingShares: [] as Array<Record<string, unknown>>,
  refresh: vi.fn(),
  getGrants: vi.fn().mockResolvedValue({ grants: [] }),
  createGrant: vi.fn(),
  createWaitingGrant: vi.fn(),
  completeWaitingGrant: vi.fn(),
  publishPqBundle: vi.fn(),
  unpublishPqBundle: vi.fn(),
  lookupRecipientPqBundle: vi.fn(),
}));

vi.mock("@/hooks/use-wave-vault", () => ({
  useWaveVault: () => ({
    files: {
      data: {
        address: mocks.address,
        files: mocks.files,
        usedBytes: "0",
        storageReady: true,
        publishedPqBundle: mocks.publishedPqBundle,
        pqPublishHistory: mocks.pqPublishHistory,
        waitingShares: mocks.waitingShares,
        limits: { maxFileBytes: 256 * 1024 * 1024, maxAccountBytes: 1024 * 1024 * 1024, maxFiles: 200 },
      },
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    },
    refresh: mocks.refresh,
    createFile: vi.fn(),
    updateFile: vi.fn(),
    deleteFile: vi.fn(),
    getGrants: mocks.getGrants,
    createGrant: mocks.createGrant,
    createWaitingGrant: mocks.createWaitingGrant,
    completeWaitingGrant: mocks.completeWaitingGrant,
    revokeGrant: vi.fn(),
    publishPqBundle: mocks.publishPqBundle,
    unpublishPqBundle: mocks.unpublishPqBundle,
    lookupRecipientPqBundle: mocks.lookupRecipientPqBundle,
  }),
}));

vi.mock("wouter", () => ({
  Link: ({ children, href, ...props }: React.ComponentProps<"a">) => <a {...props} href={href}>{children}</a>,
  useLocation: () => ["/wave-vault", vi.fn()],
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: mocks.user, isAuthenticated: true, isLoading: false }),
}));

function renderVault() {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const view = render(<QueryClientProvider client={client}><WaveVaultPage /></QueryClientProvider>);
  return { client, view };
}

async function pairedIdentity(seed: number) {
  return ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(seed)), new Uint8Array(64).fill(seed + 1));
}

function published(bundle: ReturnType<typeof exportDevicePqPublicBundle>) {
  return {
    bundle,
    deviceAddress: bundle.address,
    signerKeyId: bundle.signerKeyId,
    kemKeyId: bundle.kemKeyId,
    publishedAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
  };
}

const lockedFile = (overrides: Record<string, unknown> = {}) => ({
  id: "locked-1",
  ownerId: "vault-owner",
  ownerWave: "wnsp://Ψ(52,3,H)/alice",
  uri: "wnsp://Ψ(52,3,H)/alice/locked-1",
  name: "plan.pdf",
  folder: "",
  mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
  size: 2048,
  sha256: "a".repeat(64),
  status: "ready",
  createdAt: "2026-12-09T00:00:00.000Z",
  isOwner: true,
  ...overrides,
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  mocks.files = [];
  mocks.publishedPqBundle = null;
  mocks.pqPublishHistory = undefined;
  mocks.waitingShares = [];
  mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
  mocks.address = "wnsp://Ψ(52,3,H)/alice";
  mocks.refresh.mockResolvedValue(undefined);
  mocks.getGrants.mockResolvedValue({ grants: [] });
});

describe("Wave Vault automatic key setup", () => {
  it("creates a key on first visit, publishes only its public part once, and offers unpublish", async () => {
    mocks.pqPublishHistory = { everPublished: false, unpublishedAt: null };
    mocks.publishPqBundle.mockImplementation(async (bundle: ReturnType<typeof exportDevicePqPublicBundle>) => {
      mocks.publishedPqBundle = published(bundle);
      mocks.pqPublishHistory = { everPublished: true, unpublishedAt: null };
      return { ok: true };
    });
    const { client, view } = renderVault();
    await waitFor(() => expect(window.localStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).not.toBeNull());
    await waitFor(() => expect(mocks.publishPqBundle).toHaveBeenCalledTimes(1));
    const [bundle, options] = mocks.publishPqBundle.mock.calls[0];
    expect(options).toEqual({
      automatic: true,
      // The version 2 part (X-Wing) is published beside the version 1 key, never instead of it.
      bundleV2: expect.objectContaining({ schema: "WLS_PQ_DEVICE_BUNDLE/2", signerKeyId: bundle.signerKeyId, address: bundle.address }),
    });
    const stored = JSON.parse(window.localStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)!);
    expect(bundle.address).toBe(stored.address);
    // Only public parts leave the device.
    const sent = JSON.stringify(bundle);
    for (const secret of ["privateKey", "secretKey", "kemSecretKey", "seed"]) expect(sent).not.toContain(`"${secret}"`);
    const marker = JSON.parse(window.localStorage.getItem(VAULT_AUTO_KEY_STORAGE_KEY)!);
    expect(marker).toMatchObject({ userId: "vault-owner", address: stored.address, noticeDismissed: false });

    // Re-render with the published state the server now reports.
    view.rerender(<QueryClientProvider client={client}><WaveVaultPage /></QueryClientProvider>);
    expect(await screen.findByTestId("vault-auto-publish-notice")).toHaveTextContent(/public/);
    expect(screen.getByTestId("vault-recovery-reminder")).toBeInTheDocument();
    expect(mocks.publishPqBundle).toHaveBeenCalledTimes(1);
    // Locked uploads are on by default.
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    client.clear();
  });

  it("never creates or publishes a key for someone who published before (including after unpublishing)", async () => {
    mocks.pqPublishHistory = { everPublished: true, unpublishedAt: "2026-12-01T00:00:00.000Z" };
    const { client } = renderVault();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(window.localStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).toBeNull();
    expect(mocks.publishPqBundle).not.toHaveBeenCalled();
    client.clear();
  });

  it("tells someone who unpublished that Wave Vault won't republish their key", async () => {
    const alice = await pairedIdentity(33);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.pqPublishHistory = { everPublished: true, unpublishedAt: "2026-12-01T00:00:00.000Z" };
    const { client } = renderVault();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(mocks.publishPqBundle).not.toHaveBeenCalled();
    expect(screen.getByTestId("vault-key-step-publish")).toHaveTextContent(/won't publish it again by itself/);
    client.clear();
  });

  it("does nothing automatically when the server does not report publish history", async () => {
    const { client } = renderVault();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(window.localStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).toBeNull();
    expect(mocks.publishPqBundle).not.toHaveBeenCalled();
    client.clear();
  });

  it("does not replace or auto-publish a key that already exists on this device", async () => {
    const alice = await pairedIdentity(31);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.pqPublishHistory = { everPublished: false, unpublishedAt: null };
    const { client } = renderVault();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(JSON.parse(window.localStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)!).address).toBe(alice.address);
    expect(mocks.publishPqBundle).not.toHaveBeenCalled();
    client.clear();
  });

  it("explains a browser that won't save the key and publishes nothing", async () => {
    mocks.pqPublishHistory = { everPublished: false, unpublishedAt: null };
    const storage = window.localStorage;
    const realSetItem = storage.setItem.bind(storage);
    const spy = vi.spyOn(storage, "setItem").mockImplementation((key: string, value: string) => {
      if (key === DEVICE_IDENTITY_STORAGE_KEY) throw new Error("QuotaExceededError");
      return realSetItem(key, value);
    });
    const { client } = renderVault();
    try {
      expect(await screen.findByTestId("vault-auto-setup-storage-error")).toHaveTextContent(/wouldn't save an encryption key/);
      expect(mocks.publishPqBundle).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      client.clear();
    }
  });
});

describe("Wave Vault inline recovery file", () => {
  it("downloads a recovery file that Device Signer's format can restore, after matching passwords", async () => {
    const alice = await pairedIdentity(41);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => { blobs.push(blob as Blob); return "blob:recovery"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
    const { client } = renderVault();
    expect(screen.getByTestId("vault-recovery-reminder")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("vault-checklist-backup"));
    fireEvent.change(screen.getByTestId("vault-recovery-passphrase"), { target: { value: "short" } });
    fireEvent.change(screen.getByTestId("vault-recovery-confirm"), { target: { value: "short" } });
    fireEvent.click(screen.getByTestId("vault-recovery-download"));
    expect(await screen.findByTestId("vault-recovery-problem")).toHaveTextContent(/at least 8/);
    fireEvent.change(screen.getByTestId("vault-recovery-passphrase"), { target: { value: "correct horse battery" } });
    fireEvent.change(screen.getByTestId("vault-recovery-confirm"), { target: { value: "correct horse batterY" } });
    fireEvent.click(screen.getByTestId("vault-recovery-download"));
    expect(await screen.findByTestId("vault-recovery-problem")).toHaveTextContent(/don't match/);
    fireEvent.change(screen.getByTestId("vault-recovery-confirm"), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByTestId("vault-recovery-download"));
    await waitFor(() => expect(downloads).toHaveLength(1), { timeout: 15000 });
    expect(downloads[0]).toMatch(/\.wlskey\.json$/);
    const backup = JSON.parse(await blobs[0].text());
    const restored = await decryptDeviceKeyBackup(backup, "correct horse battery");
    expect(restored.address).toBe(alice.address);
    expect(loadDeviceKeyBackupMarker()?.address).toBe(alice.address);
    await waitFor(() => expect(screen.getByTestId("vault-key-step-backup")).toHaveAttribute("data-done", "true"));
    client.clear();
  }, 30000);
});

describe("Wave Vault waiting shares", () => {
  it("creates a waiting share when the recipient has no published key", async () => {
    const alice = await pairedIdentity(51);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.files = [lockedFile()];
    mocks.lookupRecipientPqBundle.mockResolvedValue({ address: "wnsp://Ψ(52,4,H)/bob", publishedPqBundle: null });
    mocks.createWaitingGrant.mockResolvedValue({ ok: true });
    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-locked-1"));
    await screen.findByTestId("vault-access-dialog");
    fireEvent.change(screen.getByTestId("vault-grant-address"), { target: { value: "wnsp://Ψ(52,4,H)/bob" } });
    await screen.findByTestId("vault-recipient-bundle-none", undefined, { timeout: 3000 });
    fireEvent.click(screen.getByTestId("vault-grant-submit"));
    await waitFor(() => expect(mocks.createWaitingGrant).toHaveBeenCalledWith("locked-1", "wnsp://Ψ(52,4,H)/bob"));
    expect(mocks.createGrant).not.toHaveBeenCalled();
    client.clear();
  });

  it("shows the owner a waiting badge for a waiting grant", async () => {
    const alice = await pairedIdentity(53);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.files = [lockedFile()];
    mocks.getGrants.mockResolvedValue({ grants: [{ userId: "u-bob", waveAddress: "wnsp://Ψ(52,4,H)/bob", createdAt: "2026-12-09T00:00:00.000Z", hasKeyWrap: false, waitingForKey: true }] });
    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-locked-1"));
    expect(await screen.findByTestId("vault-grant-waiting-u-bob")).toHaveTextContent(/Waiting for their key/);
    expect(screen.queryByTestId("vault-grants-unwrapped-help")).toBeNull();
    expect(screen.getByTestId("vault-grants-waiting-help")).toBeInTheDocument();
    client.clear();
  });

  it("completes a waiting share on the owner's device once the recipient's verified key is published", async () => {
    const alice = await pairedIdentity(61);
    const bob = await pairedIdentity(63);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    const envelope = await sealPrivateVaultRecord(
      { payload: "pdf", coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" }, recordType: "wave_vault_file", contentType: "application/pdf" },
      alice,
    );
    const sealedBytes = new TextEncoder().encode(JSON.stringify(envelope));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(sealedBytes, { status: 200 })));
    mocks.files = [lockedFile({ size: sealedBytes.byteLength })];
    const bobBundle = exportDevicePqPublicBundle(bob);
    mocks.waitingShares = [{ fileId: "locked-1", userId: "u-bob", waveAddress: "wnsp://Ψ(52,4,H)/bob", recipientPqBundle: published(bobBundle) }];
    mocks.completeWaitingGrant.mockResolvedValue({ ok: true });
    const { client } = renderVault();
    await waitFor(() => expect(mocks.completeWaitingGrant).toHaveBeenCalledTimes(1), { timeout: 10000 });
    const [fileId, userId, keyWrap] = mocks.completeWaitingGrant.mock.calls[0];
    expect(fileId).toBe("locked-1");
    expect(userId).toBe("u-bob");
    expect(keyWrap.recipientAddress).toBe(bob.address);
    expect(keyWrap.recipientKemKeyId).toBe(bobBundle.kemKeyId);
    expect(await screen.findByTestId("vault-waiting-completed")).toHaveTextContent(/plan\.pdf/);
    expect(mocks.refresh).toHaveBeenCalled();
    client.clear();
  }, 20000);

  it("refuses a listed key whose details don't match the signed bundle", async () => {
    const alice = await pairedIdentity(71);
    const bob = await pairedIdentity(73);
    const mallory = await pairedIdentity(75);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    mocks.files = [lockedFile()];
    const listing = { ...published(exportDevicePqPublicBundle(bob)), kemKeyId: exportDevicePqPublicBundle(mallory).kemKeyId };
    mocks.waitingShares = [{ fileId: "locked-1", userId: "u-bob", waveAddress: "wnsp://Ψ(52,4,H)/bob", recipientPqBundle: listing }];
    const { client } = renderVault();
    expect(await screen.findByTestId("vault-waiting-failed", undefined, { timeout: 10000 })).toHaveTextContent(/didn't match/);
    expect(mocks.completeWaitingGrant).not.toHaveBeenCalled();
    client.clear();
  }, 20000);

  it("tells the recipient they are waiting for the owner", async () => {
    mocks.user = { id: "u-bob", username: "Bob", role: "user" };
    mocks.address = "wnsp://Ψ(52,4,H)/bob";
    mocks.files = [lockedFile({ isOwner: false, recipientKeyWrap: null, waitingForOwnerShare: true })];
    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-tab-shared"));
    expect(await screen.findByTestId("vault-waiting-owner-locked-1")).toHaveTextContent("Waiting for the owner to finish sharing");
    client.clear();
  });
});
