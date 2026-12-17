import { expect } from "@playwright/test";
import { storefrontFixture as fixture, test, usesDevelopmentCatalog } from "./storefront-fixture";

const productUrl = `/products/${fixture.handle}`;

test("desktop About navigation keeps the footer reachable by scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 941 });
  await page.goto("/");
  const wrapper = page.locator("[data-smooth-wrapper]");
  await expect(wrapper).toHaveCSS("position", "static");
  await expect(page.locator(".landing-athlete-strip")).toHaveAttribute("data-fan", "true");

  const about = page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "About" });
  await about.press("Enter");
  await expect(page).toHaveURL(/#philosophy$/);
  await expect(page.locator("#philosophy")).toBeFocused();
  await expect.poll(() => page.locator("#philosophy").evaluate((section) =>
    Math.abs(section.getBoundingClientRect().top),
  )).toBeLessThan(2);

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.locator("#contact").evaluate((footer) =>
    Math.abs(footer.getBoundingClientRect().bottom - window.innerHeight),
  )).toBeLessThan(2);
  expect(await wrapper.evaluate((element) => element.scrollTop)).toBe(0);
});

test("desktop About preserves campaign parameters and scrolls to its fragment", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 941 });
  await page.goto("/?utm_source=review");
  await expect(page.locator("[data-smooth-wrapper]")).toHaveCSS("position", "static");
  await expect(page.locator(".landing-athlete-strip")).toHaveAttribute("data-fan", "true");
  await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "About" }).click();
  await expect(page).toHaveURL(/\/\?utm_source=review#philosophy$/);
  const section = page.locator("#philosophy");
  await expect(section).toBeFocused();
  await expect.poll(() => section.evaluate((element) => Math.abs(element.getBoundingClientRect().top))).toBeLessThan(2);
});

test("the footer brand wordmark is a working, named home link", async ({ page }) => {
  await page.goto("/shop");
  const link = page.locator("#contact").getByRole("link", { name: "Delta Gym Wear home" });
  const logo = link.locator("img");
  await expect(logo).toHaveAttribute("src", "/design-reference/assets/delta-logo.svg");
  await link.scrollIntoViewIfNeeded();
  await expect.poll(() => logo.evaluate((image) => image instanceof HTMLImageElement ? image.naturalHeight : 0)).toBeGreaterThan(0);
  const size = await logo.boundingBox();
  expect(size?.height).toBeCloseTo(32, 1);
  expect(size?.width ?? 0).toBeGreaterThan(100);
  await link.press("Enter");
  await expect(page).toHaveURL(/\/$/);
});

test("home renders five landing sections and leads to the catalog", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-landing-scene]")).toHaveCount(5);
  await expect(page.getByRole("heading", { name: "Built for those who train with intent." })).toBeVisible();
  await expect(page.locator("#engineered-title")).toBeAttached();
  await expect(page.locator("#philosophy-title")).toBeAttached();
  await expect(page.locator("#tests-title")).toBeAttached();
  await expect(page.locator("#newsletter-title")).toBeAttached();
  await page.getByRole("link", { name: "Explore Delta" }).click();
  await expect(page).toHaveURL(/\/shop$/);
  await expect(page.getByRole("heading", { name: "All Products" })).toBeVisible();
});

test("home presents the Figma logo intro on a first visit", async ({ page }) => {
  await page.goto("/");

  const intro = page.locator("[data-opening-curtain]");
  await expect(intro).toHaveAttribute("data-phase", "play");
  await expect(intro.locator("img")).toHaveAttribute("src", "/design-reference/assets/delta-logo.svg");
  await expect(intro).not.toBeInViewport();
});

test("desktop engineered rail spreads as it scrolls into view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const rail = page.locator(".landing-athlete-strip");
  await expect(rail).toHaveAttribute("data-fan", "true");
  const firstCard = rail.locator("img").first();
  const cardOffset = () => firstCard.evaluate(card => new DOMMatrix(card.style.transform || undefined).m41);
  await expect.poll(cardOffset).toBeGreaterThan(20);
  const initialOffset = await cardOffset();
  await rail.evaluate(element => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top));
  await expect.poll(async () => Math.abs(await cardOffset())).toBeLessThan(3);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(async () => Math.abs(await cardOffset() - initialOffset)).toBeLessThan(3);
});

test("mobile renders the prototype frames as normal flowing sections", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  await expect(page.locator("[data-smooth-wrapper]")).toHaveCSS("position", "static");
  await expect(page.locator("[data-landing-scene]")).toHaveCount(5);
  await expect(page.locator(".landing-athlete-strip")).toHaveCSS("overflow-x", "auto");
});

test("catalog search, filters, and sort stay in the URL", async ({ page }) => {
  await page.goto("/shop");
  // The field is debounced, so the URL follows typing without a submit button.
  await page.getByRole("searchbox", { name: "Search the catalog" }).fill(fixture.search);
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(fixture.search);
  const sizeFilter = page.getByRole("checkbox", { name: "M", exact: true });
  await sizeFilter.click();
  await expect(page).toHaveURL(/size=m/);
  await expect(sizeFilter).toBeChecked();
  await expect(sizeFilter).toBeFocused();
  await page.getByLabel("Sort products").selectOption("price-desc");
  await expect(page).toHaveURL(/sort=price-desc/);
  await expect(page.getByRole("link", { name: fixture.title, exact: true })).toBeVisible();
});

