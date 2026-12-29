import { validateE164Digits } from "./validation";

export interface EnvConfigStatus {
  spoofwaveApiKeyConfigured: boolean;
  legacySipCredsConfigured: boolean;
  ownerPasswordConfigured: boolean;
  sessionSecretConfigured: boolean;
  sessionSecretStrong: boolean;
  wssCallingConfigured: boolean;
  authorizedCallerIdCount: number;
  readyForAuth: boolean;
  readyForProvider: boolean;
}

function readTrimmed(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function getSpoofWaveApiKey(): string | undefined {
  return readTrimmed("SPOOFWAVE_API_KEY");
}

export function getLegacySpoofWaveCredentials():
  | { username: string; password: string }
  | undefined {
  const username = readTrimmed("SPOOFWAVE_SIP_USERNAME");
  const password = readTrimmed("SPOOFWAVE_SIP_PASSWORD");
  if (username && password) {
    return { username, password };
  }
  return undefined;
}

export function getOwnerPassword(): string | undefined {
  return readTrimmed("MYWAVE_PASSWORD");
}

export function getSessionSecret(): string | undefined {
  return readTrimmed("SESSION_SECRET");
}

export function getSessionTtlSeconds(): number {
  const raw = readTrimmed("SESSION_TTL_SECONDS");
  if (!raw) return 43200; // 12 hours default
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 300 || parsed > 604800) {
    return 43200;
  }
  return parsed;
}

export function getAuthorizedCallerIdsFromEnv(): string[] {
  const raw = readTrimmed("MYWAVE_AUTHORIZED_CALLER_IDS");
  if (!raw) return [];
  const unique = new Set<string>();
  for (const part of raw.split(",")) {
    const validated = validateE164Digits(part);
    if (validated.valid && validated.digits) {
      unique.add(validated.digits);
    }
  }
  return Array.from(unique);
}

export interface SipWssConfig {
  enabled: boolean;
  wssUrl: string | null;
  sipDomain: string | null;
}

export type WebRtcGatewayMode =
  | "disabled"
  | "spoofwave_wss"
  | "asterisk"
  | "freeswitch";

export type WebRtcAuthStrategy =
  | "unconfigured"
  | "spoofwave_dynamic"
  | "gateway_extension"
  | "ephemeral_hmac";

export interface WebRtcGatewayEnvConfig {
  allowBrowserCalling: boolean;
  requestedMode: string;
  mode: WebRtcGatewayMode;
  wssUrl: string | null;
  rawWssProvided: boolean;
  rawWssInvalid: boolean;
  sipDomain: string | null;
  rawDomainProvided: boolean;
  rawDomainInvalid: boolean;
  sipRealm: string | null;
  gatewayUsername: string | null;
  hasGatewayPassword: boolean;
  gatewayPassword: string | null;
  hasEphemeralAuthSecret: boolean;
  ephemeralAuthSecret: string | null;
  authStrategy: WebRtcAuthStrategy;
  ready: boolean;
}

const WSS_URL_REGEX = /^wss:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?(?:\/[^\s]*)?$/;
const SIP_DOMAIN_REGEX = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

