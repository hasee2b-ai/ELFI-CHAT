import type { NextFunction, Request, Response } from "express";
import { AuthError, lifetimeMs } from "../application/policy.js";

export function authBoundary(origin: string) {
  return (request: Request, response: Response, next: NextFunction) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.method === "GET" || request.method === "HEAD") return next();
    if (
      request.method !== "POST" ||
      request.headers.origin !== origin ||
      request.headers["x-elfi-request"] !== "1" ||
      !(request.path === "/attachments" ||
      /^\/uploads\/[\da-f-]{36}\/chunks\/[0-2]$/.test(request.path)
        ? request.is("application/octet-stream")
        : request.is("application/json"))
    )
      return next(
        new AuthError(
          403,
          "REQUEST_ORIGIN_DENIED",
          "This request is not allowed.",
        ),
      );
    next();
  };
}

export function sessionCookie(
  secure: boolean,
  value: string,
  deadline?: Date,
): string {
  const name = secure ? "__Host-elfi_session" : "elfi_loopback_session";
  const seconds = deadline
    ? Math.max(
        0,
        Math.min(
          lifetimeMs / 1000,
          Math.floor((deadline.getTime() - Date.now()) / 1000),
        ),
      )
    : 0;
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? "; Secure" : ""}`;
}

export function readSessionCookie(
  raw: string | undefined,
  secure: boolean,
): string | undefined {
  const name = secure ? "__Host-elfi_session" : "elfi_loopback_session";
  const matches = raw
    ?.split(";")
    .map((part) => part.trim())
    .filter((part) => part.split("=")[0]?.trim() === name);
  if (!matches?.length) return undefined;
  const item = matches[0];
  if (matches.length !== 1 || !item?.startsWith(name + "="))
    throw new AuthError(401, "SESSION_REQUIRED", "Sign in to continue.");
  const token = item.slice(name.length + 1);
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(token) ||
    Buffer.from(token, "base64url").toString("base64url") !== token
  )
    throw new AuthError(401, "SESSION_REQUIRED", "Sign in to continue.");
  return token;
}

export function emptyBody(body: unknown): void {
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).length
  )
    throw new AuthError(
      400,
      "INVALID_REQUEST",
      "Expected an empty JSON object.",
    );
}
