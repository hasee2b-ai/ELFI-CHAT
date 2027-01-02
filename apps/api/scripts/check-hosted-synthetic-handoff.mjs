import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  provisioningDiagnostic,
  provisioningSettings,
} from "./hosted-synthetic-provisioning.mjs";
import { rotationSettings } from "./rotate-hosted-tester.mjs";

const host = "ep-fixture-pooler.c-18.us-east-1.aws.neon.tech";
const database = "elfi_request_hosted_00000011c001";
const username = "elfi_synthetic_runtime";
const fixturePassword = "fixture @:/?#[%]+";
const connection = `postgresql://${username}:${encodeURIComponent(fixturePassword)}@${host}:5432/${database}?sslmode=verify-full`;
const settings = {
  ELFI_SYNTHETIC_SEED_URL: connection,
  ELFI_SYNTHETIC_CONFIRM_DATABASE: database,
  ELFI_SYNTHETIC_CONFIRM_HOST: host,
};

function checkAccepted(values, mode = "--preflight") {
  const result = provisioningSettings(values, [mode]);
  const url = new URL(result.url);
  assert.equal(result.provision, mode === "--provision");
  assert.equal(
    result.password,
    mode === "--provision" ? "A".repeat(43) : undefined,
  );
  assert.equal(result.database, database);
  assert.equal(url.hostname, host);
  assert.equal(url.port, "5432");
  assert.equal(url.username, username);
  assert.deepEqual([...url.searchParams], [["sslmode", "verify-full"]]);
  assert.equal(decodeURIComponent(url.password), fixturePassword);
}

function checkRejected(values, category) {
  assert.throws(
    () => provisioningSettings(values, ["--preflight"]),
    (error) => {
      const result = provisioningDiagnostic("configuration", error, 0);
      assert.equal(result.stage, "configuration");
      assert.equal(result.category, category);
      assert.equal(JSON.stringify(result).includes(connection), false);
      assert.equal(JSON.stringify(result).includes(fixturePassword), false);
      return true;
    },
  );
}

if (process.argv[2] === "--rotation-stdin") {
  const mode = process.argv[3];
  const input = JSON.parse(readFileSync(0, "utf8"));
  const rotation = rotationSettings(input, [mode], process.env);
  assert.equal(rotation.database, database);
  assert.ok(
    decodeURIComponent(new URL(rotation.url).password) === fixturePassword,
  );
  assert.equal(
    typeof rotation.password,
    mode === "--preflight" ? "undefined" : "string",
  );
} else if (process.argv[2] === "--from-powershell") {
  const mode = process.argv[3];
  assert.ok(["--preflight", "--provision"].includes(mode));
  if (mode === "--preflight")
    assert.equal(process.env.ELFI_SYNTHETIC_TESTER_PASSWORD, undefined);
  if (process.argv[4] === "empty")
    checkRejected(process.env, "runtime-password-missing");
  else checkAccepted(process.env, mode);
} else {
  test("accepts the exact pooled target and a percent-encoded password", () => {
    checkAccepted(settings);
  });

  for (const [category, override] of [
    ["invalid-url", { ELFI_SYNTHETIC_SEED_URL: "" }],
    [
      "invalid-protocol",
      { ELFI_SYNTHETIC_SEED_URL: connection.replace("postgresql:", "https:") },
    ],
    [
      "invalid-pooled-host",
      { ELFI_SYNTHETIC_SEED_URL: connection.replace("-pooler", "") },
    ],
    [
      "invalid-port",
      { ELFI_SYNTHETIC_SEED_URL: connection.replace(":5432", ":5433") },
    ],
    [
      "invalid-database",
      { ELFI_SYNTHETIC_SEED_URL: connection.replace(database, "other") },
    ],
    [
      "invalid-runtime-role",
      { ELFI_SYNTHETIC_SEED_URL: connection.replace(username, "owner") },
    ],
    [
      "runtime-password-missing",
      {
        ELFI_SYNTHETIC_SEED_URL: connection.replace(
          encodeURIComponent(fixturePassword),
          "",
        ),
      },
    ],
    [
      "invalid-url-fragment",
      { ELFI_SYNTHETIC_SEED_URL: connection + "#fragment" },
    ],
    [
      "invalid-tls-query",
      { ELFI_SYNTHETIC_SEED_URL: connection.replace("verify-full", "require") },
    ],
    [
      "invalid-tls-query",
      { ELFI_SYNTHETIC_SEED_URL: connection + "&sslmode=verify-full" },
    ],
    [
      "invalid-tls-query",
      { ELFI_SYNTHETIC_SEED_URL: connection + "&host=localhost" },
    ],
    [
      "database-confirmation-mismatch",
      { ELFI_SYNTHETIC_CONFIRM_DATABASE: undefined },
    ],
    ["host-confirmation-mismatch", { ELFI_SYNTHETIC_CONFIRM_HOST: undefined }],
  ]) {
    test(`rejects configuration as ${category}`, () => {
      checkRejected({ ...settings, ...override }, category);
    });
  }
}
