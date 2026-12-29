import { headers } from "next/headers";
import { parseSession } from "./client";
import { accountBackendRequest } from "./remote-relay";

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
    const response = await accountBackendRequest(
      "/v1/auth/session",
      { Cookie: cookie },
      {
        signal: AbortSignal.timeout(2500),
      },
    );
    if (response.status === 401) return null;
    const session = response.ok && parseSession(await response.json());
    return session || "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function registrationEnabled(): Promise<boolean> {
  try {
    const response = await accountBackendRequest(
      "/v1/auth/registration",
      {},
      {
        signal: AbortSignal.timeout(2500),
      },
    );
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
