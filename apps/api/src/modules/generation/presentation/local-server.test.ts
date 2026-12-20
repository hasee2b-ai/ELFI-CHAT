import { afterEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { GenerationEngine } from "../application/generation-engine.js";
import { parseGenerationLimits } from "../application/validation.js";
import { LocalAdmission } from "../infrastructure/local-admission.js";
import { createSenseNovaCatalog } from "../infrastructure/sensenova-catalog.js";
import { createLocalInferenceServer } from "./local-server.js";
import type { AIProvider } from "../application/contracts.js";
import { PersistentGeneration } from "../../conversations/application/persistent-generation.js";
import type { ConversationRepository } from "../../conversations/application/contracts.js";

const origin = "http://127.0.0.1:3000";
const accessSecret = "fixture-local-access-secret-32-characters";
const modelId = "sensenova-6.8-flash-lite";
const active: Server[] = [];

afterEach(async () => {
  await Promise.all(
    active
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
  );
});

async function harness() {
  let calls = 0;
  let now = 0;
  const provider: AIProvider = {
    id: "fixture-only",
    async *stream() {
      calls++;
      yield { type: "text_delta", text: "fixture answer" };
    },
  };
  const limits = parseGenerationLimits({
    maxConcurrent: 1,
    maxRequestsPerWindow: 2,
  });
  const { catalog, publicModel } = createSenseNovaCatalog(
    modelId,
    "international",
  );
  const engine = new GenerationEngine(
    provider,
    catalog,
    new LocalAdmission(limits, () => now),
    limits,
  );
  const remembered = new Map<string, string>();
  const repository: ConversationRepository = {
    async ensureLocalPrincipal() {},
    async list() {
      return { items: [] };
    },
    async get() {
      return null;
    },
    async completedContext() {
      return [];
    },
    async regenerationTarget() {
      return null;
    },
    async findIdempotency(_owner, key) {
      const requestHash = remembered.get(key);
      return requestHash ? { requestHash } : null;
    },
    async accept(input) {
      remembered.set(input.key, input.requestHash);
      return {
        conversationId: "11111111-1111-4111-8111-111111111111",
        userMessageId: "22222222-2222-4222-8222-222222222222",
        assistantMessageId: "33333333-3333-4333-8333-333333333333",
      };
    },
    async markRunning() {},
    async finish() {
      return true;
    },
    async recoverInterrupted() {
      return 0;
    },
    async close() {},
  };
  const server = createLocalInferenceServer({
    accessSecret,
    webOrigin: origin,
    principalId: "11111111-1111-4111-8111-111111111111",
    repository,
    generation: new PersistentGeneration(repository, engine, limits),
    accessReady: () => true,
    limits,
    publicModel,
  });
  active.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture server did not bind");
  const base = `http://127.0.0.1:${address.port}`;
  const headers = { Origin: origin, "X-Elfi-Local": "1" };
  async function unlock() {
    const response = await fetch(`${base}/local/session`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ secret: accessSecret }),
    });
    expect(response.status).toBe(204);
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    if (!cookie) throw new Error("Missing fixture session cookie");
    return cookie;
  }
  return {
    base,
    headers,
    unlock,
    engine,
    setAdmissionTime(value: number) {
      now = value;
    },
    get calls() {
      return calls;
    },
  };
}

