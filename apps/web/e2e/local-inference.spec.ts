import { createServer } from "node:http";
import type { Server, ServerResponse } from "node:http";
import { expect, test } from "@playwright/test";

const origin = "http://127.0.0.1:3000";
const modelId = "sensenova-6.8-flash-lite";
let fixture: Server;
let activeResponse: ServerResponse | undefined;
const fixtureRequests: string[] = [];
let rejectRun = false;
let holdFirstDelta = false;
let failStream = false;

test.beforeAll(async () => {
  fixture = createServer((request, response) => {
    fixtureRequests.push(`${request.method} ${request.url}`);
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Idempotency-Key, X-Elfi-Local",
    );
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Cache-Control", "no-store");
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    if (request.url === "/local/session") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ authenticated: true }));
      return;
    }
    if (request.url === "/local/models") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          models: [
            {
              id: modelId,
              name: "SenseNova 6.8 Flash Lite",
              preview: true,
              thinking: { kind: "unverified" },
            },
          ],
        }),
      );
      return;
    }
    if (request.url === "/local/runs" && request.method === "POST") {
      if (rejectRun) {
        response.writeHead(429, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: "fixture only" }));
        return;
      }
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
      });
      response.write(
        `data: ${JSON.stringify({ version: 1, type: "run.started", runId: "fixture-run", sequence: 1 })}\n\n`,
      );
      if (failStream) {
        response.end(
          `data: ${JSON.stringify({ version: 1, type: "run.failed", runId: "fixture-run", sequence: 2, code: "PROVIDER_UNAVAILABLE" })}\n\n`,
        );
        return;
      }
      if (holdFirstDelta) {
        activeResponse = response;
        return;
      }
      response.write(
        `data: ${JSON.stringify({ version: 1, type: "message.delta", runId: "fixture-run", sequence: 2, content: "Fixture partial answer" })}\n\n`,
      );
      activeResponse = response;
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) =>
    fixture.listen(4100, "127.0.0.1", resolve),
  );
});

test.beforeEach(() => {
  rejectRun = false;
  holdFirstDelta = false;
  failStream = false;
  activeResponse = undefined;
});

test.afterAll(async () => {
  activeResponse?.end();
  await new Promise<void>((resolve) => fixture.close(() => resolve()));
});

