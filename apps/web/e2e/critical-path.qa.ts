import { expect, test } from "@playwright/test";

test("restores fixture streaming, downloads history, and signs out on mobile", async ({
  page,
}, testInfo) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /hydration|did not match/i.test(message.text())
    )
      pageErrors.push(message.text());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("Email").fill("modeling@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("a fixture only memorable phrase");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page
    .getByRole("textbox", { name: "Message ELFI CHAT" })
    .fill("Model fixture first");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const answer = page.getByText(
    "Fixture answer from sensenova-6.8-flash-lite.",
    { exact: true },
  );
  await expect(answer).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy response" }),
  ).toBeVisible();
  const conversationUrl = page.url();
  await page.reload();
  await expect(answer).toBeVisible();
  if (testInfo.project.name === "chromium") {
    const navigation = await page.evaluate(() => {
      const [entry] = performance.getEntriesByType("navigation");
      const scripts = performance
        .getEntriesByType("resource")
        .filter(
          (resource): resource is PerformanceResourceTiming =>
            resource instanceof PerformanceResourceTiming &&
            new URL(resource.name).pathname.endsWith(".js"),
        );
      return {
        documentNavigationMs: Math.round(entry?.duration ?? 0),
        scriptRequests: scripts.length,
        transferredScriptBytes: scripts.reduce(
          (bytes, resource) => bytes + resource.transferSize,
          0,
        ),
      };
    });
    console.log(
      JSON.stringify({
        fixture: "authenticated workspace reload",
        ...navigation,
      }),
    );
    await page.screenshot({
      path: "test-results/phase10/workspace-mobile.png",
    });
  }
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("button", { name: "Model fixture first", exact: true })
    .first()
    .click();
  await expect(answer).toBeVisible();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("button", { name: /Actions for Model fixture first/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Export conversation" }).click();
  const download = page.waitForEvent("download", { timeout: 8_000 });
  await page
    .getByRole("button", { name: "Markdown (.md)", exact: true })
    .click();
  expect((await download).suggestedFilename()).toMatch(/\.md$/);
  await page
    .getByRole("button", { name: "Close navigation", exact: true })
    .first()
    .click();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  const openNavigation = page.getByRole("button", { name: "Open navigation" });
  await expect(openNavigation).toBeFocused();
  await openNavigation.click();
  const drawer = page.getByRole("dialog", { name: "Conversation navigation" });
  await drawer.getByRole("button", { name: "Account options" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goBack({ waitUntil: "commit" });
  await expect(answer).toHaveCount(0);
  await page.goto(conversationUrl);
  await expect(page).toHaveURL(/\/login/);
  await expect(answer).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
