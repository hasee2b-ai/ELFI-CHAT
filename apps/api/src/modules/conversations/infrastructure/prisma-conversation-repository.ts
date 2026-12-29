import { reclaimImages, selectedImages } from "./prisma-image-store.js";
import { imageLimits, isImageMediaType } from "../application/image-policy.js";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../../../generated/prisma/index.js";
import { GenerationError } from "../../generation/application/generation-error.js";
import { PersistenceError } from "../application/contracts.js";
import { historicalImageNotice } from "../application/context-window.js";
import type {
  AcceptedRun,
  ConversationRepository,
  ConversationSummary,
  ConversationUpdate,
  RegenerationTarget,
  ForkPrompt,
  ContextSelection,
  StoredMessage,
  RunCheckpoint,
  TerminalRecord,
} from "../application/contracts.js";
import type { GenerationMessage } from "../../generation/application/contracts.js";
import { exportLimits } from "../application/conversation-export.js";
import type { ExportConversation } from "../application/conversation-export.js";
import { findAdmissionKey } from "./generation-admissions.js";

const active = ["PENDING", "RUNNING", "CANCELLING"] as const;

function canonicalTurnQuery(
  ownerId: string,
  conversationId: string,
  beforeUserSequence: number | null,
) {
  return Prisma.sql`
    SELECT u.id, u.sequence, u.content AS question, COALESCE(latest.content, inherited.content) AS answer,
           CASE WHEN latest.content IS NULL THEN inherited."inheritedReasoningEffort" ELSE latest.effort END AS effort,
           CASE WHEN latest.content IS NULL THEN inherited."inheritedModelId" ELSE latest.model_id END AS model
    FROM "Message" u
    LEFT JOIN LATERAL (
      SELECT a.content, r."reasoningEffort" AS effort, r."modelId" AS model_id
      FROM "GenerationRun" r JOIN "Message" a ON a.id = r."assistantMessageId"
      WHERE r."userMessageId" = u.id AND r."conversationId" = u."conversationId"
        AND r."ownerId" = ${ownerId}::uuid AND r.status = 'COMPLETED' AND a.content <> ''
      ORDER BY a.sequence DESC LIMIT 1
    ) latest ON true
    LEFT JOIN "Message" inherited ON inherited."conversationId" = u."conversationId"
      AND inherited.sequence = u.sequence + 1 AND inherited."inherited"
    JOIN "Conversation" c ON c.id = u."conversationId" AND c."ownerId" = ${ownerId}::uuid
    WHERE u."conversationId" = ${conversationId}::uuid AND u.role = 'USER'
      AND (${beforeUserSequence}::int IS NULL OR u.sequence < ${beforeUserSequence}::int)
      AND COALESCE(latest.content, inherited.content) IS NOT NULL
  `;
}

async function canonicalTurns(
  db: Prisma.TransactionClient,
  ownerId: string,
  conversationId: string,
  maxMessages: number,
  beforeUserSequence: number | null,
) {
  const turns = await db.$queryRaw<
    { id: string; question: string; answer: string }[]
  >`
    SELECT id, question, answer
    FROM (${canonicalTurnQuery(ownerId, conversationId, beforeUserSequence)}) turns
    ORDER BY sequence DESC LIMIT ${Math.max(0, Math.floor((maxMessages - 1) / 2))}
  `;
  return turns.reverse();
}

