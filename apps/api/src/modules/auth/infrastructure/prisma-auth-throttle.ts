import type { PrismaClient } from "../../../generated/prisma/index.js";
import type { AuthThrottle } from "../application/authentication.js";
import { AuthError, tokenDigest, unavailable } from "../application/policy.js";

const policies = {
  register: { limit: 5, windowMs: 60 * 60_000 },
  "login-ip": { limit: 30, windowMs: 15 * 60_000 },
  "login-identity": { limit: 10, windowMs: 15 * 60_000 },
} as const;

const lockNamespace = 1_163_282_516;
const shardCapacity = 32;

export class PrismaAuthThrottle implements AuthThrottle {
  private pending = 0;

  constructor(private readonly client: PrismaClient) {}

  async take(scope: keyof typeof policies, identity: string): Promise<void> {
    if (this.pending >= 16) throw unavailable();
    this.pending++;
    const digest = tokenDigest(scope + ":" + identity);
    const key = new Uint8Array(digest);
    const shard = digest.readUInt8(0) % 128;
    const { limit, windowMs } = policies[scope];
    try {
      await this.client.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '750ms'`;
          // Serialize a shard before reading or allocating a bucket. Cleanup
          // skips rows in use and never deletes an unexpired bucket.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockNamespace}::integer, ${shard}::integer)`;
          const [clock] = await tx.$queryRaw<{ now: Date }[]>`
            SELECT statement_timestamp()::timestamptz(3) AS now
          `;
          if (!clock) throw unavailable();
          const now = clock.now;
          const [bucket] = await tx.$queryRaw<
            { expiresAt: Date; attempts: number }[]
          >`
            SELECT "expiresAt", "attempts" FROM "AuthThrottleBucket"
            WHERE "key" = ${key} FOR UPDATE
          `;
          if (bucket && bucket.expiresAt > now) {
            if (bucket.attempts >= limit)
              throw new AuthError(
                429,
                "AUTH_THROTTLED",
                "Too many attempts. Try again later.",
                Math.ceil((bucket.expiresAt.getTime() - now.getTime()) / 1000),
              );
            await tx.authThrottleBucket.update({
              where: { key },
              data: { attempts: { increment: 1 } },
            });
            return;
          }
          const expiresAt = new Date(now.getTime() + windowMs);
          if (bucket) {
            await tx.authThrottleBucket.update({
              where: { key },
              data: { attempts: 1, expiresAt },
            });
            return;
          }
          const count = await tx.authThrottleBucket.count({ where: { shard } });
          if (count >= shardCapacity) {
            const reclaimed = await tx.authThrottleBucket.deleteMany({
              where: { shard, expiresAt: { lte: now } },
            });
            if (!reclaimed.count) throw unavailable();
          }
          await tx.authThrottleBucket.create({
            data: { key, shard, attempts: 1, expiresAt },
          });
        },
        { maxWait: 1_000, timeout: 2_000 },
      );
    } catch (error) {
      if (error instanceof AuthError) throw error;
      throw unavailable({ cause: error });
    } finally {
      this.pending--;
    }
  }

  cleanup() {
    return this.client.$executeRaw`
      DELETE FROM "AuthThrottleBucket" WHERE "key" IN (
        SELECT "key" FROM "AuthThrottleBucket"
        WHERE "expiresAt" <= statement_timestamp()
        ORDER BY "expiresAt" LIMIT 200 FOR UPDATE SKIP LOCKED
      )
    `;
  }
}
