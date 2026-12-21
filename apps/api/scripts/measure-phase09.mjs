import { randomBytes, randomUUID } from "node:crypto";
import { availableParallelism, cpus, totalmem } from "node:os";
import pg from "pg";

const url = new URL(process.env.TEST_DATABASE_URL ?? "about:blank");
if (
  !["127.0.0.1", "localhost"].includes(url.hostname) ||
  !/^\/elfi_phase07_test_[a-f0-9]{12}$/.test(url.pathname)
)
  throw new Error("Use the disposable database runner to measure Phase 09");

const pool = new pg.Pool({
  connectionString: url.toString(),
  max: 4,
  connectionTimeoutMillis: 2_000,
  statement_timeout: 5_000,
});
const owner = randomUUID();
const account = randomUUID();
const digest = randomBytes(32);
const conversationCount = 2_000;
const messagesPerConversation = 10;
const samples = 100;
const concurrency = 4;
const history = `
  SELECT id, title, "pinnedAt", "lastActivityAt" FROM "Conversation"
  WHERE "ownerId" = $1
  ORDER BY "pinnedAt" DESC NULLS LAST, "lastActivityAt" DESC, id DESC LIMIT 21
`;
const pinnedHistory = `
  SELECT id, title, "pinnedAt", "lastActivityAt" FROM "Conversation"
  WHERE "ownerId" = $1 AND "pinnedAt" IS NOT NULL
  ORDER BY "pinnedAt" DESC, "lastActivityAt" DESC, id DESC LIMIT 21
`;
const splitHistory = `
  SELECT id, title, "pinnedAt", "lastActivityAt" FROM (
    (${pinnedHistory})
    UNION ALL
    (SELECT id, title, "pinnedAt", "lastActivityAt" FROM "Conversation"
     WHERE "ownerId" = $1 AND "pinnedAt" IS NULL
     ORDER BY "lastActivityAt" DESC, id DESC LIMIT 21)
  ) AS candidates
  ORDER BY "pinnedAt" DESC NULLS LAST, "lastActivityAt" DESC, id DESC LIMIT 21
`;
const search = `
  SELECT c.id FROM "Conversation" c
  WHERE c."ownerId" = $1 AND (lower(c.title) LIKE $2 OR EXISTS (
    SELECT 1 FROM "Message" m WHERE m."conversationId" = c.id AND lower(m.content) LIKE $2
  ))
  ORDER BY c."lastActivityAt" DESC, c.id DESC LIMIT 21
`;
const session = `
  SELECT s.id FROM "AuthSession" s JOIN "UserAccount" u ON s."userId" = u.id
  WHERE s."tokenHash" = $1 AND s."revokedAt" IS NULL AND u."disabledAt" IS NULL
    AND s."idleExpiresAt" > statement_timestamp()
    AND s."absoluteExpiresAt" > statement_timestamp()
`;
const cleanup = `
  SELECT DISTINCT "ownerId" FROM "ImageAttachment"
  WHERE "expiresAt" <= statement_timestamp() ORDER BY "ownerId" LIMIT 16
`;
const boundedCleanup = `
  SELECT DISTINCT "ownerId" FROM (
    SELECT "ownerId" FROM "ImageAttachment"
    WHERE "expiresAt" <= statement_timestamp() ORDER BY "expiresAt" LIMIT 256
  ) candidates ORDER BY "ownerId" LIMIT 16
`;
const admission = `
  SELECT "acceptedAt" FROM (
    SELECT "acceptedAt" FROM "GenerationRun" WHERE "ownerId" = $1 AND "acceptedAt" > $2
    UNION ALL
    SELECT "acceptedAt" FROM "DeletedGenerationAdmission" WHERE "ownerId" = $1 AND "acceptedAt" > $2
  ) AS admissions ORDER BY "acceptedAt" LIMIT 10
`;

