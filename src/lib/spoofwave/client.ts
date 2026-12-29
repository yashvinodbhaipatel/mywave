import {
  getAuthorizedCallerIdsFromEnv,
  getLegacySpoofWaveCredentials,
  getSpoofWaveApiKey,
} from "@/lib/env";
import { safeLog } from "@/lib/logger";
import { validateE164Digits } from "@/lib/validation";
import {
  scheduleAuthenticatedSpoofWaveCall,
  SpoofWaveCooldownError,
} from "./throttle";
import type {
  AuthorizedCallerIdEntry,
  HlrResponse,
  NormalizedCallRate,
  SafeAccountOverview,
  SafeSipAccount,
  SpoofWaveCallAccountResponse,
  SpoofWavePlan,
  SpoofWaveSipAccountRaw,
  SpoofWaveSmsRatesResponse,
} from "./types";

const SPOOFWAVE_API_BASE = "https://spoofwave.com/api";
const ACCOUNT_CACHE_TTL_MS = 15_000;
const PLANS_CACHE_TTL_MS = 10 * 60_000;
const RATES_CACHE_TTL_MS = 5 * 60_000;
const MAX_RATES_BYTES = 8 * 1024 * 1024; // 8MB safety limit for serverless memory

export class SpoofWaveApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  readonly upstreamData?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    options?: { retryAfterSeconds?: number; upstreamData?: unknown }
  ) {
    super(message);
    this.name = "SpoofWaveApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.upstreamData = options?.upstreamData;
  }
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

let accountCache: CacheEntry<{
  overview: SafeAccountOverview;
  rawAccounts: SpoofWaveSipAccountRaw[];
}> | null = null;
let plansCache: CacheEntry<SpoofWavePlan[]> | null = null;
const ratesCache = new Map<string, CacheEntry<unknown>>();

export function clearSpoofWaveCaches(): void {
  accountCache = null;
  plansCache = null;
  ratesCache.clear();
}

export function invalidateAccountCache(): void {
  accountCache = null;
}

function getRatesCached<T>(key: string): T | null {
  const entry = ratesCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    ratesCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setRatesCached<T>(key: string, value: T, ttlMs: number): void {
  if (ratesCache.size > 40) {
    const oldestKey = ratesCache.keys().next().value;
    if (oldestKey) ratesCache.delete(oldestKey);
  }
  ratesCache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function parseRetryAfter(response: Response, jsonBody?: Record<string, unknown>): number | undefined {
  const headerVal = response.headers.get("retry-after");
  if (headerVal && /^\d+$/.test(headerVal.trim())) {
    return Number.parseInt(headerVal.trim(), 10);
  }
  if (jsonBody && typeof jsonBody.retry_after === "number") {
    return jsonBody.retry_after;
  }
  return undefined;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 12_000,
  maxBytes?: number
): Promise<{ response: Response; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
    });

    if (maxBytes && response.body) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            controller.abort();
            throw new SpoofWaveApiError(
              413,
              "response_too_large",
              "Upstream rate catalog response exceeded safe memory threshold. Narrow your search filter."
            );
          }
          chunks.push(value);
        }
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { response, text: new TextDecoder().decode(merged) };
    }

    const text = await response.text();
    return { response, text };
  } catch (err) {
    if (err instanceof SpoofWaveApiError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new SpoofWaveApiError(
        504,
        "upstream_timeout",
        "SpoofWave API request timed out. Please try again."
      );
    }
    throw new SpoofWaveApiError(
      502,
      "upstream_unreachable",
      "Could not reach SpoofWave API."
    );
  } finally {
    clearTimeout(timer);
  }
}

