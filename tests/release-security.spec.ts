import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { expect, type Page, type Request } from "@playwright/test";

import { E2E_EMAIL_DOMAIN, createConfirmedUser, envValue, withDb } from "./db";
import { OWNER_PASSWORD, signInAsOwner } from "./helpers";
import { test, usesDevelopmentCatalog } from "./storefront-fixture";

test.skip(usesDevelopmentCatalog, "A seeded local test database is required");

const PASSWORD = "ReleaseSecFixture!2026";
const PHONE = "03007778899";

async function signInJwt(email: string, password: string): Promise<string> {
  const url = envValue("NEXT_PUBLIC_SUPABASE_URL");
  const anon = envValue("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anon, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.ok, `JWT sign-in failed for ${email}: HTTP ${res.status}`).toBe(true);
  const body = (await res.json()) as { access_token: string };
  return body.access_token;
}

async function restGet(table: string, jwt?: string): Promise<{ status: number; rows: unknown[] }> {
  const url = envValue("NEXT_PUBLIC_SUPABASE_URL");
  const anon = envValue("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const res = await fetch(`${url}/rest/v1/${table}?select=*`, {
    headers: {
      apikey: anon,
      Authorization: `Bearer ${jwt ?? anon}`,
    },
  });
  const body = await res.json().catch(() => []);
  return { status: res.status, rows: Array.isArray(body) ? body : [] };
}

