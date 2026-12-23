import { expect, test } from "@playwright/test";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageTranscript } from "../src/features/chat/components/message-transcript";
import type { ChatMessage } from "../src/features/chat/types";

test("appearance persists and system follows the operating system", async ({
  page,
}) => {
  await page.goto("/workspace-preview");
  await expect(page.locator(".workspace")).toHaveAttribute(
    "data-interactive",
    "true",
  );
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Switch to light mode" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(
    page.getByRole("button", { name: "Appearance options" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "System appearance" }).click();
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

test("theme control works by keyboard without View Transitions", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(Document.prototype, "startViewTransition", {
      value: undefined,
      configurable: true,
    });
  });
  await page.goto("/workspace-preview");
  const toggle = page.getByRole("button", { name: "Switch to dark mode" });
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Space");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  const system = page.getByRole("button", { name: "System appearance" });
  await system.focus();
  await page.keyboard.press("Enter");
  await expect(system).toHaveAttribute("aria-pressed", "true");
});

test("rapid theme activation stays consistent with reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/workspace-preview");
  const toggle = page.locator(".theme-toggle");
  await toggle.click();
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-theme-transition",
    "active",
  );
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
  await page.goto("/workspace-preview");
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
  await expect(page.locator(".sidebar")).toHaveCSS(
    "transform",
    "matrix(1, 0, 0, 1, 0, 0)",
  );
  await page.screenshot({
    path: "test-results/elfi-390-drawer.png",
    fullPage: true,
  });
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(
    page.getByRole("dialog", { name: "Conversation navigation" }),
  ).toHaveCount(0);
  await menu.click();
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(
    page.getByRole("textbox", { name: "Message ELFI CHAT" }),
  ).toBeFocused();
  expect(errors).toEqual([]);
});

test("desktop sidebar transitions to zero width and restores keyboard access", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/workspace-preview");
  await expect(page.locator(".workspace")).toHaveAttribute(
    "data-interactive",
    "true",
  );
  const sidebar = page.locator(".sidebar");
  const workspace = page.locator(".workspace");
  const expand = page.getByRole("button", { name: "Expand sidebar" });
  const collapse = page.getByRole("button", { name: "Collapse sidebar" });
  await expect(sidebar).toHaveCSS("width", "264px");
  await expect(workspace).toHaveCSS("transition-duration", "0.24s");
  await collapse.focus();
  await page.keyboard.press("Enter");
  await expect(expand).toBeFocused();
  await expect(sidebar).toHaveAttribute("inert", "");
  await expect(sidebar).toHaveCSS("width", "0px");
  await expect(page.locator(".main")).toHaveCSS("width", "1280px");
  await expect(sidebar.locator(".sidebar-panel")).toHaveCSS("opacity", "0");
  await expect(expand).toBeFocused();

  const frames = await sidebar.evaluate(async (element) => {
    const button = document.querySelector<HTMLButtonElement>(".expand-button");
    const panel = element.querySelector(".sidebar-panel");
    const composer = document.querySelector(".composer-wrap");
    if (!button || !panel || !composer)
      throw new Error("Missing workspace controls");
    button.click();
    const samples = [];
    for (let frame = 0; frame < 20; frame++) {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      const bounds = element.getBoundingClientRect();
      const composerBounds = composer.getBoundingClientRect();
      samples.push({
        width: bounds.width,
        panelWidth: panel.getBoundingClientRect().width,
        opacity: Number(getComputedStyle(panel).opacity),
        overflow: document.documentElement.scrollWidth > innerWidth,
        centerError: Math.abs(
          composerBounds.left +
            composerBounds.width / 2 -
            (bounds.width + innerWidth) / 2,
        ),
      });
    }
    return samples;
  });
  expect(
    frames.some(
      ({ width, opacity }) =>
        width > 0 && width < 264 && opacity > 0 && opacity < 1,
    ),
  ).toBe(true);
  expect(
    frames.every(
      ({ panelWidth, overflow, centerError }) =>
        panelWidth === 264 && !overflow && centerError < 1,
    ),
  ).toBe(true);
  await expect(sidebar).toHaveCSS("width", "264px");
  await expect(collapse).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(expand).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(collapse).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(expand).toBeFocused();
  await expect(sidebar).toHaveCSS("width", "0px");
  await expect(sidebar).toHaveAttribute("inert", "");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: /Switch to (dark|light) mode/ }),
  ).toBeFocused();
  expect(errors).toEqual([]);
});

test("workspace uses borderless structural surfaces in both themes", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/workspace-preview");
  await expect(page.locator(".workspace")).toHaveAttribute(
    "data-interactive",
    "true",
  );
  const sidebar = page.locator(".sidebar");
  const main = page.locator(".workspace > .main");
  const expectSurfaces = async () => {
    await expect(sidebar).toHaveCSS("border-right-width", "0px");
    await expect(sidebar.locator(".sidebar-body")).toHaveCSS(
      "border-top-width",
      "0px",
    );
    await expect(sidebar.locator(".sidebar-footer")).toHaveCSS(
      "border-top-width",
      "0px",
    );
    await expect(main.locator(".topbar")).toHaveCSS(
      "border-bottom-width",
      "0px",
    );
    await expect(main.locator(".composer")).toHaveCSS(
      "border-top-width",
      "1px",
    );
    const sidebarColor = await sidebar.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    await expect(main).not.toHaveCSS("background-color", sidebarColor);
  };
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveCSS("color-scheme", colorScheme);
    for (const width of [1280, 800, 390]) {
      await page.setViewportSize({ width, height: 820 });
      if (width === 390)
        await page.getByRole("button", { name: "Open navigation" }).click();
      await expectSurfaces();
      await page.screenshot({
        path: `test-results/workspace-cleanup/${width}-${colorScheme}.png`,
      });
      if (width === 390) await page.keyboard.press("Escape");
      else {
        await page.getByRole("button", { name: "Collapse sidebar" }).click();
        await expect(sidebar).toHaveCSS("width", "0px");
        await expectSurfaces();
        await page.screenshot({
          path: `test-results/sidebar-transition/${width}-collapsed-${colorScheme}.png`,
        });
        await page.getByRole("button", { name: "Expand sidebar" }).click();
      }
    }
  }
});

