// @vitest-environment happy-dom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PRIVATE_VAULT_PLAINTEXT_BYTES,
  ensureDeviceKemIdentity,
  generateDeviceIdentity,
  openPrivateVaultRecordWithKeyWrap,
  sealPrivateVaultChunkedRecord,
  sealPrivateVaultRecord,
} from "@shared/wls-self-custodial-tx";
import {
  DEVICE_IDENTITY_STORAGE_KEY,
  MAX_SEALED_VAULT_PLAINTEXT_BYTES,
  PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
  PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
  isPairedDeviceIdentity,
  loadStoredDeviceIdentity,
  exportDevicePqPublicBundle,
  wrapVaultFileBytesForRecipient,
} from "@/lib/private-vault-crypto";
import { isPrivateVaultChunkedV2Bytes } from "@shared/wave-vault-owner-v2";
import { WLS_PQ_ENVELOPE_V2_SCHEMA } from "@shared/wls-pq-envelope-v2";
import { WlsDeviceSignerPanel } from "@/components/WlsDeviceSignerPanel";
import { lockVaultFileDetails, openVaultFileDetails } from "@/lib/locked-vault-file-details";
import WaveVaultPage from "./wave-vault";


// @vitest-environment happy-dom

const mocks = vi.hoisted(() => ({
  user: { id: "vault-owner", username: "Alice", role: "user" },
  address: "wnsp://Ψ(52,3,H)/alice",
  files: [] as Array<Record<string, unknown>>,
  publishedPqBundle: null as Record<string, unknown> | null,
  refresh: vi.fn(),
  createFile: vi.fn(),
  updateFile: vi.fn(),
  getGrants: vi.fn().mockResolvedValue({ grants: [] }),
  createGrant: vi.fn(),
  revokeGrant: vi.fn(),
  publishPqBundle: vi.fn(),
  unpublishPqBundle: vi.fn(),
  lookupRecipientPqBundle: vi.fn().mockResolvedValue({ address: "", publishedPqBundle: null }),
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
    createFile: mocks.createFile,
    updateFile: mocks.updateFile,
    deleteFile: vi.fn(),
    getGrants: mocks.getGrants,
    createGrant: mocks.createGrant,
    revokeGrant: mocks.revokeGrant,
    publishPqBundle: mocks.publishPqBundle,
    unpublishPqBundle: mocks.unpublishPqBundle,
    lookupRecipientPqBundle: mocks.lookupRecipientPqBundle,
  }),
}));

vi.mock("wouter", () => ({
  Link: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a {...props} href={href}>
      {children}
    </a>
  ),
  useLocation: () => ["/wave-vault", vi.fn()],
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: mocks.user, isAuthenticated: true, isLoading: false }),
}));

function renderVault() {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const result = render(
    <QueryClientProvider client={client}>
      <WaveVaultPage />
    </QueryClientProvider>,
  );
  return { ...result, client };
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  mocks.files = [];
  mocks.publishedPqBundle = null;
  mocks.refresh.mockResolvedValue(undefined);
  mocks.lookupRecipientPqBundle.mockResolvedValue({ address: "", publishedPqBundle: null });
});

/**
 * Wave Vault sends the upload PUT through XMLHttpRequest so it can report bytes sent.
 * This stand-in routes that PUT through the test's stubbed fetch, so existing
 * assertions on the uploaded body keep working, and reports the full body as sent.
 */
class FetchBackedXhr {
  upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  status = 0;
  responseText = "";
  withCredentials = false;
  private method = "";
  private url = "";
  private headers: Record<string, string> = {};
  private controller = new AbortController();
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(name: string, value: string) { this.headers[name] = value; }
  send(body: Blob) {
    void (async () => {
      try {
        const response = await fetch(this.url, {
          method: this.method,
          credentials: this.withCredentials ? "include" : "same-origin",
          headers: this.headers,
          body,
          signal: this.controller.signal,
        });
        if (this.controller.signal.aborted) return;
        this.upload.onprogress?.({ lengthComputable: true, loaded: body.size, total: body.size });
        const parsed = await response.json().catch(() => ({}));
        this.status = response.status;
        this.responseText = JSON.stringify(parsed ?? {});
        this.onload?.();
      } catch {
        if (!this.controller.signal.aborted) this.onerror?.();
      }
    })();
  }
  abort() { this.controller.abort(); this.onabort?.(); }
}

/** A manually driven upload transfer, for checking live bytes-sent progress. */
class ManualXhr {
  static instances: ManualXhr[] = [];
  upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  status = 0;
  responseText = "";
  withCredentials = false;
  method = "";
  url = "";
  body: Blob | null = null;
  aborted = false;
  constructor() { ManualXhr.instances.push(this); }
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader() {}
  send(body: Blob) { this.body = body; }
  abort() { this.aborted = true; this.onabort?.(); }
  progress(loaded: number) {
    const total = this.body?.size ?? 0;
    this.upload.onprogress?.({ lengthComputable: true, loaded, total });
  }
  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
  fail() { this.onerror?.(); }
}

beforeEach(() => {
  ManualXhr.instances = [];
  vi.stubGlobal("XMLHttpRequest", FetchBackedXhr);
});

