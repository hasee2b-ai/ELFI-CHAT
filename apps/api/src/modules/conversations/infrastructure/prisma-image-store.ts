import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../generated/prisma/index.js";
import { GenerationError } from "../../generation/application/generation-error.js";
import { imageLimits, isImageMediaType } from "../application/image-policy.js";

export async function lockAttachmentOwner(
  db: Prisma.TransactionClient,
  ownerId: string,
) {
  await db.$queryRaw`SELECT id FROM "Principal" WHERE id = ${ownerId}::uuid FOR NO KEY UPDATE`;
}

export async function reclaimImages(
  db: Prisma.TransactionClient,
  ownerId: string,
) {
  return db.imageAttachment.deleteMany({
    where: {
      ownerId,
      references: { none: {} },
      OR: [{ expiresAt: null }, { expiresAt: { lte: new Date() } }],
    },
  });
}

export async function storeImage(
  db: Prisma.TransactionClient,
  ownerId: string,
  image: {
    filename: string;
    mediaType: string;
    width: number;
    height: number;
    size: number;
    bytes: Uint8Array<ArrayBuffer>;
  },
) {
  await reclaimImages(db, ownerId);
  const stored = await db.imageAttachment.aggregate({
    where: { ownerId },
    _sum: { size: true },
    _count: true,
  });
  if (
    (stored._sum.size ?? 0) + image.size > imageLimits.accountBytes ||
    stored._count >= 256
  )
    return null;
  return db.imageAttachment.create({
    data: {
      ...image,
      id: randomUUID(),
      ownerId,
      digest: createHash("sha256").update(image.bytes).digest("hex"),
      expiresAt: new Date(Date.now() + imageLimits.draftLifetimeMs),
    },
    select: { id: true, filename: true },
  });
}

export async function selectedImages(
  db: Prisma.TransactionClient,
  ownerId: string,
  ids: readonly string[],
  sourceMessageId?: string,
) {
  if (!ids.length) return [];
  const staged = { expiresAt: { gt: new Date() } };
  const where = {
    ownerId,
    id: { in: [...ids] },
    OR: sourceMessageId
      ? [staged, { references: { some: { messageId: sourceMessageId } } }]
      : [staged],
  };
  const bound = await db.imageAttachment.aggregate({
    where,
    _sum: { size: true },
    _count: true,
  });
  if (bound._count !== ids.length) throw new GenerationError("INVALID_REQUEST");
  if ((bound._sum.size ?? 0) > imageLimits.contextBytes)
    throw new GenerationError("CONTEXT_LIMIT_EXCEEDED");
  const rows = await db.imageAttachment.findMany({
    where,
    select: { id: true, mediaType: true, bytes: true },
  });
  return ids.map((id) => {
    const image = rows.find((row) => row.id === id);
    if (!image || !isImageMediaType(image.mediaType))
      throw new GenerationError("INVALID_REQUEST");
    return { id, bytes: image.bytes, mediaType: image.mediaType };
  });
}

export class PrismaImageStore {
  constructor(private readonly client: PrismaClient) {}

  stage(
    ownerId: string,
    image: {
      filename: string;
      mediaType: string;
      width: number;
      height: number;
      size: number;
      bytes: Uint8Array<ArrayBuffer>;
    },
  ) {
    return this.client.$transaction(async (db) => {
      await lockAttachmentOwner(db, ownerId);
      return storeImage(db, ownerId, image);
    });
  }

  read(ownerId: string, id: string) {
    return this.client.imageAttachment.findFirst({
      where: {
        ownerId,
        id,
        OR: [{ expiresAt: { gt: new Date() } }, { references: { some: {} } }],
      },
      select: { bytes: true, mediaType: true },
    });
  }

  discard(ownerId: string, id: string) {
    return this.client.$transaction(async (db) => {
      await lockAttachmentOwner(db, ownerId);
      return db.imageAttachment.deleteMany({
        where: {
          ownerId,
          id,
          expiresAt: { not: null },
          references: { none: {} },
        },
      });
    });
  }

  async cleanup(ownerLimit = 16) {
    const owners = await this.client.$queryRaw<{ ownerId: string }[]>`
      SELECT DISTINCT "ownerId" FROM (
        SELECT "ownerId" FROM "ImageAttachment"
        WHERE "expiresAt" <= statement_timestamp()
        ORDER BY "expiresAt" LIMIT 256
      ) AS candidates ORDER BY "ownerId" LIMIT ${ownerLimit}
    `;
    let removed = 0;
    for (const { ownerId } of owners) {
      const result = await this.client.$transaction(async (db) => {
        await lockAttachmentOwner(db, ownerId);
        return reclaimImages(db, ownerId);
      });
      removed += result.count;
    }
    return removed;
  }
}
