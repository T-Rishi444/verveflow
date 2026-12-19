/**
 * Per-tenant sliding-window rate limiter (requests per 60-second window).
 * Cleanly enforces each tenant's configured `rate_limit_ceiling` and returns
 * HTTP 429 with Retry-After when exceeded.
 */

interface BucketEntry {
  timestamps: number[];
}

const WINDOW_MS = 60_000;
const buckets = new Map<string, BucketEntry>();

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export function checkTenantRateLimit(
  tenantId: string,
  limitPerMinute: number,
  now = Date.now()
): RateLimitResult {
  const cutoff = now - WINDOW_MS;
  let entry = buckets.get(tenantId);
  if (!entry) {
    entry = { timestamps: [] };
    buckets.set(tenantId, entry);
  }

  // Prune timestamps outside the rolling 60s window
  entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);

  if (entry.timestamps.length >= limitPerMinute) {
    const oldest = entry.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    return {
      allowed: false,
      limit: limitPerMinute,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  entry.timestamps.push(now);
  return {
    allowed: true,
    limit: limitPerMinute,
    remaining: Math.max(0, limitPerMinute - entry.timestamps.length),
    retryAfterSeconds: 0,
  };
}

/** Test helper */
export function resetRateLimits(): void {
  buckets.clear();
}
