export interface AccountSession {
  email: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  generationAvailable: boolean;
}

export function parseSession(value: unknown): AccountSession | undefined {
  if (!value || typeof value !== "object" || !("data" in value)) return;
  const data = value.data;
  if (
    !data ||
    typeof data !== "object" ||
    !("email" in data) ||
    typeof data.email !== "string" ||
    !("idleExpiresAt" in data) ||
    typeof data.idleExpiresAt !== "string" ||
    !("absoluteExpiresAt" in data) ||
    typeof data.absoluteExpiresAt !== "string" ||
    !Number.isFinite(Date.parse(data.idleExpiresAt)) ||
    !Number.isFinite(Date.parse(data.absoluteExpiresAt)) ||
    !("generationAvailable" in data) ||
    typeof data.generationAvailable !== "boolean"
  )
    return;
  return {
    email: data.email,
    idleExpiresAt: data.idleExpiresAt,
    absoluteExpiresAt: data.absoluteExpiresAt,
    generationAvailable: data.generationAvailable,
  };
}

export function accountPost(
  path: string,
  body: object = {},
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(path, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Elfi-Request": "1" },
    body: JSON.stringify(body),
    signal,
  });
}

export function appReturnPath(path: unknown): string {
  return typeof path === "string" &&
    /^\/app(?:\?conversation=[0-9a-f-]{36})?$/i.test(path)
    ? path
    : "/app";
}

/** Reuses the existing validated chat/SSE parser with the account transport. */
export const authenticatedFetch: typeof fetch = async (input, init) => {
  if (typeof input !== "string") throw new Error("Invalid workspace request.");
  const url = new URL(input);
  if (
    !/^\/local\/(?:models(?:\/preference)?|runs(?:\/[0-9a-f-]{36})?|conversations(?:\/[0-9a-f-]{36}(?:\/messages)?)?)$/i.test(
      url.pathname,
    )
  )
    throw new Error("Invalid workspace request.");
  const headers = new Headers(init?.headers);
  headers.delete("X-Elfi-Local");
  headers.set("X-Elfi-Request", "1");
  const response = await fetch("/v1" + url.pathname.slice(6) + url.search, {
    ...init,
    headers,
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
  });
  if (response.status === 401)
    window.dispatchEvent(new Event("elfi-session-ended"));
  if (!response.ok || init?.method === "POST") return response;
  const wrapped: unknown = await response.json();
  if (!wrapped || typeof wrapped !== "object" || !("data" in wrapped))
    throw new Error("Invalid workspace response.");
  return Response.json(wrapped.data);
};

export function announceAccountChange(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel("elfi-account");
  channel.postMessage("changed");
  channel.close();
}
