// @vitest-environment happy-dom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureDeviceKemIdentity, generateDeviceIdentity, type PairedDeviceIdentity } from "@shared/wls-self-custodial-tx";
import { DEVICE_IDENTITY_STORAGE_KEY, loadStoredDeviceIdentity, saveStoredDeviceIdentity } from "@/lib/private-vault-crypto";
import type { DeviceLinkApi } from "@/lib/vault-device-link-api";
import { DeviceLinkRelay } from "../../../../server/wave-vault-device-links";
import { VaultDeviceLinkPanel } from "./VaultDeviceLinkPanel";

vi.mock("@/components/DeviceLinkQr", () => ({
  DeviceLinkQrCode: ({ value }: { value: string }) => <div data-testid="vault-device-link-qr" data-value={value} />,
  DeviceLinkQrCamera: () => <div data-testid="camera" />,
}));

class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(key: string) { return this.data.get(key) ?? null; }
  key(index: number) { return [...this.data.keys()][index] ?? null; }
  removeItem(key: string) { this.data.delete(key); }
  setItem(key: string, value: string) { this.data.set(key, String(value)); }
}

/** One account, two browser sessions, talking through the real memory-only relay. */
function apiFor(relay: DeviceLinkRelay, session: string, seen: string[]): DeviceLinkApi {
  const call = async <T,>(fn: () => T): Promise<T> => {
    try { return structuredClone(fn()); } catch (error) { throw Object.assign(new Error((error as Error).message), { status: (error as { status?: number }).status }); }
  };
  return {
    create: () => call(() => relay.create("u1", session)),
    read: linkId => call(() => relay.read("u1", linkId)),
    join: (linkId, join) => { seen.push(JSON.stringify(join)); return call(() => relay.join("u1", session, linkId, join)); },
    confirm: linkId => call(() => relay.confirm("u1", session, linkId)),
    deliver: (linkId, payload) => { seen.push(JSON.stringify(payload)); return call(() => relay.deliver("u1", session, linkId, payload)); },
    collect: linkId => call(() => relay.collect("u1", session, linkId)),
    cancel: async linkId => relay.cancel("u1", linkId),
  };
}

async function identity(seed: number): Promise<PairedDeviceIdentity> {
  return ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(seed)), new Uint8Array(64).fill(seed + 1));
}

afterEach(cleanup);

async function startCode(owner: PairedDeviceIdentity, relay: DeviceLinkRelay, seen: string[]) {
  const oldStorage = new MemoryStorage();
  saveStoredDeviceIdentity(owner, oldStorage);
  const old = render(<div data-testid="old"><VaultDeviceLinkPanel identity={owner} keyStorage={oldStorage} api={apiFor(relay, "old", seen)} onKeyAdded={vi.fn()} onKeyRemoved={vi.fn()} /></div>);
  const oldView = within(old.getByTestId("old"));
  fireEvent.click(oldView.getByTestId("vault-device-link-start"));
  const code = (await oldView.findByTestId("vault-device-link-code-text")).textContent!;
  return { oldView, code, oldStorage };
}

