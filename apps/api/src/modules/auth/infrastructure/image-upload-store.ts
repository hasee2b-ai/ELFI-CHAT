import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../generated/prisma/index.js";
import { imageLimits } from "../../conversations/application/image-policy.js";
import { normalizeImage } from "../../conversations/infrastructure/normalize-image.js";
import {
  lockAttachmentOwner,
  reclaimImages,
  storeImage,
} from "../../conversations/infrastructure/prisma-image-store.js";
import { AuthError } from "../application/policy.js";

export const uploadChunkBytes = 2 * 1024 * 1024;
const activePerAccount = 4;
const activeGlobal = 16;
const maxSessions = 512;
const sessionLifetime = 10 * 60_000;
const claimLifetime = 45_000;
const transaction = { maxWait: 1500, timeout: 5000 };

function missing() {
  return new AuthError(404, "NOT_FOUND", "Image upload not found.");
}

function conflict() {
  return new AuthError(
    409,
    "UPLOAD_CONFLICT",
    "The image upload could not be completed.",
  );
}

function limit() {
  return new AuthError(
    429,
    "UPLOAD_LIMIT",
    "Private image storage is busy or full.",
    2,
  );
}

async function databaseTime(db: Prisma.TransactionClient) {
  const [clock] = await db.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  if (!clock) throw new Error("Database clock unavailable");
  return clock.now;
}

