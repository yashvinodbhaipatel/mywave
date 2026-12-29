import crypto from "node:crypto";

export interface ProvisionedIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface SafeIceConfigSummary {
  stunConfigured: boolean;
  turnConfigured: boolean;
  turnAuthMode: "none" | "static" | "ephemeral_hmac";
  iceServersCount: number;
  hosts: string[];
  invalidEntriesCount: number;
  iceGatheringTimeoutMs: number;
}

const ICE_URL_REGEX =
  /^(stun|stuns|turn|turns):[a-zA-Z0-9.-]+(?::\d{1,5})?(?:\?transport=(udp|tcp|tls))?$/i;

function readTrimmed(name: string): string | undefined {
  const val = process.env[name];
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isValidIceUrl(url: string): boolean {
  return ICE_URL_REGEX.test(url.trim());
}

function extractIceHostLabel(url: string): string {
  const match = url.trim().match(/^((?:stun|stuns|turn|turns):[^?]+)/i);
  return match ? match[1] : url.trim();
}

function parseUrlList(raw: string | undefined): {
  valid: string[];
  invalidCount: number;
} {
  if (!raw) return { valid: [], invalidCount: 0 };
  const valid: string[] = [];
  let invalidCount = 0;

  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (isValidIceUrl(trimmed)) {
      valid.push(trimmed);
    } else {
      invalidCount++;
    }
  }
  return { valid, invalidCount };
}

/**
 * Mints short-lived RFC/Coturn HMAC-SHA1 TURN credentials so permanent TURN secrets
 * remain strictly server-side and expire automatically.
 */
export function mintEphemeralTurnCredentials(params: {
  secret: string;
  identity: string;
  ttlSeconds?: number;
  nowSeconds?: number;
}): { username: string; credential: string; expiresAt: number } {
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.min(3600, Math.max(60, params.ttlSeconds ?? 600));
  const expiresAt = now + ttl;
  const safeIdentity = params.identity.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 32) || "mywave";
  const username = `${expiresAt}:${safeIdentity}`;
  const credential = crypto
    .createHmac("sha1", params.secret)
    .update(username)
    .digest("base64");

  return { username, credential, expiresAt };
}

export function getWebRtcIceTimeoutMs(): number {
  const raw = readTrimmed("WEBRTC_ICE_GATHERING_TIMEOUT_MS");
  if (!raw) return 5000;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 500 || parsed > 15_000) {
    return 5000;
  }
  return parsed;
}

export function buildSafeIceSummary(): SafeIceConfigSummary {
  const { servers, invalidCount, turnAuthMode, hosts } = resolveIceConfigInternal({
    includeCredentials: false,
    identity: "diagnostics",
  });

  const stunConfigured = hosts.some((h) => /^stuns?:/i.test(h));
  const turnConfigured = hosts.some((h) => /^turns?:/i.test(h));

  return {
    stunConfigured,
    turnConfigured,
    turnAuthMode,
    iceServersCount: servers.length,
    hosts,
    invalidEntriesCount: invalidCount,
    iceGatheringTimeoutMs: getWebRtcIceTimeoutMs(),
  };
}

export function provisionWebRtcIceServers(identity: string): ProvisionedIceServer[] {
  return resolveIceConfigInternal({
    includeCredentials: true,
    identity,
  }).servers;
}

function resolveIceConfigInternal(options: {
  includeCredentials: boolean;
  identity: string;
}): {
  servers: ProvisionedIceServer[];
  hosts: string[];
  invalidCount: number;
  turnAuthMode: "none" | "static" | "ephemeral_hmac";
} {
  const servers: ProvisionedIceServer[] = [];
  const hosts: string[] = [];
  let invalidCount = 0;
  let turnAuthMode: "none" | "static" | "ephemeral_hmac" = "none";

  // 1. Custom JSON ICE server list (optional)
  const rawJson = readTrimmed("WEBRTC_ICE_SERVERS_JSON");
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed.slice(0, 12)) {
          if (!item || typeof item !== "object") {
            invalidCount++;
            continue;
          }
          const rec = item as {
            urls?: unknown;
            username?: unknown;
            credential?: unknown;
          };
          const rawUrls = Array.isArray(rec.urls)
            ? rec.urls.filter((u): u is string => typeof u === "string")
            : typeof rec.urls === "string"
              ? [rec.urls]
              : [];
          const validUrls = rawUrls.map((u) => u.trim()).filter(isValidIceUrl);
          if (validUrls.length === 0) {
            invalidCount++;
            continue;
          }
          for (const u of validUrls) {
            hosts.push(extractIceHostLabel(u));
          }
          const entry: ProvisionedIceServer = {
            urls: validUrls.length === 1 ? validUrls[0] : validUrls,
          };
          if (typeof rec.username === "string" && rec.username.trim()) {
            if (options.includeCredentials) {
              entry.username = rec.username.trim();
            }
          }
          if (typeof rec.credential === "string" && rec.credential.trim()) {
            turnAuthMode = "static";
            if (options.includeCredentials) {
              entry.credential = rec.credential.trim();
            }
          }
          servers.push(entry);
        }
      } else {
        invalidCount++;
      }
    } catch {
      invalidCount++;
    }
  }

  // 2. WEBRTC_STUN_URLS
  const stunParsed = parseUrlList(readTrimmed("WEBRTC_STUN_URLS"));
  invalidCount += stunParsed.invalidCount;
  if (stunParsed.valid.length > 0) {
    for (const u of stunParsed.valid) hosts.push(extractIceHostLabel(u));
    servers.push({
      urls: stunParsed.valid.length === 1 ? stunParsed.valid[0] : stunParsed.valid,
    });
  }

  // 3. WEBRTC_TURN_URL + Coturn HMAC secret OR static username/credential
  const turnParsed = parseUrlList(readTrimmed("WEBRTC_TURN_URL"));
  invalidCount += turnParsed.invalidCount;
  if (turnParsed.valid.length > 0) {
    for (const u of turnParsed.valid) hosts.push(extractIceHostLabel(u));
    const turnSecret = readTrimmed("WEBRTC_TURN_SECRET");
    const staticUser = readTrimmed("WEBRTC_TURN_USERNAME");
    const staticCred = readTrimmed("WEBRTC_TURN_CREDENTIAL");

    const entry: ProvisionedIceServer = {
      urls: turnParsed.valid.length === 1 ? turnParsed.valid[0] : turnParsed.valid,
    };

    if (turnSecret) {
      turnAuthMode = "ephemeral_hmac";
      if (options.includeCredentials) {
        const ttlRaw = Number.parseInt(readTrimmed("WEBRTC_TURN_TTL_SECONDS") ?? "600", 10);
        const minted = mintEphemeralTurnCredentials({
          secret: turnSecret,
          identity: options.identity,
          ttlSeconds: Number.isFinite(ttlRaw) ? ttlRaw : 600,
        });
        entry.username = minted.username;
        entry.credential = minted.credential;
      }
    } else if (staticUser && staticCred) {
      turnAuthMode = "static";
      if (options.includeCredentials) {
        entry.username = staticUser;
        entry.credential = staticCred;
      }
    }

    servers.push(entry);
  }

  return { servers, hosts, invalidCount, turnAuthMode };
}
