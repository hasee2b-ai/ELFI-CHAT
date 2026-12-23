import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const origin = "http://127.0.0.1:3003";
const headers = {
  Origin: origin,
  "X-Elfi-Request": "1",
  "Content-Type": "application/json",
};
const password = "a fixture only memorable phrase";

test("searches complete owned history and downloads readable snapshots without inference", async ({
  page,
  request: signedOut,
  playwright,
}) => {
  expect(
    (
      await page.request.post("/v1/auth/login", {
        headers,
        data: { email: "management@example.test", password },
      })
    ).status(),
  ).toBe(200);
  const initial = await page.request.post("/v1/conversations/search", {
    headers,
    data: { q: "CAFÉ" },
  });
  expect(initial.status()).toBe(200);
  const { data } = await initial.json();
  expect(data.items).toHaveLength(1);
  const id = data.items[0].id;
  const denied = await page.request.post("/v1/runs", {
    headers: { ...headers, "Idempotency-Key": randomUUID() },
    data: {
      conversationId: id,
      editUserMessageId: randomUUID(),
      modelId: "sensenova-6.8-flash-lite",
      text: "Denied edit",
    },
  });
  expect(denied.status()).toBe(403);
  expect(
    (
      await page.request.post("/v1/conversations/search", {
        headers,
        data: { q: " " },
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await signedOut.post("/v1/conversations/search", {
        headers,
        data: { q: "café" },
      })
    ).status(),
  ).toBe(401);
  const foreign = await playwright.request.newContext({ baseURL: origin });
  try {
    expect(
      (
        await foreign.post("/v1/auth/login", {
          headers,
          data: { email: "forking@example.test", password },
        })
      ).status(),
    ).toBe(200);
    expect(
      await (
        await foreign.post("/v1/conversations/search", {
          headers,
          data: { q: "café" },
        })
      ).json(),
    ).toMatchObject({ data: { items: [] } });
    expect(
      (await foreign.get(`/v1/conversations/${id}/export?format=md`)).status(),
    ).toBe(404);
  } finally {
    await foreign.dispose();
  }
  const generations: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/v1/runs"))
      generations.push(request.url());
  });
  await page.setViewportSize({ width: 1366, height: 850 });
  const historyRoute = /\/v1\/conversations\?limit=50$/;
  await page.route(historyRoute, (route) =>
    route.fulfill({
      json: {
        data: {
          items: Array.from({ length: 50 }, (_, index) => ({
            id: randomUUID(),
            title: `Layout fixture conversation ${index + 1}`,
            lastActivityAt: "2026-12-01T12:00:00.000Z",
          })),
        },
      },
    }),
  );
  await page.goto("/app");
  const history = page.locator(".account-workspace .sidebar-body");
  const historyAccount = page.getByRole("button", { name: "Account options" });
  await expect
    .poll(() =>
      history.evaluate(
        (element) => element.scrollHeight > element.clientHeight,
      ),
    )
    .toBe(true);
  const accountBeforeScroll = await historyAccount.boundingBox();
  const scrollTop = await history.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  expect(scrollTop).toBeGreaterThan(0);
  await expect(historyAccount).toBeInViewport({ ratio: 1 });
  expect(await historyAccount.boundingBox()).toEqual(accountBeforeScroll);
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.locator(".account-workspace .sidebar")).toHaveCSS(
    "width",
    "0px",
  );
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(historyAccount).toBeInViewport({ ratio: 1 });
  expect(await history.evaluate((element) => element.scrollTop)).toBe(
    scrollTop,
  );
  await page.unroute(historyRoute);
  await page.reload();
  const search = page.getByRole("button", {
    name: "Search conversations",
    exact: true,
  });
  await page.emulateMedia({ colorScheme: "light" });
  await search.click();
  const input = page.getByRole("searchbox", { name: "Search query" });
  const searchDialog = page.getByRole("dialog", {
    name: "Search conversations",
  });
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("placeholder", "Search conversations...");
  await expect(input).toHaveCSS("outline-style", "none");
  await expect(searchDialog.locator(".conversation-search-field")).toHaveCSS(
    "outline-style",
    "solid",
  );
  await expect(searchDialog).toHaveCSS("width", "576px");
  await expect(
    searchDialog.getByText("Find a conversation by title or message."),
  ).toHaveCount(0);
  await page.screenshot({
    path: "test-results/phase08f/search-empty-light.png",
  });
  await input.fill("no such conversation");
  await expect(page.getByText("No conversations found.")).toBeVisible();
  await page.screenshot({
    path: "test-results/phase08f/search-no-results.png",
  });
  const stale = Promise.withResolvers<void>();
  const releaseStale = Promise.withResolvers<void>();
  await page.route("**/v1/conversations/search", async (route) => {
    if (route.request().postDataJSON()?.q !== "slow") {
      await route.continue();
      return;
    }
    stale.resolve();
    await releaseStale.promise;
    await route.fulfill({ json: { data: { items: [] } } }).catch(() => {});
  });
  await input.fill("slow");
  await stale.promise;
  await input.fill("CAFÉ");
  const result = page.getByRole("button", {
    name: /Fixture title to manage.*Café/,
  });
  await expect(result).toBeVisible();
  releaseStale.resolve();
  await expect(page.locator(".conversation-search-results mark")).toHaveText(
    "Café",
  );
  await page.screenshot({
    path: "test-results/phase08f/search-results-light.png",
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({
    path: "test-results/phase08f/search-results-dark.png",
  });
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  await page.setViewportSize({ width: 390, height: 820 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await search.click();
  await input.fill("café");
  await expect(result).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Clear", exact: true }),
  ).toHaveCSS("white-space", "nowrap");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await expect(searchDialog).toHaveCSS("width", "358px");
  await page.screenshot({
    path: "test-results/phase08f/search-mobile-light.png",
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({
    path: "test-results/phase08f/search-mobile-dark.png",
  });
  await result.click();
  await expect(page).toHaveURL(new RegExp(`conversation=${id}$`));
  await expect(page.getByText("Café notes.")).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 850 });
  const actions = page.getByRole("button", {
    name: "Actions for Fixture title to manage",
  });
  for (const [format, label] of [
    ["md", "Markdown (.md)"],
    ["txt", "Plain text (.txt)"],
  ] as const) {
    await actions.click();
    await page.getByRole("menuitem", { name: "Export conversation" }).click();
    if (format === "md")
      await page.screenshot({ path: "test-results/phase08f/export-dark.png" });
    const ready = page.waitForEvent("download");
    await page.getByRole("button", { name: label, exact: true }).click();
    const download = await ready;
    expect(download.suggestedFilename()).toBe(
      `elfi-chat-Fixture-title-to-manage.${format}`,
    );
    const path = await download.path();
    if (!path) throw new Error("Fixture download unavailable");
    const text = await readFile(path, "utf8");
    expect(text).toContain("Café notes.");
    expect(text).toContain("const x = 1;");
    expect(text).toContain("| A | B |");
    expect(text.indexOf("User")).toBeLessThan(text.indexOf("Assistant"));
    expect(text).not.toContain("reasoningEffort");
    await expect(actions).toBeFocused();
  }
  expect(generations).toEqual([]);
});

test("edits an owned earlier message into a durable fork while keeping the original and composer draft", async ({
  page,
}) => {
  expect(
    (
      await page.request.post("/v1/auth/login", {
        headers,
        data: { email: "forking@example.test", password },
      })
    ).status(),
  ).toBe(200);
  const { data } = await (await page.request.get("/v1/conversations")).json();
  const source = data.items[0].id;
  await page.setViewportSize({ width: 1366, height: 880 });
  await page.goto(`/app?conversation=${source}`);
  const edit = page
    .locator(".message-user")
    .filter({ hasText: "Original edit target" })
    .getByRole("button", { name: "Edit message" });
  const composer = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  await composer.fill("Keep the main composer draft.");
  await edit.click();
  const editor = page.getByRole("textbox", { name: "Edited message" });
  await expect(editor).toHaveValue("Original edit target");
  await expect(editor).toBeFocused();
  await page.screenshot({
    path: "test-results/phase08f/edit-message-light.png",
  });
  await editor.fill("Discarded edit");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(
    page.getByText("Original edit target", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Reasoning effort:/ }).click();
  await page.getByRole("menuitemradio", { name: "Low", exact: true }).click();
  await edit.click();
  await editor.fill(" ");
  await page.getByRole("button", { name: "Send edited message" }).click();
  await expect(
    page.getByText("Enter a message of 1 to 8,000 characters."),
  ).toBeVisible();
  await editor.fill("Edited fork prompt");
  await page.route(
    "**/v1/runs",
    (route) =>
      route.fulfill({
        status: 429,
        json: { error: { code: "QUOTA_EXCEEDED" } },
      }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Send edited message" }).click();
  await expect(page.getByText(/Your edit was kept/)).toBeVisible();
  await expect(editor).toHaveValue("Edited fork prompt");
  await expect(composer).toHaveValue("Keep the main composer draft.");
  const dispatched = page.waitForRequest("**/v1/runs");
  await page.getByRole("button", { name: "Send edited message" }).click();
  const request = await dispatched;
  const body = request.postDataJSON();
  expect(body).toMatchObject({
    conversationId: source,
    text: "Edited fork prompt",
    editUserMessageId: expect.any(String),
    reasoningEffort: "low",
  });
  await expect(page.getByText("Fixture fork answer.")).toBeVisible();
  await expect(page.getByText("Earlier answer")).toBeVisible();
  await expect(
    page.getByText("Later source question", { exact: true }),
  ).toHaveCount(0);
  await expect(composer).toHaveValue("Keep the main composer draft.");
  const forkUrl = page.url();
  expect(forkUrl).not.toContain(source);
  await page.screenshot({
    path: "test-results/phase08f/edited-fork-light.png",
  });
  await page.reload();
  await expect(page.getByText("Canonical historical answer")).toBeVisible();
  await expect(page.getByText("Fixture fork answer.")).toBeVisible();
  const replay = await page.request.post("/v1/runs", {
    headers: {
      ...headers,
      "Idempotency-Key": request.headers()["idempotency-key"],
    },
    data: body,
  });
  expect(replay.status()).toBe(409);
  await page.goto(`/app?conversation=${source}`);
  await expect(
    page.getByText("Later source question", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Original edit target", { exact: true }),
  ).toBeVisible();
  await edit.click();
  await editor.fill("Fail edited fixture");
  await page.getByRole("button", { name: "Send edited message" }).click();
  await expect(page.locator(".message-error")).toContainText(
    "PROVIDER_UNAVAILABLE",
  );
  await expect(page.getByText("Canonical historical answer")).toBeVisible();
  await page.goto(`/app?conversation=${source}`);
  await edit.click();
  await editor.fill("Hold edited fixture");
  await page.getByRole("button", { name: "Send edited message" }).click();
  await expect(page.getByText("Partial edited answer.")).toBeVisible();
  await page.getByRole("button", { name: "Stop response" }).click();
  await expect(
    page.locator(".lattice-label", { hasText: /Generation stopped/ }),
  ).toBeVisible();
  await expect(page.getByText("Canonical historical answer")).toBeVisible();
});

test("manages pinned history, renames and confirms permanent deletion without inference access", async ({
  page,
  request: signedOut,
  playwright,
}) => {
  const login = (request: typeof signedOut, email: string) =>
    request.post("/v1/auth/login", { headers, data: { email, password } });
  expect((await login(page.request, "management@example.test")).status()).toBe(
    200,
  );
  const history = await page.request.get("/v1/conversations");
  const { data } = await history.json();
  const target = data.items.find(
    (item: { title: string }) => item.title === "Fixture title to manage",
  );
  const kept = data.items.find(
    (item: { title: string }) => item.title === "Fixture conversation to keep",
  );
  expect(target).toBeDefined();
  expect(kept).toBeDefined();
  const path = `/v1/conversations/${target.id}`;
  expect(
    (
      await signedOut.post(path + "/update", {
        headers,
        data: { pinned: true },
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await page.request.post(path + "/update", {
        headers: { ...headers, Origin: "https://example.test" },
        data: { pinned: true },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await page.request.post(path + "/delete", {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: {},
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await page.request.post(path + "/update", {
        headers,
        data: { title: " ", ownerId: target.id },
      })
    ).status(),
  ).toBe(400);
  const foreign = await playwright.request.newContext({ baseURL: origin });
  try {
    expect((await login(foreign, "streaming@example.test")).status()).toBe(200);
    for (const change of [{ pinned: true }, { title: "Foreign" }])
      expect(
        (
          await foreign.post(path + "/update", { headers, data: change })
        ).status(),
      ).toBe(404);
    expect(
      (await foreign.post(path + "/delete", { headers, data: {} })).status(),
    ).toBe(404);
  } finally {
    await foreign.dispose();
  }
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.goto(`/app?conversation=${target.id}`);
  const title = "Fixture title to manage";
  const renamed = "🦉 Reading notes";
  const actions = (label: string) =>
    page.getByRole("button", { name: `Actions for ${label}`, exact: true });
  const menu = page.getByRole("menu", { name: "Conversation actions" });
  const dialog = (label: string) => page.getByRole("dialog", { name: label });
  await expect(page.getByText("Saved management reply.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Send message" }),
  ).toBeDisabled();
  await actions(title).focus();
  await page.keyboard.press("ArrowDown");
  await expect(
    menu.getByRole("menuitem", { name: "Pin", exact: true }),
  ).toBeFocused();
  await page.screenshot({ path: "test-results/phase08f/menu-light.png" });
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(actions(title)).toBeFocused();
  await actions(title).click();
  await page.locator(".topbar-title").click();
  await expect(menu).toHaveCount(0);
  await actions(title).click();
  await menu.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pinned" })).toBeVisible();
  await expect(page.locator(".topbar-title")).toHaveText(title);
  await expect(actions(title)).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Pinned" })).toBeVisible();
  await page.screenshot({ path: "test-results/phase08f/pinned-light.png" });
  await actions(title).click();
  await menu.getByRole("menuitem", { name: "Rename" }).click();
  await expect(
    dialog("Rename conversation").getByRole("textbox"),
  ).toBeFocused();
  await page.screenshot({ path: "test-results/phase08f/rename-light.png" });
  await page.getByLabel("Conversation title").fill("Cancelled title");
  await page.keyboard.press("Escape");
  await expect(dialog("Rename conversation")).toHaveCount(0);
  await expect(page.locator(".topbar-title")).toHaveText(title);
  await actions(title).click();
  await menu.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Conversation title").fill(renamed);
  await page.keyboard.press("Enter");
  await expect(page.locator(".topbar-title")).toHaveText(renamed);
  await page.reload();
  await expect(actions(renamed)).toBeVisible();
  await actions(renamed).click();
  await menu.getByRole("menuitem", { name: "Unpin" }).click();
  await expect(page.getByRole("heading", { name: "Pinned" })).toHaveCount(0);
  await expect(page.getByText("Saved management reply.")).toBeVisible();

  await actions("Fixture inactive conversation").click();
  await menu.getByRole("menuitem", { name: "Delete" }).click();
  await dialog("Delete conversation?")
    .getByRole("button", { name: "Delete conversation" })
    .click();
  await expect(actions("Fixture inactive conversation")).toHaveCount(0);
  await expect(page.locator(".topbar-title")).toHaveText(renamed);
  await expect(page.getByText("Saved management reply.")).toBeVisible();

  await page.emulateMedia({ colorScheme: "dark" });
  await actions(renamed).click();
  await page.screenshot({ path: "test-results/phase08f/menu-dark.png" });
  await menu.getByRole("menuitem", { name: "Delete" }).click();
  const confirmation = dialog("Delete conversation?");
  const description = await confirmation.locator("p").boundingBox();
  const dialogBounds = await confirmation.boundingBox();
  expect(description?.width ?? 0).toBeGreaterThan(
    (dialogBounds?.width ?? 0) - 56,
  );
  await expect(
    confirmation.getByRole("button", { name: "Cancel" }),
  ).toBeFocused();
  await page.screenshot({ path: "test-results/phase08f/delete-dark.png" });
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".topbar-title")).toHaveText(renamed);
  await page.route(`**${path}/delete`, (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await actions(renamed).click();
  await menu.getByRole("menuitem", { name: "Delete" }).click();
  await confirmation
    .getByRole("button", { name: "Delete conversation" })
    .click();
  await expect(confirmation.getByRole("alert")).toContainText("Try again");
  await page.unroute(`**${path}/delete`);
  await confirmation
    .getByRole("button", { name: "Delete conversation" })
    .click();
  await expect(page).toHaveURL(origin + "/app");
  await expect(page.getByText("Make room for curiosity.")).toBeVisible();
  expect((await page.request.get(path)).status()).toBe(404);
  await page.goto(`/app?conversation=${target.id}`);
  await expect(page).toHaveURL(origin + "/app");

  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await actions(kept.title).click();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "test-results/phase08f/mobile-dark.png" });
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(actions(kept.title)).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await actions(kept.title).click();
  await menu.getByRole("menuitem", { name: "Pin", exact: true }).click();
  expect(
    (
      await page.request.post(`/v1/conversations/${kept.id}/delete`, {
        headers,
        data: {},
      })
    ).status(),
  ).toBe(204);
  await page.reload();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(actions(kept.title)).toHaveCount(0);
});

test("regenerates the latest owned response and retains prior attempts after refresh", async ({
  page,
  request: signedOut,
}) => {
  expect(
    (
      await page.request.post("/v1/auth/login", {
        headers,
        data: { email: "streaming@example.test", password },
      })
    ).status(),
  ).toBe(200);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/app");
  const draft = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  const send = page.getByRole("button", { name: "Send message" });
  const regenerate = page.getByRole("button", { name: "Regenerate response" });
  const selectEffort = async (name: string) => {
    await page.getByRole("button", { name: /Reasoning effort:/ }).click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
  };
  await draft.fill("Earlier fixture question");
  await send.click();
  await expect(regenerate).toBeVisible();
  await draft.fill("Regenerate this fixture");
  await send.click();
  await expect(page.getByText("Attempt with high reasoning.")).toBeVisible();
  await expect(regenerate).toHaveCount(1);
  await page.screenshot({ path: "test-results/phase08f/toolbar-light.png" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: "test-results/phase08f/toolbar-dark.png" });

  await selectEffort("Low");
  await draft.fill("Keep this separate draft");
  const request = page.waitForRequest("**/v1/runs");
  await regenerate.click();
  const submitted = await request;
  const target = submitted.postDataJSON();
  expect(target).toMatchObject({
    reasoningEffort: "low",
    regenerateAssistantId: expect.any(String),
  });
  expect(target).not.toHaveProperty("text");
  await expect(page.locator(".message-error")).toContainText(
    "PROVIDER_UNAVAILABLE",
  );
  await expect(page.getByText("Attempt with high reasoning.")).toBeVisible();
  await expect(draft).toHaveValue("Keep this separate draft");
  await expect(
    page
      .locator(".message-assistant")
      .last()
      .getByRole("button", { name: "Copy response" }),
  ).toHaveCount(0);
  await page.screenshot({
    path: "test-results/phase08f/regeneration-failed.png",
  });
  const stale = await page.request.post("/v1/runs", {
    headers: { ...headers, "Idempotency-Key": randomUUID() },
    data: target,
  });
  expect(stale.status()).toBe(409);
  const key = submitted.headers()["idempotency-key"];
  const replay = await page.request.post("/v1/runs", {
    headers: { ...headers, "Idempotency-Key": key },
    data: target,
  });
  expect(replay.status()).toBe(409);
  expect(await replay.json()).toMatchObject({
    error: { code: "DUPLICATE_REQUEST" },
  });
  const signedOutAttempt = await signedOut.post("/v1/runs", {
    headers: { ...headers, "Idempotency-Key": randomUUID() },
    data: target,
  });
  expect(signedOutAttempt.status()).toBe(401);

  await selectEffort("Medium");
  await regenerate.click();
  await expect(page.getByText("Attempt with medium reasoning.")).toBeVisible();
  await expect(regenerate).toHaveCount(0);
  await page.screenshot({
    path: "test-results/phase08f/regeneration-streaming.png",
  });
  await page.getByRole("button", { name: "Stop response" }).click();
  await expect(regenerate).toBeVisible();

  await selectEffort("Max");
  await regenerate.click();
  await expect(page.getByText("Attempt with max reasoning.")).toBeVisible();
  await expect(regenerate).toBeVisible();
  await page.screenshot({
    path: "test-results/phase08f/regeneration-completed.png",
  });
  await page.reload();
  await expect(page.locator(".message-user")).toHaveCount(2);
  await expect(page.locator(".message-assistant")).toHaveCount(5);
  await expect(page.getByText("Attempt with high reasoning.")).toBeVisible();
  await expect(page.getByText("Attempt with max reasoning.")).toBeVisible();
  await expect(regenerate).toHaveCount(1);
});

async function registrationFields(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.locator("#account-password").fill(password);
  await page.getByLabel("Confirm password").fill(password);
}

async function pauseRegistrationClock(page: Page) {
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 60_000);
}

test("same-origin authentication, logout and private cache checks", async ({
  context,
  page,
  request,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/login?returnTo=https://example.test");
  await expect(
    page.getByRole("heading", { name: "Welcome back." }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/auth/login-light.png" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: "test-results/auth/login-dark.png" });
  const email = `workspace-review.${randomUUID().slice(0, 8)}@design-and-research.example.test`;
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(
    page.getByRole("heading", { name: "Start your journey." }),
  ).toBeVisible();
  await page.getByLabel("Email address").fill(email);
  await page.locator("#account-password").fill(password);
  await page.getByLabel("Confirm password").fill("does not match");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByText("The passwords do not match.", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/auth/validation.png" });
  await page.getByLabel("Confirm password").fill(password);
  await pauseRegistrationClock(page);
  let submissions = 0;
  let responseReady!: () => void;
  let release!: () => void;
  const dispatched = new Promise<void>((resolve) => {
    responseReady = resolve;
  });
  const responseGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/v1/auth/register", async (route) => {
    submissions++;
    const response = await route.fetch();
    expect(response.status()).toBe(202);
    expect(await response.json()).toEqual({
      data: { message: "Registration request received." },
    });
    responseReady();
    await responseGate;
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "Create account" }).click();
  await dispatched;
  const loading = page.getByRole("button", { name: "Creating account..." });
  await expect(loading).toBeDisabled();
  await expect(loading.locator(".auth-spinner")).toHaveCSS(
    "animation-name",
    "auth-spin",
  );
  await page.locator(".auth-form").evaluate((form) => {
    if (form instanceof HTMLFormElement) form.requestSubmit();
  });
  expect(submissions).toBe(1);
  await page.screenshot({ path: "test-results/auth/register-loading.png" });
  const acknowledged = page.waitForResponse("**/v1/auth/register");
  release();
  await acknowledged;
  await page.clock.runFor(2400);
  await expect(loading).toBeVisible();
  await page.clock.runFor(100);
  await expect(page).toHaveURL(origin + "/login");
  await page.screenshot({
    path: "test-results/auth/login-after-registration.png",
  });
  expect((await page.request.get("/v1/auth/session")).status()).toBe(401);
  await page.goBack();
  await expect(page).not.toHaveURL(/\/register/);
  await page.goto("/register");
  await registrationFields(page, email);
  const duplicateAcknowledgement = page.waitForResponse("**/v1/auth/register");
  await page.getByRole("button", { name: "Create account" }).click();
  const duplicate = await duplicateAcknowledgement;
  expect(duplicate.status()).toBe(202);
  await page.clock.runFor(2500);
  await expect(page).toHaveURL(origin + "/login");
  expect(submissions).toBe(2);
  await page.unroute("**/v1/auth/register");
  await page.clock.resume();
  expect((await page.request.get("/v1/auth/session")).status()).toBe(401);
  await page.goto("/login?returnTo=https://example.test");
  await page.getByLabel("Email address").fill(email);
  await page.locator("#account-password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(origin + "/app");
  const account = page.getByRole("button", { name: "Account options" });
  const signOut = page.getByRole("button", { name: "Sign out" });
  const sidebar = page.locator(".account-workspace .sidebar");
  const dropdown = page.locator(".account-dropdown");
  await expect(account).toBeVisible();
  await expect(account).toHaveAccessibleDescription(email);
  await expect(
    sidebar
      .locator(".sidebar-footer")
      .getByRole("button", { name: "Account options" }),
  ).toHaveCount(1);
  await expect(
    page.locator(".topbar").getByRole("button", { name: "Account options" }),
  ).toHaveCount(0);
  await expect(account.locator(".account-avatar")).toHaveText("W");
  const emailLabel = account.locator(".account-trigger-email");
  await expect(emailLabel).toHaveCSS("text-overflow", "ellipsis");
  expect(
    await emailLabel.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  await expect(signOut).toBeHidden();
  const sessionRequest = await page.request.get("/v1/auth/session");
  expect(sessionRequest.status()).toBe(200);
  expect(sessionRequest.headers()["cache-control"]).toContain("no-store");
  expect(await sessionRequest.json()).toMatchObject({
    data: { email, generationAvailable: false },
  });
  const denied = await page.request.post("/v1/runs", { headers, data: {} });
  expect(denied.status()).toBe(403);
  await page.reload();
  await account.focus();
  await page.keyboard.press("Enter");
  await expect(account).toHaveAttribute("aria-expanded", "true");
  await expect(dropdown.getByText(email, { exact: true })).toBeVisible();
  await page.keyboard.press("Tab");
  const systemAppearance = page.getByRole("button", {
    name: "System appearance",
  });
  await expect(systemAppearance).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(signOut).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await expect(signOut).toBeHidden();
  await page.emulateMedia({ colorScheme: "light" });
  await account.click();
  await expect(systemAppearance).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: "test-results/phase08f/profile-light.png" });
  await page.getByText("New conversation", { exact: true }).click();
  await expect(signOut).toBeHidden();
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await account.click();
  await expect(systemAppearance).toHaveAttribute("aria-pressed", "false");
  await systemAppearance.click();
  await expect(account).toBeFocused();
  await page.reload();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  await page.emulateMedia({ colorScheme: "dark" });
  await account.click();
  await page.screenshot({ path: "test-results/auth/profile-dark.png" });
  await page.keyboard.press("Escape");
  await sidebar
    .locator(".sidebar-header")
    .getByRole("button", { name: "Collapse sidebar" })
    .click();
  const expand = page
    .locator(".topbar")
    .getByRole("button", { name: "Expand sidebar" });
  await expect(expand).toBeFocused();
  await expect(sidebar).toHaveCSS("width", "0px");
  await expect(sidebar).toHaveAttribute("inert", "");
  await page.screenshot({
    path: "test-results/sidebar-transition/authenticated-collapsed-dark.png",
  });
  await expand.click();
  await expect(sidebar).toHaveCSS("width", "264px");
  await expect(account).toHaveAccessibleDescription(email);
  await account.click();
  await expect(signOut).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  const drawerTrigger = page.getByRole("button", { name: "Open navigation" });
  await drawerTrigger.click();
  await expect(page.locator(".account-workspace .main")).toHaveAttribute(
    "inert",
    "",
  );
  await expect(sidebar).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  const drawerClose = sidebar.getByRole("button", { name: "Close navigation" });
  await expect(drawerClose).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(account).toBeFocused();
  await page.keyboard.press("Enter");
  const menuBounds = await dropdown.boundingBox();
  const triggerBounds = await account.boundingBox();
  expect(menuBounds).not.toBeNull();
  expect(triggerBounds).not.toBeNull();
  expect((menuBounds?.y ?? 844) + (menuBounds?.height ?? 1)).toBeLessThan(
    triggerBounds?.y ?? 0,
  );
  expect(menuBounds?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((menuBounds?.x ?? 390) + (menuBounds?.width ?? 1)).toBeLessThanOrEqual(
    390,
  );
  await page.screenshot({ path: "test-results/auth/profile-mobile.png" });
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await expect(sidebar).toHaveAttribute("aria-modal", "true");
  await page.keyboard.press("Escape");
  await expect(drawerTrigger).toBeFocused();
  await drawerTrigger.click();
  await account.click();
  await page.screenshot({ path: "test-results/auth/workspace.png" });
  const cookie = (await context.cookies()).find(
    ({ name }) => name === "elfi_loopback_session",
  );
  if (!cookie) throw new Error("Fixture session cookie missing");
  await signOut.click();
  await expect(page).toHaveURL(origin + "/login");
  expect(
    (
      await request.get("/v1/auth/session", {
        headers: { Cookie: `${cookie.name}=${cookie.value}` },
      })
    ).status(),
  ).toBe(401);
  await page.goBack();
  await expect(account).toHaveCount(0);
  await page.goto("/login?expired=1");
  await expect(
    page.getByText("Your session expired. Sign in to continue."),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/auth/expired.png" });
});

test("rejects absent and hostile origins plus cross-site form submissions", async ({
  request,
}) => {
  for (const originHeader of [
    undefined,
    "null",
    "https://attacker.test",
    "http://sub.localhost:3003",
  ]) {
    const requestHeaders = {
      "X-Elfi-Request": "1",
      "Content-Type": "application/json",
      ...(originHeader === undefined ? {} : { Origin: originHeader }),
    };
    const response = await request.post("/v1/auth/login", {
      headers: requestHeaders,
      data: { email: "fixture@example.test", password },
    });
    expect(response.status()).toBe(403);
  }
  const form = await request.post("/v1/auth/login", {
    headers: { Origin: origin },
    form: { email: "fixture@example.test", password },
  });
  expect(form.status()).toBe(403);
  expect((await request.get("/v1/conversations")).status()).toBe(401);
});

test("both authentication routes reflow in both appearances", async ({
  page,
}) => {
  test.setTimeout(60_000);
  for (const path of ["login", "register"]) {
    await page.goto(`/${path}`);
    await expect(page.locator(".auth-experience .theme-icon")).toHaveAttribute(
      "data-ready",
      "true",
    );
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const [width, height] of [
      [1920, 1080],
      [1366, 768],
      [1024, 768],
      [768, 1024],
      [390, 844],
      [320, 568],
    ]) {
      await page.setViewportSize({ width, height });
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await expect(
          page.getByRole("button", {
            name:
              colorScheme === "dark"
                ? "Switch to light mode"
                : "Switch to dark mode",
          }),
        ).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        if (width >= 1024) {
          await expect(page.locator(".auth-primary")).toBeInViewport({
            ratio: 1,
          });
          expect(
            await page.evaluate(() => document.documentElement.scrollHeight),
          ).toBe(height);
        }
        if ([1366, 768, 390].includes(width)) {
          await page.screenshot({
            path: `test-results/auth-10.1b/${path}-${width}-${colorScheme}.png`,
            caret: "initial",
          });
        }
      }
    }
  }
});

test("authentication cards fit a desktop and scroll naturally on a short mobile viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  for (const path of ["/login", "/register"]) {
    await page.goto(path);
    const panel = await page.locator(".auth-panel").boundingBox();
    const column = await page.locator(".auth-experience-main").boundingBox();
    if (!panel || !column) throw new Error("Authentication layout missing");
    expect(
      Math.abs(panel.x + panel.width / 2 - (column.x + column.width / 2)),
    ).toBeLessThan(2);
    expect(Math.abs(panel.y + panel.height / 2 - 384)).toBeLessThan(2);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBe(768);
    await expect(page.locator(".auth-primary")).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".auth-footer a")).toBeInViewport({ ratio: 1 });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: "test-results/auth/register-light.png" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: "test-results/auth/register-dark.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: "test-results/auth/register-mobile.png" });
  await page.setViewportSize({ width: 320, height: 390 });
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight),
  ).toBeGreaterThan(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  const footer = page.getByRole("link", { name: "Back to sign in" });
  await footer.focus();
  await expect(footer).toBeInViewport({ ratio: 1 });
});

test("login retains private input controls, error feedback, and homepage navigation", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/login");
  const password = page.locator("#account-password");
  await page
    .getByLabel("Email address")
    .fill("unknown-auth-layout@example.test");
  await password.fill("an intentionally incorrect password");
  const reveal = page.getByRole("button", { name: "Show password" });
  await password.press("Tab");
  await expect(reveal).toBeFocused();
  expect(
    await reveal.evaluate((button) => getComputedStyle(button).outlineStyle),
  ).toBe("solid");
  await reveal.press("Enter");
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).press("Enter");
  await expect(password).toHaveAttribute("type", "password");
  let responseStatus = 401;
  await page.route("**/v1/auth/login", (route) =>
    route.fulfill({ status: responseStatus, json: {} }),
  );
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const feedback = page.locator(".auth-form").getByRole("alert");
  await expect(feedback).toHaveText("Email or password is incorrect.");
  responseStatus = 429;
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(feedback).toHaveText("Too many attempts. Try again later.");
  await page
    .getByRole("button", { name: "Switch to dark mode" })
    .press("Enter");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "System appearance" }).press("Enter");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  await page.getByRole("link", { name: "Back to homepage" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("slow registration waits for acknowledgement and failure releases the form promptly", async ({
  page,
}) => {
  await pauseRegistrationClock(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/register");
  await registrationFields(page, "slow-fixture@example.test");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/v1/auth/register", async (route) => {
    await gate;
    await route.fulfill({
      status: 202,
      json: { data: { message: "Registration request received." } },
    });
  });
  const dispatched = page.waitForRequest("**/v1/auth/register");
  await page.getByRole("button", { name: "Create account" }).click();
  await dispatched;
  await page.clock.runFor(3000);
  const loading = page.getByRole("button", { name: "Creating account..." });
  await expect(loading).toBeDisabled();
  await expect(loading.locator(".auth-spinner")).toHaveCSS(
    "animation-name",
    "none",
  );
  release();
  await expect(page).toHaveURL(origin + "/login");

  await page.unroute("**/v1/auth/register");
  await page.goto("/register");
  await registrationFields(page, "failure-fixture@example.test");
  await page.route("**/v1/auth/register", (route) =>
    route.fulfill({ status: 400, json: { error: { code: "WEAK_PASSWORD" } } }),
  );
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Choose a less common password.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create account" }),
  ).toBeEnabled();
  await expect(page).toHaveURL(origin + "/register");
});

test("relays SSE, enforces ownership for cancel and restores only the owning account", async ({
  page,
  request,
}) => {
  const owner = await page.request.post("/v1/auth/login", {
    headers,
    data: { email: "streaming@example.test", password },
  });
  expect(owner.status()).toBe(200);
  expect(owner.headers()["set-cookie"]).toContain("HttpOnly");
  const foreignEmail = randomUUID() + "@example.test";
  expect(
    (
      await request.post("/v1/auth/register", {
        headers,
        data: { email: foreignEmail, password },
      })
    ).status(),
  ).toBe(202);
  expect(
    (
      await request.post("/v1/auth/login", {
        headers,
        data: { email: foreignEmail, password },
      })
    ).status(),
  ).toBe(200);
  await page.goto("/app");
  const stream = await page.evaluate(async () => {
    const response = await fetch("/v1/runs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Elfi-Request": "1",
        "Idempotency-Key": "browser-stream-1",
      },
      body: JSON.stringify({
        modelId: "sensenova-6.8-flash-lite",
        text: "Hold the fixture stream",
        reasoningEffort: "max",
      }),
    });
    const reader = response.body?.getReader();
    if (!reader) throw new Error("No stream reader");
    let text = "";
    const decoder = new TextDecoder();
    while (!text.includes("First fixture segment.")) {
      const part = await reader.read();
      if (part.done) throw new Error("Stream ended before first text");
      text += decoder.decode(part.value, { stream: true });
    }
    const started = text.match(/"runId":"([^"]+)".*"conversationId":"([^"]+)"/);
    if (!started?.[1] || !started[2])
      throw new Error("Fixture identifiers missing");
    return {
      id: started[1],
      conversation: started[2],
      cache: response.headers.get("cache-control"),
    };
  });
  expect(stream.cache).toContain("no-store");
  const activeDeletion = await page.request.post(
    `/v1/conversations/${stream.conversation}/delete`,
    { headers, data: {} },
  );
  expect(activeDeletion.status()).toBe(409);
  expect(await activeDeletion.json()).toMatchObject({
    error: { code: "CONVERSATION_ACTIVE" },
  });
  expect((await request.get(`/v1/runs/${stream.id}`)).status()).toBe(404);
  expect(
    (await request.get(`/v1/conversations/${stream.conversation}`)).status(),
  ).toBe(404);
  expect(
    (
      await request.get(`/v1/conversations/${stream.conversation}/messages`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await request.post(`/v1/runs/${stream.id}/cancel`, { headers, data: {} })
    ).status(),
  ).toBe(404);
  expect(
    (
      await page.request.post(`/v1/runs/${stream.id}/cancel`, {
        headers,
        data: {},
      })
    ).status(),
  ).toBe(204);
  await expect
    .poll(async () => {
      const response = await page.request.get(`/v1/runs/${stream.id}`);
      return (await response.json()).data?.status;
    })
    .toBe("CANCELLED");
  await page.goto(`/app?conversation=${stream.conversation}`);
  await expect(page.getByText("First fixture segment.")).toBeVisible();
});

test("cancels an active stream after session expiry", async ({ request }) => {
  expect(
    (
      await request.post("/v1/auth/login", {
        headers,
        data: { email: "streaming@example.test", password },
      })
    ).status(),
  ).toBe(200);
  const stream = await request.post("/v1/runs", {
    headers: { ...headers, "Idempotency-Key": "browser-expiry-1" },
    data: {
      modelId: "sensenova-6.8-flash-lite",
      text: "Expire the fixture session",
    },
  });
  expect(stream.status()).toBe(200);
  const events = await stream.text();
  expect(events).toContain("event: run.cancelled");
  const conversationId = events.match(/"conversationId":"([^"]+)"/)?.[1];
  expect(conversationId).toBeDefined();
  expect((await request.get("/v1/auth/session")).status()).toBe(401);
  expect(
    (
      await request.post(`/v1/conversations/${conversationId}/update`, {
        headers,
        data: { pinned: true },
      })
    ).status(),
  ).toBe(401);
  expect((await request.post("/v1/runs", { headers, data: {} })).status()).toBe(
    401,
  );
});

test("entitled chat offers all reasoning options and restores timed Markdown and usage", async ({
  page,
}) => {
  const login = () =>
    page.request.post("/v1/auth/login", {
      headers,
      data: { email: "streaming@example.test", password },
    });
  expect((await login()).status()).toBe(200);
  await page.goto("/app");
  await page.getByRole("button", { name: /Reasoning effort:/ }).click();
  const options = page.getByRole("menuitemradio");
  await expect(options).toHaveCount(5);
  for (const name of ["Instant", "Low", "Medium", "High", "Max"])
    await expect(
      page.getByRole("menuitemradio", { name, exact: true }),
    ).toBeVisible();
  await page.getByRole("menuitemradio", { name: "Low", exact: true }).click();
  const draft = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  const send = page.getByRole("button", { name: "Send message" });
  await draft.fill("Check the pilot fixture");
  const submitted = page.waitForRequest("**/v1/runs");
  await send.click();
  expect((await submitted).postDataJSON()).toMatchObject({
    reasoningEffort: "low",
  });
  await expect(page.locator(".message-assistant strong")).toHaveText(
    "Fixture Markdown.",
  );
  await expect(page.getByText(/12 input tokens/)).toBeHidden();
  await page.getByText("Response details", { exact: true }).last().click();
  await expect(page.getByText(/12 input tokens/)).toBeVisible();
  await expect(page.getByText(/Total response/)).toBeVisible();
  const composerGap = await page
    .locator(".composer")
    .evaluate((element) =>
      Math.round(window.innerHeight - element.getBoundingClientRect().bottom),
    );
  expect(composerGap).toBeGreaterThanOrEqual(16);
  expect(composerGap).toBeLessThanOrEqual(24);
  await expect(
    page.getByRole("button", { name: "Copy response" }),
  ).toBeVisible();
  const conversation = page.url();
  await page.reload();
  await expect(page.locator(".message-assistant strong")).toHaveText(
    "Fixture Markdown.",
  );
  await page.getByRole("button", { name: "Account options" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(origin + "/login");
  expect((await login()).status()).toBe(200);
  await page.goto(conversation);
  await page.getByText("Response details", { exact: true }).last().click();
  await expect(page.getByText("7 output tokens")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy response" }),
  ).toBeVisible();

  await page.route("**/v1/runs", (route) =>
    route.fulfill({
      status: 429,
      headers: { "Retry-After": "75" },
      json: { error: { code: "QUOTA_EXCEEDED" } },
    }),
  );
  await draft.fill("Keep this authenticated draft");
  await send.click();
  await expect(page.locator(".chat-error")).toContainText(
    "Try again in 1m 15s. Your draft was kept.",
  );
  await expect(draft).toHaveValue("Keep this authenticated draft");
  await page.unroute("**/v1/runs");
  await draft.fill("Fail the pilot fixture");
  await send.click();
  await expect(page.locator(".message-error")).toContainText(
    "PROVIDER_UNAVAILABLE",
  );
});

test("uploads private images and restores the multimodal conversation", async ({
  page,
  request,
}) => {
  test.setTimeout(75_000);
  let generationPosts = 0;
  let uploadPosts = 0;
  page.on("request", (request) => {
    if (request.method() !== "POST") return;
    const path = new URL(request.url()).pathname;
    if (path === "/v1/runs") generationPosts++;
    if (path === "/v1/attachments") uploadPosts++;
  });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAACAAAAASCAIAAAC1qksFAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAKElEQVQ4jWM4UBpAU8QwakHpaBAFjKaiA6MZLWC0qDgwWpqW0rbCAQBvCGtuaelbYAAAAABJRU5ErkJggg==",
    "base64",
  );
  const uploadHeaders = {
    ...headers,
    "Content-Type": "application/octet-stream",
    "X-Elfi-Filename": "fixture.png",
  };
  expect(
    (
      await request.post("/v1/attachments", {
        headers: uploadHeaders,
        data: png,
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await page.request.post("/v1/auth/login", {
        headers,
        data: { email: "multimodal@example.test", password },
      })
    ).status(),
  ).toBe(200);
  await page.goto("/app");
  await expect(
    page.getByRole("button", { name: "Attach images" }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/phase08f/composer.png" });
  const composer = page.locator(".composer");
  await expect(page.getByText("Ready to send")).toHaveCount(0);
  for (const [name, width, height] of [
    ["portrait", 48, 120],
    ["square", 88, 88],
  ] as const) {
    const data = await page.evaluate(
      ({ width, height }) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas unavailable");
        context.fillStyle = "#b36d4c";
        context.fillRect(0, 0, width, height);
        context.fillStyle = "#53473f";
        context.fillRect(width / 4, height / 6, width / 2, height / 2);
        return canvas.toDataURL("image/png").split(",")[1];
      },
      { width, height },
    );
    const filename = name + ".png";
    await page.locator('input[type="file"]').setInputFiles({
      name: filename,
      mimeType: "image/png",
      buffer: Buffer.from(data, "base64"),
    });
    const preview = page.getByRole("img", { name: filename });
    await expect
      .poll(() =>
        preview.evaluate((image) => {
          const bounds = image.getBoundingClientRect();
          return bounds.width / bounds.height;
        }),
      )
      .toBeCloseTo(width / height, 1);
  }
  await page.getByText("Image privacy", { exact: true }).click();
  await expect(page.getByText(/Images you submit are sent/)).toBeVisible();
  await page.screenshot({
    path: "test-results/phase08f/portrait-and-square.png",
  });
  await page.getByText("Image privacy", { exact: true }).click();
  await page.getByRole("button", { name: "Remove portrait.png" }).click();
  await page.getByRole("button", { name: "Remove square.png" }).click();
  const dataTransfer = await page.evaluateHandle(
    (bytes) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([new Uint8Array(bytes)], "dropped.png", { type: "image/png" }),
      );
      return transfer;
    },
    [...png],
  );
  await composer.dispatchEvent("dragenter", { dataTransfer });
  await expect(composer).toHaveAttribute("data-image-drag", "");
  await page.screenshot({ path: "test-results/phase08f/drop-target.png" });
  await composer.dispatchEvent("drop", { dataTransfer });
  await expect(
    page.getByRole("button", { name: "View dropped.png" }),
  ).toBeVisible();
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "fixture.png", mimeType: "image/png", buffer: png });
  await expect(
    page.getByRole("button", { name: "View fixture.png" }),
  ).toBeVisible();
  const pickModel = async (name: string) => {
    await page.getByRole("button", { name: /^Model:/ }).click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
  };
  const draft = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  const send = page.getByRole("button", { name: "Send message" });
  const attach = composer.getByRole("button", { name: "Attach images" });
  await draft.fill("Describe the image fixture");
  await pickModel("SenseNova 6.9 Flash");
  await expect(attach).toHaveCount(0);
  await expect(draft).toHaveValue("Describe the image fixture");
  await expect(send).toBeDisabled();
  await expect(page.locator(".composer-wrap > .composer-notice")).toHaveText(
    "Remove the draft images or switch to Flash Lite to send this message.",
  );
  await draft.press("Enter");
  await expect(
    page.getByRole("button", { name: "View fixture.png" }),
  ).toBeVisible();
  const actionRow = composer.locator(".composer-actions");
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 820 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(attach).toHaveCount(0);
      await expect(send).toBeInViewport({ ratio: 1 });
      const alignment = await actionRow.evaluate((row) => {
        const model = row.querySelector(".composer-model-select button");
        const send = row.querySelector(".send-button");
        if (!model || !send) throw new Error("Missing composer controls");
        const modelBounds = model.getBoundingClientRect();
        const sendBounds = send.getBoundingClientRect();
        return {
          leadingGap: modelBounds.left - row.getBoundingClientRect().left,
          centerDifference:
            modelBounds.top +
            modelBounds.height / 2 -
            (sendBounds.top + sendBounds.height / 2),
          overflow: row.scrollWidth - row.clientWidth,
        };
      });
      expect(alignment.leadingGap).toBeCloseTo(0, 0);
      expect(alignment.centerDifference).toBeCloseTo(0, 0);
      expect(alignment.overflow).toBe(0);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.screenshot({
    path: "test-results/phase08f/multimodal-composer.png",
  });
  await page.screenshot({
    path: "test-results/phase08f/multiple-previews.png",
  });
  await page.getByRole("button", { name: "Remove dropped.png" }).click();
  const pasteImage = () =>
    draft.evaluate(
      (element, bytes) => {
        const transfer = new DataTransfer();
        transfer.items.add(
          new File([new Uint8Array(bytes)], "pasted.png", {
            type: "image/png",
          }),
        );
        element.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: transfer,
          }),
        );
      },
      [...png],
    );
  const uploadCount = uploadPosts;
  const fileInput = composer.locator('input[type="file"]');
  await expect(fileInput).toHaveCount(0);
  await composer.dispatchEvent("dragenter", { dataTransfer });
  await expect(composer).not.toHaveAttribute("data-image-drag", "");
  await composer.dispatchEvent("drop", { dataTransfer });
  await pasteImage();
  await expect(
    page.getByRole("button", { name: /View (pasted|dropped)\.png/ }),
  ).toHaveCount(0);
  expect(uploadPosts).toBe(uploadCount);
  await pickModel("SenseNova 6.8 Flash Lite");
  await expect(attach).toBeEnabled();
  await expect(fileInput).toBeEnabled();
  await expect(send).toBeEnabled();
  await pasteImage();
  await expect(
    page.getByRole("button", { name: "View pasted.png" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Remove pasted.png" }).click();
  await page.screenshot({ path: "test-results/phase08f/image-preview.png" });
  await page.locator('input[type="file"]').setInputFiles({
    name: "invalid.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from("<svg/>"),
  });
  await expect(composer.getByRole("alert")).toContainText(
    "Choose a JPEG or PNG",
  );
  await page.screenshot({ path: "test-results/phase08f/validation.png" });
  await page.setViewportSize({ width: 320, height: 568 });
  await draft.fill("Line one\nLine two\nLine three\nLine four\nLine five");
  await expect(composer).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(
    568,
  );
  await page.screenshot({
    path: "test-results/phase08f/short-mobile-draft.png",
  });
  await draft.clear();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 820 });
  await page.screenshot({ path: "test-results/phase08f/mobile-dark.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  expect(generationPosts).toBe(0);
  await draft.fill("Describe the image fixture");
  const admission = page.waitForRequest("**/v1/runs");
  await page.getByRole("button", { name: "Send message" }).click();
  expect((await admission).postDataJSON()).toMatchObject({
    modelId: "sensenova-6.8-flash-lite",
  });
  await expect(page.getByText("Image fixture received.")).toBeVisible({
    timeout: 45_000,
  });
  await page.screenshot({
    path: "test-results/phase08f/multimodal-fixture.png",
  });
  await page.reload();
  await expect(
    page
      .locator(".message-assistant")
      .getByText("SenseNova 6.8 Flash Lite", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View fixture.png" }),
  ).toBeVisible();
  const restoredImage = await page
    .getByRole("button", { name: "View fixture.png" })
    .boundingBox();
  const restoredPrompt = await page
    .locator(".user-content")
    .last()
    .boundingBox();
  expect(restoredImage).not.toBeNull();
  expect(restoredPrompt).not.toBeNull();
  expect((restoredImage?.x ?? 0) + (restoredImage?.width ?? 0)).toBeCloseTo(
    (restoredPrompt?.x ?? 0) + (restoredPrompt?.width ?? 0),
    0,
  );
  await page.screenshot({ path: "test-results/phase08f/restored.png" });
  await page.getByRole("button", { name: "View fixture.png" }).click();
  await expect(page.getByRole("dialog", { name: "fixture.png" })).toBeVisible();
  await page.screenshot({ path: "test-results/phase08f/restored-viewer.png" });
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "View fixture.png" }),
  ).toBeFocused();
  expect(generationPosts).toBe(1);

  await pickModel("SenseNova 6.9 Flash");
  const followUpText = "Model fixture follow-up";
  await draft.fill(followUpText);
  const blockedRun = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/v1/runs",
    );
  const alert = page.locator(".chat-workspace").getByRole("alert");
  const followUp = blockedRun();
  await send.click();
  expect((await followUp).status()).toBe(422);
  await expect(alert).toContainText(
    "Switch to Flash Lite to continue with image context, or choose New chat to use this draft in a text-only conversation.",
  );
  await expect(draft).toHaveValue(followUpText);
  const regeneration = blockedRun();
  await page.getByRole("button", { name: "Regenerate response" }).click();
  expect((await regeneration).status()).toBe(422);
  await expect(alert).toContainText(
    "Switch to Flash Lite to continue with image context.",
  );
  await page.getByRole("button", { name: "Edit message" }).click();
  const edit = page.locator(".message-edit-form");
  await expect(
    edit.getByRole("button", { name: "View fixture.png" }),
  ).toBeVisible();
  await expect(edit.getByRole("button", { name: "Attach images" })).toHaveCount(
    0,
  );
  await expect(
    edit.getByRole("button", { name: "Send edited message" }),
  ).toBeDisabled();
  await edit.getByRole("button", { name: "Remove fixture.png" }).click();
  await expect(
    edit.getByRole("button", { name: "Send edited message" }),
  ).toBeEnabled();
  await edit.getByRole("button", { name: "Cancel" }).click();
  await expect(
    page.getByRole("button", { name: "View fixture.png" }),
  ).toBeVisible();
  expect(generationPosts).toBe(3);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(page).toHaveURL(origin + "/app");
  await expect(draft).toHaveValue(followUpText);
  await expect(alert).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "View fixture.png" }),
  ).toHaveCount(0);
  const textOnly = page.waitForRequest("**/v1/runs");
  await send.click();
  expect((await textOnly).postDataJSON()).toEqual({
    modelId: "sensenova-6.9-flash",
    reasoningEffort: "high",
    text: followUpText,
  });
  await expect(
    page.getByText("Fixture answer from sensenova-6.9-flash."),
  ).toBeVisible();
  expect(generationPosts).toBe(4);
});