async function restInsert(table: string, payload: Record<string, unknown>, jwt?: string): Promise<number> {
  const url = envValue("NEXT_PUBLIC_SUPABASE_URL");
  const anon = envValue("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const res = await fetch(`${url}/rest/v1/${table}`, {
    method: "POST",
    headers: {
      apikey: anon,
      Authorization: `Bearer ${jwt ?? anon}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return res.status;
}

function isCheckoutAction(request: Request) {
  return (
    request.method() === "POST" &&
    new URL(request.url()).pathname === "/checkout" &&
    Boolean(request.headers()["next-action"])
  );
}

async function prepareCheckout(page: Page, handle: string, email: string, qty = 1) {
  await page.goto(`/products/${handle}`);
  await page.getByRole("radio", { name: "M", exact: true }).click();
  if (qty > 1) await page.getByRole("spinbutton", { name: "Quantity", exact: true }).fill(String(qty));
  await page.getByRole("button", { name: "ADD TO CART" }).click();
  await page.getByRole("link", { name: "Checkout" }).first().click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Mobile number").fill(PHONE);
  await page.getByLabel("Full name").fill("Security Audit Buyer");
  await page.getByLabel("Delivery phone").fill(PHONE);
  await page.getByLabel("Address", { exact: true }).fill("22 Audit Lane");
  await page.getByLabel("City").fill("Lahore");
  await page.getByLabel("Province").fill("Punjab");
  await page.getByLabel(/country code/i).fill("PK");
}

test("RLS and PostgREST grants enforce anon, customer, role-scoped staff, and cross-tenant isolation", async () => {
  const tenantA = envValue("DELTA_TENANT_ID");
  const tenantB = randomUUID();
  const productBId = randomUUID();
  const customerAEmail = `rls-custa.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  const customerBEmail = `rls-custb.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  const editorEmail = `rls-editor.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  const auditorEmail = `rls-auditor.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;
  const tenantBOwnerEmail = `rls-tenantb.${randomUUID()}@${E2E_EMAIL_DOMAIN}`;

  const [custAId, custBId, editorId, auditorId, tenantBOwnerId] = await Promise.all([
    createConfirmedUser(customerAEmail, PASSWORD),
    createConfirmedUser(customerBEmail, PASSWORD),
    createConfirmedUser(editorEmail, PASSWORD),
    createConfirmedUser(auditorEmail, PASSWORD),
    createConfirmedUser(tenantBOwnerEmail, PASSWORD),
  ]);

  await withDb((sql) =>
    sql.begin(async (tx) => {
      await tx`insert into tenants (id, slug, name) values (${tenantB}, ${`rls-tenant-${tenantB.slice(0, 8)}`}, 'Isolated Tenant B')`;
      await tx`insert into memberships (tenant_id, auth_user_id, role, status) values
        (${tenantA}, ${editorId}, 'catalog_editor', 'active'),
        (${tenantA}, ${auditorId}, 'auditor', 'active'),
        (${tenantB}, ${tenantBOwnerId}, 'owner', 'active')`;
      await tx`insert into customers (tenant_id, auth_user_id, email, full_name) values
        (${tenantA}, ${custAId}, ${customerAEmail}, 'Customer A'),
        (${tenantA}, ${custBId}, ${customerBEmail}, 'Customer B'),
        (${tenantB}, ${tenantBOwnerId}, ${tenantBOwnerEmail}, 'Tenant B Customer')`;
      await tx`insert into products (id, tenant_id, handle, title) values
        (${productBId}, ${tenantB}, ${`tenantb-secret-${tenantB.slice(0, 8)}`}, 'Tenant B Secret Product')`;
    }),
  );

  try {
    // 1. Anon key is denied on EVERY table (401/403 from REVOKE ALL + RLS)
    const allTables = [
      "tenants", "memberships", "products", "product_variants", "media_references",
      "product_revisions", "audit_events", "customers", "addresses", "carts",
      "cart_items", "orders", "order_items", "order_ops", "order_number_counters", "rate_limits",
    ];
    for (const table of allTables) {
      const res = await restGet(table);
      expect([401, 403], `anon must be denied on ${table}, got ${res.status}`).toContain(res.status);
      expect(res.rows).toHaveLength(0);
    }

    // 2. Customer A & B (non-staff authenticated JWTs) receive 0 rows / denial on all tables
    const [custAJwt, custBJwt, editorJwt, auditorJwt, tenantBJwt] = await Promise.all([
      signInJwt(customerAEmail, PASSWORD),
      signInJwt(customerBEmail, PASSWORD),
      signInJwt(editorEmail, PASSWORD),
      signInJwt(auditorEmail, PASSWORD),
      signInJwt(tenantBOwnerEmail, PASSWORD),
    ]);

    for (const jwt of [custAJwt, custBJwt]) {
      for (const table of ["customers", "orders", "order_items", "products", "product_variants"]) {
        const res = await restGet(table, jwt);
        expect(res.rows, `customer must read 0 rows from ${table}`).toHaveLength(0);
      }
      for (const priv of ["addresses", "order_ops", "memberships", "audit_events", "rate_limits"]) {
        const res = await restGet(priv, jwt);
        expect([401, 403], `customer must be denied on ${priv}`).toContain(res.status);
      }
    }

    // 3. catalog_editor: reads Tenant A catalog ONLY; denied PII (orders/customers) and Tenant B; denied writes
    const editorProducts = await restGet("products", editorJwt);
    expect(editorProducts.status).toBe(200);
    expect(editorProducts.rows.length).toBeGreaterThan(0);
    expect(editorProducts.rows.every((r: unknown) => (r as { tenant_id: string }).tenant_id === tenantA)).toBe(true);
    expect((await restGet("orders", editorJwt)).rows).toHaveLength(0);
    expect((await restGet("order_items", editorJwt)).rows).toHaveLength(0);
    expect((await restGet("customers", editorJwt)).rows).toHaveLength(0);
    expect([401, 403]).toContain(await restInsert("products", { tenant_id: tenantA, handle: "forged", title: "Forged" }, editorJwt));

    // 4. auditor (Tenant A): reads Tenant A orders/customers/products, ZERO Tenant B rows, denied order_ops/writes
    const auditorCustomers = await restGet("customers", auditorJwt);
    expect(auditorCustomers.status).toBe(200);
    expect(auditorCustomers.rows.length).toBeGreaterThan(0);
    expect(auditorCustomers.rows.every((r: unknown) => (r as { tenant_id: string }).tenant_id === tenantA)).toBe(true);
    expect([401, 403]).toContain((await restGet("order_ops", auditorJwt)).status);

    // 5. Cross-tenant denial: Tenant B owner sees ONLY Tenant B rows, ZERO Tenant A rows
    const tenantBProducts = await restGet("products", tenantBJwt);
    expect(tenantBProducts.status).toBe(200);
    expect(tenantBProducts.rows).toHaveLength(1);
    expect((tenantBProducts.rows[0] as { id: string }).id).toBe(productBId);
    const tenantBCustomers = await restGet("customers", tenantBJwt);
    expect(tenantBCustomers.rows.every((r: unknown) => (r as { tenant_id: string }).tenant_id === tenantB)).toBe(true);
  } finally {
    await withDb((sql) =>
      sql.begin(async (tx) => {
        await tx`delete from memberships where auth_user_id in (${editorId}, ${auditorId}, ${tenantBOwnerId})`;
        await tx`delete from customers where tenant_id = ${tenantB}`;
        await tx`delete from products where tenant_id = ${tenantB}`;
        await tx`delete from tenants where id = ${tenantB}`;
      }),
    );
  }
});

test("concurrent checkouts generate unique order numbers and conflicting checkoutKey payloads are rejected", async ({
  page,
  stockProduct,
}) => {
  const baseEmail = `concur.${randomUUID().slice(0, 8)}@${E2E_EMAIL_DOMAIN}`;
  await prepareCheckout(page, stockProduct.handle, baseEmail);

  const captured = page.waitForRequest(isCheckoutAction);
  await page.getByRole("button", { name: "Place order" }).click();
  const submitted = await captured;
  await expect(page).toHaveURL(/\/orders\/DG-/);
  const firstOrderNumber = (await page.getByRole("heading", { level: 1 }).innerText()).trim();

  const headers = {
    "next-action": submitted.headers()["next-action"],
    "content-type": submitted.headers()["content-type"],
  };
  const originalBody = submitted.postData()!;
  // Extract original checkoutKey UUID (the second top-level arg in the Next action payload)
  const keyMatch = originalBody.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [];
  const checkoutKey = keyMatch[keyMatch.length - 1];
  expect(checkoutKey).toBeTruthy();

  // 1. Conflicting payload with SAME checkoutKey must be rejected without creating another order
  const conflictingBody = originalBody.replace("Security Audit Buyer", "Tampered Buyer Name");
  expect(conflictingBody).not.toBe(originalBody);
  const conflictRes = await page.request.post(submitted.url(), { headers, data: conflictingBody });
  expect(conflictRes.ok()).toBe(true);
  expect(await conflictRes.text()).toContain("already submitted a different order");

  // 2. Five concurrent distinct checkouts on the same UTC day must produce 5 unique sequential order numbers
  const burstEmails = Array.from({ length: 5 }, (_, i) => `burst${i}.${randomUUID().slice(0, 8)}@${E2E_EMAIL_DOMAIN}`);
  const burstResponses = await Promise.all(
    burstEmails.map((email) => {
      const freshKey = randomUUID();
      const body = originalBody.replaceAll(baseEmail, email).replace(checkoutKey, freshKey);
      return page.request.post(submitted.url(), { headers, data: body });
    }),
  );
  for (const res of burstResponses) {
    expect(res.ok()).toBe(true);
  }

  // 3. Four CONCURRENT identical checkoutKey submissions from scratch must create only 1 order and charge stock once
  const sharedReplayKey = randomUUID();
  const sharedReplayEmail = `concur-same.${randomUUID().slice(0, 8)}@${E2E_EMAIL_DOMAIN}`;
  const sharedReplayBody = originalBody.replaceAll(baseEmail, sharedReplayEmail).replace(checkoutKey, sharedReplayKey);
  const identicalBurst = await Promise.all(
    Array.from({ length: 4 }, () => page.request.post(submitted.url(), { headers, data: sharedReplayBody })),
  );
  for (const res of identicalBurst) {
    expect(res.ok()).toBe(true);
  }
  const identicalOrders = await withDb((sql) => sql`
    select order_number from orders where contact_email = ${sharedReplayEmail}
  `);
  expect(identicalOrders).toHaveLength(1);

  const placedOrders = await withDb((sql) => sql`
    select order_number, contact_email from orders
    where contact_email = any(${[baseEmail, ...burstEmails, sharedReplayEmail]})
    order by order_number asc
  `);
  expect(placedOrders).toHaveLength(7);
  const uniqueNumbers = new Set(placedOrders.map((r) => r.order_number));
  expect(uniqueNumbers.size).toBe(7);
  expect(uniqueNumbers.has(firstOrderNumber)).toBe(true);

  // Stock decremented by exactly 7 (1 original + 5 distinct burst + 1 from 4x concurrent identical replay; 0 from conflict)
  const [variantRow] = await withDb((sql) => sql`
    select v.stock_quantity from product_variants v
    join products p on p.id = v.product_id
    where p.handle = ${stockProduct.handle} and v.size = 'M'
  `);
  expect(variantRow.stock_quantity).toBe(5);
});

test("cancelling a pre-dispatch order restocks sellable inventory exactly once; refused post-dispatch does not auto-restock", async ({
  page,
  stockProduct,
}) => {
  test.skip(!OWNER_PASSWORD, "E2E_ADMIN_PASSWORD required");
  const cancelEmail = `restock-cancel.${randomUUID().slice(0, 8)}@${E2E_EMAIL_DOMAIN}`;
  const refuseEmail = `restock-refuse.${randomUUID().slice(0, 8)}@${E2E_EMAIL_DOMAIN}`;

  const getStock = async () => {
    const [row] = await withDb((sql) => sql`
      select v.stock_quantity from product_variants v
      join products p on p.id = v.product_id
      where p.handle = ${stockProduct.handle} and v.size = 'M'
    `);
    return Number(row.stock_quantity);
  };

  // Order 1: qty 2, cancelled before dispatch -> must restock +2 once
  await prepareCheckout(page, stockProduct.handle, cancelEmail, 2);
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page).toHaveURL(/\/orders\/DG-/);
  const cancelOrderNum = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  expect(await getStock()).toBe(10);

  // Order 2: qty 3, shipped then refused -> must NOT auto-restock
  await prepareCheckout(page, stockProduct.handle, refuseEmail, 3);
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page).toHaveURL(/\/orders\/DG-/);
  const refuseOrderNum = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  expect(await getStock()).toBe(7);

  await signInAsOwner(page, "/admin/orders");

  // Cancel Order 1 (consequential -> confirmation dialog)
  await page.getByRole("link", { name: cancelOrderNum }).first().click();
  await expect(page.getByRole("heading", { name: cancelOrderNum })).toBeVisible();
  await page.getByRole("button", { name: "Cancelled", exact: true }).click();
  await page.getByRole("button", { name: "Yes, continue" }).click();
  await expect(page.getByText(/Order moved to cancelled/i)).toBeVisible({ timeout: 20_000 });
  expect(await getStock()).toBe(9);

  const [cancelledRow] = await withDb((sql) => sql`
    select status, inventory_restocked_at from orders where order_number = ${cancelOrderNum}
  `);
  expect(cancelledRow.status).toBe("cancelled");
  expect(cancelledRow.inventory_restocked_at).not.toBeNull();

  // Advance Order 2: pending -> confirmed -> packed -> shipped -> refused
  await page.goto("/admin/orders");
  await page.getByRole("link", { name: refuseOrderNum }).first().click();
  for (const label of ["Confirmed", "Packed", "Shipped", "Refused"]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    if (label === "Shipped" || label === "Refused") {
      await page.getByRole("button", { name: "Yes, continue" }).click();
    }
    await expect(page.getByText(new RegExp(`Order moved to ${label}`, "i"))).toBeVisible({ timeout: 20_000 });
  }
  expect(await getStock()).toBe(9);
  const [refusedRow] = await withDb((sql) => sql`
    select status, inventory_restocked_at from orders where order_number = ${refuseOrderNum}
  `);
  expect(refusedRow.inventory_restocked_at).toBeNull();
});

test("catalog_editor cannot unpublish a live published product and track-order uses shared Postgres rate limits", async ({
  page,
  stockProduct,
}) => {
  const tenantA = envValue("DELTA_TENANT_ID");
  const editorEmail = `rbac-editor.${randomUUID().slice(0, 8)}@${E2E_EMAIL_DOMAIN}`;
  const editorId = await createConfirmedUser(editorEmail, PASSWORD);
  await withDb((sql) => sql`
    insert into memberships (tenant_id, auth_user_id, role, status)
    values (${tenantA}, ${editorId}, 'catalog_editor', 'active')
  `);

  try {
    const [prod] = await withDb((sql) => sql`select id from products where handle = ${stockProduct.handle}`);
    await page.goto(`/login?next=/admin/products/${prod.id}`);
    await page.getByLabel("Email").fill(editorEmail);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/products/${prod.id}`), { timeout: 60_000 });

    // Ensure form passes client validation so the server RBAC check executes
    const imgUrl = page.getByLabel("Image URL").first();
    await imgUrl.click();
    await imgUrl.selectText();
    await imgUrl.fill(`https://picsum.photos/seed/rbac-${prod.id}/600/750`);
    await expect(imgUrl).toHaveValue(`https://picsum.photos/seed/rbac-${prod.id}/600/750`);
    // Try changing status to unpublished and saving -> server must deny catalog_editor
    await page.getByLabel("Status").click();
    await page.getByRole("option", { name: "unpublished", exact: true }).click();
    await page.getByRole("button", { name: "Save product" }).click();
    await expect(page.getByText(/do not have permission/i)).toBeVisible({ timeout: 15_000 });

    const [afterProd] = await withDb((sql) => sql`select status from products where id = ${prod.id}`);
    expect(afterProd.status).toBe("published");
  } finally {
    await withDb((sql) => sql`delete from memberships where auth_user_id = ${editorId}`);
  }

  // Verify shared Postgres rate limit table records track-order lookups
  await withDb((sql) => sql`delete from rate_limits where bucket_key like 'track:%'`);
  await page.goto("/track-order");
  await page.getByLabel(/order number/i).fill("DG-261217-9999");
  await page.getByLabel(/phone/i).fill("03000000001");
  await page.getByRole("button", { name: /track/i }).click();
  await expect(page.getByText(/could not find|no order/i)).toBeVisible({ timeout: 15_000 });

  const rlRows = await withDb((sql) => sql`select bucket_key, count from rate_limits where bucket_key like 'track:%'`);
  expect(rlRows.length).toBeGreaterThan(0);
  expect(Number(rlRows[0].count)).toBeGreaterThanOrEqual(1);
  await withDb((sql) => sql`delete from rate_limits where bucket_key like 'track:%'`);
});

