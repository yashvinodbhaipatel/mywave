import crypto from "node:crypto";
import dns from "node:dns/promises";
import {
  getEnvConfigStatus,
  getSiperbEnvConfig,
  getSpoofWaveSipTrunkConfig,
  getWebRtcGatewayEnv,
  getWebRtcMaxCallDurationSeconds,
  type SpoofWaveSipTrunkConfig,
  type WebRtcAuthStrategy,
  type WebRtcGatewayEnvConfig,
  type WebRtcGatewayMode,
} from "@/lib/env";
import {
  matchSiperbOutboundConnection,
  provisionSiperbBrowserSession,
  SiperbApiError,
} from "@/lib/siperb/client";
import type { SafeSiperbDiagnosticsReport } from "@/lib/siperb/types";
import { fetchCallAccount, SpoofWaveApiError } from "@/lib/spoofwave/client";
import type { SafeAccountOverview, SpoofWaveSipAccountRaw } from "@/lib/spoofwave/types";
import {
  buildSafeIceSummary,
  getWebRtcIceTimeoutMs,
  provisionWebRtcIceServers,
  type ProvisionedIceServer,
  type SafeIceConfigSummary,
} from "./ice";

export interface WebRtcProvisionedSession {
  gatewayMode: Exclude<WebRtcGatewayMode, "disabled">;
  gatewayLabel: string;
  authStrategy: WebRtcAuthStrategy;
  wssUrl: string;
  sipDomain: string;
  sipRealm: string;
  username: string;
  password: string;
  expiresAt: number | null;
  sipAccountId: number;
  sipAccountUsername: string;
  callerIdDigits: string | null;
  callerIdFormatted: string | null;
  callerDisplayName: string | null;
  contactName?: string | null;
  registerExtraHeaders?: string[];
  extraHeaders: string[];
  matchedConnection?: {
    id: string;
    name: string;
    type: string;
    server: string | null;
    statusLabel: string;
  } | null;
  iceServers: ProvisionedIceServer[];
  iceGatheringTimeoutMs: number;
  maxCallDurationSeconds: number;
}

export interface WebRtcDiagnosticCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
  envKey?: string;
}

export interface GatewayConfigTemplate {
  gateway: "asterisk" | "freeswitch";
  title: string;
  summary: string;
  files: Array<{
    filename: string;
    content: string;
  }>;
}

export interface SipDnsProbeResult {
  domain: string;
  resolvedIps: string[];
  hasSipUdpSrv: boolean;
  hasSipWssSrv: boolean;
  summary: string;
}

export interface DiagnosticReadinessDimension {
  id:
    | "mywave_backend"
    | "siperb_api"
    | "siperb_wss"
    | "browser_mic"
    | "spoofwave_registration"
    | "outbound_routing"
    | "media_audio"
    | "actual_call_test";
  label: string;
  status: "pass" | "warn" | "fail" | "client_check";
  detail: string;
}

export interface GatewayArchitectureSpec {
  gatewayFreePossible: false;
  providerKind: "siperb" | "self_hosted";
  diagramLines: string[];
  minimumHostRequirements: string[];
  requiredPorts: string[];
  questionsForSpoofWave: string[];
}

export interface WebRtcDiagnosticsReport {
  generatedAt: string;
  directSpoofWaveSupported: boolean;
  directSpoofWaveSummary: string;
  missingProviderSpecs: string[];
  gatewayMode: WebRtcGatewayMode;
  gatewayLabel: string;
  authStrategy: WebRtcAuthStrategy;
  readyForRegistration: boolean;
  readyForCalls: boolean;
  wssHostMasked: string | null;
  sipDomain: string | null;
  sipRealm: string | null;
  gatewayUsernameMasked: string | null;
  siperb: SafeSiperbDiagnosticsReport | null;
  spoofwaveTrunk: SpoofWaveSipTrunkConfig;
  authStatus: {
    dashboardSession: "active";
    spoofwaveApiAuth: string;
    spoofwaveSipCredsConfigured: boolean;
    webrtcGatewayAuth: WebRtcAuthStrategy;
  };
  mediaRequirements: {
    browserRequired: string[];
    spoofwaveTrunkFlags: string[];
    transcodingRequired: boolean;
    codecMatchNote: string;
  };
  dnsProbe: SipDnsProbeResult;
  readinessDimensions: DiagnosticReadinessDimension[];
  gatewayArchitecture: GatewayArchitectureSpec;
  troubleshootingSteps: string[];
  iceSummary: SafeIceConfigSummary;
  accountBalanceUsd: string | null;
  accountZeroBalance: boolean;
  sipAccounts: Array<{
    id: number;
    username: string;
    mode: string;
    status: number | null;
    statusLabel: string;
    callerId: string | null;
    codec: string | null;
    nat: string | null;
    hasPassword: boolean;
    directBrowserWebRtcCompatible: boolean;
    trunkGatewayCompatible: boolean;
    compatibilityNote: string;
  }>;
  checks: WebRtcDiagnosticCheck[];
  gatewayTemplates: GatewayConfigTemplate[];
  providerError: string | null;
}

const GATEWAY_LABELS: Record<WebRtcGatewayMode, string> = {
  disabled: "Disabled (No WSS Gateway Configured)",
  siperb: "Siperb Hosted WebRTC Proxy (Zero VPS)",
  spoofwave_wss: "Direct Provider WSS (SpoofWave)",
  asterisk: "Self-Hosted Asterisk WebRTC Gateway",
  freeswitch: "Self-Hosted FreeSWITCH WebRTC Gateway",
};

function maskIdentifier(val: string | null): string | null {
  if (!val) return null;
  if (val.length <= 4) return "****";
  return `${val.slice(0, 2)}***${val.slice(-2)}`;
}

function maskWssUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return null;
  }
}