test("switches models without admission, restores preferences and attributes mixed responses", async ({
  page,
  playwright,
}) => {
  const login = (email: string) =>
    page.request.post("/v1/auth/login", { headers, data: { email, password } });
  expect((await login("modeling@example.test")).status()).toBe(200);
  await page.goto("/app");
  await page.getByRole("button", { name: /Reasoning effort:/ }).click();
  await page.screenshot({
    path: "test-results/phase08f/flash-lite-reasoning.png",
  });
  await page
    .getByRole("menuitemradio", { name: "Medium", exact: true })
    .click();
  const draft = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  await draft.fill("Model fixture first");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(
    page.getByText("Fixture answer from sensenova-6.8-flash-lite."),
  ).toBeVisible();
  await draft.fill("Model fixture follow-up");
  const modelButton = page.getByRole("button", { name: /^Model:/ });
  await modelButton.click();
  await page.screenshot({ path: "test-results/phase08f/model-light.png" });
  await page.keyboard.press("Escape");
  await expect(modelButton).toBeFocused();
  await page.emulateMedia({ colorScheme: "dark" });
  await modelButton.click();
  await page.screenshot({ path: "test-results/phase08f/model-dark.png" });
  await page.setViewportSize({ width: 390, height: 820 });
  await page.keyboard.press("Escape");
  await expect(
    modelButton.getByText("6.8 Flash Lite", { exact: true }),
  ).toBeVisible();
  await modelButton.click();
  await page.screenshot({ path: "test-results/phase08f/model-mobile.png" });
  const saved = page.waitForResponse((response) =>
    response.url().endsWith("/v1/models/preference"),
  );
  await page
    .getByRole("menuitemradio", { name: "SenseNova 6.9 Flash", exact: true })
    .click();
  expect((await saved).status()).toBe(204);
  await expect(draft).toHaveValue("Model fixture follow-up");
  const announcement = page.locator(".composer-wrap > [role='status']");
  await expect(announcement).toHaveText("Reasoning changed to high.");
  await expect(announcement).toHaveClass("sr-only");
  await expect(announcement).toHaveCSS("position", "absolute");
  await expect(page.locator(".composer-wrap > .composer-notice")).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Reasoning effort: High" }).click();
  await expect(page.getByRole("menuitemradio")).toHaveCount(4);
  await page.screenshot({ path: "test-results/phase08f/flash-reasoning.png" });
  await page.getByRole("menuitemradio", { name: "Instant" }).click();
  await expect(page.getByText("Reasoning changed to high.")).toHaveCount(0);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(
    page.getByText("Fixture answer from sensenova-6.9-flash."),
  ).toBeVisible();
  const details = page.locator(".message-assistant").last().locator("details");
  await details.getByText("Response details").click();
  await expect(details.getByText("20 total tokens")).toBeVisible();
  await expect(
    details.getByText("4 reasoning tokens included in output"),
  ).toBeVisible();
  await expect(
    page
      .locator(".message-assistant")
      .getByText("SenseNova 6.9 Flash", { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 960 });
  await page.screenshot({
    path: "test-results/phase08f/mixed-attribution.png",
  });
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Model: SenseNova 6.9 Flash" }),
  ).toBeVisible();
  await expect(
    page.getByText("Fixture answer from sensenova-6.8-flash-lite."),
  ).toBeVisible();
  await expect(
    page.getByText("Fixture answer from sensenova-6.9-flash."),
  ).toBeVisible();
  const foreign = await playwright.request.newContext({ baseURL: origin });
  try {
    expect(
      (
        await foreign.post("/v1/auth/login", {
          headers,
          data: { email: "forking@example.test", password },
        })
      ).status(),
    ).toBe(200);
    const catalog = await (await foreign.get("/v1/models")).json();
    expect(
      catalog.data.models.every(
        (item: { preferred?: boolean }) => !item.preferred,
      ),
    ).toBe(true);
  } finally {
    await foreign.dispose();
  }
});