describe("Add another device", () => {
  it("copies the key end to end only after both devices confirm matching words", async () => {
    const owner = await identity(21);
    const relay = new DeviceLinkRelay();
    const seen: string[] = [];
    const { oldView, code } = await startCode(owner, relay, seen);
    expect(oldView.getByTestId("vault-device-link-qr").getAttribute("data-value")).toContain("#add-device=");
    expect(oldView.getByTestId("vault-device-link-expiry").textContent).toMatch(/works once/);

    const newStorage = new MemoryStorage();
    const added = vi.fn();
    const fresh = render(<div data-testid="new"><VaultDeviceLinkPanel identity={null} keyStorage={newStorage} initialCode={code} publishedKemKeyId={owner.kemKeyId} api={apiFor(relay, "new", seen)} onKeyAdded={added} onKeyRemoved={vi.fn()} /></div>);
    const newView = within(fresh.getByTestId("new"));
    fireEvent.click(newView.getByTestId("vault-device-link-connect"));
    const newWords = (await newView.findByTestId("vault-device-link-receive-phrase")).textContent;
    const oldWords = (await oldView.findByTestId("vault-device-link-send-phrase", {}, { timeout: 6000 })).textContent;
    expect(oldWords).toBe(newWords);

    // Old device confirms first; nothing moves until the new device confirms too.
    fireEvent.click(oldView.getByTestId("vault-device-link-send-match"));
    await new Promise(r => setTimeout(r, 2500));
    expect(relay.read("u1", code.replace(/-/g, "").slice(0, 8)).state).toBe("joined");
    expect(newStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).toBeNull();

    fireEvent.click(newView.getByTestId("vault-device-link-receive-match"));
    await newView.findByTestId("vault-device-link-done", {}, { timeout: 10_000 });
    await oldView.findByTestId("vault-device-link-sent");
    expect(newView.getByTestId("vault-device-link-done").textContent).toMatch(/matches your published key/);
    expect(loadStoredDeviceIdentity(newStorage)).toEqual(owner);
    expect(added).toHaveBeenCalledWith(owner);
    // The relay never saw the secret keys or the code's secret, and kept nothing.
    const relayed = seen.join("");
    expect(relayed).not.toContain(owner.secretKey.slice(0, 64));
    expect(relayed).not.toContain(owner.kemSecretKey.slice(0, 64));
    expect(relayed).not.toContain(code.replace(/-/g, "").slice(8));
    expect(relay.size()).toBe(0);
  }, 30_000);

  it("stops and sends nothing when the person says the words don't match", async () => {
    const owner = await identity(23);
    const relay = new DeviceLinkRelay();
    const { oldView, code } = await startCode(owner, relay, []);
    const newStorage = new MemoryStorage();
    const fresh = render(<div data-testid="new"><VaultDeviceLinkPanel identity={null} keyStorage={newStorage} initialCode={code} api={apiFor(relay, "new", [])} onKeyAdded={vi.fn()} onKeyRemoved={vi.fn()} /></div>);
    const newView = within(fresh.getByTestId("new"));
    fireEvent.click(newView.getByTestId("vault-device-link-connect"));
    await newView.findByTestId("vault-device-link-receive-phrase");
    fireEvent.click(await oldView.findByTestId("vault-device-link-send-mismatch", {}, { timeout: 6000 }));
    expect(oldView.getByTestId("vault-device-link-error").textContent).toMatch(/Nothing was sent/);
    expect(relay.size()).toBe(0);
    await newView.findByTestId("vault-device-link-error", {}, { timeout: 6000 });
    expect(newView.getByTestId("vault-device-link-error").textContent).toMatch(/expired|cancelled/);
    expect(newStorage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).toBeNull();
  }, 20_000);

  it("rejects a mistyped code on the existing device instead of showing words", async () => {
    const owner = await identity(25);
    const relay = new DeviceLinkRelay();
    const { oldView, code } = await startCode(owner, relay, []);
    const raw = code.replace(/-/g, "");
    const wrong = raw.slice(0, 8) + (raw[8] === "A" ? "B" : "A") + raw.slice(9);
    const fresh = render(<div data-testid="new"><VaultDeviceLinkPanel identity={null} keyStorage={new MemoryStorage()} initialCode={wrong} api={apiFor(relay, "new", [])} onKeyAdded={vi.fn()} onKeyRemoved={vi.fn()} /></div>);
    fireEvent.click(within(fresh.getByTestId("new")).getByTestId("vault-device-link-connect"));
    expect((await oldView.findByTestId("vault-device-link-error", {}, { timeout: 6000 })).textContent).toMatch(/didn't match/);
    expect(oldView.queryByTestId("vault-device-link-send-phrase")).toBeNull();
    expect(relay.size()).toBe(0);
  }, 20_000);

  it("never overwrites a different key already on the new device", async () => {
    const other = await identity(27);
    render(<VaultDeviceLinkPanel identity={other} keyStorage={new MemoryStorage()} initialCode="ABCD-2345-ABCD-2345-ABCD-2345" api={apiFor(new DeviceLinkRelay(), "x", [])} onKeyAdded={vi.fn()} onKeyRemoved={vi.fn()} />);
    expect(screen.queryByTestId("vault-device-link-connect")).toBeNull();
    expect(screen.getByTestId("vault-device-link-start")).toBeTruthy();
  });

  it("cancel deletes the code from the relay", async () => {
    const relay = new DeviceLinkRelay();
    const { oldView } = await startCode(await identity(29), relay, []);
    expect(relay.size()).toBe(1);
    fireEvent.click(oldView.getByTestId("vault-device-link-cancel"));
    expect(relay.size()).toBe(0);
    expect(oldView.getByTestId("vault-device-link-notice").textContent).toMatch(/Cancelled/);
  });

  it("explains what removing the key can't undo, and only removes it after acknowledgement", async () => {
    const owner = await identity(31);
    const storage = new MemoryStorage();
    saveStoredDeviceIdentity(owner, storage);
    const removed = vi.fn();
    render(<VaultDeviceLinkPanel identity={owner} keyStorage={storage} api={apiFor(new DeviceLinkRelay(), "x", [])} onKeyAdded={vi.fn()} onKeyRemoved={removed} />);
    fireEvent.click(screen.getByTestId("vault-device-remove-open"));
    const box = screen.getByTestId("vault-device-remove");
    expect(box.textContent).toMatch(/files already downloaded or saved on this device stay there/);
    expect(box.textContent).toMatch(/lost or stolen device still has your key/);
    const confirm = screen.getByTestId("vault-device-remove-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("vault-device-remove-ack"));
    fireEvent.click(confirm);
    await waitFor(() => expect(removed).toHaveBeenCalled());
    expect(storage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).toBeNull();
  });
});
