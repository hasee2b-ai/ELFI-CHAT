import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { PrismaPg } from "@prisma/adapter-pg";
import { chromium, expect } from "@playwright/test";
import sharp from "sharp";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { PrismaAuthRepository } from "../dist/modules/auth/infrastructure/prisma-auth-repository.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";

const database = new URL(process.env.TEST_DATABASE_URL);
assert.equal(process.env.DATABASE_URL, database.href);
assert.ok(["localhost", "127.0.0.1"].includes(database.hostname));
assert.match(database.pathname, /^\/elfi_request_test_[a-f0-9]{12}$/);
assert.equal(
  Object.keys(process.env).some((key) => /^SENSENOVA_/i.test(key)),
  false,
);

const secret = randomBytes(32).toString("base64url");
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: database.href, max: 3 }),
});
const password = "Synthetic remote upload fixture only";
const processes = [];
const limit = 5 * 1024 * 1024;
const chunkSize = 2 * 1024 * 1024;
const ports = new Set([3000, 4000]);
let web, api, otherApi, alice, bob;
let nextEnvBefore;
const nextEnv = new URL("../../web/next-env.d.ts", import.meta.url);

async function freeOrigin() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (ports.has(port)) return freeOrigin();
  ports.add(port);
  return `http://127.0.0.1:${port}`;
}

async function ready(url, child) {
  const end = performance.now() + 60_000;
  while (performance.now() < end && child.exitCode === null) {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5_000),
    }).catch(() => null);
    if (response?.ok) {
      await response.body?.cancel();
      return;
    }
    await wait(200);
  }
  throw new Error("Synthetic local server was not ready");
}

async function startApi(origin, name) {
  const child = fork(
    fileURLToPath(new URL("./request-execution-worker.mjs", import.meta.url)),
    ["serve"],
    {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: {
        ...process.env,
        NODE_ENV: "test",
        HOST: "127.0.0.1",
        PORT: new URL(origin).port,
        WEB_ORIGIN: web,
        ELFI_AUTH_ENABLED: "true",
        ELFI_AUTH_HTTP_LOOPBACK: "true",
        ELFI_AUTH_REGISTRATION: "false",
        ELFI_AUTH_PAID_INFERENCE: "false",
        ELFI_AUTH_EXECUTION_MODE: "request-scoped",
        ELFI_AUTH_REQUEST_FIXTURE_DELAY_MS: "6500",
        ELFI_AUTH_DAILY_CEILING: "15",
        ELFI_AUTH_RELAY_MODE: "remote",
        ELFI_RELAY_SECRET: secret,
        DATABASE_URL:
          database.href +
          (database.search ? "&" : "?") +
          "application_name=elfi-relay-" +
          name,
        TEST_DATABASE_URL:
          database.href +
          (database.search ? "&" : "?") +
          "application_name=elfi-relay-" +
          name,
      },
    },
  );
  processes.push(child);
  await Promise.race([
    once(child, "message", { signal: AbortSignal.timeout(30_000) }),
    once(child, "exit").then(() => {
      throw new Error("Remote fixture API exited");
    }),
  ]);
}

function post(
  path,
  { owner, body = {}, headers = {}, origin = web, at = web, signal } = {},
) {
  const binary = Buffer.isBuffer(body);
  return fetch(at + path, {
    method: "POST",
    headers: {
      ...(owner ? { Cookie: owner.cookie } : {}),
      Origin: origin,
      "X-Elfi-Request": "1",
      "Content-Type": binary ? "application/octet-stream" : "application/json",
      ...headers,
    },
    body: binary ? body : JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(25_000),
    redirect: "manual",
  });
}

async function account(name) {
  const email = `relay-${name}@example.test`;
  const repository = new PrismaAuthRepository(db);
  await repository.register(email, await new PasswordHasher().hash(password));
  const { principalId } = await db.userAccount.update({
    where: { emailNormalized: email },
    data: { generationEnabled: true },
  });
  const login = await post("/v1/auth/login", { body: { email, password } });
  assert.equal(login.status, 200);
  const cookies = login.headers.getSetCookie();
  assert.equal(cookies.length, 1);
  assert.match(cookies[0], /Path=\/; HttpOnly; SameSite=Lax; Max-Age=/);
  assert.doesNotMatch(cookies[0], /Domain=/i);
  await login.json();
  return { principalId, cookie: cookies[0].split(";")[0], email };
}

