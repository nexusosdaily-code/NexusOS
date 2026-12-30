import { afterEach, describe, expect, it, vi } from "vitest";
import { putVaultUploadWithProgress } from "./vault-upload-transfer";

class FakeXhr {
  static last: FakeXhr | null = null;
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
  headers: Record<string, string> = {};
  body: Blob | null = null;
  abortCalls = 0;
  constructor() { FakeXhr.last = this; }
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(name: string, value: string) { this.headers[name] = value; }
  send(body: Blob) { this.body = body; }
  abort() { this.abortCalls++; this.onabort?.(); }
}

afterEach(() => {
  FakeXhr.last = null;
  vi.unstubAllGlobals();
});

describe("putVaultUploadWithProgress", () => {
  it("sends a credentialed octet-stream PUT and reports live bytes sent", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const body = new Blob([new Uint8Array(1000)]);
    const progress: Array<{ bytesSent: number; totalBytes: number }> = [];
    const pending = putVaultUploadWithProgress("/api/wave-vault/x/content", body, { onProgress: p => progress.push(p) });
    const xhr = FakeXhr.last!;
    expect(xhr.method).toBe("PUT");
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.headers["Content-Type"]).toBe("application/octet-stream");
    expect(xhr.body).toBe(body);
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 400, total: 1000 });
    xhr.upload.onprogress?.({ lengthComputable: false, loaded: 900, total: 0 });
    xhr.status = 200;
    xhr.responseText = JSON.stringify({ file: { id: "x" } });
    xhr.onload?.();
    await expect(pending).resolves.toEqual({ ok: true, status: 200, body: { file: { id: "x" } } });
    expect(progress).toEqual([
      { bytesSent: 0, totalBytes: 1000 },
      { bytesSent: 400, totalBytes: 1000 },
      { bytesSent: 900, totalBytes: 1000 },
    ]);
  });

  it("returns the server error body for a non-2xx response and tolerates a non-JSON body", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const first = putVaultUploadWithProgress("/u", new Blob(["a"]));
    FakeXhr.last!.status = 413;
    FakeXhr.last!.responseText = JSON.stringify({ error: "Too large" });
    FakeXhr.last!.onload?.();
    await expect(first).resolves.toEqual({ ok: false, status: 413, body: { error: "Too large" } });

    const second = putVaultUploadWithProgress("/u", new Blob(["a"]));
    FakeXhr.last!.status = 502;
    FakeXhr.last!.responseText = "<html>bad gateway</html>";
    FakeXhr.last!.onload?.();
    await expect(second).resolves.toEqual({ ok: false, status: 502, body: {} });
  });

  it("aborts the in-flight transfer with an AbortError and ignores later progress", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const controller = new AbortController();
    const onProgress = vi.fn();
    const pending = putVaultUploadWithProgress("/u", new Blob(["abc"]), { signal: controller.signal, onProgress });
    const xhr = FakeXhr.last!;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(xhr.abortCalls).toBe(1);
    onProgress.mockClear();
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 3, total: 3 });
    expect(onProgress).not.toHaveBeenCalled();
  });

  it("does not open a transfer when the signal is already aborted", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const controller = new AbortController();
    controller.abort();
    await expect(putVaultUploadWithProgress("/u", new Blob(["a"]), { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeXhr.last).toBeNull();
  });

  it("rejects when the connection drops", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const pending = putVaultUploadWithProgress("/u", new Blob(["a"]));
    FakeXhr.last!.onerror?.();
    await expect(pending).rejects.toThrow(/connection dropped/i);
  });
});
