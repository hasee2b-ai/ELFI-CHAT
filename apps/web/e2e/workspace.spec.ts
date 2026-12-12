import { expect, test } from "@playwright/test";

test("appearance persists and system follows the operating system", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".workspace")).toHaveAttribute(
    "data-interactive",
    "true",
  );
  const appearance = page.getByLabel("Appearance");
  await appearance.selectOption("dark");
  await page.reload();
  await expect(appearance).toHaveValue("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await appearance.selectOption("system");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect
    .poll(() =>
      page
        .locator("html")
        .evaluate((element) => getComputedStyle(element).colorScheme),
    )
    .toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect
    .poll(() =>
      page
        .locator("html")
        .evaluate((element) => getComputedStyle(element).colorScheme),
    )
    .toBe("light");
});

test("mobile drawer restores keyboard focus and page has no browser errors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".workspace")).toHaveAttribute(
    "data-interactive",
    "true",
  );
  const menu = page.getByRole("button", { name: "Open navigation" });
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to workspace" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu).toBeFocused();
  expect(
    await menu.evaluate((element) => getComputedStyle(element).outlineStyle),
  ).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Conversation navigation" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Close navigation", exact: true }).first(),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(
    page.getByRole("dialog", { name: "Conversation navigation" }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("desktop sidebar collapses and expands", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".workspace")).toHaveAttribute(
    "data-interactive",
    "true",
  );
  await page.getByRole("button", { name: "Collapse sidebar" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".workspace")).toHaveClass(/workspace-collapsed/);
  await page.getByRole("button", { name: "Expand sidebar" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".workspace")).not.toHaveClass(
    /workspace-collapsed/,
  );
});

test("reduced motion removes the drawer transition", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const duration = await page
    .locator(".sidebar")
    .evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(parseFloat(duration)).toBeLessThanOrEqual(0.001);
});

for (const width of [1920, 1366, 768, 390, 320]) {
  test(`workspace reflows without horizontal overflow at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width,
      height:
        width === 320
          ? 568
          : width === 390
            ? 844
            : width === 768
              ? 1024
              : width === 1366
                ? 768
                : 1080,
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Make room for curiosity." }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 1366 || width === 390) {
      await page.screenshot({
        path: `test-results/elfi-${width}-light.png`,
        fullPage: true,
      });
      await page.getByLabel("Appearance").selectOption("dark");
      await page.screenshot({
        path: `test-results/elfi-${width}-dark.png`,
        fullPage: true,
      });
    }
  });
}
