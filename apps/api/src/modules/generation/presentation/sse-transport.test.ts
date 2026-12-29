import { createServer, type Server } from "node:http";
import { once } from "node:events";
import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../../../app.module.js";
import { GenerationEngine } from "../application/generation-engine.js";
import { parseGenerationLimits } from "../application/validation.js";
import { LocalAdmission } from "../infrastructure/local-admission.js";
import {
  handleGenerationStream,
  handlePreparedGenerationStream,
  serializeSseEvent,
} from "./sse-transport.js";
import type {
  AIProvider,
  ModelCapabilities,
} from "../application/contracts.js";

const body = {
  modelId: "fixture-text",
  messages: [{ role: "user", content: "test-only input" }],
};
const capabilities: ModelCapabilities = {
  streaming: true,
  inputModalities: ["text"],
  thinking: { kind: "unverified" },
};
const provider: AIProvider = {
  id: "fixture-provider",
  async *stream() {
    yield { type: "text_delta", text: "alpha" };
    yield { type: "text_delta", text: "beta" };
  },
};

async function fixtureServer(
  selectedProvider: AIProvider = provider,
  finishInvocation?: () => Promise<void>,
) {
  const limits = parseGenerationLimits();
  const admission = new LocalAdmission(limits);
  const engine = new GenerationEngine(
    selectedProvider,
    { get: (id) => (id === "fixture-text" ? capabilities : undefined) },
    admission,
    limits,
  );
  const server = createServer((request, response) => {
    if (request.url !== "/fixture") {
      response.writeHead(404).end();
      return;
    }
    void (async () => {
      let text = "";
      for await (const chunk of request) {
        text += chunk.toString();
        if (Buffer.byteLength(text) > limits.maxInputBytes) {
          response.writeHead(413).end();
          return;
        }
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
      const context = {
        principalId: "trusted-test-principal",
        idempotencyKey: request.headers["idempotency-key"],
      };
      if (finishInvocation) {
        await handlePreparedGenerationStream(
          engine.begin(parsed, context),
          request,
          response,
          limits,
          "safe-request-id",
          undefined,
          true,
          finishInvocation,
        );
        return;
      }
      await handleGenerationStream(
        engine,
        parsed,
        context,
        request,
        response,
        limits,
        "safe-request-id",
      );
    })().catch(() => {
      if (!response.destroyed) response.writeHead(500).end();
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture server did not bind");
  return {
    baseUrl: `http://127.0.0.1:${address.port}/fixture`,
    engine,
    admission,
    server,
  };
}

async function stop(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

async function submit(
  url: string,
  value: unknown = body,
  key = "request_1234",
  signal?: AbortSignal,
) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(value),
    signal,
  });
}

describe("isolated SSE transport", () => {
  it("drains request-scoped cleanup before ending the response", async () => {
    let notifyStarted!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fixture = await fixtureServer(provider, () => {
      notifyStarted();
      return released;
    });
    try {
      const response = await submit(fixture.baseUrl);
      let ended = false;
      const body = response.text().then((value) => {
        ended = true;
        return value;
      });
      await started;
      expect(ended).toBe(false);
      release();
      expect(await body).toContain("event: run.completed");
    } finally {
      release();
      await stop(fixture.server);
    }
  });
  it("serializes UTF-8 frames with version, sequence, and one terminal event", async () => {
    const fixture = await fixtureServer();
    try {
      const response = await submit(fixture.baseUrl);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain(
        "text/event-stream; charset=utf-8",
      );
      expect(response.headers.get("cache-control")).toContain("no-transform");
      expect(response.headers.get("x-accel-buffering")).toBe("no");
      const stream = await response.text();
      expect(stream).toContain("event: run.started\n");
      expect(stream).toContain("event: message.delta\n");
      expect(stream).toContain('"version":1');
      expect((stream.match(/event: run.completed/g) ?? []).length).toBe(1);
      expect(stream.match(/id: \d+/g)).toEqual([
        "id: 1",
        "id: 2",
        "id: 3",
        "id: 4",
      ]);
      expect(fixture.engine.activeCount).toBe(0);
    } finally {
      await stop(fixture.server);
    }
  });

  it("delivers initial frames before a controlled provider continues", async () => {
    let continueStream: (() => void) | undefined;
    const held: AIProvider = {
      id: "fixture-provider",
      async *stream() {
        yield { type: "text_delta", text: "first" };
        await new Promise<void>((resolve) => {
          continueStream = resolve;
        });
        yield { type: "text_delta", text: "second" };
      },
    };
    const fixture = await fixtureServer(held);
    try {
      const response = await submit(fixture.baseUrl);
      const reader = response.body?.getReader();
      if (!reader) throw new Error("SSE body was not readable");
      const decoder = new TextDecoder();
      let first = "";
      while (!first.includes('"content":"first"')) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("SSE ended before its first delta");
        first += decoder.decode(chunk.value);
      }
      expect(first).not.toContain('"content":"second"');
      await vi.waitFor(() => expect(continueStream).toBeTypeOf("function"));
      continueStream?.();
      let rest = "";
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        rest += decoder.decode(chunk.value);
      }
      expect(rest).toContain('"content":"second"');
      expect(rest).toContain("event: run.completed");
    } finally {
      await stop(fixture.server);
    }
  });

  it("rejects invalid input before SSE headers with a stable safe error", async () => {
    const fixture = await fixtureServer();
    try {
      const response = await submit(fixture.baseUrl, {
        ...body,
        messages: [{ role: "system", content: "secret" }],
      });
      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toContain(
        "application/json",
      );
      const payload = await response.json();
      expect(payload).toEqual({
        error: {
          code: "INVALID_REQUEST",
          message: "Invalid generation request",
          requestId: "safe-request-id",
        },
      });
      expect(JSON.stringify(payload)).not.toContain("secret");
    } finally {
      await stop(fixture.server);
    }
  });

  it("emits a safe post-header failure without raw provider diagnostics", async () => {
    const broken: AIProvider = {
      id: "fixture-provider",
      async *stream() {
        yield { type: "text_delta", text: "partial" };
        throw new Error("private upstream body");
      },
    };
    const fixture = await fixtureServer(broken);
    try {
      const response = await submit(fixture.baseUrl);
      const stream = await response.text();
      expect(stream).toContain("event: message.delta");
      expect(stream).toContain("event: run.failed");
      expect((stream.match(/event: run.failed/g) ?? []).length).toBe(1);
      expect(stream).not.toContain("private upstream body");
      expect(fixture.admission.activeCount).toBe(0);
    } finally {
      await stop(fixture.server);
    }
  });

  it("cancels and releases resources after a client disconnect", async () => {
    const stalled: AIProvider = {
      id: "fixture-provider",
      async *stream({ signal }) {
        yield { type: "text_delta", text: "partial" };
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      },
    };
    const fixture = await fixtureServer(stalled);
    const abort = new AbortController();
    try {
      const response = await submit(
        fixture.baseUrl,
        body,
        "request_1234",
        abort.signal,
      );
      expect(response.status).toBe(200);
      await response.body?.getReader().read();
      abort.abort();
      await vi.waitFor(() => expect(fixture.admission.activeCount).toBe(0));
    } finally {
      await stop(fixture.server);
    }
  });

  it("escapes data into one SSE data line", () => {
    const frame = serializeSseEvent({
      type: "message.delta",
      runId: "fixture-run",
      sequence: 2,
      content: "first\nevent: run.completed",
    });
    expect(frame.match(/\nevent:/g)).toHaveLength(1);
    expect(frame).toContain("first\\nevent: run.completed");
  });
});

describe("production access boundary", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalWebOrigin = process.env.WEB_ORIGIN;
  afterEach(() => {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalWebOrigin === undefined) delete process.env.WEB_ORIGIN;
    else process.env.WEB_ORIGIN = originalWebOrigin;
  });

  it("does not mount a public generation or cancellation route", async () => {
    process.env.DATABASE_URL =
      "postgresql://fixture:placeholder@localhost:1/fixture";
    process.env.WEB_ORIGIN = "http://localhost:3000";
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = module.createNestApplication();
    await app.listen(0, "127.0.0.1");
    const address: unknown = app.getHttpServer().address();
    if (
      !address ||
      typeof address !== "object" ||
      !("port" in address) ||
      typeof address.port !== "number"
    ) {
      await app.close();
      throw new Error("Test API did not bind");
    }
    try {
      const url = `http://127.0.0.1:${address.port}`;
      expect(
        (
          await fetch(`${url}/v1/conversations/fixture/runs`, {
            method: "POST",
          })
        ).status,
      ).toBe(404);
      expect(
        (await fetch(`${url}/v1/runs/fixture/cancel`, { method: "POST" }))
          .status,
      ).toBe(404);
    } finally {
      await app.close();
    }
  });
});
