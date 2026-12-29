import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import next from "../../web/node_modules/next/dist/server/next.js";

if (!process.send || process.env.ELFI_RELAY_LOCAL_FIXTURE !== "true")
  throw new Error(
    "Only the isolated relay verification profile can start this web process",
  );

const hostname = "127.0.0.1";
const port = Number(new URL(process.env.ELFI_RELAY_PUBLIC_ORIGIN).port);
const app = next({
  dev: true,
  hostname,
  port,
  dir: fileURLToPath(new URL("../../web", import.meta.url)),
});
await app.prepare();
const handler = app.getRequestHandler();
const server = createServer((request, response) => {
  void handler(request, response);
});
server.listen(port, hostname);
await once(server, "listening");
await once(process, "disconnect");
server.closeAllConnections();
await new Promise((resolve) => server.close(resolve));
await app.close();
