import { expect, test, type Page } from "@playwright/test";

const SCENES = ["hero", "engineered", "philosophy", "tests", "newsletter-footer"];

async function openDesktopLanding(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator("[data-smooth-wrapper]")).toHaveCSS("position", "static");
  await expect(page.locator(".landing-athlete-strip")).toHaveAttribute("data-fan", "true");
  await expect(page.locator(".opening-curtain")).not.toBeInViewport();
}

function scene(page: Page, name: string) {
  return page.locator(`[data-landing-scene="${name}"]`);
}

async function scrollToScene(page: Page, name: string) {
  const section = scene(page, name);
  const expectedTop = await section.evaluate(element => {
    const offset = window.scrollY + element.getBoundingClientRect().top;
    const top = Math.min(offset, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo(0, top);
    return offset - top;
  });
  await expect.poll(() => section.evaluate((element, top) =>
    Math.abs(element.getBoundingClientRect().top - top), expectedTop,
  )).toBeLessThan(3);
}

test("desktop scroll traverses each landing section in design order without pins", async ({ page }) => {
  await openDesktopLanding(page);
  await expect(page.locator("html")).toHaveCSS("scroll-snap-type", "none");
  const order = await page.locator("[data-landing-scene]").evaluateAll(sections => sections.map(section => section.getAttribute("data-landing-scene")));
  expect(order).toEqual(SCENES);
  await expect(page.locator(".pin-spacer")).toHaveCount(0);

  for (const name of SCENES) {
    await scrollToScene(page, name);
    await expect(scene(page, name)).toBeInViewport();
  }
});

test("wheel input stays native while desktop content follows the scroll", async ({ page }) => {
  await page.addInitScript(() => {
    const original = Event.prototype.preventDefault;
    Event.prototype.preventDefault = function preventDefault() {
      if (this.type === "wheel") document.documentElement.dataset.wheelPrevented = "true";
      original.call(this);
    };
  });
  await openDesktopLanding(page);
  const content = page.locator("[data-smooth-content]");
  await page.mouse.wheel(0, 480);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect.poll(() => content.evaluate(element => element.getBoundingClientRect().top)).toBeLessThan(-400);
  expect(await page.locator("html").getAttribute("data-wheel-prevented")).toBeNull();
});

test("reversing and replaying desktop scroll restores the section position", async ({ page }) => {
  await openDesktopLanding(page);
  await scrollToScene(page, "tests");
  const forward = await page.evaluate(() => window.scrollY);
  await scrollToScene(page, "philosophy");
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(forward);
  await scrollToScene(page, "tests");
  await expect.poll(() => page.evaluate(y => Math.abs(window.scrollY - y), forward)).toBeLessThan(3);
});

test("mobile uses normal document flow without a pinned stage or scroll interception", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto("/");
  await expect(page.locator("[data-smooth-wrapper]")).toHaveCSS("position", "static");
  await expect(page.locator("[data-landing-scene]")).toHaveCount(SCENES.length);
  await expect(page.locator(".pin-spacer")).toHaveCount(0);

  await page.mouse.wheel(0, 500);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(scene(page, "hero")).toBeInViewport();
});

test("the athlete rail switches between desktop motion and mobile scrolling on resize", async ({ page }) => {
  await openDesktopLanding(page);
  const rail = page.locator(".landing-athlete-strip");
  const wrapper = page.locator("[data-smooth-wrapper]");
  const firstImage = rail.locator("img").first();
  await expect(rail).toHaveAttribute("data-fan", "true");
  await expect(firstImage).toHaveCSS("z-index", "3");

  await page.setViewportSize({ width: 768, height: 900 });
  await expect(wrapper).toHaveCSS("position", "static");
  await expect(rail).toHaveCSS("overflow-x", "auto");
  await expect(firstImage).toHaveCSS("z-index", "auto");
  await rail.evaluate((element) => element.scrollTo({ left: element.scrollWidth, behavior: "instant" }));
  await expect.poll(() => rail.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  const shopMen = page.getByRole("link", { name: "Shop men" });
  await shopMen.scrollIntoViewIfNeeded();
  await expect(shopMen).toBeInViewport();
  await expect.poll(() => shopMen.evaluate((link) => {
    const transform = getComputedStyle(link).transform;
    return transform === "none" ? 0 : new DOMMatrix(transform).m42;
  })).toBe(0);

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(wrapper).toHaveCSS("position", "static");
  await expect(rail).toHaveAttribute("data-fan", "true");
  await expect(rail).toHaveCSS("overflow-x", "clip");
  await expect(firstImage).toHaveCSS("z-index", "3");
  expect(await rail.evaluate((element) => element.scrollLeft)).toBe(0);
});

test("reduced motion hides the intro and renders stable normal-flow sections", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#philosophy");

  await expect(page.locator(".opening-curtain")).toBeHidden();
  await expect(page.locator("[data-smooth-wrapper]")).toHaveCSS("position", "static");
  await expect(page.locator("[data-smooth-content]")).toHaveCSS("transform", "none");
  await expect(scene(page, "philosophy").getByRole("heading")).toBeInViewport();
  await expect(scene(page, "philosophy").getByRole("heading")).toHaveCSS("opacity", "1");
  await expect(page.locator("[data-landing-scene]")).toHaveCount(SCENES.length);
  for (const section of await page.locator("[data-landing-scene]").all()) {
    await expect(section).toHaveCSS("animation-name", "none");
  }
});
