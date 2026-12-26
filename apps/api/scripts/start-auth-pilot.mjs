import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { bootstrap } from "../dist/bootstrap.js";
import { configuredExecution } from "../dist/modules/auth/infrastructure/auth-config.js";
import { authGenerationPolicy } from "../dist/modules/auth/infrastructure/auth-generation-policy.js";
import { SENSENOVA_CHAT_ENDPOINTS } from "../dist/modules/generation/infrastructure/sensenova-adapter.js";
import {
  countAuthenticatedAdmissions,
  rollingAdmissions,
} from "../dist/modules/conversations/infrastructure/generation-admissions.js";

class PilotSetupError extends Error {}

async function main() {
  const mode = process.argv[2];
  const selector = process.env.ELFI_AUTH_PILOT_ACCOUNT?.trim();
  if (!selector || !["--check", "--grant", "--start"].includes(mode))
    throw new PilotSetupError(
      "Set ELFI_AUTH_PILOT_ACCOUNT and choose --check, --grant, or --start.",
    );
  const database = parseEnv(
    readFileSync(new URL("../.env", import.meta.url), "utf8"),
  ).DATABASE_URL;
  const url = database && new URL(database);
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.pathname.slice(1) ||
    /^\/elfi_phase07_test_/.test(url.pathname)
  )
    throw new PilotSetupError(
      "The pilot requires the existing loopback developer database.",
    );
  const { SENSENOVA_API_KEY, SENSENOVA_MODEL, SENSENOVA_REGION } = parseEnv(
    readFileSync(new URL("../.env.local-inference", import.meta.url), "utf8"),
  );
  if (
    SENSENOVA_REGION !== "international" ||
    SENSENOVA_MODEL !== "sensenova-6.8-flash-lite" ||
    !SENSENOVA_API_KEY?.trim() ||
    SENSENOVA_API_KEY.startsWith("replace-")
  )
    throw new PilotSetupError(
      "The existing international Flash-Lite provider configuration is required.",
    );
  if (process.env.NODE_ENV === "production")
    throw new PilotSetupError(
      "The development pilot cannot run in production.",
    );
  const defaultDailyCeiling = 5;
  const values = {
    ...process.env,
    DATABASE_URL: database,
    NODE_ENV: "development",
    HOST: "127.0.0.1",
    PORT: "4000",
    WEB_ORIGIN: "http://127.0.0.1:3000",
    ELFI_AUTH_ENABLED: "true",
    ELFI_AUTH_HTTP_LOOPBACK: "true",
    ELFI_AUTH_REGISTRATION: "false",
    ELFI_AUTH_DAILY_CEILING: String(defaultDailyCeiling),
    SENSENOVA_API_KEY,
    SENSENOVA_REGION,
    SENSENOVA_MODEL,
  };
  const { limits, outputTokens } = authGenerationPolicy(values);
  const execution = configuredExecution(values, true);
  if (mode === "--start" && !execution)
    throw new PilotSetupError(
      "Set ELFI_AUTH_PAID_INFERENCE=true explicitly before starting the pilot.",
    );

  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: database }),
  });
  let account;
  let usedToday;
  let usedRolling;
  try {
    const target =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        selector,
      )
        ? { id: selector }
        : { emailNormalized: selector.toLowerCase() };
    account = await client.$transaction(async (tx) => {
      if (mode === "--grant")
        await tx.$executeRaw`LOCK TABLE "UserAccount" IN SHARE ROW EXCLUSIVE MODE`;
      const found = await tx.userAccount.findUnique({
        where: target,
        select: {
          id: true,
          principalId: true,
          disabledAt: true,
          generationEnabled: true,
        },
      });
      if (!found || found.disabledAt)
        throw new PilotSetupError(
          "The selected account is missing or disabled.",
        );
      const other = await tx.userAccount.count({
        where: {
          id: { not: found.id },
          generationEnabled: true,
          disabledAt: null,
        },
      });
      if (other > 0)
        throw new PilotSetupError(
          "Another active account already has inference access. No entitlement was changed.",
        );
      if (mode === "--grant" && !found.generationEnabled) {
        await tx.userAccount.update({
          where: { id: found.id },
          data: { generationEnabled: true },
        });
        return { ...found, generationEnabled: true };
      }
      return found;
    });
    if (mode === "--start" && !account.generationEnabled)
      throw new PilotSetupError(
        "Grant the selected account's database entitlement before starting.",
      );
    const utcDay = new Date();
    utcDay.setUTCHours(0, 0, 0, 0);
    usedToday = await countAuthenticatedAdmissions(client, utcDay);
    if (!execution?.disableRollingQuota)
      usedRolling = (
        await rollingAdmissions(
          client,
          account.principalId,
          new Date(Date.now() - limits.quotaWindowMs),
        )
      ).length;
  } finally {
    await client.$disconnect();
  }
  console.log(
    JSON.stringify({
      mode,
      models: execution?.publicModels.map((item) => item.id) ?? [
        SENSENOVA_MODEL,
      ],
      generationDeadlines: {
        stallTimeoutMs: limits.stallTimeoutMs,
        overallTimeoutMs: limits.overallTimeoutMs,
      },
      outputTokens,
      region: SENSENOVA_REGION,
      endpoint: SENSENOVA_CHAT_ENDPOINTS.international,
      selectedAccountEntitled: account.generationEnabled,
      otherActiveEntitlements: 0,
      dailyCeiling: execution?.dailyLimit === null ? null : defaultDailyCeiling,
      usedToday,
      rollingUsed: usedRolling,
      rollingCeiling: execution?.disableRollingQuota
        ? null
        : limits.maxRequestsPerWindow,
      ...(execution?.dailyLimit === null
        ? {}
        : { remainingToday: Math.max(0, defaultDailyCeiling - usedToday) }),
    }),
  );
  if (mode !== "--start" || !execution) return;
  Object.assign(process.env, {
    DATABASE_URL: values.DATABASE_URL,
    NODE_ENV: values.NODE_ENV,
    HOST: values.HOST,
    PORT: values.PORT,
    WEB_ORIGIN: values.WEB_ORIGIN,
    ELFI_AUTH_ENABLED: values.ELFI_AUTH_ENABLED,
    ELFI_AUTH_HTTP_LOOPBACK: values.ELFI_AUTH_HTTP_LOOPBACK,
    ELFI_AUTH_REGISTRATION: values.ELFI_AUTH_REGISTRATION,
    // Bootstrap validates output budgets against the configured provider region.
    SENSENOVA_REGION: values.SENSENOVA_REGION,
  });
  await bootstrap({ ...execution, allowedPrincipalId: account.principalId });
  console.log("Authenticated pilot listening on http://127.0.0.1:4000");
}

main().catch((error) => {
  console.error(
    error instanceof PilotSetupError
      ? error.message
      : "Authenticated pilot setup failed.",
  );
  process.exitCode = 1;
});
