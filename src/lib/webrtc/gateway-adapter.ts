import crypto from "node:crypto";
import {
  getWebRtcGatewayEnv,
  type WebRtcAuthStrategy,
  type WebRtcGatewayEnvConfig,
  type WebRtcGatewayMode,
} from "@/lib/env";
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
  extraHeaders: string[];
  iceServers: ProvisionedIceServer[];
  iceGatheringTimeoutMs: number;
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
      "Browser WebRTC calling is disabled. Set ALLOW_BROWSER_SIP_WS=true along with valid WSS gateway, SIP domain, and gateway/provider credentials."
    );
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
      "WebRTC SIP gateway URL and SIP domain are not configured. Visit Diagnostics (/diagnostics) for setup instructions."
    );
  }
  return gw.mode;
}

/**
 * Provisions WebRTC SIP.js session parameters on the server for either a SpoofWave
 * WSS endpoint (when officially configured) or an independently hosted Asterisk / FreeSWITCH gateway.
 */
export async function provisionWebRtcGatewaySession(params: {
  sipAccountId: number;
  callerIdDigits?: string | null;
  callerDisplayName?: string | null;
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
  let sipUser: string;
  let sipPass: string;
  let expiresAt: number | null = null;
  let effectiveAuthStrategy = gw.authStrategy;

  if (mode === "spoofwave_wss") {
    if (rawTarget.mode !== "dynamic") {
      throw new SpoofWaveApiError(
        400,
        "static_ip_not_browser_compatible",
        "Static-IP SpoofWave accounts cannot register directly from a browser; use a Self-Hosted Asterisk/FreeSWITCH gateway instead."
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
    // Self-hosted Asterisk or FreeSWITCH WebRTC gateway: keeps SpoofWave trunk secret off the browser!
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

  const effectiveCid =
    params.callerIdDigits ?? rawTarget.callerid ?? overview.callerId ?? null;
  const formattedCid = effectiveCid ? `+${effectiveCid}` : null;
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
  };
}

export function buildGatewayConfigTemplates(
  overview: SafeAccountOverview | null
): GatewayConfigTemplate[] {
  const sampleAccount =
    overview?.sipAccounts.find((a) => a.mode === "dynamic" && a.status === 1) ??
    overview?.sipAccounts[0] ??
    null;
  const trunkUser = sampleAccount?.username ?? "YOUR_SPOOFWAVE_SIP_USERNAME";
  const trunkId = sampleAccount?.id ?? 3112;
  const sampleCid = sampleAccount?.callerId ?? overview?.callerId ?? "12025550123";

  return [
    {
      gateway: "asterisk",
      title: "Asterisk 20+ (PJSIP + WebRTC WSS Gateway)",
      summary:
        "Hosts a TLS WebSocket endpoint for MyWave browser SIP.js clients (DTLS-SRTP + ICE) and bridges outbound calls to SpoofWave over your authorized SIP trunk.",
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

; Outbound SIP trunk using your SpoofWave account #${trunkId}
; Obtain the SIP registrar hostname from SpoofWave support/portal.
[spoofwave-trunk]
type=registration
transport=transport-udp
outbound_auth=spoofwave-auth
server_uri=sip:SPOOFWAVE_SIP_REGISTRAR
client_uri=sip:${trunkUser}@SPOOFWAVE_SIP_REGISTRAR
retry_interval=60

[spoofwave-auth]
type=auth
auth_type=userpass
username=${trunkUser}
password=REPLACE_WITH_SPOOFWAVE_SIP_PASSWORD

[spoofwave-trunk]
type=aor
contact=sip:SPOOFWAVE_SIP_REGISTRAR

[spoofwave-trunk]
type=endpoint
transport=transport-udp
context=from-spoofwave
disallow=all
allow=ulaw,alaw,g729
outbound_auth=spoofwave-auth
aors=spoofwave-trunk
from_user=${trunkUser}
from_domain=SPOOFWAVE_SIP_REGISTRAR
rtp_symmetric=yes
force_rport=yes`,
        },
        {
          filename: "extensions.conf",
          content: `[mywave-outbound]
; Matches international E.164 digits passed by SIP.js INVITE
exten => _X.,1,NoOp(MyWave Outbound Call -> \${EXTEN})
 same => n,Set(CALLERID(num)=${sampleCid})
 same => n,Dial(PJSIP/\${EXTEN}@spoofwave-trunk,60)
 same => n,Hangup()`,
        },
      ],
    },
    {
      gateway: "freeswitch",
      title: "FreeSWITCH (Sofia WSS + SpoofWave SIP Trunk)",
      summary:
        "Terminates WebRTC ICE/DTLS-SRTP/WSS sessions from browsers on internal-wss profile and routes authorized E.164 calls to SpoofWave external gateway.",
      files: [
        {
          filename: "sip_profiles/internal-wss.xml (key params)",
          content: `<param name="wss-binding" value=":7443"/>
<param name="tls-cert-dir" value="/etc/freeswitch/tls"/>
<param name="apply-nat-acl" value="nat.auto"/>
<param name="aggressive-nat-detection" value="true"/>
<param name="ws-binding" value=""/> <!-- Keep plain ws:// disabled -->`,
        },
        {
          filename: "sip_profiles/external/spoofwave.xml",
          content: `<include>
  <gateway name="spoofwave_sip_${trunkId}">
    <param name="proxy" value="SPOOFWAVE_SIP_REGISTRAR"/>
    <param name="username" value="${trunkUser}"/>
    <param name="password" value="REPLACE_WITH_SPOOFWAVE_SIP_PASSWORD"/>
    <param name="register" value="true"/>
    <param name="caller-id-in-from" value="true"/>
  </gateway>
</include>`,
        },
        {
          filename: "dialplan/default/mywave.xml",
          content: `<extension name="mywave_outbound">
  <condition field="destination_number" expression="^(\\d{7,15})$">
    <action application="set" data="effective_caller_id_number=${sampleCid}"/>
    <action application="bridge" data="sofia/gateway/spoofwave_sip_${trunkId}/$1"/>
  </condition>
</extension>`,
        },
      ],
    },
  ];
}

export function buildWebRtcDiagnostics(params: {
  overview: SafeAccountOverview | null;
  providerError: string | null;
}): WebRtcDiagnosticsReport {
  const gw = getWebRtcGatewayEnv();
  const iceSummary = buildSafeIceSummary();

  const missingProviderSpecs = [
    "SIP-over-WebSocket (wss://) gateway URL is not published in docs.spoofwave.com/openapi.yaml.",
    "SIP registrar hostname / realm is absent from POST /api/call and public OpenAPI docs.",
    "Live SIP peer returns standard softphone/trunk flags (codec: g729,gsm,alaw,ulaw; nat: force_rport,comedia) with no WebRTC DTLS-SRTP/ICE/AVPF confirmation.",
    "No STUN/TURN configuration or temporary browser WebRTC token API is documented.",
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
      envKey: "WEBRTC_SIP_WSS_URL / SPOOFWAVE_SIP_WSS_URL",
      status: gw.wssUrl ? "pass" : gw.rawWssInvalid ? "fail" : "fail",
      detail: gw.rawWssInvalid
        ? "Invalid URL: only secure wss:// transport is permitted (plain ws:// is rejected)."
        : gw.wssUrl
          ? `Configured (${maskWssUrl(gw.wssUrl)}).`
          : "Missing: SpoofWave does not publish a WSS endpoint; configure your SpoofWave WSS URL (if provided by support) or self-hosted Asterisk/FreeSWITCH WSS URL.",
    },
    {
      id: "sip_domain",
      label: "SIP Domain / Realm",
      envKey: "WEBRTC_SIP_DOMAIN / WEBRTC_SIP_REALM",
      status: gw.sipDomain ? "pass" : gw.rawDomainInvalid ? "fail" : "fail",
      detail: gw.rawDomainInvalid
        ? "Invalid SIP domain format."
        : gw.sipDomain
          ? `Configured (${gw.sipDomain}${gw.sipRealm && gw.sipRealm !== gw.sipDomain ? ` / realm ${gw.sipRealm}` : ""}).`
          : "Missing SIP registrar domain / realm.",
    },
    {
      id: "webrtc_auth",
      label: "WebRTC SIP Authentication",
      envKey: "WEBRTC_SIP_USERNAME + (WEBRTC_SIP_PASSWORD | WEBRTC_AUTH_SHARED_SECRET)",
      status:
        gw.authStrategy === "ephemeral_hmac" || gw.authStrategy === "gateway_extension"
          ? "pass"
          : gw.mode === "spoofwave_wss"
            ? "warn"
            : "fail",
      detail:
        gw.authStrategy === "ephemeral_hmac"
          ? "Ephemeral HMAC-SHA256 gateway tokens configured."
          : gw.authStrategy === "gateway_extension"
            ? `Dedicated gateway extension credentials configured (${maskIdentifier(gw.gatewayUsername)}).`
            : gw.mode === "spoofwave_wss"
              ? "Direct SpoofWave dynamic SIP auth selected (requires SpoofWave WSS + WebRTC compatibility confirmation)."
              : "Missing gateway SIP username/password or ephemeral auth secret.",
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
  const readyForRegistration = gw.ready && hasUsableSip;
  const readyForCalls =
    readyForRegistration &&
    sipAccounts.some((a) => a.status === 1 && Boolean(a.callerId || params.overview?.callerId));

  return {
    generatedAt: new Date().toISOString(),
    directSpoofWaveSupported: false,
    directSpoofWaveSummary:
      "Your SpoofWave SIP account returns dynamic SIP trunk/softphone credentials (g729,gsm,alaw,ulaw; force_rport,comedia), NOT WebRTC connection endpoints. Direct browser calling cannot authenticate to SpoofWave until SpoofWave provides a WSS URL, SIP realm, ICE/WebRTC support, or you connect MyWave to an independently hosted Asterisk/FreeSWITCH WebRTC gateway.",
    missingProviderSpecs,
    gatewayMode: gw.mode,
    gatewayLabel: GATEWAY_LABELS[gw.mode],
    authStrategy: gw.authStrategy,
    readyForRegistration,
    readyForCalls,
    wssHostMasked: maskWssUrl(gw.wssUrl),
    sipDomain: gw.sipDomain,
    sipRealm: gw.sipRealm,
    gatewayUsernameMasked: maskIdentifier(gw.gatewayUsername),
    iceSummary,
    accountBalanceUsd: params.overview?.balance ?? null,
    accountZeroBalance: Boolean(params.overview && params.overview.balanceNumber <= 0),
    sipAccounts,
    checks,
    gatewayTemplates: buildGatewayConfigTemplates(params.overview),
    providerError: params.providerError,
  };
}
