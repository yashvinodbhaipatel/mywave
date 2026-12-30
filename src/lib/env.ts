import { validateE164Digits } from "./validation";

export interface EnvConfigStatus {
  spoofwaveApiKeyConfigured: boolean;
  legacySipCredsConfigured: boolean;
  ownerPasswordConfigured: boolean;
  sessionSecretConfigured: boolean;
  sessionSecretStrong: boolean;
  wssCallingConfigured: boolean;
  siperbConfigured: boolean;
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

export interface SpoofWaveSipTrunkConfig {
  provider: "SpoofWave";
  domain: string;
  port: number;
  transport: "UDP" | "TCP" | "TLS" | "WSS";
  protocol: "SIP";
  usernameMasked: string | null;
  usernameConfigured: boolean;
  passwordConfigured: boolean;
  browserUdpSupported: false;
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

function maskTrunkUsername(username: string | undefined): string | null {
  if (!username) return null;
  if (username.length <= 4) return "****";
  return `${username.slice(0, 2)}***${username.slice(-2)}`;
}

export function getSpoofWaveSipTrunkConfig(): SpoofWaveSipTrunkConfig {
  const rawDomain = readTrimmed("SPOOFWAVE_SIP_DOMAIN");
  const domain =
    rawDomain && SIP_DOMAIN_REGEX.test(rawDomain) ? rawDomain : "sip.spoofwave.com";

  const rawPort = readTrimmed("SPOOFWAVE_SIP_PORT");
  const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : 5060;
  const port =
    Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
      ? parsedPort
      : 5060;

  const rawTransport = (readTrimmed("SPOOFWAVE_SIP_TRANSPORT") ?? "UDP").toUpperCase();
  const transport: SpoofWaveSipTrunkConfig["transport"] =
    rawTransport === "TCP" || rawTransport === "TLS" || rawTransport === "WSS"
      ? rawTransport
      : "UDP";

  const username = readTrimmed("SPOOFWAVE_SIP_USERNAME");
  const password = readTrimmed("SPOOFWAVE_SIP_PASSWORD");

  return {
    provider: "SpoofWave",
    domain,
    port,
    transport,
    protocol: "SIP",
    usernameMasked: maskTrunkUsername(username),
    usernameConfigured: Boolean(username),
    passwordConfigured: Boolean(password),
    browserUdpSupported: false,
  };
}

export function getWebRtcMaxCallDurationSeconds(): number {
  const raw = readTrimmed("WEBRTC_MAX_CALL_DURATION_SECONDS");
  if (!raw) return 3600;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 60 || parsed > 14_400) {
    return 3600;
  }
  return parsed;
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
  | "siperb"
  | "spoofwave_wss"
  | "asterisk"
  | "freeswitch";

export type WebRtcAuthStrategy =
  | "unconfigured"
  | "siperb_proxy"
  | "spoofwave_dynamic"
  | "gateway_extension"
  | "ephemeral_hmac";

export interface SiperbEnvConfig {
  pat: string | null;
  deviceToken: string | null;
  connectionName: string;
}

export function getSiperbEnvConfig(): SiperbEnvConfig {
  return {
    pat: readTrimmed("SIPERB_PAT") ?? null,
    deviceToken: readTrimmed("SIPERB_DEVICE_TOKEN") ?? null,
    connectionName: readTrimmed("SIPERB_CONNECTION_NAME") ?? "webwave",
  };
}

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
  const spoofwaveWssDomainOverride = rawWss
    ? readTrimmed("SPOOFWAVE_SIP_WSS_DOMAIN") ?? readTrimmed("SPOOFWAVE_SIP_DOMAIN")
    : readTrimmed("SPOOFWAVE_SIP_WSS_DOMAIN");
  const rawDomain =
    readTrimmed("WEBRTC_SIP_DOMAIN") ?? spoofwaveWssDomainOverride ?? null;
  const sipRealm = readTrimmed("WEBRTC_SIP_REALM") ?? null;

  const wssUrl = rawWss && WSS_URL_REGEX.test(rawWss) ? rawWss : null;
  const sipDomain = rawDomain && SIP_DOMAIN_REGEX.test(rawDomain) ? rawDomain : null;

  const gatewayUsername = readTrimmed("WEBRTC_SIP_USERNAME") ?? null;
  const gatewayPassword = readTrimmed("WEBRTC_SIP_PASSWORD") ?? null;
  const ephemeralAuthSecret = readTrimmed("WEBRTC_AUTH_SHARED_SECRET") ?? null;
  const siperbCfg = getSiperbEnvConfig();

  let mode: WebRtcGatewayMode = "disabled";
  if (allowBrowserCalling && requestedMode !== "disabled") {
    if (requestedMode === "siperb") {
      mode = "siperb";
    } else if (requestedMode === "asterisk" || requestedMode === "freeswitch") {
      mode = requestedMode;
    } else if (requestedMode === "spoofwave_wss") {
      mode = "spoofwave_wss";
    } else {
      // Auto-detect based on Siperb PAT, self-hosted gateway creds, or direct WSS env
      if (siperbCfg.pat) {
        mode = "siperb";
      } else if (gatewayUsername && (gatewayPassword || ephemeralAuthSecret)) {
        mode = "asterisk";
      } else if (wssUrl && sipDomain) {
        mode = "spoofwave_wss";
      }
    }
  }

  let authStrategy: WebRtcAuthStrategy = "unconfigured";
  if (mode === "siperb" && siperbCfg.pat) {
    authStrategy = "siperb_proxy";
  } else if (ephemeralAuthSecret && gatewayUsername) {
    authStrategy = "ephemeral_hmac";
  } else if (gatewayUsername && gatewayPassword) {
    authStrategy = "gateway_extension";
  } else if (mode === "spoofwave_wss") {
    authStrategy = "spoofwave_dynamic";
  }

  const hasAuth =
    (mode === "siperb" && authStrategy === "siperb_proxy") ||
    authStrategy === "ephemeral_hmac" ||
    authStrategy === "gateway_extension" ||
    (mode === "spoofwave_wss" && authStrategy === "spoofwave_dynamic");

  const ready =
    mode === "siperb"
      ? Boolean(allowBrowserCalling && siperbCfg.pat)
      : Boolean(allowBrowserCalling && mode !== "disabled" && wssUrl && sipDomain && hasAuth);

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
    siperbConfigured: Boolean(getSiperbEnvConfig().pat),
    authorizedCallerIdCount: authorizedIds.length,
    readyForAuth: Boolean(ownerPassword && sessionSecret && sessionSecret.length >= 16),
    readyForProvider: Boolean(spoofwaveKey || legacy),
  };
}
