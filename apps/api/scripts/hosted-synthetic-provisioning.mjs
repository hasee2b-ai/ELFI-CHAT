import { randomUUID } from "node:crypto";
import {
  authenticatedRealm,
  hostedSyntheticDatabase,
  HostedSyntheticTargetError,
  requestRealmEpoch,
} from "../dist/modules/auth/infrastructure/execution-mode.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";
import { RequestExecutionStore } from "../dist/modules/auth/infrastructure/request-execution-store.js";

const testerEmail = "tester@elfi.invalid";

const actions = {
  configuration:
    "Check the approved pooled target, verified TLS and fixture password format. Remove provider settings from this shell.",
  connection:
    "Check pooled DNS, TLS, the saved runtime password and Neon compute availability. Run preflight again.",
  "database-identity":
    "Confirm the database and restricted runtime login in Neon.",
  "runtime-scope":
    "Review runtime privileges against the runbook. Keep the migration ledger and schema creation denied.",
  "application-schema":
    "Ask the owner to verify the approved migrations, application tables and sealing trigger independently.",
  "coordinator-state":
    "Have the owner review the coordinator. Preserve the existing epoch and any quarantined work.",
  "account-state":
    "Review the dedicated synthetic account state before making any changes.",
  "password-hash": "Verify the local API build and its Argon2id dependency.",
  "coordinator-claim":
    "Run preflight and review the sealed realm, application grants and database contention.",
  "principal-insert":
    "Review the temporary Principal insert grant and application constraints.",
  "account-insert":
    "Review the temporary UserAccount insert grant and application constraints. Run preflight before any further write.",
  "transaction-commit":
    "The commit outcome may be uncertain. Run read-only preflight before any further write.",
  disconnect:
    "Run read-only preflight if the provisioning outcome is uncertain.",
};

const prismaCategories = {
  P1000: "database-authentication",
  P1001: "database-unreachable",
  P1002: "database-timeout",
  P1010: "database-permission",
  P1011: "tls",
  P1014: "schema",
  P1017: "connection-interrupted",
  P2002: "duplicate",
  P2003: "constraint",
  P2004: "constraint",
  P2010: "database-query",
  P2021: "schema",
  P2022: "schema",
  P2024: "pool-timeout",
  P2028: "transaction",
  P2034: "transaction-conflict",
};
const postgresCategories = {
  "08001": "database-unreachable",
  "08003": "connection-interrupted",
  "08006": "connection-interrupted",
  "28P01": "database-authentication",
  28000: "database-authentication",
  42501: "database-permission",
  "42P01": "schema",
  42703: "schema",
  23502: "constraint",
  23503: "constraint",
  23505: "duplicate",
  23514: "constraint",
  25006: "read-only",
  40001: "transaction-conflict",
  "40P01": "transaction-conflict",
  "55P03": "database-contention",
  57014: "database-timeout",
  53300: "database-capacity",
  "57P01": "connection-interrupted",
  "57P03": "database-unreachable",
  P0001: "database-rejected-operation",
};
const driverCategories = {
  ENOTFOUND: "dns",
  EAI_AGAIN: "dns",
  ECONNREFUSED: "database-unreachable",
  ECONNRESET: "connection-interrupted",
  EPIPE: "connection-interrupted",
  ETIMEDOUT: "database-timeout",
  ERR_TLS_CERT_ALTNAME_INVALID: "tls",
  CERT_HAS_EXPIRED: "tls",
  DEPTH_ZERO_SELF_SIGNED_CERT: "tls",
  SELF_SIGNED_CERT_IN_CHAIN: "tls",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "tls",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "tls",
};
const configurationActions = {
  "invalid-mode": "Choose read-only preflight or explicit provisioning.",
  "invalid-url": "Use the operator wrapper to construct the connection URL.",
  "invalid-protocol": "Use a PostgreSQL connection URL.",
  "invalid-pooled-host": "Copy the approved pooled hostname from Neon.",
  "invalid-port": "Use PostgreSQL port 5432.",
  "invalid-database": "Copy the approved dedicated synthetic database name.",
  "invalid-runtime-role": "Use the restricted synthetic runtime role.",
  "runtime-password-missing":
    "Enter the saved Neon runtime password at the masked prompt before pressing Enter.",
  "invalid-url-fragment":
    "Use the operator wrapper to encode the password privately.",
  "invalid-tls-query":
    "Keep only sslmode=verify-full in the connection URL query.",
  "database-confirmation-mismatch":
    "Confirm the exact approved synthetic database name.",
  "host-confirmation-mismatch": "Confirm the exact approved pooled hostname.",
  "tls-disabled":
    "Use a shell with normal certificate and hostname verification.",
  "provider-settings": "Use a shell without SenseNova environment settings.",
  "tester-password-format":
    "Use the saved tester password encoded as 32 bytes of unpadded base64url.",
};