describe("protected local inference boundary", () => {
  it("returns a safe rolling-window retry time before dispatch and recovers at expiry", async () => {
    const app = await harness();
    const cookie = await app.unlock();
    const send = (key: string) =>
      fetch(`${app.base}/local/runs`, {
        method: "POST",
        headers: {
          ...app.headers,
          Cookie: cookie,
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify({ modelId, text: "fixture question" }),
      });
    for (const key of ["quota_fixture_1", "quota_fixture_2"]) {
      const accepted = await send(key);
      expect(accepted.status).toBe(200);
      expect(await accepted.text()).toContain("run.completed");
    }
    app.setAdmissionTime(3_598_500);
    const rejected = await send("quota_fixture_3");
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get("retry-after")).toBe("2");
    expect(rejected.headers.get("access-control-expose-headers")).toBe(
      "Retry-After",
    );
    expect(await rejected.json()).toMatchObject({
      error: { code: "QUOTA_EXCEEDED" },
    });
    expect(app.calls).toBe(2);
    app.setAdmissionTime(3_600_000);
    const retried = await send("quota_fixture_3");
    expect(retried.status).toBe(200);
    expect(await retried.text()).toContain("run.completed");
    expect(app.calls).toBe(3);
  });
  it("rejects missing sessions, wrong origins, client identity headers, and wrong access secrets", async () => {
    const app = await harness();
    const noSession = await fetch(`${app.base}/local/models`, {
      headers: app.headers,
    });
    expect(noSession.status).toBe(401);
    const wrongOrigin = await fetch(`${app.base}/local/session`, {
      method: "POST",
      headers: {
        Origin: "http://evil.invalid",
        "X-Elfi-Local": "1",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ secret: accessSecret }),
    });
    expect(wrongOrigin.status).toBe(403);
    const wrongSecret = await fetch(`${app.base}/local/session`, {
      method: "POST",
      headers: {
        ...app.headers,
        "Content-Type": "application/json",
        "X-User-Id": "admin",
      },
      body: JSON.stringify({ secret: "wrong" }),
    });
    expect(wrongSecret.status).toBe(401);
    expect(app.calls).toBe(0);
  });

  it("serves only configured model metadata and a protected fixture stream", async () => {
    const app = await harness();
    const cookie = await app.unlock();
    const modelResponse = await fetch(`${app.base}/local/models`, {
      headers: { ...app.headers, Cookie: cookie },
    });
    expect(modelResponse.status).toBe(200);
    expect(await modelResponse.json()).toEqual({
      models: [
        {
          id: modelId,
          name: "SenseNova 6.8 Flash Lite",
          preview: true,
          thinking: {
            kind: "effort",
            values: ["none", "low", "medium", "high", "max"],
            default: "high",
          },
        },
      ],
    });
    const request = () =>
      fetch(`${app.base}/local/runs`, {
        method: "POST",
        headers: {
          ...app.headers,
          Cookie: cookie,
          "Content-Type": "application/json",
          "Idempotency-Key": "fixture_key_1234",
        },
        body: JSON.stringify({
          modelId,
          text: "fixture question",
        }),
      });
    const first = await request();
    expect(first.status).toBe(200);
    const stream = await first.text();
    expect(stream).toContain("event: run.started");
    expect(stream).toContain('"content":"fixture answer"');
    expect(stream).toContain("event: run.completed");
    const duplicate = await request();
    expect(duplicate.status).toBe(409);
    expect(app.calls).toBe(1);
    expect(app.engine.activeCount).toBe(0);
  });

  it("rejects unsupported request fields and oversized bodies before a provider call", async () => {
    const app = await harness();
    const cookie = await app.unlock();
    const headers = {
      ...app.headers,
      Cookie: cookie,
      "Content-Type": "application/json",
      "Idempotency-Key": "fixture_key_1234",
    };
    const unsupported = await fetch(`${app.base}/local/runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        modelId,
        text: "text",
        providerUrl: "http://evil.invalid",
      }),
    });
    expect(unsupported.status).toBe(400);
    const unlistedModel = await fetch(`${app.base}/local/runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        modelId: "unlisted-model",
        text: "text",
      }),
    });
    expect(unlistedModel.status).toBe(422);
    const inventedThinking = await fetch(`${app.base}/local/runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        modelId,
        text: "text",
        thinking: "high",
      }),
    });
    expect(inventedThinking.status).toBe(400);
    const oversized = await fetch(`${app.base}/local/runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        modelId,
        text: "x".repeat(33_000),
      }),
    });
    expect(oversized.status).toBe(413);
    expect(app.calls).toBe(0);
  });
});
