import { expect } from "@playwright/test";

import { OWNER_PASSWORD, signInAsOwner } from "./helpers";
import { test, usesDevelopmentCatalog } from "./storefront-fixture";

test("home preserves white hero header controls, sticky navbar, responsive logo, no pause buttons, contentinfo landmark, SEO, CSP, and zero idle cart writes", async ({
  page,
}) => {
  const cartWrites: string[] = [];
  const cspErrors: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/cart") && req.method() === "PUT") cartWrites.push(req.url());
  });
  page.on("console", (msg) => {
    if (msg.type() === "error" && /content security policy/i.test(msg.text())) cspErrors.push(msg.text());
  });

  const res = await page.goto("/", { waitUntil: "networkidle" });
  expect(res?.headers()["content-security-policy"]).toContain("default-src 'self'");
  expect(await page.title()).toBe("Delta Gym Wear");
  expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toBeTruthy();
  expect(await page.locator('script[type="application/ld+json"]').first().textContent()).toContain('"@type":"Organization"');

  // F-11: zero idle PUT /api/cart requests on fresh visit
  await page.waitForTimeout(400);
  expect(cartWrites).toHaveLength(0);

  // F-03: desktop hero Search & Bag icons are inverted white
  const iconFilter = await page.locator(".site-header--home .header-actions .icon-button img").first().evaluate(
    (el) => getComputedStyle(el).filter,
  );
  expect(iconFilter).toContain("invert(1)");

  // Compact header logo, no intrusive pause pills, seamless hero video looping with discreet icon control, and bounded tests roll
  await expect(page.locator(".brand img")).toHaveCSS("width", "112px");
  await expect(page.getByRole("button", { name: /Pause background video|Pause statement animation/i })).toHaveCount(0);
  await expect(page.locator(".landing-hero-video")).toBeAttached();
  await expect(page.locator(".landing-hero-video")).toHaveClass(/is-ready/);
  const desktopHandoff = await page.evaluate(() => {
    const poster = document.querySelector<HTMLImageElement>(".landing-hero-poster");
    const video = document.querySelector<HTMLVideoElement>(".landing-hero-video");
    if (!poster || !video) return null;
    const pRect = poster.getBoundingClientRect();
    const vRect = video.getBoundingClientRect();
    return {
      loop: video.loop,
      paused: video.paused,
      posterPos: getComputedStyle(poster).objectPosition,
      videoPos: getComputedStyle(video).objectPosition,
      aligned: pRect.width === vRect.width && pRect.height === vRect.height && pRect.top === vRect.top,
    };
  });
  expect(desktopHandoff).toEqual({
    loop: true,
    paused: false,
    posterPos: "0% 38%",
    videoPos: "0% 38%",
    aligned: true,
  });
  const heroToggle = page.locator("[data-hero-video-toggle]");
  await expect(heroToggle).toBeVisible();
  const toggleBox = await heroToggle.boundingBox();
  expect((toggleBox?.width ?? 999) <= 48 && (toggleBox?.height ?? 999) <= 48).toBe(true);
  const testsAnim = await page.locator(".landing-tests-roll").evaluate((el) => {
    const cs = getComputedStyle(el);
    const win = el.parentElement;
    const winPadTop = win ? parseFloat(getComputedStyle(win).paddingTop) : -1;
    const items = [...el.querySelectorAll<HTMLElement>("li")];
    const unclipped = items.every((li) => li.scrollWidth <= (win?.clientWidth ?? 0) + 2);
    return {
      duration: parseFloat(cs.animationDuration),
      iterations: cs.animationIterationCount,
      winPadTop,
      unclipped,
    };
  });
  expect(testsAnim).toEqual({
    duration: 6,
    iterations: "infinite",
    winPadTop: 0,
    unclipped: true,
  });

  // Sticky/fixed navbar stays pinned at viewport top on scroll and acquires backdrop on /
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect(page.locator(".site-header--home")).toHaveClass(/is-scrolled/);
  const scrolledHeaderBox = await page.locator(".site-header--home").boundingBox();
  expect(Math.abs(scrolledHeaderBox?.y ?? 99)).toBeLessThan(2);

  // F-14: top-level contentinfo footer outside <main> and <section>
  const landmarkCheck = await page.evaluate(() => ({
    footerInMain: Boolean(document.querySelector("main footer")),
    topLevelFooters: [...document.querySelectorAll("footer")].filter((f) => !f.closest("main, section, article, aside, nav")).length,
  }));
  expect(landmarkCheck).toEqual({ footerInMain: false, topLevelFooters: 1 });

  // F-09: eyebrow contrast uses darkened #855b00 (rgb(133, 91, 0))
  const eyebrowColor = await page.locator(".landing-philosophy-copy > p:first-child").evaluate((el) => getComputedStyle(el).color);
  expect(eyebrowColor).toBe("rgb(133, 91, 0)");

  // F-03 mobile: MENU trigger is white over the dark hero and logo fits between the header controls at 360px
  await page.setViewportSize({ width: 360, height: 800 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const menuColor = await page.locator(".menu-trigger").evaluate((el) => getComputedStyle(el).color);
  expect(menuColor).toBe("rgb(255, 255, 255)");
  const mobileLogo = page.locator(".brand img");
  await expect(mobileLogo).toHaveCSS("width", "80px");
  expect(await mobileLogo.evaluate((image) => {
    const header = image.closest("header");
    const menu = header?.querySelector(".menu-trigger");
    const actions = header?.querySelector(".header-actions");
    if (!menu || !actions) return false;
    const logo = image.getBoundingClientRect();
    return menu.getBoundingClientRect().right <= logo.left && logo.right <= actions.getBoundingClientRect().left;
  })).toBe(true);
  const mobileHandoff = await page.evaluate(() => {
    const poster = document.querySelector<HTMLImageElement>(".landing-hero-poster");
    const video = document.querySelector<HTMLVideoElement>(".landing-hero-video");
    return {
      posterPos: poster ? getComputedStyle(poster).objectPosition : null,
      videoPos: video ? getComputedStyle(video).objectPosition : null,
      aligned: Boolean(poster && video && poster.getBoundingClientRect().width === video.getBoundingClientRect().width),
    };
  });
  expect(mobileHandoff).toEqual({ posterPos: "38% 24%", videoPos: "38% 24%", aligned: true });
  expect(cspErrors).toHaveLength(0);
});

