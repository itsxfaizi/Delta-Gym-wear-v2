import { expect, test } from "@playwright/test";
import { storefrontFixture as fixture, usesDevelopmentCatalog } from "./storefront-fixture";

/**
 * Catalogue search: tolerant of typos, debounced into the URL, and cleared from
 * the field itself. There is no Search button and no Clear button — the cross
 * inside the field is the only control.
 */

test("typing searches without a button, and a typo still finds the product", async ({ page }) => {
  await page.goto("/shop");

  const field = page.getByRole("searchbox", { name: "Search the catalog" });
  await field.fill(fixture.typo);

  // Debounced: the URL follows the field on a pause, with nothing clicked.
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(fixture.typo);
  await expect(page.getByRole("link", { name: fixture.title, exact: true })).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(fixture.typo);
});

test("word order and case do not matter", async ({ page }) => {
  await page.goto(`/shop?${new URLSearchParams({ q: fixture.reorderedSearch })}`);
  await expect(page.getByRole("link", { name: fixture.title, exact: true })).toBeVisible();
});

test("the cross clears the field and the query together", async ({ page }) => {
  await page.goto(`/shop?q=${fixture.search}`);

  const clear = page.getByRole("button", { name: "Clear search" });
  await expect(clear).toBeVisible();
  await clear.click();

  await expect(page).not.toHaveURL(/q=/);
  await expect(page.getByRole("searchbox", { name: "Search the catalog" })).toHaveValue("");

  // There is no submit button to fall back on.
  await expect(page.getByRole("button", { name: "Search", exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("searchbox", { name: "Search the catalog" })).toHaveValue(fixture.search);
});

test("nonsense matches nothing rather than everything", async ({ page }) => {
  await page.goto("/shop?q=dsadasd");
  await expect(page.getByRole("heading", { name: /no products match/i })).toBeVisible();
});

test("Back and Forward cancel a pending search while keeping input focus", async ({ page }) => {
  await page.goto("/shop");
  const field = page.getByRole("searchbox");
  await field.fill("Ease");
  await expect(page).toHaveURL(/\/shop\?q=Ease$/);

  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await field.fill("zzz");
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(/\/shop$/);
  await expect(field).toHaveValue("");
  await page.clock.runFor(350);
  await expect(page).toHaveURL(/\/shop$/);
  await expect(field).toBeFocused();

  await field.fill("zzz");
  await page.evaluate(() => history.forward());
  await expect(page).toHaveURL(/\/shop\?q=Ease$/);
  await expect(field).toHaveValue("Ease");
  await page.clock.runFor(350);
  await expect(page).toHaveURL(/\/shop\?q=Ease$/);
  await expect(field).toBeFocused();
});

test("category links filter the catalog and preserve search, size, sort and history", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const initial = `/shop?q=${fixture.search}&size=m&sort=title-asc`;
  await page.goto(initial);
  const nav = page.getByRole("navigation", { name: "Product categories" });
  const all = nav.getByRole("link", { name: "All Products" });
  const category = usesDevelopmentCatalog ? "trousers" : "tops";
  const matching = nav.getByRole("link", { name: usesDevelopmentCatalog ? "Trousers" : "Tops", exact: true });
  const product = page.getByRole("link", { name: fixture.title, exact: true });

  await expect(all).toHaveAttribute("aria-current", "true");
  await matching.press("Enter");
  await expect(page).toHaveURL((url) => url.pathname + url.search === `${initial}&category=${category}`);
  await expect(matching).toHaveAttribute("aria-current", "true");
  await expect(matching).toBeFocused();
  await expect(product).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

  await nav.getByRole("link", { name: "T-shirts" }).click();
  await expect(product).toHaveCount(0);
  await page.goBack();
  await expect(matching).toHaveAttribute("aria-current", "true");
  await expect(product).toBeVisible();
  await page.goForward();
  await expect(nav.getByRole("link", { name: "T-shirts" })).toHaveAttribute("aria-current", "true");
  await all.click();
  await expect(page).toHaveURL((url) => url.pathname + url.search === initial);
  await expect(product).toBeVisible();
});