class ConfigurationError extends Error {
  constructor(category) {
    super("Invalid provisioning configuration");
    this.category = category;
  }
}

function allowedCode(allowed, ...values) {
  return values.find(
    (value) => typeof value === "string" && Object.hasOwn(allowed, value),
  );
}

export function provisioningDiagnostic(stage, error, elapsedMs) {
  const fault = Object.hasOwn(actions, stage) ? stage : "configuration";
  const adapter = error?.meta?.driverAdapterError?.cause;
  const prismaCode = allowedCode(
    prismaCategories,
    error?.code,
    error?.errorCode,
  );
  const sqlstate = allowedCode(
    postgresCategories,
    error?.meta?.code,
    adapter?.originalCode,
    error?.code,
    error?.cause?.code,
  );
  const driverCode = allowedCode(
    driverCategories,
    error?.code,
    error?.cause?.code,
    adapter?.originalCode,
  );
  const configurationCategory =
    fault === "configuration"
      ? allowedCode(
          configurationActions,
          error instanceof HostedSyntheticTargetError
            ? error.reason
            : undefined,
          error instanceof ConfigurationError ? error.category : undefined,
        )
      : undefined;
  return {
    stage: fault,
    category:
      (sqlstate && postgresCategories[sqlstate]) ||
      (driverCode && driverCategories[driverCode]) ||
      (prismaCode && prismaCategories[prismaCode]) ||
      configurationCategory ||
      (error?.code === "GENERATION_UNAVAILABLE" ? "realm-unavailable" : fault),
    ...(prismaCode ? { prismaCode } : {}),
    ...(sqlstate ? { sqlstate } : {}),
    ...(driverCode ? { driverCategory: driverCategories[driverCode] } : {}),
    elapsedMs: Number.isFinite(elapsedMs)
      ? Math.max(0, Math.round(elapsedMs))
      : 0,
    nextAction: configurationCategory
      ? configurationActions[configurationCategory]
      : actions[fault],
  };
}

export function provisioningSettings(values, args) {
  if (
    args.length > 1 ||
    (args.length === 1 && !["--preflight", "--provision"].includes(args[0]))
  )
    throw new ConfigurationError("invalid-mode");
  const provision = args[0] === "--provision";
  const url = values.ELFI_SYNTHETIC_SEED_URL ?? "";
  const database = hostedSyntheticDatabase(url);
  const password = values.ELFI_SYNTHETIC_TESTER_PASSWORD ?? "";
  if (values.ELFI_SYNTHETIC_CONFIRM_DATABASE !== database)
    throw new ConfigurationError("database-confirmation-mismatch");
  if (values.ELFI_SYNTHETIC_CONFIRM_HOST !== new URL(url).hostname)
    throw new ConfigurationError("host-confirmation-mismatch");
  if (values.NODE_TLS_REJECT_UNAUTHORIZED === "0")
    throw new ConfigurationError("tls-disabled");
  if (Object.keys(values).some((key) => /^SENSENOVA_/i.test(key)))
    throw new ConfigurationError("provider-settings");
  if (
    provision &&
    (!/^[A-Za-z0-9_-]{43}$/.test(password) ||
      Buffer.from(password, "base64url").toString("base64url") !== password)
  )
    throw new ConfigurationError("tester-password-format");
  return { provision, url, database, ...(provision ? { password } : {}) };
}

async function accountState(tx) {
  const tester = await tx.userAccount.findUnique({
    where: { emailNormalized: testerEmail },
    select: { generationEnabled: true, disabledAt: true },
  });
  const accounts = await tx.userAccount.count();
  const principals = await tx.principal.count();
  if (
    tester?.generationEnabled &&
    !tester.disabledAt &&
    accounts === 1 &&
    principals === 1
  )
    return "existing";
  if (!tester && accounts === 0 && principals === 0) return "empty";
  throw new Error("Unexpected synthetic account state");
}

