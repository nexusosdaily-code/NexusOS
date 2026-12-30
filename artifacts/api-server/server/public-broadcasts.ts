import multer from "multer";
import { randomUUID } from "node:crypto";
import { Transform } from "node:stream";
import type { Express, Request, Response, NextFunction } from "express";
import { and, desc, eq, gt } from "drizzle-orm";
import { publicBroadcasts } from "@shared/schema";
import {
  PROMO_PANE_SETTING_KEY,
  PUBLIC_BROADCAST_MAX_BYTES,
  PUBLIC_BROADCAST_MAX_PENDING_PER_USER,
  PUBLIC_BROADCAST_MAX_PUBLIC_LIMIT,
  PUBLIC_BROADCAST_REVIEW_NOTE_MAX,
  canReadBroadcastMedia,
  computeBroadcastExpiry,
  isAllowedBroadcastMedia,
  isBroadcastPubliclyVisible,
  mediaKindFromMime,
  parsePromoPaneVisibility,
  sanitizeHeaderFilename,
  validatePublicBroadcastSubmission,
  type PublicBroadcastItem,
  type PublicBroadcastStatus,
} from "@shared/public-broadcasts";
import { authenticate, optionalAuth } from "./auth";
import { db, pool } from "./db";
import { parseByteRange } from "./spectral-video-upload";
import { PrivateVaultBlobStore, type VaultBlobStore } from "./wave-vault-storage";

const STORAGE_OWNER = /^[a-zA-Z0-9_-]{1,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PublicBroadcastUploadError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface StoredPublicBroadcastMedia {
  storageId: string;
  storageOwner: string;
  storageGeneration: string;
  size: number;
}

class StreamedPublicBroadcastStorage implements multer.StorageEngine {
  constructor(private readonly store: VaultBlobStore) {}

  _handleFile(
    req: Request,
    file: Express.Multer.File,
    cb: (error?: any, info?: Partial<Express.Multer.File>) => void,
  ) {
    const owner = (req as any).user?.id;
    if (typeof owner !== "string" || !STORAGE_OWNER.test(owner)) {
      file.stream.resume();
      return cb(new PublicBroadcastUploadError(401, "Sign in to submit a public broadcast."));
    }
    const storageId = randomUUID();
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        done(null, chunk);
      },
    });
    file.stream.once("error", (err) => meter.destroy(err));
    file.stream.pipe(meter);
    const aborted = new AbortController();
    const onClose = () => {
      if (!req.complete) aborted.abort();
    };
    req.once("close", onClose);
    this.store.write(owner, storageId, meter, aborted.signal).then(
      async (storageGeneration) => {
        req.off("close", onClose);
        if ((file.stream as any).truncated || size > PUBLIC_BROADCAST_MAX_BYTES) {
          await this.store.remove(owner, storageId, storageGeneration).catch(() => {});
          return cb(new PublicBroadcastUploadError(413, "Broadcast media must be 25 MB or smaller."));
        }
        const info: StoredPublicBroadcastMedia = { storageId, storageOwner: owner, storageGeneration, size };
        cb(null, info as unknown as Partial<Express.Multer.File>);
      },
      async (error) => {
        req.off("close", onClose);
        await this.store.remove(owner, storageId).catch(() => {});
        cb(error);
      },
    );
  }

  _removeFile(
    _req: Request,
    file: Express.Multer.File & Partial<StoredPublicBroadcastMedia>,
    cb: (error: Error | null) => void,
  ) {
    if (!file.storageOwner || !file.storageId) return cb(null);
    this.store.remove(file.storageOwner, file.storageId, file.storageGeneration).then(() => cb(null), cb);
  }
}

function createPublicBroadcastUpload(store: VaultBlobStore) {
  return multer({
    storage: new StreamedPublicBroadcastStorage(store),
    limits: { fileSize: PUBLIC_BROADCAST_MAX_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (isAllowedBroadcastMedia(file.mimetype, file.originalname)) {
        cb(null, true);
      } else {
        cb(
          new PublicBroadcastUploadError(
            415,
            "Only MP4/WebM video or PNG/JPEG/WebP/GIF images are allowed for public broadcasts.",
          ),
        );
      }
    },
  });
}

function uploadFailure(error: unknown): { status: number; error: string } {
  if (error instanceof PublicBroadcastUploadError) {
    return { status: error.status, error: error.message };
  }
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return { status: 413, error: "Broadcast media must be 25 MB or smaller." };
    }
    return { status: 400, error: error.message };
  }
  const status = (error as { status?: unknown })?.status;
  if (status === 503) {
    return { status: 503, error: "Broadcast storage is unavailable right now. Nothing was saved; please try again later." };
  }
  return { status: 500, error: "Could not save the public broadcast media. Please try again." };
}

