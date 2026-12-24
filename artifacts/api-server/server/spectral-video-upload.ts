import multer from "multer";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Transform } from "node:stream";
import type { Request } from "express";
import type { VaultBlobStore } from "./wave-vault-storage";

/**
 * Spectral Media Store uploads stream straight into private App Storage.
 * The whole video is never held in server memory or copied into Postgres,
 * and an upload is a content action only: it moves no NXT or sats.
 */
export const MAX_SPECTRAL_VIDEO_BYTES = 200 * 1024 * 1024;
export const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v", ".wmv", ".flv", ".ts", ".3gp"]);
// The Media Library also accepts audio lessons and recordings.
export const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"]);
const STORAGE_OWNER = /^[a-zA-Z0-9_-]{1,64}$/;

export class VideoUploadError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export interface StoredSpectralVideo {
  storageId: string;
  storageOwner: string;
  storageGeneration: string;
  size: number;
}

class StreamedVideoStorage implements multer.StorageEngine {
  constructor(private readonly store: VaultBlobStore) {}

  _handleFile(req: Request, file: Express.Multer.File, cb: (error?: any, info?: Partial<Express.Multer.File>) => void) {
    const owner = (req as any).user?.id;
    if (typeof owner !== "string" || !STORAGE_OWNER.test(owner)) {
      file.stream.resume();
      return cb(new VideoUploadError(401, "Sign in to upload videos"));
    }
    const storageId = randomUUID();
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) { size += chunk.length; done(null, chunk); },
    });
    file.stream.once("error", error => meter.destroy(error));
    file.stream.pipe(meter);
    const aborted = new AbortController();
    const onClose = () => { if (!req.complete) aborted.abort(); };
    req.once("close", onClose);
    this.store.write(owner, storageId, meter, aborted.signal).then(async storageGeneration => {
      req.off("close", onClose);
      if ((file.stream as any).truncated || size > MAX_SPECTRAL_VIDEO_BYTES) {
        await this.store.remove(owner, storageId, storageGeneration).catch(() => {});
        return cb(new VideoUploadError(413, "Video is larger than 200 MB"));
      }
      const info: StoredSpectralVideo = { storageId, storageOwner: owner, storageGeneration, size };
      cb(null, info as unknown as Partial<Express.Multer.File>);
    }, async error => {
      req.off("close", onClose);
      // The write uses ifGenerationMatch:0, so nothing else can live at this new id.
      await this.store.remove(owner, storageId).catch(() => {});
      cb(error);
    });
  }

  _removeFile(_req: Request, file: Express.Multer.File & Partial<StoredSpectralVideo>, cb: (error: Error | null) => void) {
    if (!file.storageOwner || !file.storageId) return cb(null);
    this.store.remove(file.storageOwner, file.storageId, file.storageGeneration).then(() => cb(null), cb);
  }
}

export function createSpectralVideoUpload(store: VaultBlobStore) {
  return multer({
    storage: new StreamedVideoStorage(store),
    limits: { fileSize: MAX_SPECTRAL_VIDEO_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const isMediaMime = file.mimetype.startsWith("video/") || file.mimetype.startsWith("audio/") ||
        file.mimetype === "application/octet-stream";
      if (isMediaMime || VIDEO_EXTENSIONS.has(ext) || AUDIO_EXTENSIONS.has(ext)) cb(null, true);
      else cb(new VideoUploadError(415, `Only video or audio files can be uploaded. Received: ${file.mimetype || "unknown type"}`));
    },
  });
}

/** Clear, user-facing status and message for any upload middleware failure. */
export function videoUploadFailure(error: unknown): { status: number; error: string } {
  if (error instanceof VideoUploadError) return { status: error.status, error: error.message };
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") return { status: 413, error: "Video is larger than 200 MB" };
    return { status: 400, error: error.message };
  }
  const status = (error as { status?: unknown })?.status;
  if (status === 503) return { status: 503, error: "Video storage is unavailable right now. Nothing was saved; please try again later." };
  return { status: 500, error: "The video could not be saved. Nothing was charged; please try again." };
}

/** Parse a single HTTP byte range. Returns null for no range, "invalid" for an unsatisfiable one. */
export function parseByteRange(header: string | undefined, total: number): { start: number; end: number } | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "") || total <= 0) return "invalid";
  let start: number, end: number;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (suffix === 0) return "invalid";
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? total - 1 : Math.min(Number(match[2]), total - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= total) return "invalid";
  return { start, end };
}
