import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { GenerationError } from "../application/generation-error.js";
import type { PublicModel } from "../application/contracts.js";
import type { GenerationLimits } from "../application/validation.js";
import type { ConversationRepository } from "../../conversations/application/contracts.js";
import { PersistenceError } from "../../conversations/application/contracts.js";
import type { PersistentGeneration } from "../../conversations/application/persistent-generation.js";
import { handlePreparedGenerationStream } from "./sse-transport.js";

const sessionLifetimeMs = 30 * 60_000;
const authWindowMs = 60_000;
const maxAuthAttempts = 5;
const maxBodyBytes = 32_000;

export interface LocalServerOptions {
  readonly accessSecret: string;
  readonly webOrigin: "http://127.0.0.1:3000";
  readonly principalId: string;
  readonly repository: ConversationRepository;
  readonly generation: PersistentGeneration;
  readonly accessReady: () => boolean;
  readonly limits: GenerationLimits;
  readonly publicModel: PublicModel;
}

/** Separate loopback composition; this server is never imported by AppModule. */
export function createLocalInferenceServer(
  options: LocalServerOptions,
): Server {
  let sessionHash: Buffer | undefined;
  let expiresAt = 0;
  let failedAttempts: number[] = [];
  const expectedSecretHash = digest(options.accessSecret);

  return createServer((request, response) => {
    void route(request, response).catch((error: unknown) => {
      if (!response.headersSent) {
        if (
          error instanceof GenerationError &&
          error.code === "QUOTA_EXCEEDED" &&
          error.retryAfterSeconds !== undefined
        )
          response.setHeader("Retry-After", String(error.retryAfterSeconds));
        json(
          response,
          error instanceof LocalRequestError
            ? error.status
            : error instanceof GenerationError
              ? error.status
              : error instanceof PersistenceError && error.code === "CONFLICT"
                ? 400
                : 503,
          {
            error:
              error instanceof GenerationError
                ? {
                    code: error.code,
                    message: error.message,
                    requestId: response.getHeader("X-Request-Id"),
                  }
                : error instanceof LocalRequestError
                  ? error.message
                  : "Request failed",
          },
        );
      } else response.destroy();
    });
  });

  async function route(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const requestId = randomUUID();
    response.setHeader("X-Request-Id", requestId);
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const remote = request.socket.remoteAddress;
    if (
      remote !== "127.0.0.1" &&
      remote !== "::1" &&
      remote !== "::ffff:127.0.0.1"
    ) {
      json(response, 403, { error: "Access denied" });
      return;
    }
    if (request.headers.origin !== options.webOrigin) {
      json(response, 403, { error: "Access denied" });
      return;
    }
    response.setHeader("Access-Control-Allow-Origin", options.webOrigin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Expose-Headers", "Retry-After");
    response.setHeader("Vary", "Origin");
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers":
          "Content-Type, Idempotency-Key, X-Elfi-Local",
        "Access-Control-Max-Age": "300",
      });
      response.end();
      return;
    }
    if (request.headers["x-elfi-local"] !== "1") {
      json(response, 403, { error: "Access denied" });
      return;
    }
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (request.method === "POST" && path === "/local/session") {
      const now = Date.now();
      failedAttempts = failedAttempts.filter(
        (time) => time > now - authWindowMs,
      );
      if (failedAttempts.length >= maxAuthAttempts) {
        json(response, 429, { error: "Access temporarily limited" });
        return;
      }
      const body = await readJson(request);
      if (
        !isRecord(body) ||
        typeof body.secret !== "string" ||
        Object.keys(body).length !== 1 ||
        !timingSafeEqual(digest(body.secret), expectedSecretHash)
      ) {
        failedAttempts.push(now);
        json(response, 401, { error: "Access denied" });
        return;
      }
      const token = randomBytes(32).toString("base64url");
      sessionHash = digest(token);
      expiresAt = now + sessionLifetimeMs;
      failedAttempts = [];
      response.writeHead(204, {
        "Set-Cookie": `elfi_local=${token}; HttpOnly; SameSite=Strict; Path=/local; Max-Age=1800`,
      });
      response.end();
      return;
    }
    if (request.method === "GET" && path === "/local/session") {
      json(response, 200, { authenticated: authenticated(request) });
      return;
    }
    if (!authenticated(request)) {
      json(response, 401, { error: "Local session required" });
      return;
    }
    if (!options.accessReady()) {
      json(response, 503, {
        error: "Local conversation storage is unavailable",
      });
      return;
    }
    if (request.method === "GET" && path === "/local/models") {
      json(response, 200, { models: [options.publicModel] });
      return;
    }
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method === "GET" && path === "/local/conversations") {
      const limit = parsePageLimit(url.searchParams.get("limit"));
      const cursor = url.searchParams.get("cursor") ?? undefined;
      json(
        response,
        200,
        await options.repository.list(options.principalId, limit, cursor),
      );
      return;
    }
    const detail =
      /^\/local\/conversations\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(\/messages)?$/i.exec(
        path,
      );
    if (request.method === "GET" && detail) {
      const conversationId = detail[1];
      if (!conversationId)
        throw new LocalRequestError(400, "Invalid conversation identifier");
      const limit = parsePageLimit(url.searchParams.get("limit"));
      const beforeValue = url.searchParams.get("before");
      if (!detail[2] && beforeValue !== null)
        throw new LocalRequestError(400, "Invalid page request");
      const before =
        beforeValue === null ? undefined : parseBefore(beforeValue);
      const result = await options.repository.get(
        options.principalId,
        conversationId,
        limit,
        before,
      );
      if (!result) {
        json(response, 404, { error: "Conversation not found" });
        return;
      }
      json(response, 200, result);
      return;
    }
    if (request.method === "POST" && path === "/local/runs") {
      const body = await readJson(request);
      const prepared = await options.generation.begin(
        body,
        options.principalId,
        request.headers["idempotency-key"],
      );
      await handlePreparedGenerationStream(
        prepared.session,
        request,
        response,
        options.limits,
        requestId,
        prepared.persistence,
      );
      return;
    }
    json(response, 404, { error: "Not found" });
  }

  function authenticated(request: IncomingMessage): boolean {
    if (!sessionHash || Date.now() >= expiresAt) return false;
    const cookie = request.headers.cookie ?? "";
    const token = cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("elfi_local="))
      ?.slice(11);
    if (!token || token.length > 128) return false;
    return timingSafeEqual(digest(token), sessionHash);
  }
}

function parsePageLimit(raw: string | null): number {
  if (raw === null) return 20;
  if (!/^[1-9][0-9]?$/.test(raw) || Number(raw) > 50)
    throw new LocalRequestError(400, "Invalid page size");
  return Number(raw);
}

function parseBefore(raw: string): number {
  const value = Number(raw);
  if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(value))
    throw new LocalRequestError(400, "Invalid message cursor");
  return value;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

class LocalRequestError extends Error {
  constructor(
    readonly status: 400 | 413,
    message: string,
  ) {
    super(message);
  }
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (!request.headers["content-type"]?.startsWith("application/json"))
    throw new LocalRequestError(400, "JSON content type required");
  const declaredLength = Number(request.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes)
    throw new LocalRequestError(413, "Request body too large");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    if (!Buffer.isBuffer(chunk))
      throw new LocalRequestError(400, "Invalid request body");
    length += chunk.length;
    if (length > maxBodyBytes)
      throw new LocalRequestError(413, "Request body too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new LocalRequestError(400, "Invalid JSON body");
  }
}