test("bounds authentication bodies and ignores caller-supplied forwarded addresses", async ({
  request,
}) => {
  const login = "/v1/auth/login";
  const compressed = await request.post(login, {
    headers: { ...headers, "Content-Encoding": "gzip" },
    data: gzipSync(
      JSON.stringify({ email: "compressed@example.test", password }),
    ),
  });
  expect(compressed.status()).toBe(415);
  const oversized = await request.post(login, {
    headers,
    data: { email: "oversized@example.test", password: "x".repeat(33_000) },
  });
  expect(oversized.status()).toBe(413);

  let limited = false;
  for (let attempt = 1; attempt <= 31; attempt++) {
    const result = await request.post(login, {
      headers: { ...headers, "X-Forwarded-For": "192.0.2." + attempt },
      data: {
        email: "throttle-" + attempt + "@example.test",
        password: "short",
      },
    });
    if (result.status() === 429) {
      expect(result.headers()["retry-after"]).toMatch(/^[1-9]\d*$/);
      limited = true;
      break;
    }
    expect(result.status()).toBe(401);
  }
  expect(limited).toBe(true);
  const nextAddress = await request.post(login, {
    headers: { ...headers, "X-Forwarded-For": "198.51.100.1" },
    data: { email: "another-throttle-fixture@example.test", password: "short" },
  });
  expect(nextAddress.status()).toBe(429);
});
