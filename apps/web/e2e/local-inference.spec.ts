import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import type { Server, ServerResponse } from "node:http";
import { expect, test } from "@playwright/test";

const origin = "http://127.0.0.1:3001";
const modelId = "sensenova-6.8-flash-lite";
let fixture: Server;
let activeResponse: ServerResponse | undefined;
const fixtureRequests: string[] = [];
let rejectRun = false;
let holdFirstDelta = false;
let failStream = false;
const saved = new Map<
  string,
  {
    id: string;
    title: string;
    lastActivityAt: string;
    messages: {
      id: string;
      sequence: number;
      role: "user" | "assistant";
      content: string;
      status: "completed" | "streaming" | "interrupted" | "failed";
      errorCode?: string;
      firstTextLatencyMs?: number;
      totalDurationMs?: number;
      usage?: { inputTokens: number };
    }[];
  }
>();
let activeConversation: string | undefined;

for (const { theme, width, height, label } of [
  { theme: "light", width: 1280, height: 800, label: "desktop-light" },
  { theme: "dark", width: 1280, height: 800, label: "desktop-dark" },
  { theme: "dark", width: 390, height: 640, label: "mobile" },
] as const) {
  test(`reasoning selector supports keyboard and dismissal on ${label}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const trigger = page.getByRole("button", {
      name: "Reasoning effort: High",
    });
    await trigger.focus();
    await trigger.press("Enter");
    const menu = page.getByRole("menu", { name: "Reasoning effort" });
    await expect(menu.getByRole("menuitemradio")).toHaveCount(5);
    await expect(
      menu.getByRole("menuitemradio", { name: "High" }),
    ).toBeFocused();
    await expect(
      menu.getByRole("menuitemradio", { name: "High" }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `test-results/reasoning-${label}.png` });
    await page.keyboard.press("Home");
    await expect(
      menu.getByRole("menuitemradio", { name: "Instant" }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(
      menu.getByRole("menuitemradio", { name: "Low" }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    const low = page.getByRole("button", { name: "Reasoning effort: Low" });
    await expect(menu).toBeHidden();
    await expect(low).toBeFocused();
    await low.click();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await low.click();
    await page.locator(".topbar").click({ position: { x: 8, y: 8 } });
    await expect(menu).toBeHidden();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });
}

test("a reasoning change during streaming applies only to the next submission", async ({
  page,
}) => {
  await page.goto("/");
  const composer = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  await expect(
    page.getByRole("button", { name: "Reasoning effort: High" }),
  ).toBeVisible();
  await composer.fill("First fixture question");
  const firstRequest = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().endsWith("/local/runs"),
  );
  await page.getByRole("button", { name: "Send message" }).click();
  expect((await firstRequest).postDataJSON()).toMatchObject({
    reasoningEffort: "high",
  });
  await expect(page.getByText("Fixture partial answer")).toBeVisible();
  await page.getByRole("button", { name: "Reasoning effort: High" }).click();
  await page.getByRole("menuitemradio", { name: "Instant" }).click();
  await page.getByRole("button", { name: "Stop response" }).click();
  await composer.fill("Second fixture question");
  const secondRequest = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().endsWith("/local/runs"),
  );
  await page.getByRole("button", { name: "Send message" }).click();
  expect((await secondRequest).postDataJSON()).toMatchObject({
    reasoningEffort: "none",
  });
  await page.getByRole("button", { name: "Stop response" }).click();
});

for (const { name, width, height, theme } of [
  { name: "desktop", width: 1280, height: 720, theme: "light" },
  { name: "mobile", width: 390, height: 640, theme: "dark" },
] as const) {
  test(`restored history keeps the ${name} workspace within the viewport`, async ({
    page,
  }) => {
    const id = randomUUID();
    const lastActivityAt = new Date(0).toISOString();
    saved.set(id, {
      id,
      title: "Long restored conversation",
      lastActivityAt,
      messages: Array.from({ length: 12 }, (_, index) => ({
        id: randomUUID(),
        sequence: index + 1,
        role: index % 2 === 0 ? "user" : "assistant",
        content:
          index % 2 === 0
            ? `Fixture question ${index + 1}`
            : Array.from(
                { length: 16 },
                (_, paragraph) =>
                  `Paragraph ${paragraph + 1}. This restored assistant answer is long enough to exercise wrapping and independent transcript scrolling.`,
              ).join("\n\n"),
        status: "completed",
        ...(index % 2 === 1
          ? { firstTextLatencyMs: 240, totalDurationMs: 1800 }
          : {}),
      })),
    });
    for (let index = 0; index < 19; index++) {
      const otherId = randomUUID();
      saved.set(otherId, {
        id: otherId,
        title: `Saved conversation ${index + 1}`,
        lastActivityAt,
        messages: [],
      });
    }
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.setViewportSize({ width, height });
    await page.goto(`/?conversation=${id}`);
    await expect(page.getByText("Fixture question 11")).toBeVisible();
    await expect(
      page.locator(".transcript-scroll .lattice-loader").getByRole("status"),
    ).toHaveCount(6);
    const draft = page.getByRole("textbox", { name: "Message ELFI CHAT" });
    await draft.fill(
      Array.from({ length: 14 }, (_, index) => `Draft line ${index + 1}`).join(
        "\n",
      ),
    );
    await expect
      .poll(() => draft.evaluate((el) => el.clientHeight))
      .toBeGreaterThan(80);
    const dimensions = await page.evaluate(() => {
      const measure = (selector: string) => {
        const el = document.querySelector(selector);
        if (!el) throw new Error(`Missing ${selector}`);
        const style = getComputedStyle(el);
        return {
          client: el.clientHeight,
          scroll: el.scrollHeight,
          overflow: style.overflowY,
          minHeight: style.minHeight,
        };
      };
      return {
        viewport: innerHeight,
        document: measure("html"),
        shell: measure(".workspace"),
        main: measure(".main"),
        transcript: measure(".transcript-scroll"),
        sidebar: measure(".sidebar-body"),
      };
    });
    console.log(`${name} restored layout: ${JSON.stringify(dimensions)}`);
    expect(dimensions.document.scroll).toBeLessThanOrEqual(
      dimensions.viewport + 1,
    );
    expect(dimensions.shell.scroll).toBeLessThanOrEqual(
      dimensions.viewport + 1,
    );
    expect(dimensions.transcript.scroll).toBeGreaterThan(
      dimensions.transcript.client,
    );
    const transcript = page.locator(".transcript-scroll");
    await transcript.evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect.poll(() => transcript.evaluate((el) => el.scrollTop)).toBe(0);
    await transcript.hover();
    await page.mouse.wheel(0, 250);
    await expect
      .poll(() => transcript.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    await expect(page.locator(".topbar")).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".composer-wrap")).toBeInViewport({ ratio: 1 });
    const transcriptOffset = await transcript.evaluate((el) => el.scrollTop);
    if (name === "mobile") {
      await page.getByRole("button", { name: "Open navigation" }).click();
    }
    const sidebar = page.locator(".sidebar-body");
    await expect(page.locator(".sidebar-header")).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".sidebar-footer")).toBeInViewport({ ratio: 1 });
    await sidebar.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect
      .poll(() => sidebar.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    expect(await transcript.evaluate((el) => el.scrollTop)).toBe(
      transcriptOffset,
    );
    expect(await page.evaluate(() => scrollY)).toBe(0);
    if (name === "mobile") {
      await page
        .getByRole("button", { name: "Close navigation", exact: true })
        .first()
        .click();
      await page.setViewportSize({ width, height: 450 });
      await expect(page.locator(".composer-wrap")).toBeInViewport({ ratio: 1 });
      expect(
        await page.evaluate(() => document.documentElement.scrollHeight),
      ).toBeLessThanOrEqual(451);
      await page.setViewportSize({ width, height });
    } else {
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      await expect(
        page.getByRole("button", { name: "Expand sidebar" }),
      ).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollHeight))
        .toBeLessThanOrEqual(height + 1);
      await expect(page.locator(".composer-wrap")).toBeInViewport({ ratio: 1 });
      await page.getByRole("button", { name: "Expand sidebar" }).click();
    }
    await page.screenshot({
      path: `test-results/elfi-contained-workspace-${name}.png`,
    });
  });
}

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
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/local/session") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ authenticated: true }));
      return;
    }
    if (url.pathname === "/local/models") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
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
        }),
      );
      return;
    }
    if (url.pathname === "/local/conversations" && request.method === "GET") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          items: [...saved.values()].map(({ id, title, lastActivityAt }) => ({
            id,
            title,
            lastActivityAt,
          })),
        }),
      );
      return;
    }
    const detail = /^\/local\/conversations\/([0-9a-f-]{36})$/.exec(
      url.pathname,
    );
    if (detail && request.method === "GET") {
      const item = saved.get(detail[1] ?? "");
      response.writeHead(item ? 200 : 404, {
        "Content-Type": "application/json",
      });
      response.end(
        JSON.stringify(
          item
            ? {
                conversation: {
                  id: item.id,
                  title: item.title,
                  lastActivityAt: item.lastActivityAt,
                },
                messages: item.messages,
              }
            : { error: "Not found" },
        ),
      );
      return;
    }
    if (url.pathname === "/local/runs" && request.method === "POST") {
      void (async () => {
        let body = "";
        for await (const chunk of request) body += String(chunk);
        const parsed: unknown = JSON.parse(body);
        const submission: Record<string, unknown> =
          typeof parsed === "object" &&
          parsed !== null &&
          !Array.isArray(parsed)
            ? Object.fromEntries(Object.entries(parsed))
            : {};
        const text =
          typeof submission.text === "string"
            ? submission.text
            : "Fixture question";
        if (rejectRun) {
          response.writeHead(429, {
            "Content-Type": "application/json",
            "Retry-After": "75",
            "Access-Control-Expose-Headers": "Retry-After",
          });
          response.end(
            JSON.stringify({
              error: { code: "QUOTA_EXCEEDED", message: "fixture only" },
            }),
          );
          return;
        }
        const conversationId =
          typeof submission.conversationId === "string"
            ? submission.conversationId
            : randomUUID();
        const previous = saved.get(conversationId);
        const sequence = previous ? previous.messages.length + 1 : 1;
        const userMessageId = randomUUID();
        const assistantMessageId = randomUUID();
        saved.set(conversationId, {
          id: conversationId,
          title: previous?.title ?? text,
          lastActivityAt: new Date().toISOString(),
          messages: [
            ...(previous?.messages ?? []),
            {
              id: userMessageId,
              sequence,
              role: "user",
              content: text,
              status: "completed",
            },
            {
              id: assistantMessageId,
              sequence: sequence + 1,
              role: "assistant",
              content: "",
              status: "streaming",
            },
          ],
        });
        activeConversation = conversationId;
        response.once("close", () => {
          const assistant = saved.get(conversationId)?.messages.at(-1);
          if (assistant?.status === "streaming") {
            assistant.status = "interrupted";
            assistant.totalDurationMs = 900;
          }
        });
        response.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
        });
        response.write(
          `data: ${JSON.stringify({ version: 1, type: "run.started", runId: "fixture-run", sequence: 1, conversationId, userMessageId, assistantMessageId })}\n\n`,
        );
        if (failStream) {
          const conversation = saved.get(conversationId);
          const assistant = conversation?.messages.at(-1);
          if (assistant) {
            assistant.status = "failed";
            assistant.errorCode = "PROVIDER_UNAVAILABLE";
            assistant.totalDurationMs = 1000;
          }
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
        const conversation = saved.get(conversationId);
        if (conversation) {
          const assistant = conversation.messages.at(-1);
          if (assistant) assistant.content = "Fixture partial answer";
        }
        activeResponse = response;
        return;
      })().catch(() => response.destroy());
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) =>
    fixture.listen(4101, "127.0.0.1", resolve),
  );
});

test.beforeEach(() => {
  rejectRun = false;
  holdFirstDelta = false;
  failStream = false;
  activeResponse = undefined;
  activeConversation = undefined;
  saved.clear();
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
  const completed = activeConversation
    ? saved.get(activeConversation)?.messages.at(-1)
    : undefined;
  if (completed) {
    completed.content = "Fixture partial answer completed";
    completed.status = "completed";
    completed.firstTextLatencyMs = 200;
    completed.totalDurationMs = 400;
    completed.usage = { inputTokens: 7 };
  }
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
  const timed = activeConversation
    ? saved.get(activeConversation)?.messages.at(-1)
    : undefined;
  if (timed) {
    timed.content = "Actual fixture text";
    timed.status = "completed";
    timed.firstTextLatencyMs = 300;
    timed.totalDurationMs = 600;
  }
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
    "Local request allowance used. Try again in 1 min 15 sec. Your draft was kept.",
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

test("protected conversation history restores after reload without another generation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "Message ELFI CHAT" })
    .fill("Durable fixture question");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Fixture partial answer")).toBeVisible();
  const assistant = activeConversation
    ? saved.get(activeConversation)?.messages.at(-1)
    : undefined;
  if (!assistant) throw new Error("Fixture conversation was not created");
  assistant.status = "completed";
  assistant.content = "Fixture partial answer";
  assistant.firstTextLatencyMs = 200;
  assistant.totalDurationMs = 500;
  assistant.usage = { inputTokens: 4 };
  activeResponse?.end(
    `data: ${JSON.stringify({ version: 1, type: "run.completed", runId: "fixture-run", sequence: 3 })}\n\n`,
  );
  await expect(
    page.getByRole("button", { name: "Open navigation" }),
  ).toBeVisible();
  const runsBeforeReload = fixtureRequests.filter(
    (item) => item === "POST /local/runs",
  ).length;
  await page.reload();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(
    page.getByRole("button", { name: "Durable fixture question" }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/elfi-durable-sidebar-fixture.png",
    fullPage: true,
  });
  await page.locator(".mobile-close").click();
  await expect(page.getByText("Fixture partial answer")).toBeVisible();
  await expect(page.getByText("4 input tokens")).toBeVisible();
  expect(
    fixtureRequests.filter((item) => item === "POST /local/runs"),
  ).toHaveLength(runsBeforeReload);
  await page.screenshot({
    path: "test-results/elfi-durable-history-fixture.png",
    fullPage: true,
  });
});

test("saved conversations switch without generating and retain interrupted output", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  const draft = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  await draft.fill("First saved question");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Fixture partial answer")).toBeVisible();
  await page.getByRole("button", { name: "Stop response" }).click();
  await expect(
    page.locator(".lattice-label", { hasText: "Generation stopped after" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "First saved question" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "New chat" }).click();
  await draft.fill("Second saved question");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Fixture partial answer")).toBeVisible();
  const second = activeConversation
    ? saved.get(activeConversation)?.messages.at(-1)
    : undefined;
  if (!second) throw new Error("Second fixture run was not accepted");
  second.status = "completed";
  second.firstTextLatencyMs = 200;
  second.totalDurationMs = 500;
  activeResponse?.end(
    `data: ${JSON.stringify({ version: 1, type: "run.completed", runId: "fixture-run", sequence: 3 })}\n\n`,
  );
  await expect(
    page.getByRole("button", { name: "Second saved question" }),
  ).toBeVisible();
  const runCount = fixtureRequests.filter(
    (item) => item === "POST /local/runs",
  ).length;

  await page.getByRole("button", { name: "First saved question" }).click();
  await expect(
    page.getByText("First saved question", { exact: true }).last(),
  ).toBeVisible();
  await expect(
    page.locator(".lattice-label", { hasText: "Generation stopped after" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Second saved question" }).click();
  await expect(
    page.getByText("Second saved question", { exact: true }).last(),
  ).toBeVisible();
  await expect(
    page.locator(".lattice-label", { hasText: "Responded in" }),
  ).toBeVisible();
  expect(
    fixtureRequests.filter((item) => item === "POST /local/runs"),
  ).toHaveLength(runCount);
});
