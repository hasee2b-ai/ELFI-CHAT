import { randomUUID } from "node:crypto";
import { Prisma } from "../../../generated/prisma/index.js";
import type { PrismaClient } from "../../../generated/prisma/index.js";
import type {
  AuthRepository,
  SessionIdentity,
} from "../application/authentication.js";
import {
  idleMs,
  lifetimeMs,
  renewalIntervalMs,
} from "../application/policy.js";

const liveSession = Prisma.sql`
  s."revokedAt" IS NULL AND u."disabledAt" IS NULL
  AND u."principalKind" = 'AUTHENTICATED_USER'
  AND s."idleExpiresAt" > statement_timestamp()
  AND s."absoluteExpiresAt" > statement_timestamp()
`;

export async function hasLiveExecutionSession(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  sessionId: string,
  principalId: string,
  entitled: boolean,
): Promise<boolean> {
  const [result] = await tx.$queryRaw<{ live: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "AuthSession" s JOIN "UserAccount" u ON u.id = s."userId"
      WHERE s.id = ${sessionId}::uuid AND u."principalId" = ${principalId}::uuid
        AND ${liveSession} AND (NOT ${entitled} OR u."generationEnabled")
    ) AS live
  `;
  return result?.live === true;
}

export class PrismaAuthRepository implements AuthRepository {
  constructor(private readonly client: PrismaClient) {}

  async register(email: string, passwordHash: string): Promise<void> {
    try {
      await this.client.$transaction(async (tx) => {
        const principalId = randomUUID();
        await tx.principal.create({
          data: { id: principalId, kind: "AUTHENTICATED_USER" },
        });
        await tx.userAccount.create({
          data: {
            id: randomUUID(),
            principalId,
            emailNormalized: email,
            passwordHash,
          },
        });
      });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== "P2002"
      )
        throw error;
    }
  }

  findAccount(email: string) {
    return this.client.userAccount.findUnique({
      where: { emailNormalized: email },
      select: { id: true, passwordHash: true, disabledAt: true },
    });
  }

  issue(input: Parameters<AuthRepository["issue"]>[0]) {
    return this.client.$transaction(async (tx) => {
      const id = input.account.id;
      await tx.$queryRaw`SELECT "id" FROM "UserAccount" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const account = await tx.userAccount.findUnique({ where: { id } });
      if (
        !account ||
        account.disabledAt ||
        account.passwordHash !== input.account.passwordHash
      )
        return null;
      const [clock] = await tx.$queryRaw<{ now: Date }[]>`
        SELECT statement_timestamp()::timestamptz(3) AS now
      `;
      if (!clock) throw new Error("Session clock unavailable");
      const now = clock.now;
      const revokedIds: string[] = [];
      if (input.previous) {
        const previous = await tx.authSession.findUnique({
          where: { tokenHash: new Uint8Array(input.previous) },
          select: { id: true },
        });
        if (previous) revokedIds.push(previous.id);
      }
      const sessions = await tx.authSession.findMany({
        where: {
          userId: id,
          revokedAt: null,
          idleExpiresAt: { gt: now },
          absoluteExpiresAt: { gt: now },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true },
        take: 5,
      });
      revokedIds.push(
        ...sessions
          .filter((session) => !revokedIds.includes(session.id))
          .slice(4)
          .map((session) => session.id),
      );
      if (revokedIds.length)
        await tx.authSession.updateMany({
          where: { id: { in: revokedIds }, revokedAt: null },
          data: { revokedAt: now },
        });
      if (input.replacementHash)
        await tx.userAccount.update({
          where: { id },
          data: { passwordHash: input.replacementHash },
        });
      await tx.authSession.create({
        data: {
          id: randomUUID(),
          userId: id,
          tokenHash: new Uint8Array(input.digest),
          createdAt: now,
          idleExpiresAt: new Date(now.getTime() + idleMs),
          absoluteExpiresAt: new Date(now.getTime() + lifetimeMs),
        },
      });
      return { revokedIds };
    });
  }

  async resolve(digest: Buffer): Promise<SessionIdentity | null> {
    const [session] = await this.client.$queryRaw<SessionIdentity[]>`
      SELECT s.id, s."idleExpiresAt", s."absoluteExpiresAt",
        u."principalId", u."emailNormalized" AS email, u."generationEnabled"
      FROM "AuthSession" s JOIN "UserAccount" u ON u.id = s."userId"
      WHERE s."tokenHash" = ${new Uint8Array(digest)} AND ${liveSession}
    `;
    return session ?? null;
  }

  async renew(digest: Buffer): Promise<SessionIdentity | null> {
    await this.client.$executeRaw`
      UPDATE "AuthSession" AS s
      SET "idleExpiresAt" = LEAST(s."absoluteExpiresAt", statement_timestamp() + ${idleMs} * interval '1 millisecond')
      FROM "UserAccount" AS u
      WHERE s."tokenHash" = ${new Uint8Array(digest)} AND s."userId" = u."id" AND u."disabledAt" IS NULL
        AND s."revokedAt" IS NULL AND s."idleExpiresAt" > statement_timestamp()
        AND s."idleExpiresAt" + ${renewalIntervalMs} * interval '1 millisecond'
          <= LEAST(s."absoluteExpiresAt", statement_timestamp() + ${idleMs} * interval '1 millisecond')
    `;
    return this.resolve(digest);
  }

  async revoke(digest: Buffer): Promise<string[]> {
    const rows = await this.client.$queryRaw<{ id: string }[]>`
      UPDATE "AuthSession" SET "revokedAt" = statement_timestamp()
      WHERE "tokenHash" = ${new Uint8Array(digest)} AND "revokedAt" IS NULL RETURNING id
    `;
    return rows.map((row) => row.id);
  }

  cleanup(): Promise<number> {
    return this.client.$executeRaw`
      DELETE FROM "AuthSession" WHERE "id" IN (
        SELECT "id" FROM "AuthSession"
        WHERE "idleExpiresAt" <= statement_timestamp() OR "revokedAt" <= statement_timestamp() - interval '1 day'
        ORDER BY "idleExpiresAt", "id" LIMIT 200 FOR UPDATE SKIP LOCKED
      )
    `;
  }
}