export function sanitizeSipAccount(raw: SpoofWaveSipAccountRaw): SafeSipAccount {
  const mode = raw.mode || "unknown";
  const hasPassword = Boolean(raw.password && raw.password.trim().length > 0);
  let passwordDisplay = "Not Configured";
  if (mode === "static_ip") {
    passwordDisplay = "Not Applicable (Static IP)";
  } else if (hasPassword) {
    passwordDisplay = "Configured (Hidden)";
  }

  let statusLabel: SafeSipAccount["statusLabel"] = "Unknown";
  if (raw.status === 1) statusLabel = "Active";
  else if (raw.status === 0) statusLabel = "Inactive";

  return {
    id: raw.id,
    name: raw.name ?? `SIP #${raw.id}`,
    username: raw.username ?? raw.name ?? `sip_${raw.id}`,
    hasPassword,
    passwordDisplay,
    callerId: raw.callerid ?? null,
    mode,
    host: raw.host ?? null,
    status: raw.status ?? null,
    statusLabel,
    context: raw.context ?? null,
    codec: raw.codec ?? raw.allow ?? null,
    nat: raw.nat ?? null,
    qualify: raw.qualify ?? null,
    accountcode: raw.accountcode ?? null,
    maxContacts: raw.max_contacts ?? null,
    allow: raw.allow ?? null,
    disallow: raw.disallow ?? null,
  };
}

function buildAuthForCall(): {
  headers: Record<string, string>;
  legacyBody: Record<string, string>;
  authMode: "bearer_api_key" | "legacy_credentials";
} {
  const apiKey = getSpoofWaveApiKey();
  if (apiKey) {
    return {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      legacyBody: {},
      authMode: "bearer_api_key",
    };
  }

  const legacy = getLegacySpoofWaveCredentials();
  if (legacy) {
    return {
      headers: {
        "Content-Type": "application/json",
      },
      legacyBody: {
        username: legacy.username,
        password: legacy.password,
      },
      authMode: "legacy_credentials",
    };
  }

  throw new SpoofWaveApiError(
    503,
    "provider_not_configured",
    "SPOOFWAVE_API_KEY is not configured on the server."
  );
}

async function postCallEndpoint<T extends Record<string, unknown>>(
  payload: Record<string, unknown>,
  options?: { allowStatuses?: number[] }
): Promise<{ status: number; data: T; authMode: "bearer_api_key" | "legacy_credentials" }> {
  const auth = buildAuthForCall();
  const body = JSON.stringify({ ...auth.legacyBody, ...payload });

  try {
    return await scheduleAuthenticatedSpoofWaveCall(async () => {
      const { response, text } = await fetchWithTimeout(
        `${SPOOFWAVE_API_BASE}/call`,
        {
          method: "POST",
          headers: auth.headers,
          body,
        },
        12_000
      );

      let parsed: Record<string, unknown> = {};
      try {
        parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        parsed = { success: false, message: text.slice(0, 200) };
      }

      const retryAfterSeconds = parseRetryAfter(response, parsed);
      if (response.status === 429) {
        return {
          status: 429,
          retryAfterSeconds,
          value: {
            status: 429,
            data: parsed as T,
            authMode: auth.authMode,
          },
        };
      }

      const allowed = new Set([200, 202, ...(options?.allowStatuses ?? [])]);
      if (!allowed.has(response.status) || parsed.success === false) {
        const msg =
          typeof parsed.message === "string" && parsed.message.trim().length > 0
            ? parsed.message
            : `SpoofWave API returned HTTP ${response.status}.`;
        safeLog("warn", "spoofwave_call_error", {
          status: response.status,
          message: msg,
        });
        throw new SpoofWaveApiError(response.status >= 400 ? response.status : 400, "provider_error", msg, {
          retryAfterSeconds,
          upstreamData: parsed,
        });
      }

      return {
        status: response.status,
        value: {
          status: response.status,
          data: parsed as T,
          authMode: auth.authMode,
        },
      };
    });
  } catch (err) {
    if (err instanceof SpoofWaveCooldownError) {
      throw new SpoofWaveApiError(429, "rate_limit_cooldown", err.message, {
        retryAfterSeconds: err.retryAfterSeconds,
      });
    }
    throw err;
  }
}

