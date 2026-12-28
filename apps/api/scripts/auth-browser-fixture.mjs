import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { bootstrap } from "../dist/bootstrap.js";
import { PrismaAuthRepository } from "../dist/modules/auth/infrastructure/prisma-auth-repository.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";
import { createSenseNovaCatalog } from "../dist/modules/generation/infrastructure/sensenova-catalog.js";
import { GenerationError } from "../dist/modules/generation/application/generation-error.js";
import { PrismaConversationRepository } from "../dist/modules/conversations/infrastructure/prisma-conversation-repository.js";

const database = process.env.TEST_DATABASE_URL;
const url = database && new URL(database);
if (
  !database ||
  database !== process.env.DATABASE_URL ||
  !url ||
  !["127.0.0.1", "localhost"].includes(url.hostname) ||
  !/^\/elfi_phase07_test_[a-f0-9]{12}$/.test(url.pathname)
)
  throw new Error(
    "Authentication browser fixture requires a disposable database",
  );
if (process.env.ELFI_AUTH_PAID_INFERENCE !== "false")
  throw new Error(
    "Authentication browser fixture requires paid inference to be disabled",
  );

const fixturePassword = "a fixture only memorable phrase";
const email = "streaming@example.test";
const client = new PrismaClient({
  adapter: new PrismaPg({ connectionString: database }),
});
try {
  for (const entitledEmail of [
    email,
    "modeling@example.test",
    "multimodal@example.test",
  ]) {
    await new PrismaAuthRepository(client).register(
      entitledEmail,
      await new PasswordHasher().hash(fixturePassword),
    );
    await client.userAccount.update({
      where: { emailNormalized: entitledEmail },
      data: { generationEnabled: true },
    });
  }
  const managementEmail = "management@example.test";
  await new PrismaAuthRepository(client).register(
    managementEmail,
    await new PasswordHasher().hash(fixturePassword),
  );
  const account = await client.userAccount.findUniqueOrThrow({
    where: { emailNormalized: managementEmail },
  });
  const conversations = new PrismaConversationRepository(client);
  for (const text of [
    "Fixture title to manage",
    "Fixture conversation to keep",
    "Fixture inactive conversation",
  ]) {
    const runId = randomUUID();
    await conversations.accept({
      ownerId: account.principalId,
      modelId: "fixture",
      text,
      key: randomUUID(),
      requestHash: "1".repeat(64),
      runId,
    });
    await conversations.finish({
      runId,
      status: "COMPLETED",
      content:
        text === "Fixture title to manage"
          ? "Saved management reply.\n\nCafé notes.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```js\nconst x = 1;\n```"
          : "Saved management reply.",
      totalDurationMs: 2,
    });
  }
  const forkEmail = "forking@example.test";
  await new PrismaAuthRepository(client).register(
    forkEmail,
    await new PasswordHasher().hash(fixturePassword),
  );
  const forkAccount = await client.userAccount.update({
    where: { emailNormalized: forkEmail },
    data: { generationEnabled: true },
  });
  let conversationId;
  for (const [text, content] of [
    ["Historical fork prompt", "Canonical historical answer"],
    ["Original edit target", "Answer attached to original edit target"],
    ["Later source question", "Answer after the edited position"],
  ]) {
    const runId = randomUUID();
    const accepted = await conversations.accept({
      ownerId: forkAccount.principalId,
      conversationId,
      modelId: "fixture",
      text,
      key: randomUUID(),
      requestHash: "3".repeat(64),
      runId,
      reasoningEffort: "high",
    });
    conversationId = accepted.conversationId;
    await conversations.finish({
      runId,
      status: "COMPLETED",
      content,
      totalDurationMs: 2,
    });
  }
  // Imported history predates today's fixture admissions.
  await client.$executeRaw`
    UPDATE "GenerationRun"
    SET "acceptedAt" = "acceptedAt" - INTERVAL '1 day',
        "startedAt" = "startedAt" - INTERVAL '1 day',
        "finishedAt" = "finishedAt" - INTERVAL '1 day'
  `;
} finally {
  await client.$disconnect();
}

