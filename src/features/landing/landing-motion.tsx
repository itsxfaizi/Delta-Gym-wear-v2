"use client";

import { useEffect } from "react";

/**
 * Landing scroll choreography — native browser scrolling + scroll-linked GSAP ScrollTrigger
 * effects with ZERO scroll hijacking and ZERO pins.
 *
 * Removing ScrollSmoother restores native `scrollIntoView()`, browser find-in-page scroll,
 * sticky/anchor behavior, and full-page rendering while keeping every authored desktop scene
 * transition locked 1:1 to real scroll progress.
 *
 * Fails open: under `prefers-reduced-motion: reduce`, with no JS, or on narrow viewports,
 * the page renders its resting composition in ordinary document flow.
 */
export function LandingMotion() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let dispose = () => {};
    let cancelled = false;

    void (async () => {
      const [{ gsap }, { ScrollTrigger }] = await Promise.all([
        import("gsap"),
        import("gsap/ScrollTrigger"),
      ]);
      if (cancelled) return;

      gsap.registerPlugin(ScrollTrigger);

      const getHashTarget = (hash: string) => (hash ? document.getElementById(hash.slice(1)) : null);
      const onHashLink = (event: MouseEvent) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = (event.target as Element | null)?.closest?.("a[href*='#']");
        if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
        const url = new URL(link.href, window.location.href);
        if (url.origin !== window.location.origin || url.pathname !== window.location.pathname || url.search !== window.location.search) return;
        const target = getHashTarget(url.hash);
        if (!target) return;
        event.preventDefault();
        if (window.location.hash !== url.hash) history.pushState(null, "", `${url.pathname}${url.search}${url.hash}`);
        target.focus({ preventScroll: true });
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      };
      document.addEventListener("click", onHashLink, true);

      const media = gsap.matchMedia();
      let ctasRevealed = false;
      media.add({ desktop: "(min-width: 64rem)", mobile: "(width < 64rem)" }, ({ conditions }) => {
        const desktop = conditions?.desktop;

        // ---- States 5-6: engineered — unpinned, scroll-linked centre-out spread ----
        const strip = document.querySelector<HTMLElement>(".landing-athlete-strip");

        if (desktop && strip) {
          strip.scrollTo({ left: 0, behavior: "instant" });
          strip.dataset.fan = "true";

          const cards = Array.from(strip.children) as HTMLElement[];
          const stripBox = strip.getBoundingClientRect();
          const stripCentre = stripBox.left + stripBox.width / 2;
          const middle = (cards.length - 1) / 2;

          const timeline = gsap.timeline({
            scrollTrigger: { trigger: strip, start: "top 95%", end: "center 55%", scrub: true },
          });

          cards.forEach((card, index) => {
            const box = card.getBoundingClientRect();
            const distance = Math.abs(index - middle);
            gsap.set(card, { zIndex: cards.length - distance });
            timeline.fromTo(
              card,
              {
                x: (stripCentre - (box.left + box.width / 2)) * 0.3,
                scale: 0.94 - distance * 0.015,
              },
              {
                x: 0,
                scale: 1,
                ease: "power2.out",
              },
              0,
            );
          });
        }

        // ---- State 7: philosophy — unpinned, gentle stack parallax ----
        const philosophy = document.querySelector<HTMLElement>('[data-landing-scene="philosophy"]');
        if (desktop && philosophy) {
          const stack = philosophy.querySelector(".philosophy-stack");
          if (stack) {
            gsap.fromTo(
              stack,
              { y: 36 },
              {
                y: -36,
                ease: "none",
                scrollTrigger: { trigger: philosophy, start: "top bottom", end: "bottom top", scrub: true },
              },
            );
          }
        }

        // ---- Engineered CTAs subtle tactile settle (never clipped invisible before scroll) ----
        const ctas = document.querySelectorAll<HTMLElement>(".landing-cta-mask > .landing-cta");
        if (desktop && !ctasRevealed && ctas.length) {
          gsap.fromTo(
            ctas,
            { y: 16 },
            {
              y: 0,
              duration: 0.5,
              stagger: 0.08,
              ease: "power3.out",
              onStart: () => {
                ctasRevealed = true;
              },
              scrollTrigger: { trigger: ".landing-cta-pair", start: "top 92%", once: true },
            },
          );
        }

        // ---- Three Priorities pillars coordinated entrance ----
        const pillars = document.querySelectorAll<HTMLElement>(".landing-tests-pillars > li");
        if (desktop && pillars.length) {
          gsap.fromTo(
            pillars,
            { y: 18 },
            {
              y: 0,
              duration: 0.55,
              stagger: 0.09,
              ease: "power2.out",
              scrollTrigger: { trigger: ".landing-tests-pillars", start: "top 90%", once: true },
            },
          );
        }

        return () => {
          if (strip) delete strip.dataset.fan;
        };
      });

      const onResize = () => ScrollTrigger.refresh();
      window.addEventListener("resize", onResize, { passive: true });

      void document.fonts?.ready.then(() => {
        if (cancelled) return;
        ScrollTrigger.refresh();
      });

      dispose = () => {
        document.removeEventListener("click", onHashLink, true);
        window.removeEventListener("resize", onResize);
        media.revert();
      };
    })();

    return () => {
      cancelled = true;
      dispose();
    };
  }, []);

  return null;
}
