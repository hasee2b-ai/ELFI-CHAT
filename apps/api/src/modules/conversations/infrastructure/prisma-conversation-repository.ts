import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/index.js";
import type { Prisma } from "../../../generated/prisma/index.js";
import { GenerationError } from "../../generation/application/generation-error.js";
import { PersistenceError } from "../application/contracts.js";
import type {
  AcceptedRun,
  ConversationRepository,
  ConversationSummary,
  StoredMessage,
  TerminalRecord,
} from "../application/contracts.js";
import type { GenerationMessage } from "../../generation/application/contracts.js";

const active = ["PENDING", "RUNNING", "CANCELLING"] as const;

function summary(value: {
  id: string;
  title: string;
  lastActivityAt: Date;
}): ConversationSummary {
  return {
    id: value.id,
    title: value.title,
    lastActivityAt: value.lastActivityAt.toISOString(),
  };
}

function titleFrom(text: string): string {
  return Array.from(text.trim().replace(/\s+/g, " ")).slice(0, 120).join("");
}

function encodeCursor(value: { id: string; lastActivityAt: Date }): string {
  return Buffer.from(
    JSON.stringify([value.lastActivityAt.toISOString(), value.id]),
  ).toString("base64url");
}

function decodeCursor(value: string): { date: Date; id: string } | null {
  try {
    if (value.length > 160 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
    const decoded: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (
      !Array.isArray(decoded) ||
      decoded.length !== 2 ||
      typeof decoded[0] !== "string" ||
      typeof decoded[1] !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(decoded[1])
    )
      return null;
    const date = new Date(decoded[0]);
    return Number.isNaN(date.getTime()) ? null : { date, id: decoded[1] };
  } catch {
    return null;
  }
}

export class PrismaConversationRepository implements ConversationRepository {
  private readonly client: PrismaClient;

  constructor(
    database: string | PrismaClient,
    private readonly fence?: (
      tx: Prisma.TransactionClient,
      acceptingOwner?: string,
    ) => Promise<void>,
  ) {
    this.client =
      typeof database === "string"
        ? new PrismaClient({
            adapter: new PrismaPg({ connectionString: database, max: 5 }),
          })
        : database;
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
  ): Promise<{ items: ConversationSummary[]; nextCursor?: string }> {
    const decoded = cursor ? decodeCursor(cursor) : undefined;
    if (cursor && !decoded) throw new PersistenceError("CONFLICT");
    const rows = await this.client.conversation.findMany({
      where: {
        ownerId,
        ...(decoded
          ? {
              OR: [
                { lastActivityAt: { lt: decoded.date } },
                { lastActivityAt: decoded.date, id: { lt: decoded.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ lastActivityAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      select: { id: true, title: true, lastActivityAt: true },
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
        };
      const run = row.assistantRun;
      const status =
        run?.status === "COMPLETED"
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
        ...(run?.safeErrorCode ? { errorCode: run.safeErrorCode } : {}),
        ...(run?.firstTextLatencyMs !== null &&
        run?.firstTextLatencyMs !== undefined
          ? { firstTextLatencyMs: run.firstTextLatencyMs }
          : {}),
        ...(run?.reasoningEffort
          ? { reasoningEffort: run.reasoningEffort }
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
  ): Promise<GenerationMessage[] | null> {
    const conversation = await this.client.conversation.findFirst({
      where: { id: conversationId, ownerId },
      select: { id: true },
    });
    if (!conversation) return null;
    const runs = await this.client.generationRun.findMany({
      where: {
        conversationId,
        ownerId,
        status: "COMPLETED",
        assistantMessage: { content: { not: "" } },
      },
      orderBy: { userMessage: { sequence: "asc" } },
      take: Math.floor(maxMessages / 2) + 1,
      include: {
        userMessage: { select: { content: true } },
        assistantMessage: { select: { content: true } },
      },
    });
    if (runs.length * 2 + 1 > maxMessages)
      throw new PersistenceError("CONTEXT_LIMIT");
    return runs.flatMap((run): GenerationMessage[] => [
      { role: "user", content: run.userMessage.content },
      { role: "assistant", content: run.assistantMessage.content },
    ]);
  }

  async findIdempotency(
    ownerId: string,
    key: string,
  ): Promise<{ requestHash: string } | null> {
    return this.client.generationRun.findUnique({
      where: { ownerId_idempotencyKey: { ownerId, idempotencyKey: key } },
      select: { requestHash: true },
    });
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
  }): Promise<AcceptedRun> {
    try {
      return await this.client.$transaction(
        async (tx) => {
          await this.fence?.(tx, input.ownerId);
          const conversationId = input.conversationId ?? randomUUID();
          let firstSequence: number;
          if (input.conversationId) {
            const updated = await tx.conversation.update({
              where: {
                id_ownerId: { id: conversationId, ownerId: input.ownerId },
              },
              data: {
                nextMessageSequence: { increment: 2 },
                lastActivityAt: new Date(),
              },
              select: { nextMessageSequence: true },
            });
            firstSequence = updated.nextMessageSequence - 2;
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
          }
          const userMessageId = randomUUID();
          const assistantMessageId = randomUUID();
          await tx.message.create({
            data: {
              id: userMessageId,
              conversationId,
              sequence: firstSequence,
              role: "USER",
              content: input.text,
            },
          });
          await tx.message.create({
            data: {
              id: assistantMessageId,
              conversationId,
              sequence: firstSequence + 1,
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
          return { conversationId, userMessageId, assistantMessageId };
        },
        { isolationLevel: this.fence ? "ReadCommitted" : "Serializable" },
      );
    } catch (error: unknown) {
      if (error instanceof GenerationError) throw error;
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
      return tx.generationRun.updateMany({
        where: { id: runId, status: "PENDING" },
        data: { status: "RUNNING", startedAt: new Date() },
      });
    });
    if (result.count !== 1) throw new Error("RUN_NOT_PENDING");
  }

  async finish(record: TerminalRecord): Promise<boolean> {
    return this.client.$transaction(async (tx) => {
      await this.fence?.(tx);
      const run = await tx.generationRun.findUnique({
        where: { id: record.runId },
        select: { assistantMessageId: true, conversationId: true },
      });
      if (!run) return false;
      const updated = await tx.generationRun.updateMany({
        where: { id: record.runId, status: { in: [...active] } },
        data: {
          status: record.status,
          finishedAt: new Date(),
          safeErrorCode: record.safeErrorCode ?? null,
          firstTextLatencyMs: record.firstTextLatencyMs ?? null,
          totalDurationMs: record.totalDurationMs,
          inputTokens: record.usage?.inputTokens ?? null,
          outputTokens: record.usage?.outputTokens ?? null,
          totalTokens: record.usage?.totalTokens ?? null,
        },
      });
      if (updated.count !== 1) return false;
      await tx.message.update({
        where: { id: run.assistantMessageId },
        data: { content: record.content },
      });
      await tx.conversation.update({
        where: { id: run.conversationId },
        data: { lastActivityAt: new Date() },
      });
      return true;
    });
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