function requireAdminRole(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;
  if (!user || user.role !== "admin") {
    return res.status(403).json({ error: "Admin role required." });
  }
  next();
}

function toPublicItem(row: typeof publicBroadcasts.$inferSelect): PublicBroadcastItem {
  return {
    id: row.id,
    senderName: row.senderName,
    title: row.title,
    message: row.message,
    linkUrl: row.linkUrl,
    filename: row.filename,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    hasMedia: Boolean(row.storageGeneration && row.mimeType),
    mediaKind: mediaKindFromMime(row.mimeType),
    ttlHours: row.ttlHours,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

async function readPromoPaneVisible(): Promise<boolean> {
  try {
    const res = await pool.query("SELECT value FROM system_constants WHERE key = $1 LIMIT 1", [PROMO_PANE_SETTING_KEY]);
    return parsePromoPaneVisibility(res.rows[0]?.value);
  } catch {
    return true;
  }
}

async function writePromoPaneVisible(visible: boolean): Promise<boolean> {
  const val = visible ? "true" : "false";
  await pool.query(
    `INSERT INTO system_constants (key, value, created_at, updated_at)
     VALUES ($1, $2, NOW(), NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [PROMO_PANE_SETTING_KEY, val],
  );
  return visible;
}

export function registerPublicBroadcastRoutes(
  app: Express,
  store: VaultBlobStore = new PrivateVaultBlobStore("public-broadcasts"),
) {
  const upload = createPublicBroadcastUpload(store);

  // 1. Public list — unauthenticated, strictly approved + unexpired only
  app.get("/api/public-broadcasts/public", async (_req: Request, res: Response) => {
    try {
      const now = new Date();
      const [rows, promoPaneVisible] = await Promise.all([
        db
          .select()
          .from(publicBroadcasts)
          .where(and(eq(publicBroadcasts.status, "approved"), gt(publicBroadcasts.expiresAt, now)))
          .orderBy(desc(publicBroadcasts.reviewedAt), desc(publicBroadcasts.createdAt))
          .limit(PUBLIC_BROADCAST_MAX_PUBLIC_LIMIT),
        readPromoPaneVisible(),
      ]);

      const items = rows.filter((row) => isBroadcastPubliclyVisible(row, now.getTime())).map(toPublicItem);
      res.set("Cache-Control", "public, max-age=15");
      res.json({ broadcasts: items, promoPaneVisible });
    } catch (err: any) {
      console.error("[public-broadcasts] public list failed:", err?.message ?? err);
      res.status(500).json({ error: "Could not load public broadcasts." });
    }
  });

  // 2. Submit a new pending public broadcast (optional media pinned in isolated App Storage)
  app.post("/api/public-broadcasts", authenticate, (req: Request, res: Response) => {
    const contentType = (req.headers["content-type"] || "").toLowerCase();
    const runHandler = async (file?: Express.Multer.File & Partial<StoredPublicBroadcastMedia>) => {
      let committed = false;
      const stored = file?.storageId && file?.storageOwner && file?.storageGeneration ? file : undefined;
      try {
        const user = (req as any).user;
        if (!user?.id) {
          return res.status(401).json({ error: "Sign in to submit a public broadcast." });
        }

        const validation = validatePublicBroadcastSubmission({
          title: req.body?.title,
          message: req.body?.message,
          linkUrl: req.body?.linkUrl,
          ttlHours: req.body?.ttlHours ?? 72,
          confirmedRights: req.body?.confirmedRights,
        });
        if (!validation.ok) {
          return res.status(400).json({ error: validation.error });
        }

        const pendingRows = await db
          .select({ id: publicBroadcasts.id })
          .from(publicBroadcasts)
          .where(and(eq(publicBroadcasts.senderId, user.id), eq(publicBroadcasts.status, "pending")));

        if (pendingRows.length >= PUBLIC_BROADCAST_MAX_PENDING_PER_USER && user.role !== "admin") {
          return res.status(429).json({
            error: `You already have ${PUBLIC_BROADCAST_MAX_PENDING_PER_USER} broadcasts awaiting admin review. Wait for review before submitting another.`,
          });
        }

        const broadcastId = stored?.storageId ?? randomUUID();
        const expiresAt = computeBroadcastExpiry(validation.ttlHours);

        const [inserted] = await db
          .insert(publicBroadcasts)
          .values({
            id: broadcastId,
            senderId: user.id,
            senderName: user.username || "member",
            title: validation.title,
            message: validation.message,
            linkUrl: validation.linkUrl,
            filename: stored ? stored.originalname.slice(0, 160) : null,
            mimeType: stored ? stored.mimetype : null,
            fileSize: stored ? stored.size : null,
            storageGeneration: stored ? stored.storageGeneration : null,
            ttlHours: validation.ttlHours,
            status: "pending",
            expiresAt,
          })
          .returning();

        committed = true;
        res.status(201).json({
          success: true,
          broadcast: {
            ...toPublicItem(inserted),
            status: inserted.status,
            reviewNote: inserted.reviewNote,
          },
        });
      } catch (err: any) {
        console.error("[public-broadcasts] submit failed:", err?.message ?? err);
        res.status(500).json({ error: "Could not submit public broadcast." });
      } finally {
        if (stored && !committed && stored.storageOwner && stored.storageId) {
          await store.remove(stored.storageOwner, stored.storageId, stored.storageGeneration).catch(() => {});
        }
      }
    };

    if (contentType.includes("multipart/form-data")) {
      upload.single("media")(req, res, (err: any) => {
        if (err) {
          const failure = uploadFailure(err);
          return res.status(failure.status).json({ error: failure.error });
        }
        void runHandler(req.file as (Express.Multer.File & Partial<StoredPublicBroadcastMedia>) | undefined);
      });
    } else {
      void runHandler(undefined);
    }
  });

  // 3. Sender's own submission history
  app.get("/api/public-broadcasts/mine", authenticate, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).user?.id;
      const rows = await db
        .select()
        .from(publicBroadcasts)
        .where(eq(publicBroadcasts.senderId, userId))
        .orderBy(desc(publicBroadcasts.createdAt))
        .limit(20);

      res.set("Cache-Control", "private, no-store");
      res.json({
        broadcasts: rows.map((row) => ({
          ...toPublicItem(row),
          status: row.status as PublicBroadcastStatus,
          reviewNote: row.reviewNote,
          reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
        })),
      });
    } catch (err: any) {
      console.error("[public-broadcasts] mine failed:", err?.message ?? err);
      res.status(500).json({ error: "Could not load your broadcast submissions." });
    }
  });

  // 4. Stream media — fail-closed: approved & unexpired publicly, or sender/admin preview
  app.get("/api/public-broadcasts/media/:id", optionalAuth, async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "");
      if (!UUID_RE.test(id)) {
        return res.status(404).json({ error: "Broadcast media not found." });
      }
      const [row] = await db.select().from(publicBroadcasts).where(eq(publicBroadcasts.id, id)).limit(1);
      if (!row || !row.storageGeneration || !row.mimeType || !row.fileSize) {
        return res.status(404).json({ error: "Broadcast media not found." });
      }

      const caller = (req as any).user ?? null;
      if (!canReadBroadcastMedia(row, caller)) {
        return res.status(404).json({ error: "Broadcast media not found." });
      }

      const total = row.fileSize;
      const range = parseByteRange(req.headers.range, total);
      if (range === "invalid") {
        res.set("Content-Range", `bytes */${total}`);
        return res.status(416).end();
      }

      const isPublicNow = isBroadcastPubliclyVisible(row);
      const safeName = sanitizeHeaderFilename(row.filename);
      res.set({
        "Content-Type": row.mimeType,
        "Accept-Ranges": "bytes",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `inline; filename="${safeName}"`,
        "Cache-Control": isPublicNow ? "public, max-age=300" : "private, no-store",
      });

      if (range) {
        res.status(206);
        res.set({
          "Content-Range": `bytes ${range.start}-${range.end}/${total}`,
          "Content-Length": String(range.end - range.start + 1),
        });
      } else {
        res.status(200);
        res.set("Content-Length", String(total));
      }

      const stream = store.read(row.senderId, row.id, row.storageGeneration, range ?? undefined);
      stream.on("error", (err) => {
        console.error("[public-broadcasts] media stream failed:", err.message);
        if (!res.headersSent) {
          res.status(503).json({ error: "Broadcast media is temporarily unavailable." });
        } else {
          res.destroy();
        }
      });
      req.once("close", () => stream.destroy());
      stream.pipe(res);
    } catch (err: any) {
      console.error("[public-broadcasts] media route failed:", err?.message ?? err);
      if (!res.headersSent) {
        res.status(500).json({ error: "Could not stream broadcast media." });
      }
    }
  });

  // 5. Admin moderation queue (strictly role === "admin")
  app.get("/api/public-broadcasts/admin/queue", authenticate, requireAdminRole, async (_req: Request, res: Response) => {
    try {
      const [rows, promoPaneVisible] = await Promise.all([
        db
          .select()
          .from(publicBroadcasts)
          .orderBy(desc(publicBroadcasts.createdAt))
          .limit(50),
        readPromoPaneVisible(),
      ]);

      res.set("Cache-Control", "private, no-store");
      res.json({
        promoPaneVisible,
        broadcasts: rows.map((row) => ({
          ...toPublicItem(row),
          senderId: row.senderId,
          status: row.status as PublicBroadcastStatus,
          reviewedBy: row.reviewedBy,
          reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
          reviewNote: row.reviewNote,
          isLivePublic: isBroadcastPubliclyVisible(row),
        })),
      });
    } catch (err: any) {
      console.error("[public-broadcasts] admin queue failed:", err?.message ?? err);
      res.status(500).json({ error: "Could not load moderation queue." });
    }
  });

  // 5b. Admin toggle to hide or restore the entire front-page promo pane (strictly role === "admin")
  app.post("/api/public-broadcasts/admin/promo-pane", authenticate, requireAdminRole, async (req: Request, res: Response) => {
    try {
      if (typeof req.body?.visible !== "boolean") {
        return res.status(400).json({ error: "visible must be a boolean." });
      }
      const promoPaneVisible = await writePromoPaneVisible(req.body.visible);
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, promoPaneVisible });
    } catch (err: any) {
      console.error("[public-broadcasts] promo-pane toggle failed:", err?.message ?? err);
      res.status(500).json({ error: "Could not update front-page promo pane visibility." });
    }
  });

  // 6. Admin moderation decision: approve | reject | remove (strictly role === "admin")
  app.post("/api/public-broadcasts/admin/:id/decision", authenticate, requireAdminRole, async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "");
      if (!UUID_RE.test(id)) {
        return res.status(404).json({ error: "Broadcast not found." });
      }
      const decision = String(req.body?.decision || "").trim().toLowerCase();
      if (decision !== "approve" && decision !== "reject" && decision !== "remove") {
        return res.status(400).json({ error: "Decision must be approve, reject, or remove." });
      }
      const reviewNoteRaw = typeof req.body?.reviewNote === "string" ? req.body.reviewNote.trim() : "";
      const reviewNote = reviewNoteRaw ? reviewNoteRaw.slice(0, PUBLIC_BROADCAST_REVIEW_NOTE_MAX) : null;

      const [existing] = await db.select().from(publicBroadcasts).where(eq(publicBroadcasts.id, id)).limit(1);
      if (!existing) {
        return res.status(404).json({ error: "Broadcast not found." });
      }

      const adminUser = (req as any).user;
      const now = new Date();
      const nextStatus: PublicBroadcastStatus =
        decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "removed";

      const nextExpiresAt =
        decision === "approve"
          ? computeBroadcastExpiry((existing.ttlHours === 24 || existing.ttlHours === 72 || existing.ttlHours === 168 ? existing.ttlHours : 72), now.getTime())
          : existing.expiresAt;

      const [updated] = await db
        .update(publicBroadcasts)
        .set({
          status: nextStatus,
          reviewedBy: adminUser.id,
          reviewedAt: now,
          reviewNote,
          expiresAt: nextExpiresAt,
          ...(decision === "remove" ? { storageGeneration: null } : {}),
        })
        .where(eq(publicBroadcasts.id, id))
        .returning();

      if (decision === "remove" && existing.storageGeneration) {
        await store.remove(existing.senderId, existing.id, existing.storageGeneration).catch(() => {});
      }

      res.json({
        success: true,
        broadcast: {
          ...toPublicItem(updated),
          status: updated.status as PublicBroadcastStatus,
          reviewedBy: updated.reviewedBy,
          reviewedAt: updated.reviewedAt ? updated.reviewedAt.toISOString() : null,
          reviewNote: updated.reviewNote,
          isLivePublic: isBroadcastPubliclyVisible(updated),
        },
      });
    } catch (err: any) {
      console.error("[public-broadcasts] admin decision failed:", err?.message ?? err);
      res.status(500).json({ error: "Could not update broadcast decision." });
    }
  });
}
