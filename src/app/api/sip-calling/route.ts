import { cookies } from "next/headers";
import {
  guardProtectedRoute,
  handleRouteError,
  jsonNoStore,
} from "@/lib/api-response";
import {
  CALLER_IDS_COOKIE_NAME,
  isCallerIdPermittedForSipAccount,
  mergeCallerIdInventory,
  resolveAutoCallerIdForSipAccount,
  verifySavedCallerIdsToken,
} from "@/lib/caller-id-store";
import {
  getAuthorizedCallerIdsFromEnv,
  getEnvConfigStatus,
  getSessionSecret,
  getSipWssConfig,
  getWebRtcGatewayEnv,
} from "@/lib/env";
import { safeLog } from "@/lib/logger";
import {
  buildAuthorizedCallerIdPool,
  fetchCallAccount,
} from "@/lib/spoofwave/client";
import { validateE164Digits, validatePositiveInt } from "@/lib/validation";
import { provisionWebRtcGatewaySession } from "@/lib/webrtc/gateway-adapter";
import { buildSafeIceSummary } from "@/lib/webrtc/ice";

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, { rateLimitKey: "sip-calling" });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";

  const wss = getSipWssConfig();
  const gw = getWebRtcGatewayEnv();
  const iceSummary = buildSafeIceSummary();
  const envStatus = getEnvConfigStatus();
  const secret = getSessionSecret();
  const cookieStore = await cookies();
  const savedRecords = verifySavedCallerIdsToken(
    cookieStore.get(CALLER_IDS_COOKIE_NAME)?.value,
    secret
  );
  const envAllowlist = getAuthorizedCallerIdsFromEnv();

  const webrtcMeta = {
    gatewayMode: gw.mode,
    authStrategy: gw.authStrategy,
    sipRealm: gw.sipRealm,
    iceSummary,
  };

  if (!envStatus.readyForProvider) {
    const callerIds = mergeCallerIdInventory({
      savedRecords,
      overview: null,
      envAllowlist,
    });
    return jsonNoStore({
      success: true,
      providerConfigured: false,
      wssConfigured: wss.enabled,
      wssHostConfigured: Boolean(wss.wssUrl),
      sipDomainConfigured: Boolean(wss.sipDomain),
      webrtc: webrtcMeta,
      account: null,
      authorizedCallerIds: [],
      callerIds,
      activeCallerId: null,
      providerGap: {
        title: "SIP-over-WebSocket Gateway Not Documented by SpoofWave",
        description:
          "SpoofWave's API returns standard dynamic SIP trunk credentials (no WSS gateway URL, SIP registrar realm, STUN/TURN, or WebRTC token endpoint in docs.spoofwave.com). Configure a SpoofWave WSS endpoint or an independently hosted Asterisk/FreeSWITCH WebRTC gateway to enable live browser calling.",
      },
    });
  }

  try {
    const { overview } = await fetchCallAccount({ forceRefresh });
    const authorizedCallerIds = buildAuthorizedCallerIdPool(overview);
    const callerIds = mergeCallerIdInventory({
      savedRecords,
      overview,
      envAllowlist,
    });
    const primarySip =
      overview.sipAccounts.find((a) => a.mode === "dynamic" && a.status === 1) ??
      overview.sipAccounts.find((a) => a.mode === "dynamic") ??
      overview.sipAccounts[0] ??
      null;
    const activeCallerId = resolveAutoCallerIdForSipAccount({
      inventory: callerIds,
      sipAccount: primarySip,
      accountCallerId: overview.callerId,
    });

    return jsonNoStore({
      success: true,
      providerConfigured: true,
      wssConfigured: wss.enabled,
      wssHostConfigured: Boolean(wss.wssUrl),
      sipDomainConfigured: Boolean(wss.sipDomain),
      webrtc: webrtcMeta,
      account: overview,
      authorizedCallerIds,
      callerIds,
      activeCallerId,
      providerGap: wss.enabled
        ? null
        : {
            title: "Direct SpoofWave Browser WebRTC Unsupported Without Gateway Config",
            description:
              "Live SpoofWave account metadata exposes standard trunk parameters (g729/alaw/ulaw, force_rport/comedia) with no documented WSS URL, registrar domain, or WebRTC ICE/token config. Connect an Asterisk/FreeSWITCH WebRTC gateway or set SPOOFWAVE_SIP_WSS_URL + SPOOFWAVE_SIP_DOMAIN + ALLOW_BROWSER_SIP_WS=true.",
          },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  const guard = await guardProtectedRoute(request, {
    requireCsrf: true,
    rateLimitKey: "sip-calling-session",
    rateLimitMax: 20,
  });
  if (!guard.ok) return guard.response;

  let body: {
    action?: unknown;
    sip_account_id?: unknown;
    caller_id?: unknown;
  };
  try {
    body = (await request.json()) as {
      action?: unknown;
      sip_account_id?: unknown;
      caller_id?: unknown;
    };
  } catch {
    return jsonNoStore(
      { success: false, error: "invalid_json", message: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const action =
    body.action === "provision_registration"
      ? "provision_registration"
      : "provision_call";

  const sipCheck = validatePositiveInt(body.sip_account_id, "sip_account_id");
  if (!sipCheck.valid || !sipCheck.value) {
    return jsonNoStore(
      {
        success: false,
        error: "invalid_sip_account_id",
        message: sipCheck.error ?? "Invalid sip_account_id.",
      },
      { status: 400 }
    );
  }

  const secret = getSessionSecret();
  const cookieStore = await cookies();
  const savedRecords = verifySavedCallerIdsToken(
    cookieStore.get(CALLER_IDS_COOKIE_NAME)?.value,
    secret
  );

  let overview = null;
  if (getEnvConfigStatus().readyForProvider) {
    try {
      const accountData = await fetchCallAccount({ forceRefresh: true });
      overview = accountData.overview;
    } catch (err) {
      return handleRouteError(err);
    }
  }

  const inventory = mergeCallerIdInventory({
    savedRecords,
    overview,
    envAllowlist: getAuthorizedCallerIdsFromEnv(),
  });
  const targetSip =
    overview?.sipAccounts.find((a) => a.id === sipCheck.value) ?? null;

  if (action === "provision_registration") {
    const autoCaller = resolveAutoCallerIdForSipAccount({
      inventory,
      sipAccount: targetSip,
      accountCallerId: overview?.callerId ?? null,
    });
    try {
      const sessionConfig = await provisionWebRtcGatewaySession({
        sipAccountId: sipCheck.value,
        callerIdDigits: autoCaller?.digits ?? null,
        callerDisplayName: autoCaller?.label ?? null,
      });
      safeLog("info", "sip_ws_registration_session_provisioned", {
        sipAccountId: sipCheck.value,
        gatewayMode: sessionConfig.gatewayMode,
      });
      return jsonNoStore({
        success: true,
        session: sessionConfig,
      });
    } catch (err) {
      return handleRouteError(err);
    }
  }

  const callerCheck = validateE164Digits(body.caller_id);
  if (!callerCheck.valid || !callerCheck.digits) {
    return jsonNoStore(
      {
        success: false,
        error: "unverified_caller_id_required",
        message:
          "Select your provider-permitted SIP Caller ID before initiating an outgoing call.",
      },
      { status: 403 }
    );
  }

  const selectedEntry = inventory.find((item) => item.digits === callerCheck.digits);

  if (!selectedEntry || !selectedEntry.eligibleForOutboundCall) {
    safeLog("warn", "outbound_call_blocked_unverified_caller_id", {
      sipAccountId: sipCheck.value,
      authorized: Boolean(selectedEntry?.authorized),
      providerAssigned: Boolean(selectedEntry?.providerAssigned),
      spoofwaveVerified: Boolean(selectedEntry?.spoofwaveVerified),
    });
    return jsonNoStore(
      {
        success: false,
        error: "unverified_or_unauthorized_caller_id",
        message:
          "Outgoing call blocked: no active provider-assigned Caller ID matched this number on your SIP account. Assign the Caller ID via Manage Caller IDs first.",
      },
      { status: 403 }
    );
  }

  if (
    overview &&
    !isCallerIdPermittedForSipAccount(selectedEntry, targetSip, overview.callerId)
  ) {
    safeLog("warn", "outbound_call_blocked_caller_id_not_permitted_for_sip", {
      sipAccountId: sipCheck.value,
    });
    return jsonNoStore(
      {
        success: false,
        error: "caller_id_not_permitted_for_sip",
        message:
          "Outgoing call blocked: SpoofWave has not assigned this Caller ID to the selected SIP account. Assign it in Manage Caller IDs -> Set as Default first.",
      },
      { status: 403 }
    );
  }

  try {
    const sessionConfig = await provisionWebRtcGatewaySession({
      sipAccountId: sipCheck.value,
      callerIdDigits: selectedEntry.digits,
      callerDisplayName: selectedEntry.label,
    });
    safeLog("info", "sip_ws_session_provisioned", {
      sipAccountId: sipCheck.value,
      gatewayMode: sessionConfig.gatewayMode,
    });
    return jsonNoStore({
      success: true,
      session: sessionConfig,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
