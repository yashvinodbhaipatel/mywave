import { safeLog } from "@/lib/logger";

export interface SpoofWaveThrottleTelemetry {
  minIntervalMs: number;
  inCooldown: boolean;
  cooldownUntil: string | null;
  cooldownRemainingSeconds: number;
  lastRequestAt: string | null;
  lastSuccessAt: string | null;
  lastLatencyMs: number | null;
  lastStatusCode: number | null;
  lastError: string | null;
  totalRequests: number;
}

const MIN_INTERVAL_MS = 450; // SpoofWave docs recommend >= 400ms spacing (soft limit 3 req/s -> 30 min timeout)

let queueTail: Promise<void> = Promise.resolve();
let lastStartedAt = 0;
let cooldownUntilMs = 0;

let lastRequestAtIso: string | null = null;
let lastSuccessAtIso: string | null = null;
let lastLatencyMs: number | null = null;
let lastStatusCode: number | null = null;
let lastErrorMessage: string | null = null;
let totalRequests = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class SpoofWaveCooldownError extends Error {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super(
      `SpoofWave upstream rate-limit cooldown active. Retry after ${retryAfterSeconds} seconds.`
    );
    this.name = "SpoofWaveCooldownError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Serializes authenticated SpoofWave API calls with >= 450ms spacing
 * and enforces upstream HTTP 429 Retry-After pauses.
 */
export async function scheduleAuthenticatedSpoofWaveCall<T>(
  fn: () => Promise<{ status: number; retryAfterSeconds?: number; value: T }>
): Promise<T> {
  const now = Date.now();
  if (cooldownUntilMs > now) {
    const remaining = Math.max(1, Math.ceil((cooldownUntilMs - now) / 1000));
    throw new SpoofWaveCooldownError(remaining);
  }

  let release!: () => void;
  const currentTurn = new Promise<void>((resolve) => {
    release = resolve;
  });

  const previousTurn = queueTail;
  queueTail = queueTail.then(() => currentTurn);

  await previousTurn;

  try {
    const nowAfterWait = Date.now();
    if (cooldownUntilMs > nowAfterWait) {
      const remaining = Math.max(1, Math.ceil((cooldownUntilMs - nowAfterWait) / 1000));
      throw new SpoofWaveCooldownError(remaining);
    }

    const elapsedSinceLast = nowAfterWait - lastStartedAt;
    if (lastStartedAt > 0 && elapsedSinceLast < MIN_INTERVAL_MS) {
      await sleep(MIN_INTERVAL_MS - elapsedSinceLast);
    }

    const start = Date.now();
    lastStartedAt = start;
    lastRequestAtIso = new Date(start).toISOString();
    totalRequests += 1;

    const result = await fn();
    lastLatencyMs = Date.now() - start;
    lastStatusCode = result.status;

    if (result.status === 429) {
      const retrySec = Math.max(1, result.retryAfterSeconds ?? 1800);
      cooldownUntilMs = Date.now() + retrySec * 1000;
      lastErrorMessage = `HTTP 429 rate limit exceeded (cooldown ${retrySec}s)`;
      safeLog("warn", "spoofwave_rate_limit_cooldown", { retryAfterSeconds: retrySec });
      throw new SpoofWaveCooldownError(retrySec);
    }

    if (result.status >= 200 && result.status < 300) {
      lastSuccessAtIso = new Date().toISOString();
      lastErrorMessage = null;
    } else {
      lastErrorMessage = `HTTP ${result.status}`;
    }

    return result.value;
  } catch (err) {
    if (!(err instanceof SpoofWaveCooldownError)) {
      lastErrorMessage = err instanceof Error ? err.message : "Upstream request failed";
    }
    throw err;
  } finally {
    release();
  }
}

export function getThrottleTelemetry(now = Date.now()): SpoofWaveThrottleTelemetry {
  const inCooldown = cooldownUntilMs > now;
  const cooldownRemainingSeconds = inCooldown
    ? Math.max(1, Math.ceil((cooldownUntilMs - now) / 1000))
    : 0;

  return {
    minIntervalMs: MIN_INTERVAL_MS,
    inCooldown,
    cooldownUntil: inCooldown ? new Date(cooldownUntilMs).toISOString() : null,
    cooldownRemainingSeconds,
    lastRequestAt: lastRequestAtIso,
    lastSuccessAt: lastSuccessAtIso,
    lastLatencyMs,
    lastStatusCode,
    lastError: lastErrorMessage,
    totalRequests,
  };
}

export function resetThrottleForTests(): void {
  queueTail = Promise.resolve();
  lastStartedAt = 0;
  cooldownUntilMs = 0;
  lastRequestAtIso = null;
  lastSuccessAtIso = null;
  lastLatencyMs = null;
  lastStatusCode = null;
  lastErrorMessage = null;
  totalRequests = 0;
}