async function promptHistory(
  db: Prisma.TransactionClient,
  turns: Awaited<ReturnType<typeof canonicalTurns>>,
  recordImageLoad?: (durationMs: number) => void,
  selectContext?: ContextSelection,
): Promise<GenerationMessage[]> {
  if (!turns.length) return [];
  const started = performance.now();
  const where = { messageId: { in: turns.map((turn) => turn.id) } };
  const sizes = await db.messageImage.findMany({
    where,
    select: { messageId: true, attachment: { select: { size: true } } },
  });
  const projection = selectContext?.(
    turns.map((turn) => ({
      ...turn,
      imageSizes: sizes
        .filter((row) => row.messageId === turn.id)
        .map((row) => row.attachment.size),
    })),
  );
  const first = projection?.first ?? 0;
  const selected = turns.slice(first);
  const selectedIds = new Set(selected.map((turn) => turn.id));
  const selectedSizes =
    projection?.includeImages === false
      ? []
      : sizes.filter((row) => selectedIds.has(row.messageId));
  if (
    selectedSizes.length > imageLimits.perContext ||
    selectedSizes.reduce((sum, row) => sum + row.attachment.size, 0) >
      imageLimits.contextBytes
  )
    throw new PersistenceError("CONTEXT_LIMIT");
  const records = selectedSizes.length
    ? await db.messageImage.findMany({
        where: { messageId: { in: [...selectedIds] } },
        orderBy: { position: "asc" },
        select: {
          messageId: true,
          attachment: { select: { mediaType: true, bytes: true } },
        },
      })
    : [];
  recordImageLoad?.(performance.now() - started);
  return selected.flatMap(({ id, question, answer }, index) => {
    const images = records
      .filter((record) => record.messageId === id)
      .map(({ attachment }) => {
        if (!isImageMediaType(attachment.mediaType))
          throw new PersistenceError("UNAVAILABLE");
        return { mediaType: attachment.mediaType, bytes: attachment.bytes };
      });
    return [
      {
        role: "user" as const,
        content: projection?.imageNotices?.has(first + index)
          ? question + historicalImageNotice
          : question,
        ...(images.length ? { images } : {}),
      },
      { role: "assistant" as const, content: answer },
    ];
  });
}

async function forkAnchor(
  db: Prisma.TransactionClient,
  ownerId: string,
  source: ForkPrompt,
) {
  const target = await db.message.findFirst({
    where: {
      id: source.messageId,
      conversationId: source.conversationId,
      role: "USER",
      conversation: { ownerId },
    },
    select: { sequence: true },
  });
  if (!target) throw new GenerationError("CONVERSATION_NOT_FOUND");
  if (
    await db.generationRun.findFirst({
      where: {
        ownerId,
        conversationId: source.conversationId,
        status: { in: [...active] },
      },
      select: { id: true },
    })
  )
    throw new GenerationError("CONCURRENCY_LIMIT");
  return target.sequence;
}

async function copyForkHistory(
  db: Prisma.TransactionClient,
  ownerId: string,
  source: ForkPrompt,
  anchor: number,
  destinationId: string,
): Promise<number> {
  const [result] = await db.$queryRaw<{ turns: number }[]>`
    WITH turns AS MATERIALIZED (
      SELECT *, row_number() OVER (ORDER BY sequence)::int AS ordinal,
        gen_random_uuid() AS user_id, gen_random_uuid() AS assistant_id
      FROM (${canonicalTurnQuery(ownerId, source.conversationId, anchor)}) canonical
    ), inserted AS (
      INSERT INTO "Message" (id, "conversationId", sequence, role, content,
        inherited, "inheritedReasoningEffort", "inheritedModelId")
      SELECT user_id, ${destinationId}::uuid, ordinal * 2 - 1, 'USER'::"MessageRole",
        question, false, NULL, NULL FROM turns
      UNION ALL
      SELECT assistant_id, ${destinationId}::uuid, ordinal * 2, 'ASSISTANT'::"MessageRole",
        answer, true, effort, model FROM turns
      RETURNING id
    ), copied_images AS (
      INSERT INTO "MessageImage" ("messageId", "conversationId", "ownerId", "attachmentId", position)
      SELECT t.user_id, ${destinationId}::uuid, i."ownerId", i."attachmentId", i.position
      FROM turns t JOIN inserted ON inserted.id = t.user_id
      JOIN "MessageImage" i ON i."messageId" = t.id AND i."ownerId" = ${ownerId}::uuid
    )
    SELECT count(*)::int AS turns FROM turns
  `;
  if (!result) throw new PersistenceError("UNAVAILABLE");
  return result.turns;
}

async function latestRegenerationTarget(
  db: Pick<Prisma.TransactionClient, "message">,
  ownerId: string,
  conversationId: string,
  assistantMessageId: string,
): Promise<RegenerationTarget | null> {
  const latest = await db.message.findFirst({
    where: { conversationId, conversation: { ownerId } },
    orderBy: { sequence: "desc" },
    select: {
      id: true,
      assistantRun: {
        select: {
          status: true,
          userMessage: {
            select: {
              id: true,
              sequence: true,
              content: true,
              _count: { select: { images: true } },
            },
          },
        },
      },
    },
  });
  if (!latest) return null;
  const run = latest.assistantRun;
  if (
    latest.id !== assistantMessageId ||
    !run ||
    run.status === "PENDING" ||
    run.status === "RUNNING" ||
    run.status === "CANCELLING"
  )
    throw new GenerationError("REGENERATION_TARGET_STALE");
  return {
    userMessageId: run.userMessage.id,
    userSequence: run.userMessage.sequence,
    content: run.userMessage.content,
    ...(run.userMessage._count.images ? { hasImages: true } : {}),
  };
}

