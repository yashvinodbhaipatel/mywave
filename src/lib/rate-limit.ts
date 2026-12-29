export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

interface BucketEntry {
  timestamps: number[];
}

const buckets = new Map<string, BucketEntry>();
let lastPrune = 0;

function pruneBuckets(now: number, maxWindowMs: number): void {
  if (now - lastPrune < 60_000 && buckets.size < 1000) return;
  lastPrune = now;
  for (const [key, entry] of buckets.entries()) {
    const fresh = entry.timestamps.filter((t) => now - t < maxWindowMs);
    if (fresh.length === 0) {
      buckets.delete(key);
    } else {
      entry.timestamps = fresh;
    }
  }
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now()
): RateLimitResult {
  pruneBuckets(now, windowMs);

  const existing = buckets.get(key) ?? { timestamps: [] };
  const valid = existing.timestamps.filter((t) => now - t < windowMs);

  if (valid.length >= limit) {
    const oldest = valid[0] ?? now;
    const resetAt = oldest + windowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
    existing.timestamps = valid;
    buckets.set(key, existing);
    return {
      allowed: false,
      limit,
      remaining: 0,
      resetAt,
      retryAfterSeconds,
    };
  }

  valid.push(now);
  existing.timestamps = valid;
  buckets.set(key, existing);

  const oldest = valid[0] ?? now;
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - valid.length),
    resetAt: oldest + windowMs,
    retryAfterSeconds: 0,
  };
}

export function resetRateLimitsForTests(): void {
  buckets.clear();
}

export function getClientIp(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "127.0.0.1";
}
