"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { OpeningCurtain } from "./opening-curtain";

const INTRO_SEEN_KEY = "delta-intro-seen";

/**
 * Plays the DELTA opening curtain at most once per tab session on first arrival to `/`.
 *
 * - Non-home routes (`/shop`, `/products/...`, `/cart`, `/checkout`, `/track-order`) never
 *   mount or replay the curtain.
 * - Routine client navigation, Back/Forward, and same-tab reloads skip the curtain completely
 *   (the head bootstrap script sets `data-intro-seen="1"` pre-paint to prevent any SSR flash).
 * - Inert throughout (`aria-hidden`, `pointer-events: none`), and hidden under reduced motion.
 */
export function RouteCurtain() {
  const pathname = usePathname();
  const [eligible, setEligible] = useState(() => pathname === "/");
  const playedThisMountRef = useRef(false);

  useEffect(() => {
    if (pathname !== "/") {
      queueMicrotask(() => setEligible(false));
      return;
    }

    if (playedThisMountRef.current) return;

    try {
      if (window.sessionStorage.getItem(INTRO_SEEN_KEY) === "1") {
        document.documentElement.dataset.introSeen = "1";
        queueMicrotask(() => setEligible(false));
        return;
      }
      // Mark the session as seen once the initial homepage curtain has been triggered so
      // navigating away and back (or reloading this tab) never replays it.
      playedThisMountRef.current = true;
      window.sessionStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      playedThisMountRef.current = true;
    }
  }, [pathname]);

  if (!eligible || pathname !== "/") return null;

  return <OpeningCurtain phase="play" />;
}
