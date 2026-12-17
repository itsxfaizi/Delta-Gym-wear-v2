import { expect } from "@playwright/test";
import { test } from "./storefront-fixture";

test("storefront fits mobile, tablet and desktop widths", async ({ page, stockProduct }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });

  const routes = [
    { path: "/", name: "home" },
    { path: "/shop", name: "shop" },
    { path: `/products/${stockProduct.handle}`, name: "pdp" },
  ] as const;

  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width >= 768 ? 1024 : 844 });
    for (const route of routes) {
      await page.goto(route.path);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
      await page.screenshot({ path: testInfo.outputPath(`${route.name}-${width}.png`), fullPage: true, caret: "initial" });
    }
  }

  await page.getByRole("radio", { name: stockProduct.inStock, exact: true }).click();
  await page.getByRole("button", { name: "ADD TO CART" }).click();
  await expect(page.getByRole("dialog", { name: /your cart/i })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("cart-drawer-1440.png") });
  await page.getByRole("link", { name: "View cart" }).click();
  await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("cart-page-1440.png"), fullPage: true });
});