try {
  await pool.query(
    "INSERT INTO \"Principal\" (id,kind) VALUES ($1,'AUTHENTICATED_USER')",
    [owner],
  );
  await pool.query(
    'INSERT INTO "UserAccount" (id,"principalId","emailNormalized","passwordHash") VALUES ($1,$2,\'measure@example.test\',\'synthetic\')',
    [account, owner],
  );
  await pool.query(
    `
    INSERT INTO "AuthSession" (id,"userId","tokenHash","idleExpiresAt","absoluteExpiresAt")
    VALUES (gen_random_uuid(),$1,$2,now()+interval '30 minutes',now()+interval '12 hours')
  `,
    [account, digest],
  );
  await pool.query(`
    WITH fixtures AS (
      INSERT INTO "Principal" (id,kind)
      SELECT gen_random_uuid(),'AUTHENTICATED_USER' FROM generate_series(1,512) RETURNING id
    ), accounts AS (
      INSERT INTO "UserAccount" (id,"principalId","emailNormalized","passwordHash")
      SELECT gen_random_uuid(),id,id::text || '@example.test','synthetic' FROM fixtures RETURNING id
    )
    INSERT INTO "AuthSession" (id,"userId","tokenHash","idleExpiresAt","absoluteExpiresAt")
    SELECT gen_random_uuid(), id, sha256(convert_to(id::text,'UTF8')),
      now()+interval '30 minutes',now()+interval '12 hours' FROM accounts
  `);
  await pool.query(
    `
    INSERT INTO "Conversation" (id,"ownerId",title,"pinnedAt","lastActivityAt","nextMessageSequence")
    SELECT gen_random_uuid(),$1, 'Synthetic '||n,
      CASE WHEN n % 10 = 0 THEN now() - n * interval '1 minute' END,
      now() - n * interval '1 minute', $3::int + 1
    FROM generate_series(1,$2) AS n
  `,
    [owner, conversationCount, messagesPerConversation],
  );
  await pool.query(
    `
    INSERT INTO "Message" (id,"conversationId",sequence,role,content)
    SELECT gen_random_uuid(),c.id,n,'USER',repeat('Synthetic conversation text. ',12)
    FROM "Conversation" c CROSS JOIN generate_series(1,$2) n WHERE c."ownerId" = $1
  `,
    [owner, messagesPerConversation],
  );
  await pool.query(`
    INSERT INTO "ImageAttachment" (
      id,"ownerId","mediaType",filename,width,height,size,digest,bytes,"expiresAt"
    )
    SELECT gen_random_uuid(), p.id, 'image/png','metadata-fixture.png',1,1,1,
      repeat('f',64), decode('00','hex'), now() - n * interval '1 minute'
    FROM "Principal" p CROSS JOIN generate_series(1,8) n
  `);
  await pool.query(
    `
    INSERT INTO "DeletedGenerationAdmission" ("ownerId","idempotencyKey","requestHash","acceptedAt")
    SELECT $1,'synthetic-' || n,repeat('f',64),now() - n * interval '8 minutes'
    FROM generate_series(1,1024) AS n
  `,
    [owner],
  );
  await pool.query(
    'ANALYZE "Conversation", "Message", "AuthSession", "UserAccount", "ImageAttachment", "DeletedGenerationAdmission"',
  );

  console.log(
    JSON.stringify({
      platform: process.platform,
      cpu: cpus()[0]?.model,
      logicalCpu: availableParallelism(),
      memoryGiB: Math.round(totalmem() / 2 ** 30),
      postgres: (await pool.query("SHOW server_version")).rows[0]
        .server_version,
      conversationCount,
      messages: conversationCount * messagesPerConversation,
      sessions: 513,
      attachmentMetadataRows: 4_104,
      archivedAdmissions: 1_024,
      concurrency,
      samples,
    }),
  );

  const baseline = await pool.query(history, [owner]);
  const alternative = await pool.query(splitHistory, [owner]);
  if (
    baseline.rows.some((row, index) => row.id !== alternative.rows[index]?.id)
  )
    throw new Error("Managed history plan candidates disagree");
  await measure("session lookup", session, [digest]);
  await measure("history baseline", history, [owner]);
  await measure("history bounded merge", splitHistory, [owner]);
  await measure("search missing term", search, [owner, "%unmatched fixture%"]);
  await measure("rolling admission lookup", admission, [
    owner,
    new Date(Date.now() - 3_600_000),
  ]);
  await measure("cleanup candidate baseline", cleanup, []);
  await measure("cleanup candidate bounded", boundedCleanup, []);
} finally {
  await pool.end();
}

async function measure(name, sql, args) {
  const plan = (
    await pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, args)
  ).rows[0]["QUERY PLAN"][0];
  const durations = [];
  let errors = 0;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let run = 0; run < samples / concurrency; run++) {
        const sent = performance.now();
        try {
          await pool.query(sql, args);
        } catch {
          errors++;
        }
        durations.push(performance.now() - sent);
      }
    }),
  );
  const elapsed = performance.now() - start;
  durations.sort((first, second) => first - second);
  console.log(
    JSON.stringify({
      name,
      errors,
      perSecond: Math.round((samples * 1000) / elapsed),
      medianMs: durations[49].toFixed(2),
      p95Ms: durations[94].toFixed(2),
      executionMs: plan["Execution Time"],
      bufferHits: plan.Plan["Shared Hit Blocks"],
      plan: nodeTypes(plan.Plan),
    }),
  );
  if (errors) process.exitCode = 1;
}

function nodeTypes(plan) {
  return [plan["Node Type"], ...(plan.Plans ?? []).flatMap(nodeTypes)];
}
