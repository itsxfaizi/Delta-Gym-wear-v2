import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

import { E2E_EMAIL_DOMAIN, withDb } from "./db";

const mailpit = process.env.E2E_MAILPIT_URL;
const password = "ReleaseFixture!2026";

async function register(page: Page, email: string, fullName: string) {
  await page.goto("/signup");
  await page.getByLabel("Full name").fill(fullName);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
}

test("registration confirms by email and duplicate signup preserves the customer identity", async ({ page, request, browser }) => {
  test.skip(!mailpit, "E2E_MAILPIT_URL is required for confirmation email");
  const email = `registration.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  const customer = () => withDb(async (sql) => {
    const [row] = await sql`select auth_user_id, full_name from customers where email = ${email}`;
    return row;
  });

  await register(page, email, "Release Customer");
  await expect(page).toHaveURL(/\/login(?:\?|$)/);

  let messageId: string | undefined;
  await expect.poll(async () => {
    const response = await request.get(`${mailpit}/api/v1/search`, { params: { query: `to:${email}` } });
    expect(response.ok()).toBe(true);
    const { messages } = await response.json();
    messageId = messages?.[0]?.ID;
    return Boolean(messageId);
  }).toBe(true);

  const response = await request.get(`${mailpit}/api/v1/message/${messageId}`);
  expect(response.ok()).toBe(true);
  const message = await response.json();
  const link = message.Text?.match(/https?:\/\/\S+\/auth\/v1\/verify\?[^\s)]+/)?.[0] ??
    message.HTML?.match(/href="(https?:[^"]+\/auth\/v1\/verify\?[^"]+)"/)?.[1]?.replaceAll("&amp;", "&");
  expect(Boolean(link), "confirmation message contains a verification link").toBe(true);
  await page.goto(link ?? "");
  await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
  await page.reload();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "403 — no access" })).toBeVisible();

  const original = await customer();
  expect(original).toEqual({ auth_user_id: expect.any(String), full_name: "Release Customer" });
  const other = await browser.newPage();
  try {
    const response = other.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/signup");
    await register(other, email, "Different Name");
    await response;
    expect(await customer()).toEqual(original);
  } finally {
    await other.close();
  }

  await page.goto("/account");
  await page.getByRole("button", { name: /sign out/i }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/account/orders");
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/account\/orders/);
});
