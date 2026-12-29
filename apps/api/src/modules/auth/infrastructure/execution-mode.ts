import type { Environment } from "../../../config/environment.js";

export const authenticatedRealm = "authenticated";
export const requestRealmEpoch = "00000000-0000-0000-0000-000000000002";
export const requestDatabaseName = /^elfi_request_test_[0-9a-f]{12}$/;

export function executionMode(
  environment: Environment,
  values: NodeJS.ProcessEnv,
  injectedExecution: boolean,
): "persistent" | "request-scoped" {
  const mode = values.ELFI_AUTH_EXECUTION_MODE ?? "persistent";
  if (mode === "persistent") return mode;
  if (mode !== "request-scoped")
    throw new Error("Invalid authenticated execution mode");

  const db = new URL(environment.databaseUrl);
  const web = new URL(environment.webOrigin);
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
    values.ELFI_AUTH_ENABLED !== "true" ||
    values.ELFI_AUTH_HTTP_LOOPBACK !== "true" ||
    values.ELFI_AUTH_REGISTRATION !== "false" ||
    values.ELFI_AUTH_PAID_INFERENCE === "true" ||
    values.ELFI_AUTH_FLASH_69 === "true" ||
    values.ELFI_AUTH_PILOT_NO_DAILY_LIMIT === "true" ||
    values.ELFI_AUTH_PILOT_NO_ADMISSION_LIMITS === "true" ||
    Object.entries(values).some(
      ([key, value]) => /^SENSENOVA_/i.test(key) && value !== undefined,
    ) ||
    injectedExecution
  ) {
    throw new Error(
      "Request-scoped execution requires an isolated synthetic loopback database and no provider credentials",
    );
  }
  return mode;
}
