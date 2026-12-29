import { describe, expect, it } from "vitest";
import express from "express";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { createSpectralVideoUpload, MAX_SPECTRAL_VIDEO_BYTES, parseByteRange, videoUploadFailure } from "./spectral-video-upload";
import { isPausedMonetaryRequest } from "./monetary-policy";
import { canOfferP2PSend, parseVideoVisibility, readableVideos } from "./spectral-video-access";
import { PgDialect } from "drizzle-orm/pg-core";

describe("spectral video upload boundaries", () => {
  it("reopens only the exact video upload POST from the monetary hold", () => {
    expect(isPausedMonetaryRequest("POST", "/api/spectral-workspace/video")).toBe(false);
    expect(isPausedMonetaryRequest("PUT", "/api/spectral-workspace/video")).toBe(true);
    expect(isPausedMonetaryRequest("POST", "/api/spectral-workspace/video/x")).toBe(true);
    expect(isPausedMonetaryRequest("POST", "/api/files/upload")).toBe(false);
    expect(isPausedMonetaryRequest("POST", "/api/wallet/transfer")).toBe(true);
  });

  it("reopens only the exact sharing settings routes, which move no funds", () => {
    expect(isPausedMonetaryRequest("PATCH", "/api/spectral-workspace/video/abc/visibility")).toBe(false);
    expect(isPausedMonetaryRequest("POST", "/api/spectral-workspace/video/abc/shares")).toBe(false);
    expect(isPausedMonetaryRequest("DELETE", "/api/spectral-workspace/video/abc/shares/def")).toBe(false);
    expect(isPausedMonetaryRequest("POST", "/api/spectral-workspace/video/abc/visibility")).toBe(true);
    expect(isPausedMonetaryRequest("PUT", "/api/spectral-workspace/video/abc/shares")).toBe(true);
    expect(isPausedMonetaryRequest("POST", "/api/spectral-workspace/video/abc/shares/def/x")).toBe(true);
    expect(isPausedMonetaryRequest("DELETE", "/api/spectral-workspace/video/abc")).toBe(true);
  });

  it("keeps private uploads to the uploader and share list, and limits who is offered P2P send", () => {
    expect(parseVideoVisibility(undefined)).toBe("public");
    expect(parseVideoVisibility("private")).toBe("private");
    expect(parseVideoVisibility("secret")).toBeNull();
    expect(canOfferP2PSend({ visibility: "public", uploaderId: "a" }, "b")).toBe(true);
    expect(canOfferP2PSend({ visibility: "private", uploaderId: "a" }, "b")).toBe(false);
    expect(canOfferP2PSend({ visibility: "private", uploaderId: "a" }, "a")).toBe(true);
    expect(canOfferP2PSend({ visibility: "public", uploaderId: "a" }, null)).toBe(false);
    const dialect = new PgDialect();
    const anonymous = dialect.sqlToQuery(readableVideos(null));
    expect(anonymous.sql).toContain(`"visibility" = 'public'`);
    expect(anonymous.sql).not.toContain("video_upload_shares");
    const signedIn = dialect.sqlToQuery(readableVideos("user-1"));
    expect(signedIn.sql).toContain("video_upload_shares");
    expect(signedIn.params).toEqual(["user-1", "user-1"]);
  });

  it("parses byte ranges and rejects unsatisfiable ones", () => {
    expect(parseByteRange(undefined, 100)).toBeNull();
    expect(parseByteRange("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
    expect(parseByteRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
    expect(parseByteRange("bytes=90-500", 100)).toEqual({ start: 90, end: 99 });
    expect(parseByteRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(parseByteRange("bytes=100-", 100)).toBe("invalid");
    expect(parseByteRange("bytes=5-2", 100)).toBe("invalid");
    expect(parseByteRange("bytes=0-1,4-5", 100)).toBe("invalid");
  });

  it("streams to storage and removes an over-limit upload without keeping it", async () => {
    const writes: string[] = [];
    const removed: string[] = [];
    const store = {
      ready: async () => true,
      async write(owner: string, id: string, source: Readable) {
        for await (const _chunk of source) { /* discard: memory must stay flat */ }
        writes.push(`${owner}/${id}`);
        return "7";
      },
      read: () => { throw new Error("unused"); },
      async remove(owner: string, id: string) { removed.push(`${owner}/${id}`); },
    };
    const upload = createSpectralVideoUpload(store);
    const app = express();
    app.post("/v", (req, _res, next) => { (req as any).user = { id: "user-1" }; next(); }, (req, res) => {
      upload.single("file")(req, res, (error: unknown) => {
        if (error) { const f = videoUploadFailure(error); return res.status(f.status).json(f); }
        res.json({ file: (req as any).file });
      });
    });
    const server = createServer(app);
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as any).port}/v`;
    try {
      const small = new FormData();
      small.set("file", new Blob([Buffer.alloc(1024)], { type: "video/mp4" }), "a.mp4");
      const ok = await fetch(base, { method: "POST", body: small });
      expect(ok.status).toBe(200);
      expect((await ok.json()).file).toMatchObject({ storageOwner: "user-1", storageGeneration: "7", size: 1024 });

      const big = new FormData();
      big.set("file", new Blob([new Uint8Array(MAX_SPECTRAL_VIDEO_BYTES + 1)], { type: "video/mp4" }), "b.mp4");
      const tooBig = await fetch(base, { method: "POST", body: big });
      expect(tooBig.status).toBe(413);
      expect(await tooBig.json()).toMatchObject({ error: "Video is larger than 200 MB" });
      expect(removed).toHaveLength(1);

      const text = new FormData();
      text.set("file", new Blob(["hello"], { type: "text/plain" }), "notes.txt");
      const wrongType = await fetch(base, { method: "POST", body: text });
      expect(wrongType.status).toBe(415);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(r => server.close(() => r()));
    }
  }, 60_000);
});