test("reduced motion removes the drawer transition", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/workspace-preview");
  const duration = await page
    .locator(".sidebar")
    .evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(parseFloat(duration)).toBeLessThanOrEqual(0.001);
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(page.locator(".workspace")).toHaveCSS(
    "transition-property",
    "none",
  );
});

test("composer preserves a multiline draft while generation is unavailable", async ({
  page,
}) => {
  await page.goto("/workspace-preview");
  const draft = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  await draft.fill("First line\nSecond line");
  await expect(draft).toHaveValue("First line\nSecond line");
  await expect(
    page.getByRole("button", { name: "Send message" }),
  ).toBeDisabled();
  await draft.press("Enter");
  await expect(draft).toHaveValue("First line\nSecond line");
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(draft).toHaveValue("First line\nSecond line");
  await expect(draft).toBeFocused();
});

test("composer remains reachable in a short mobile viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto("/workspace-preview");
  const draft = page.getByRole("textbox", { name: "Message ELFI CHAT" });
  await draft.fill("Draft while the viewport is short");
  const box = await draft.boundingBox();
  if (!box) throw new Error("Composer draft is outside the viewport");
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(420);
  await expect(draft).toHaveValue("Draft while the viewport is short");
});

test("isolated populated conversation fixture stays within the transcript rail", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/workspace-preview");
  const messages: ChatMessage[] = [
    {
      id: "fixture-user",
      role: "user",
      status: "completed",
      content: "Explain a very long identifier:\n" + "A".repeat(180),
    },
    {
      id: "fixture-assistant",
      role: "assistant",
      status: "completed",
      content:
        "## Example\n\n| Item | Value |\n|---|---|\n| One | Two |\n\n```typescript\nconst answer = 42;\nconst longValue = '" +
        "x".repeat(180) +
        "';\n```\n\nA concise answer.",
    },
  ];
  const html = renderToStaticMarkup(
    <div className="transcript-scroll">
      <MessageTranscript messages={messages} />
    </div>,
  );
  await page.locator(".chat-workspace").evaluate((element, transcript) => {
    const composer = element.querySelector(".composer-wrap");
    if (!composer) throw new Error("Composer missing from fixture host");
    element.replaceChildren();
    element.classList.remove("chat-empty");
    element.classList.add("chat-active");
    element.insertAdjacentHTML("afterbegin", transcript);
    element.append(composer);
  }, html);
  await expect(page.getByText("A concise answer.")).toBeVisible();
  await expect(page.locator(".chat-workspace")).toHaveClass(/chat-active/);
  expect(
    await page
      .locator(".transcript-scroll")
      .evaluate((element) => element.scrollHeight > element.clientHeight),
  ).toBe(true);
  const transcript = await page.locator(".transcript-scroll").boundingBox();
  const composer = await page.locator(".composer-wrap").boundingBox();
  if (!transcript || !composer)
    throw new Error("Active chat layout is missing");
  expect(composer.y).toBeGreaterThanOrEqual(
    transcript.y + transcript.height - 1,
  );
  expect(composer.y + composer.height).toBeLessThanOrEqual(844);
  const codeScroll = await page
    .locator(".code-block pre")
    .evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(codeScroll).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: "test-results/elfi-fixture-conversation.png",
    fullPage: true,
  });
});

for (const width of [1920, 1366, 1024, 768, 390, 320]) {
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
              : width === 1366 || width === 1024
                ? 768
                : 1080,
    });
    await page.goto("/workspace-preview");
    await expect(
      page.getByRole("heading", { name: "Make room for curiosity." }),
    ).toBeVisible();
    const welcome = await page.locator(".chat-welcome").boundingBox();
    const composer = await page.locator(".composer").boundingBox();
    const send = await page
      .getByRole("button", { name: "Send message" })
      .boundingBox();
    if (!welcome || !composer || !send)
      throw new Error("Empty chat layout is missing");
    expect(composer.y - (welcome.y + welcome.height)).toBeGreaterThanOrEqual(
      16,
    );
    expect(composer.y - (welcome.y + welcome.height)).toBeLessThanOrEqual(48);
    expect(send.x).toBeGreaterThan(composer.x + composer.width / 2);
    expect(composer.x + composer.width - (send.x + send.width)).toBeLessThan(
      24,
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `test-results/phase08f/empty-${width}-light.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator(".composer")).toHaveCSS(
      "background-color",
      "rgb(34, 34, 32)",
    );
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-theme-transition",
      "active",
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `test-results/phase08f/empty-${width}-dark.png`,
      fullPage: true,
    });
  });
}
