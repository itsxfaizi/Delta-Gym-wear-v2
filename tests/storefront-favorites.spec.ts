import { expect, test } from "@playwright/test";
import { storefrontFixture as fixture } from "./storefront-fixture";

test("catalog favorites toggle with the keyboard and persist across reloads", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/shop?q=${fixture.search}`);
  const shopUrl = page.url();
  const favorite = page.getByRole("button", { name: `Favorite ${fixture.title}`, exact: true });
  await expect(favorite).toBeEnabled();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");

  await favorite.press("Enter");
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await expect(favorite).toBeFocused();
  await expect(page).toHaveURL(shopUrl);
  await page.reload();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-opening-curtain]")).not.toBeInViewport();
  await favorite.evaluate((button) => button.scrollIntoView({ block: "center" }));
  await page.locator(".product-card").filter({ has: favorite }).locator(".product-image-link img")
    .evaluate((image) => (image as HTMLImageElement).decode());
  await page.screenshot({ path: testInfo.outputPath("catalog-favorite-selected-390.png") });

  await favorite.press("Space");
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await expect(favorite).toBeFocused();
  await page.reload();
  await expect(favorite).toBeEnabled();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await expect(page).toHaveURL(shopUrl);
});