export async function fetchCallAccount(options?: {
  forceRefresh?: boolean;
}): Promise<{ overview: SafeAccountOverview; rawAccounts: SpoofWaveSipAccountRaw[] }> {
  if (!options?.forceRefresh && accountCache && Date.now() < accountCache.expiresAt) {
    return accountCache.value;
  }

  const { data, authMode } = await postCallEndpoint<
    SpoofWaveCallAccountResponse & Record<string, unknown>
  >({});

  const rawAccounts = Array.isArray(data.sip_accounts) ? data.sip_accounts : [];
  const balanceStr = typeof data.balance === "string" ? data.balance : String(data.balance ?? "0.0000");
  const balanceNumber = Number.parseFloat(balanceStr);

  const overview: SafeAccountOverview = {
    balance: Number.isFinite(balanceNumber) ? balanceNumber.toFixed(4) : balanceStr,
    balanceNumber: Number.isFinite(balanceNumber) ? balanceNumber : 0,
    currency: "USD",
    planId: typeof data.plan_id === "number" ? data.plan_id : null,
    planName: typeof data.plan_name === "string" ? data.plan_name : null,
    callerId: typeof data.callerid === "string" ? data.callerid : null,
    selectedSipAccountId:
      typeof data.selected_sip_account_id === "number" ? data.selected_sip_account_id : null,
    sipAccounts: rawAccounts.map(sanitizeSipAccount),
    message: typeof data.message === "string" ? data.message : "Account details retrieved.",
    fetchedAt: new Date().toISOString(),
    authMode,
  };

  const result = { overview, rawAccounts };
  accountCache = { expiresAt: Date.now() + ACCOUNT_CACHE_TTL_MS, value: result };
  return result;
}

export async function updateBillingPlan(planId: number): Promise<SafeAccountOverview> {
  await postCallEndpoint({ plan_id: planId });
  invalidateAccountCache();
  const { overview } = await fetchCallAccount({ forceRefresh: true });
  return overview;
}

