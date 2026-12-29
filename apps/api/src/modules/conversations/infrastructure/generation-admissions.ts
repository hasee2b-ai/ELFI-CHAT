import type { Prisma } from "../../../generated/prisma/index.js";
import { localGenerationLimits } from "../../generation/application/local-resource-policy.js";
import { GenerationError } from "../../generation/application/generation-error.js";
import type { GenerationLimits } from "../../generation/application/validation.js";

export async function findAdmissionKey(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  ownerId: string,
  key: string,
) {
  const [match] = await db.$queryRaw<{ requestHash: string }[]>`
    SELECT "requestHash" FROM "GenerationRun"
      WHERE "ownerId" = ${ownerId}::uuid AND "idempotencyKey" = ${key}
    UNION ALL
    SELECT "requestHash" FROM "DeletedGenerationAdmission"
      WHERE "ownerId" = ${ownerId}::uuid AND "idempotencyKey" = ${key}
    LIMIT 1
  `;
  return match ?? null;
}

export function rollingAdmissions(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  ownerId: string,
  after: Date,
  limit = localGenerationLimits.maxRequestsPerWindow,
) {
  return db.$queryRaw<{ acceptedAt: Date }[]>`
    SELECT "acceptedAt" FROM (
      SELECT "acceptedAt" FROM "GenerationRun" WHERE "ownerId" = ${ownerId}::uuid AND "acceptedAt" > ${after}
      UNION ALL
      SELECT "acceptedAt" FROM "DeletedGenerationAdmission" WHERE "ownerId" = ${ownerId}::uuid AND "acceptedAt" > ${after}
    ) AS admissions ORDER BY "acceptedAt" DESC LIMIT ${limit}
  `;
}

export async function countAuthenticatedAdmissions(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  since: Date,
): Promise<number> {
  const [row] = await db.$queryRaw<{ total: bigint }[]>`
    SELECT count(*) AS total FROM (
      SELECT "ownerId" FROM "GenerationRun" WHERE "acceptedAt" >= ${since}
      UNION ALL
      SELECT "ownerId" FROM "DeletedGenerationAdmission" WHERE "acceptedAt" >= ${since}
    ) AS admissions JOIN "Principal" p ON p.id = admissions."ownerId"
    WHERE p.kind = 'AUTHENTICATED_USER'
  `;
  if (!row) throw new Error("Admission count unavailable");
  return Number(row.total);
}

export async function enforceAuthenticatedQuotas(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  ownerId: string,
  now: Date,
  limits: GenerationLimits,
  dailyLimit: number | null,
): Promise<void> {
  const { quotaWindowMs, maxRequestsPerWindow } = limits;
  const recent = await rollingAdmissions(
    db,
    ownerId,
    new Date(now.getTime() - quotaWindowMs),
    maxRequestsPerWindow,
  );
  const threshold = recent[maxRequestsPerWindow - 1];
  if (threshold)
    throw new GenerationError(
      "QUOTA_EXCEEDED",
      Math.max(
        1,
        Math.ceil(
          (threshold.acceptedAt.getTime() + quotaWindowMs - now.getTime()) /
            1000,
        ),
      ),
    );
  if (dailyLimit === null) return;
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  if ((await countAuthenticatedAdmissions(db, day)) >= dailyLimit)
    throw new GenerationError(
      "QUOTA_EXCEEDED",
      Math.max(
        1,
        Math.ceil((day.getTime() + 86_400_000 - now.getTime()) / 1000),
      ),
    );
}
