import { pathToFileURL } from "node:url";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import {
  checkNewPassword,
  passwordInput,
} from "../dist/modules/auth/application/policy.js";
import {
  authenticatedRealm,
  hostedSyntheticDatabase,
  requestRealmEpoch,
} from "../dist/modules/auth/infrastructure/execution-mode.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";
import { provisioningDiagnostic } from "./hosted-synthetic-provisioning.mjs";

const tester = "tester@elfi.invalid";
const transactionLimits = { maxWait: 2000, timeout: 5000 };
const stages = [
  "configuration",
  "connection-probe",
  "snapshot-start",
  "snapshot-read-only",
  "database-identity",
  "runtime-scope",
  "coordinator-state",
  "account-state",
  "password-hash",
  "credential-verify",
  "rotation-start",
  "account-update",
  "session-revocation",
  "transaction-commit",
  "disconnect",
];

export function rotationSettings(input, args, env) {
  const mode = args[0] ?? "--preflight";
  if (
    args.length > 1 ||
    !["--preflight", "--rotate", "--reconcile"].includes(mode) ||
    input?.account !== tester ||
    env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
    Object.keys(env).some((key) => /^SENSENOVA_/i.test(key))
  )
    throw new Error("Invalid synthetic operator settings");
  const database = hostedSyntheticDatabase(input.url);
  if (database !== input.database || new URL(input.url).hostname !== input.host)
    throw new Error("Synthetic target mismatch");
  const rotate = mode === "--rotate";
  const reconcile = mode === "--reconcile";
  if (rotate || reconcile) {
    const password = input.password;
    if (
      (rotate && input.confirmation !== `${database} ${tester}`) ||
      typeof password !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(password) ||
      Buffer.from(password, "base64url").toString("base64url") !== password
    )
      throw new Error("Invalid rotation confirmation or password format");
    if (rotate) checkNewPassword(passwordInput(password), tester);
  }
  return {
    database,
    url: input.url,
    password: rotate || reconcile ? input.password : undefined,
    reconcile,
  };
}

export function rotationDiagnostic(stage, error, elapsedMs) {
  const fault = stages.includes(stage) ? stage : "configuration";
  const { prismaCode, sqlstate, driverCategory } = provisioningDiagnostic(
    fault,
    error,
    elapsedMs,
  );
  const detail = error instanceof Error ? error.message : "";
  const transactionReason =
    prismaCode !== "P2028"
      ? undefined
      : detail.endsWith("Unable to start a transaction in the given time.")
        ? "acquisition-timeout"
        : /cannot be executed on an expired transaction\./.test(detail)
          ? "lifetime-expired"
          : undefined;
  return {
    status: "failed",
    stage: fault,
    ...(prismaCode ? { prismaCode } : {}),
    ...(sqlstate ? { sqlstate } : {}),
    ...(driverCategory ? { driverCategory } : {}),
    ...(transactionReason ? { transactionReason } : {}),
    elapsedMs: Number.isFinite(elapsedMs)
      ? Math.max(0, Math.round(elapsedMs))
      : 0,
  };
}

