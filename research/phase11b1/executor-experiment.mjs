import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const require = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
);
const { Client } = require("pg");
const databasePrefix = "elfi_b1_lab_";

async function connect(url) {
  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 2_000,
    statement_timeout: 3_000,
    lock_timeout: 1_000,
  });
  client.on("error", () => {
    // A fatal backend error also rejects the operation in the interruption case.
  });
  await client.connect();
  return client;
}

async function transaction(db, work) {
  await db.query("BEGIN");
  try {
    const result = await work();
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

const matchingFence =
  "r.id = $1 AND r.fence = $2 AND s.run_id = r.id AND s.fence = r.fence";
const liveLease = "r.lease_until > clock_timestamp()";

function operations(db) {
  let upstream;
  const query = (sql, args) => db.query(sql, args);
  return {
    async admit(owner, key, fingerprint) {
      return transaction(db, async () => {
        const {
          rows: [slot],
        } = await query("SELECT * FROM slot WHERE id = 1 FOR UPDATE");
        const {
          rows: [prior],
        } = await query(
          "SELECT fingerprint FROM run WHERE owner = $1 AND intent_key = $2",
          [owner, key],
        );
        if (prior)
          return prior.fingerprint === fingerprint ? "duplicate" : "conflict";
        if (slot.run_id) return "busy";
        const {
          rows: [accepted],
        } = await query(
          "INSERT INTO run (owner, intent_key, fingerprint, fence, lease_until) VALUES ($1, $2, $3, $4::bigint + 1, clock_timestamp() + interval '30 seconds') RETURNING id, fence",
          [owner, key, fingerprint, slot.fence],
        );
        await query("UPDATE slot SET run_id = $1, fence = $2 WHERE id = 1", [
          accepted.id,
          accepted.fence,
        ]);
        return accepted;
      });
    },
    async cancel(owner, id) {
      return (
        await query(
          "UPDATE run SET cancel_at = clock_timestamp() WHERE owner = $1 AND id = $2 AND status IN ('PENDING','RUNNING') AND cancel_at IS NULL",
          [owner, id],
        )
      ).rowCount;
    },
    async open(id, fence, url) {
      const target = new URL(url);
      assert.equal(target.origin, "http://127.0.0.1:" + target.port);
      assert.equal(target.pathname, "/stream");
      const grant = await query(
        "UPDATE run r SET status = 'RUNNING', dispatch_granted = true FROM slot s WHERE " +
          matchingFence +
          " AND " +
          liveLease +
          " AND r.status = 'PENDING' AND r.cancel_at IS NULL",
        [id, fence],
      );
      if (!grant.rowCount) return false;
      upstream = new AbortController();
      const response = await fetch(target, {
        signal: AbortSignal.any([upstream.signal, AbortSignal.timeout(15_000)]),
        redirect: "error",
      });
      const first = await response.body.getReader().read();
      const checkpoint = new TextDecoder().decode(first.value);
      const saved = await query(
        "UPDATE run r SET partial = $3 FROM slot s WHERE " +
          matchingFence +
          " AND " +
          liveLease +
          " AND r.status = 'RUNNING' AND r.cancel_at IS NULL",
        [id, fence, checkpoint],
      );
      return saved.rowCount === 1;
    },
    async poll(id, fence) {
      const {
        rows: [run],
      } = await query(
        "UPDATE run r SET lease_until = clock_timestamp() + interval '30 seconds' FROM slot s WHERE " +
          matchingFence +
          " AND " +
          liveLease +
          " AND r.status IN ('PENDING','RUNNING') RETURNING r.cancel_at IS NOT NULL AS cancelled",
        [id, fence],
      );
      if (!run || run.cancelled) upstream?.abort();
      return run?.cancelled ?? "lost";
    },
    async recover() {
      return transaction(db, async () => {
        const {
          rows: [slot],
        } = await query("SELECT * FROM slot WHERE id = 1 FOR UPDATE");
        if (!slot.run_id) return "idle";
        const {
          rows: [interrupted],
        } = await query(
          "UPDATE run SET status = 'INTERRUPTED' WHERE id = $1 AND fence = $2 AND status IN ('PENDING','RUNNING') AND lease_until <= clock_timestamp() RETURNING dispatch_granted",
          [slot.run_id, slot.fence],
        );
        if (!interrupted) return "unchanged";
        if (interrupted.dispatch_granted) return "quarantined";
        await query("UPDATE slot SET run_id = NULL WHERE id = 1");
        return "released";
      });
    },
    async finish(id, fence, confirmedUsage) {
      return transaction(db, async () => {
        await query("SELECT * FROM slot WHERE id = 1 FOR UPDATE");
        const terminal = await query(
          "UPDATE run r SET status = CASE WHEN r.cancel_at IS NULL THEN 'COMPLETED' ELSE 'CANCELLED' END, usage = $3 FROM slot s WHERE " +
            matchingFence +
            " AND " +
            liveLease +
            " AND r.status = 'RUNNING' RETURNING r.status",
          [id, fence, confirmedUsage],
        );
        if (!terminal.rowCount) return "stale";
        await query("UPDATE slot SET run_id = NULL WHERE id = 1");
        return terminal.rows[0].status;
      });
    },
    async pid() {
      const {
        rows: [row],
      } = await query("SELECT pg_backend_pid() AS pid");
      return row.pid;
    },
  };
}

async function worker() {
  const source = new URL(process.env.ELFI_B1_FIXTURE_URL);
  assert.match(source.pathname, /^\/elfi_b1_lab_[0-9a-f]{12}$/);
  assert.equal(source.hostname, "127.0.0.1");
  const actions = operations(await connect(source.toString()));
  process.on("message", async ({ action, args }) => {
    try {
      const value = await actions[action](...args);
      process.send({ ok: true, value });
    } catch {
      process.send({ ok: false });
    }
  });
}

function startWorker(url, workers) {
  const child = fork(fileURLToPath(import.meta.url), ["worker"], {
    env: { ...process.env, ELFI_B1_FIXTURE_URL: url },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  workers.push(child);
  return {
    child,
    async run(action, ...args) {
      const answer = once(child, "message", {
        signal: AbortSignal.timeout(8_000),
      });
      child.send({ action, args });
      const [reply] = await answer;
      if (!reply.ok) throw new Error("Fixture worker operation failed");
      return reply.value;
    },
  };
}

function pass(label) {
  console.log("PASS " + label);
}

async function run() {
  const env = parseEnv(
    readFileSync(new URL("../../apps/api/.env", import.meta.url), "utf8"),
  );
  const base = new URL(env.DATABASE_URL);
  assert.match(base.protocol, /^postgres(?:ql)?:$/);
  assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
  base.hostname = "127.0.0.1";
  base.pathname = "/postgres";
  const admin = await connect(base.toString());
  const name = databasePrefix + randomUUID().replaceAll("-", "").slice(0, 12);
  const url = new URL(base);
  url.pathname = "/" + name;
  const workers = [];
  let created = false;
  let db;
  let response;
  let providerCalls = 0;
  const mock = createServer((request, stream) => {
    if (request.url !== "/stream") {
      stream.writeHead(404).end();
      return;
    }
    providerCalls++;
    response = stream.writeHead(200, { "Content-Type": "text/event-stream" });
    response.write("data: synthetic partial\n\n");
    // Intentionally ignore downstream disconnect as an upstream stop acknowledgement.
  });
  try {
    await admin.query('CREATE DATABASE "' + name + '"');
    created = true;
    db = await connect(url.toString());
    await db.query(
      "CREATE TABLE slot (id int PRIMARY KEY CHECK (id = 1), fence bigint NOT NULL DEFAULT 0, run_id bigint);" +
        "CREATE TABLE run (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, owner text NOT NULL, intent_key text NOT NULL, fingerprint text NOT NULL, fence bigint NOT NULL UNIQUE, lease_until timestamptz NOT NULL, status text NOT NULL DEFAULT 'PENDING', dispatch_granted boolean NOT NULL DEFAULT false, cancel_at timestamptz, partial text, usage int, UNIQUE (owner, intent_key));" +
        "INSERT INTO slot (id) VALUES (1);",
    );
    mock.listen(0, "127.0.0.1");
    await once(mock, "listening");
    const provider = "http://127.0.0.1:" + mock.address().port + "/stream";
    const a = startWorker(url.toString(), workers);
    const b = startWorker(url.toString(), workers);
    const [left, right] = await Promise.all([
      a.run("admit", "alice", "key", "prompt"),
      b.run("admit", "alice", "key", "prompt"),
    ]);
    const first = left === "duplicate" ? right : left;
    assert.equal(
      [left, right].filter((value) => value === "duplicate").length,
      1,
    );
    assert.equal(await b.run("admit", "alice", "key", "changed"), "conflict");
    assert.equal(await b.run("admit", "bob", "key", "prompt"), "busy");
    pass(
      "atomic global admission, duplicate and changed-fingerprint rejection",
    );

    const opened = await Promise.all([
      a.run("open", first.id, first.fence, provider),
      b.run("open", first.id, first.fence, provider),
    ]);
    assert.deepEqual(opened.toSorted(), [false, true]);
    assert.equal(providerCalls, 1);
    const [active, observer] = opened[0] ? [a, b] : [b, a];
    assert.equal(await observer.run("cancel", "other", first.id), 0);
    assert.equal(await observer.run("cancel", "alice", first.id), 1);
    assert.equal(await active.run("poll", first.id, first.fence), true);
    assert.equal(await observer.run("admit", "bob", "key", "prompt"), "busy");
    pass(
      "single dispatch grant, independent owner-scoped cancellation and observed intent",
    );

    const exited = once(active.child, "exit", {
      signal: AbortSignal.timeout(8_000),
    });
    active.child.kill();
    await exited;
    await db.query(
      "UPDATE run SET lease_until = clock_timestamp() - interval '1 second' WHERE id = $1",
      [first.id],
    );
    assert.equal(await observer.run("recover"), "quarantined");
    assert.equal(
      await observer.run("finish", first.id, first.fence, 7),
      "stale",
    );
    assert.equal(await observer.run("admit", "bob", "key", "prompt"), "busy");
    assert.equal(
      await observer.run("open", first.id, first.fence, provider),
      false,
    );
    assert.equal(providerCalls, 1);
    const {
      rows: [interrupted],
    } = await db.query("SELECT status, partial, usage FROM run WHERE id = $1", [
      first.id,
    ]);
    assert.deepEqual(interrupted, {
      status: "INTERRUPTED",
      partial: "data: synthetic partial\n\n",
      usage: null,
    });
    pass(
      "process termination preserves partial and ledger, fences late writes and quarantines uncertain dispatch",
    );

    response.end();
    // The fixture owns the mock and can certify it has stopped. No corresponding provider API is assumed.
    await db.query(
      "UPDATE slot SET run_id = NULL WHERE id = 1 AND run_id = $1 AND fence = $2",
      [first.id, first.fence],
    );
    const c = startWorker(url.toString(), workers);
    const pending = await c.run("admit", "bob", "key", "prompt");
    const pid = await c.run("pid");
    const {
      rows: [terminated],
    } = await db.query(
      "SELECT pg_terminate_backend(pid) AS ok FROM pg_stat_activity WHERE pid = $1 AND datname = current_database() AND pid <> pg_backend_pid()",
      [pid],
    );
    assert.equal(terminated?.ok, true);
    await assert.rejects(
      c.run("poll", pending.id, pending.fence),
      /Fixture worker operation failed/,
    );
    await db.query(
      "UPDATE run SET lease_until = clock_timestamp() - interval '1 second' WHERE id = $1",
      [pending.id],
    );
    assert.equal(await observer.run("recover"), "released");
    assert.equal(
      await observer.run("open", pending.id, pending.fence, provider),
      false,
    );
    assert.equal(providerCalls, 1);
    pass(
      "database connection interruption and safe pre-dispatch recovery without replay",
    );

    const replacement = startWorker(url.toString(), workers);
    const last = await replacement.run("admit", "bob", "another-key", "prompt");
    assert.equal(BigInt(last.fence), BigInt(pending.fence) + 1n);
    assert.equal(
      await replacement.run("open", last.id, last.fence, provider),
      true,
    );
    response.end("data: terminal simulator event\n\n");
    const terminal = await Promise.all([
      replacement.run("finish", last.id, last.fence, 7),
      observer.run("finish", last.id, last.fence, 7),
    ]);
    assert.deepEqual(terminal.toSorted(), ["COMPLETED", "stale"]);
    assert.equal(
      await observer.run("admit", "alice", "key", "prompt"),
      "duplicate",
    );
    const {
      rows: [ledger],
    } = await db.query(
      "SELECT count(*)::int AS admissions, sum(usage)::int AS usage FROM run",
    );
    assert.deepEqual(ledger, { admissions: 3, usage: 7 });
    assert.equal(providerCalls, 2);
    pass(
      "concurrent terminal compare-and-set, monotonic fences and retained admission and usage accounting",
    );
  } finally {
    for (const child of workers) {
      if (child.exitCode === null && child.signalCode === null) {
        const ended = once(child, "exit");
        child.kill();
        await ended;
      }
    }
    mock.closeAllConnections();
    if (mock.listening) await new Promise((resolve) => mock.close(resolve));
    await db?.end();
    if (created) await admin.query('DROP DATABASE "' + name + '" WITH (FORCE)');
    await admin.end();
  }
}

try {
  if (process.argv[2] === "worker") await worker();
  else await run();
} catch (error) {
  // Report a safe location without dumping database connection parameters.
  if (error instanceof Error)
    console.error(
      error.name,
      error.stack
        ?.split("\n")
        .find(
          (line) =>
            line.includes("executor-experiment.mjs") &&
            line.trimStart().startsWith("at"),
        ),
    );
  process.exitCode = 1;
}
