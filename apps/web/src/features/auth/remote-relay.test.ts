import { describe, expect, it, vi } from "vitest";
import { relayRequest, remoteRelayConfig } from "./remote-relay";

const config = {
  backend: "https://api.example.test",
  publicOrigin: "https://app.example.test",
  secret: "synthetic relay key",
  trustVercel: false,
};

function submit(path: string, extra: HeadersInit = {}) {
  const headers = new Headers(extra);
  headers.set("origin", config.publicOrigin);
  headers.set("content-type", "application/json");
  headers.set("x-elfi-request", "1");
  return new Request(config.publicOrigin + path, {
    method: "POST",
    headers,
    body: "{}",
  });
}

const hosted = {
  NODE_ENV: "production",
  VERCEL: "1",
  VERCEL_ENV: "production",
  VERCEL_PROJECT_PRODUCTION_URL: "elfi-fixture-web.vercel.app",
  ELFI_HOSTED_SYNTHETIC: "true",
  ELFI_AUTH_RELAY_MODE: "remote",
  ELFI_AUTH_WEB: "true",
  ELFI_RELAY_PUBLIC_ORIGIN: "https://elfi-fixture-web.vercel.app",
  ELFI_RELAY_BACKEND_ORIGIN: "https://elfi-fixture-api.vercel.app",
  ELFI_RELAY_CLIENT_IDENTITY: "shared",
  ELFI_RELAY_SECRET: Buffer.alloc(32, 7).toString("base64url"),
  ELFI_RELAY_VERCEL_BYPASS: "synthetic-protection-fixture",
} satisfies NodeJS.ProcessEnv;

describe("hosted synthetic relay", () => {
  it.each([
    { ELFI_HOSTED_SYNTHETIC: undefined },
    { ELFI_RELAY_VERCEL_BYPASS: undefined },
    { ELFI_RELAY_VERCEL_BYPASS: hosted.ELFI_RELAY_SECRET },
    { ELFI_RELAY_CLIENT_IDENTITY: "vercel-direct" },
    { VERCEL_ENV: "preview" },
    { NODE_TLS_REJECT_UNAUTHORIZED: "0" },
    { VERCEL_PROJECT_PRODUCTION_URL: "different.vercel.app" },
    { ELFI_RELAY_BACKEND_ORIGIN: "https://api.example.test" },
    { ELFI_RELAY_BACKEND_ORIGIN: "http://elfi-fixture-api.vercel.app" },
  ])("rejects incomplete or contradictory settings %j", (override) => {
    expect(() => remoteRelayConfig({ ...hosted, ...override })).toThrow();
  });

  it("passes only the configured bypass, keeps the session cookie and rejects platform query metadata", async () => {
    const relay = remoteRelayConfig(hosted);
    if (!relay) throw new Error("No hosted fixture configured");
    const request = (query = "") =>
      new Request(relay.publicOrigin + "/v1/auth/session" + query, {
        headers: {
          "x-vercel-protection-bypass": "browser-spoof",
          "x-vercel-set-bypass-cookie": "true",
          cookie: "__Host-elfi_session=fixture; protection=unrelated",
        },
      });
    const send = vi.fn<typeof fetch>(async (target, options) => {
      expect(target).toBe(relay.backend + "/v1/auth/session");
      const headers = new Headers(options?.headers);
      expect(headers.get("x-vercel-protection-bypass")).toBe(
        hosted.ELFI_RELAY_VERCEL_BYPASS,
      );
      expect(headers.get("x-vercel-set-bypass-cookie")).toBeNull();
      expect(headers.get("x-elfi-relay")).toBe(hosted.ELFI_RELAY_SECRET);
      expect(headers.get("x-elfi-client-ip")).toBe("unknown");
      expect(headers.get("cookie")).toBe("__Host-elfi_session=fixture");
      return new Response("{}", {
        headers: [
          ["Content-Type", "application/json"],
          ["Set-Cookie", "__Host-elfi_session=next; Secure; Path=/"],
          ["Set-Cookie", "platform=opaque; Secure; Path=/"],
        ],
      });
    });
    expect(
      (
        await relayRequest(
          request("?%78-vercel-set-bypass-cookie=true"),
          relay,
          send,
        )
      ).status,
    ).toBe(404);
    expect(send).not.toHaveBeenCalled();
    const response = await relayRequest(request(), relay, send);
    expect(response.headers.getSetCookie()).toEqual([
      "__Host-elfi_session=next; Secure; Path=/",
    ]);
    expect(await response.text()).toBe("{}");
  });
});

