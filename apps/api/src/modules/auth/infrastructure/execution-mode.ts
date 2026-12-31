import type { Environment } from "../../../config/environment.js";

export const authenticatedRealm = "authenticated";
export const requestRealmEpoch = "00000000-0000-0000-0000-000000000002";
export const requestDatabaseName = /^elfi_request_test_[0-9a-f]{12}$/;
export const hostedDatabaseName = /^elfi_request_hosted_[0-9a-f]{12}$/;

export class HostedSyntheticTargetError extends Error {
  constructor(
    readonly reason:
      | "invalid-url"
      | "invalid-protocol"
      | "invalid-pooled-host"
      | "invalid-port"
      | "invalid-database"
      | "invalid-runtime-role"
      | "runtime-password-missing"
      | "invalid-url-fragment"
      | "invalid-tls-query",
  ) {
    super(
      "Hosted synthetic execution requires its dedicated pooled Neon database and verified TLS",
    );
  }
}

export function hostedSyntheticDatabase(databaseUrl: string): string {
  let db: URL;
  try {
    db = new URL(databaseUrl);
  } catch {
    throw new HostedSyntheticTargetError("invalid-url");
  }
  const name = db.pathname.slice(1);
  if (!["postgres:", "postgresql:"].includes(db.protocol))
    throw new HostedSyntheticTargetError("invalid-protocol");
  if (!/^ep-[a-z0-9-]+-pooler\.[a-z0-9.-]+\.neon\.tech$/.test(db.hostname))
    throw new HostedSyntheticTargetError("invalid-pooled-host");
  if (db.port !== "" && db.port !== "5432")
    throw new HostedSyntheticTargetError("invalid-port");
  if (!hostedDatabaseName.test(name))
    throw new HostedSyntheticTargetError("invalid-database");
  if (db.username !== "elfi_synthetic_runtime")
    throw new HostedSyntheticTargetError("invalid-runtime-role");
  if (!db.password)
    throw new HostedSyntheticTargetError("runtime-password-missing");
  if (db.hash) throw new HostedSyntheticTargetError("invalid-url-fragment");
  if (
    db.searchParams.size !== 1 ||
    db.searchParams.get("sslmode") !== "verify-full"
  )
    throw new HostedSyntheticTargetError("invalid-tls-query");
  return name;
}

export function executionMode(
  environment: Environment,
  values: NodeJS.ProcessEnv,
  injectedExecution: boolean,
): "persistent" | "request-scoped" | "hosted-synthetic" {
  const mode = values.ELFI_AUTH_EXECUTION_MODE ?? "persistent";
  if (
    values.VERCEL === "1" &&
    values.ELFI_AUTH_ENABLED === "true" &&
    mode !== "hosted-synthetic"
  )
    throw new Error(
      "Vercel authenticated execution requires the hosted synthetic profile",
    );
  if (mode === "persistent") return mode;
  if (mode !== "request-scoped" && mode !== "hosted-synthetic")
    throw new Error("Invalid authenticated execution mode");

  const web = new URL(environment.webOrigin);
  if (
    values.ELFI_AUTH_ENABLED !== "true" ||
    values.ELFI_AUTH_REGISTRATION !== "false" ||
    values.ELFI_AUTH_PAID_INFERENCE === "true" ||
    values.ELFI_AUTH_FLASH_69 === "true" ||
    values.ELFI_AUTH_PILOT_NO_DAILY_LIMIT === "true" ||
    values.ELFI_AUTH_PILOT_NO_ADMISSION_LIMITS === "true" ||
    Object.keys(values).some(
      (key) => /^SENSENOVA_/i.test(key) && values[key] !== undefined,
    ) ||
    injectedExecution
  )
    throw new Error(
      "Synthetic execution requires closed enrollment and no provider credentials or pilot overrides",
    );

  if (mode === "hosted-synthetic") {
    if (
      environment.nodeEnv !== "production" ||
      values.VERCEL !== "1" ||
      values.VERCEL_ENV !== "production" ||
      values.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
      values.ELFI_AUTH_RELAY_MODE !== "remote" ||
      values.ELFI_AUTH_HTTP_LOOPBACK !== "false" ||
      values.ELFI_AUTH_PAID_INFERENCE !== "false" ||
      values.TEST_DATABASE_URL !== undefined ||
      web.protocol !== "https:" ||
      !/^[a-z0-9-]+\.vercel\.app$/.test(web.hostname) ||
      web.port !== "" ||
      !values.VERCEL_AUTOMATION_BYPASS_SECRET
    )
      throw new Error(
        "Hosted synthetic execution requires the protected Vercel production configuration",
      );
    hostedSyntheticDatabase(environment.databaseUrl);
    return mode;
  }

  const db = new URL(environment.databaseUrl);
  if (
    environment.nodeEnv !== "test" ||
    environment.host !== "127.0.0.1" ||
    environment.port === 4000 ||
    web.origin === "http://127.0.0.1:3000" ||
    web.hostname !== "127.0.0.1" ||
    web.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(db.hostname) ||
    !requestDatabaseName.test(db.pathname.slice(1)) ||
    db.searchParams.has("host") ||
    db.searchParams.has("dbname") ||
    values.TEST_DATABASE_URL !== environment.databaseUrl ||
    values.ELFI_AUTH_HTTP_LOOPBACK !== "true" ||
    values.VERCEL === "1"
  ) {
    throw new Error(
      "Request-scoped execution requires an isolated synthetic loopback database and no provider credentials",
    );
  }
  return mode;
}