async function inspectTarget(tx, database, mark) {
  mark("database-identity");
  const [identity] = await tx.$queryRaw`
    SELECT current_database()::text AS name, current_user::text AS role
  `;
  if (identity?.name !== database || identity.role !== "elfi_synthetic_runtime")
    throw new Error("Unexpected synthetic database identity");

  mark("runtime-scope");
  const [scope] = await tx.$queryRaw`
    SELECT r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole
      OR r.rolreplication OR r.rolbypassrls) AND r.oid <> d.datdba AND
      NOT EXISTS (SELECT 1 FROM pg_roles AS elevated
        WHERE elevated.rolname IN ('neon_admin', 'neon_superuser') AND pg_has_role(elevated.oid, 'MEMBER')) AND
      has_schema_privilege('public', 'USAGE') AND NOT has_schema_privilege('public', 'CREATE') AND
      to_regclass('public."_prisma_migrations"') IS NOT NULL AND
      NOT has_table_privilege('public."_prisma_migrations"',
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') AND
      NOT has_any_column_privilege('public."_prisma_migrations"', 'SELECT, INSERT, UPDATE, REFERENCES') AND
      NOT has_any_column_privilege('public."UserAccount"', 'INSERT') AND
      NOT has_any_column_privilege('public."Principal"', 'INSERT') AS limited,
      has_column_privilege('public."UserAccount"', 'passwordHash', 'UPDATE') AND
      has_column_privilege('public."AuthSession"', 'revokedAt', 'UPDATE') AS "canRotate",
      (SELECT ARRAY(SELECT relation || ':' || privilege
        FROM (VALUES
          ('public."AuthThrottleBucket"', 'SELECT'), ('public."AuthThrottleBucket"', 'INSERT'),
          ('public."AuthThrottleBucket"', 'UPDATE'), ('public."AuthThrottleBucket"', 'DELETE'),
          ('public."UserAccount"', 'SELECT'), ('public."Principal"', 'SELECT'),
          ('public."AuthSession"', 'SELECT'), ('public."AuthSession"', 'INSERT'),
          ('public."AuthSession"', 'UPDATE')
        ) AS required(relation, privilege)
        WHERE NOT has_table_privilege(relation, privilege))) AS "missingLoginPrivileges"
    FROM pg_roles AS r CROSS JOIN pg_database AS d
    WHERE r.rolname = current_user AND d.datname = current_database()
  `;
  if (!scope?.limited) throw new Error("Unexpected synthetic role grants");

  mark("coordinator-state");
  const [seal] = await tx.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM pg_trigger
      WHERE tgrelid = 'public."GenerationCoordinator"'::regclass
        AND tgname = 'GenerationCoordinator_protect_request_realm'
        AND tgenabled IN ('O', 'A')) AS enabled
  `;
  const realm = await tx.generationCoordinator.findUnique({
    where: { realm: authenticatedRealm },
    select: { epoch: true },
  });
  if (!seal?.enabled || realm?.epoch !== requestRealmEpoch)
    throw new Error("Expected sealed execution coordinator");
  return scope;
}

async function inspectAccount(tx, mark, includeHash) {
  mark("account-state");
  const account = await tx.userAccount.findUnique({
    where: { emailNormalized: tester },
    select: {
      id: true,
      principalId: true,
      principalKind: true,
      generationEnabled: true,
      disabledAt: true,
      passwordHash: includeHash,
    },
  });
  if (
    account?.principalKind !== "AUTHENTICATED_USER" ||
    !account.generationEnabled ||
    account.disabledAt ||
    (await tx.userAccount.count()) !== 1 ||
    (await tx.principal.count()) !== 1
  )
    throw new Error("Unexpected synthetic account state");
  return account;
}

export async function rotateHostedTester(
  client,
  { database, password, reconcile = false },
  mark,
) {
  // Complete lazy connection establishment under the driver's existing budget
  // before starting Prisma's separate, shorter transaction-acquisition timer.
  mark("connection-probe");
  await client.$queryRaw`SELECT 1`;
  mark("snapshot-start");
  const snapshot = await client.$transaction(
    async (tx) => {
      mark("snapshot-read-only");
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const scope = await inspectTarget(tx, database, mark);
      const account = await inspectAccount(tx, mark, password !== undefined);
      const unrevokedSessions = reconcile
        ? await tx.authSession.count({
            where: { userId: account.id, revokedAt: null },
          })
        : undefined;
      return { scope, account, unrevokedSessions };
    },
    { ...transactionLimits, isolationLevel: "RepeatableRead" },
  );
  if (reconcile) {
    mark("credential-verify");
    return {
      status: "reconciled",
      credentialMatches: await new PasswordHasher().verify(
        snapshot.account.passwordHash,
        password,
      ),
      unrevokedSessions: snapshot.unrevokedSessions,
    };
  }
  if (!password)
    return {
      status: "preflight",
      coordinator: "sealed",
      account: "expected",
      canRotate: snapshot.scope.canRotate,
      loginPrivileges: snapshot.scope.missingLoginPrivileges.length === 0,
      missingLoginPrivileges: snapshot.scope.missingLoginPrivileges,
    };
  mark("runtime-scope");
  if (!snapshot.scope.canRotate || snapshot.scope.missingLoginPrivileges.length)
    throw new Error("Expected synthetic role grants unavailable");

  mark("password-hash");
  const hasher = new PasswordHasher();
  if (await hasher.verify(snapshot.account.passwordHash, password))
    throw new Error("Replacement must differ from stored credential");
  const passwordHash = await hasher.hash(password);

  mark("rotation-start");
  return client.$transaction(
    async (tx) => {
      const scope = await inspectTarget(tx, database, mark);
      if (!scope.canRotate || scope.missingLoginPrivileges.length)
        throw new Error("Expected synthetic role grants unavailable");
      mark("account-state");
      // Match the account lock used by session issuance before touching sessions.
      await tx.$queryRaw`SELECT id FROM public."UserAccount" WHERE id = ${snapshot.account.id}::uuid FOR UPDATE`;
      const account = await inspectAccount(tx, mark, true);
      if (
        account.id !== snapshot.account.id ||
        account.principalId !== snapshot.account.principalId ||
        account.passwordHash !== snapshot.account.passwordHash
      )
        throw new Error("Synthetic account changed after preflight");
      mark("account-update");
      await tx.userAccount.update({
        where: { id: account.id },
        data: { passwordHash },
        select: { id: true },
      });
      mark("session-revocation");
      const revoked = await tx.$executeRaw`
      UPDATE public."AuthSession" SET "revokedAt" = statement_timestamp()
      WHERE "userId" = ${account.id}::uuid AND "revokedAt" IS NULL
    `;
      mark("transaction-commit");
      return { status: "rotated", sessionsRevoked: revoked };
    },
    { ...transactionLimits, isolationLevel: "Serializable" },
  );
}

async function main() {
  let client;
  let stage = "configuration";
  let start = performance.now();
  const mark = (next) => {
    stage = next;
    start = performance.now();
  };
  try {
    let wire = "";
    for await (const chunk of process.stdin) {
      if (wire.length + chunk.length > 8192) throw new Error("Input too large");
      wire += chunk.toString();
    }
    const settings = rotationSettings(
      JSON.parse(wire),
      process.argv.slice(2),
      process.env,
    );
    wire = "";
    mark("connection-probe");
    client = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: settings.url,
        max: 1,
        connectionTimeoutMillis: 5000,
        query_timeout: 5000,
      }),
    });
    const result = await rotateHostedTester(client, settings, mark);
    // Report a committed rotation even if disconnect later fails.
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(
      JSON.stringify(
        rotationDiagnostic(stage, error, performance.now() - start),
      ),
    );
    process.exitCode = 1;
  } finally {
    if (client) {
      mark("disconnect");
      try {
        await client.$disconnect();
      } catch (error) {
        console.error(
          JSON.stringify(
            rotationDiagnostic(stage, error, performance.now() - start),
          ),
        );
        process.exitCode = 1;
      }
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await main();
