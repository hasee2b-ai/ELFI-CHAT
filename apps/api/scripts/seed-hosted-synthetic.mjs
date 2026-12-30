import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { hostedSyntheticDatabase } from "../dist/modules/auth/infrastructure/execution-mode.js";
import { RequestExecutionStore } from "../dist/modules/auth/infrastructure/request-execution-store.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";

let client;
try {
  const url = process.env.ELFI_SYNTHETIC_SEED_URL ?? "";
  const name = hostedSyntheticDatabase(url);
  const password = process.env.ELFI_SYNTHETIC_TESTER_PASSWORD ?? "";
  if (
    process.env.ELFI_SYNTHETIC_CONFIRM_DATABASE !== name ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
    !/^[A-Za-z0-9_-]{43}$/.test(password) ||
    Buffer.from(password, "base64url").toString("base64url") !== password ||
    Object.keys(process.env).some((key) => /^SENSENOVA_/i.test(key))
  )
    throw new Error("Invalid synthetic fixture provisioning configuration");

  client = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url,
      max: 1,
      connectionTimeoutMillis: 5000,
    }),
  });
  await new RequestExecutionStore(client, name).initialize();
  const passwordHash = await new PasswordHasher().hash(password);
  await client.$transaction(async (tx) => {
    const principal = await tx.principal.create({
      data: { id: randomUUID(), kind: "AUTHENTICATED_USER" },
    });
    await tx.userAccount.create({
      data: {
        id: randomUUID(),
        principalId: principal.id,
        emailNormalized: "tester@elfi.invalid",
        passwordHash,
        generationEnabled: true,
      },
    });
  });
  console.log("Dedicated synthetic tester created.");
} catch {
  console.error(
    "Synthetic provisioning rejected. Check the target, credentials, migrations and whether the tester already exists.",
  );
  process.exitCode = 1;
} finally {
  await client?.$disconnect();
}
