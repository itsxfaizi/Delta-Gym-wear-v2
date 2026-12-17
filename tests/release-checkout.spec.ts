import { randomUUID } from "node:crypto";
import { expect, type Page, type Request } from "@playwright/test";

import { E2E_EMAIL_DOMAIN, createConfirmedUser, envValue, withDb } from "./db";
import { test, usesDevelopmentCatalog } from "./storefront-fixture";

const phone = "03004445566";

test.skip(usesDevelopmentCatalog, "A seeded test database is required");

async function prepareCheckout(page: Page, handle: string, email: string) {
  await page.goto(`/products/${handle}`);
  await page.getByRole("radio", { name: "M", exact: true }).click();
  await page.getByRole("button", { name: "ADD TO CART" }).click();
  await page.getByRole("link", { name: "Checkout" }).first().click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Mobile number").fill(phone);
  await page.getByLabel("Full name").fill("Release Validation Buyer");
  await page.getByLabel("Delivery phone").fill(phone);
  await page.getByLabel("Address", { exact: true }).fill("14 Jinnah Avenue");
  await page.getByLabel("City").fill("Islamabad");
  await page.getByLabel("Province").fill("Islamabad Capital Territory");
  await page.getByLabel(/country code/i).fill("PK");
}

function isCheckoutAction(request: Request) {
  return request.method() === "POST" && new URL(request.url()).pathname === "/checkout" &&
    Boolean(request.headers()["next-action"]);
}

async function variant(handle: string) {
  return withDb(async (sql) => {
    const [row] = await sql`
      select v.id, v.stock_quantity from product_variants v
      join products p on p.id = v.product_id where p.handle = ${handle} and v.size = 'M'
    `;
    return row as { id: string; stock_quantity: number };
  });
}

async function ordersFor(email: string) {
  return withDb((sql) => sql`
    select o.order_number, o.subtotal_amount, o.shipping_amount, o.total_amount, o.customer_id,
           i.unit_price_amount, i.line_total_amount, i.quantity
    from orders o join order_items i on i.order_id = o.id where o.contact_email = ${email}
  `);
}

test("checkout uses the current server price and retrying the same submission charges stock only once", async ({
  browser, page, stockProduct,
}) => {
  const email = `replay.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  await prepareCheckout(page, stockProduct.handle, email);
  const before = await variant(stockProduct.handle);
  await withDb((sql) => sql`update product_variants set price_amount = 420000 where id = ${before.id}`);

  const captured = page.waitForRequest(isCheckoutAction);
  await page.getByRole("button", { name: "Place order" }).click();
  const submitted = await captured;
  await expect(page).toHaveURL(/\/orders\/DG-/);
  const orderNumber = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  const replay = await page.request.post(submitted.url(), {
    headers: { "next-action": submitted.headers()["next-action"], "content-type": submitted.headers()["content-type"] },
    data: submitted.postData()!,
  });
  expect(replay.ok()).toBe(true);

  expect(await ordersFor(email)).toEqual([{
    order_number: orderNumber,
    subtotal_amount: 420000,
    shipping_amount: 25000,
    total_amount: 445000,
    customer_id: null,
    unit_price_amount: 420000,
    line_total_amount: 420000,
    quantity: 1,
  }]);
  expect((await variant(stockProduct.handle)).stock_quantity).toBe(before.stock_quantity - 1);

  const visitor = await browser.newPage();
  try {
    await visitor.goto(`/orders/${orderNumber}`);
    await expect(visitor.getByRole("heading", { name: orderNumber })).toHaveCount(0);
    await visitor.context().addCookies([{
      name: "delta-orders",
      value: orderNumber,
      url: new URL(visitor.url()).origin,
    }]);
    await visitor.reload();
    await expect(visitor.getByRole("heading", { name: orderNumber })).toHaveCount(0);
    await visitor.goto("/track-order");
    await visitor.getByLabel(/order number/i).fill(orderNumber);
    await visitor.getByLabel(/phone/i).fill("03009999999");
    await visitor.getByRole("button", { name: /track/i }).click();
    await expect(visitor.getByText(/could not find|no order/i)).toBeVisible();
  } finally {
    await visitor.close();
  }
});

test("server rejects invalid checkout and stock shortfalls without creating orders", async ({ page, stockProduct }) => {
  const email = `validation.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  await prepareCheckout(page, stockProduct.handle, email);
  const before = await variant(stockProduct.handle);
  await withDb((sql) => sql`update product_variants set stock_quantity = 0 where id = ${before.id}`);
  const captured = page.waitForRequest(isCheckoutAction);
  await page.getByRole("button", { name: "Place order" }).click();
  const submitted = await captured;
  await expect(page.getByText(/no longer have enough stock/i)).toBeVisible();
  const invalid = await page.request.post(submitted.url(), {
    headers: { "next-action": submitted.headers()["next-action"], "content-type": submitted.headers()["content-type"] },
    data: submitted.postData()!.replace(email, "invalid-email"),
  });
  expect(await invalid.text()).toContain("details you entered are not valid");
  expect(await ordersFor(email)).toEqual([]);
  expect((await variant(stockProduct.handle)).stock_quantity).toBe(0);
  await expect(page.getByRole("button", { name: "Place order" })).toBeEnabled();
});