describe("authenticated remote relay", () => {
  it("rejects unsupported routes and insecure or contradictory remote configuration", async () => {
    const never = vi.fn<typeof fetch>();
    expect(
      (await relayRequest(submit("/v1/auth/register"), config, never)).status,
    ).toBe(404);
    expect(never).not.toHaveBeenCalled();
    expect(() =>
      remoteRelayConfig({
        NODE_ENV: "test",
        ELFI_AUTH_RELAY_MODE: "remote",
        ELFI_AUTH_WEB: "true",
        ELFI_RELAY_BACKEND_ORIGIN: "http://api.example.test",
        ELFI_RELAY_PUBLIC_ORIGIN: config.publicOrigin,
        ELFI_RELAY_SECRET: Buffer.alloc(32, 7).toString("base64url"),
      }),
    ).toThrow("Invalid remote account relay");
  });

  it("authenticates the fixed destination, scopes cookies and strips spoofed identity and hop-by-hop headers", async () => {
    const backend = vi
      .fn<typeof fetch>()
      .mockImplementation(async (target, options) => {
        expect(target).toBe(config.backend + "/v1/auth/login");
        expect(options?.redirect).toBe("error");
        const headers = new Headers(options?.headers);
        expect(headers.get("x-elfi-relay")).toBe(config.secret);
        expect(headers.get("x-elfi-client-ip")).toBe("unknown");
        expect(headers.get("x-forwarded-for")).toBeNull();
        expect(headers.get("cookie")).toBe("__Host-elfi_session=fixture");
        const outgoing = new Headers({ "Content-Type": "application/json" });
        outgoing.append(
          "Set-Cookie",
          "__Host-elfi_session=test; Path=/; Secure; HttpOnly; SameSite=Lax",
        );
        outgoing.append("Set-Cookie", "second=test; Path=/; Secure");
        outgoing.set("Content-Length", "2");
        return new Response("{}", { headers: outgoing });
      });
    const result = await relayRequest(
      submit("/v1/auth/login", {
        "X-Elfi-Relay": "browser value",
        "X-Elfi-Client-IP": "203.0.113.2",
        "X-Forwarded-For": "203.0.113.2",
        Cookie: "unrelated=opaque; __Host-elfi_session=fixture",
      }),
      config,
      backend,
    );
    expect(result.headers.getSetCookie()).toHaveLength(2);
    expect(result.headers.get("content-length")).toBeNull();
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.text()).toBe("{}");
  });

  it("pulls streamed events on demand and propagates downstream cancellation", async () => {
    let count = 0;
    let signal: AbortSignal | null | undefined;
    const cancelled = vi.fn();
    const backend = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_target, options) => {
        signal = options?.signal;
        expect(new Headers(options?.headers).get("idempotency-key")).toBe(
          "fixture-key",
        );
        return new Response(
          new ReadableStream(
            {
              pull(controller) {
                controller.enqueue(
                  new TextEncoder().encode("data: " + ++count + "\n\n"),
                );
              },
              cancel: cancelled,
            },
            { highWaterMark: 0 },
          ),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      });
    const result = await relayRequest(
      submit("/v1/runs", { "Idempotency-Key": "fixture-key" }),
      config,
      backend,
    );
    expect(count).toBe(0);
    const reader = result.body?.getReader();
    expect(reader).toBeDefined();
    const first = await reader?.read();
    expect(new TextDecoder().decode(first?.value)).toBe("data: 1\n\n");
    expect(count).toBe(1);
    await reader?.cancel();
    expect(cancelled).toHaveBeenCalledOnce();
    expect(signal?.aborted).toBe(true);
    expect(backend).toHaveBeenCalledOnce();
  });

  it("fails a silent upstream request without retrying it", async () => {
    const backend = vi.fn<typeof fetch>().mockImplementation(
      (_target, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(new Error("aborted")),
            { once: true },
          );
        }),
    );
    const result = await relayRequest(submit("/v1/runs"), config, backend, 15);
    expect(result.status).toBe(502);
    expect(backend).toHaveBeenCalledOnce();
  });

  it("uses platform-provided single addresses only when explicitly configured", async () => {
    const identity: (string | null)[] = [];
    const backend = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_target, options) => {
        identity.push(new Headers(options?.headers).get("x-elfi-client-ip"));
        return new Response("{}", {
          headers: { "Content-Type": "application/json" },
        });
      });
    for (const address of ["2001:db8::1", "203.0.113.3, 203.0.113.4"]) {
      const result = await relayRequest(
        submit("/v1/auth/login", {
          "X-Vercel-Forwarded-For": address,
        }),
        { ...config, trustVercel: true },
        backend,
      );
      await result.text();
    }
    expect(identity).toEqual(["2001:db8::1", "unknown"]);
  });
});
