"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

const HERO_POSTER = "/design-reference/assets/landing/hero-run.png";
const HERO_VIDEO = "/design-reference/assets/landing/hero-run.mp4";
const HERO_PAUSED_STORAGE_KEY = "delta-hero-video-paused";

/**
 * Hero media for state 3 (64:5965).
 *
 * - The server-rendered priority poster wins LCP uncontested before the video mounts.
 * - Loops seamlessly while the hero is in view, recovers automatically after tab switches
 *   or returning to the hero, and persists explicit user pause/play across the tab session.
 * - Provides a discreet, accessible icon-only pause/play control (WCAG 2.2 SC 2.2.2) without
 *   an intrusive text pill; omitted under `prefers-reduced-motion: reduce`, where the video
 *   never downloads or mounts.
 */
export function LandingHeroMedia() {
  const [motionAllowed, setMotionAllowed] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const isInViewRef = useRef(true);
  const userPausedRef = useRef(false);

  useEffect(() => {
    userPausedRef.current = userPaused;
  }, [userPaused]);

  const tryPlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || userPausedRef.current || document.hidden || !isInViewRef.current) return;
    const promise = video.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch(() => {
        // Autoplay policy blocked playback; keep poster/frame clean without unhandled rejection.
      });
    }
  }, []);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    let idleId: number | null = null;
    const schedule = () => {
      if (idleId !== null) window.clearTimeout(idleId);
      if (query.matches) {
        setMotionAllowed(false);
        setVideoReady(false);
        return;
      }
      // Defer video mount past first paint so the priority hero poster wins LCP uncontested.
      idleId = window.setTimeout(() => {
        try {
          if (window.sessionStorage.getItem(HERO_PAUSED_STORAGE_KEY) === "1") {
            userPausedRef.current = true;
            setUserPaused(true);
          }
        } catch {
          // Ignore storage access errors in restricted browsing contexts.
        }
        setMotionAllowed(true);
      }, 120);
    };
    schedule();
    query.addEventListener("change", schedule);
    return () => {
      if (idleId !== null) window.clearTimeout(idleId);
      query.removeEventListener("change", schedule);
    };
  }, []);

  useEffect(() => {
    if (!motionAllowed) return;
    const video = videoRef.current;
    if (!video) return;

    if (userPaused) {
      video.pause();
    } else {
      tryPlay();
    }
  }, [motionAllowed, userPaused, tryPlay]);

  useEffect(() => {
    if (!motionAllowed) return;

    const onVisibilityChange = () => {
      const video = videoRef.current;
      if (!video) return;
      if (document.hidden) {
        video.pause();
      } else if (!userPausedRef.current && isInViewRef.current) {
        tryPlay();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined" && containerRef.current) {
      observer = new IntersectionObserver(
        ([entry]) => {
          isInViewRef.current = entry.isIntersecting;
          const video = videoRef.current;
          if (!video) return;
          if (entry.isIntersecting) {
            if (!userPausedRef.current && !document.hidden) tryPlay();
          } else {
            video.pause();
          }
        },
        { threshold: 0.05 },
      );
      observer.observe(containerRef.current);
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      observer?.disconnect();
    };
  }, [motionAllowed, tryPlay]);

  function togglePlayback() {
    const nextPaused = !userPaused;
    setUserPaused(nextPaused);
    userPausedRef.current = nextPaused;
    try {
      if (nextPaused) window.sessionStorage.setItem(HERO_PAUSED_STORAGE_KEY, "1");
      else window.sessionStorage.removeItem(HERO_PAUSED_STORAGE_KEY);
    } catch {
      // Non-fatal if sessionStorage is blocked.
    }
    const video = videoRef.current;
    if (!video) return;
    if (nextPaused) {
      video.pause();
    } else {
      tryPlay();
    }
  }

  return (
    <>
      <div ref={containerRef} className="landing-hero-media" aria-hidden="true">
        {/* Size for the height-led cover crop, up to the source resolution. */}
        <Image className="landing-hero-poster" src={HERO_POSTER} alt="" fill sizes="(width < 48rem) min(960px, 150vh), min(960px, 178vh)" preload />
        {motionAllowed ? (
          <video
            ref={videoRef}
            className={`landing-hero-video${videoReady ? " is-ready" : ""}`}
            src={HERO_VIDEO}
            autoPlay={!userPaused}
            loop
            muted
            playsInline
            preload="auto"
            onCanPlay={() => {
              if (!userPausedRef.current) tryPlay();
            }}
            onPlaying={() => {
              setVideoReady(true);
            }}
            onEnded={(event) => {
              if (!userPausedRef.current) {
                event.currentTarget.currentTime = 0;
                tryPlay();
              }
            }}
          />
        ) : null}
      </div>
      {motionAllowed ? (
        <button
          type="button"
          className="hero-media-toggle"
          data-hero-video-toggle
          aria-label={userPaused ? "Play hero video" : "Pause hero video"}
          title={userPaused ? "Play hero video" : "Pause hero video"}
          onClick={togglePlayback}
        >
          {userPaused ? (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true" focusable="false">
              <path d="M3 2.2v9.6L11.5 7 3 2.2z" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true" focusable="false">
              <rect x="2.5" y="2" width="3" height="10" />
              <rect x="8.5" y="2" width="3" height="10" />
            </svg>
          )}
        </button>
      ) : null}
    </>
  );
}