async function lockSession(
  db: Prisma.TransactionClient,
  ownerId: string,
  id: string,
) {
  const [found] = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "ImageUpload" WHERE id = ${id}::uuid
    AND "ownerId" = ${ownerId}::uuid FOR UPDATE
  `;
  if (!found) throw missing();
  const session = await db.imageUpload.findUniqueOrThrow({ where: { id } });
  const now = await databaseTime(db);
  if (session.expiresAt <= now) throw missing();
  return { session, now };
}

export class ImageUploadStore {
  constructor(private readonly client: PrismaClient) {}

  cleanup() {
    return this.client.$executeRaw`
      DELETE FROM "ImageUpload" WHERE id IN (
        SELECT id FROM "ImageUpload" WHERE "expiresAt" <= statement_timestamp()
        ORDER BY "expiresAt", id LIMIT 16 FOR UPDATE SKIP LOCKED
      )
    `;
  }

  async create(ownerId: string, inputBytes: number, filename: string) {
    await this.cleanup();
    return this.client.$transaction(async (db) => {
      await db.$executeRaw`SET LOCAL lock_timeout = '750ms'`;
      // Only initial reservations contend on this transaction-level lock.
      await db.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(1162626645, 3)`;
      await lockAttachmentOwner(db, ownerId);
      await reclaimImages(db, ownerId);
      const active = { finalizedAt: null };
      const ownerActive = await db.imageUpload.count({
        where: { ...active, ownerId },
      });
      const stored = await db.imageAttachment.aggregate({
        where: { ownerId },
        _count: true,
        _sum: { size: true },
      });
      if (
        ownerActive >= activePerAccount ||
        stored._count + ownerActive >= 256 ||
        (stored._sum.size ?? 0) + (ownerActive + 1) * imageLimits.fileBytes >
          imageLimits.accountBytes ||
        (await db.imageUpload.count({ where: active })) >= activeGlobal ||
        (await db.imageUpload.count()) >= maxSessions
      )
        throw limit();
      const now = await databaseTime(db);
      return db.imageUpload.create({
        data: {
          id: randomUUID(),
          ownerId,
          inputBytes,
          filename,
          expiresAt: new Date(now.getTime() + sessionLifetime),
        },
        select: { id: true },
      });
    }, transaction);
  }

  put(ownerId: string, id: string, position: number, bytes: Buffer) {
    return this.client.$transaction(async (db) => {
      const { session } = await lockSession(db, ownerId, id);
      const expected = Math.min(
        uploadChunkBytes,
        session.inputBytes - position * uploadChunkBytes,
      );
      if (
        session.finalizedAt ||
        session.claimId ||
        expected !== bytes.length ||
        expected <= 0
      )
        throw conflict();
      const saved = await db.imageUploadChunk.findUnique({
        where: { uploadId_position: { uploadId: id, position } },
        select: { bytes: true },
      });
      if (saved) {
        if (!bytes.equals(saved.bytes)) throw conflict();
        return;
      }
      await db.imageUploadChunk.create({
        data: { uploadId: id, position, bytes: Uint8Array.from(bytes) },
      });
    }, transaction);
  }

  async finalize(
    ownerId: string,
    id: string,
    recheckSession: () => Promise<unknown>,
  ) {
    const claimId = randomUUID();
    const snapshot = await this.client.$transaction(async (db) => {
      const { session, now } = await lockSession(db, ownerId, id);
      if (session.finalizedAt) {
        if (!session.attachmentId) throw missing();
        const receipt = await db.imageAttachment.findFirst({
          where: { id: session.attachmentId, ownerId },
          select: { id: true, filename: true },
        });
        if (!receipt) throw missing();
        return { receipt };
      }
      if (session.claimUntil && session.claimUntil > now) throw conflict();
      const chunks = await db.imageUploadChunk.findMany({
        where: { uploadId: id },
        orderBy: { position: "asc" },
        select: { position: true, bytes: true },
      });
      const expectedCount = Math.ceil(session.inputBytes / uploadChunkBytes);
      if (
        chunks.length !== expectedCount ||
        chunks.some(
          (chunk, index) =>
            chunk.position !== index ||
            chunk.bytes.length !==
              Math.min(
                uploadChunkBytes,
                session.inputBytes - index * uploadChunkBytes,
              ),
        )
      )
        throw conflict();
      await db.imageUpload.update({
        where: { id },
        data: {
          claimId,
          claimUntil: new Date(
            Math.min(
              session.expiresAt.getTime(),
              now.getTime() + claimLifetime,
            ),
          ),
        },
      });
      return {
        bytes: Buffer.concat(chunks.map((part) => part.bytes)),
        filename: session.filename,
      };
    }, transaction);
    if ("receipt" in snapshot) return snapshot.receipt;
    const image = await normalizeImage(snapshot.bytes, snapshot.filename).catch(
      async () => {
        await this.client.imageUpload.deleteMany({
          where: { id, ownerId, claimId, finalizedAt: null },
        });
        throw new AuthError(
          400,
          "INVALID_IMAGE",
          "Choose a valid, non-animated JPEG or PNG within the image limits.",
        );
      },
    );
    await recheckSession();
    return this.client.$transaction(async (db) => {
      await lockAttachmentOwner(db, ownerId);
      const { session, now } = await lockSession(db, ownerId, id);
      if (
        session.claimId !== claimId ||
        !session.claimUntil ||
        session.claimUntil <= now
      )
        throw conflict();
      const saved = await storeImage(db, ownerId, image);
      if (!saved) throw limit();
      await db.imageUploadChunk.deleteMany({ where: { uploadId: id } });
      await db.imageUpload.update({
        where: { id },
        data: {
          claimId: null,
          claimUntil: null,
          finalizedAt: now,
          attachmentId: saved.id,
          expiresAt: new Date(now.getTime() + sessionLifetime),
        },
      });
      return saved;
    }, transaction);
  }

  cancel(ownerId: string, id: string) {
    return this.client.$transaction(async (db) => {
      // Match the finalizer's lock order. If completion won, discard only a draft.
      await lockAttachmentOwner(db, ownerId);
      const { session } = await lockSession(db, ownerId, id);
      if (session.attachmentId) {
        await db.imageAttachment.deleteMany({
          where: {
            id: session.attachmentId,
            ownerId,
            expiresAt: { not: null },
            references: { none: {} },
          },
        });
      }
      await db.imageUpload.delete({ where: { id } });
    }, transaction);
  }
}