test("cart drawer closes on item link navigation, enforces stock ceilings, and /cart & /checkout pass A11y checks", async ({
  page,
  stockProduct,
}) => {
  await page.goto(`/products/${stockProduct.handle}`, { waitUntil: "networkidle" });

  // PDP entrance animations settle visible without hiding content, and title uses restored baseline styling
  await expect(page.locator(".motion-reveal--pdp-gallery")).toHaveClass(/is-visible/);
  await expect(page.locator(".motion-reveal--pdp-details")).toHaveClass(/is-visible/);
  await expect(page.locator("#pdp-title")).toHaveCSS("text-transform", "none");

  // JSON-LD has absolute image URLs
  const ldRaw = await page.locator('script[type="application/ld+json"]').first().textContent();
  const ld = JSON.parse(ldRaw ?? "{}");
  expect(ld.image?.[0]).toMatch(/^https?:\/\//);

  // Add full stock (12) of M -> drawer '+' must be disabled and re-adding on PDP must report max-reached error
  await page.getByRole("radio", { name: stockProduct.inStock, exact: true }).click();
  await page.getByRole("spinbutton", { name: "Quantity", exact: true }).fill("12");
  await page.getByRole("button", { name: "ADD TO CART" }).click();
  const dialog = page.locator("[data-cart-dialog]");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Increase quantity/i })).toBeDisabled();

  // Close drawer, try adding 1 more -> honest max-reached error (not "Added 1 item")
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("spinbutton", { name: "Quantity", exact: true }).fill("1");
  await page.getByRole("button", { name: "ADD TO CART" }).click();
  await expect(page.getByText(/maximum available quantity/i)).toBeVisible();

  // Navigate to /shop, open drawer, click product link -> drawer closes and #main-content is NOT inert
  await page.goto("/shop", { waitUntil: "networkidle" });
  await page.locator(".cart-trigger").click();
  await expect(dialog).toBeVisible();
  await dialog.locator(".cart-line-content h3 a").first().click();
  await expect(page).toHaveURL(new RegExp(`/products/${stockProduct.handle}`));
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => document.getElementById("main-content")?.inert ?? false)).toBe(false);

  // /cart: singular "1 item" and no heading-level skip (h1 -> h2 -> h3)
  await page.goto("/cart", { waitUntil: "networkidle" });
  const dec = page.getByRole("button", { name: /Decrease quantity/i }).first();
  for (let i = 0; i < 11; i++) await dec.click();
  await expect(page.locator(".cart-page-heading > p")).toHaveText("1 item");
  const cartHeadings = await page.evaluate(() => [...document.querySelectorAll("main h1, main h2, main h3")].map((h) => h.tagName));
  expect(cartHeadings.slice(0, 3)).toEqual(["H1", "H2", "H3"]);

  // /checkout: zero duplicate IDs (F-08 fixed)
  await page.goto("/checkout", { waitUntil: "networkidle" });
  const dupIds = await page.evaluate(() => {
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    return ids.filter((id, idx) => ids.indexOf(id) !== idx);
  });
  expect(dupIds).toEqual([]);
});

test("catalog search focus, /collections/all clear link, footer links, sitemap, and admin skip-link target", async ({
  page,
  request,
}) => {
  // F-18: /collections/all empty-state Clear filters stays on /collections/all
  await page.goto("/collections/all?q=no-match-zzz", { waitUntil: "networkidle" });
  expect(await page.locator(".catalog-empty a").getAttribute("href")).toBe("/collections/all");

  // F-18: Search icon focuses #product-search on /shop + sticky navbar stays pinned + cards reveal cleanly without campaign banner
  await page.goto("/shop", { waitUntil: "networkidle" });
  await expect(page.locator(".catalog-heading")).toHaveCount(0);
  await expect(page.locator(".catalog-category-nav h1")).toHaveCount(1);
  await expect(page.locator(".motion-reveal--cards").first()).toHaveClass(/is-visible/);
  await expect(page.locator(".motion-reveal--cards").first()).toHaveCSS("opacity", "1");
  await page.evaluate(() => window.scrollTo(0, 500));
  const shopHeaderBox = await page.locator(".site-header").boundingBox();
  expect(Math.abs(shopHeaderBox?.y ?? 99)).toBeLessThan(2);
  await page.getByRole("link", { name: "Search products" }).click();
  await expect(page.locator("#product-search")).toBeFocused();

  // F-17: Footer shop category links are active links
  await expect(page.locator('footer nav[aria-label="Shop links"] a[href="/shop?category=trousers"]')).toBeVisible();

  // F-10: /sitemap.xml is live and lists published products
  const sitemapRes = await request.get("/sitemap.xml");
  expect(sitemapRes.status()).toBe(200);
  const xml = await sitemapRes.text();
  expect(xml).toContain("/products/ease-fit-trouser");

  // F-15: /admin skip-link target #main-content exists
  if (!usesDevelopmentCatalog && OWNER_PASSWORD) {
    await signInAsOwner(page, "/admin");
    expect(await page.locator("#main-content").count()).toBe(1);
  }
});
