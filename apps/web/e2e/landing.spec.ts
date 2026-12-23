import { expect, test } from "@playwright/test";
import axe from "axe-core";

test("public content links to its sections and reasoning examples stay local", async ({
  page,
}) => {
  const unsafeRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.pathname.startsWith("/v1/") ||
      url.hostname === "token.sensenova.ai"
    )
      unsafeRequests.push(url.pathname);
  });
  await page.goto("/");
  await expect(page).toHaveTitle(/ELFI CHAT/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Think smarter.Create better.",
  );
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  for (const [label, target] of [
    ["Features", "features"],
    ["AI Models", "models"],
    ["Use Cases", "use-cases"],
    ["FAQ", "faq"],
  ]) {
    await nav.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${target}$`));
    await expect(page.locator(`#${target}`)).toBeInViewport();
  }
  await expect(
    page.getByRole("link", {
      name: /Sign in|Create an account|Open ELFI CHAT/,
    }),
  ).toHaveCount(0);
  await page.getByRole("radio", { name: "Flash", exact: true }).press("Space");
  await expect(page.getByRole("radio", { name: "Medium" })).toHaveCount(0);
  await page.getByRole("radio", { name: "High" }).press("Space");
  await expect(
    page.getByText("Complex questions", { exact: true }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Flash Lite" }).press("Space");
  await expect(page.getByRole("radio", { name: "Medium" })).toBeVisible();
  await expect(page.locator("#models")).toContainText(
    "Text only in the ELFI CHAT pilot",
  );
  await expect(page.locator(".landing-devices")).toHaveCount(1);
  const imageExample = page.getByRole("group", {
    name: "Example image category",
  });
  await expect(
    imageExample.getByRole("radio", { name: "Landscape" }),
  ).toBeChecked();
  await imageExample
    .getByRole("radio", { name: "Architecture" })
    .press("Space");
  await expect(
    page.getByRole("img", { name: /cream stone facade/ }),
  ).toBeVisible();
  await expect(
    page
      .locator(".landing-image-demo")
      .getByText("What gives this facade its rhythm?"),
  ).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(
    imageExample.getByRole("radio", { name: "Everyday object" }),
  ).toBeChecked();
  await expect(
    page.getByRole("img", { name: /cobalt ceramic mug/ }),
  ).toBeVisible();
  await expect(page.getByText(/coaster looks like cork/)).toBeVisible();
  await expect(page.locator("main")).not.toContainText(
    /@example\.test|Saved management reply|Historical fork prompt/,
  );
  expect(unsafeRequests).toEqual([]);
});

test("mobile navigation, FAQ, saved appearance, and reduced motion work by keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/");
  const open = page.getByRole("button", { name: "Open navigation" });
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("navigation", { name: "Mobile navigation" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await open.click();
  await page
    .getByRole("navigation", { name: "Mobile navigation" })
    .getByRole("link", { name: "FAQ" })
    .click();
  await expect(page).toHaveURL(/#faq$/);
  await page.getByText("Can I upload images?", { exact: true }).click();
  await expect(
    page.getByText(/ELFI CHAT currently limits 6\.9 Flash to text/),
  ).toBeVisible();
  const question = page.getByText("How are submitted images handled?", {
    exact: true,
  });
  await question.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(/sent to SenseNova for processing/, { exact: false }).last(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(
    await page
      .locator("html")
      .evaluate((root) => getComputedStyle(root).scrollBehavior),
  ).toBe("auto");
  await page.getByRole("button", { name: "Switch to light mode" }).focus();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Use system appearance" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
});

test("production layout reflows, delivers local assets and passes targeted accessibility checks", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // Decode offscreen images before full-page captures of the lazy-loaded sections.
  await page.evaluate(async () => {
    await Promise.all(
      Array.from(document.images, async (image) => {
        image.loading = "eager";
        await image.decode();
      }),
    );
  });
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
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      const hero = await page.getByRole("heading", { level: 1 }).boundingBox();
      expect(hero && hero.x + hero.width).toBeLessThanOrEqual(width);
      if ([1366, 768, 390].includes(width)) {
        await page.screenshot({
          path: `test-results/phase10.1/landing-${width}-${colorScheme}.png`,
          fullPage: true,
          caret: "initial",
        });
      }
    }
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(axe.source);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const violations = await page.evaluate(async () => {
      const engine = window.axe;
      if (!engine) throw new Error("Accessibility scanner did not load");
      const scan = await engine.run({
        runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
      });
      return scan.violations.map(({ id, nodes }) => ({
        id,
        targets: nodes.map(({ target }) => target),
      }));
    });
    expect(violations).toEqual([]);
  }
  const measurements = await page.evaluate(async () => {
    const images = Array.from(document.images);
    await Promise.all(
      images.map(async (image) => {
        image.loading = "eager";
        await image.decode();
      }),
    );
    const navigation = performance.getEntriesByType("navigation")[0];
    const resources = performance
      .getEntriesByType("resource")
      .filter((entry) => entry instanceof PerformanceResourceTiming);
    return {
      navigationMs: Math.round(navigation?.duration ?? 0),
      transferBytes: resources
        .filter((entry) => !entry.name.endsWith("axe.min.js"))
        .reduce((total, entry) => total + entry.transferSize, 0),
      decodedImages: images.length,
      localImages: images.every(
        (image) => new URL(image.currentSrc).origin === location.origin,
      ),
    };
  });
  expect(measurements.decodedImages).toBeGreaterThanOrEqual(4);
  expect(measurements.localImages).toBe(true);
  expect(errors).toEqual([]);
  console.info(
    JSON.stringify({ fixture: "landing production build", ...measurements }),
  );
});