export function mintEphemeralSipCredentials(params: {
  secret: string;
  baseUsername: string;
  sipAccountId: number;
  ttlSeconds?: number;
  nowSeconds?: number;
}): { username: string; password: string; expiresAt: number } {
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.min(1800, Math.max(120, params.ttlSeconds ?? 300));
  const expiresAt = now + ttl;
  const safeBase = params.baseUsername.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 32);
  const username = `${expiresAt}:${safeBase}:sip${params.sipAccountId}`;
  const password = crypto
    .createHmac("sha256", params.secret)
    .update(username)
    .digest("base64url");

  return { username, password, expiresAt };
}

function validateGatewayReadyOrThrow(gw: WebRtcGatewayEnvConfig): Exclude<WebRtcGatewayMode, "disabled"> {
  if (!gw.allowBrowserCalling) {
    throw new SpoofWaveApiError(
      501,
      "wss_not_configured",
      "Browser WebRTC calling is disabled. Set ALLOW_BROWSER_SIP_WS=true along with valid Siperb PAT or WSS gateway configuration."
    );
  }
  if (gw.mode === "siperb") {
    return "siperb";
  }
  if (gw.rawWssInvalid) {
    throw new SpoofWaveApiError(
      400,
      "invalid_wss_url",
      "Configured SIP WSS URL must use secure wss:// transport (e.g. wss://pbx.yourdomain.com:8089/ws)."
    );
  }
  if (!gw.wssUrl || !gw.sipDomain || gw.mode === "disabled") {
    throw new SpoofWaveApiError(
      501,
      "wss_not_configured",
      "WebRTC SIP gateway URL / SIP domain (or SIPERB_PAT) is not configured. Visit Diagnostics (/diagnostics) for setup instructions."
    );
  }
  return gw.mode;
}

/**
 * Provisions WebRTC SIP.js session parameters on the server for Siperb Hosted Proxy,
 * direct SpoofWave WSS (when officially configured), or an independently hosted Asterisk / FreeSWITCH gateway.
 */
export async function provisionWebRtcGatewaySession(params: {
  sipAccountId: number;
  callerIdDigits?: string | null;
  callerDisplayName?: string | null;
  destinationDigits?: string | null;
}): Promise<WebRtcProvisionedSession> {
  const gw = getWebRtcGatewayEnv();
  const mode = validateGatewayReadyOrThrow(gw);

  const { overview, rawAccounts } = await fetchCallAccount({ forceRefresh: true });
  const rawTarget: SpoofWaveSipAccountRaw | undefined = rawAccounts.find(
    (acc) => acc.id === params.sipAccountId
  );

  if (!rawTarget) {
    throw new SpoofWaveApiError(
      404,
      "sip_account_not_found",
      `SIP account #${params.sipAccountId} is not owned by this account.`
    );
  }

  if (rawTarget.status !== 1) {
    throw new SpoofWaveApiError(
      400,
      "sip_account_inactive",
      `Selected SIP account #${params.sipAccountId} is inactive.`
    );
  }

  const targetUsername = rawTarget.username ?? rawTarget.name ?? `sip_${rawTarget.id}`;
  const effectiveCid =
    params.callerIdDigits ?? rawTarget.callerid ?? overview.callerId ?? null;
  const formattedCid = effectiveCid ? `+${effectiveCid}` : null;

  if (mode === "siperb") {
    let siperbSession;
    try {
      siperbSession = await provisionSiperbBrowserSession({
        callerDisplayName: params.callerDisplayName ?? formattedCid,
      });
    } catch (err) {
      if (err instanceof SiperbApiError) {
        throw new SpoofWaveApiError(err.status, err.code, err.message);
      }
      throw err;
    }

    const siperbCfg = getSiperbEnvConfig();
    let matchedConnection: WebRtcProvisionedSession["matchedConnection"] = null;
    if (params.destinationDigits) {
      const matched = await matchSiperbOutboundConnection({
        userId: siperbSession.userId,
        sessionToken: siperbSession.sessionToken,
        destinationDigits: params.destinationDigits,
        preferredConnectionName: siperbCfg.connectionName,
      });
      if (!matched) {
        throw new SpoofWaveApiError(
          422,
          "siperb_no_matching_connection",
          `No enabled Siperb outbound connection matched destination +${params.destinationDigits}. Verify "${siperbCfg.connectionName}" DialPattern and Enabled state in Siperb.`
        );
      }
      matchedConnection = {
        id: matched.id,
        name: matched.name,
        type: matched.type,
        server: matched.registrationServer,
        statusLabel: matched.statusLabel,
      };
    }

    const envIce = provisionWebRtcIceServers(`siperb_${rawTarget.id}`);
    const combinedIce: ProvisionedIceServer[] = [
      ...envIce,
      ...siperbSession.iceServers.map((item) => ({
        urls: item.urls,
        username: item.username,
        credential: item.credential,
      })),
    ];
    if (combinedIce.length === 0) {
      combinedIce.push({ urls: "stun:stun.l.google.com:19302" });
    }

    return {
      gatewayMode: "siperb",
      gatewayLabel: GATEWAY_LABELS.siperb,
      authStrategy: "siperb_proxy",
      wssUrl: siperbSession.wssUrl,
      sipDomain: siperbSession.sipDomain,
      sipRealm: siperbSession.sipDomain,
      username: siperbSession.sipUsername,
      password: siperbSession.sipPassword,
      expiresAt: null,
      sipAccountId: rawTarget.id,
      sipAccountUsername: targetUsername,
      callerIdDigits: effectiveCid,
      callerIdFormatted: formattedCid,
      callerDisplayName: siperbSession.profileName ?? params.callerDisplayName ?? null,
      contactName: siperbSession.sipContact,
      registerExtraHeaders: siperbSession.extraHeaders,
      extraHeaders: siperbSession.extraHeaders,
      matchedConnection,
      iceServers: combinedIce,
      iceGatheringTimeoutMs: getWebRtcIceTimeoutMs(),
      maxCallDurationSeconds: getWebRtcMaxCallDurationSeconds(),
    };
  }

  let sipUser: string;
  let sipPass: string;
  let expiresAt: number | null = null;
  let effectiveAuthStrategy = gw.authStrategy;

  if (mode === "spoofwave_wss") {
    if (rawTarget.mode !== "dynamic") {
      throw new SpoofWaveApiError(
        400,
        "static_ip_not_browser_compatible",
        "Static-IP SpoofWave accounts cannot register directly from a browser; use Siperb Hosted Proxy or a Self-Hosted Asterisk/FreeSWITCH gateway instead."
      );
    }
    if (!rawTarget.username || !rawTarget.password || rawTarget.password === "********") {
      throw new SpoofWaveApiError(
        422,
        "sip_credentials_unavailable",
        "SpoofWave did not return usable dynamic SIP credentials for direct WSS registration."
      );
    }
    sipUser = rawTarget.username;
    sipPass = rawTarget.password;
    effectiveAuthStrategy = "spoofwave_dynamic";
  } else {
    if (!gw.gatewayUsername) {
      throw new SpoofWaveApiError(
        501,
        "gateway_credentials_missing",
        "WEBRTC_SIP_USERNAME must be configured for self-hosted Asterisk/FreeSWITCH WebRTC calling."
      );
    }
    if (gw.ephemeralAuthSecret) {
      const minted = mintEphemeralSipCredentials({
        secret: gw.ephemeralAuthSecret,
        baseUsername: gw.gatewayUsername,
        sipAccountId: rawTarget.id,
      });
      sipUser = minted.username;
      sipPass = minted.password;
      expiresAt = minted.expiresAt;
      effectiveAuthStrategy = "ephemeral_hmac";
    } else if (gw.gatewayPassword) {
      sipUser = gw.gatewayUsername;
      sipPass = gw.gatewayPassword;
      effectiveAuthStrategy = "gateway_extension";
    } else {
      throw new SpoofWaveApiError(
        501,
        "gateway_credentials_missing",
        "Configure WEBRTC_SIP_PASSWORD or WEBRTC_AUTH_SHARED_SECRET for your self-hosted WebRTC gateway."
      );
    }
  }

  const extraHeaders: string[] = [
    `X-MyWave-SIP-Account: ${rawTarget.id}`,
    ...(formattedCid ? [`X-MyWave-CallerID: ${formattedCid}`] : []),
  ];

  return {
    gatewayMode: mode,
    gatewayLabel: GATEWAY_LABELS[mode],
    authStrategy: effectiveAuthStrategy,
    wssUrl: gw.wssUrl!,
    sipDomain: gw.sipDomain!,
    sipRealm: gw.sipRealm ?? gw.sipDomain!,
    username: sipUser,
    password: sipPass,
    expiresAt,
    sipAccountId: rawTarget.id,
    sipAccountUsername: targetUsername,
    callerIdDigits: effectiveCid,
    callerIdFormatted: formattedCid,
    callerDisplayName: params.callerDisplayName ?? null,
    extraHeaders,
    iceServers: provisionWebRtcIceServers(`sip${rawTarget.id}_${sipUser}`),
    iceGatheringTimeoutMs: getWebRtcIceTimeoutMs(),
    maxCallDurationSeconds: getWebRtcMaxCallDurationSeconds(),
  };
}

