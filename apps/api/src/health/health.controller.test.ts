import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { Test } from "@nestjs/testing";
import { HttpStatus } from "@nestjs/common";
import { HealthController, type ReadinessProbe } from "./health.controller.js";
import { ErrorFilter } from "../http/error.filter.js";

async function startHealthServer(probe: ReadinessProbe) {
  const module = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [{ provide: "DATABASE_READINESS", useValue: probe }],
  }).compile();
  const app = module.createNestApplication();
  app.useGlobalFilters(new ErrorFilter());
  await app.listen(0, "127.0.0.1");
  const address: unknown = app.getHttpServer().address();
  if (
    !address ||
    typeof address !== "object" ||
    !("port" in address) ||
    typeof address.port !== "number"
  ) {
    await app.close();
    throw new Error("Test server did not bind to a TCP port");
  }
  return { app, baseUrl: `http://127.0.0.1:${address.port}` };
}

describe("health endpoints", () => {
  it("reports liveness and database readiness independently", async () => {
    const server = await startHealthServer({ isReady: async () => false });
    try {
      const live = await fetch(`${server.baseUrl}/health/live`);
      const ready = await fetch(`${server.baseUrl}/health/ready`);
      expect(live.status).toBe(HttpStatus.OK);
      expect(await live.json()).toEqual({ status: "ok" });
      expect(ready.status).toBe(HttpStatus.SERVICE_UNAVAILABLE);
      expect(await ready.json()).toMatchObject({
        error: { code: "SERVICE_UNAVAILABLE" },
      });
    } finally {
      await server.app.close();
    }
  });

  it("reports readiness when the database probe succeeds", async () => {
    const server = await startHealthServer({ isReady: async () => true });
    try {
      const ready = await fetch(`${server.baseUrl}/health/ready`);
      expect(ready.status).toBe(HttpStatus.OK);
      expect(await ready.json()).toEqual({ status: "ok" });
    } finally {
      await server.app.close();
    }
  });
});
