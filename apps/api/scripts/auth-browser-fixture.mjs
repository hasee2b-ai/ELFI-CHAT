import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { bootstrap } from "../dist/bootstrap.js";
import { PrismaAuthRepository } from "../dist/modules/auth/infrastructure/prisma-auth-repository.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";
import { createSenseNovaCatalog } from "../dist/modules/generation/infrastructure/sensenova-catalog.js";
import { GenerationError } from "../dist/modules/generation/application/generation-error.js";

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
  await new PrismaAuthRepository(client).register(
    email,
    await new PasswordHasher().hash(fixturePassword),
  );
  await client.userAccount.update({
    where: { emailNormalized: email },
    data: { generationEnabled: true },
  });
} finally {
  await client.$disconnect();
}

const model = createSenseNovaCatalog(
  "sensenova-6.8-flash-lite",
  "international",
);
const provider = {
  id: "browser-fixture",
  async *stream({ signal, messages }) {
    const prompt = messages.at(-1)?.content;
    if (
      messages[0]?.role !== "system" ||
      !messages[0].content.includes(
        "English is your default response language.",
      )
    )
      throw new Error("Fixture expected the English-default assistant policy");
    if (prompt === "Fail the pilot fixture")
      throw new GenerationError("PROVIDER_UNAVAILABLE");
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