test("a failed item write rolls back the order and leaves the cart available for retry", async ({ page, stockProduct }) => {
  test.skip(
    process.env.E2E_ISOLATED_DATABASE !== "1" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(new URL(envValue("DATABASE_URL")).hostname),
    "Fault injection requires an explicitly isolated local database",
  );
  const email = `rollback.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  await prepareCheckout(page, stockProduct.handle, email);
  const before = await variant(stockProduct.handle);

  // Scope the injected failure to this test's own order and leave other fixtures alone.
  await withDb(async (sql) => {
    await sql`
      create function e2e_reject_item_write() returns trigger language plpgsql as $$
      begin
        if exists (select 1 from orders where id = new.order_id and contact_email like 'rollback.%@e2e.deltagymwear.test') then
          raise check_violation using message = 'test-only order item write failure';
        end if;
        return new;
      end;
      $$
    `;
    await sql`
      create trigger e2e_reject_item_write before insert on order_items
      for each row execute function e2e_reject_item_write()
    `;
  });
  try {
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(page.getByText("We could not place your order. Please try again.")).toBeVisible();
    const count = await withDb(async (sql) => {
      const [row] = await sql`select count(*)::int as count from orders where contact_email = ${email}`;
      return row.count;
    });
    expect(count).toBe(0);
    expect((await variant(stockProduct.handle)).stock_quantity).toBe(before.stock_quantity);
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue(email);
  } finally {
    await withDb(async (sql) => {
      await sql`drop trigger if exists e2e_reject_item_write on order_items`;
      await sql`drop function if exists e2e_reject_item_write()`;
    });
  }
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page).toHaveURL(/\/orders\/DG-/);
  expect(await ordersFor(email)).toHaveLength(1);
});

test("a signed-in order stays with the verified account when its contact email differs", async ({
  page, stockProduct,
}) => {
  const accountEmail = `account.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  const contactEmail = `contact.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  const password = "ReleaseAccountFixture!2026";
  const accountId = await createConfirmedUser(accountEmail, password);
  const otherId = await createConfirmedUser(contactEmail, password);
  await withDb((sql) => sql`
    insert into customers (tenant_id, auth_user_id, email)
    values (${envValue("DELTA_TENANT_ID")}, ${otherId}, ${contactEmail})
  `);

  await page.goto("/login?next=/account");
  await page.getByLabel("Email").fill(accountEmail);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
  await prepareCheckout(page, stockProduct.handle, contactEmail);
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page).toHaveURL(/\/orders\/DG-/);

  const [placed] = await ordersFor(contactEmail);
  const identities = await withDb((sql) => sql`
    select email, auth_user_id, id from customers where email in (${accountEmail}, ${contactEmail})
  `);
  expect(identities.find((row) => row.email === contactEmail)?.auth_user_id).toBe(otherId);
  expect(identities.find((row) => row.email === accountEmail)).toMatchObject({
    auth_user_id: accountId,
    id: placed.customer_id,
  });
  await page.goto("/account/orders");
  await expect(page.getByRole("link").filter({ hasText: placed.order_number })).toBeVisible();
});