const model = createSenseNovaCatalog(
  "sensenova-6.8-flash-lite",
  "international",
  true,
  true,
);
const provider = {
  id: "browser-fixture",
  async *stream({ signal, modelId, messages, reasoningEffort }) {
    const prompt = messages.at(-1)?.content;
    if (
      prompt === "Model fixture first" ||
      prompt === "Model fixture follow-up"
    ) {
      yield { type: "text_delta", text: `Fixture answer from ${modelId}.` };
      if (modelId === "sensenova-6.9-flash")
        yield {
          type: "usage",
          inputTokens: 11,
          outputTokens: 9,
          totalTokens: 20,
          reasoningTokens: 4,
          cachedTokens: 3,
        };
      return;
    }
    if (prompt === "Describe the image fixture") {
      const images = messages.at(-1)?.images;
      if (images?.length !== 1 || images[0].mediaType !== "image/png")
        throw new Error("Fixture expected one validated PNG");
      // Keep the provider silent past the former Flash image inactivity limit.
      const { setTimeout: wait } = await import("node:timers/promises");
      await wait(31_500, undefined, { signal });
      yield {
        type: "text_delta",
        text: "Image fixture received. It contains a blue circle.",
      };
      return;
    }
    if (prompt === "What shape was described in the image?") {
      if (
        modelId !== "sensenova-6.9-flash" ||
        messages.some((message) => message.images?.length) ||
        !messages.some(
          (message) =>
            message.role === "assistant" &&
            message.content ===
              "Image fixture received. It contains a blue circle.",
        ) ||
        !messages.some(
          (message) =>
            message.role === "user" &&
            message.content.includes("An image from this turn is unavailable"),
        )
      )
        throw new Error("Unexpected text-only image follow-up context");
      yield {
        type: "text_delta",
        text: "The previous answer described a blue circle.",
      };
      return;
    }
    if (prompt === "Use the original image again") {
      if (
        modelId !== "sensenova-6.8-flash-lite" ||
        !messages.some(
          (message) =>
            message.content === "Describe the image fixture" &&
            message.images?.[0]?.mediaType === "image/png",
        ) ||
        !messages.some(
          (message) =>
            message.content === "The previous answer described a blue circle.",
        )
      )
        throw new Error(
          "The image and mixed-model text should both survive the switch",
        );
      yield { type: "text_delta", text: "Original image context restored." };
      return;
    }
    if (
      messages[0]?.role !== "system" ||
      !messages[0].content.includes(
        "English is your default response language.",
      )
    )
      throw new Error("Fixture expected the English-default assistant policy");
    if (prompt === "Fail the pilot fixture")
      throw new GenerationError("PROVIDER_UNAVAILABLE");
    if (prompt === "Fail edited fixture")
      throw new GenerationError("PROVIDER_UNAVAILABLE");
    if (prompt === "Hold edited fixture") {
      yield { type: "text_delta", text: "Partial edited answer." };
      if (!signal.aborted)
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve, { once: true }),
        );
      return;
    }
    if (prompt === "Edited fork prompt") {
      if (
        messages.length !== 4 ||
        messages[1]?.content !== "Historical fork prompt" ||
        messages[2]?.content !== "Canonical historical answer" ||
        reasoningEffort !== "low"
      )
        throw new Error("Unexpected fork context or reasoning effort");
      yield { type: "text_delta", text: "Fixture fork answer." };
      return;
    }
    if (prompt === "Regenerate this fixture") {
      if (
        messages.length !== 4 ||
        messages[1]?.content !== "Earlier fixture question" ||
        messages[2]?.role !== "assistant" ||
        !messages[2]?.content.includes("Fixture Markdown.")
      )
        throw new Error(
          "Fixture expected the original prompt and only previous turns",
        );
      if (reasoningEffort === "low")
        throw new GenerationError("PROVIDER_UNAVAILABLE");
      const effort = reasoningEffort ?? "missing";
      yield { type: "text_delta", text: `Attempt with ${effort} reasoning.` };
      if (reasoningEffort === "medium" && !signal.aborted)
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve, { once: true }),
        );
      return;
    }
    yield { type: "text_delta", text: "First fixture segment." };
    if (prompt === "Expire the fixture session") {
      const expiryClient = new PrismaClient({
        adapter: new PrismaPg({ connectionString: database }),
      });
      try {
        await expiryClient.authSession.updateMany({
          where: { user: { emailNormalized: email }, revokedAt: null },
          data: { idleExpiresAt: new Date(Date.now() + 1500) },
        });
      } finally {
        await expiryClient.$disconnect();
      }
    }
    if (
      prompt === "Hold the fixture stream" ||
      prompt === "Expire the fixture session"
    ) {
      if (!signal.aborted)
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve, { once: true }),
        );
      return;
    }
    yield { type: "text_delta", text: " Completed." };
    yield { type: "text_delta", text: "\n\n**Fixture Markdown.**" };
    yield { type: "usage", inputTokens: 12, outputTokens: 7, totalTokens: 19 };
  },
};
await bootstrap({ ...model, dailyLimit: 20, provider });
