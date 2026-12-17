import { createHash } from "node:crypto";
import { compromisedPasswordDigests } from "./compromised-passwords.js";

export const idleMs = 30 * 60_000;
export const lifetimeMs = 12 * 60 * 60_000;
export const renewalIntervalMs = 5 * 60_000;

export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export const invalidCredentials = () =>
  new AuthError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");

export const unavailable = () =>
  new AuthError(
    503,
    "AUTH_UNAVAILABLE",
    "Authentication is temporarily unavailable.",
  );

export function tokenDigest(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

export function passwordInput(raw: string): string {
  const password = raw.normalize("NFC");
  const length = Array.from(password).length;
  if (
    length < 15 ||
    length > 128 ||
    Buffer.byteLength(password) > 512 ||
    /[\uD800-\uDFFF]/u.test(password)
  )
    throw new AuthError(
      400,
      "INVALID_PASSWORD",
      "Use 15 to 128 characters and at most 512 UTF-8 bytes.",
    );
  return password;
}

// Common long passwords and service-specific guesses. Deployments can supply a larger reviewed list.
const blocked = new Set([
  "passwordpassword",
  "password12345678",
  "password123456789",
  "123456789012345",
  "1234567890123456",
  "12345678901234567890",
  "123456789123456789",
  "qwertyuiopasdfghjkl",
  "qwertyuiopasdfgh",
  "qwerty123456789",
  "letmeinletmeinletmein",
  "iloveyouiloveyou",
  "correcthorsebatterystaple",
  "mysecurepassword",
  "thisismypassword",
  "password is password",
  "thequickbrownfox",
  "abcdefghijklmnopqrstuvwxyz",
  "elfichatpassword",
]);

export function checkNewPassword(
  password: string,
  email: string,
  supplemental?: ReadonlySet<string>,
): void {
  const normalized = password.toLowerCase();
  if (
    blocked.has(normalized) ||
    supplemental?.has(normalized) ||
    normalized === email ||
    compromisedPasswordDigests.has(tokenDigest(normalized).toString("hex")) ||
    /^(.)\1+$/su.test(normalized)
  )
    throw new AuthError(400, "WEAK_PASSWORD", "Choose a less common password.");
}

export function credentials(body: unknown): {
  email: string;
  password: string;
} {
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    !("email" in body) ||
    !("password" in body) ||
    Object.keys(body).length !== 2 ||
    typeof body.email !== "string" ||
    typeof body.password !== "string"
  )
    throw new AuthError(
      400,
      "INVALID_REQUEST",
      "Enter an email address and password.",
    );

  const suppliedEmail = body.email.trim();
  const email = suppliedEmail.toLowerCase();
  const [local] = email.split("@");
  if (
    /[^\x00-\x7f]/.test(suppliedEmail) ||
    email.length > 254 ||
    !local ||
    local.length > 64 ||
    !/^[a-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+\/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
      email,
    )
  )
    throw new AuthError(400, "INVALID_EMAIL", "Enter a valid email address.");
  return { email, password: body.password };
}

export class AuthThrottle {
  private readonly buckets = new Map<
    string,
    { expires: number; count: number }
  >();

  constructor(
    private readonly now = () => performance.now(),
    private readonly capacity = 4096,
  ) {}

  take(key: string, limit: number, windowMs: number): void {
    const now = this.now();
    let bucket = this.buckets.get(key);
    if (bucket && bucket.expires <= now) {
      this.buckets.delete(key);
      bucket = undefined;
    }
    if (!bucket) {
      if (this.buckets.size >= this.capacity) {
        for (const [id, entry] of this.buckets)
          if (entry.expires <= now) this.buckets.delete(id);
      }
      if (this.buckets.size >= this.capacity) throw unavailable();
      bucket = { expires: now + windowMs, count: 0 };
      this.buckets.set(key, bucket);
    }
    if (bucket.count >= limit)
      throw new AuthError(
        429,
        "AUTH_THROTTLED",
        "Too many attempts. Try again later.",
        Math.ceil((bucket.expires - now) / 1000),
      );
    bucket.count++;
  }
}
