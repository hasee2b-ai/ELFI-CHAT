import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

const origin = "http://127.0.0.1:3003";
const headers = {
  Origin: origin,
  "X-Elfi-Request": "1",
  "Content-Type": "application/json",
};
const password = "a fixture only memorable phrase";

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
    page.getByRole("heading", { name: "Welcome back" }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/auth/login-light.png" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: "test-results/auth/login-dark.png" });
  const email = randomUUID() + "@example.test";
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(
    page.getByRole("heading", { name: "Create your account" }),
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
  expect((await page.request.get("/v1/auth/session")).status()).toBe(401);
  await page.goto("/login?returnTo=https://example.test");
  await page.getByLabel("Email address").fill(email);
  await page.locator("#account-password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(origin + "/app");
  const account = page.getByRole("button", { name: "Account options" });
  const signOut = page.getByRole("button", { name: "Sign out" });
  await expect(account).toBeVisible();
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
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(signOut).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await expect(signOut).toBeHidden();
  await page.emulateMedia({ colorScheme: "light" });
  await account.click();
  await page.screenshot({ path: "test-results/auth/profile-light.png" });
  await page.getByText("New conversation", { exact: true }).click();
  await expect(signOut).toBeHidden();
  await page.emulateMedia({ colorScheme: "dark" });
  await account.click();
  await page.screenshot({ path: "test-results/auth/profile-dark.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  const menuBounds = await page.locator(".account-dropdown").boundingBox();
  expect(menuBounds).not.toBeNull();
  expect(menuBounds?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((menuBounds?.x ?? 390) + (menuBounds?.width ?? 1)).toBeLessThanOrEqual(
    390,
  );
  await page.screenshot({ path: "test-results/auth/profile-mobile.png" });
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

test("responsive authentication fits on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await expect(
    page.getByRole("heading", { name: "Welcome back" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/auth/mobile.png" });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/auth/mobile-dark.png" });
});

test("authentication cards fit a desktop and scroll naturally on a short mobile viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  for (const path of ["/login", "/register"]) {
    await page.goto(path);
    const panel = await page.locator(".auth-panel").boundingBox();
    const header = await page.locator(".auth-header").boundingBox();
    if (!panel || !header) throw new Error("Authentication layout missing");
    expect(Math.abs(panel.x + panel.width / 2 - 683)).toBeLessThan(2);
    expect(
      Math.abs(panel.y + panel.height / 2 - (header.height + 768) / 2),
    ).toBeLessThan(2);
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
  expect(await stream.text()).toContain("event: run.cancelled");
  expect((await request.get("/v1/auth/session")).status()).toBe(401);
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
  await expect(page.getByText(/12 input tokens/)).toBeVisible();
  await expect(page.locator(".generation-total")).toContainText(
    "Total response",
  );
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
  await expect(page.locator(".message-usage")).toContainText("7 output tokens");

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
    "Try again in 1 min 15 sec. Your draft was kept.",
  );
  await expect(draft).toHaveValue("Keep this authenticated draft");
  await page.unroute("**/v1/runs");
  await draft.fill("Fail the pilot fixture");
  await send.click();
  await expect(page.locator(".message-error")).toContainText(
    "PROVIDER_UNAVAILABLE",
  );
});
