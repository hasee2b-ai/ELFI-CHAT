import type { Prisma } from "../../../generated/prisma/index.js";
import { localGenerationLimits } from "../../generation/application/local-resource-policy.js";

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
