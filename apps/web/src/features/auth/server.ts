import { headers } from "next/headers";
import { parseSession } from "./client";

function apiOrigin(): string {
  const port = process.env.ELFI_AUTH_API_PORT ?? "4000";
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw new Error("Invalid account API port");
  return `http://127.0.0.1:${port}`;
}

export async function serverSessionCookie() {
  const cookie = (await headers()).get("cookie") ?? "";
  const name =
    process.env.ELFI_AUTH_HTTP_LOOPBACK === "true"
      ? "elfi_loopback_session"
      : "__Host-elfi_session";
  const selected = cookie
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.split("=")[0]?.trim() === name);
  return selected.length === 1 && selected[0]?.startsWith(name + "=")
    ? selected[0]
    : null;
}

export async function serverSession(selected?: string) {
  const cookie = selected ?? (await serverSessionCookie());
  if (!cookie) return null;
  try {
    const response = await fetch(apiOrigin() + "/v1/auth/session", {
      headers: { Cookie: cookie },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    if (response.status === 401) return null;
    const session = response.ok && parseSession(await response.json());
    return session || "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function registrationEnabled(): Promise<boolean> {
  try {
    const response = await fetch(apiOrigin() + "/v1/auth/registration", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    const value: unknown = response.ok && (await response.json());
    return Boolean(
      value &&
      typeof value === "object" &&
      "data" in value &&
      value.data &&
      typeof value.data === "object" &&
      "enabled" in value.data &&
      value.data.enabled === true,
    );
  } catch {
    return false;
  }
}
