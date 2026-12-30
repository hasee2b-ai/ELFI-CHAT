import { isIP } from "node:net";

const chunkRoute = /^\/v1\/uploads\/[\da-f-]{36}\/chunks\/[0-2]$/;
const id = "[\\da-f-]{36}";
const readRoute = new RegExp(
  `^/v1/(auth/(session|registration)|models|conversations(?:/${id}(?:/(?:messages|export))?)?|runs/${id}|attachments/${id})$`,
);
const writeRoute = new RegExp(
  `^/v1/(auth/(login|logout|session/renew)|models/preference|conversations/(search|${id}/(?:update|delete))|runs(?:/${id}/cancel)?|attachments/${id}/remove|uploads(?:/${id}/(?:finalize|cancel))?)$`,
);
const responseTypes = new Set([
  "application/json",
  "text/event-stream",
  "image/jpeg",
  "image/png",
  "text/plain",
  "text/markdown",
]);

type RelayConfiguration = {
  backend: string;
  publicOrigin: string;
  secret: string;
  trustVercel: boolean;
  cookieName?: string;
  protectionBypass?: string;
};

function configuredOrigin(value: string | undefined) {
  try {
    const origin = new URL(value ?? "");
    if (origin.origin === value) return origin;
  } catch {
    // Report the configuration error without including the environment value.
  }
  throw new Error("Invalid remote account relay origin");
}

export function remoteRelayConfig(
  values: NodeJS.ProcessEnv,
): RelayConfiguration | undefined {
  const mode = values.ELFI_AUTH_RELAY_MODE;
  const hosted = values.ELFI_HOSTED_SYNTHETIC === "true";
  const protectionBypass = values.ELFI_RELAY_VERCEL_BYPASS;
  if (
    (values.ELFI_HOSTED_SYNTHETIC !== undefined && !hosted) ||
    (values.VERCEL === "1" && values.ELFI_AUTH_WEB === "true" && !hosted) ||
    (!hosted && protectionBypass !== undefined) ||
    (hosted &&
      (mode !== "remote" ||
        values.VERCEL !== "1" ||
        values.VERCEL_ENV !== "production" ||
        values.NODE_ENV !== "production" ||
        values.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
        values.ELFI_RELAY_CLIENT_IDENTITY !== "shared" ||
        !protectionBypass ||
        !/^[A-Za-z0-9_-]{16,256}$/.test(protectionBypass)))
  )
    throw new Error("Invalid hosted synthetic relay configuration");
  if (mode !== undefined && mode !== "loopback" && mode !== "remote")
    throw new Error("Invalid account relay mode");
  if (mode !== "remote") return;
  const backend = configuredOrigin(values.ELFI_RELAY_BACKEND_ORIGIN);
  const frontend = configuredOrigin(values.ELFI_RELAY_PUBLIC_ORIGIN);
  const secret = values.ELFI_RELAY_SECRET ?? "";
  if (
    hosted &&
    (frontend.origin !== `https://${values.VERCEL_PROJECT_PRODUCTION_URL}` ||
      ![frontend, backend].every(
        (origin) =>
          /^[a-z0-9-]+\.vercel\.app$/.test(origin.hostname) && !origin.port,
      ) ||
      protectionBypass === secret)
  )
    throw new Error("Invalid hosted synthetic relay destination");
  const trustVercel = values.ELFI_RELAY_CLIENT_IDENTITY === "vercel-direct";
  const fixture =
    values.ELFI_RELAY_LOCAL_FIXTURE === "true" &&
    values.VERCEL !== "1" &&
    backend.hostname === "127.0.0.1" &&
    frontend.hostname === "127.0.0.1" &&
    backend.protocol === "http:" &&
    frontend.protocol === "http:" &&
    values.ELFI_AUTH_HTTP_LOOPBACK === "true";
  if (
    values.ELFI_AUTH_WEB !== "true" ||
    values.NEXT_PUBLIC_ELFI_LOCAL_INFERENCE === "true" ||
    values.ELFI_TEST_WORKSPACE_PREVIEW === "true" ||
    backend.origin === frontend.origin ||
    (!fixture &&
      (backend.protocol !== "https:" ||
        frontend.protocol !== "https:" ||
        values.ELFI_AUTH_HTTP_LOOPBACK === "true" ||
        values.ELFI_RELAY_LOCAL_FIXTURE !== undefined)) ||
    !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
    Buffer.from(secret, "base64url").toString("base64url") !== secret ||
    (trustVercel && values.VERCEL !== "1") ||
    (values.ELFI_RELAY_CLIENT_IDENTITY !== undefined &&
      values.ELFI_RELAY_CLIENT_IDENTITY !== "shared" &&
      !trustVercel)
  )
    throw new Error("Invalid remote account relay configuration");
  return {
    backend: backend.origin,
    publicOrigin: frontend.origin,
    secret,
    trustVercel,
    protectionBypass,
    cookieName: fixture ? "elfi_loopback_session" : "__Host-elfi_session",
  };
}

export function accountBackendRequest(
  path: string,
  headers: HeadersInit,
  options: RequestInit = {},
) {
  const remote = remoteRelayConfig(process.env);
  const port = process.env.ELFI_AUTH_API_PORT ?? "4000";
  if (!remote && (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535))
    throw new Error("Invalid account API port");
  const forwarded = new Headers(headers);
  if (remote) {
    forwarded.set("x-elfi-relay", remote.secret);
    forwarded.set("x-elfi-client-ip", "unknown");
    if (remote.protectionBypass)
      forwarded.set("x-vercel-protection-bypass", remote.protectionBypass);
  }
  return fetch((remote?.backend ?? `http://127.0.0.1:${port}`) + path, {
    ...options,
    headers: forwarded,
    cache: "no-store",
    redirect: "error",
  });
}

