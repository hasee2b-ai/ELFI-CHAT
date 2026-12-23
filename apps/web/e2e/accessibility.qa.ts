import { expect, test } from "@playwright/test";
import axe from "axe-core";
import type { Page } from "@playwright/test";

declare global {
  interface Window {
    axe?: Pick<typeof axe, "run">;
  }
}

async function scan(page: Page, surface: string) {
  await page.evaluate(axe.source);
  const findings = await page.evaluate(async () => {
    const engine = window.axe;
    if (!engine) throw new Error("Accessibility scanner did not load");
    const result = await engine.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      },
    });
    return result.violations.map(({ id, impact, nodes }) => ({
      id,
      impact,
      targets: nodes.map((node) => node.target),
    }));
  });
  expect.soft(findings, surface).toEqual([]);
}

test("checks authentication and keyboard-operated workspace surfaces for WCAG violations", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/register");
  await scan(page, "registration");
  await page.emulateMedia({ colorScheme: "dark" });
  await scan(page, "registration dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/login");
  await scan(page, "login");
  await page.emulateMedia({ colorScheme: "dark" });
  await scan(page, "login dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByLabel("Email").fill("management@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("a fixture only memorable phrase");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  const search = page.getByRole("button", { name: "Search conversations" });
  await search.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await scan(page, "search dialog in light appearance");
  await page.screenshot({ path: "test-results/phase10/search-light.png" });
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("button", { name: "Fixture title to manage", exact: true })
    .click();
  await expect(page.getByText(/Saved management reply/)).toBeVisible();
  await scan(page, "saved transcript in dark appearance at 320px");
  await page.screenshot({
    path: "test-results/phase10/transcript-dark-320.png",
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});
