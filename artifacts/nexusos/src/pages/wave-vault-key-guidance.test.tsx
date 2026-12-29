// @vitest-environment happy-dom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureDeviceKemIdentity, generateDeviceIdentity } from "@shared/wls-self-custodial-tx";
import {
  DEVICE_IDENTITY_STORAGE_KEY,
  PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
  exportDevicePqPublicBundle,
} from "@/lib/private-vault-crypto";
import { recordDeviceKeyBackup } from "@/lib/device-key-backup-marker";
import WaveVaultPage from "./wave-vault";

const mocks = vi.hoisted(() => ({
  user: { id: "vault-reader", username: "Bob", role: "user" },
  address: "wnsp://Ψ(52,4,H)/bob",
  files: [] as Array<Record<string, unknown>>,
  publishedPqBundle: null as Record<string, unknown> | null,
  refresh: vi.fn(),
  getGrants: vi.fn().mockResolvedValue({ grants: [] }),
  createGrant: vi.fn(),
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
  render(<QueryClientProvider client={client}><WaveVaultPage /></QueryClientProvider>);
  return client;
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
    publishedAt: "2026-12-06T00:00:00.000Z",
    updatedAt: "2026-12-06T00:00:00.000Z",
  };
}

const sharedLockedFile = (overrides: Record<string, unknown> = {}) => ({
  id: "shared-locked-1",
  ownerId: "vault-owner",
  ownerWave: "wnsp://Ψ(52,3,H)/alice",
  uri: "wnsp://Ψ(52,3,H)/alice/shared-locked-1",
  name: "plan.pdf",
  folder: "",
  mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
  size: 2048,
  sha256: "a".repeat(64),
  status: "ready",
  createdAt: "2026-12-06T00:00:00.000Z",
  isOwner: false,
  recipientKeyWrap: null,
  ...overrides,
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.clearAllMocks();
  mocks.files = [];
  mocks.publishedPqBundle = null;
  mocks.user = { id: "vault-reader", username: "Bob", role: "user" };
  mocks.address = "wnsp://Ψ(52,4,H)/bob";
  mocks.refresh.mockResolvedValue(undefined);
});

describe("Wave Vault plain-language key guidance", () => {
  it("shows a three-step key checklist that starts at zero and lets a new user create a key in one tap", async () => {
    const client = renderVault();
    const checklist = screen.getByTestId("vault-key-checklist");
    expect(checklist).toHaveTextContent("Your encryption key");
    expect(screen.getByTestId("vault-key-checklist-progress")).toHaveTextContent("0 of 3 done");
    expect(screen.getByTestId("vault-key-step-setup")).toHaveAttribute("data-done", "false");
    expect(screen.getByTestId("vault-key-step-backup")).toHaveAttribute("data-done", "false");
    expect(screen.getByTestId("vault-key-step-publish")).toHaveAttribute("data-done", "false");
    expect(screen.getByTestId("vault-checklist-restore-key")).toHaveAttribute("href", "/marketplace?tab=mirrors");
    expect(screen.queryByTestId("vault-checklist-publish")).toBeNull();

    fireEvent.click(screen.getByTestId("vault-checklist-create-key"));
    await waitFor(() => expect(screen.getByTestId("vault-key-step-setup")).toHaveAttribute("data-done", "true"));
    expect(window.localStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).not.toBeNull();
    expect(screen.getByTestId("vault-key-checklist-progress")).toHaveTextContent("1 of 3 done");
    expect(screen.getByTestId("vault-checklist-backup")).toHaveTextContent("Save my recovery file");
    expect(screen.getByTestId("vault-checklist-publish")).toHaveTextContent("Publish my key");
    client.clear();
  });

  it("marks every step done when this device's key is backed up and published", async () => {
    const bob = await pairedIdentity(201);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(bob));
    recordDeviceKeyBackup(bob);
    mocks.publishedPqBundle = published(exportDevicePqPublicBundle(bob));
    const client = renderVault();
    expect(screen.getByTestId("vault-key-checklist-progress")).toHaveTextContent("3 of 3 done");
    expect(screen.getByTestId("vault-key-step-backup")).toHaveTextContent(/downloaded on this browser/i);
    expect(screen.getByTestId("vault-key-step-publish")).toHaveTextContent(/Your key is published/i);
    expect(screen.queryByTestId("vault-checklist-publish")).toBeNull();
    client.clear();
  });

  it("does not count a backup of a different key as done", async () => {
    const bob = await pairedIdentity(203);
    const other = await pairedIdentity(205);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(bob));
    recordDeviceKeyBackup(other);
    const client = renderVault();
    expect(screen.getByTestId("vault-key-step-backup")).toHaveAttribute("data-done", "false");
    client.clear();
  });

  it("explains a locked shared file the recipient can't open yet and publishes their key from the file row", async () => {
    const bob = await pairedIdentity(207);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(bob));
    mocks.files = [sharedLockedFile()];
    mocks.publishPqBundle.mockResolvedValue({ publishedPqBundle: published(exportDevicePqPublicBundle(bob)) });
    const client = renderVault();
    fireEvent.click(screen.getByTestId("vault-tab-shared"));

    const help = await screen.findByTestId("vault-cant-open-shared-locked-1");
    expect(help).toHaveTextContent("Can't open yet");
    expect(help).toHaveTextContent(/not with your encryption key/i);
    expect(screen.getByTestId("vault-cant-open-you-shared-locked-1")).toHaveTextContent(/publish your encryption key/i);
    expect(screen.getByTestId("vault-cant-open-sender-shared-locked-1")).toHaveTextContent(/share it with you again/i);

    fireEvent.click(within(help).getByTestId("vault-cant-open-publish-shared-locked-1"));
    await waitFor(() => expect(mocks.publishPqBundle).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("vault-pq-bundle-status")).toHaveTextContent(/Your encryption key is published/i));
    client.clear();
  });

  it("tells a recipient whose key is already published that the owner must share again", async () => {
    const bob = await pairedIdentity(209);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(bob));
    mocks.publishedPqBundle = published(exportDevicePqPublicBundle(bob));
    mocks.files = [sharedLockedFile()];
    const client = renderVault();
    fireEvent.click(screen.getByTestId("vault-tab-shared"));
    expect(await screen.findByTestId("vault-cant-open-you-shared-locked-1")).toHaveTextContent(/your key is published/i);
    expect(screen.queryByTestId("vault-cant-open-publish-shared-locked-1")).toBeNull();
    client.clear();
  });

  it("offers to update a key published from another device, and sends a recipient without a key to set one up", async () => {
    const bob = await pairedIdentity(211);
    const oldDevice = await pairedIdentity(213);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(bob));
    mocks.publishedPqBundle = published(exportDevicePqPublicBundle(oldDevice));
    mocks.files = [sharedLockedFile()];
    const client = renderVault();
    fireEvent.click(screen.getByTestId("vault-tab-shared"));
    expect(await screen.findByTestId("vault-cant-open-publish-shared-locked-1")).toHaveTextContent("Update my published key");
    expect(screen.getByTestId("vault-checklist-publish")).toHaveTextContent("Update my published key");
    client.clear();
    cleanup();

    window.localStorage.clear();
    mocks.publishedPqBundle = null;
    const client2 = renderVault();
    fireEvent.click(screen.getByTestId("vault-tab-shared"));
    expect(await screen.findByTestId("vault-cant-open-setup-shared-locked-1")).toHaveAttribute("href", "/marketplace?tab=mirrors");
    client2.clear();
  });

  it("explains when a shared file is locked to a key that isn't on this device", async () => {
    mocks.files = [sharedLockedFile({ recipientKeyWrap: { recipientKemKeyId: "f".repeat(64) } })];
    const client = renderVault();
    fireEvent.click(screen.getByTestId("vault-tab-shared"));
    const help = await screen.findByTestId("vault-wrong-key-shared-locked-1");
    expect(help).toHaveTextContent(/that key isn't on this device/i);
    expect(screen.queryByTestId("vault-cant-open-shared-locked-1")).toBeNull();
    client.clear();
  });

  it("gives the sender a plain next step when the recipient has no published key, and catches a key pasted as the address", async () => {
    const alice = await pairedIdentity(215);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.files = [sharedLockedFile({ id: "owned-locked-1", isOwner: true, ownerId: "vault-owner" })];
    mocks.lookupRecipientPqBundle.mockResolvedValue({ address: "wnsp://Ψ(52,4,H)/bob", publishedPqBundle: null });
    const client = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-owned-locked-1"));
    const dialog = await screen.findByTestId("vault-access-dialog");
    expect(within(dialog).getByRole("status")).toHaveTextContent(/This is a locked file/i);

    const address = screen.getByTestId("vault-grant-address");
    fireEvent.change(address, { target: { value: JSON.stringify(exportDevicePqPublicBundle(alice)) } });
    expect(screen.getByTestId("vault-grant-address-hint")).toHaveTextContent(/looks like an encryption key, not a wave address/i);
    expect(screen.getByTestId("vault-grant-submit")).toBeDisabled();

    fireEvent.change(address, { target: { value: "wnsp://Ψ(52,4,H)/bob" } });
    expect(screen.queryByTestId("vault-grant-address-hint")).toBeNull();
    const none = await screen.findByTestId("vault-recipient-bundle-none", undefined, { timeout: 3000 });
    expect(none).toHaveTextContent(/hasn't published an encryption key yet/i);
    expect(none).toHaveTextContent(/Waiting for their key/);
    expect(screen.getByTestId("vault-grant-submit")).toHaveTextContent("Share when their key is ready");
    client.clear();
  });

  it("labels grants by whether the person can open the locked file", async () => {
    const alice = await pairedIdentity(217);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.files = [sharedLockedFile({ id: "owned-locked-2", isOwner: true, ownerId: "vault-owner" })];
    mocks.getGrants.mockResolvedValue({
      grants: [
        { userId: "u1", waveAddress: "wnsp://Ψ(52,4,H)/bob", createdAt: "2026-12-06T00:00:00.000Z", hasKeyWrap: true },
        { userId: "u2", waveAddress: "wnsp://Ψ(52,5,H)/cai", createdAt: "2026-12-06T00:00:00.000Z", hasKeyWrap: false },
      ],
    });
    const client = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-owned-locked-2"));
    expect(await screen.findByTestId("vault-grant-wrapped-u1")).toHaveTextContent(/Can open/);
    expect(screen.getByTestId("vault-grant-unwrapped-u2")).toHaveTextContent(/Can't open yet/);
    expect(screen.getByTestId("vault-grants-unwrapped-help")).toHaveTextContent(/Publish my key/);
    client.clear();
  });
});

describe("Wave Vault address guard", () => {
  it("never submits a pasted encryption key as a grant address, even if the form is submitted directly", async () => {
    const alice = await pairedIdentity(219);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.files = [sharedLockedFile({ id: "owned-plain-1", isOwner: true, ownerId: "vault-owner", mediaType: "text/plain" })];
    const client = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-owned-plain-1"));
    await screen.findByTestId("vault-access-dialog");
    const address = screen.getByTestId("vault-grant-address");
    fireEvent.change(address, { target: { value: JSON.stringify(exportDevicePqPublicBundle(alice)) } });
    expect(screen.getByTestId("vault-grant-address-hint")).toHaveTextContent(/not a wave address/i);
    fireEvent.submit(address.closest("form")!);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(mocks.createGrant).not.toHaveBeenCalled();
    client.clear();
  });
});