function failed(status: number) {
  return Response.json(
    {
      error: {
        code: status === 403 ? "REQUEST_ORIGIN_DENIED" : "RELAY_UNAVAILABLE",
        message: "The request could not be completed.",
      },
    },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}

async function boundedBody(
  request: Request,
  limit: number,
  signal: AbortSignal,
) {
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const buffer = new Uint8Array(limit);
  let size = 0;
  const abort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    while (!signal.aborted) {
      const part = await reader.read();
      if (part.done)
        return signal.aborted ? undefined : buffer.subarray(0, size);
      if (part.value.length > limit - size) {
        abort();
        return undefined;
      }
      buffer.set(part.value, size);
      size += part.value.length;
    }
    return undefined;
  } finally {
    signal.removeEventListener("abort", abort);
    reader.releaseLock();
  }
}

export async function relayRequest(
  request: Request,
  config: RelayConfiguration,
  requestFetch = fetch,
  inactivityMs = 150_000,
) {
  const url = new URL(request.url);
  const path = url.pathname;
  const binary = request.method === "POST" && chunkRoute.test(path);
  const mutation = request.method === "POST";
  if (
    !(
      (request.method === "GET" && readRoute.test(path)) ||
      (mutation && (writeRoute.test(path) || binary))
    ) ||
    url.search.length > 2048 ||
    (config.protectionBypass &&
      [...url.searchParams.keys()].some((key) =>
        key.toLowerCase().startsWith("x-vercel-"),
      ))
  )
    return failed(404);
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim();
  if (
    mutation &&
    (request.headers.get("origin") !== config.publicOrigin ||
      request.headers.get("x-elfi-request") !== "1" ||
      request.headers.has("content-encoding") ||
      contentType !==
        (binary ? "application/octet-stream" : "application/json"))
  )
    return failed(403);
  const client = config.trustVercel
    ? request.headers.get("x-vercel-forwarded-for")
    : null;
  const headers = new Headers({
    "x-elfi-relay": config.secret,
    "x-elfi-client-ip":
      client && isIP(client) && !client.includes("%") ? client : "unknown",
    "accept-encoding": "identity",
  });
  if (config.protectionBypass)
    headers.set("x-vercel-protection-bypass", config.protectionBypass);
  const cookies = request.headers.get("cookie") ?? "";
  if (cookies.length > 8192) return failed(400);
  const selected = cookies
    .split(";")
    .map((cookie) => cookie.trim())
    .filter(
      (cookie) =>
        cookie.split("=")[0]?.trim() ===
        (config.cookieName ?? "__Host-elfi_session"),
    );
  if (selected.length > 1) return failed(400);
  if (selected[0]) headers.set("Cookie", selected[0]);
  const key = request.headers.get("idempotency-key");
  if (mutation && path === "/v1/runs" && key) {
    if (key.length > 128) return failed(400);
    headers.set("idempotency-key", key);
  }
  if (mutation) {
    headers.set("origin", config.publicOrigin);
    headers.set("x-elfi-request", "1");
    if (contentType) headers.set("content-type", contentType);
  }

  const abort = new AbortController();
  const lifetime = AbortSignal.any([
    request.signal,
    abort.signal,
    AbortSignal.timeout(280_000),
  ]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    timer = setTimeout(() => abort.abort(), inactivityMs);
  };
  const stopWatching = () => clearTimeout(timer);
  try {
    const limit = binary ? 2 * 1024 * 1024 : 32 * 1024;
    const body = mutation
      ? await boundedBody(
          request,
          limit,
          AbortSignal.any([lifetime, AbortSignal.timeout(15_000)]),
        )
      : undefined;
    if (mutation && !body?.length) return failed(413);
    watch();
    const upstream = await requestFetch(config.backend + path + url.search, {
      method: request.method,
      headers,
      body,
      signal: lifetime,
      redirect: "error",
      cache: "no-store",
    });
    stopWatching();
    const type = upstream.headers.get("content-type");
    const mime = type?.split(";")[0]?.trim() ?? "";
    if (
      (upstream.status >= 300 && upstream.status < 400) ||
      (upstream.status !== 204 &&
        (!upstream.body || !responseTypes.has(mime))) ||
      (upstream.ok &&
        mutation &&
        path === "/v1/runs" &&
        mime !== "text/event-stream")
    ) {
      abort.abort();
      return failed(502);
    }
    const outgoing = new Headers({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    for (const key of ["content-type", "content-disposition", "retry-after"]) {
      const value = upstream.headers.get(key);
      if (value) outgoing.set(key, value);
    }
    for (const cookie of upstream.headers.getSetCookie()) {
      if (
        !config.protectionBypass ||
        cookie.startsWith(`${config.cookieName}=`)
      )
        outgoing.append("Set-Cookie", cookie);
    }
    const reader = upstream.body?.getReader();
    const stream =
      reader &&
      new ReadableStream(
        {
          async pull(controller) {
            watch();
            try {
              const part = await reader.read();
              if (part.done) controller.close();
              else controller.enqueue(part.value);
            } catch {
              controller.error(new Error("Upstream response interrupted"));
            } finally {
              stopWatching();
            }
          },
          async cancel() {
            stopWatching();
            abort.abort();
            await reader.cancel().catch(() => undefined);
          },
        },
        { highWaterMark: 0 },
      );
    return new Response(stream ?? null, {
      status: upstream.status,
      headers: outgoing,
    });
  } catch {
    abort.abort();
    return failed(502);
  } finally {
    stopWatching();
  }
}
