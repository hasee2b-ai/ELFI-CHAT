import { expect, test } from "@playwright/test";

test("public enrollment links follow the account fixture and the workspace remains private", async ({
  page,
}) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Think smarter.",
  );
  await expect(
    page.getByRole("link", { name: "Create an account" }).first(),
  ).toHaveAttribute("href", "/register");
  await expect(
    page.getByRole("link", { name: "Sign in", exact: true }).first(),
  ).toHaveAttribute("href", "/login");
  const privatePath = "/app?conversation=12345678-1234-4321-8123-123456789abc";
  await page.goto(privatePath);
  const target = new URL(page.url());
  expect(target.pathname).toBe("/login");
  expect(target.searchParams.get("returnTo")).toBe(privatePath);
  await expect(
    page.getByRole("link", { name: "Create an account" }),
  ).toBeVisible();
});