test("protected local UI renders fixture streaming and completion", async ({
  page,
}) => {
  const failedRequests: string[] = [];
  const browserErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("requestfailed", (request) => {
    if (request.url().includes("/local/"))
      failedRequests.push(request.failure()?.errorText ?? "unknown");
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await expect(page.getByText("SenseNova 6.8 Flash Lite")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Send message" }),
  ).toBeDisabled();
  await expect(page.getByLabel(/thinking/i)).toHaveCount(0);
  await page.screenshot({
    path: "test-results/elfi-local-model-fixture.png",
    fullPage: true,
  });
  await page
    .getByRole("textbox", { name: "Message ELFI CHAT" })
    .fill("Fixture question");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Fixture partial answer"))
    .toBeVisible()
    .catch(() => {
      throw new Error(
        `Local fixture request failed: ${failedRequests.join(", ")}; browser: ${browserErrors.join(" | ")}; requests: ${fixtureRequests.join(" | ")}`,
      );
    });
  await expect(
    page.getByRole("button", { name: "Stop response" }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/elfi-local-streaming-fixture.png",
    fullPage: true,
  });
  activeResponse?.write(
    `data: ${JSON.stringify({ version: 1, type: "message.delta", runId: "fixture-run", sequence: 3, content: " completed" })}\n\n`,
  );
  activeResponse?.write(
    `data: ${JSON.stringify({ version: 1, type: "run.completed", runId: "fixture-run", sequence: 4 })}\n\n`,
  );
  activeResponse?.end();
  await expect(
    page.getByText("Fixture partial answer completed"),
  ).toBeVisible();
  await expect(
    page.locator(".lattice-label", { hasText: "Responded in" }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/elfi-local-completed-fixture.png",
    fullPage: true,
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(1366);
});

test("thinking lattice follows actual fixture lifecycle in light, dark, and mobile layouts", async ({
  page,
}) => {
  holdFirstDelta = true;
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "Message ELFI CHAT" })
    .fill("Fixture timing question");
  await page.getByRole("button", { name: "Send message" }).click();
  const indicator = page.locator('.lattice-loader[data-status="working"]');
  await expect(indicator).toBeVisible();
  await expect(
    page.locator(".lattice-label", { hasText: "Thinking" }),
  ).toBeVisible();
  await expect(page.locator(".assistant-markdown")).toHaveCount(0);
  await page.screenshot({
    path: "test-results/elfi-thinking-light-fixture.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-theme-transition",
    "active",
  );
  await page.screenshot({
    path: "test-results/elfi-thinking-dark-fixture.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(indicator).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: "test-results/elfi-thinking-mobile-fixture.png",
    fullPage: true,
  });
  activeResponse?.write(
    `data: ${JSON.stringify({ version: 1, type: "message.delta", runId: "fixture-run", sequence: 2, content: "Actual fixture text" })}\n\n`,
  );
  await expect(page.getByText("Actual fixture text")).toBeVisible();
  await expect(
    page.locator('.lattice-loader[data-status="done"]'),
  ).toBeVisible();
  activeResponse?.end(
    `data: ${JSON.stringify({ version: 1, type: "run.completed", runId: "fixture-run", sequence: 3 })}\n\n`,
  );
  await expect(page.getByText(/Total response/)).toBeVisible();
  await page.screenshot({
    path: "test-results/elfi-timed-completed-fixture.png",
    fullPage: true,
  });
});

test("a stream failure before text freezes an error indicator", async ({
  page,
}) => {
  failStream = true;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "Message ELFI CHAT" })
    .fill("Fixture failure question");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(
    page.locator('.lattice-loader[data-status="error"]'),
  ).toBeVisible();
  await expect(page.locator(".message-error")).toContainText(
    "AI provider is temporarily unavailable. Error code: PROVIDER_UNAVAILABLE.",
  );
  await expect(page.locator(".chat-error")).toHaveCount(0);
  await expect(page.locator(".assistant-markdown")).toHaveCount(0);
  await page.screenshot({
    path: "test-results/elfi-thinking-error-fixture.png",
    fullPage: true,
  });
});

test("reduced motion keeps the waiting status readable without a running lattice animation", async ({
  page,
}) => {
  holdFirstDelta = true;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "Message ELFI CHAT" })
    .fill("Fixture reduced motion");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(
    page.locator('.lattice-loader[data-status="working"]'),
  ).toBeVisible();
  expect(
    await page
      .locator(".lattice-lit")
      .first()
      .evaluate((element) => getComputedStyle(element).animationName),
  ).toBe("none");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.getByRole("button", { name: "Stop response" }).click();
  await expect(
    page.locator('.lattice-loader[data-status="cancelled"]'),
  ).toBeVisible();
  activeResponse?.end();
});

test("local request rejection keeps the draft and shows a safe error", async ({
  page,
}) => {
  rejectRun = true;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const draft = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  await expect(page.getByText("SenseNova 6.8 Flash Lite")).toBeVisible();
  await draft.fill("Keep this fixture draft");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.locator(".chat-error")).toContainText(
    "Local request limit reached",
  );
  await expect(draft).toHaveValue("Keep this fixture draft");
  await expect(page.getByText("fixture only")).toHaveCount(0);
  await page.screenshot({
    path: "test-results/elfi-local-error-fixture.png",
    fullPage: true,
  });
});

test("Stop preserves fixture output and releases the local stream", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByText("SenseNova 6.8 Flash Lite")).toBeVisible();
  await page
    .getByRole("textbox", { name: "Message ELFI CHAT" })
    .fill("Fixture stop question");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Fixture partial answer")).toBeVisible();
  await page.getByRole("button", { name: "Stop response" }).click();
  await expect(
    page.locator(".lattice-label", { hasText: "Generation stopped after" }),
  ).toBeVisible();
  await expect(page.getByText("Fixture partial answer")).toBeVisible();
  await page.screenshot({
    path: "test-results/elfi-thinking-interrupted-fixture.png",
    fullPage: true,
  });
  await expect(page.getByRole("button", { name: "Stop response" })).toHaveCount(
    0,
  );
  activeResponse?.end();
});
