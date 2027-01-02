import type { LoginStage } from "../application/authentication.js";
import { AuthError } from "../application/policy.js";

const prismaCodes = new Set([
  "P1000",
  "P1001",
  "P1002",
  "P1010",
  "P1011",
  "P1017",
  "P2010",
  "P2021",
  "P2022",
  "P2024",
  "P2028",
  "P2034",
]);
const sqlstates = new Set([
  "08001",
  "08003",
  "08006",
  "28P01",
  "40001",
  "40P01",
  "42501",
  "42P01",
  "53300",
  "55P03",
  "57014",
  "57P01",
  "57P03",
]);

function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function allowed(codes: ReadonlySet<string>, values: unknown[]) {
  return values.find(
    (value): value is string => typeof value === "string" && codes.has(value),
  );
}

export function loginDiagnostic(
  error: unknown,
  stage: LoginStage | "request" | "session-response",
  requestId: string | undefined,
  elapsedMs: number,
) {
  if (error instanceof AuthError && error.status < 500) return;
  const cause = field(error, "cause") ?? error;
  const meta = field(cause, "meta");
  const adapter = field(field(meta, "driverAdapterError"), "cause");
  const code = field(cause, "code");
  const prismaCode = allowed(prismaCodes, [code, field(cause, "errorCode")]);
  const sqlstate = allowed(sqlstates, [
    code,
    field(meta, "code"),
    field(adapter, "originalCode"),
  ]);
  return {
    event: "authentication_login_unavailable",
    stage,
    category:
      error instanceof AuthError && error.code === "AUTH_UNAVAILABLE"
        ? "AUTH_UNAVAILABLE"
        : "SERVICE_UNAVAILABLE",
    requestId:
      requestId &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId)
        ? requestId
        : "unknown",
    elapsedMs: Number.isFinite(elapsedMs)
      ? Math.max(0, Math.round(elapsedMs))
      : 0,
    ...(prismaCode ? { prismaCode } : {}),
    ...(sqlstate ? { sqlstate } : {}),
  };
}