export function buildAuthorizedCallerIdPool(
  overview: SafeAccountOverview
): AuthorizedCallerIdEntry[] {
  const map = new Map<string, AuthorizedCallerIdEntry>();

  const ensureEntry = (digits: string): AuthorizedCallerIdEntry => {
    const existing = map.get(digits);
    if (existing) return existing;
    const entry: AuthorizedCallerIdEntry = {
      digits,
      formatted: `+${digits}`,
      sources: [],
      assignedSipAccountIds: [],
    };
    map.set(digits, entry);
    return entry;
  };

  for (const digits of getAuthorizedCallerIdsFromEnv()) {
    const entry = ensureEntry(digits);
    if (!entry.sources.includes("env_allowlist")) {
      entry.sources.push("env_allowlist");
    }
  }

  if (overview.callerId) {
    const validated = validateE164Digits(overview.callerId);
    if (validated.valid && validated.digits) {
      const entry = ensureEntry(validated.digits);
      if (!entry.sources.includes("account_default")) {
        entry.sources.push("account_default");
      }
    }
  }

  for (const acc of overview.sipAccounts) {
    if (acc.callerId) {
      const validated = validateE164Digits(acc.callerId);
      if (validated.valid && validated.digits) {
        const entry = ensureEntry(validated.digits);
        if (!entry.sources.includes("owned_sip_account")) {
          entry.sources.push("owned_sip_account");
        }
        if (!entry.assignedSipAccountIds.includes(acc.id)) {
          entry.assignedSipAccountIds.push(acc.id);
        }
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => a.digits.localeCompare(b.digits));
}

export async function assignAuthorizedCallerId(params: {
  sipAccountId: number;
  callerIdInput: string;
}): Promise<{
  overview: SafeAccountOverview;
  authorizedPool: AuthorizedCallerIdEntry[];
  updatedMessage: string;
}> {
  const validated = validateE164Digits(params.callerIdInput);
  if (!validated.valid || !validated.digits) {
    throw new SpoofWaveApiError(
      400,
      "invalid_caller_id",
      validated.error ?? "Invalid Caller ID format."
    );
  }

  // Always verify SIP account ownership on the live SpoofWave account first
  const { overview: currentOverview } = await fetchCallAccount({ forceRefresh: true });
  const targetAccount = currentOverview.sipAccounts.find(
    (acc) => acc.id === params.sipAccountId
  );
  if (!targetAccount) {
    throw new SpoofWaveApiError(
      404,
      "sip_account_not_found",
      `SIP account #${params.sipAccountId} is not owned by this account.`
    );
  }

  // Let SpoofWave determine whether the Caller ID assignment is permitted;
  // postCallEndpoint throws SpoofWaveApiError with the real provider error if rejected.
  const { data } = await postCallEndpoint<SpoofWaveCallAccountResponse & Record<string, unknown>>({
    sip_account_id: params.sipAccountId,
    callerid: validated.digits,
  });

  invalidateAccountCache();
  const { overview: refreshedOverview } = await fetchCallAccount({ forceRefresh: true });
  const refreshedPool = buildAuthorizedCallerIdPool(refreshedOverview);

  return {
    overview: refreshedOverview,
    authorizedPool: refreshedPool,
    updatedMessage:
      typeof data.message === "string" ? data.message : "Caller ID updated successfully.",
  };
}

export async function startHlrLookup(params: {
  number: string;
  idempotencyKey: string;
}): Promise<HlrResponse> {
  if (!getSpoofWaveApiKey()) {
    throw new SpoofWaveApiError(
      400,
      "hlr_requires_bearer_key",
      "HLR lookup requires a scoped SIP Portal API key (SPOOFWAVE_API_KEY) with hlr:run permission."
    );
  }

  const { data } = await postCallEndpoint<HlrResponse & Record<string, unknown>>(
    {
      action: "hlr_lookup",
      number: params.number,
      idempotency_key: params.idempotencyKey,
    },
    { allowStatuses: [200, 202] }
  );
  invalidateAccountCache();
  return data;
}

export async function getHlrStatus(jobId: string): Promise<HlrResponse> {
  if (!getSpoofWaveApiKey()) {
    throw new SpoofWaveApiError(
      400,
      "hlr_requires_bearer_key",
      "HLR status requires a scoped SIP Portal API key (SPOOFWAVE_API_KEY) with hlr:read permission."
    );
  }

  const { data } = await postCallEndpoint<HlrResponse & Record<string, unknown>>(
    {
      action: "hlr_status",
      job_id: jobId,
    },
    { allowStatuses: [200, 202] }
  );
  return data;
}

function normalizeRateRow(row: Record<string, unknown>): NormalizedCallRate {
  const rateRaw = Number.parseFloat(String(row.rateinitial ?? "0"));
  const initRaw = Number.parseInt(String(row.initblock ?? "60"), 10);
  const billingRaw = Number.parseInt(String(row.billingblock ?? "60"), 10);

  return {
    destination: String(row.idPrefixdestination ?? "Unknown"),
    prefix: String(row.idPrefixprefix ?? ""),
    rateInitial: Number.isFinite(rateRaw) ? rateRaw : 0,
    rateFormatted: Number.isFinite(rateRaw) ? rateRaw.toFixed(6).replace(/0+$/, "").replace(/\.$/, ".00") : "0.00",
    initBlock: Number.isFinite(initRaw) ? initRaw : 60,
    billingBlock: Number.isFinite(billingRaw) ? billingRaw : 60,
    planName: String(row.idPlanname ?? ""),
  };
}

export async function fetchPlansList(): Promise<SpoofWavePlan[]> {
  if (plansCache && Date.now() < plansCache.expiresAt) {
    return plansCache.value;
  }

  // Using q=__none__&all=1 retrieves all plans in ~1-2s with 0 rate rows (avoids 124k-row payload)
  const url = `${SPOOFWAVE_API_BASE}/rates?plan=1&q=__none__&all=1`;
  const { response, text } = await fetchWithTimeout(url, { method: "GET" }, 15_000, MAX_RATES_BYTES);
  if (!response.ok) {
    throw new SpoofWaveApiError(response.status, "rates_error", "Failed to load SpoofWave plans.");
  }

  let parsed: { success?: boolean; plans?: SpoofWavePlan[] };
  try {
    parsed = JSON.parse(text) as { success?: boolean; plans?: SpoofWavePlan[] };
  } catch {
    throw new SpoofWaveApiError(502, "invalid_rates_response", "SpoofWave plans endpoint returned invalid JSON.");
  }

  const plans = Array.isArray(parsed.plans) ? parsed.plans : [];
  plansCache = { expiresAt: Date.now() + PLANS_CACHE_TTL_MS, value: plans };
  return plans;
}

export async function searchCallRates(params: {
  planId: number;
  query: string;
  page?: number;
  limit?: number;
  sort?: "destination" | "prefix" | "rate";
  dir?: "asc" | "desc";
  unpaginated?: boolean;
}): Promise<{
  planId: number;
  planName: string;
  plans: SpoofWavePlan[];
  totalCount: number;
  page: number;
  limit: number;
  totalPages: number;
  rates: NormalizedCallRate[];
}> {
  const cleanQuery = params.query.trim();
  const page = Math.max(1, params.page ?? 1);
  const limit = params.unpaginated
    ? 200_000
    : Math.min(100, Math.max(1, params.limit ?? 25));

  if (!cleanQuery) {
    const plans = await fetchPlansList();
    const matchedPlan = plans.find((p) => p.id === params.planId);
    return {
      planId: params.planId,
      planName: matchedPlan?.name ?? `Plan #${params.planId}`,
      plans,
      totalCount: 0,
      page: 1,
      limit,
      totalPages: 0,
      rates: [],
    };
  }

  const cacheKey = `call:${params.planId}:${cleanQuery.toLowerCase()}`;
  let rawParsed = getRatesCached<{
    plan_name?: string;
    plans?: SpoofWavePlan[];
    rates?: Record<string, unknown>[];
  }>(cacheKey);

  if (!rawParsed) {
    const url = `${SPOOFWAVE_API_BASE}/rates?plan=${params.planId}&q=${encodeURIComponent(
      cleanQuery
    )}&all=1`;
    const { response, text } = await fetchWithTimeout(
      url,
      { method: "GET" },
      15_000,
      MAX_RATES_BYTES
    );

    if (!response.ok || text.trim() === "invalid API action") {
      throw new SpoofWaveApiError(
        400,
        "rates_query_rejected",
        "SpoofWave rates endpoint rejected the query parameters."
      );
    }

    try {
      rawParsed = JSON.parse(text) as {
        plan_name?: string;
        plans?: SpoofWavePlan[];
        rates?: Record<string, unknown>[];
      };
    } catch {
      throw new SpoofWaveApiError(
        502,
        "invalid_rates_response",
        "SpoofWave rates endpoint returned non-JSON output."
      );
    }

    setRatesCached(cacheKey, rawParsed, RATES_CACHE_TTL_MS);
  }

  const plans = Array.isArray(rawParsed.plans) ? rawParsed.plans : await fetchPlansList();
  const normalized = (Array.isArray(rawParsed.rates) ? rawParsed.rates : []).map(normalizeRateRow);

  const sortBy = params.sort ?? "prefix";
  const dirFactor = params.dir === "desc" ? -1 : 1;
  normalized.sort((a, b) => {
    if (sortBy === "rate") {
      return dirFactor * (a.rateInitial - b.rateInitial);
    }
    if (sortBy === "destination") {
      return dirFactor * a.destination.localeCompare(b.destination);
    }
    return dirFactor * a.prefix.localeCompare(b.prefix, undefined, { numeric: true });
  });

  const totalCount = normalized.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / limit));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * limit;

  return {
    planId: params.planId,
    planName: rawParsed.plan_name ?? plans.find((p) => p.id === params.planId)?.name ?? `Plan #${params.planId}`,
    plans,
    totalCount,
    page: safePage,
    limit,
    totalPages: totalCount === 0 ? 0 : totalPages,
    rates: normalized.slice(offset, offset + limit),
  };
}

