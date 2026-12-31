import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import {
  provisioningDiagnostic,
  provisioningSettings,
  runHostedProvisioning,
} from "./hosted-synthetic-provisioning.mjs";

let client;
let stage = "configuration";
let started = performance.now();
const mark = (next) => {
  stage = next;
  started = performance.now();
};
const reportFailure = (error) => {
  console.error(
    JSON.stringify(
      provisioningDiagnostic(stage, error, performance.now() - started),
    ),
  );
  process.exitCode = 1;
};
try {
  const settings = provisioningSettings(process.env, process.argv.slice(2));
  mark("connection");
  client = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: settings.url,
      max: 1,
      connectionTimeoutMillis: 5000,
    }),
  });
  console.log(
    JSON.stringify(await runHostedProvisioning(client, settings, mark)),
  );
} catch (error) {
  reportFailure(error);
} finally {
  if (client) {
    mark("disconnect");
    try {
      await client.$disconnect();
    } catch (error) {
      reportFailure(error);
    }
  }
}