export async function runHostedProvisioning(
  client,
  { database, provision, password },
  mark,
) {
  mark("connection");
  // Prisma's pool may connect lazily. Force a real round trip in this process.
  await client.$queryRaw`SELECT 1`;
  const snapshot = await client.$transaction(async (tx) => {
    mark("database-identity");
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const [identity] = await tx.$queryRaw`
      SELECT current_database()::text AS name, current_user::text AS role
    `;
    if (
      identity?.name !== database ||
      identity.role !== "elfi_synthetic_runtime"
    )
      throw new Error("Unexpected database identity");

    mark("runtime-scope");
    const [scope] = await tx.$queryRaw`
      SELECT
        r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR
          r.rolreplication OR r.rolbypassrls) AND r.oid <> d.datdba AND
          NOT EXISTS (SELECT 1 FROM pg_roles AS elevated
            WHERE elevated.rolname = 'neon_superuser' AND pg_has_role(elevated.oid, 'MEMBER')) AND
          NOT has_schema_privilege('public', 'CREATE') AND
          NOT COALESCE(has_table_privilege(to_regclass('public."_prisma_migrations"'),
            'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'), false) AS limited
      FROM pg_roles AS r CROSS JOIN pg_database AS d
      WHERE r.rolname = current_user AND d.datname = current_database()
    `;
    if (!scope?.limited) throw new Error("Unexpected runtime privilege");

    mark("application-schema");
    const [schema] = await tx.$queryRaw`
      SELECT has_schema_privilege('public', 'USAGE') AND
        to_regclass('public."RequestExecution"') IS NOT NULL AND
        to_regclass('public."ImageUpload"') IS NOT NULL AND
        to_regclass('public."ImageUploadChunk"') IS NOT NULL AND
        EXISTS (SELECT 1 FROM pg_trigger
          WHERE tgrelid = to_regclass('public."GenerationCoordinator"')
            AND tgname = 'GenerationCoordinator_protect_request_realm'
            AND tgenabled IN ('O', 'A')) AS ready,
        has_table_privilege(to_regclass('public."Principal"'), 'INSERT') AND
        has_table_privilege(to_regclass('public."UserAccount"'), 'INSERT') AND
        has_table_privilege(to_regclass('public."GenerationCoordinator"'), 'INSERT') AND
        has_table_privilege(to_regclass('public."GenerationCoordinator"'), 'UPDATE') AS "canProvision"
    `;
    if (!schema?.ready)
      throw new Error("Required application schema is unavailable");
    mark("coordinator-state");
    const coordinator = await tx.generationCoordinator.findUnique({
      where: { realm: authenticatedRealm },
      select: { epoch: true },
    });
    if (coordinator && coordinator.epoch !== requestRealmEpoch)
      throw new Error("Existing coordinator has a conflicting realm");
    mark("account-state");
    const account = await accountState(tx);
    return {
      account,
      coordinator: coordinator ? "sealed" : "uninitialized",
      canProvision: schema.canProvision === true,
    };
  });

  if (!provision) return { status: "preflight", ...snapshot };
  if (snapshot.account === "existing") return { status: "existing" };
  if (!snapshot.canProvision) {
    mark("runtime-scope");
    throw new Error("Required temporary provision grants are unavailable");
  }

  mark("password-hash");
  const passwordHash = await new PasswordHasher().hash(password);
  mark("coordinator-claim");
  const store = new RequestExecutionStore(client, database);
  return client.$transaction(async (tx) => {
    await store.initializeInTransaction(tx);
    mark("account-state");
    if ((await accountState(tx)) === "existing") return { status: "existing" };
    mark("principal-insert");
    const principal = await tx.principal.create({
      data: { id: randomUUID(), kind: "AUTHENTICATED_USER" },
    });
    mark("account-insert");
    await tx.userAccount.create({
      data: {
        id: randomUUID(),
        principalId: principal.id,
        emailNormalized: testerEmail,
        passwordHash,
        generationEnabled: true,
      },
    });
    mark("transaction-commit");
    return { status: "created" };
  });
}
