import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill("a fixture only memorable phrase");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
}

const emptyText =
  /No conversations yet|Make room for curiosity|AI responses aren't available yet|New conversation/;
const visibleComposer = ":is(.composer, .composer-placeholder):visible";
const visiblePlaceholder = ".workspace-chat-placeholder:visible";

function hold() {
  const arrival = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  return {
    arrived: arrival.promise,
    release: release.resolve,
    async handler(route: Route) {
      arrival.resolve();
      await release.promise;
      await route.continue();
    },
  };
}

test("refresh keeps saved history and inference placeholders until their responses settle", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await signIn(page, "management@example.test");
  await page
    .getByRole("button", { name: "Fixture title to manage", exact: true })
    .click();
  const answer = page.getByText(/Saved management reply/);
  await expect(answer).toBeVisible();
  const selected = new URL(page.url()).searchParams.get("conversation");
  expect(selected).toBeTruthy();
  const history = hold();
  const transcript = hold();
  const models = hold();
  await page.route(/\/v1\/conversations\?/, history.handler);
  await page.route(
    new RegExp(`/v1/conversations/${selected}\\?`),
    transcript.handler,
  );
  await page.route(/\/v1\/models$/, models.handler);
  try {
    await page.reload({ waitUntil: "domcontentloaded" });
    await Promise.all([history.arrived, transcript.arrived, models.arrived]);
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Restoring your conversation" }),
    ).toBeAttached();
    await expect(page.getByText(emptyText)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Send message" }),
    ).toHaveCount(0);
    await expect(
      page.locator(".topbar-title .workspace-title-placeholder"),
    ).toBeVisible();
    const loading = await page.locator(visibleComposer).boundingBox();
    await page.screenshot({
      path: "test-results/phase10/refresh-loading-light.png",
    });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await expect(page.locator(visibleComposer)).toHaveCSS(
      "background-color",
      "rgb(34, 34, 32)",
    );
    await page.screenshot({
      path: "test-results/phase10/refresh-loading-dark.png",
    });
    history.release();
    await expect(page.locator(".topbar-title")).toHaveText(
      "Fixture title to manage",
    );
    transcript.release();
    await expect(page.locator(visiblePlaceholder)).toBeVisible();
    await expect(page.getByText(emptyText)).toHaveCount(0);
    models.release();
    await expect(answer).toBeVisible();
    await expect(page.locator(visiblePlaceholder)).toHaveCount(0);
    await expect(
      page.getByText("AI responses aren't available yet.", { exact: false }),
    ).toBeVisible();
    const loaded = await page.locator(visibleComposer).boundingBox();
    expect(loading).not.toBeNull();
    expect(loaded).not.toBeNull();
    if (!loading || !loaded)
      throw new Error("Fixture composer geometry is missing");
    expect(Math.abs(loading.width - loaded.width)).toBeLessThan(2);
    expect(Math.abs(loading.height - loaded.height)).toBeLessThanOrEqual(8);
    await page.screenshot({
      path: "test-results/phase10/refresh-restored-dark.png",
    });
  } finally {
    history.release();
    transcript.release();
    models.release();
  }
});

test("shows an empty workspace only after successful history, and retries failed initialization", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let failModels = true;
  await page.route(/\/v1\/models$/, (route) =>
    failModels ? route.fulfill({ status: 503, json: {} }) : route.continue(),
  );
  const history = hold();
  await page.route(/\/v1\/conversations\?/, history.handler);
  try {
    await signIn(page, "streaming@example.test");
    await history.arrived;
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Model availability could not be checked." }),
    ).toBeVisible();
    await expect(page.getByText(emptyText)).toHaveCount(0);
    failModels = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(visiblePlaceholder)).toBeVisible();
    await expect(page.getByText(emptyText)).toHaveCount(0);
    await page.screenshot({
      path: "test-results/phase10/refresh-loading-mobile.png",
    });
    history.release();
    await expect(
      page.getByRole("heading", { name: "Make room for curiosity." }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Model:/ })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Reasoning effort:/ }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(
      page.getByText("No conversations yet.", { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  } finally {
    history.release();
  }
});

test("hides private transcript while a restored session is checked and redirects on expiry", async ({
  page,
}) => {
  await signIn(page, "management@example.test");
  await page
    .getByRole("button", { name: "Fixture title to manage", exact: true })
    .click();
  const answer = page.getByText(/Saved management reply/);
  await expect(answer).toBeVisible();
  const arrived = Promise.withResolvers<void>();
  const expire = Promise.withResolvers<void>();
  await page.route(/\/v1\/auth\/session$/, async (route) => {
    arrived.resolve();
    await expire.promise;
    await route.fulfill({ status: 401, json: {} });
  });
  try {
    await page.evaluate(() =>
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      ),
    );
    await arrived.promise;
    await expect(
      page.getByRole("status").filter({ hasText: "Checking your session" }),
    ).toBeAttached();
    await expect(answer).toBeHidden();
    await expect(
      page.getByText(emptyText).filter({ visible: true }),
    ).toHaveCount(0);
    await page.context().clearCookies();
    expire.resolve();
    await expect(page).toHaveURL(/\/login\?expired=1$/);
    await expect(answer).toHaveCount(0);
  } finally {
    expire.resolve();
  }
});