export function getWebRtcGatewayEnv(): WebRtcGatewayEnvConfig {
  const allowBrowserCalling = readTrimmed("ALLOW_BROWSER_SIP_WS") === "true";
  const requestedMode = (readTrimmed("WEBRTC_GATEWAY_MODE") ?? "auto").toLowerCase();

  const rawWss =
    readTrimmed("WEBRTC_SIP_WSS_URL") ?? readTrimmed("SPOOFWAVE_SIP_WSS_URL") ?? null;
  const rawDomain =
    readTrimmed("WEBRTC_SIP_DOMAIN") ?? readTrimmed("SPOOFWAVE_SIP_DOMAIN") ?? null;
  const sipRealm = readTrimmed("WEBRTC_SIP_REALM") ?? null;

  const wssUrl = rawWss && WSS_URL_REGEX.test(rawWss) ? rawWss : null;
  const sipDomain = rawDomain && SIP_DOMAIN_REGEX.test(rawDomain) ? rawDomain : null;

  const gatewayUsername = readTrimmed("WEBRTC_SIP_USERNAME") ?? null;
  const gatewayPassword = readTrimmed("WEBRTC_SIP_PASSWORD") ?? null;
  const ephemeralAuthSecret = readTrimmed("WEBRTC_AUTH_SHARED_SECRET") ?? null;

  let mode: WebRtcGatewayMode = "disabled";
  if (allowBrowserCalling && requestedMode !== "disabled") {
    if (requestedMode === "asterisk" || requestedMode === "freeswitch") {
      mode = requestedMode;
    } else if (requestedMode === "spoofwave_wss") {
      mode = "spoofwave_wss";
    } else {
      // Auto-detect based on explicitly provided gateway credentials vs direct WSS env
      if (gatewayUsername && (gatewayPassword || ephemeralAuthSecret)) {
        mode = "asterisk";
      } else if (wssUrl && sipDomain) {
        mode = "spoofwave_wss";
      }
    }
  }

  let authStrategy: WebRtcAuthStrategy = "unconfigured";
  if (ephemeralAuthSecret && gatewayUsername) {
    authStrategy = "ephemeral_hmac";
  } else if (gatewayUsername && gatewayPassword) {
    authStrategy = "gateway_extension";
  } else if (mode === "spoofwave_wss") {
    authStrategy = "spoofwave_dynamic";
  }

  const hasAuth =
    authStrategy === "ephemeral_hmac" ||
    authStrategy === "gateway_extension" ||
    (mode === "spoofwave_wss" && authStrategy === "spoofwave_dynamic");

  const ready = Boolean(allowBrowserCalling && mode !== "disabled" && wssUrl && sipDomain && hasAuth);

  return {
    allowBrowserCalling,
    requestedMode,
    mode,
    wssUrl,
    rawWssProvided: rawWss !== null,
    rawWssInvalid: rawWss !== null && wssUrl === null,
    sipDomain,
    rawDomainProvided: rawDomain !== null,
    rawDomainInvalid: rawDomain !== null && sipDomain === null,
    sipRealm: sipRealm ?? sipDomain,
    gatewayUsername,
    hasGatewayPassword: Boolean(gatewayPassword),
    gatewayPassword,
    hasEphemeralAuthSecret: Boolean(ephemeralAuthSecret),
    ephemeralAuthSecret,
    authStrategy,
    ready,
  };
}

export function getSipWssConfig(): SipWssConfig {
  const gw = getWebRtcGatewayEnv();
  return {
    enabled: gw.ready,
    wssUrl: gw.wssUrl,
    sipDomain: gw.sipDomain,
  };
}

export function getEnvConfigStatus(): EnvConfigStatus {
  const spoofwaveKey = getSpoofWaveApiKey();
  const legacy = getLegacySpoofWaveCredentials();
  const ownerPassword = getOwnerPassword();
  const sessionSecret = getSessionSecret();
  const wss = getSipWssConfig();
  const authorizedIds = getAuthorizedCallerIdsFromEnv();

  const sessionSecretStrong = Boolean(sessionSecret && sessionSecret.length >= 16);

  return {
    spoofwaveApiKeyConfigured: Boolean(spoofwaveKey),
    legacySipCredsConfigured: Boolean(legacy),
    ownerPasswordConfigured: Boolean(ownerPassword),
    sessionSecretConfigured: Boolean(sessionSecret),
    sessionSecretStrong,
    wssCallingConfigured: wss.enabled,
    authorizedCallerIdCount: authorizedIds.length,
    readyForAuth: Boolean(ownerPassword && sessionSecret && sessionSecret.length >= 16),
    readyForProvider: Boolean(spoofwaveKey || legacy),
  };
}
