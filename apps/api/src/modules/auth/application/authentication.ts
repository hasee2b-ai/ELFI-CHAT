import { randomBytes } from "node:crypto";
import {
  AuthError,
  AuthThrottle,
  checkNewPassword,
  credentials,
  invalidCredentials,
  passwordInput,
  tokenDigest,
} from "./policy.js";

export interface Account {
  id: string;
  passwordHash: string;
  disabledAt: Date | null;
}

export interface SessionIdentity {
  id: string;
  principalId: string;
  email: string;
  generationEnabled: boolean;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

export interface AuthRepository {
  register(email: string, passwordHash: string): Promise<void>;
  findAccount(email: string): Promise<Account | null>;
  issue(input: {
    account: Account;
    digest: Buffer;
    previous?: Buffer;
    replacementHash?: string;
  }): Promise<{ revokedIds: string[] } | null>;
  resolve(digest: Buffer): Promise<SessionIdentity | null>;
  renew(digest: Buffer): Promise<SessionIdentity | null>;
  revoke(digest: Buffer): Promise<string[]>;
}

interface Hasher {
  hash(password: string): Promise<string>;
  verify(encoded: string, password: string): Promise<boolean>;
  needsUpgrade(encoded: string): boolean;
}

export class Authentication {
  private readonly throttle = new AuthThrottle();

  constructor(
    private readonly repository: AuthRepository,
    private readonly hasher: Hasher,
    private readonly dummyHash: string,
    private readonly revokeLocal: (ids: string[]) => void,
    private readonly blocklist?: ReadonlySet<string>,
  ) {}

  async register(body: unknown, ip: string): Promise<void> {
    this.throttle.take("register:" + ip, 5, 60 * 60_000);
    const { email, password: raw } = credentials(body);
    const password = passwordInput(raw);
    checkNewPassword(password, email, this.blocklist);
    await this.repository.register(email, await this.hasher.hash(password));
  }

  async login(body: unknown, ip: string, previous?: string) {
    this.throttle.take("login-ip:" + ip, 30, 15 * 60_000);
    const { email, password: raw } = credentials(body);
    this.throttle.take(
      "login-identity:" + tokenDigest(email).toString("hex"),
      10,
      15 * 60_000,
    );
    let password: string;
    try {
      password = passwordInput(raw);
    } catch {
      throw invalidCredentials();
    }
    const account = await this.repository.findAccount(email);
    const valid = await this.hasher.verify(
      account?.passwordHash ?? this.dummyHash,
      password,
    );
    if (!valid || !account || account.disabledAt) throw invalidCredentials();
    const replacementHash = this.hasher.needsUpgrade(account.passwordHash)
      ? await this.hasher.hash(password)
      : undefined;
    const token = randomBytes(32).toString("base64url");
    const digest = tokenDigest(token);
    const issued = await this.repository.issue({
      account,
      digest,
      previous: previous ? tokenDigest(previous) : undefined,
      replacementHash,
    });
    if (!issued) throw invalidCredentials();
    this.revokeLocal(issued.revokedIds);
    return { token, identity: await this.require(token) };
  }

  async require(token?: string): Promise<SessionIdentity> {
    const identity =
      token && (await this.repository.resolve(tokenDigest(token)));
    if (!identity)
      throw new AuthError(401, "SESSION_REQUIRED", "Sign in to continue.");
    return identity;
  }

  async renew(token?: string): Promise<SessionIdentity> {
    const identity = token && (await this.repository.renew(tokenDigest(token)));
    if (!identity)
      throw new AuthError(401, "SESSION_REQUIRED", "Sign in to continue.");
    return identity;
  }

  async logout(token?: string): Promise<void> {
    if (token)
      this.revokeLocal(await this.repository.revoke(tokenDigest(token)));
  }
}
