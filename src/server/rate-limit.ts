import "server-only";

import { sql } from "drizzle-orm";

import { createDatabase } from "@/server/db";

/**
 * Fixed-window counter for unauthenticated endpoints.
 *
 * Uses the Postgres `rate_limits` table when `DATABASE_URL` is configured so
 * limits hold across serverless isolates and restarts; falls back to an
 * in-memory Map when no database is configured (unit tests / catalog-only dev).
 */
type Window = { count: number; resetAt: number };

const windows = new Map<string, Window>();

export type RateLimitResult = { allowed: boolean; retryAfterMs: number };

export function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): RateLimitResult {
  const existing = windows.get(key);

  if (!existing || now >= existing.resetAt) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterMs: 0 };
  }

  existing.count += 1;
  return existing.count <= limit
    ? { allowed: true, retryAfterMs: 0 }
    : { allowed: false, retryAfterMs: existing.resetAt - now };
}

/** Shared Postgres-backed rate limiter with automatic fallback to in-memory when no DB exists. */
export async function consumeSharedRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  if (!process.env.DATABASE_URL) {
    return consumeRateLimit(key, limit, windowMs);
  }

  try {
    const db = createDatabase();
    const now = new Date();
    const nextReset = new Date(now.getTime() + windowMs);
    const rows = await db.execute<{ count: number; reset_at: Date | string }>(sql`
      INSERT INTO public.rate_limits (bucket_key, count, reset_at)
      VALUES (${key}, 1, ${nextReset.toISOString()}::timestamptz)
      ON CONFLICT (bucket_key) DO UPDATE SET
        count = CASE
          WHEN public.rate_limits.reset_at <= ${now.toISOString()}::timestamptz THEN 1
          ELSE public.rate_limits.count + 1
        END,
        reset_at = CASE
          WHEN public.rate_limits.reset_at <= ${now.toISOString()}::timestamptz THEN ${nextReset.toISOString()}::timestamptz
          ELSE public.rate_limits.reset_at
        END
      RETURNING count, reset_at
    `);
    const row = rows[0];
    if (!row) return consumeRateLimit(key, limit, windowMs);
    const count = Number(row.count);
    const resetAtMs = new Date(row.reset_at).getTime();
    return count <= limit
      ? { allowed: true, retryAfterMs: 0 }
      : { allowed: false, retryAfterMs: Math.max(0, resetAtMs - Date.now()) };
  } catch (error) {
    console.error("rate-limit: shared store unavailable, falling back to in-memory", error);
    return consumeRateLimit(key, limit, windowMs);
  }
}

/** Test seam: the Map is module state, so suites must be able to clear it. */
export function __resetRateLimits(): void {
  windows.clear();
}