async function begin(owner, size, at) {
  return post("/v1/uploads", {
    owner,
    at,
    body: { size, filename: "synthetic fixture.png" },
    ...(at
      ? { headers: { "X-Elfi-Relay": secret, "X-Elfi-Client-IP": "unknown" } }
      : {}),
  });
}

async function uploadId(owner, size) {
  const response = await begin(owner, size);
  assert.equal(response.status, 201);
  return (await response.json()).data.id;
}

function put(id, position, body, owner = alice) {
  return post(`/v1/uploads/${id}/chunks/${position}`, { owner, body });
}

function finish(id, owner = alice, at = web) {
  const headers =
    at !== web ? { "X-Elfi-Relay": secret, "X-Elfi-Client-IP": "unknown" } : {};
  return post(`/v1/uploads/${id}/finalize`, { owner, at, headers });
}

function cancel(id, owner = alice) {
  return post(`/v1/uploads/${id}/cancel`, { owner });
}

async function paddedImage() {
  const image = await sharp({
    create: { width: 18, height: 14, channels: 3, background: "#348260" },
  })
    .png()
    .toBuffer();
  const extra = Buffer.alloc(limit - image.length);
  extra.writeUInt32BE(extra.length - 12);
  extra.write("npAd", 4, "ascii");
  extra.writeUInt32BE(crc32(extra.subarray(4, -4)), extra.length - 4);
  return Buffer.concat([image.subarray(0, -12), extra, image.subarray(-12)]);
}

before(async () => {
  [web, api, otherApi] = await Promise.all([
    freeOrigin(),
    freeOrigin(),
    freeOrigin(),
  ]);
  await startApi(api, "a");
  await startApi(otherApi, "b");
  const webDirectory = fileURLToPath(new URL("../../web", import.meta.url));
  nextEnvBefore = await readFile(nextEnv);
  await mkdir(new URL("../../web/.next/", import.meta.url), {
    recursive: true,
  });
  await writeFile(
    new URL("../../web/.next/relay-fixture-tsconfig.json", import.meta.url),
    JSON.stringify({
      extends: "../tsconfig.json",
      include: ["../next-env.d.ts", "../src/**/*.ts", "../src/**/*.tsx"],
    }),
  );
  const child = fork(
    fileURLToPath(new URL("./remote-relay-web.mjs", import.meta.url)),
    [],
    {
      cwd: webDirectory,
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([key]) =>
              !/^(?:TEST_)?DATABASE_URL$|^ELFI_(?:AUTH|RELAY)_/i.test(key),
          ),
        ),
        NODE_ENV: "development",
        ELFI_AUTH_WEB: "true",
        ELFI_AUTH_HTTP_LOOPBACK: "true",
        ELFI_AUTH_RELAY_MODE: "remote",
        ELFI_RELAY_LOCAL_FIXTURE: "true",
        ELFI_RELAY_BACKEND_ORIGIN: api,
        ELFI_RELAY_PUBLIC_ORIGIN: web,
        ELFI_RELAY_SECRET: secret,
        NEXT_PUBLIC_ELFI_LOCAL_INFERENCE: "false",
        ELFI_TEST_WORKSPACE_PREVIEW: "false",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  );
  processes.push(child);
  await ready(web + "/login", child);
  alice = await account("alice");
  bob = await account("bob");
});

after(async () => {
  try {
    await Promise.all(
      processes.map(async (child) => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const exited = once(child, "exit", {
          signal: AbortSignal.timeout(8000),
        });
        if (child.connected) child.disconnect();
        else child.kill();
        try {
          await exited;
        } catch {
          const stopped = once(child, "exit", {
            signal: AbortSignal.timeout(3000),
          });
          child.kill();
          await stopped;
        }
      }),
    );
  } finally {
    const current = await readFile(nextEnv, "utf8").catch(() => "");
    if (nextEnvBefore && current.includes('import "./.next/relay-fixture/'))
      await writeFile(nextEnv, nextEnvBefore);
    await db.$disconnect();
  }
});