export function buildGatewayConfigTemplates(
  overview: SafeAccountOverview | null
): GatewayConfigTemplate[] {
  const trunk = getSpoofWaveSipTrunkConfig();
  const sampleAccount =
    overview?.sipAccounts.find((a) => a.mode === "dynamic" && a.status === 1) ??
    overview?.sipAccounts[0] ??
    null;
  const trunkUser = sampleAccount?.username ?? "YOUR_SPOOFWAVE_SIP_USERNAME";
  const trunkId = sampleAccount?.id ?? 3112;
  const sampleCid = sampleAccount?.callerId ?? overview?.callerId ?? "12025550123";
  const maxDurationMs = getWebRtcMaxCallDurationSeconds() * 1000;
  const trunkHostPort = `${trunk.domain}:${trunk.port}`;

  return [
    {
      gateway: "asterisk",
      title: "Asterisk 20+ (Optional Self-Hosted Fallback)",
      summary: `Only needed if bypassing Siperb Hosted Proxy. Terminates WSS (DTLS-SRTP + Opus) and bridges to ${trunkHostPort} (${trunk.transport}) using ulaw,alaw.`,
      files: [
        {
          filename: "http.conf",
          content: `[general]
enabled=yes
tlsenable=yes
tlsbindaddr=0.0.0.0:8089
tlscertfile=/etc/letsencrypt/live/pbx.example.com/fullchain.pem
tlsprivatekey=/etc/letsencrypt/live/pbx.example.com/privkey.pem`,
        },
        {
          filename: "pjsip.conf",
          content: `[transport-wss]
type=transport
protocol=wss
bind=0.0.0.0

[transport-udp]
type=transport
protocol=udp
bind=0.0.0.0:5060

; WebRTC browser peer configured in WEBRTC_SIP_USERNAME / WEBRTC_SIP_PASSWORD
[mywave-webrtc]
type=aor
max_contacts=5
remove_existing=yes

[mywave-webrtc]
type=auth
auth_type=userpass
username=mywave-webrtc
password=REPLACE_WITH_STRONG_GATEWAY_PASSWORD

[mywave-webrtc]
type=endpoint
context=mywave-outbound
disallow=all
allow=opus,ulaw,alaw
aors=mywave-webrtc
auth=mywave-webrtc
webrtc=yes
use_avpf=yes
media_encryption=dtls
dtls_auto_generate_cert=yes
ice_support=yes
media_use_received_transport=yes
rtcp_mux=yes
rewrite_contact=yes
rtp_symmetric=yes
force_rport=yes

; Outbound SIP trunk using your SpoofWave account #${trunkId} (${trunkHostPort} ${trunk.transport})
; Uses allow=ulaw,alaw (G.711) so Asterisk transcodes cleanly to/from browser Opus without paid codec_g729.
[spoofwave-trunk]
type=registration
transport=transport-udp
outbound_auth=spoofwave-auth
server_uri=sip:${trunkHostPort};transport=udp
client_uri=sip:${trunkUser}@${trunk.domain}
retry_interval=60

[spoofwave-auth]
type=auth
auth_type=userpass
username=${trunkUser}
password=REPLACE_WITH_SPOOFWAVE_SIP_PASSWORD

[spoofwave-trunk]
type=aor
contact=sip:${trunkHostPort};transport=udp

[spoofwave-trunk]
type=endpoint
transport=transport-udp
context=from-spoofwave
disallow=all
allow=ulaw,alaw
outbound_auth=spoofwave-auth
aors=spoofwave-trunk
from_user=${trunkUser}
from_domain=${trunk.domain}
rtp_symmetric=yes
force_rport=yes`,
        },
        {
          filename: "extensions.conf",
          content: `[mywave-outbound]
exten => _X.,1,NoOp(MyWave Outbound Call -> \${EXTEN})
 same => n,Set(CALLERID(num)=${sampleCid})
 same => n,Dial(PJSIP/\${EXTEN}@spoofwave-trunk,60,L(${maxDurationMs}))
 same => n,Hangup()`,
        },
      ],
    },
    {
      gateway: "freeswitch",
      title: "FreeSWITCH (Optional Self-Hosted Fallback)",
      summary: `Optional self-hosted fallback terminating WebRTC WSS on internal-wss and bridging to ${trunkHostPort} (${trunk.transport}).`,
      files: [
        {
          filename: "sip_profiles/internal-wss.xml (key params)",
          content: `<param name="wss-binding" value=":7443"/>
<param name="tls-cert-dir" value="/etc/freeswitch/tls"/>
<param name="apply-nat-acl" value="nat.auto"/>
<param name="aggressive-nat-detection" value="true"/>
<param name="inbound-codec-prefs" value="OPUS,PCMU,PCMA"/>
<param name="outbound-codec-prefs" value="OPUS,PCMU,PCMA"/>
<param name="ws-binding" value=""/>`,
        },
        {
          filename: "sip_profiles/external/spoofwave.xml",
          content: `<include>
  <gateway name="spoofwave_sip_${trunkId}">
    <param name="proxy" value="${trunkHostPort}"/>
    <param name="realm" value="${trunk.domain}"/>
    <param name="username" value="${trunkUser}"/>
    <param name="password" value="REPLACE_WITH_SPOOFWAVE_SIP_PASSWORD"/>
    <param name="register" value="true"/>
    <param name="register-transport" value="udp"/>
    <param name="caller-id-in-from" value="true"/>
    <param name="codec-prefs" value="PCMU,PCMA"/>
  </gateway>
</include>`,
        },
        {
          filename: "dialplan/default/mywave.xml",
          content: `<extension name="mywave_outbound">
  <condition field="destination_number" expression="^(\\d{7,15})$">
    <action application="set" data="effective_caller_id_number=${sampleCid}"/>
    <action application="sched_hangup" data="+${getWebRtcMaxCallDurationSeconds()} alloted_timeout"/>
    <action application="bridge" data="sofia/gateway/spoofwave_sip_${trunkId}/$1"/>
  </condition>
</extension>`,
        },
      ],
    },
  ];
}