function summary(value: {
  id: string;
  title: string;
  lastActivityAt: Date;
  pinnedAt?: Date | null;
}): ConversationSummary {
  return {
    id: value.id,
    title: value.title,
    lastActivityAt: value.lastActivityAt.toISOString(),
    ...(value.pinnedAt ? { pinnedAt: value.pinnedAt.toISOString() } : {}),
  };
}

function titleFrom(text: string): string {
  return Array.from(text.trim().replace(/\s+/g, " ")).slice(0, 120).join("");
}

function encodeCursor(value: {
  id: string;
  lastActivityAt: Date;
  pinnedAt?: Date | null;
}): string {
  return Buffer.from(
    JSON.stringify([
      value.lastActivityAt.toISOString(),
      value.id,
      ...(value.pinnedAt ? [value.pinnedAt.toISOString()] : []),
    ]),
  ).toString("base64url");
}

function decodeCursor(
  value: string,
): { date: Date; id: string; pinnedAt?: Date } | null {
  try {
    if (value.length > 160 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
    const decoded: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (
      !Array.isArray(decoded) ||
      (decoded.length !== 2 && decoded.length !== 3) ||
      typeof decoded[0] !== "string" ||
      typeof decoded[1] !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(decoded[1])
    )
      return null;
    const date = new Date(decoded[0]);
    const pin = decoded[2];
    if (
      pin !== undefined &&
      (typeof pin !== "string" || !Number.isFinite(Date.parse(pin)))
    )
      return null;
    return Number.isNaN(date.getTime())
      ? null
      : {
          date,
          id: decoded[1],
          ...(typeof pin === "string" ? { pinnedAt: new Date(pin) } : {}),
        };
  } catch {
    return null;
  }
}

async function lockOwner(tx: Prisma.TransactionClient, ownerId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Principal" WHERE "id" = ${ownerId}::uuid FOR NO KEY UPDATE`;
}

interface RequestPersistence {
  transaction: { maxWait: number; timeout: number };
  reserve(tx: Prisma.TransactionClient, runId: string): Promise<void>;
  settle(
    tx: Prisma.TransactionClient,
    record: TerminalRecord,
  ): Promise<TerminalRecord["status"]>;
  verifyWrite(tx: Prisma.TransactionClient): Promise<void>;
}

function measuredFields(record: RunCheckpoint) {
  return {
    firstTextLatencyMs: record.firstTextLatencyMs ?? null,
    inputTokens: record.usage?.inputTokens ?? null,
    outputTokens: record.usage?.outputTokens ?? null,
    totalTokens: record.usage?.totalTokens ?? null,
    reasoningTokens: record.usage?.reasoningTokens ?? null,
    cachedTokens: record.usage?.cachedTokens ?? null,
  };
}

export class PrismaConversationRepository implements ConversationRepository {
  private readonly client: PrismaClient;
  readonly checkpoint?: (record: RunCheckpoint) => Promise<void>;

  constructor(
    database: string | PrismaClient,
    private readonly fence?: (
      tx: Prisma.TransactionClient,
      acceptingOwner?: string,
      submission?: { key: string; requestHash: string },
    ) => Promise<void>,
    private readonly requestPersistence?: RequestPersistence,
  ) {
    this.client =
      typeof database === "string"
        ? new PrismaClient({
            adapter: new PrismaPg({ connectionString: database, max: 5 }),
          })
        : database;
    if (requestPersistence) {
      this.checkpoint = (record) =>
        this.client.$transaction(async (tx) => {
          await this.fence?.(tx);
          const run = await tx.generationRun.update({
            where: { id: record.runId, status: { in: [...active] } },
            data: measuredFields(record),
            select: { assistantMessageId: true },
          });
          await tx.message.update({
            where: { id: run.assistantMessageId },
            data: { content: record.content },
          });
          await requestPersistence.verifyWrite(tx);
        }, requestPersistence.transaction);
    }
  }

  async ensureLocalPrincipal(ownerId: string): Promise<void> {
    await this.client.principal.upsert({
      where: { id: ownerId },
      create: { id: ownerId, kind: "LOCAL_DEVELOPMENT" },
      update: {},
    });
    const principal = await this.client.principal.findUnique({
      where: { id: ownerId },
      select: { kind: true },
    });
    if (principal?.kind !== "LOCAL_DEVELOPMENT")
      throw new Error("Principal kind mismatch");
  }

  async list(
    ownerId: string,
    limit: number,
    cursor?: string,
    managed = false,
  ): Promise<{ items: ConversationSummary[]; nextCursor?: string }> {
    const decoded = cursor ? decodeCursor(cursor) : undefined;
    if (cursor && (!decoded || (!managed && decoded.pinnedAt)))
      throw new PersistenceError("CONFLICT");
    const afterActivity: Prisma.ConversationWhereInput = decoded
      ? {
          OR: [
            { lastActivityAt: { lt: decoded.date } },
            { lastActivityAt: decoded.date, id: { lt: decoded.id } },
          ],
        }
      : {};
    const pageFilter: Prisma.ConversationWhereInput =
      managed && decoded
        ? decoded.pinnedAt
          ? {
              OR: [
                { pinnedAt: null },
                { pinnedAt: { lt: decoded.pinnedAt } },
                { pinnedAt: decoded.pinnedAt, ...afterActivity },
              ],
            }
          : { pinnedAt: null, ...afterActivity }
        : afterActivity;
    const rows = await this.client.conversation.findMany({
      where: {
        ownerId,
        ...pageFilter,
      },
      orderBy: [
        ...(managed
          ? [{ pinnedAt: { sort: "desc", nulls: "last" } } as const]
          : []),
        { lastActivityAt: "desc" },
        { id: "desc" },
      ],
      take: limit + 1,
      select: {
        id: true,
        title: true,
        lastActivityAt: true,
        pinnedAt: managed,
      },
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(summary),
      ...(rows.length > limit && last
        ? { nextCursor: encodeCursor(last) }
        : {}),
    };
  }

  async updateConversation(
    ownerId: string,
    id: string,
    change: ConversationUpdate,
  ): Promise<ConversationSummary | null> {
    return this.client.$transaction(async (tx) => {
      await lockOwner(tx, ownerId);
      const row = await tx.conversation.findUnique({
        where: { id_ownerId: { id, ownerId } },
        select: { id: true, title: true, lastActivityAt: true, pinnedAt: true },
      });
      if (!row) return null;
      if ("pinned" in change && Boolean(row.pinnedAt) === change.pinned)
        return summary(row);
      const updated = await tx.conversation.update({
        where: { id_ownerId: { id, ownerId } },
        data:
          "title" in change
            ? { title: change.title }
            : { pinnedAt: change.pinned ? new Date() : null },
      });
      return summary(updated);
    });
  }

  async search(ownerId: string, query: string, limit: number, cursor?: string) {
    const after = cursor ? decodeCursor(cursor) : undefined;
    if (cursor && (!after || after.pinnedAt))
      throw new PersistenceError("CONFLICT");
    const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    return this.client.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '2500ms'`;
      const rows = await tx.$queryRaw<
        {
          id: string;
          title: string;
          lastActivityAt: Date;
          snippet: string | null;
          messageId: string | null;
        }[]
      >`
        WITH page AS (
          SELECT c.id, c.title, c."lastActivityAt"
          FROM "Conversation" c
          WHERE c."ownerId" = ${ownerId}::uuid
            AND (${after?.date ?? null}::timestamptz IS NULL
              OR (c."lastActivityAt", c.id) < (${after?.date ?? null}::timestamptz, ${after?.id ?? null}::uuid))
            AND (lower(c.title) LIKE lower(${pattern}) OR EXISTS (
              SELECT 1 FROM "Message" hit WHERE hit."conversationId" = c.id
                AND lower(hit.content) LIKE lower(${pattern})
            ))
          ORDER BY c."lastActivityAt" DESC, c.id DESC LIMIT ${limit + 1}
        )
        SELECT page.*, hit.id AS "messageId", hit.snippet
        FROM page LEFT JOIN LATERAL (
          SELECT m.id, substring(m.content FROM greatest(1, strpos(lower(m.content), lower(${query})) - 32) FOR 180) AS snippet
          FROM "Message" m WHERE m."conversationId" = page.id AND lower(m.content) LIKE lower(${pattern})
          ORDER BY m.sequence DESC LIMIT 1
        ) hit ON true
        ORDER BY page."lastActivityAt" DESC, page.id DESC
      `;
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map((row) => ({
          ...summary(row),
          ...(row.snippet && row.messageId
            ? { snippet: row.snippet, messageId: row.messageId }
            : {}),
        })),
        ...(last && rows.length > limit
          ? { nextCursor: encodeCursor(last) }
          : {}),
      };
    });
  }

  async exportConversation(
    ownerId: string,
    id: string,
  ): Promise<ExportConversation | "oversized" | null> {
    return this.client.$transaction(
      async (tx) => {
        const conversation = await tx.conversation.findUnique({
          where: { id_ownerId: { id, ownerId } },
          select: { title: true, createdAt: true, lastActivityAt: true },
        });
        if (!conversation) return null;
        const [size] = await tx.$queryRaw<
          { messages: bigint; bytes: bigint }[]
        >`
        SELECT count(*) AS messages, COALESCE(sum(octet_length(content)), 0) AS bytes
        FROM "Message" WHERE "conversationId" = ${id}::uuid
      `;
        if (
          !size ||
          size.messages > exportLimits.messages ||
          size.bytes > exportLimits.contentBytes
        )
          return "oversized";
        const rows = await tx.message.findMany({
          where: { conversationId: id, content: { not: "" } },
          orderBy: { sequence: "asc" },
          select: {
            role: true,
            content: true,
            inherited: true,
            images: {
              orderBy: { position: "asc" },
              select: { attachment: { select: { filename: true } } },
            },
            assistantRun: { select: { status: true } },
          },
        });
        return {
          ...conversation,
          messages: rows.map(
            ({ role, content, inherited, assistantRun, images }) => ({
              role,
              content,
              attachments: images.map((image) => image.attachment.filename),
              outcome: inherited
                ? "earlier answer"
                : assistantRun?.status === "CANCELLED"
                  ? "cancelled, partial response"
                  : assistantRun?.status === "FAILED" ||
                      assistantRun?.status === "TIMED_OUT"
                    ? "failed, partial response"
                    : assistantRun?.status === "INTERRUPTED"
                      ? "interrupted, partial response"
                      : undefined,
            }),
          ),
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  async deleteConversation(
    ownerId: string,
    id: string,
  ): Promise<"deleted" | "missing" | "active"> {
    return this.client.$transaction(async (tx) => {
      await lockOwner(tx, ownerId);
      const [owned] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Conversation" WHERE "ownerId" = ${ownerId}::uuid AND "id" = ${id}::uuid FOR UPDATE
      `;
      if (!owned) return "missing";
      if (
        await tx.generationRun.findFirst({
          where: { ownerId, conversationId: id, status: { in: [...active] } },
          select: { id: true },
        })
      )
        return "active";
      await tx.$executeRaw`
        INSERT INTO "DeletedGenerationAdmission"
          ("ownerId", "idempotencyKey", "requestHash", "acceptedAt", "inputTokens", "outputTokens", "totalTokens", "reasoningTokens", "cachedTokens", "modelId")
        SELECT "ownerId", "idempotencyKey", "requestHash", "acceptedAt", "inputTokens", "outputTokens", "totalTokens", "reasoningTokens", "cachedTokens", "modelId"
        FROM "GenerationRun" WHERE "ownerId" = ${ownerId}::uuid AND "conversationId" = ${id}::uuid
      `;
      await tx.generationRun.deleteMany({
        where: { ownerId, conversationId: id },
      });
      await tx.message.deleteMany({ where: { conversationId: id } });
      await tx.conversation.delete({ where: { id_ownerId: { id, ownerId } } });
      await reclaimImages(tx, ownerId);
      return "deleted";
    });
  }

  async get(
    ownerId: string,
    conversationId: string,
    limit: number,
    before?: number,
  ): Promise<{
    conversation: ConversationSummary;
    messages: StoredMessage[];
    nextBefore?: number;
  } | null> {
    const conversation = await this.client.conversation.findFirst({
      where: { id: conversationId, ownerId },
      select: { id: true, title: true, lastActivityAt: true },
    });
    if (!conversation) return null;
    const rows = await this.client.message.findMany({
      where: {
        conversationId,
        ...(before === undefined ? {} : { sequence: { lt: before } }),
      },
      orderBy: { sequence: "desc" },
      take: limit + 1,
      include: {
        images: {
          orderBy: { position: "asc" },
          select: { attachment: { select: { id: true, filename: true } } },
        },
        assistantRun: {
          select: {
            status: true,
            safeErrorCode: true,
            firstTextLatencyMs: true,
            reasoningEffort: true,
            totalDurationMs: true,
            inputTokens: true,
            outputTokens: true,
            totalTokens: true,
            reasoningTokens: true,
            cachedTokens: true,
            modelId: true,
          },
        },
      },
    });
    const page = rows.slice(0, limit);
    const messages: StoredMessage[] = page.reverse().map((row) => {
      if (row.role === "USER")
        return {
          id: row.id,
          sequence: row.sequence,
          role: "user",
          content: row.content,
          status: "completed",
          ...(row.images.length
            ? { images: row.images.map((image) => image.attachment) }
            : {}),
        };
      const run = row.assistantRun;
      const status =
        row.inherited || run?.status === "COMPLETED"
          ? "completed"
          : run?.status === "FAILED" || run?.status === "TIMED_OUT"
            ? "failed"
            : run?.status === "CANCELLED" || run?.status === "INTERRUPTED"
              ? "interrupted"
              : "streaming";
      return {
        id: row.id,
        sequence: row.sequence,
        role: "assistant",
        content: row.content,
        status,
        ...(row.inherited ? { inherited: true } : {}),
        ...((run?.modelId ?? row.inheritedModelId)
          ? { modelId: run?.modelId ?? row.inheritedModelId ?? undefined }
          : {}),
        ...(run?.safeErrorCode ? { errorCode: run.safeErrorCode } : {}),
        ...(run?.firstTextLatencyMs !== null &&
        run?.firstTextLatencyMs !== undefined
          ? { firstTextLatencyMs: run.firstTextLatencyMs }
          : {}),
        ...((run?.reasoningEffort ?? row.inheritedReasoningEffort)
          ? {
              reasoningEffort:
                run?.reasoningEffort ??
                row.inheritedReasoningEffort ??
                undefined,
            }
          : {}),
        ...(run?.totalDurationMs !== null && run?.totalDurationMs !== undefined
          ? { totalDurationMs: run.totalDurationMs }
          : {}),
        ...(run &&
        [run.inputTokens, run.outputTokens, run.totalTokens].some(
          (value) => value !== null,
        )
          ? {
              usage: {
                ...(run.reasoningTokens !== null
                  ? { reasoningTokens: run.reasoningTokens }
                  : {}),
                ...(run.cachedTokens !== null
                  ? { cachedTokens: run.cachedTokens }
                  : {}),
                ...(run.inputTokens !== null
                  ? { inputTokens: run.inputTokens }
                  : {}),
                ...(run.outputTokens !== null
                  ? { outputTokens: run.outputTokens }
                  : {}),
                ...(run.totalTokens !== null
                  ? { totalTokens: run.totalTokens }
                  : {}),
              },
            }
          : {}),
      };
    });
    const first = messages[0];
    return {
      conversation: summary(conversation),
      messages,
      ...(rows.length > limit && first ? { nextBefore: first.sequence } : {}),
    };
  }

  async completedContext(
    ownerId: string,
    conversationId: string,
    maxMessages: number,
    beforeUserSequence?: number,
    recordImageLoad?: (durationMs: number) => void,
    selectContext?: ContextSelection,
  ): Promise<GenerationMessage[] | null> {
    const conversation = await this.client.conversation.findFirst({
      where: { id: conversationId, ownerId },
      select: { id: true },
    });
    if (!conversation) return null;
    return promptHistory(
      this.client,
      await canonicalTurns(
        this.client,
        ownerId,
        conversationId,
        maxMessages,
        beforeUserSequence ?? null,
      ),
      recordImageLoad,
      selectContext,
    );
  }

  async forkContext(
    ownerId: string,
    source: ForkPrompt,
    recordImageLoad?: (durationMs: number) => void,
    selectContext?: ContextSelection,
  ): Promise<GenerationMessage[]> {
    return promptHistory(
      this.client,
      await canonicalTurns(
        this.client,
        ownerId,
        source.conversationId,
        source.maxMessages,
        await forkAnchor(this.client, ownerId, source),
      ),
      recordImageLoad,
      selectContext,
    );
  }

  regenerationTarget(
    ownerId: string,
    conversationId: string,
    assistantMessageId: string,
  ) {
    return latestRegenerationTarget(
      this.client,
      ownerId,
      conversationId,
      assistantMessageId,
    );
  }

  resolveImages(
    ownerId: string,
    ids: readonly string[],
    sourceMessageId?: string,
  ) {
    return selectedImages(this.client, ownerId, ids, sourceMessageId);
  }

  async regenerationImages(ownerId: string, messageId: string) {
    const refs = await this.client.messageImage.findMany({
      where: { ownerId, messageId },
      orderBy: { position: "asc" },
      select: { attachmentId: true },
    });
    return this.resolveImages(
      ownerId,
      refs.map((ref) => ref.attachmentId),
      messageId,
    );
  }

  async findIdempotency(
    ownerId: string,
    key: string,
  ): Promise<{ requestHash: string } | null> {
    return findAdmissionKey(this.client, ownerId, key);
  }

  async accept(input: {
    ownerId: string;
    conversationId?: string;
    modelId: string;
    reasoningEffort?: StoredMessage["reasoningEffort"];
    text: string;
    key: string;
    requestHash: string;
    runId: string;
    regenerateAssistantId?: string;
    fork?: ForkPrompt;
    attachmentIds?: readonly string[];
  }): Promise<AcceptedRun> {
    try {
      return await this.client.$transaction(
        async (tx) => {
          await this.fence?.(tx, input.ownerId, input);
          await lockOwner(tx, input.ownerId);
          const retired = await tx.deletedGenerationAdmission.findUnique({
            where: {
              ownerId_idempotencyKey: {
                ownerId: input.ownerId,
                idempotencyKey: input.key,
              },
            },
            select: { requestHash: true },
          });
          if (retired) throw new PersistenceError("CONFLICT");
          const conversationId = input.conversationId ?? randomUUID();
          const messageCount = input.regenerateAssistantId ? 1 : 2;
          let firstSequence: number;
          if (input.conversationId) {
            const updated = await tx.conversation.update({
              where: {
                id_ownerId: { id: conversationId, ownerId: input.ownerId },
              },
              data: {
                nextMessageSequence: { increment: messageCount },
                lastActivityAt: new Date(),
              },
              select: { nextMessageSequence: true },
            });
            firstSequence = updated.nextMessageSequence - messageCount;
          } else {
            await tx.conversation.create({
              data: {
                id: conversationId,
                ownerId: input.ownerId,
                title: titleFrom(input.text),
                nextMessageSequence: 3,
              },
            });
            firstSequence = 1;
            if (input.fork) {
              const anchor = await forkAnchor(tx, input.ownerId, input.fork);
              const inherited = await copyForkHistory(
                tx,
                input.ownerId,
                input.fork,
                anchor,
                conversationId,
              );
              firstSequence += inherited * 2;
              await tx.conversation.update({
                where: { id: conversationId },
                data: { nextMessageSequence: firstSequence + 2 },
              });
            }
          }
          const target = input.regenerateAssistantId
            ? await latestRegenerationTarget(
                tx,
                input.ownerId,
                conversationId,
                input.regenerateAssistantId,
              )
            : undefined;
          if (input.regenerateAssistantId && !target)
            throw new GenerationError("REGENERATION_TARGET_STALE");
          const userMessageId = target?.userMessageId ?? randomUUID();
          const assistantMessageId = randomUUID();
          if (!target)
            await tx.message.create({
              data: {
                id: userMessageId,
                conversationId,
                sequence: firstSequence,
                role: "USER",
                content: input.text,
              },
            });
          if (!target && input.attachmentIds?.length) {
            const attachments = await selectedImages(
              tx,
              input.ownerId,
              input.attachmentIds,
              input.fork?.messageId,
            );
            await tx.messageImage.createMany({
              data: attachments.map(({ id }, position) => ({
                attachmentId: id,
                ownerId: input.ownerId,
                conversationId,
                messageId: userMessageId,
                position,
              })),
            });
            await tx.imageAttachment.updateMany({
              where: {
                ownerId: input.ownerId,
                id: { in: attachments.map((image) => image.id) },
              },
              data: { expiresAt: null },
            });
          }
          await tx.message.create({
            data: {
              id: assistantMessageId,
              conversationId,
              sequence: firstSequence + messageCount - 1,
              role: "ASSISTANT",
              content: "",
            },
          });
          await tx.generationRun.create({
            data: {
              id: input.runId,
              ownerId: input.ownerId,
              conversationId,
              userMessageId,
              assistantMessageId,
              modelId: input.modelId,
              reasoningEffort: input.reasoningEffort,
              idempotencyKey: input.key,
              requestHash: input.requestHash,
            },
          });
          await this.requestPersistence?.reserve(tx, input.runId);
          return { conversationId, userMessageId, assistantMessageId };
        },
        {
          isolationLevel: "ReadCommitted",
          ...this.requestPersistence?.transaction,
        },
      );
    } catch (error: unknown) {
      if (error instanceof GenerationError || error instanceof PersistenceError)
        throw error;
      if (
        error instanceof Error &&
        "code" in error &&
        typeof error.code === "string"
      ) {
        if (error.code === "P2002" || error.code === "P2034")
          throw new PersistenceError("CONFLICT");
        if (error.code === "P2025") throw new PersistenceError("NOT_FOUND");
      }
      throw new PersistenceError("UNAVAILABLE");
    }
  }

  async markRunning(runId: string): Promise<void> {
    const result = await this.client.$transaction(async (tx) => {
      await this.fence?.(tx);
      const updated = await tx.generationRun.updateMany({
        where: { id: runId, status: "PENDING" },
        data: { status: "RUNNING", startedAt: new Date() },
      });
      await this.requestPersistence?.verifyWrite(tx);
      return (
        updated.count === 1 ||
        (this.requestPersistence !== undefined &&
          (await tx.generationRun.count({
            where: { id: runId, status: "CANCELLING" },
          })) === 1)
      );
    }, this.requestPersistence?.transaction);
    if (!result) throw new Error("RUN_NOT_PENDING");
  }

  async finish(record: TerminalRecord): Promise<boolean | "CANCELLED"> {
    return this.client.$transaction(async (tx) => {
      await this.fence?.(tx);
      const run = await tx.generationRun.findUnique({
        where: { id: record.runId },
        select: { assistantMessageId: true, conversationId: true },
      });
      if (!run) return false;
      const status = this.requestPersistence
        ? await this.requestPersistence.settle(tx, record)
        : record.status;
      const updated = await tx.generationRun.updateMany({
        where: { id: record.runId, status: { in: [...active] } },
        data: {
          status,
          finishedAt: new Date(),
          safeErrorCode:
            status === "CANCELLED" ? null : (record.safeErrorCode ?? null),
          totalDurationMs: record.totalDurationMs,
          ...measuredFields(record),
        },
      });
      if (updated.count !== 1) {
        if (this.requestPersistence) throw new PersistenceError("UNAVAILABLE");
        return false;
      }
      await tx.message.update({
        where: { id: run.assistantMessageId },
        data: { content: record.content },
      });
      await tx.conversation.update({
        where: { id: run.conversationId },
        data: { lastActivityAt: new Date() },
      });
      await this.requestPersistence?.verifyWrite(tx);
      return status !== record.status && status === "CANCELLED"
        ? "CANCELLED"
        : true;
    }, this.requestPersistence?.transaction);
  }

  async recoverInterrupted(ownerId: string, limit: number): Promise<number> {
    const runs = await this.client.generationRun.findMany({
      where: { ownerId, status: { in: [...active] } },
      orderBy: { acceptedAt: "asc" },
      take: limit,
      select: { id: true },
    });
    if (!runs.length) return 0;
    const result = await this.client.generationRun.updateMany({
      where: {
        ownerId,
        id: { in: runs.map((run) => run.id) },
        status: { in: [...active] },
      },
      data: {
        status: "INTERRUPTED",
        finishedAt: new Date(),
        safeErrorCode: "PROCESS_INTERRUPTED",
      },
    });
    return result.count;
  }

  async close(): Promise<void> {
    await this.client.$disconnect();
  }
}
