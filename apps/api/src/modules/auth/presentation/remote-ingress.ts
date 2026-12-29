import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { NextFunction, Request, Response } from "express";
import type { Environment } from "../../../config/environment.js";

const identities = new WeakMap<Request, string>();

export function relayCredential(
  values: NodeJS.ProcessEnv,
  environment: Environment,
) {
  const mode = values.ELFI_AUTH_RELAY_MODE;
  if (mode !== undefined && mode !== "loopback" && mode !== "remote")
    throw new Error("Invalid authenticated relay mode");
  if (mode !== "remote") {
    if (
      values.ELFI_RELAY_SECRET !== undefined ||
      (environment.nodeEnv === "production" &&
        values.ELFI_AUTH_ENABLED === "true")
    )
      throw new Error("Remote authenticated ingress is required");
    return undefined;
  }
  const secret = values.ELFI_RELAY_SECRET ?? "";
  if (
    values.ELFI_AUTH_ENABLED !== "true" ||
    values.ELFI_AUTH_REGISTRATION !== "false" ||
    values.ELFI_AUTH_PAID_INFERENCE === "true" ||
    !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
    Buffer.from(secret, "base64url").toString("base64url") !== secret ||
    (environment.nodeEnv !== "test" &&
      !environment.webOrigin.startsWith("https://")) ||
    (values.ELFI_AUTH_HTTP_LOOPBACK === "true" &&
      environment.nodeEnv !== "test")
  )
    throw new Error("Invalid remote authenticated ingress configuration");
  return Buffer.from(secret);
}

export function canonicalClientAddress(value: string) {
  if (isIP(value) === 4) return value;
  if (isIP(value) !== 6 || value.includes("%")) return undefined;
  const canonical = new URL(`http://[${value}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/i.exec(canonical);
  if (!mapped) return canonical;
  const high = Number.parseInt(mapped[1] ?? "", 16);
  const low = Number.parseInt(mapped[2] ?? "", 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

export function throttlePeer(request: Request) {
  return identities.get(request) ?? request.socket.remoteAddress ?? "unknown";
}

export function remoteIngress(expected: Buffer) {
  return (request: Request, response: Response, next: NextFunction) => {
    response.setHeader("Cache-Control", "private, no-store");
    const raw = request.headers["x-elfi-relay"];
    const credential =
      typeof raw === "string" ? Buffer.from(raw) : Buffer.alloc(0);
    const address = request.headers["x-elfi-client-ip"];
    const identity =
      address === "unknown"
        ? "unknown"
        : typeof address === "string" && canonicalClientAddress(address);
    if (
      credential.length !== expected.length ||
      !timingSafeEqual(credential, expected) ||
      !identity ||
      !["GET", "POST"].includes(request.method)
    ) {
      response.status(403).json({
        error: {
          code: "REQUEST_ORIGIN_DENIED",
          message: "This request is not allowed.",
        },
      });
      return;
    }
    identities.set(request, identity);
    next();
  };
}