test("rejects direct private ingress, spoofed internal headers, unexpected targets and cross-origin writes", async () => {
  const session = "/v1/auth/session";
  assert.equal(
    (await fetch(api + session, { headers: { Cookie: alice.cookie } })).status,
    403,
  );
  assert.equal(
    (
      await fetch(api + session, {
        headers: {
          Cookie: alice.cookie,
          "X-Elfi-Relay": "invalid",
          "X-Elfi-Client-IP": "192.0.2.1",
        },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(web + session, {
        headers: {
          "X-Elfi-Relay": "invalid",
          "X-Elfi-Client-IP": "192.0.2.1",
        },
      })
    ).status,
    401,
  );
  const current = await fetch(web + session, {
    headers: { Cookie: alice.cookie },
  });
  assert.equal(current.status, 200);
  assert.equal(current.headers.get("cache-control"), "private, no-store");
  assert.equal((await current.json()).data.email, alice.email);
  assert.equal((await fetch(web + "/v1/https://example.test")).status, 404);
  assert.equal((await fetch(web + session, { method: "DELETE" })).status, 405);
  assert.equal(
    (
      await post("/v1/auth/logout", {
        owner: alice,
        origin: "https://example.test",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await post("/v1/auth/logout", {
        owner: alice,
        headers: { "X-Elfi-Request": "0" },
      })
    ).status,
    403,
  );
  const signedOut = await fetch(web + "/app", { redirect: "manual" });
  assert.equal(signedOut.status, 307);
  assert.match(signedOut.headers.get("location"), /^\/login/);
  assert.equal((await fetch(web + "/register")).status, 404);
});

test("accepts exactly 5 MiB, reordered raw chunks, identical duplicates, and one final attachment across processes", async () => {
  const bytes = await paddedImage();
  assert.equal(bytes.length, limit);
  const id = await uploadId(alice, bytes.length);
  assert.equal((await finish(id)).status, 409);
  assert.equal((await put(id, 2, bytes.subarray(2 * chunkSize))).status, 204);
  assert.equal(
    (await put(id, 0, bytes.subarray(0, chunkSize), bob)).status,
    404,
  );
  for (const offset of [0, 0, 1])
    assert.equal(
      (
        await put(
          id,
          offset,
          bytes.subarray(offset * chunkSize, (offset + 1) * chunkSize),
        )
      ).status,
      204,
    );
  const conflict = Buffer.from(bytes.subarray(0, chunkSize));
  conflict[0] = 0;
  assert.equal((await put(id, 0, conflict)).status, 409);
  const both = await Promise.all([finish(id), finish(id, alice, otherApi)]);
  assert.ok(both.every((response) => [201, 409].includes(response.status)));
  const successes = both.filter((response) => response.status === 201);
  assert.ok(successes.length);
  const saved = (await successes[0].json()).data;
  const repeated = await finish(id);
  assert.equal(repeated.status, 201);
  assert.equal((await repeated.json()).data.id, saved.id);
  assert.equal(await db.imageUploadChunk.count({ where: { uploadId: id } }), 0);
  assert.equal(
    await db.imageAttachment.count({ where: { ownerId: alice.principalId } }),
    1,
  );
  const image = await fetch(web + "/v1/attachments/" + saved.id, {
    headers: { Cookie: alice.cookie },
  });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.equal(image.headers.get("cache-control"), "private, no-store");
  const normalized = Buffer.from(await image.arrayBuffer());
  assert.ok(normalized.length < 4096);
  assert.equal(
    (
      await fetch(web + "/v1/attachments/" + saved.id, {
        headers: { Cookie: bob.cookie },
      })
    ).status,
    404,
  );

  const pixels = Buffer.alloc(1290 * 1290 * 3);
  let sample = 187423;
  for (let index = 0; index < pixels.length; index++) {
    sample ^= sample << 13;
    sample ^= sample >>> 17;
    sample ^= sample << 5;
    pixels[index] = sample & 255;
  }
  const largePng = await sharp(pixels, {
    raw: { width: 1290, height: 1290, channels: 3 },
  })
    .png()
    .toBuffer();
  assert.ok(largePng.length > 4.5 * 1024 * 1024 && largePng.length <= limit);
  const largeId = await uploadId(alice, largePng.length);
  for (let position = 0; position < 3; position++)
    assert.equal(
      (
        await put(
          largeId,
          position,
          largePng.subarray(position * chunkSize, (position + 1) * chunkSize),
        )
      ).status,
      204,
    );
  const large = await finish(largeId);
  assert.equal(large.status, 201);
  const normalizedId = (await large.json()).data.id;
  const download = await fetch(web + "/v1/attachments/" + normalizedId, {
    headers: { Cookie: alice.cookie },
  });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-length"), null);
  const returned = Buffer.from(await download.arrayBuffer());
  assert.ok(returned.length > 4.5 * 1024 * 1024);
  assert.ok(
    returned.equals(
      (
        await db.imageAttachment.findUniqueOrThrow({
          where: { id: normalizedId },
          select: { bytes: true },
        })
      ).bytes,
    ),
  );
  assert.equal((await cancel(largeId)).status, 204);
});

test("rejects oversized, invalid, expired and cancelled uploads", async () => {
  assert.equal((await begin(alice, limit + 1)).status, 400);
  assert.equal(
    (await put(randomUUID(), 0, Buffer.alloc(chunkSize + 1))).status,
    413,
  );
  const id = await uploadId(alice, 64);
  assert.equal((await put(id, 0, Buffer.alloc(63))).status, 409);
  assert.equal((await put(id, 0, Buffer.alloc(64))).status, 204);
  assert.equal((await finish(id)).status, 400);
  assert.equal(await db.imageUpload.count({ where: { id } }), 0);
  const oversizedDimensions = await sharp({
    create: { width: 5000, height: 3400, channels: 3, background: "#ffffff" },
  })
    .png()
    .toBuffer();
  const large = await uploadId(alice, oversizedDimensions.length);
  assert.equal((await put(large, 0, oversizedDimensions)).status, 204);
  assert.equal((await finish(large)).status, 400);
  const expired = await uploadId(alice, 1);
  await db.imageUpload.update({
    where: { id: expired },
    data: { expiresAt: new Date(1) },
  });
  assert.equal((await put(expired, 0, Buffer.alloc(1))).status, 404);
  const abandoned = await uploadId(alice, 1);
  assert.equal(await db.imageUpload.count({ where: { id: expired } }), 0);
  assert.equal((await cancel(abandoned, bob)).status, 404);
  assert.equal((await cancel(abandoned)).status, 204);
  assert.equal((await finish(abandoned)).status, 404);
});

test("serializes upload reservations across distinct instances at the account cap", async () => {
  const accepted = [];
  const replies = await Promise.all(
    Array.from({ length: 6 }, (_, index) =>
      begin(bob, limit, index % 2 ? otherApi : undefined),
    ),
  );
  for (const reply of replies) {
    if (reply.status === 201) accepted.push((await reply.json()).data.id);
    else assert.equal(reply.status, 429);
  }
  assert.equal(accepted.length, 4);
  for (const id of accepted) assert.equal((await cancel(id, bob)).status, 204);
});

test("relays incremental event order and preserves explicit cross-process cancellation and idempotency", async () => {
  const key = randomUUID();
  const input = {
    modelId: "sensenova-6.8-flash-lite",
    text: "Synthetic relay stream",
  };
  const run = await post("/v1/runs", {
    owner: alice,
    body: input,
    headers: { "Idempotency-Key": key },
  });
  assert.equal(run.status, 200);
  const stream = run.body.pipeThrough(new TextDecoderStream()).getReader();
  let transcript = "";
  let runId;
  try {
    do {
      const part = await stream.read();
      assert.equal(part.done, false);
      transcript += part.value;
      if (!runId) {
        const data = transcript.match(
          /data: (\{[^\n]*"type":"run\.started"[^\n]*\})\n/,
        )?.[1];
        if (data) ({ runId } = JSON.parse(data));
      }
    } while (!runId || !transcript.includes("message.delta"));
    assert.doesNotMatch(transcript, /run\.completed/);
    const cancelled = await post(`/v1/runs/${runId}/cancel`, {
      owner: alice,
      at: otherApi,
      headers: { "X-Elfi-Relay": secret, "X-Elfi-Client-IP": "unknown" },
    });
    assert.equal(cancelled.status, 204);
    for (;;) {
      const part = await stream.read();
      if (part.done) break;
      transcript += part.value;
    }
  } finally {
    await stream.cancel();
  }
  assert.match(transcript, /run\.cancelled/);
  assert.equal(
    (await db.generationRun.findUniqueOrThrow({ where: { id: runId } })).status,
    "CANCELLED",
  );
  const duplicate = await post("/v1/runs", {
    owner: alice,
    body: input,
    headers: { "Idempotency-Key": key },
  });
  assert.equal(duplicate.status, 409);
});

test("uploads at the limit from Chromium and restores the private image and synthetic response after reload", async () => {
  const owner = await account("browser");
  const browser = await chromium.launch();
  try {
    const beforeHydration = await browser.newPage({
      baseURL: web,
      javaScriptEnabled: false,
    });
    await beforeHydration.goto("/login");
    await expect(beforeHydration.locator(".auth-form")).toHaveAttribute(
      "method",
      "post",
    );
    await expect(
      beforeHydration.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeDisabled();
    await beforeHydration.close();
    const page = await browser.newPage({ baseURL: web });
    const posts = [];
    page.on("request", (request) => {
      if (request.method() === "POST") posts.push(new URL(request.url()));
    });
    await page.goto("/login");
    await expect(page.locator(".auth-form")).toHaveAttribute("method", "post");
    await page.getByLabel("Email address").fill(owner.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Attach images" }),
    ).toBeVisible({ timeout: 20_000 });
    const name = "synthetic-browser.png";
    await page.locator('input[type="file"]').setInputFiles({
      name,
      mimeType: "image/png",
      buffer: await paddedImage(),
    });
    const preview = page.getByRole("button", { name: "View " + name });
    await expect(preview).toBeVisible({ timeout: 25_000 });
    assert.equal(
      posts.filter((url) =>
        /\/v1\/uploads\/[^/]+\/chunks\/[0-2]$/.test(url.pathname),
      ).length,
      3,
    );
    assert.ok(posts.every((url) => url.origin === web));
    assert.ok(posts.every((url) => url.pathname !== "/v1/attachments"));
    await page
      .getByPlaceholder("Ask ELFI anything…")
      .fill("Private browser relay fixture");
    await page.getByRole("button", { name: "Send message" }).click();
    const answer = page.getByText(
      "Synthetic request-scoped answer. Completed.",
    );
    await expect(answer).toBeVisible({ timeout: 25_000 });
    await expect(
      page.getByRole("button", { name: "Stop response" }),
    ).toHaveCount(0);
    await page.reload();
    await expect(answer).toBeVisible({ timeout: 20_000 });
    await preview.click();
    await expect(page.getByRole("dialog", { name })).toBeVisible();
    const opened = page
      .getByRole("dialog", { name })
      .getByRole("img", { name });
    await expect
      .poll(() => opened.evaluate((image) => image.naturalWidth))
      .toBe(18);
    assert.equal(posts.filter((url) => url.pathname === "/v1/runs").length, 1);
  } finally {
    await browser.close();
  }
});

test("revokes a session across the relay and both instances", async () => {
  const logout = await post("/v1/auth/logout", { owner: alice });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.getSetCookie()[0], /Max-Age=0/);
  for (const origin of [web, otherApi]) {
    const request = await fetch(origin + "/v1/auth/session", {
      headers: {
        Cookie: alice.cookie,
        ...(origin !== web
          ? { "X-Elfi-Relay": secret, "X-Elfi-Client-IP": "unknown" }
          : {}),
      },
    });
    assert.equal(request.status, 401);
  }
});