test("catalog no-results state clears back to the published catalog", async ({ page }) => {
  await page.goto("/shop?q=not-a-real-product");
  await expect(page.getByRole("heading", { name: "No products match" })).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/shop$/);
  await expect(page.getByRole("link", { name: fixture.title, exact: true })).toBeVisible();
});

test("catalog to product to cart drawer and cart page", async ({ page, stockProduct }) => {
  await page.goto("/shop");
  await page.getByRole("link", { name: stockProduct.title, exact: true }).click();
  await expect(page.getByRole("heading", { name: stockProduct.title })).toBeVisible();
  const size = page.getByRole("radio", { name: stockProduct.inStock, exact: true });
  await expect(size).toBeEnabled();
  await size.click();
  await page.getByRole("button", { name: "ADD TO CART" }).click();
  await expect(page.getByRole("dialog", { name: /your cart/i })).toBeVisible();
  await expect(page.getByText(`${stockProduct.color} / ${stockProduct.inStock}`)).toBeVisible();
  await page.getByRole("link", { name: "View cart" }).click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
  await expect(page.getByText(`${stockProduct.color} / ${stockProduct.inStock}`)).toBeVisible();
});

test("unavailable variant reports an accessible error", async ({ page, stockProduct }) => {
  await page.goto(`/products/${stockProduct.handle}`);
  const colour = page.getByRole("radio", { name: `Colour ${stockProduct.color}`, exact: true });
  await colour.click();
  await expect(page.getByRole("radio", { name: `${stockProduct.soldOut} unavailable`, exact: true })).toBeDisabled();
  await expect(page.getByRole("radio", { name: stockProduct.inStock, exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "ADD TO CART" }).click();
  await expect(page.getByText("Select a size to continue.")).toBeVisible();
});

test("variant radio groups support arrow-key selection", async ({ page, stockProduct }) => {
  await page.goto(`/products/${stockProduct.handle}`);
  await page.getByRole("radio", { name: stockProduct.inStock, exact: true }).press("ArrowLeft");
  await expect(page.getByRole("radio", { name: stockProduct.previousInStock, exact: true })).toHaveAttribute("aria-checked", "true");
});

test("cart drawer traps focus, closes with Escape, and restores focus", async ({ page }) => {
  await page.goto("/shop");
  const trigger = page.getByRole("button", { name: /Open cart/ });
  await trigger.focus();
  await trigger.press("Enter");
  await expect(page.getByRole("button", { name: "Close cart" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("link", { name: "Continue shopping" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: /your cart/i })).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("unknown collections and products use the not-found experience", async ({ page }) => {
  await page.goto("/collections/not-a-real-collection");
  await expect(page.getByRole("heading", { name: "Collection not found" })).toBeVisible();
  await page.goto("/products/not-a-real-product");
  await expect(page.getByRole("heading", { name: "Product not found" })).toBeVisible();
});

test("cart persists across reloads", async ({ page, stockProduct }) => {
  await page.goto(`/products/${stockProduct.handle}`);
  await page.getByRole("radio", { name: stockProduct.inStock, exact: true }).click();
  await page.getByRole("button", { name: "ADD TO CART" }).click();
  await page.getByRole("button", { name: "Close cart" }).click();
  await page.reload();
  await page.getByRole("button", { name: /Open cart, 1 item/ }).click();
  await expect(page.getByText(`${stockProduct.color} / ${stockProduct.inStock}`)).toBeVisible();
});

test("product metadata and structured data exclude unverified ratings", async ({ page }) => {
  await page.goto(productUrl);
  await expect(page).toHaveTitle(new RegExp(fixture.title));
  const text = await page.locator('script[type="application/ld+json"]').textContent();
  const structuredData = JSON.parse(text ?? "");
  expect(structuredData).toMatchObject({ "@type": "Product", name: fixture.title });
  expect(structuredData).not.toHaveProperty("aggregateRating");
  if (usesDevelopmentCatalog) {
    expect(structuredData).not.toHaveProperty("offers");
  } else {
    expect(structuredData.offers).toMatchObject({ "@type": "Offer", priceCurrency: "PKR" });
  }
});

test("tampered and unavailable persisted cart lines fail closed", async ({ page }) => {
  await page.goto("/shop");
  await page.evaluate((productHandle) => {
    window.localStorage.setItem("delta-cart:public", JSON.stringify([
      { productHandle, variantId: "not-a-real-variant", quantity: 1, fabricatedPrice: 1 },
      { productHandle, variantId: "missing", quantity: 1 },
    ]));
  }, fixture.handle);
  await page.reload();
  await expect(page.getByRole("button", { name: "Open cart, 0 items" })).toBeVisible();
});

test("reduced motion removes meaningful transition duration", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("[data-opening-curtain]")).toBeHidden();
  await expect(page.locator("[data-smooth-wrapper]")).toHaveCSS("position", "static");
  const duration = await page.getByRole("link", { name: "Explore Delta" }).evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(Number.parseFloat(duration)).toBeLessThanOrEqual(0.001);
  await expect(page.locator(".landing-hero-poster")).toBeVisible();
  await expect(page.locator(".landing-hero-video")).toHaveCount(0);
});

test("home uses Figma-authored media without layout shift", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".landing-hero-poster")).toBeVisible();
  await expect(page.locator(".landing-hero-video")).toHaveAttribute("src", "/design-reference/assets/landing/hero-run.mp4");
});
