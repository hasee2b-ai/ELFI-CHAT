import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GenerationEngine } from "../../generation/application/generation-engine.js";
import { parseGenerationLimits } from "../../generation/application/validation.js";
import { LocalAdmission } from "../../generation/infrastructure/local-admission.js";
import { createLocalInferenceServer } from "../../generation/presentation/local-server.js";
import { PersistentGeneration } from "../application/persistent-generation.js";
import { PrismaConversationRepository } from "./prisma-conversation-repository.js";

const databaseUrl = process.env.TEST_DATABASE_URL ?? "";

describe.skipIf(!databaseUrl)(
  "protected local conversation HTTP with PostgreSQL",
  () => {
    it("requires a session, persists a fixture stream, and retrieves only owned history", async () => {
      const repository = new PrismaConversationRepository(databaseUrl);
      const ownerId = randomUUID();
      const otherOwner = randomUUID();
      await repository.ensureLocalPrincipal(ownerId);
      await repository.ensureLocalPrincipal(otherOwner);
      const limits = parseGenerationLimits({ maxConcurrent: 1 });
      let providerCalls = 0;
      const engine = new GenerationEngine(
        {
          id: "fixture",
          async *stream(input) {
            providerCalls++;
            expect(input.reasoningEffort).toBe("low");
            yield { type: "progress" };
            yield { type: "text_delta", text: "Stored fixture answer" };
            yield { type: "usage", inputTokens: 5 };
          },
        },
        {
          get: (modelId) =>
            modelId === "fixture-model"
              ? {
                  streaming: true,
                  inputModalities: ["text"],
                  thinking: {
                    kind: "effort",
                    values: ["low", "high"],
                    default: "high",
                  },
                }
              : undefined,
        },
        new LocalAdmission(limits),
        limits,
      );
      const server = createLocalInferenceServer({
        accessSecret: "fixture-access-secret-with-more-than-32-characters",
        webOrigin: "http://127.0.0.1:3000",
        principalId: ownerId,
        repository,
        generation: new PersistentGeneration(repository, engine, limits),
        accessReady: () => true,
        limits,
        publicModel: {
          id: "fixture-model",
          name: "Fixture model",
          preview: false,
          thinking: {
            kind: "effort",
            values: ["low", "high"],
            default: "high",
          },
        },
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Test server did not bind");
      const base = `http://127.0.0.1:${address.port}`;
      const headers = { Origin: "http://127.0.0.1:3000", "X-Elfi-Local": "1" };
      try {
        expect(
          (await fetch(`${base}/local/conversations`, { headers })).status,
        ).toBe(401);
        const unlocked = await fetch(`${base}/local/session`, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            secret: "fixture-access-secret-with-more-than-32-characters",
          }),
        });
        expect(unlocked.status).toBe(204);
        const cookie = unlocked.headers.get("set-cookie")?.split(";")[0];
        if (!cookie) throw new Error("Missing fixture cookie");
        const authorized = { ...headers, Cookie: cookie };
        const run = await fetch(`${base}/local/runs`, {
          method: "POST",
          headers: {
            ...authorized,
            "Content-Type": "application/json",
            "Idempotency-Key": randomUUID(),
          },
          body: JSON.stringify({
            modelId: "fixture-model",
            text: "Stored fixture question",
            reasoningEffort: "low",
          }),
        });
        expect(run.status).toBe(200);
        const stream = await run.text();
        expect(stream).toContain("event: run.completed");
        expect(stream).toContain("Stored fixture answer");
        expect(stream).not.toContain("progress");
        expect(providerCalls).toBe(1);
        const listed = await fetch(`${base}/local/conversations`, {
          headers: authorized,
        });
        expect(listed.status).toBe(200);
        const list: unknown = await listed.json();
        if (
          !isRecord(list) ||
          !Array.isArray(list.items) ||
          !isRecord(list.items[0]) ||
          typeof list.items[0].id !== "string"
        )
          throw new Error("Invalid fixture list");
        const conversationId = list.items[0].id;
        const detail = await fetch(
          `${base}/local/conversations/${conversationId}`,
          { headers: authorized },
        );
        expect(detail.status).toBe(200);
        const data: unknown = await detail.json();
        expect(data).toMatchObject({
          messages: [
            { role: "user", content: "Stored fixture question" },
            {
              role: "assistant",
              content: "Stored fixture answer",
              status: "completed",
              reasoningEffort: "low",
              usage: { inputTokens: 5 },
            },
          ],
        });
        expect(await repository.get(otherOwner, conversationId, 20)).toBeNull();
        expect(
          (
            await fetch(`${base}/local/conversations/${randomUUID()}`, {
              headers: authorized,
            })
          ).status,
        ).toBe(404);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await repository.close();
      }
    });
  },
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
