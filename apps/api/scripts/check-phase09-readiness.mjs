import { connect, createServer } from "node:net";
import { once } from "node:events";
import { bootstrap } from "../dist/bootstrap.js";

const source = new URL(process.env.TEST_DATABASE_URL ?? "about:blank");
if (
  !["localhost", "127.0.0.1"].includes(source.hostname) ||
  !/^\/elfi_phase07_test_[a-f0-9]{12}$/.test(source.pathname)
)
  throw new Error(
    "Use the disposable database runner for readiness verification",
  );

let reachable = true;
const clients = new Set();
const databaseHost = source.hostname;
const databasePort = Number(source.port || 5432);
const relay = createServer((client) => {
  if (!reachable) {
    client.destroy();
    return;
  }
  const database = connect(databasePort, databaseHost);
  clients.add(client);
  client.pipe(database).pipe(client);
  client.on("error", () => database.destroy());
  database.on("error", () => client.destroy());
  client.once("close", () => {
    clients.delete(client);
    database.destroy();
  });
  database.once("close", () => client.destroy());
});
relay.listen(0, "127.0.0.1");
await once(relay, "listening");
const candidate = createServer().listen(0, "127.0.0.1");
await once(candidate, "listening");
const port = candidate.address().port;
await new Promise((done) => candidate.close(done));
source.hostname = "127.0.0.1";
source.port = String(relay.address().port);
Object.assign(process.env, {
  DATABASE_URL: source.toString(),
  HOST: "127.0.0.1",
  PORT: String(port),
  NODE_ENV: "test",
  WEB_ORIGIN: "http://127.0.0.1:3000",
  ELFI_AUTH_ENABLED: "false",
});
let app;
try {
  app = await bootstrap();
  await assertHealth(200);
  reachable = false;
  for (const client of clients) client.destroy();
  await assertHealth(503);
  reachable = true;
  await assertHealth(200);
  console.log(
    "Isolated PostgreSQL connection-loss and recovery: live 200 throughout, ready 200 → 503 → 200.",
  );
} finally {
  await app?.close();
  for (const client of clients) client.destroy();
  await new Promise((done) => relay.close(done));
}

async function assertHealth(readiness) {
  for (const [endpoint, expected] of [
    ["live", 200],
    ["ready", readiness],
  ]) {
    const response = await fetch(
      `http://127.0.0.1:${port}/health/${endpoint}`,
      {
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (response.status !== expected)
      throw new Error(`Unexpected ${endpoint} status: ${response.status}`);
  }
}