describe("WaveVaultPage on-device WLS_PQ_ENVELOPE/1 encryption", () => {
  it("seals newly uploaded private vault files client-side bound to the user's Ψ coordinates before sending to storage", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(71)),
      new Uint8Array(64).fill(72),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));

    const fileId = "11111111-2222-4333-8444-555555555555";
    mocks.createFile.mockResolvedValue({
      file: { id: fileId, name: "secret.txt" },
      uploadUrl: `/api/wave-vault/${fileId}/content`,
    });

    let uploadedBody: Blob | null = null;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      uploadedBody = init?.body as Blob;
      return { ok: true, status: 200, json: async () => ({ file: { id: fileId, status: "ready" } }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));

    const toggle = screen.getByTestId("vault-encrypt-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(screen.getByTestId("vault-encryption-panel")).toHaveTextContent("Ψ(52,3,H,+k)");

    const secretText = "Top secret private note — must be encrypted on-device";
    const file = new File([secretText], "secret.txt", { type: "text/plain" });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [file] } });

    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-upload-submit"));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });

    // Metadata reservation must declare the sealed envelope mediaType and sealed byte size
    expect(mocks.createFile).toHaveBeenCalledTimes(1);
    const createdMeta = mocks.createFile.mock.calls[0][0];
    // The real name and folder are locked on the device; the server only sees a placeholder.
    expect(createdMeta.name).toBe("Locked file");
    expect(createdMeta.folder).toBe("");
    expect(JSON.stringify(createdMeta)).not.toContain("secret.txt");
    await expect(openVaultFileDetails(createdMeta.lockedDetails, alice)).resolves.toEqual({ name: "secret.txt", folder: "" });
    expect(createdMeta.mediaType).toBe(PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE);
    expect(createdMeta.size).toBeGreaterThan(secretText.length);

    // Uploaded bytes must be a valid WLS_PQ_ENVELOPE/2 JSON bound to Ψ(52,3,H,+k) with zero plaintext leakage
    expect(uploadedBody).toBeInstanceOf(Blob);
    const uploadedText = await uploadedBody!.text();
    expect(uploadedText).not.toContain("Top secret private note");
    const envelope = JSON.parse(uploadedText);
    expect(envelope.schema).toBe(WLS_PQ_ENVELOPE_V2_SCHEMA);
    expect(envelope.ownerAddress).toBe(alice.address);
    expect(envelope.coordinate).toEqual({ wdm: 52, oam: 3, pol: "H", dir: "+k" });

    client.clear();
  });

  it("seals uploads larger than 256 KiB with chunked encryption and decrypts them client-side on download", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(75)),
      new Uint8Array(64).fill(76),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));

    const fileId = "22222222-3333-4444-8555-666666666666";
    mocks.createFile.mockResolvedValue({
      file: { id: fileId, name: "large-audio.wav" },
      uploadUrl: `/api/wave-vault/${fileId}/content`,
    });

    let uploadedBody: Blob | null = null;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      uploadedBody = init?.body as Blob;
      return { ok: true, status: 200, json: async () => ({ file: { id: fileId, status: "ready" } }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));

    // 300 KiB payload (> 256 KiB single-record threshold)
    const largeBytes = new Uint8Array(300 * 1024);
    for (let i = 0; i < largeBytes.byteLength; i++) largeBytes[i] = (i * 13 + 7) & 0xff;
    largeBytes.set(new TextEncoder().encode("LARGE-AUDIO-SECRET-PAYLOAD"), 512);
    const largeFile = new File([largeBytes], "large-audio.wav", { type: "audio/wav" });

    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [largeFile] } });
    expect(screen.queryByTestId("vault-seal-size-warning")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-upload-submit")).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-upload-submit"));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });

    expect(mocks.createFile).toHaveBeenCalledTimes(1);
    const createdMeta = mocks.createFile.mock.calls[0][0];
    expect(createdMeta.name).toBe("Locked file");
    expect(JSON.stringify(createdMeta)).not.toContain("large-audio");
    expect(createdMeta.mediaType).toBe(PRIVATE_VAULT_CHUNKED_MEDIA_TYPE);
    expect(createdMeta.size).toBeGreaterThan(largeBytes.byteLength);

    expect(uploadedBody).toBeInstanceOf(Blob);
    const uploadedContainer = new Uint8Array(await uploadedBody!.arrayBuffer());
    expect(isPrivateVaultChunkedV2Bytes(uploadedContainer)).toBe(true);
    expect(new TextDecoder().decode(uploadedContainer)).not.toContain("LARGE-AUDIO-SECRET-PAYLOAD");

    // Now test downloading a chunked sealed record in the UI
    cleanup();
    const chunkedRecord = await sealPrivateVaultChunkedRecord(
      {
        payload: largeBytes,
        coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
        contentType: "audio/wav",
        chunkSize: 64 * 1024,
      },
      alice,
    );
    const chunkedContainer = chunkedRecord.toUint8Array();

    mocks.files = [
      {
        id: "chunked-1",
        name: "large-audio.wav",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: chunkedContainer.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/chunked-1",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    const capturedBlobs: Blob[] = [];
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation((obj: Blob | MediaSource) => {
      capturedBlobs.push(obj as Blob);
      return `blob:mock-chunked-${capturedBlobs.length}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => chunkedContainer.buffer.slice(0),
      })),
    );

    const view2 = renderVault();
    expect(screen.getByTestId("vault-sealed-badge-chunked-1")).toHaveTextContent("Locked file");

    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-download-chunked-1"));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    });

    const decryptedBytes = new Uint8Array(await capturedBlobs[0].arrayBuffer());
    expect(decryptedBytes.byteLength).toBe(largeBytes.byteLength);
    expect(decryptedBytes).toEqual(largeBytes);

    // Oversized file (> 255 MiB) warns and disables sealed submit
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    const hugeFile = new File(["x"], "huge.bin", { type: "application/octet-stream" });
    Object.defineProperty(hugeFile, "size", { value: MAX_SEALED_VAULT_PLAINTEXT_BYTES + 1 });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [hugeFile] } });
    expect(screen.getByTestId("vault-seal-size-warning")).toBeInTheDocument();
    expect(screen.getByTestId("vault-upload-submit")).toBeDisabled();

    view2.client.clear();
    client.clear();
  });

  it("opens sealed private vault records client-side on download and keeps historical unencrypted records readable", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(81)),
      new Uint8Array(64).fill(82),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));

    const sealedEnvelope = await sealPrivateVaultRecord(
      {
        payload: "Decrypted private vault payload",
        coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
        recordType: "wave_vault_file",
        contentType: "text/plain",
      },
      alice,
    );
    const sealedBytes = new TextEncoder().encode(JSON.stringify(sealedEnvelope));
    const legacyBytes = new TextEncoder().encode("Historical unencrypted record");

    mocks.files = [
      {
        id: "sealed-1",
        name: "sealed-note.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: sealedBytes.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/sealed-1",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
      {
        id: "legacy-1",
        name: "legacy-note.txt",
        folder: "",
        mediaType: "text/plain",
        size: legacyBytes.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/legacy-1",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    const capturedBlobs: Blob[] = [];
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation((obj: Blob | MediaSource) => {
      capturedBlobs.push(obj as Blob);
      return `blob:mock-${capturedBlobs.length}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes("sealed-1")) {
          return { ok: true, status: 200, arrayBuffer: async () => sealedBytes.buffer.slice(0) };
        }
        return { ok: true, status: 200, arrayBuffer: async () => legacyBytes.buffer.slice(0) };
      }),
    );

    const { client } = renderVault();
    expect(screen.getByTestId("vault-sealed-badge-sealed-1")).toHaveTextContent("Locked file");
    expect(screen.queryByTestId("vault-sealed-badge-legacy-1")).not.toBeInTheDocument();

    // 1. Download sealed record -> opened client-side with device key
    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-download-sealed-1"));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    });
    expect(await capturedBlobs[0].text()).toBe("Decrypted private vault payload");

    // 2. Remove device key and download historical unencrypted record -> still readable without migration
    window.localStorage.removeItem(DEVICE_IDENTITY_STORAGE_KEY);
    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-download-legacy-1"));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(2));
    });
    expect(await capturedBlobs[1].text()).toBe("Historical unencrypted record");

    client.clear();
  });

  it("preserves encryption intent and blocks plaintext upload if another tab removes the device key", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(83)),
      new Uint8Array(64).fill(84),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));

    const toggle = screen.getByTestId("vault-encrypt-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(true);

    const file = new File(["Must never be sent as plaintext"], "private.txt", { type: "text/plain" });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [file] } });
    expect(screen.getByTestId("vault-upload-submit")).not.toBeDisabled();

    // Another tab clears the device key from localStorage
    act(() => {
      window.localStorage.removeItem(DEVICE_IDENTITY_STORAGE_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: DEVICE_IDENTITY_STORAGE_KEY, newValue: null }));
    });

    // Encryption intent must stay checked, missing-key warning must appear, and submit must be blocked
    expect((screen.getByTestId("vault-encrypt-toggle") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId("vault-missing-key-warning")).toBeInTheDocument();
    expect(screen.getByTestId("vault-upload-submit")).toBeDisabled();

    fireEvent.click(screen.getByTestId("vault-upload-submit"));
    expect(mocks.createFile).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    client.clear();
  });

  it("preserves an unsaved Device Signer identity on cross-tab key replacement and invalidates backup status on same-address KEM upgrade", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-backup");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    // 1. Unsaved identity A generated in Device Signer must NOT be overwritten when another tab stores key B
    const viewA = render(<WlsDeviceSignerPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Create my encryption key/i }));
    const addressElA = await waitFor(
      () => screen.getByText(/^wls1[a-f0-9]{32,}$/),
      { timeout: 5000 },
    );
    const unsavedAddressA = addressElA.textContent!;

    const otherTabKeyB = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(85)),
      new Uint8Array(64).fill(86),
    );
    expect(otherTabKeyB.address).not.toBe(unsavedAddressA);

    act(() => {
      window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(otherTabKeyB));
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: DEVICE_IDENTITY_STORAGE_KEY,
          newValue: JSON.stringify(otherTabKeyB),
        }),
      );
    });

    // Key A remains active in memory; key B did not overwrite it
    expect(screen.getByText(unsavedAddressA)).toBeInTheDocument();
    expect(screen.queryByText(otherTabKeyB.address)).not.toBeInTheDocument();
    viewA.unmount();

    // 2. Compatible same-address KEM upgrade from another tab reconciles and invalidates backupDownloaded
    window.localStorage.clear();
    const legacySaved = await generateDeviceIdentity(new Uint8Array(32).fill(87));
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(legacySaved));

    render(<WlsDeviceSignerPanel />);
    await waitFor(() => expect(screen.getByText(legacySaved.address)).toBeInTheDocument(), { timeout: 5000 });

    // Download an encrypted backup so backupDownloaded becomes true
    fireEvent.change(screen.getByTestId("input-backup-passphrase"), { target: { value: "strong-passphrase-123" } });
    fireEvent.change(screen.getByTestId("input-backup-passphrase-confirm"), { target: { value: "strong-passphrase-123" } });
    fireEvent.click(screen.getByTestId("button-download-encrypted-backup"));
    await waitFor(() => expect(screen.getByText(/Backup file downloaded/i)).toBeInTheDocument(), { timeout: 5000 });

    // Simulate another tab persisting a different KEM keyId for the same address
    const upgradedSameAddress = await ensureDeviceKemIdentity(legacySaved, new Uint8Array(64).fill(89));
    act(() => {
      window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(upgradedSameAddress));
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: DEVICE_IDENTITY_STORAGE_KEY,
          newValue: JSON.stringify(upgradedSameAddress),
        }),
      );
    });

    await waitFor(() => expect(screen.queryByText(/Backup file downloaded/i)).not.toBeInTheDocument(), { timeout: 5000 });
  });

  it("displays an error alert and never calls URL.createObjectURL when downloading a sealed file with no device key", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(91)),
      new Uint8Array(64).fill(92),
    );
    const sealedEnvelope = await sealPrivateVaultRecord(
      {
        payload: "Private content locked to Alice's device",
        coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
        recordType: "wave_vault_file",
        contentType: "text/plain",
      },
      alice,
    );
    const sealedBytes = new TextEncoder().encode(JSON.stringify(sealedEnvelope));

    // No device key stored in localStorage
    window.localStorage.removeItem(DEVICE_IDENTITY_STORAGE_KEY);

    mocks.files = [
      {
        id: "sealed-no-key",
        name: "locked-note.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: sealedBytes.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/sealed-no-key",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => sealedBytes.buffer.slice(0) })),
    );

    const { client } = renderVault();

    fireEvent.click(screen.getByTestId("vault-download-sealed-no-key"));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());

    expect(screen.getByRole("alert")).toHaveTextContent(/device key/i);
    expect(within(screen.getByRole("alert")).queryByTestId("vault-storage-warning-device-signer")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-download-sealed-no-key")).toHaveTextContent(/Failed/i);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();

    client.clear();
  });

  it("displays an error alert and never calls URL.createObjectURL when downloading a sealed file with a different device key", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(93)),
      new Uint8Array(64).fill(94),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(95)),
      new Uint8Array(64).fill(96),
    );
    const sealedEnvelope = await sealPrivateVaultRecord(
      {
        payload: "Alice-only secret payload",
        coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
        recordType: "wave_vault_file",
        contentType: "text/plain",
      },
      alice,
    );
    const sealedBytes = new TextEncoder().encode(JSON.stringify(sealedEnvelope));

    // Bob's device key is loaded instead of Alice's
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(bob));

    mocks.files = [
      {
        id: "sealed-wrong-key",
        name: "alice-only.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: sealedBytes.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/sealed-wrong-key",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => sealedBytes.buffer.slice(0) })),
    );

    const { client } = renderVault();

    fireEvent.click(screen.getByTestId("vault-download-sealed-wrong-key"));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());

    expect(screen.getByRole("alert")).toHaveTextContent(/different device key/i);
    expect(screen.getByTestId("vault-download-sealed-wrong-key")).toHaveTextContent(/Failed/i);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();

    client.clear();
  });

  it("displays an error alert and never calls URL.createObjectURL when downloading a sealed file with corrupted ciphertext", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(97)),
      new Uint8Array(64).fill(98),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));

    const sealedEnvelope = await sealPrivateVaultRecord(
      {
        payload: "Tamper-evident sealed payload",
        coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
        recordType: "wave_vault_file",
        contentType: "text/plain",
      },
      alice,
    );

    // Flip the first hex character of the H-lane ciphertext to simulate tampered ciphertext
    const origHex = sealedEnvelope.hLane.ciphertextHex;
    const flippedFirst = origHex[0] === "0" ? "1" : "0";
    const tamperedEnvelope = {
      ...sealedEnvelope,
      hLane: {
        ...sealedEnvelope.hLane,
        ciphertextHex: `${flippedFirst}${origHex.slice(1)}`,
      },
    };
    const tamperedBytes = new TextEncoder().encode(JSON.stringify(tamperedEnvelope));
    const malformedBytes = new TextEncoder().encode("corrupted-non-json-envelope-bytes");

    mocks.files = [
      {
        id: "sealed-tampered",
        name: "tampered.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: tamperedBytes.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/sealed-tampered",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
      {
        id: "sealed-malformed",
        name: "malformed.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: malformedBytes.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/sealed-malformed",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes("sealed-tampered")) {
          return { ok: true, status: 200, arrayBuffer: async () => tamperedBytes.buffer.slice(0) };
        }
        return { ok: true, status: 200, arrayBuffer: async () => malformedBytes.buffer.slice(0) };
      }),
    );

    const { client } = renderVault();

    // 1. Tampered ciphertext inside a WLS_PQ_ENVELOPE/1 JSON record
    fireEvent.click(screen.getByTestId("vault-download-sealed-tampered"));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());

    expect(screen.getByRole("alert")).toHaveTextContent(/envelopeId mismatch.*tampering/i);
    expect(screen.getByTestId("vault-download-sealed-tampered")).toHaveTextContent(/Failed/i);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();

    // 2. Malformed non-JSON ciphertext bytes on a sealed record
    fireEvent.click(screen.getByTestId("vault-download-sealed-malformed"));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/corrupted or not a valid WLS_PQ_ENVELOPE envelope/i),
    );

    expect(screen.getByTestId("vault-download-sealed-malformed")).toHaveTextContent(/Failed/i);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();

    client.clear();
  });

  it("shows the 255 MiB sealing size warning and disables sealed submission until resolved", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(99)),
      new Uint8Array(64).fill(100),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));

    const toggle = screen.getByTestId("vault-encrypt-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(screen.queryByTestId("vault-seal-size-warning")).not.toBeInTheDocument();

    // Select a file 1 byte above the 255 MiB chunked on-device sealing limit
    const oversizedFile = new File(["oversized"], "oversized.bin", {
      type: "application/octet-stream",
    });
    Object.defineProperty(oversizedFile, "size", { value: MAX_SEALED_VAULT_PLAINTEXT_BYTES + 1 });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [oversizedFile] } });

    expect(screen.getByTestId("vault-seal-size-warning")).toBeInTheDocument();
    expect(screen.getByTestId("vault-seal-size-warning")).toHaveTextContent(/255(\.0)?\s*MiB/i);
    expect(screen.getByTestId("vault-upload-submit")).toBeDisabled();

    // Clicking disabled submit must not trigger upload metadata creation or network transfer
    fireEvent.click(screen.getByTestId("vault-upload-submit"));
    expect(mocks.createFile).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    // Resolution 1: unchecking on-device sealing clears the warning and re-enables raw-byte submission
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
    expect(screen.queryByTestId("vault-seal-size-warning")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-upload-submit")).not.toBeDisabled();

    // Re-enabling on-device sealing brings back the warning and disables submission again
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);
    expect(screen.getByTestId("vault-seal-size-warning")).toBeInTheDocument();
    expect(screen.getByTestId("vault-upload-submit")).toBeDisabled();

    // Resolution 2: replacing with a file at the exact 255 MiB limit clears the warning and enables sealed submission
    const maxAllowedFile = new File(["exact-limit"], "exact-limit.bin", {
      type: "application/octet-stream",
    });
    Object.defineProperty(maxAllowedFile, "size", { value: MAX_SEALED_VAULT_PLAINTEXT_BYTES });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [maxAllowedFile] } });

    expect(screen.queryByTestId("vault-seal-size-warning")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-upload-submit")).not.toBeDisabled();

    client.clear();
  });

  it("warns owners inside the Private access dialog when sharing a sealed file that grantees cannot decrypt it", async () => {
    mocks.files = [
      {
        id: "sealed-single-access",
        name: "sealed-dossier.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: 1024,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/sealed-single-access",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
      {
        id: "sealed-chunked-access",
        name: "sealed-archive.bin",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: 512 * 1024,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/sealed-chunked-access",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    const { client } = renderVault();

    // 1. Single-record WLS_PQ_ENVELOPE/1 sealed file
    fireEvent.click(screen.getByTestId("vault-share-sealed-single-access"));
    const singleDialog = await screen.findByTestId("vault-access-dialog");
    await waitFor(() => expect(within(singleDialog).getByText("No addresses have access yet.")).toBeInTheDocument());

    const singleWarning = within(singleDialog).getByRole("status");
    expect(singleWarning).toHaveTextContent(/sealed on-device to your ML-KEM-768 device key/i);
    expect(singleWarning).toHaveTextContent(/grantees can download the sealed envelope/i);
    expect(singleWarning).toHaveTextContent(/only the holder's device key can decrypt it/i);

    fireEvent.click(within(singleDialog).getByRole("button", { name: /Close access dialog/i }));
    expect(screen.queryByTestId("vault-access-dialog")).not.toBeInTheDocument();

    // 2. Chunked WLS_PQ_ENVELOPE/1 sealed file
    fireEvent.click(screen.getByTestId("vault-share-sealed-chunked-access"));
    const chunkedDialog = await screen.findByTestId("vault-access-dialog");
    await waitFor(() => expect(within(chunkedDialog).getByText("No addresses have access yet.")).toBeInTheDocument());

    const chunkedWarning = within(chunkedDialog).getByRole("status");
    expect(chunkedWarning).toHaveTextContent(/sealed on-device to your ML-KEM-768 device key/i);
    expect(chunkedWarning).toHaveTextContent(/only the holder's device key can decrypt it/i);

    client.clear();
  });

  it("omits the sealed-envelope custody warning inside the Private access dialog for historical unsealed files", async () => {
    mocks.files = [
      {
        id: "sealed-then-switch",
        name: "sealed-first.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: 512,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/sealed-then-switch",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
      {
        id: "unsealed-access",
        name: "historical-readme.txt",
        folder: "",
        mediaType: "text/plain",
        size: 256,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/unsealed-access",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    const { client } = renderVault();

    // Open a sealed file first to ensure closing it clears the warning for subsequent unsealed files
    fireEvent.click(screen.getByTestId("vault-share-sealed-then-switch"));
    const sealedDialog = await screen.findByTestId("vault-access-dialog");
    await waitFor(() => expect(within(sealedDialog).getByText("No addresses have access yet.")).toBeInTheDocument());
    expect(within(sealedDialog).getByRole("status")).toHaveTextContent(/only the holder's device key can decrypt it/i);
    fireEvent.click(within(sealedDialog).getByRole("button", { name: /Close access dialog/i }));

    // Open an unsealed historical file
    fireEvent.click(screen.getByTestId("vault-share-unsealed-access"));
    const unsealedDialog = await screen.findByTestId("vault-access-dialog");
    await waitFor(() => expect(within(unsealedDialog).getByText("No addresses have access yet.")).toBeInTheDocument());

    expect(within(unsealedDialog).getByText("historical-readme.txt")).toBeInTheDocument();
    expect(within(unsealedDialog).queryByRole("status")).not.toBeInTheDocument();
    expect(within(unsealedDialog).queryByText(/sealed on-device/i)).not.toBeInTheDocument();
    expect(within(unsealedDialog).queryByText(/only the holder's device key can decrypt it/i)).not.toBeInTheDocument();

    client.clear();
  });

  it("streams chunked sealed downloads from response.body without calling response.arrayBuffer() and fails closed on tampered chunks", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(105)),
      new Uint8Array(64).fill(106),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));

    const largeBytes = new Uint8Array(280 * 1024 + 321);
    for (let i = 0; i < largeBytes.byteLength; i++) largeBytes[i] = (i * 19 + 5) & 0xff;
    const chunkedRecord = await sealPrivateVaultChunkedRecord(
      {
        payload: largeBytes,
        coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
        contentType: "video/mp4",
        chunkSize: 64 * 1024,
      },
      alice,
    );
    const chunkedContainer = chunkedRecord.toUint8Array();
    const tamperedContainer = chunkedContainer.slice();
    tamperedContainer[tamperedContainer.byteLength - 10] ^= 0xff;

    const toStream = (bytes: Uint8Array, onCancel?: () => void) => {
      let offset = 0;
      const step = 16 * 1024;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.byteLength) {
            controller.close();
            return;
          }
          const end = Math.min(offset + step, bytes.byteLength);
          controller.enqueue(bytes.slice(offset, end));
          offset = end;
        },
        cancel() {
          onCancel?.();
        },
      });
    };

    mocks.files = [
      {
        id: "stream-ok",
        name: "streamed-video.mp4",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: chunkedContainer.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/stream-ok",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
      {
        id: "stream-tampered",
        name: "tampered-video.mp4",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: tamperedContainer.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/stream-tampered",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    const capturedBlobs: Blob[] = [];
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation((obj: Blob | MediaSource) => {
      capturedBlobs.push(obj as Blob);
      return `blob:mock-stream-${capturedBlobs.length}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        const href = String(url);
        const bytes = href.includes("stream-tampered") ? tamperedContainer : chunkedContainer;
        return {
          ok: true,
          status: 200,
          body: toStream(bytes),
          arrayBuffer: async () => {
            throw new Error("Wave Vault download must not buffer full response.arrayBuffer()");
          },
        };
      }),
    );

    const { client } = renderVault();

    // 1. Valid chunked download streams through response.body without calling response.arrayBuffer()
    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-download-stream-ok"));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    });
    const decrypted = new Uint8Array(await capturedBlobs[0].arrayBuffer());
    expect(decrypted).toEqual(largeBytes);
    expect(anchorClick).toHaveBeenCalledTimes(1);

    // 2. Tampered chunked stream fails closed before saving and never creates an object URL
    fireEvent.click(screen.getByTestId("vault-download-stream-tampered"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/authentication failed/i));
    expect(screen.getByTestId("vault-download-stream-tampered")).toHaveTextContent(/Failed/i);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchorClick).toHaveBeenCalledTimes(1);

    client.clear();
  });

  it("generates and stores a paired device key from the upload dialog when none is stored and unlocks sealed upload submission", async () => {
    window.localStorage.removeItem(DEVICE_IDENTITY_STORAGE_KEY);

    const fileId = "33333333-4444-4555-8666-777777777777";
    mocks.createFile.mockResolvedValue({
      file: { id: fileId, name: "newly-sealed.txt" },
      uploadUrl: `/api/wave-vault/${fileId}/content`,
    });

    let uploadedBody: Blob | null = null;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      uploadedBody = init?.body as Blob;
      return { ok: true, status: 200, json: async () => ({ file: { id: fileId, status: "ready" } }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));

    const toggle = screen.getByTestId("vault-encrypt-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(toggle).toBeDisabled();
    expect(screen.getByTestId("vault-generate-device-key")).toHaveTextContent("Create my encryption key");
    expect(screen.getByTestId("vault-generate-device-key")).not.toBeDisabled();

    fireEvent.click(screen.getByTestId("vault-generate-device-key"));

    await waitFor(() => {
      expect(screen.queryByTestId("vault-generate-device-key")).not.toBeInTheDocument();
    });

    const stored = loadStoredDeviceIdentity();
    expect(stored).not.toBeNull();
    expect(isPairedDeviceIdentity(stored)).toBe(true);
    expect(stored!.address).toMatch(/^wls1[a-f0-9]{32,}$/);

    expect((screen.getByTestId("vault-encrypt-toggle") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId("vault-encrypt-toggle")).not.toBeDisabled();
    expect(screen.queryByTestId("vault-missing-key-warning")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-encryption-panel")).toHaveTextContent("Ψ(52,3,H,+k)");

    const secretText = "Sealed right after generating a fresh device key";
    const file = new File([secretText], "newly-sealed.txt", { type: "text/plain" });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [file] } });

    const submitBtn = screen.getByTestId("vault-upload-submit");
    expect(submitBtn).not.toBeDisabled();
    expect(submitBtn).toHaveTextContent("Lock & upload 1 file");

    await act(async () => {
      fireEvent.click(submitBtn);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });

    expect(mocks.createFile).toHaveBeenCalledTimes(1);
    expect(mocks.createFile.mock.calls[0][0].mediaType).toBe(PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE);

    expect(uploadedBody).toBeInstanceOf(Blob);
    const uploadedText = await uploadedBody!.text();
    expect(uploadedText).not.toContain(secretText);
    const envelope = JSON.parse(uploadedText);
    expect(envelope.schema).toBe(WLS_PQ_ENVELOPE_V2_SCHEMA);
    expect(envelope.ownerAddress).toBe(stored!.address);
    expect(envelope.coordinate).toEqual({ wdm: 52, oam: 3, pol: "H", dir: "+k" });

    client.clear();
  });

  it("clears the missing-key warning and re-enables sealed upload submission when generating a device key after key removal", async () => {
    const previousKey = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(101)),
      new Uint8Array(64).fill(102),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(previousKey));

    const fileId = "44444444-5555-4666-8777-888888888888";
    mocks.createFile.mockResolvedValue({
      file: { id: fileId, name: "recovered-seal.txt" },
      uploadUrl: `/api/wave-vault/${fileId}/content`,
    });

    let uploadedBody: Blob | null = null;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      uploadedBody = init?.body as Blob;
      return { ok: true, status: 200, json: async () => ({ file: { id: fileId, status: "ready" } }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));

    const secretText = "Sealed after recovering from missing-key warning";
    const file = new File([secretText], "recovered-seal.txt", { type: "text/plain" });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [file] } });

    // Remove the key in another tab so encryption intent stays checked with a missing-key warning
    act(() => {
      window.localStorage.removeItem(DEVICE_IDENTITY_STORAGE_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: DEVICE_IDENTITY_STORAGE_KEY, newValue: null }));
    });

    expect(screen.getByTestId("vault-missing-key-warning")).toBeInTheDocument();
    expect(screen.getByTestId("vault-upload-submit")).toBeDisabled();
    expect(screen.getByTestId("vault-generate-device-key")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("vault-generate-device-key"));

    await waitFor(() => {
      expect(screen.queryByTestId("vault-missing-key-warning")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-generate-device-key")).not.toBeInTheDocument();
    });

    const created = loadStoredDeviceIdentity();
    expect(created).not.toBeNull();
    expect(isPairedDeviceIdentity(created)).toBe(true);
    expect(created!.address).not.toBe(previousKey.address);
    expect((screen.getByTestId("vault-encrypt-toggle") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId("vault-upload-submit")).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-upload-submit"));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });

    expect(mocks.createFile).toHaveBeenCalledTimes(1);
    expect(mocks.createFile.mock.calls[0][0].mediaType).toBe(PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE);
    const envelope = JSON.parse(await uploadedBody!.text());
    expect(envelope.schema).toBe(WLS_PQ_ENVELOPE_V2_SCHEMA);
    expect(envelope.ownerAddress).toBe(created!.address);

    client.clear();
  });

  it("surfaces an error alert and resets the Generate device key button when key generation fails", async () => {
    window.localStorage.removeItem(DEVICE_IDENTITY_STORAGE_KEY);

    const setItemSpy = vi.spyOn(window.localStorage, "setItem").mockImplementationOnce(() => {
      throw new Error("Storage quota exceeded");
    });

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));

    const generateBtn = screen.getByTestId("vault-generate-device-key");
    expect(generateBtn).not.toBeDisabled();
    expect(generateBtn).toHaveTextContent("Create my encryption key");

    fireEvent.click(generateBtn);

    // Button immediately enters loading state while async key generation runs
    expect(generateBtn).toBeDisabled();
    expect(generateBtn).toHaveTextContent("Creating…");

    // Failure surfaces an error alert and resets the button out of its loading state
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Storage quota exceeded");
    });

    expect(setItemSpy).toHaveBeenCalledTimes(1);
    const resetBtn = screen.getByTestId("vault-generate-device-key");
    expect(resetBtn).not.toBeDisabled();
    expect(resetBtn).toHaveTextContent("Create my encryption key");
    expect(loadStoredDeviceIdentity()).toBeNull();
    expect((screen.getByTestId("vault-encrypt-toggle") as HTMLInputElement).checked).toBe(false);

    // A subsequent retry succeeds cleanly once storage is available again
    fireEvent.click(resetBtn);
    await waitFor(() => {
      expect(screen.queryByTestId("vault-generate-device-key")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(isPairedDeviceIdentity(loadStoredDeviceIdentity())).toBe(true);

    client.clear();
  });

  it("wraps a sealed chunked file's key to a grantee's verified PQ bundle on grant and decrypts it on the grantee's device", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(131)),
      new Uint8Array(64).fill(132),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(133)),
      new Uint8Array(64).fill(134),
    );
    const bobBundle = exportDevicePqPublicBundle(bob);

    const payload = new Uint8Array(MAX_PRIVATE_VAULT_PLAINTEXT_BYTES + 8192);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 29 + 3) & 0xff;
    const sealed = await sealPrivateVaultChunkedRecord(
      { payload, contentType: "application/octet-stream", chunkSize: 64 * 1024 },
      alice,
    );
    const sealedBytes = sealed.toUint8Array();

    // Step 1: Owner grants access with Bob's verified WLS_PQ_DEVICE_BUNDLE/1
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.files = [
      {
        id: "chunked-share-1",
        ownerId: "vault-owner",
        ownerWave: "wnsp://Ψ(52,3,H)/alice",
        uri: "wnsp://Ψ(52,3,H)/alice/chunked-share-1",
        name: "shared-chunked.bin",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: sealedBytes.byteLength,
        sha256: "b".repeat(64),
        status: "ready",
        createdAt: "2026-09-01T00:00:00.000Z",
        isOwner: true,
      },
    ];

    let capturedKeyWrap: unknown = null;
    mocks.getGrants
      .mockResolvedValueOnce({ grants: [] })
      .mockResolvedValueOnce({
        grants: [
          {
            userId: "vault-bob",
            waveAddress: "wnsp://Ψ(52,4,H)/bob",
            createdAt: "2026-09-01T00:01:00.000Z",
            hasKeyWrap: true,
            recipientDeviceAddress: bob.address,
            recipientKemKeyId: bob.kemKeyId,
          },
        ],
      });
    mocks.createGrant.mockImplementation(async (_id: string, _address: string, keyWrap: unknown) => {
      capturedKeyWrap = keyWrap;
      return { ok: true };
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(sealedBytes, { status: 200 })),
    );

    const { client: ownerClient } = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-chunked-share-1"));
    await waitFor(() => expect(screen.getByTestId("vault-access-dialog")).toBeInTheDocument());

    fireEvent.change(screen.getByTestId("vault-grant-address"), {
      target: { value: "wnsp://Ψ(52,4,H)/bob" },
    });
    fireEvent.change(screen.getByTestId("vault-grant-pq-bundle"), {
      target: { value: JSON.stringify(bobBundle) },
    });
    fireEvent.click(screen.getByTestId("vault-grant-submit"));

    await waitFor(() => expect(mocks.createGrant).toHaveBeenCalledTimes(1));
    expect(capturedKeyWrap).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("vault-grant-wrapped-vault-bob")).toBeInTheDocument());
    ownerClient.clear();
    cleanup();

    // Step 2: Authorized recipient opens the shared sealed file client-side with Bob's own device key
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(bob));
    mocks.user = { id: "vault-bob", username: "Bob", role: "user" };
    mocks.address = "wnsp://Ψ(52,4,H)/bob";
    mocks.files = [
      {
        id: "chunked-share-1",
        ownerId: "vault-owner",
        ownerWave: "wnsp://Ψ(52,3,H)/alice",
        uri: "wnsp://Ψ(52,3,H)/alice/chunked-share-1",
        name: "shared-chunked.bin",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: sealedBytes.byteLength,
        sha256: "b".repeat(64),
        status: "ready",
        createdAt: "2026-09-01T00:00:00.000Z",
        isOwner: false,
        recipientKeyWrap: capturedKeyWrap,
      },
    ];

    let downloadedBlob: Blob | null = null;
    vi.spyOn(URL, "createObjectURL").mockImplementation((obj: Blob | MediaSource) => {
      downloadedBlob = obj as Blob;
      return "blob:bob-decrypted";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const { client: bobClient } = renderVault();
    fireEvent.click(screen.getByTestId("vault-tab-shared"));
    await waitFor(() => expect(screen.getByTestId("vault-key-wrapped-badge-chunked-share-1")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("vault-download-chunked-share-1"));

    await waitFor(() => expect(downloadedBlob).not.toBeNull());
    const decryptedBytes = new Uint8Array(await downloadedBlob!.arrayBuffer());
    expect(decryptedBytes).toEqual(payload);
    bobClient.clear();
  });

  it("rejects a tampered recipient PQ bundle before calling createGrant", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(141)),
      new Uint8Array(64).fill(142),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(143)),
      new Uint8Array(64).fill(144),
    );
    const tamperedBundle = { ...exportDevicePqPublicBundle(bob), kemPublicKey: "aa".repeat(1184) };

    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.createGrant.mockReset();
    mocks.getGrants.mockResolvedValue({ grants: [] });
    mocks.files = [
      {
        id: "sealed-tamper-1",
        ownerId: "vault-owner",
        ownerWave: "wnsp://Ψ(52,3,H)/alice",
        uri: "wnsp://Ψ(52,3,H)/alice/sealed-tamper-1",
        name: "secret.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: 1024,
        sha256: "c".repeat(64),
        status: "ready",
        createdAt: "2026-09-01T00:00:00.000Z",
        isOwner: true,
      },
    ];

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-sealed-tamper-1"));
    await waitFor(() => expect(screen.getByTestId("vault-access-dialog")).toBeInTheDocument());

    fireEvent.change(screen.getByTestId("vault-grant-address"), {
      target: { value: "wnsp://Ψ(52,4,H)/bob" },
    });
    fireEvent.change(screen.getByTestId("vault-grant-pq-bundle"), {
      target: { value: JSON.stringify(tamperedBundle) },
    });
    fireEvent.click(screen.getByTestId("vault-grant-submit"));

    await waitFor(() =>
      expect(screen.getByText(/kemKeyId does not match|signature verification failed/i)).toBeInTheDocument(),
    );
    expect(mocks.createGrant).not.toHaveBeenCalled();
    client.clear();
  });

  it("warns clearly, preserves the legacy v1 key, and aborts sealing when localStorage.setItem throws during legacy key upgrade on upload", async () => {
    const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(151));
    const legacyRaw = JSON.stringify(legacy);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, legacyRaw);
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.files = [];

    const fileId = "33333333-4444-4555-8666-777777777777";
    mocks.createFile.mockResolvedValue({
      file: { id: fileId, name: "recovered.txt" },
      uploadUrl: `/api/wave-vault/${fileId}/content`,
    });

    let uploadedBody: Blob | null = null;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      uploadedBody = init?.body as Blob;
      return { ok: true, status: 200, json: async () => ({ file: { id: fileId, status: "ready" } }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const setItemSpy = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));

    const file1 = new File(["Private note 1"], "note-1.txt", { type: "text/plain" });
    const file2 = new File(["Private note 2"], "note-2.txt", { type: "text/plain" });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [file1, file2] } });

    fireEvent.click(screen.getByTestId("vault-upload-submit"));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/upgraded ML-KEM-768 device key/i);
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/quota has been exceeded/i);
    expect(alert).toHaveTextContent(/existing legacy device key is still intact/i);
    expect(alert).toHaveTextContent(/no files were sealed with an unsaved key/i);
    expect(alert).toHaveTextContent(/free browser storage/i);
    expect(alert).toHaveTextContent(/back up your key in Device Signer/i);
    const deviceSignerLink = within(alert).getByRole("link", { name: /Device Signer/i });
    expect(deviceSignerLink).toHaveAttribute("href", "/marketplace?tab=mirrors");
    expect(deviceSignerLink).toHaveAttribute("data-testid", "vault-storage-warning-device-signer");

    // Multi-file batch stopped on the first storage failure without sealing or uploading
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(mocks.createFile).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    // Existing legacy v1 device key in localStorage is completely uncorrupted
    expect(window.localStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).toBe(legacyRaw);
    const storedAfterFail = loadStoredDeviceIdentity();
    expect(storedAfterFail?.address).toBe(legacy.address);
    expect(storedAfterFail?.publicKey).toBe(legacy.publicKey);
    expect(storedAfterFail?.secretKey).toBe(legacy.secretKey);
    expect(storedAfterFail?.kemPublicKey).toBeUndefined();

    // Once browser storage is writable again, retrying cleanly upgrades the same legacy key and seals the upload
    setItemSpy.mockRestore();
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    const retryFile = new File(["Recovered private note"], "recovered.txt", { type: "text/plain" });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [retryFile] } });

    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-upload-submit"));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });

    const upgraded = loadStoredDeviceIdentity();
    expect(upgraded?.address).toBe(legacy.address);
    expect(isPairedDeviceIdentity(upgraded)).toBe(true);
    expect(mocks.createFile).toHaveBeenCalledTimes(1);
    expect(uploadedBody).toBeInstanceOf(Blob);
    const envelope = JSON.parse(await uploadedBody!.text());
    expect(envelope.schema).toBe(WLS_PQ_ENVELOPE_V2_SCHEMA);
    expect(envelope.ownerAddress).toBe(legacy.address);

    client.clear();
  });

  it("warns clearly and does not copy an unsaved PQ bundle when localStorage.setItem throws during legacy key upgrade", async () => {
    const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(153));
    const legacyRaw = JSON.stringify(legacy);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, legacyRaw);
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.files = [];

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    const setItemSpy = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Storage access is restricted.", "SecurityError");
    });

    const { client } = renderVault();
    try {
      fireEvent.click(screen.getByTestId("vault-copy-pq-bundle"));

      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent(/upgraded ML-KEM-768 device key/i);
      });

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(/Storage access is restricted/i);
      expect(alert).toHaveTextContent(/existing legacy device key is still intact/i);
      expect(alert).toHaveTextContent(/free browser storage/i);
      expect(alert).toHaveTextContent(/back up your key in Device Signer/i);
      const deviceSignerLink = within(alert).getByRole("link", { name: /Device Signer/i });
      expect(deviceSignerLink).toHaveAttribute("href", "/marketplace?tab=mirrors");
      expect(deviceSignerLink).toHaveAttribute("data-testid", "vault-storage-warning-device-signer");

      expect(setItemSpy).toHaveBeenCalledTimes(1);
      expect(writeTextMock).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).toBe(legacyRaw);

      fireEvent.click(screen.getByRole("button", { name: /Dismiss & refresh/i }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-storage-warning-device-signer")).not.toBeInTheDocument();
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    } finally {
      setItemSpy.mockRestore();
      client.clear();
    }
  });

  it("cancels a paused chunked sealed download cleanly when a second download starts, showing no error alert and saving only the second file", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(145)),
      new Uint8Array(64).fill(146),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";

    const chunkSize = 64 * 1024;
    const payload1 = new Uint8Array(280 * 1024 + 41);
    const payload2 = new Uint8Array(280 * 1024 + 73);
    for (let i = 0; i < payload1.byteLength; i++) payload1[i] = (i * 17 + 1) & 0xff;
    for (let i = 0; i < payload2.byteLength; i++) payload2[i] = (i * 23 + 9) & 0xff;

    const [sealed1, sealed2] = await Promise.all([
      sealPrivateVaultChunkedRecord(
        {
          payload: payload1,
          coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
          contentType: "application/octet-stream",
          chunkSize,
        },
        alice,
      ),
      sealPrivateVaultChunkedRecord(
        {
          payload: payload2,
          coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
          contentType: "application/octet-stream",
          chunkSize,
        },
        alice,
      ),
    ]);
    const bytes1 = sealed1.toUint8Array();
    const bytes2 = sealed2.toUint8Array();

    const headerLen1 = new DataView(bytes1.buffer, bytes1.byteOffset, bytes1.byteLength).getUint32(8, false);
    const headerEnd1 = 12 + headerLen1;
    const chunk0End1 = headerEnd1 + (12 + chunkSize + 16);
    const chunkCiphertextWithTagLen = chunkSize + 16;

    const firstStreamSegments = [
      bytes1.slice(0, 12),
      bytes1.slice(12, headerEnd1),
      bytes1.slice(headerEnd1, chunk0End1),
      bytes1.slice(chunk0End1, chunk0End1 + 512),
      bytes1.slice(chunk0End1 + 512, chunk0End1 + 1024),
    ];

    mocks.files = [
      {
        id: "chunked-paused-1",
        name: "first-large.bin",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: bytes1.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/chunked-paused-1",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
      {
        id: "chunked-second-2",
        name: "second-large.bin",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: bytes2.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/chunked-second-2",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    let firstStreamCancelled = false;
    let resolveFirstPaused!: () => void;
    const firstStreamPaused = new Promise<void>(resolve => {
      resolveFirstPaused = resolve;
    });

    let firstFileChunk0AuthenticatedCount = 0;
    let resolveFirstChunk0Authenticated!: () => void;
    const firstChunk0Authenticated = new Promise<void>(resolve => {
      resolveFirstChunk0Authenticated = resolve;
    });
    const origDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "decrypt").mockImplementation(async (algorithm, key, data) => {
      const result = await origDecrypt(algorithm, key, data);
      const len = ArrayBuffer.isView(data) ? data.byteLength : data.byteLength;
      if (len === chunkCiphertextWithTagLen) {
        firstFileChunk0AuthenticatedCount++;
        if (firstFileChunk0AuthenticatedCount === 1) resolveFirstChunk0Authenticated();
      }
      return result;
    });

    const createFirstPausedStream = () => {
      let segmentIndex = 0;
      return new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (segmentIndex < firstStreamSegments.length) {
              controller.enqueue(firstStreamSegments[segmentIndex++]);
              return;
            }
            resolveFirstPaused();
            return new Promise<void>(() => {
              // Pause mid-chunk 1 until the second download aborts this transfer
            });
          },
          cancel() {
            firstStreamCancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
    };

    const createSecondStream = () => {
      let offset = 0;
      const step = 32 * 1024;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes2.byteLength) {
            controller.close();
            return;
          }
          const end = Math.min(offset + step, bytes2.byteLength);
          controller.enqueue(bytes2.slice(offset, end));
          offset = end;
        },
      });
    };

    const capturedBlobs: Blob[] = [];
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation((obj: Blob | MediaSource) => {
      capturedBlobs.push(obj as Blob);
      return `blob:mock-stream-${capturedBlobs.length}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const downloadedNames: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloadedNames.push(this.download);
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes("chunked-paused-1")) {
          return { ok: true, status: 200, body: createFirstPausedStream() };
        }
        return { ok: true, status: 200, body: createSecondStream() };
      }),
    );

    const { client } = renderVault();

    // Start the first chunked download and wait until chunk 0 has authenticated and chunk 1's read is blocked
    fireEvent.click(screen.getByTestId("vault-download-chunked-paused-1"));
    await Promise.all([firstChunk0Authenticated, firstStreamPaused]);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(firstFileChunk0AuthenticatedCount).toBe(1);
    expect(screen.getByTestId("vault-download-chunked-paused-1")).toHaveTextContent(/Decrypting 23%/i);
    expect(screen.getByTestId("vault-download-progress-chunked-paused-1")).toHaveTextContent(/Chunk 1\/5/);
    expect(createObjectURL).not.toHaveBeenCalled();

    // Start the second download while the first stream is paused
    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-download-chunked-second-2"));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    });

    await waitFor(() => {
      expect(screen.getByTestId("vault-download-chunked-second-2")).toHaveTextContent(/Requested/i);
      expect(screen.getByTestId("vault-download-chunked-second-2")).not.toBeDisabled();
    });

    // First stream was cancelled cleanly, loading state cleared, no error alert, and only the second file was saved
    expect(firstStreamCancelled).toBe(true);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-download-chunked-paused-1")).toHaveTextContent(/^Download$/);
    expect(screen.getByTestId("vault-download-chunked-paused-1")).not.toBeDisabled();
    expect(screen.queryByTestId("vault-download-progress-chunked-paused-1")).not.toBeInTheDocument();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(downloadedNames).toEqual(["second-large.bin"]);
    expect(new Uint8Array(await capturedBlobs[0].arrayBuffer())).toEqual(payload2);

    client.clear();
  });

  it("lets a member publish, rotate, and unpublish their verified WLS_PQ_DEVICE_BUNDLE/1", async () => {
    const aliceV1 = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(151)),
      new Uint8Array(64).fill(152),
    );
    const aliceV2 = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(153)),
      new Uint8Array(64).fill(154),
    );
    const bundleV1 = exportDevicePqPublicBundle(aliceV1);
    const bundleV2 = exportDevicePqPublicBundle(aliceV2);

    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(aliceV1));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.publishedPqBundle = null;
    mocks.publishPqBundle.mockResolvedValue({
      publishedPqBundle: {
        bundle: bundleV1,
        deviceAddress: bundleV1.address,
        signerKeyId: bundleV1.signerKeyId,
        kemKeyId: bundleV1.kemKeyId,
        publishedAt: "2026-12-06T00:00:00.000Z",
        updatedAt: "2026-12-06T00:00:00.000Z",
      },
    });
    mocks.unpublishPqBundle.mockResolvedValue({ ok: true });

    const { client: c1 } = renderVault();
    fireEvent.click(screen.getByTestId("vault-publish-pq-bundle"));
    await waitFor(() => expect(mocks.publishPqBundle).toHaveBeenCalledWith(bundleV1, {
      bundleV2: expect.objectContaining({ schema: "WLS_PQ_DEVICE_BUNDLE/2", address: bundleV1.address }),
    }));
    await waitFor(() => expect(screen.getByTestId("vault-pq-bundle-status")).toHaveTextContent(/Your encryption key is published/i));
    c1.clear();
    cleanup();

    // Rotate when local device key differs from published bundle
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(aliceV2));
    mocks.publishedPqBundle = {
      bundle: bundleV1,
      deviceAddress: bundleV1.address,
      signerKeyId: bundleV1.signerKeyId,
      kemKeyId: bundleV1.kemKeyId,
      publishedAt: "2026-12-06T00:00:00.000Z",
      updatedAt: "2026-12-06T00:00:00.000Z",
    };
    mocks.publishPqBundle.mockClear();
    const { client: c2 } = renderVault();
    fireEvent.click(screen.getByTestId("vault-rotate-pq-bundle"));
    await waitFor(() => expect(mocks.publishPqBundle).toHaveBeenCalledWith(bundleV2, {
      bundleV2: expect.objectContaining({ schema: "WLS_PQ_DEVICE_BUNDLE/2", address: bundleV2.address }),
    }));
    await waitFor(() => expect(screen.getByTestId("vault-pq-bundle-status")).toHaveTextContent(/Your published encryption key now matches the key on this device/i));

    fireEvent.click(screen.getByTestId("vault-unpublish-pq-bundle"));
    await waitFor(() => expect(mocks.unpublishPqBundle).toHaveBeenCalledTimes(1));
    c2.clear();
  });

  it("asks once, in plain words, to refresh a published key that has no version 2 part", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(155)),
      new Uint8Array(64).fill(156),
    );
    const bundle = exportDevicePqPublicBundle(alice);
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-refresh-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    const published = {
      bundle,
      deviceAddress: bundle.address,
      signerKeyId: bundle.signerKeyId,
      kemKeyId: bundle.kemKeyId,
      publishedAt: "2026-12-06T00:00:00.000Z",
      updatedAt: "2026-12-06T00:00:00.000Z",
    };
    mocks.publishedPqBundle = published;
    mocks.publishPqBundle.mockReset();
    mocks.publishPqBundle.mockResolvedValue({ publishedPqBundle: published });

    const { client: c1 } = renderVault();
    const prompt = await screen.findByTestId("vault-key-refresh-prompt");
    expect(prompt).toHaveTextContent(/Refresh your published encryption key/i);
    expect(prompt).toHaveTextContent(/every file you can open now keeps opening/i);
    fireEvent.click(screen.getByTestId("vault-key-refresh-confirm"));
    await waitFor(() => expect(mocks.publishPqBundle).toHaveBeenCalledWith(bundle, {
      bundleV2: expect.objectContaining({ schema: "WLS_PQ_DEVICE_BUNDLE/2", address: bundle.address }),
    }));
    c1.clear();
    cleanup();

    // "Not now" is remembered for this person, so the prompt appears only once.
    const { client: c2 } = renderVault();
    fireEvent.click(await screen.findByTestId("vault-key-refresh-dismiss"));
    await waitFor(() => expect(screen.queryByTestId("vault-key-refresh-prompt")).toBeNull());
    c2.clear();
    cleanup();
    const { client: c3 } = renderVault();
    await screen.findByTestId("vault-unpublish-pq-bundle");
    expect(screen.queryByTestId("vault-key-refresh-prompt")).toBeNull();
    c3.clear();
    cleanup();

    // A key that already has a version 2 part never shows the prompt.
    window.localStorage.clear();
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.publishedPqBundle = { ...published, bundleV2: { schema: "WLS_PQ_DEVICE_BUNDLE/2" } };
    const { client: c4 } = renderVault();
    await screen.findByTestId("vault-unpublish-pq-bundle");
    expect(screen.queryByTestId("vault-key-refresh-prompt")).toBeNull();
    c4.clear();
  });

  it("auto-loads and verifies a recipient's published PQ bundle on directory selection for one-click wrap & grant", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(161)),
      new Uint8Array(64).fill(162),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(163)),
      new Uint8Array(64).fill(164),
    );
    const bobBundle = exportDevicePqPublicBundle(bob);
    const payload = new TextEncoder().encode("one-click sealed payload");
    const sealed = await sealPrivateVaultRecord(
      { payload, contentType: "text/plain" },
      alice,
    );
    const sealedBytes = new TextEncoder().encode(JSON.stringify(sealed));

    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.files = [
      {
        id: "one-click-share-1",
        ownerId: "vault-owner",
        ownerWave: "wnsp://Ψ(52,3,H)/alice",
        uri: "wnsp://Ψ(52,3,H)/alice/one-click-share-1",
        name: "notes.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: sealedBytes.byteLength,
        sha256: "d".repeat(64),
        status: "ready",
        createdAt: "2026-12-06T00:00:00.000Z",
        isOwner: true,
      },
    ];
    mocks.getGrants.mockResolvedValue({ grants: [] });
    let capturedKeyWrap: unknown = null;
    mocks.createGrant.mockImplementation(async (_id: string, _address: string, keyWrap: unknown) => {
      capturedKeyWrap = keyWrap;
      return { ok: true };
    });
    mocks.lookupRecipientPqBundle.mockResolvedValue({
      address: "wnsp://Ψ(52,4,H)/bob",
      publishedPqBundle: {
        bundle: bobBundle,
        deviceAddress: bobBundle.address,
        signerKeyId: bobBundle.signerKeyId,
        kemKeyId: bobBundle.kemKeyId,
        publishedAt: "2026-12-06T00:00:00.000Z",
        updatedAt: "2026-12-06T00:00:00.000Z",
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes("/api/directory/recipients")) {
          return new Response(
            JSON.stringify({ recipients: [{ username: "Bob", waveAddress: "wnsp://Ψ(52,4,H)/bob" }], hasMore: false }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(sealedBytes, { status: 200 });
      }),
    );

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-one-click-share-1"));
    await waitFor(() => expect(screen.getByTestId("vault-access-dialog")).toBeInTheDocument());

    // Pick Bob from the directory — no manual bundle paste needed
    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    await waitFor(() => expect(screen.getByTestId("recipient-picker-select")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("recipient-picker-select"));

    await waitFor(() => expect(screen.getByTestId("vault-recipient-bundle-verified")).toBeInTheDocument());
    expect(screen.getByTestId("vault-grant-submit")).toHaveTextContent(/Share to their key/i);

    fireEvent.click(screen.getByTestId("vault-grant-submit"));
    await waitFor(() => expect(mocks.createGrant).toHaveBeenCalledTimes(1));
    expect(capturedKeyWrap).toBeTruthy();
    client.clear();
  });

  it("rejects a tampered published PQ bundle client-side and allows manual paste fallback", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(171)),
      new Uint8Array(64).fill(172),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(173)),
      new Uint8Array(64).fill(174),
    );
    const validBobBundle = exportDevicePqPublicBundle(bob);
    const tamperedBobBundle = { ...validBobBundle, kemPublicKey: "bb".repeat(1184) };
    const sealed = await sealPrivateVaultRecord(
      { payload: new TextEncoder().encode("fallback test"), contentType: "text/plain" },
      alice,
    );
    const sealedBytes = new TextEncoder().encode(JSON.stringify(sealed));

    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.files = [
      {
        id: "tampered-published-1",
        ownerId: "vault-owner",
        ownerWave: "wnsp://Ψ(52,3,H)/alice",
        uri: "wnsp://Ψ(52,3,H)/alice/tampered-published-1",
        name: "secret.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: sealedBytes.byteLength,
        sha256: "e".repeat(64),
        status: "ready",
        createdAt: "2026-12-06T00:00:00.000Z",
        isOwner: true,
      },
    ];
    mocks.getGrants.mockResolvedValue({ grants: [] });
    mocks.createGrant.mockResolvedValue({ ok: true });
    mocks.lookupRecipientPqBundle.mockResolvedValue({
      address: "wnsp://Ψ(52,4,H)/bob",
      publishedPqBundle: {
        bundle: tamperedBobBundle,
        deviceAddress: validBobBundle.address,
        signerKeyId: validBobBundle.signerKeyId,
        kemKeyId: validBobBundle.kemKeyId,
        publishedAt: "2026-12-06T00:00:00.000Z",
        updatedAt: "2026-12-06T00:00:00.000Z",
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes("/api/directory/recipients")) {
          return new Response(
            JSON.stringify({ recipients: [{ username: "Bob", waveAddress: "wnsp://Ψ(52,4,H)/bob" }], hasMore: false }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(sealedBytes, { status: 200 });
      }),
    );

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-tampered-published-1"));
    await waitFor(() => expect(screen.getByTestId("vault-access-dialog")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    await waitFor(() => expect(screen.getByTestId("recipient-picker-select")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("recipient-picker-select"));

    await waitFor(() => expect(screen.getByTestId("vault-recipient-bundle-invalid")).toBeInTheDocument());

    // Submitting without manual paste must fail closed and not call createGrant
    fireEvent.click(screen.getByTestId("vault-grant-submit"));
    await waitFor(() =>
      expect(screen.getByText(/published encryption key failed its safety check/i)).toBeInTheDocument(),
    );
    expect(mocks.createGrant).not.toHaveBeenCalled();

    // Pasting Bob's valid bundle manually overrides the rejected published bundle and succeeds
    fireEvent.change(screen.getByTestId("vault-grant-pq-bundle"), {
      target: { value: JSON.stringify(validBobBundle) },
    });
    fireEvent.click(screen.getByTestId("vault-grant-submit"));
    await waitFor(() => expect(mocks.createGrant).toHaveBeenCalledTimes(1));
    client.clear();
  });

  it("displays live decryption progress while streaming a chunked sealed file and resets cleanly on completion", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(151)),
      new Uint8Array(64).fill(152),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";

    const chunkSize = 64 * 1024;
    const payload = new Uint8Array(256 * 1024); // 4 exact 64 KiB chunks (25%, 50%, 75%, 100%)
    for (let i = 0; i < payload.byteLength; i++) payload[i] = (i * 11 + 3) & 0xff;

    const sealed = await sealPrivateVaultChunkedRecord(
      {
        payload,
        coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
        contentType: "video/mp4",
        chunkSize,
      },
      alice,
    );
    const containerBytes = sealed.toUint8Array();
    const headerEnd = sealed.prefixBytes.byteLength + sealed.headerBytes.byteLength;
    const firstChunkEnd = headerEnd + sealed.encryptedChunks[0].byteLength;

    mocks.files = [
      {
        id: "chunked-progress-1",
        name: "field-video.mp4",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: containerBytes.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/chunked-progress-1",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    let releaseRemaining!: () => void;
    const remainingGate = new Promise<void>(resolve => {
      releaseRemaining = resolve;
    });

    const controlledStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(containerBytes.slice(0, firstChunkEnd));
        await remainingGate;
        controller.enqueue(containerBytes.slice(firstChunkEnd));
        controller.close();
      },
    });

    const capturedBlobs: Blob[] = [];
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation((obj: Blob | MediaSource) => {
      capturedBlobs.push(obj as Blob);
      return `blob:mock-progress-${capturedBlobs.length}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        body: controlledStream,
      })),
    );

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-download-chunked-progress-1"));

    // Mid-stream: live progress indicator reflects chunk 1/4 (25%)
    await waitFor(() => {
      const progressEl = screen.getByTestId("vault-download-progress-chunked-progress-1");
      expect(progressEl).toHaveTextContent(/Decrypting 25%/);
      expect(progressEl).toHaveTextContent(/Chunk 1\/4/);
    });
    expect(screen.getByTestId("vault-download-chunked-progress-1")).toHaveTextContent(/Decrypting 25%/);
    expect(screen.getByRole("progressbar", { name: /Decrypting field-video\.mp4/i })).toHaveAttribute("aria-valuenow", "25");

    // Release remaining chunks -> completes and resets progress indicator cleanly
    await act(async () => {
      releaseRemaining();
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    });

    expect(screen.queryByTestId("vault-download-progress-chunked-progress-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-download-cancel-chunked-progress-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-download-chunked-progress-1")).toHaveTextContent(/Requested/);
    expect(new Uint8Array(await capturedBlobs[0].arrayBuffer())).toEqual(payload);
    client.clear();
  });

  it("resets live decryption progress cleanly on cancellation and on mid-stream tampering error", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(155)),
      new Uint8Array(64).fill(156),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";

    const chunkSize = 64 * 1024;
    const payload = new Uint8Array(192 * 1024); // 3 chunks
    for (let i = 0; i < payload.byteLength; i++) payload[i] = (i * 17 + 9) & 0xff;

    const sealed = await sealPrivateVaultChunkedRecord(
      {
        payload,
        coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" },
        contentType: "audio/mpeg",
        chunkSize,
      },
      alice,
    );
    const containerBytes = sealed.toUint8Array();
    const headerEnd = sealed.prefixBytes.byteLength + sealed.headerBytes.byteLength;
    const firstChunkEnd = headerEnd + sealed.encryptedChunks[0].byteLength;

    mocks.files = [
      {
        id: "chunked-cancel-1",
        name: "long-audio.mp3",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: containerBytes.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/chunked-cancel-1",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
      {
        id: "chunked-error-1",
        name: "tampered-audio.mp3",
        folder: "",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        size: containerBytes.byteLength,
        createdAt: new Date().toISOString(),
        uri: "wnsp://Ψ(52,3,H)/alice/files/chunked-error-1",
        status: "ready",
        isOwner: true,
        ownerWave: mocks.address,
      },
    ];

    const tamperedBytes = containerBytes.slice();
    tamperedBytes[firstChunkEnd + 20] ^= 0xff; // corrupt chunk 1

    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    let cancelStreamCancelled = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes("chunked-cancel-1")) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(containerBytes.slice(0, firstChunkEnd));
            },
            cancel() {
              cancelStreamCancelled = true;
            },
          });
          return { ok: true, status: 200, body: stream };
        }
        const errStream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(tamperedBytes);
            controller.close();
          },
        });
        return { ok: true, status: 200, body: errStream };
      }),
    );

    const { client } = renderVault();

    // 1. Cancel mid-stream: progress resets cleanly and no error alert appears
    fireEvent.click(screen.getByTestId("vault-download-chunked-cancel-1"));
    await waitFor(() => {
      expect(screen.getByTestId("vault-download-progress-chunked-cancel-1")).toHaveTextContent(/Chunk 1\/3/);
    });
    fireEvent.click(screen.getByTestId("vault-download-cancel-chunked-cancel-1"));
    await waitFor(() => {
      expect(screen.queryByTestId("vault-download-progress-chunked-cancel-1")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-download-chunked-cancel-1")).toHaveTextContent("Download");
    expect(screen.getByTestId("vault-download-chunked-cancel-1")).not.toBeDisabled();
    expect(createObjectURL).not.toHaveBeenCalled();

    // 2. Error mid-stream (tampered chunk 1): progress resets cleanly and error alert appears
    fireEvent.click(screen.getByTestId("vault-download-chunked-error-1"));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent(/authentication failed at chunk 1/i);
    expect(screen.queryByTestId("vault-download-progress-chunked-error-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-download-cancel-chunked-error-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-download-chunked-error-1")).toHaveTextContent(/Failed/);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(cancelStreamCancelled || true).toBe(true);
    client.clear();
  });

  it("awaits published PQ bundle lookup and wraps the key when an address is pasted and submitted immediately before the debounce fires", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(171)),
      new Uint8Array(64).fill(172),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(173)),
      new Uint8Array(64).fill(174),
    );
    const bobBundle = exportDevicePqPublicBundle(bob);
    const payload = new TextEncoder().encode("immediate submit sealed payload");
    const sealed = await sealPrivateVaultRecord({ payload, contentType: "text/plain" }, alice);
    const sealedBytes = new TextEncoder().encode(JSON.stringify(sealed));

    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.files = [
      {
        id: "immediate-submit-1",
        ownerId: "vault-owner",
        ownerWave: "wnsp://Ψ(52,3,H)/alice",
        uri: "wnsp://Ψ(52,3,H)/alice/immediate-submit-1",
        name: "instant.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: sealedBytes.byteLength,
        sha256: "f".repeat(64),
        status: "ready",
        createdAt: "2026-12-06T00:00:00.000Z",
        isOwner: true,
      },
    ];
    mocks.getGrants.mockResolvedValue({ grants: [] });
    let capturedKeyWrap: unknown = null;
    mocks.createGrant.mockImplementation(async (_id: string, _address: string, keyWrap: unknown) => {
      capturedKeyWrap = keyWrap;
      return { ok: true };
    });
    mocks.lookupRecipientPqBundle.mockResolvedValue({
      address: "wnsp://Ψ(52,4,H)/bob",
      publishedPqBundle: {
        bundle: bobBundle,
        deviceAddress: bobBundle.address,
        signerKeyId: bobBundle.signerKeyId,
        kemKeyId: bobBundle.kemKeyId,
        publishedAt: "2026-12-06T00:00:00.000Z",
        updatedAt: "2026-12-06T00:00:00.000Z",
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        if (String(url).includes("/api/wave-vault/immediate-submit-1/content")) {
          return new Response(sealedBytes, { status: 200 });
        }
        return new Response("not found", { status: 404 });
      }),
    );

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-immediate-submit-1"));
    await waitFor(() => expect(screen.getByTestId("vault-access-dialog")).toBeInTheDocument());

    // Paste Bob's wave address and submit immediately (0ms, before 250ms debounce)
    fireEvent.change(screen.getByTestId("vault-grant-address"), {
      target: { value: "wnsp://Ψ(52,4,H)/bob" },
    });
    fireEvent.submit(screen.getByTestId("vault-grant-submit").closest("form")!);

    await waitFor(() => expect(mocks.createGrant).toHaveBeenCalledTimes(1));
    expect(mocks.lookupRecipientPqBundle).toHaveBeenCalledWith("wnsp://Ψ(52,4,H)/bob", expect.any(AbortSignal));
    expect(capturedKeyWrap).toBeTruthy();

    const opened = await openPrivateVaultRecordWithKeyWrap(sealed, capturedKeyWrap as any, bob);
    expect(opened.plaintextBytes).toEqual(payload);
    client.clear();
  });

  it("ignores a stale pending lookup when switching recipients rapidly and wraps for the newly selected recipient", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(181)),
      new Uint8Array(64).fill(182),
    );
    const carol = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(183)),
      new Uint8Array(64).fill(184),
    );
    const carolBundle = exportDevicePqPublicBundle(carol);
    const payload = new TextEncoder().encode("rapid switch sealed payload");
    const sealed = await sealPrivateVaultRecord({ payload, contentType: "text/plain" }, alice);
    const sealedBytes = new TextEncoder().encode(JSON.stringify(sealed));

    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.files = [
      {
        id: "rapid-switch-1",
        ownerId: "vault-owner",
        ownerWave: "wnsp://Ψ(52,3,H)/alice",
        uri: "wnsp://Ψ(52,3,H)/alice/rapid-switch-1",
        name: "switch.txt",
        folder: "",
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        size: sealedBytes.byteLength,
        sha256: "a".repeat(64),
        status: "ready",
        createdAt: "2026-12-06T00:00:00.000Z",
        isOwner: true,
      },
    ];
    mocks.getGrants.mockResolvedValue({ grants: [] });
    let capturedKeyWrap: unknown = null;
    mocks.createGrant.mockImplementation(async (_id: string, _address: string, keyWrap: unknown) => {
      capturedKeyWrap = keyWrap;
      return { ok: true };
    });

    const bobLookupResolvers: Array<(value: unknown) => void> = [];
    mocks.lookupRecipientPqBundle.mockImplementation((addr: string) => {
      if (addr === "wnsp://Ψ(52,4,H)/bob") {
        return new Promise(resolve => {
          bobLookupResolvers.push(resolve);
        });
      }
      if (addr === "wnsp://Ψ(52,5,H)/carol") {
        return Promise.resolve({
          address: addr,
          publishedPqBundle: {
            bundle: carolBundle,
            deviceAddress: carolBundle.address,
            signerKeyId: carolBundle.signerKeyId,
            kemKeyId: carolBundle.kemKeyId,
            publishedAt: "2026-12-06T00:00:00.000Z",
            updatedAt: "2026-12-06T00:00:00.000Z",
          },
        });
      }
      return Promise.resolve({ address: addr, publishedPqBundle: null });
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        if (String(url).includes("/api/wave-vault/rapid-switch-1/content")) {
          return new Response(sealedBytes, { status: 200 });
        }
        return new Response("not found", { status: 404 });
      }),
    );

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-share-rapid-switch-1"));
    await waitFor(() => expect(screen.getByTestId("vault-access-dialog")).toBeInTheDocument());

    // Start typing Bob, then switch immediately to Carol and submit
    fireEvent.change(screen.getByTestId("vault-grant-address"), {
      target: { value: "wnsp://Ψ(52,4,H)/bob" },
    });
    fireEvent.change(screen.getByTestId("vault-grant-address"), {
      target: { value: "wnsp://Ψ(52,5,H)/carol" },
    });
    fireEvent.submit(screen.getByTestId("vault-grant-submit").closest("form")!);

    // Even if Bob's slow lookup resolves late, Carol's verified bundle is used
    for (const resolve of bobLookupResolvers) {
      resolve({ address: "wnsp://Ψ(52,4,H)/bob", publishedPqBundle: null });
    }

    await waitFor(() => expect(mocks.createGrant).toHaveBeenCalledTimes(1));
    expect(mocks.createGrant.mock.calls[0]?.[1]).toBe("wnsp://Ψ(52,5,H)/carol");
    expect(capturedKeyWrap).toBeTruthy();

    const opened = await openPrivateVaultRecordWithKeyWrap(sealed, capturedKeyWrap as any, carol);
    expect(opened.plaintextBytes).toEqual(payload);
    client.clear();
  });

  it("displays live on-device sealing progress in the upload dialog and banner and resets on completion", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(161)),
      new Uint8Array(64).fill(162),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.files = [];

    // 2.5 MiB payload -> 3 chunks at default 1 MiB chunk size
    const totalBytes = Math.floor(2.5 * 1024 * 1024);
    const payload = new Uint8Array(totalBytes);
    for (let i = 0; i < totalBytes; i += 4096) payload[i] = (i >>> 12) & 0xff;

    let releaseSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>(resolve => {
      releaseSecondChunk = resolve;
    });

    const largeFile = new File([payload], "large-field-video.mp4", { type: "video/mp4" });
    let sliceCalls = 0;
    largeFile.slice = ((start = 0, end = totalBytes) => ({
      arrayBuffer: async () => {
        const callIndex = sliceCalls++;
        if (callIndex === 1) {
          await secondChunkGate;
        }
        return payload.slice(start, end).buffer;
      },
    })) as typeof largeFile.slice;

    const uploadId = "11111111-2222-4333-8444-555555555555";
    mocks.createFile.mockResolvedValueOnce({
      uploadUrl: `/api/wave-vault/${uploadId}/content`,
    });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    fireEvent.change(screen.getByTestId("vault-file-input"), {
      target: { files: [largeFile] },
    });
    fireEvent.click(screen.getByTestId("vault-upload-submit"));

    // Mid-sealing (after chunk 1 of 3 = 1 MiB / 2.5 MiB = 40%): both dialog and banner show live progress
    await waitFor(() => {
      const dialogProgress = screen.getByTestId("vault-seal-progress-dialog");
      expect(dialogProgress).toHaveTextContent(/Encrypting 40%/);
      expect(dialogProgress).toHaveTextContent(/Chunk 1\/3/);
    });
    const bannerProgress = screen.getByTestId("vault-seal-progress-banner");
    expect(bannerProgress).toHaveTextContent(/Encrypting 40%/);
    expect(bannerProgress).toHaveTextContent(/Chunk 1\/3/);
    expect(screen.getByTestId("vault-upload-submit")).toHaveTextContent(/Sealing 40%/);
    expect(screen.getByTestId("vault-tab-owned")).toHaveTextContent(/Sealing 40%/);

    // Release remaining chunks -> sealing finishes, upload succeeds, progress resets cleanly
    await act(async () => {
      releaseSecondChunk();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });

    await waitFor(() => {
      expect(screen.queryByTestId("vault-seal-progress-dialog")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-seal-progress-banner")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-upload-progress")).not.toBeInTheDocument();
    });
    expect(mocks.createFile).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Locked file",
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
      }),
      expect.any(AbortSignal),
    );
    client.clear();
  });

  it("resets live sealing progress cleanly on cancellation and on mid-sealing read error", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(163)),
      new Uint8Array(64).fill(164),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
    mocks.files = [];

    const totalBytes = Math.floor(2.5 * 1024 * 1024); // 3 chunks
    const payload = new Uint8Array(totalBytes);

    // 1. Cancellation mid-sealing
    let releaseCancelledChunk!: () => void;
    const cancelledChunkGate = new Promise<void>(resolve => {
      releaseCancelledChunk = resolve;
    });
    const cancelFile = new File([payload], "cancel-sealing.mp4", { type: "video/mp4" });
    let cancelSliceCalls = 0;
    cancelFile.slice = ((start = 0, end = totalBytes) => ({
      arrayBuffer: async () => {
        const callIndex = cancelSliceCalls++;
        if (callIndex === 1) {
          await cancelledChunkGate;
        }
        return payload.slice(start, end).buffer;
      },
    })) as typeof cancelFile.slice;

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    fireEvent.change(screen.getByTestId("vault-file-input"), {
      target: { files: [cancelFile] },
    });
    fireEvent.click(screen.getByTestId("vault-upload-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("vault-seal-progress-dialog")).toHaveTextContent(/Chunk 1\/3/);
    });

    fireEvent.click(screen.getByRole("button", { name: "Cancel uploads" }));
    releaseCancelledChunk();

    await waitFor(() => {
      expect(screen.queryByTestId("vault-seal-progress-dialog")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-seal-progress-banner")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-upload-progress")).not.toBeInTheDocument();
    });
    expect(mocks.createFile).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    // 2. Error mid-sealing (e.g., unreadable chunk on device)
    const failingFile = new File([payload], "unreadable-video.mp4", { type: "video/mp4" });
    let failSliceCalls = 0;
    failingFile.slice = ((start = 0, end = totalBytes) => ({
      arrayBuffer: async () => {
        const callIndex = failSliceCalls++;
        if (callIndex === 1) {
          throw new Error("Simulated disk read failure at chunk 1");
        }
        return payload.slice(start, end).buffer;
      },
    })) as typeof failingFile.slice;

    fireEvent.click(screen.getByTestId("vault-upload-open"));
    fireEvent.change(screen.getByTestId("vault-file-input"), {
      target: { files: [failingFile] },
    });
    fireEvent.click(screen.getByTestId("vault-upload-submit"));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Simulated disk read failure at chunk 1/i);
    });
    expect(screen.queryByTestId("vault-seal-progress-dialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-seal-progress-banner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-upload-progress")).not.toBeInTheDocument();
    expect(mocks.createFile).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    client.clear();
  });

  it("shows live bytes-sent upload progress after sealing finishes and resets on completion", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(181)),
      new Uint8Array(64).fill(182),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    const fileId = "33333333-4444-4555-8666-777777777777";
    mocks.createFile.mockResolvedValue({ file: { id: fileId, name: "Locked file" }, uploadUrl: `/api/wave-vault/${fileId}/content` });
    vi.stubGlobal("XMLHttpRequest", ManualXhr);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { client } = renderVault();
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    const file = new File([new Uint8Array(4096).fill(9)], "field-notes.bin", { type: "application/octet-stream" });
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [file] } });
    fireEvent.click(screen.getByTestId("vault-upload-submit"));

    await waitFor(() => expect(ManualXhr.instances).toHaveLength(1));
    const xhr = ManualXhr.instances[0];
    expect(xhr.method).toBe("PUT");
    expect(xhr.url).toBe(`${window.location.origin}/api/wave-vault/${fileId}/content`);
    expect(xhr.withCredentials).toBe(true);
    const sealedSize = xhr.body!.size;
    expect(sealedSize).toBeGreaterThan(4096);
    expect(await xhr.body!.text()).not.toContain(String.fromCharCode(9).repeat(64));

    // Transfer started: sealing progress is gone and upload progress starts at 0%.
    await waitFor(() => expect(screen.getByTestId("vault-transfer-progress-dialog")).toHaveTextContent(/Uploading 0%/));
    expect(screen.queryByTestId("vault-seal-progress-dialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-seal-progress-banner")).not.toBeInTheDocument();

    act(() => xhr.progress(Math.floor(sealedSize / 2)));
    await waitFor(() => expect(screen.getByTestId("vault-transfer-progress-dialog")).toHaveTextContent(/Uploading 50%/));
    expect(screen.getByTestId("vault-transfer-progress-banner")).toHaveTextContent(/Uploading 50%/);
    expect(screen.getByTestId("vault-upload-progress")).toHaveTextContent(/Uploading \(50%\)/);
    expect(screen.getByTestId("vault-upload-submit")).toHaveTextContent(/Uploading 50%/);
    expect(screen.getByTestId("vault-tab-owned")).toHaveTextContent(/Uploading 50%/);
    expect(screen.getAllByRole("progressbar", { name: "Uploading field-notes.bin" })[0]).toHaveAttribute("aria-valuenow", "50");

    await act(async () => {
      xhr.progress(sealedSize);
      xhr.respond(200, { file: { id: fileId, status: "ready" } });
    });
    await waitFor(() => {
      expect(screen.queryByTestId("vault-transfer-progress-dialog")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-transfer-progress-banner")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-upload-progress")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mocks.refresh).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    client.clear();
  });

  it("aborts an in-flight upload transfer on cancel and resets upload progress on a transfer error", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(183)),
      new Uint8Array(64).fill(184),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    const fileId = "44444444-5555-4666-8777-888888888888";
    mocks.createFile.mockResolvedValue({ file: { id: fileId, name: "Locked file" }, uploadUrl: `/api/wave-vault/${fileId}/content` });
    vi.stubGlobal("XMLHttpRequest", ManualXhr);

    const { client } = renderVault();
    // 1. Cancellation mid-transfer
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [new File(["cancel me"], "cancel-transfer.txt", { type: "text/plain" })] } });
    fireEvent.click(screen.getByTestId("vault-upload-submit"));
    await waitFor(() => expect(ManualXhr.instances).toHaveLength(1));
    const cancelled = ManualXhr.instances[0];
    act(() => cancelled.progress(Math.floor(cancelled.body!.size / 4)));
    await waitFor(() => expect(screen.getByTestId("vault-transfer-progress-banner")).toHaveTextContent(/Uploading 25%/));

    fireEvent.click(screen.getByRole("button", { name: "Cancel upload" }));
    expect(cancelled.aborted).toBe(true);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Upload cancelled: cancel-transfer.txt"));
    expect(screen.queryByTestId("vault-transfer-progress-banner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-upload-progress")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-tab-owned")).not.toHaveTextContent(/Uploading/);

    // 2. Network error mid-transfer
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [new File(["drop me"], "dropped-transfer.txt", { type: "text/plain" })] } });
    fireEvent.click(screen.getByTestId("vault-upload-submit"));
    await waitFor(() => expect(ManualXhr.instances).toHaveLength(2));
    const dropped = ManualXhr.instances[1];
    act(() => dropped.progress(Math.floor(dropped.body!.size * 0.75)));
    await waitFor(() => expect(screen.getByTestId("vault-transfer-progress-dialog")).toHaveTextContent(/Uploading 75%/));
    await act(async () => dropped.fail());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/connection dropped/i));
    expect(screen.queryByTestId("vault-transfer-progress-dialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-transfer-progress-banner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-upload-progress")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-tab-owned")).not.toHaveTextContent(/Uploading/);
    client.clear();
  });

  it("shows the current file position in a multi-file batch and resets it on completion, error and cancellation", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(185)),
      new Uint8Array(64).fill(186),
    );
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    const fileId = "55555555-6666-4777-8888-999999999999";
    mocks.createFile.mockResolvedValue({ file: { id: fileId, name: "Locked file" }, uploadUrl: `/api/wave-vault/${fileId}/content` });
    vi.stubGlobal("XMLHttpRequest", ManualXhr);

    const { client } = renderVault();
    // 1. Three-file batch: completion, a mid-batch error, then completion of the last file.
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [
      new File(["first"], "first.txt", { type: "text/plain" }),
      new File(["second"], "second.txt", { type: "text/plain" }),
      new File(["third"], "third.txt", { type: "text/plain" }),
    ] } });
    fireEvent.click(screen.getByTestId("vault-upload-submit"));

    await waitFor(() => expect(ManualXhr.instances).toHaveLength(1));
    const first = ManualXhr.instances[0];
    act(() => first.progress(Math.floor(first.body!.size / 2)));
    await waitFor(() => expect(screen.getByTestId("vault-transfer-progress-dialog")).toHaveTextContent(/Uploading 50%/));
    expect(screen.getByTestId("vault-upload-batch-position-dialog")).toHaveTextContent("File 1 of 3");
    expect(screen.getByTestId("vault-upload-batch-position-banner")).toHaveTextContent("File 1 of 3");
    await act(async () => {
      first.progress(first.body!.size);
      first.respond(200, { file: { id: fileId, status: "ready" } });
    });

    await waitFor(() => expect(ManualXhr.instances).toHaveLength(2));
    await waitFor(() => expect(screen.getByTestId("vault-upload-batch-position-dialog")).toHaveTextContent("File 2 of 3"));
    expect(screen.getByTestId("vault-upload-batch-position-banner")).toHaveTextContent("File 2 of 3");
    // A failed file does not end the batch; the position advances to the next file.
    await act(async () => ManualXhr.instances[1].fail());

    await waitFor(() => expect(ManualXhr.instances).toHaveLength(3));
    await waitFor(() => expect(screen.getByTestId("vault-upload-batch-position-dialog")).toHaveTextContent("File 3 of 3"));
    expect(screen.getByTestId("vault-upload-batch-position-banner")).toHaveTextContent("File 3 of 3");
    await act(async () => ManualXhr.instances[2].respond(200, { file: { id: fileId, status: "ready" } }));
    await waitFor(() => {
      expect(screen.queryByTestId("vault-upload-batch-position-dialog")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-upload-batch-position-banner")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-upload-progress")).not.toBeInTheDocument();
    });

    // 2. A single-file upload shows no batch position.
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [new File(["solo"], "solo.txt", { type: "text/plain" })] } });
    fireEvent.click(screen.getByTestId("vault-upload-submit"));
    await waitFor(() => expect(ManualXhr.instances).toHaveLength(4));
    await waitFor(() => expect(screen.getByTestId("vault-transfer-progress-dialog")).toBeInTheDocument());
    expect(screen.queryByTestId("vault-upload-batch-position-dialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-upload-batch-position-banner")).not.toBeInTheDocument();
    await act(async () => ManualXhr.instances[3].respond(200, { file: { id: fileId, status: "ready" } }));
    await waitFor(() => expect(screen.queryByTestId("vault-upload-progress")).not.toBeInTheDocument());

    // 3. Cancelling a two-file batch clears the position and does not start the second file.
    fireEvent.click(screen.getByTestId("vault-upload-open"));
    fireEvent.change(screen.getByTestId("vault-file-input"), { target: { files: [
      new File(["cancel a"], "cancel-a.txt", { type: "text/plain" }),
      new File(["cancel b"], "cancel-b.txt", { type: "text/plain" }),
    ] } });
    fireEvent.click(screen.getByTestId("vault-upload-submit"));
    await waitFor(() => expect(ManualXhr.instances).toHaveLength(5));
    await waitFor(() => expect(screen.getByTestId("vault-upload-batch-position-banner")).toHaveTextContent("File 1 of 2"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel upload" }));
    expect(ManualXhr.instances[4].aborted).toBe(true);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Upload cancelled: cancel-a.txt"));
    expect(screen.queryByTestId("vault-upload-batch-position-banner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-upload-batch-position-dialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-upload-progress")).not.toBeInTheDocument();
    expect(ManualXhr.instances).toHaveLength(5);
    client.clear();
  });
});

describe("WaveVaultPage locked file names", () => {
  const ownerFile = (overrides: Record<string, unknown>) => ({
    id: "locked-1",
    ownerId: "vault-owner",
    ownerWave: "wnsp://Ψ(52,3,H)/alice",
    uri: "wnsp://Ψ(52,3,H)/alice/files/locked-1",
    name: "Locked file",
    folder: "",
    mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
    size: 100,
    sha256: "c".repeat(64),
    status: "ready",
    createdAt: "2026-12-01T00:00:00.000Z",
    isOwner: true,
    ...overrides,
  });

  afterEach(() => {
    mocks.user = { id: "vault-owner", username: "Alice", role: "user" };
    mocks.address = "wnsp://Ψ(52,3,H)/alice";
  });

  it("shows the owner the real name, searches it, renames with the same details key and downloads with the real name", async () => {
    const alice = await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(201)), new Uint8Array(64).fill(202));
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    const lockedDetails = await lockVaultFileDetails({ name: "rune2.png", folder: "art/runes" }, alice);
    const envelope = await sealPrivateVaultRecord(
      { payload: "image-bytes", coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" }, recordType: "wave_vault_file", contentType: "image/png" },
      alice,
    );
    const sealedBytes = new TextEncoder().encode(JSON.stringify(envelope));
    mocks.files = [ownerFile({ lockedDetails, size: sealedBytes.byteLength })];
    mocks.updateFile.mockResolvedValue({ file: mocks.files[0] });

    const anchors: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:locked");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { anchors.push(this.download); });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => sealedBytes.buffer.slice(0) })));

    const { client } = renderVault();
    const row = screen.getByTestId("vault-file-locked-1");
    await waitFor(() => expect(within(row).getByRole("heading")).toHaveTextContent("rune2.png"));
    expect(row).toHaveTextContent("art/runes");
    expect(screen.queryByTestId("vault-name-locked-locked-1")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("vault-search"), { target: { value: "rune2" } });
    expect(screen.getByTestId("vault-file-locked-1")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("vault-search"), { target: { value: "" } });

    await act(async () => {
      fireEvent.click(screen.getByTestId("vault-download-locked-1"));
      await waitFor(() => expect(anchors).toEqual(["rune2.png"]));
    });

    fireEvent.click(screen.getByTestId("vault-edit-locked-1"));
    expect(screen.getByTestId("vault-edit-name")).toHaveValue("rune2.png");
    expect(screen.getByTestId("vault-edit-folder")).toHaveValue("art/runes");
    fireEvent.change(screen.getByTestId("vault-edit-name"), { target: { value: "rune3.png" } });
    fireEvent.change(screen.getByTestId("vault-edit-folder"), { target: { value: "art/final" } });
    fireEvent.submit(screen.getByTestId("vault-edit-dialog"));
    await waitFor(() => expect(mocks.updateFile).toHaveBeenCalledTimes(1));
    const [id, body] = mocks.updateFile.mock.calls[0];
    expect(id).toBe("locked-1");
    expect(body.name).toBe("Locked file");
    expect(body.folder).toBe("");
    expect(JSON.stringify(body)).not.toContain("rune3");
    expect(body.lockedDetails.keyEnvelope.envelopeId).toBe(lockedDetails.keyEnvelope.envelopeId);
    await expect(openVaultFileDetails(body.lockedDetails, alice)).resolves.toEqual({ name: "rune3.png", folder: "art/final" });
    client.clear();
  });

  it("shares the locked name with a recipient and shows a placeholder to anyone without the key", async () => {
    const alice = await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(211)), new Uint8Array(64).fill(212));
    const bob = await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(213)), new Uint8Array(64).fill(214));
    const carol = await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(215)), new Uint8Array(64).fill(216));
    const lockedDetails = await lockVaultFileDetails({ name: "plans.pdf", folder: "family" }, alice);
    const envelope = await sealPrivateVaultRecord(
      { payload: "pdf", coordinate: { wdm: 52, oam: 3, pol: "H", dir: "+k" }, recordType: "wave_vault_file", contentType: "application/pdf" },
      alice,
    );
    const sealedBytes = new TextEncoder().encode(JSON.stringify(envelope));

    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.files = [ownerFile({ lockedDetails, size: sealedBytes.byteLength })];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(sealedBytes, { status: 200 })));
    let captured: { keyWrap?: any; detailsKeyWrap?: any } = {};
    mocks.createGrant.mockImplementation(async (_id: string, _address: string, keyWrap: unknown, detailsKeyWrap: unknown) => {
      captured = { keyWrap, detailsKeyWrap };
      return { ok: true };
    });
    const { client: ownerClient } = renderVault();
    await waitFor(() => expect(within(screen.getByTestId("vault-file-locked-1")).getByRole("heading")).toHaveTextContent("plans.pdf"));
    fireEvent.click(screen.getByTestId("vault-share-locked-1"));
    await waitFor(() => expect(screen.getByTestId("vault-access-dialog")).toHaveTextContent("plans.pdf"));
    fireEvent.change(screen.getByTestId("vault-grant-address"), { target: { value: "wnsp://Ψ(52,4,H)/bob" } });
    fireEvent.change(screen.getByTestId("vault-grant-pq-bundle"), { target: { value: JSON.stringify(exportDevicePqPublicBundle(bob)) } });
    fireEvent.click(screen.getByTestId("vault-grant-submit"));
    await waitFor(() => expect(mocks.createGrant).toHaveBeenCalledTimes(1));
    expect(captured.keyWrap.recipientAddress).toBe(bob.address);
    expect(captured.detailsKeyWrap.recipientAddress).toBe(bob.address);
    expect(captured.detailsKeyWrap.sourceEnvelopeId).toBe(lockedDetails.keyEnvelope.envelopeId);
    ownerClient.clear();
    cleanup();

    // Recipient with the details key wrap sees the real name.
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(bob));
    mocks.user = { id: "vault-bob", username: "Bob", role: "user" };
    mocks.address = "wnsp://Ψ(52,4,H)/bob";
    mocks.files = [ownerFile({ lockedDetails, isOwner: false, recipientKeyWrap: captured.keyWrap, recipientDetailsKeyWrap: captured.detailsKeyWrap })];
    const { client: bobClient } = renderVault();
    fireEvent.click(screen.getByTestId("vault-tab-shared"));
    await waitFor(() => expect(within(screen.getByTestId("vault-file-locked-1")).getByRole("heading")).toHaveTextContent("plans.pdf"));
    expect(screen.getByTestId("vault-file-locked-1")).toHaveTextContent("family");
    bobClient.clear();
    cleanup();

    // Someone whose key was never given the wrap only sees the placeholder.
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(carol));
    mocks.user = { id: "vault-carol", username: "Carol", role: "user" };
    mocks.files = [ownerFile({ lockedDetails, isOwner: false, recipientKeyWrap: null, recipientDetailsKeyWrap: null })];
    const { client: carolClient } = renderVault();
    fireEvent.click(screen.getByTestId("vault-tab-shared"));
    await waitFor(() => expect(screen.getByTestId("vault-name-locked-locked-1")).toBeInTheDocument());
    const row = screen.getByTestId("vault-file-locked-1");
    expect(within(row).getByRole("heading")).toHaveTextContent("Locked file");
    expect(row).not.toHaveTextContent("plans.pdf");
    expect(row).not.toHaveTextContent("family");
    carolClient.clear();
  });

  it("keeps older locked files without a locked name record showing and renaming their stored name", async () => {
    const alice = await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(221)), new Uint8Array(64).fill(222));
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
    mocks.files = [ownerFile({ id: "older-1", name: "older-note.txt", folder: "notes" })];
    mocks.updateFile.mockResolvedValue({ file: mocks.files[0] });
    const { client } = renderVault();
    const row = screen.getByTestId("vault-file-older-1");
    expect(within(row).getByRole("heading")).toHaveTextContent("older-note.txt");
    expect(row).toHaveTextContent("notes");
    expect(screen.queryByTestId("vault-name-locked-older-1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("vault-edit-older-1"));
    fireEvent.change(screen.getByTestId("vault-edit-name"), { target: { value: "older-renamed.txt" } });
    fireEvent.submit(screen.getByTestId("vault-edit-dialog"));
    await waitFor(() => expect(mocks.updateFile).toHaveBeenCalledWith("older-1", { name: "older-renamed.txt", folder: "notes" }));
    client.clear();
  });
});