async function withDnsTimeout<T>(promise: Promise<T>, fallback: T, ms = 2500): Promise<T> {
  return await Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

export async function inspectSipDomainDns(domain: string): Promise<SipDnsProbeResult> {
  const [resolvedIps, udpSrv, wssSrv] = await Promise.all([
    withDnsTimeout(dns.resolve4(domain), [] as string[]),
    withDnsTimeout(dns.resolveSrv(`_sip._udp.${domain}`), []),
    withDnsTimeout(dns.resolveSrv(`_sip._wss.${domain}`), []),
  ]);

  const hasSipUdpSrv = udpSrv.length > 0;
  const hasSipWssSrv = wssSrv.length > 0;

  const summary =
    resolvedIps.length > 0
      ? `${domain} resolves to IPv4 ${resolvedIps.join(", ")}. ${
          hasSipWssSrv
            ? "Publishes _sip._wss SRV."
            : "No _sip._wss SRV record published (confirms standard UDP/HTTPS host, not direct browser WSS)."
        }`
      : `DNS lookup for ${domain} returned no A records within timeout.`;

  return {
    domain,
    resolvedIps,
    hasSipUdpSrv,
    hasSipWssSrv,
    summary,
  };
}

export function buildWebRtcDiagnostics(params: {
  overview: SafeAccountOverview | null;
  providerError: string | null;
  dnsProbe?: SipDnsProbeResult;
  siperb?: SafeSiperbDiagnosticsReport | null;
}): WebRtcDiagnosticsReport {
  const gw = getWebRtcGatewayEnv();
  const envStatus = getEnvConfigStatus();
  const trunk = getSpoofWaveSipTrunkConfig();
  const iceSummary = buildSafeIceSummary();
  const siperb = params.siperb ?? null;
  const dnsProbe: SipDnsProbeResult = params.dnsProbe ?? {
    domain: trunk.domain,
    resolvedIps: [],
    hasSipUdpSrv: false,
    hasSipWssSrv: false,
    summary: `Configured SIP domain ${trunk.domain}:${trunk.port} (${trunk.transport}).`,
  };

  const missingProviderSpecs = [
    `Configured SpoofWave SIP server (${trunk.domain}:${trunk.port}) uses ${trunk.protocol}/${trunk.transport}, which browsers cannot open directly over UDP.`,
    "SpoofWave's docs.spoofwave.com/openapi.yaml publishes no native browser WSS gateway URL, registrar realm, or temporary WebRTC token API.",
    "SpoofWave publishes no DTLS-SRTP/ICE codec confirmation or STUN/TURN server specification (trunk defaults to g729, gsm, alaw, ulaw).",
    "Routing browser calls to SpoofWave without a VPS requires Siperb Hosted WebRTC Proxy (SIPERB_PAT + Siperb Script device + OutboundRegistration).",
  ];

  const sipAccounts = (params.overview?.sipAccounts ?? []).map((acc) => {
    const isDynamicActive = acc.mode === "dynamic" && acc.status === 1 && acc.hasPassword;
    return {
      id: acc.id,
      username: acc.username,
      mode: acc.mode,
      status: acc.status,
      statusLabel: acc.statusLabel,
      callerId: acc.callerId,
      codec: acc.codec,
      nat: acc.nat,
      hasPassword: acc.hasPassword,
      // Even active dynamic SpoofWave accounts lack documented direct WSS/WebRTC support
      directBrowserWebRtcCompatible: false,
      trunkGatewayCompatible: acc.status === 1 && (acc.mode === "static_ip" || isDynamicActive),
      compatibilityNote: isDynamicActive
        ? "Dynamic SIP trunk/softphone credentials present; requires SpoofWave WSS details OR a self-hosted Asterisk/FreeSWITCH WebRTC gateway."
        : acc.mode === "static_ip"
          ? "Static-IP SIP trunk; incompatible with direct browser registration — use an Asterisk/FreeSWITCH gateway with a fixed server IP."
          : "SIP account is inactive or missing credentials.",
    };
  });

  const checks: WebRtcDiagnosticCheck[] = [
    {
      id: "spoofwave_udp_trunk",
      label: "SpoofWave SIP Connectivity & DNS (UDP vs WebRTC)",
      envKey: "SPOOFWAVE_SIP_DOMAIN / PORT / TRANSPORT",
      status: trunk.transport === "WSS" ? "pass" : "warn",
      detail: `${trunk.provider} configured at ${trunk.domain}:${trunk.port} (${trunk.protocol}/${trunk.transport}). ${dnsProbe.summary}`,
    },
    {
      id: "browser_ws_flag",
      label: "Browser Calling Feature Gate",
      envKey: "ALLOW_BROWSER_SIP_WS",
      status: gw.allowBrowserCalling ? "pass" : "fail",
      detail: gw.allowBrowserCalling
        ? "ALLOW_BROWSER_SIP_WS=true enabled."
        : "Disabled (ALLOW_BROWSER_SIP_WS is not true). Browser dialing stays safely locked.",
    },
    {
      id: "wss_url",
      label: "SIP-over-WebSocket (WSS) URL",
      envKey:
        gw.mode === "siperb"
          ? "SIPERB_PAT / SIPERB_DEVICE_TOKEN"
          : "WEBRTC_SIP_WSS_URL / SPOOFWAVE_SIP_WSS_URL",
      status:
        gw.mode === "siperb"
          ? siperb?.wssUrlMasked
            ? "pass"
            : siperb?.apiReachable
              ? "warn"
              : "fail"
          : gw.wssUrl
            ? "pass"
            : "fail",
      detail:
        gw.mode === "siperb"
          ? siperb?.wssUrlMasked
            ? `Provisioned via Siperb Script device (${siperb.wssUrlMasked}${siperb.sipContactPresent ? ", static SipContact ready" : ""}).`
            : siperb?.apiReachable
              ? `Siperb API connected, but ${siperb.scriptDevicesCount} Script device(s) found — create a Script device in Siperb Admin Control Panel.`
              : siperb?.apiError ?? "Set SIPERB_PAT to retrieve Siperb WSS provisioning."
          : gw.rawWssInvalid
            ? "Invalid URL: only secure wss:// transport is permitted (plain ws:// is rejected)."
            : gw.wssUrl
              ? `Configured (${maskWssUrl(gw.wssUrl)}).`
              : "Missing: Set SIPERB_PAT (recommended, zero VPS) OR configure WEBRTC_SIP_WSS_URL / WEBRTC_SIP_DOMAIN.",
    },
    {
      id: "sip_domain",
      label: "SIP Domain / Siperb Outbound Connection",
      envKey:
        gw.mode === "siperb"
          ? "SIPERB_CONNECTION_NAME"
          : "WEBRTC_SIP_DOMAIN / WEBRTC_SIP_REALM",
      status:
        gw.mode === "siperb"
          ? siperb?.targetConnection
            ? siperb.targetConnection.enabled
              ? "pass"
              : "warn"
            : "fail"
          : gw.sipDomain
            ? "pass"
            : "fail",
      detail:
        gw.mode === "siperb"
          ? siperb?.targetConnection
            ? `Matched Siperb connection "${siperb.targetConnection.name}" (${siperb.targetConnection.type} -> ${siperb.targetConnection.registrationServer ?? trunk.domain}, SBC ${siperb.targetConnection.sbcHost ?? "eu-west-1"}, status: ${siperb.targetConnection.statusLabel}).`
            : `No matching Siperb connection ("${siperb?.preferredConnectionName ?? "webwave"}") returned yet.`
          : gw.rawDomainInvalid
            ? "Invalid SIP domain format."
            : gw.sipDomain
              ? `Configured (${gw.sipDomain}${gw.sipRealm && gw.sipRealm !== gw.sipDomain ? ` / realm ${gw.sipRealm}` : ""}).`
              : "Missing SIP registrar domain / realm.",
    },
    {
      id: "webrtc_auth",
      label: "WebRTC SIP Authentication",
      envKey:
        gw.mode === "siperb"
          ? "SIPERB_PAT (Server-side Session + SipJwt)"
          : "WEBRTC_SIP_USERNAME + (WEBRTC_SIP_PASSWORD | WEBRTC_AUTH_SHARED_SECRET)",
      status:
        gw.mode === "siperb"
          ? siperb?.apiReachable && siperb.scriptDevicesCount > 0
            ? "pass"
            : "fail"
          : gw.authStrategy === "ephemeral_hmac" || gw.authStrategy === "gateway_extension"
            ? "pass"
            : gw.mode === "spoofwave_wss"
              ? "warn"
              : "fail",
      detail:
        gw.mode === "siperb"
          ? siperb?.apiReachable
            ? `Siperb PAT authenticated on server (User ${siperb.userIdMasked}; SipJwt ${siperb.hasSipJwt ? "present" : "standard"}; PAT never sent to browser).`
            : siperb?.apiError ?? "Missing or unverified SIPERB_PAT."
          : gw.authStrategy === "ephemeral_hmac"
            ? "Ephemeral HMAC-SHA256 gateway tokens selected (WEBRTC_AUTH_SHARED_SECRET). Stock Asterisk pjsip.conf requires dynamic auth middleware to verify HMAC usernames; use WEBRTC_SIP_USERNAME + WEBRTC_SIP_PASSWORD with stock pjsip.conf."
            : gw.authStrategy === "gateway_extension"
              ? `Dedicated gateway extension credentials configured (${maskIdentifier(gw.gatewayUsername)}).`
              : gw.mode === "spoofwave_wss"
                ? "Direct SpoofWave dynamic SIP auth selected (requires SpoofWave WSS confirmation)."
                : "Missing gateway SIP credentials or SIPERB_PAT.",
    },
    {
      id: "ice_servers",
      label: "STUN / TURN ICE Servers",
      envKey: "WEBRTC_STUN_URLS / WEBRTC_TURN_URL",
      status:
        iceSummary.invalidEntriesCount > 0
          ? "warn"
          : iceSummary.stunConfigured && iceSummary.turnConfigured
            ? "pass"
            : iceSummary.stunConfigured
              ? "warn"
              : "warn",
      detail:
        iceSummary.iceServersCount === 0
          ? "No custom STUN/TURN configured (NAT/symmetric-firewall browsers will fail audio without STUN + TURN)."
          : `${iceSummary.iceServersCount} ICE server group(s) configured (${iceSummary.hosts.join(", ")}), TURN auth: ${iceSummary.turnAuthMode}.${iceSummary.invalidEntriesCount > 0 ? ` ${iceSummary.invalidEntriesCount} malformed entry ignored.` : ""}`,
    },
    {
      id: "spoofwave_account",
      label: "Owned SpoofWave SIP Account & Caller ID",
      status:
        sipAccounts.some((a) => a.trunkGatewayCompatible && Boolean(a.callerId))
          ? "pass"
          : sipAccounts.length > 0
            ? "warn"
            : "fail",
      detail:
        sipAccounts.length === 0
          ? params.providerError ?? "No owned SpoofWave SIP accounts loaded."
          : `${sipAccounts.length} owned SIP account(s); active Caller ID: ${params.overview?.callerId ? `+${params.overview.callerId}` : "unset"}.`,
    },
    {
      id: "account_balance",
      label: "SpoofWave PSTN Balance",
      status:
        params.overview && params.overview.balanceNumber > 0
          ? "pass"
          : params.overview
            ? "warn"
            : "warn",
      detail: params.overview
        ? params.overview.balanceNumber > 0
          ? `$${params.overview.balance} USD available for outbound PSTN legs.`
          : `$${params.overview.balance} USD balance — outbound PSTN calls over SpoofWave trunk will reject until funded.`
        : "Unable to read balance.",
    },
  ];

  const hasUsableSip = sipAccounts.some((a) => a.status === 1);
  const siperbReadyForReg =
    gw.mode !== "siperb" ||
    Boolean(siperb?.apiReachable && siperb.wssUrlMasked && siperb.sipContactPresent);
  const readyForRegistration = gw.ready && hasUsableSip && siperbReadyForReg;
  const readyForCalls =
    readyForRegistration &&
    (gw.mode !== "siperb" || Boolean(siperb?.targetConnection?.enabled)) &&
    sipAccounts.some((a) => a.status === 1 && Boolean(a.callerId || params.overview?.callerId));

  const usingSiperb = gw.mode === "siperb" || Boolean(siperb?.patConfigured);
  const hasActiveCallerId = sipAccounts.some(
    (a) => a.status === 1 && Boolean(a.callerId || params.overview?.callerId)
  );
  const balancePositive = Boolean(params.overview && params.overview.balanceNumber > 0);

  const readinessDimensions: DiagnosticReadinessDimension[] = [
    {
      id: "mywave_backend",
      label: "1. MyWave Backend Status",
      status: envStatus.readyForAuth && envStatus.readyForProvider ? "pass" : "warn",
      detail: envStatus.readyForAuth
        ? `Session auth active; SpoofWave API ${envStatus.readyForProvider ? "connected" : "missing SPOOFWAVE_API_KEY"}.`
        : "Missing MYWAVE_PASSWORD or strong SESSION_SECRET.",
    },
    {
      id: "siperb_api",
      label: "2. Siperb API Connectivity",
      status: siperb?.apiReachable
        ? "pass"
        : siperb?.patConfigured
          ? "fail"
          : "warn",
      detail: siperb?.apiReachable
        ? `Connected to api.siperb.com (${siperb.totalDevices} device(s), ${siperb.connectionsCount} connection(s)).`
        : siperb?.apiError ?? "SIPERB_PAT not configured yet.",
    },
    {
      id: "siperb_wss",
      label: "3. Siperb Browser WebRTC / WSS",
      status:
        gw.allowBrowserCalling && siperb?.wssUrlMasked && siperb.sipContactPresent
          ? "pass"
          : siperb?.apiReachable
            ? "warn"
            : "fail",
      detail:
        !gw.allowBrowserCalling
          ? "ALLOW_BROWSER_SIP_WS is not true."
          : siperb?.wssUrlMasked
            ? `WSS endpoint ${siperb.wssUrlMasked} provisioned from Script device (Run Browser Probe below to verify live REGISTER).`
            : gw.wssUrl
              ? `Non-Siperb WSS URL configured (${maskWssUrl(gw.wssUrl)}).`
              : "Missing Siperb Script device WSS provisioning (create a Script device in Siperb Admin Control Panel with RegistrationMode=Proxy).",
    },
    {
      id: "browser_mic",
      label: "4. Browser Microphone Permission",
      status: "client_check",
      detail: "Inspected directly inside the browser WebRTC probe panel.",
    },
    {
      id: "spoofwave_registration",
      label: "5. SpoofWave Registration Status",
      status:
        siperb?.targetConnection?.registered === true
          ? "pass"
          : siperb?.targetConnection
            ? "warn"
            : hasUsableSip
              ? "warn"
              : "fail",
      detail: siperb?.targetConnection
        ? `Connection "${siperb.targetConnection.name}" (${siperb.targetConnection.type} -> ${siperb.targetConnection.registrationServer ?? trunk.domain}:${siperb.targetConnection.registrationPort ?? trunk.port}): ${siperb.targetConnection.statusLabel}.`
        : `SpoofWave REST lists ${sipAccounts.length} SIP account(s); live SIP registration occurs between Siperb SBC (eu-west-1-sbc-1.siperb.com) and ${trunk.domain}:${trunk.port}.`,
    },
    {
      id: "outbound_routing",
      label: "6. Outbound Routing Readiness",
      status:
        readyForCalls && balancePositive
          ? "pass"
          : readyForRegistration && hasActiveCallerId
            ? "warn"
            : "fail",
      detail: !hasUsableSip
        ? "No active SpoofWave SIP account."
        : !hasActiveCallerId
          ? "Assign an authorized Caller ID to your SpoofWave SIP account."
          : !balancePositive
            ? `Caller ID ready, but SpoofWave balance is $${params.overview?.balance ?? "0.0000"} USD (paid PSTN calls require funds).`
            : siperb?.targetConnection?.enabled
              ? `Connection "${siperb.targetConnection.name}" (${siperb.targetConnection.dialPattern ?? "Catch All"}) + Caller ID + SpoofWave balance ready.`
              : "Verify Siperb outbound connection DialPattern and WSS gateway readiness.",
    },
    {
      id: "media_audio",
      label: "7. Media / Audio Readiness",
      status:
        iceSummary.stunConfigured || gw.mode === "siperb" ? "pass" : "warn",
      detail:
        gw.mode === "siperb"
          ? "Browser DTLS-SRTP + Opus bridged by Siperb Proxy to SpoofWave G.711 (ulaw/alaw) / G.729; run live ICE & Mic probe below."
          : "Verify DTLS-SRTP, codecs, and STUN/TURN ICE candidate gathering in browser probe.",
    },
    {
      id: "actual_call_test",
      label: "8. Actual Call Test Result",
      status: "warn",
      detail:
        "Not Verified — SIP/WSS registration alone never guarantees two-way PSTN audio. Place a real test call to an owned number on /calling to verify.",
    },
  ];

  const troubleshootingSteps: string[] = [
    `Hosted gateway path (Zero VPS): Create a Script device (Platform=script, RegistrationMode=Proxy) in Siperb Admin Panel alongside your existing "webwave" OutboundRegistration (${trunk.domain}:${trunk.port} / UDP), then set SIPERB_PAT and ALLOW_BROWSER_SIP_WS=true.`,
    "Even when Siperb Connection \"webwave\" shows Registered to sip.spoofwave.com, browser calls require a Script device so MyWave can fetch SipWssServer, SipUsername, SipPassword, SipContact, and SipJwt server-side.",
    "Always use TLS wss:// and HTTPS (Vercel provides https://<app>.vercel.app automatically for microphone getUserMedia access).",
    "Configure WEBRTC_TURN_URL (+ WEBRTC_TURN_SECRET) if callers sit behind strict symmetric corporate/mobile NATs that block direct STUN media.",
    "Confirm SpoofWave balance > $0.00 USD before testing paid PSTN calls; SIP registration alone does not confirm call routing or two-way audio.",
    "Never commit .env.local or expose SIPERB_PAT, SPOOFWAVE_API_KEY, SPOOFWAVE_SIP_USERNAME, or SPOOFWAVE_SIP_PASSWORD in NEXT_PUBLIC_* variables or GitHub.",
  ];

  const distinctCodecs = Array.from(
    new Set(
      sipAccounts
        .flatMap((acc) => (acc.codec ? acc.codec.split(",") : []))
        .map((c) => c.trim())
        .filter(Boolean)
    )
  );

  return {
    generatedAt: new Date().toISOString(),
    directSpoofWaveSupported: false,
    directSpoofWaveSummary:
      gw.mode === "siperb" && siperb?.configured
        ? `SpoofWave uses ${trunk.protocol}/${trunk.transport} (${trunk.domain}:${trunk.port}), bridged via Siperb Hosted WebRTC Proxy ("${siperb.targetConnection?.name ?? "webwave"}"). Complete a live WSS + real call test before marking calling operational.`
        : `SpoofWave is configured for standard ${trunk.protocol}/${trunk.transport} (${trunk.domain}:${trunk.port}), which cannot be dialed directly from browser WebRTC. Use Siperb Hosted WebRTC Proxy (SIPERB_PAT + Script device, zero VPS) OR a hosted Asterisk/FreeSWITCH gateway.`,
    missingProviderSpecs,
    gatewayMode: gw.mode,
    gatewayLabel: GATEWAY_LABELS[gw.mode],
    authStrategy: gw.authStrategy,
    readyForRegistration,
    readyForCalls,
    wssHostMasked: siperb?.wssUrlMasked ?? maskWssUrl(gw.wssUrl),
    sipDomain: gw.sipDomain,
    sipRealm: gw.sipRealm,
    gatewayUsernameMasked: siperb?.userIdMasked ?? maskIdentifier(gw.gatewayUsername),
    siperb,
    spoofwaveTrunk: trunk,
    authStatus: {
      dashboardSession: "active",
      spoofwaveApiAuth: params.overview?.authMode ?? (envStatus.spoofwaveApiKeyConfigured ? "bearer_api_key" : "unconfigured"),
      spoofwaveSipCredsConfigured: trunk.usernameConfigured && trunk.passwordConfigured,
      webrtcGatewayAuth: gw.authStrategy,
    },
    mediaRequirements: {
      browserRequired: ["WSS (TLS WebSocket)", "ICE (STUN/TURN)", "DTLS-SRTP (UDP/TCP)", "Opus / PCMU / PCMA"],
      spoofwaveTrunkFlags:
        distinctCodecs.length > 0 ? distinctCodecs : ["g729", "gsm", "alaw", "ulaw", "force_rport", "comedia"],
      transcodingRequired: true,
      codecMatchNote:
        "SpoofWave trunk lists g729,gsm,alaw,ulaw. Siperb Proxy (or Asterisk/FreeSWITCH allow=ulaw,alaw) transcodes browser Opus to G.711 PCMU/PCMA for SpoofWave.",
    },
    dnsProbe,
    readinessDimensions,
    gatewayArchitecture: {
      gatewayFreePossible: false,
      providerKind: usingSiperb ? "siperb" : "self_hosted",
      diagramLines: usingSiperb
        ? [
            "Browser (MyWave /calling · SIP.js + WebRTC Audio)",
            "   │  WSS + DTLS-SRTP + SipContact + X-Siperb-Sid / X-Siperb-Uid / SipJwt",
            "   ▼",
            `Siperb Hosted SBC & Proxy (${siperb?.targetConnection?.sbcHost ?? "eu-west-1-sbc-1.siperb.com"})`,
            `   │  Connection "${siperb?.targetConnection?.name ?? "webwave"}" (${siperb?.targetConnection?.type ?? "OutboundRegistration"} · ${trunk.transport} ${trunk.port})`,
            "   ▼",
            `SpoofWave SIP Server (${trunk.domain}:${trunk.port} · ${trunk.transport}) → Telephone Network (PSTN)`,
          ]
        : [
            "Browser (SIP.js + WebRTC Audio)",
            "   │  WSS (TLS TCP :8089/:7443) + DTLS-SRTP + ICE (Opus/PCMU)",
            "   ▼",
            "Siperb Hosted Proxy (Zero VPS) OR Asterisk / FreeSWITCH WebRTC Gateway",
            "   │  Standard SIP/UDP (:5060) + RTP (ulaw/alaw)",
            "   ▼",
            `SpoofWave SIP Trunk (${trunk.domain}:${trunk.port} · UDP) → Telephone Network (PSTN)`,
          ],
      minimumHostRequirements: usingSiperb
        ? [
            "Zero VPS required — Siperb Hosted SBC handles WSS, media transcoding, and UDP SIP trunk registration.",
            "Siperb Personal Access Token (SIPERB_PAT) stored in Vercel Server Env Variables.",
            "Siperb Script Device (Platform=script, RegistrationMode=Proxy) + OutboundRegistration \"webwave\" -> sip.spoofwave.com:5060.",
          ]
        : [
            "Recommended Zero-VPS Option: Configure SIPERB_PAT + Siperb Script Device (uses existing \"webwave\" SBC connection).",
            "Self-Hosted Alternative only if skipping Siperb: Linux VM (1 vCPU, 1 GB RAM, static IPv4 + TLS cert) running Asterisk 20+ / FreeSWITCH + Coturn.",
          ],
      requiredPorts: usingSiperb
        ? [
            "No custom server firewall ports to manage (Siperb SBC hosts WSS & UDP 5060)",
            "Caller Browser -> Siperb SBC: outbound HTTPS/WSS (TCP 443 / WSS port provisioned by Siperb)",
            "Caller Browser ICE/Media -> WebRTC UDP or TURN fallback",
          ]
        : [
            "8089/tcp (Asterisk WSS) or 7443/tcp (FreeSWITCH WSS) — inbound TLS from caller browsers",
            "3478/udp+tcp & 5349/tcp — Coturn STUN/TURN relay for mobile/corporate NATs",
            "10000-20000/udp — RTP/SRTP media range on the gateway host",
            `5060/udp — Bidirectional SIP signaling with ${trunk.domain}`,
          ],
      questionsForSpoofWave: [
        `Confirm whether sip.spoofwave.com:5060 accepts SIP REGISTER / INVITE from Siperb SBC (${siperb?.targetConnection?.sbcHost ?? "eu-west-1-sbc-1.siperb.com"}) for two-way audio and PSTN calls.`,
        "Confirm exact SIP Digest username/password (or IP whitelist rules if using static_ip) configured on Siperb OutboundRegistration \"webwave\".",
        "Ensure SpoofWave balance is funded above $0.00 USD before placing live outbound PSTN calls.",
      ],
    },
    troubleshootingSteps,
    iceSummary,
    accountBalanceUsd: params.overview?.balance ?? null,
    accountZeroBalance: Boolean(params.overview && params.overview.balanceNumber <= 0),
    sipAccounts,
    checks,
    gatewayTemplates: buildGatewayConfigTemplates(params.overview),
    providerError: params.providerError,
  };
}
