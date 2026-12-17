import { randomBytes } from "node:crypto";
import { argon2id, hash, needsRehash, verify } from "argon2";
import { unavailable } from "../application/policy.js";

const options = {
  type: argon2id,
  memoryCost: 19 * 1024,
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
} as const;

export class PasswordHasher {
  private active = 0;

  hash(password: string): Promise<string> {
    return this.run(() =>
      hash(password, { ...options, salt: randomBytes(16) }),
    );
  }

  verify(encoded: string, password: string): Promise<boolean> {
    return this.run(() => verify(encoded, password));
  }

  needsUpgrade(encoded: string): boolean {
    return needsRehash(encoded, options);
  }

  private async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.active >= 2) throw unavailable();
    this.active++;
    try {
      return await work();
    } finally {
      this.active--;
    }
  }
}