test("migration journal and runner succeed on fresh install, existing 0000-0002 schema upgrade, and idempotent re-run", async () => {
  const baseDbUrl = new URL(envValue("DATABASE_URL"));
  expect(["127.0.0.1", "localhost", "[::1]"]).toContain(baseDbUrl.hostname);

  const suffix = randomUUID().slice(0, 8).replaceAll("-", "");
  const freshDb = `delta_e2e_fresh_${suffix}`;
  const upgradeDb = `delta_e2e_upgrade_${suffix}`;
  const repoRoot = process.cwd();
  const migrateScript = path.join(repoRoot, "scripts", "migrate.mjs");

  const dbUrlFor = (dbName: string) => {
    const u = new URL(baseDbUrl.toString());
    u.pathname = `/${dbName}`;
    return u.toString();
  };

  // 1. Journal check-only passes
  const checkOut = execFileSync(process.execPath, [migrateScript, "--check-only"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  expect(checkOut).toContain("Verified 5 migrations in meta/_journal.json");

  await withDb(async (sql) => {
    // Seed local Supabase-compatible roles/auth.uid stub if creating fresh DBs outside `postgres`
    await sql.unsafe(`create database "${freshDb}"`);
    await sql.unsafe(`create database "${upgradeDb}"`);
  });

  const postgresMod = (await import("postgres")).default;
  const bootstrapSupabaseStubs = async (targetUrl: string) => {
    const targetSql = postgresMod(targetUrl, { ssl: false, max: 1, onnotice: () => {} });
    try {
      await targetSql.unsafe(`
        create schema if not exists auth;
        create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
        do $$ begin
          if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
          if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
          if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
        end $$;
        do $$ begin
          if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
            create publication supabase_realtime;
          end if;
        end $$;
      `);
    } finally {
      await targetSql.end({ timeout: 5 });
    }
  };

  try {
    const freshUrl = dbUrlFor(freshDb);
    const upgradeUrl = dbUrlFor(upgradeDb);
    await bootstrapSupabaseStubs(freshUrl);
    await bootstrapSupabaseStubs(upgradeUrl);

    // 2. Fresh install applies all 5 journaled migrations and enables RLS on all 16 tables
    const freshOut = execFileSync(process.execPath, [migrateScript], {
      cwd: repoRoot,
      env: { ...process.env, DATABASE_URL: freshUrl },
      encoding: "utf8",
    });
    expect(freshOut).toContain("5/5 recorded");

    const freshSql = postgresMod(freshUrl, { ssl: false, max: 1 });
    try {
      const [{ rls_count }] = await freshSql`
        select count(*)::int as rls_count from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity = true
      `;
      expect(rls_count).toBe(16);
    } finally {
      await freshSql.end({ timeout: 5 });
    }

    // 3. Existing-schema upgrade: pre-load historical 0000..0002 raw SQL (simulating unjournaled pre-release DB),
    // then run scripts/migrate.mjs to baseline 0000..0002 and apply 0003 + 0004, then re-run idempotently.
    const upgradeSql = postgresMod(upgradeUrl, { ssl: false, max: 1, onnotice: () => {} });
    try {
      for (const file of ["0000_initial_foundation.sql", "0001_orders_and_checkout.sql", "0002_order_ops.sql"]) {
        await upgradeSql.unsafe(fs.readFileSync(path.join(repoRoot, "db", "migrations", file), "utf8"));
      }
    } finally {
      await upgradeSql.end({ timeout: 5 });
    }

    const upgradeOut1 = execFileSync(process.execPath, [migrateScript], {
      cwd: repoRoot,
      env: { ...process.env, DATABASE_URL: upgradeUrl },
      encoding: "utf8",
    });
    expect(upgradeOut1).toContain("5/5 recorded");

    const upgradeOut2 = execFileSync(process.execPath, [migrateScript], {
      cwd: repoRoot,
      env: { ...process.env, DATABASE_URL: upgradeUrl },
      encoding: "utf8",
    });
    expect(upgradeOut2).toContain("5/5 recorded");
  } finally {
    await withDb(async (sql) => {
      await sql.unsafe(`drop database if exists "${freshDb}" with (force)`);
      await sql.unsafe(`drop database if exists "${upgradeDb}" with (force)`);
    });
  }
});
