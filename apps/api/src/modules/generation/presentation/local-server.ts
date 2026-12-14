import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { GenerationEngine } from "../application/generation-engine.js";
import type { GenerationLimits } from "../application/validation.js";
import { handleGenerationStream } from "./sse-transport.js";

const sessionLifetimeMs = 30 * 60_000;
const authWindowMs = 60_000;
const maxAuthAttempts = 5;
const maxBodyBytes = 32_000;

export interface LocalServerOptions {
  readonly accessSecret: string;
  readonly webOrigin: "http://127.0.0.1:3000";
  readonly engine: GenerationEngine;
  readonly limits: GenerationLimits;
  readonly publicModel: {
    readonly id: string;
    readonly name: string;
    readonly preview: boolean;
    readonly thinking: { readonly kind: "unverified" };
  };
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
      if (!response.headersSent)
        json(
          response,
          error instanceof LocalRequestError ? error.status : 500,
          {
            error:
              error instanceof LocalRequestError
                ? error.message
                : "Request failed",
          },
        );
      else response.destroy();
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
    if (request.method === "GET" && path === "/local/models") {
      json(response, 200, { models: [options.publicModel] });
      return;
    }
    if (request.method === "POST" && path === "/local/runs") {
      const body = await readJson(request);
      await handleGenerationStream(
        options.engine,
        body,
        {
          principalId: "local-development-owner",
          idempotencyKey: request.headers["idempotency-key"],
        },
        request,
        response,
        options.limits,
        requestId,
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