export function findLongestPrefixMatch(
  digits: string,
  candidates: NormalizedCallRate[]
): NormalizedCallRate | null {
  let best: NormalizedCallRate | null = null;
  for (const row of candidates) {
    if (!row.prefix) continue;
    if (digits.startsWith(row.prefix)) {
      if (!best || row.prefix.length > best.prefix.length) {
        best = row;
      }
    }
  }
  return best;
}

export async function lookupDestinationRate(params: {
  numberDigits: string;
  planId: number;
}): Promise<{
  match: NormalizedCallRate | null;
  sourceMethod: "documented_number_endpoint" | "prefix_fallback";
}> {
  // First try documented ?call&number=<digits> in case SpoofWave enables it live
  try {
    const docUrl = `${SPOOFWAVE_API_BASE}/rates?call&number=${encodeURIComponent(
      params.numberDigits
    )}`;
    const { response, text } = await fetchWithTimeout(docUrl, { method: "GET" }, 6_000, 1024 * 1024);
    if (response.ok && text.trim().startsWith("{")) {
      const parsed = JSON.parse(text) as {
        rates?: Record<string, unknown>[];
      };
      if (Array.isArray(parsed.rates) && parsed.rates.length > 0) {
        const normalized = parsed.rates.map(normalizeRateRow);
        const match = findLongestPrefixMatch(params.numberDigits, normalized) ?? normalized[0];
        return { match, sourceMethod: "documented_number_endpoint" };
      }
    }
  } catch {
    // Fall through to live prefix lookup
  }

  // Fallback using working ?plan=<id>&q=<prefix>&all=1 endpoint
  const queries: string[] = [];
  if (params.numberDigits.length >= 4) queries.push(params.numberDigits.slice(0, 4));
  if (params.numberDigits.length >= 3) queries.push(params.numberDigits.slice(0, 3));
  if (params.numberDigits.length >= 2) queries.push(params.numberDigits.slice(0, 2));
  if (params.numberDigits.startsWith("1")) {
    queries.push("USA/Canada");
  } else if (params.numberDigits.startsWith("7")) {
    queries.push("Russia");
  }

  let best: NormalizedCallRate | null = null;
  for (const q of queries) {
    try {
      const result = await searchCallRates({
        planId: params.planId,
        query: q,
        page: 1,
        unpaginated: true,
      });
      const candidate = findLongestPrefixMatch(params.numberDigits, result.rates);
      if (candidate && (!best || candidate.prefix.length > best.prefix.length)) {
        best = candidate;
      }
      if (best && best.prefix.length >= 3) {
        break;
      }
    } catch {
      // Continue trying shorter prefix
    }
  }

  return { match: best, sourceMethod: "prefix_fallback" };
}

export async function fetchSmsRates(query = ""): Promise<SpoofWaveSmsRatesResponse> {
  const cleanQuery = query.trim();
  const cacheKey = `sms:${cleanQuery.toLowerCase()}`;
  const cached = getRatesCached<SpoofWaveSmsRatesResponse>(cacheKey);
  if (cached) return cached;

  const qs = cleanQuery ? `?sms&q=${encodeURIComponent(cleanQuery)}` : "?sms";
  const { response, text } = await fetchWithTimeout(
    `${SPOOFWAVE_API_BASE}/rates${qs}`,
    { method: "GET" },
    15_000,
    MAX_RATES_BYTES
  );

  if (!response.ok) {
    throw new SpoofWaveApiError(
      response.status,
      "sms_rates_error",
      "Failed to fetch SMS rates from SpoofWave."
    );
  }

  try {
    const parsed = JSON.parse(text) as SpoofWaveSmsRatesResponse;
    setRatesCached(cacheKey, parsed, RATES_CACHE_TTL_MS);
    return parsed;
  } catch {
    throw new SpoofWaveApiError(
      502,
      "invalid_sms_rates",
      "SpoofWave SMS rates endpoint returned invalid JSON."
    );
  }
}
