import { getSiperbEnvConfig } from "@/lib/env";
import { safeLog } from "@/lib/logger";
import type {
  ProvisionedSiperbBrowserSession,
  SafeSiperbConnectionSummary,
  SafeSiperbDeviceSummary,
  SafeSiperbDiagnosticsReport,
  SiperbConnectionRaw,
  SiperbDeviceRaw,
  SiperbLoginResponse,
} from "./types";

const SIPERB_API_BASE = "https://api.siperb.com";
const SESSION_CACHE_TTL_MS = 10 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

export class SiperbApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "SiperbApiError";
    this.status = status;
    this.code = code;
  }
}

let cachedLogin: {
  patFingerprint: string;
  session: SiperbLoginResponse;
  expiresAt: number;
} | null = null;

export function clearSiperbCache(): void {
  cachedLogin = null;
}

function maskId(val: string | null | undefined): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (trimmed.length <= 4) return "****";
  return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
}

async function fetchSiperbJson<T>(
  path: string,
  init: RequestInit
): Promise<{ status: number; data: T }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${SIPERB_API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
    });

    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? (JSON.parse(text) as unknown) : null;
    } catch {
      parsed = { message: text.slice(0, 200) };
    }

    if (!response.ok) {
      const msg =
        parsed &&
        typeof parsed === "object" &&
        "message" in parsed &&
        typeof (parsed as { message?: unknown }).message === "string"
          ? (parsed as { message: string }).message
          : `Siperb API returned HTTP ${response.status}.`;
      safeLog("warn", "siperb_api_error", {
        path: path.split("?")[0],
        status: response.status,
        message: msg,
      });
      throw new SiperbApiError(
        response.status,
        response.status === 401 || response.status === 403
          ? "siperb_auth_error"
          : "siperb_api_error",
        msg
      );
    }

    return { status: response.status, data: parsed as T };
  } catch (err) {
    if (err instanceof SiperbApiError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new SiperbApiError(504, "siperb_timeout", "Siperb API request timed out.");
    }
    throw new SiperbApiError(502, "siperb_unreachable", "Could not reach api.siperb.com.");
  } finally {
    clearTimeout(timer);
  }
}

export async function loginSiperbWithPat(options?: {
  forceRefresh?: boolean;
}): Promise<SiperbLoginResponse> {
  const cfg = getSiperbEnvConfig();
  if (!cfg.pat) {
    throw new SiperbApiError(
      503,
      "siperb_not_configured",
      "SIPERB_PAT is not configured on the server."
    );
  }

  const fingerprint = `${cfg.pat.slice(0, 4)}:${cfg.pat.length}`;
  if (
    !options?.forceRefresh &&
    cachedLogin &&
    cachedLogin.patFingerprint === fingerprint &&
    Date.now() < cachedLogin.expiresAt
  ) {
    return cachedLogin.session;
  }

  const { data } = await fetchSiperbJson<Partial<SiperbLoginResponse>>("/Login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cfg.pat}`,
    },
  });

  if (!data?.UserId || !data?.SessionToken) {
    throw new SiperbApiError(
      502,
      "siperb_invalid_login_response",
      "Siperb /Login response did not contain UserId and SessionToken."
    );
  }

  const session: SiperbLoginResponse = {
    UserId: data.UserId,
    SessionToken: data.SessionToken,
  };
  cachedLogin = {
    patFingerprint: fingerprint,
    session,
    expiresAt: Date.now() + SESSION_CACHE_TTL_MS,
  };
  return session;
}

export async function listSiperbDevices(
  session: SiperbLoginResponse
): Promise<SiperbDeviceRaw[]> {
  const { data } = await fetchSiperbJson<unknown>(
    `/Users/${encodeURIComponent(session.UserId)}/Devices`,
    {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": session.SessionToken,
      },
    }
  );
  return Array.isArray(data) ? (data as SiperbDeviceRaw[]) : [];
}

function getDeviceTokenFromRaw(dev: SiperbDeviceRaw): string | null {
  const cand = dev.ProvisionToken ?? dev.DeviceToken ?? dev.DeviceId ?? dev.Id;
  return typeof cand === "string" && cand.trim().length > 0 ? cand.trim() : null;
}

export function sanitizeSiperbDevice(dev: SiperbDeviceRaw): SafeSiperbDeviceSummary | null {
  const token = getDeviceTokenFromRaw(dev) ?? dev.SipContact ?? null;
  if (!token) return null;

  let latencyMs: number | null = null;
  if (typeof dev.Latency === "number") {
    latencyMs = dev.Latency;
  } else if (dev.Latency && typeof dev.Latency === "object") {
    const rawMs = dev.Latency.LatencyMilliseconds;
    if (typeof rawMs === "number") {
      latencyMs = rawMs;
    } else if (typeof rawMs === "string" && /^\d+$/.test(rawMs.trim())) {
      latencyMs = Number.parseInt(rawMs.trim(), 10);
    }
  }

  let registered: boolean | null =
    typeof dev.Registered === "boolean" ? dev.Registered : null;
  if (registered === null && dev.RegisterState && typeof dev.RegisterState === "object") {
    if (typeof dev.RegisterState.Expires === "string") {
      const expMs = Date.parse(dev.RegisterState.Expires);
      if (Number.isFinite(expMs)) {
        registered = expMs > Date.now();
      }
    }
    if (registered === null && typeof dev.RegisterState.Event === "string") {
      registered = !/unregistered|expired/i.test(dev.RegisterState.Event);
    }
  }

  const registrationMode =
    typeof dev.RegistrationMode === "string" ? dev.RegistrationMode : null;
  const proxyEnabled =
    typeof dev.ProxyEnabled === "boolean"
      ? dev.ProxyEnabled
      : registrationMode === "Proxy"
        ? true
        : null;

  return {
    deviceTokenMasked: maskId(token) ?? "****",
    platform: typeof dev.Platform === "string" ? dev.Platform : "unknown",
    description:
      typeof dev.Description === "string" && dev.Description.trim()
        ? dev.Description.trim()
        : `Siperb ${typeof dev.Platform === "string" ? dev.Platform : "device"}`,
    registrationMode,
    proxyEnabled,
    registered,
    latencyMs,
  };
}

export function sanitizeSiperbConnection(
  conn: SiperbConnectionRaw
): SafeSiperbConnectionSummary | null {
  const id =
    (typeof conn.ConnectionId === "string" && conn.ConnectionId) ||
    (typeof conn.Id === "string" && conn.Id) ||
    (typeof conn.Name === "string" && conn.Name) ||
    null;
  if (!id) return null;

  const reg =
    conn.Registration && typeof conn.Registration === "object"
      ? conn.Registration
      : null;

  const regServer =
    (reg && typeof reg.registrar_address === "string" && reg.registrar_address) ||
    (reg && typeof reg.Server === "string" && reg.Server) ||
    (reg && typeof reg.Domain === "string" && reg.Domain) ||
    (reg && typeof reg.Host === "string" && reg.Host) ||
    (typeof conn.Server === "string" && conn.Server) ||
    null;

  const regPortRaw =
    (reg && (reg.registrar_port ?? reg.transport_port ?? reg.Port ?? reg.ServerPort)) ??
    (conn as Record<string, unknown>).Port;
  const regPort =
    typeof regPortRaw === "number"
      ? regPortRaw
      : typeof regPortRaw === "string" && /^\d+$/.test(regPortRaw.trim())
        ? Number.parseInt(regPortRaw.trim(), 10)
        : null;

  const transport =
    (reg && typeof reg.transport_type === "string" && reg.transport_type.toUpperCase()) ||
    (reg && typeof reg.Transport === "string" && reg.Transport.toUpperCase()) ||
    (typeof conn.Transport === "string" && conn.Transport.toUpperCase()) ||
    null;

  const sbcHost =
    (conn.SbcServer && typeof conn.SbcServer.Host === "string" && conn.SbcServer.Host) ||
    (reg && typeof reg.binding_uri_host === "string" && reg.binding_uri_host) ||
    (typeof conn.RegisterBindingSBC === "string" && conn.RegisterBindingSBC) ||
    (typeof conn.Sbc === "string" && conn.Sbc) ||
    (reg && typeof reg.RegisterBindingSBC === "string" && reg.RegisterBindingSBC) ||
    (reg && typeof reg.SBC === "string" && reg.SBC) ||
    null;

  const rawStatus =
    (typeof conn.Status === "string" && conn.Status) ||
    (conn.Status &&
      typeof conn.Status === "object" &&
      typeof conn.Status.state === "string" &&
      conn.Status.state) ||
    (typeof conn.RegistrationState === "string" && conn.RegistrationState) ||
    (reg && typeof reg.Status === "string" && reg.Status) ||
    (reg && typeof reg.State === "string" && reg.State) ||
    null;

  const enabled =
    typeof conn.Disabled === "boolean"
      ? !conn.Disabled
      : typeof conn.Enabled === "boolean"
        ? conn.Enabled
        : true;
  const registered =
    rawStatus &&
    /registered|online|active/i.test(rawStatus) &&
    !/unregistered|failed|unknown/i.test(rawStatus)
      ? true
      : rawStatus && /unregistered|failed|error|offline|disabled/i.test(rawStatus)
        ? false
        : null;

  const parsedWeight =
    typeof conn.Weight === "number"
      ? conn.Weight
      : typeof conn.Weight === "string" && /^-?\d+$/.test(conn.Weight.trim())
        ? Number.parseInt(conn.Weight.trim(), 10)
        : null;

  return {
    id,
    name: typeof conn.Name === "string" && conn.Name ? conn.Name : id,
    type: typeof conn.Type === "string" ? conn.Type : "Unknown",
    dialPattern: typeof conn.DialPattern === "string" ? conn.DialPattern : null,
    weight: parsedWeight,
    enabled,
    registrationServer: regServer,
    registrationPort: regPort,
    transport,
    sbcHost,
    statusLabel:
      rawStatus ?? (enabled ? "Configured (SBC state unreported)" : "Disabled"),
    registered,
  };
}

export async function listSiperbConnections(
  session: SiperbLoginResponse,
  options?: { destinationDigits?: string }
): Promise<SiperbConnectionRaw[]> {
  const qs = options?.destinationDigits
    ? `?q=${encodeURIComponent(options.destinationDigits)}&m=INVITE`
    : "";
  const { data } = await fetchSiperbJson<unknown>(
    `/Users/${encodeURIComponent(session.UserId)}/Connections${qs}`,
    {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": session.SessionToken,
      },
    }
  );
  if (Array.isArray(data)) {
    return data as SiperbConnectionRaw[];
  }
  // Siperb GET /Connections?q=...&m=INVITE returns a single matched connection object
  if (
    data &&
    typeof data === "object" &&
    ("ConnectionId" in data || "Id" in data || "Name" in data)
  ) {
    return [data as SiperbConnectionRaw];
  }
  return [];
}

export async function fetchSiperbConnectionDetail(
  session: SiperbLoginResponse,
  connectionId: string
): Promise<SiperbConnectionRaw | null> {
  try {
    const { data } = await fetchSiperbJson<SiperbConnectionRaw>(
      `/Users/${encodeURIComponent(session.UserId)}/Connections/${encodeURIComponent(connectionId)}`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": session.SessionToken,
        },
      }
    );
    return data ?? null;
  } catch {
    return null;
  }
}

function buildSiperbWssUrl(
  server: string | undefined,
  port: number | string | undefined,
  path: string | undefined
): string | null {
  const host = server?.trim();
  if (!host) return null;
  const portNum =
    typeof port === "number"
      ? port
      : typeof port === "string" && /^\d+$/.test(port.trim())
        ? Number.parseInt(port.trim(), 10)
        : 443;
  const rawPath = path?.trim() || "/ws";
  const normalizedPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  return `wss://${host}:${portNum}${normalizedPath}`;
}

function parseSiperbIceServers(rawJson: unknown): RTCIceServer[] {
  if (typeof rawJson !== "string" || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RTCIceServer =>
        Boolean(item && typeof item === "object" && "urls" in item)
    );
  } catch {
    return [];
  }
}

export async function resolveSiperbScriptDeviceToken(
  session: SiperbLoginResponse,
  devices?: SiperbDeviceRaw[]
): Promise<{
  deviceToken: string | null;
  scriptDevicesCount: number;
  allDevicesCount: number;
}> {
  const cfg = getSiperbEnvConfig();
  const list = devices ?? (await listSiperbDevices(session));
  const scriptDevices = list.filter(
    (d) => typeof d.Platform === "string" && d.Platform.toLowerCase() === "script"
  );

  if (cfg.deviceToken) {
    return {
      deviceToken: cfg.deviceToken,
      scriptDevicesCount: scriptDevices.length,
      allDevicesCount: list.length,
    };
  }

  const firstToken =
    scriptDevices.map(getDeviceTokenFromRaw).find((t): t is string => Boolean(t)) ?? null;

  return {
    deviceToken: firstToken,
    scriptDevicesCount: scriptDevices.length,
    allDevicesCount: list.length,
  };
}

/**
 * Fetches provisioning for an authorized Siperb Script device on the server.
 * Never exposes SIPERB_PAT or upstream SpoofWave trunk passwords.
 */
export async function provisionSiperbBrowserSession(options?: {
  callerDisplayName?: string | null;
}): Promise<ProvisionedSiperbBrowserSession> {
  const session = await loginSiperbWithPat();
  const devices = await listSiperbDevices(session);
  const resolved = await resolveSiperbScriptDeviceToken(session, devices);

  if (!resolved.deviceToken) {
    throw new SiperbApiError(
      422,
      "siperb_script_device_missing",
      `No Siperb Script device found (${resolved.allDevicesCount} non-script device(s) on account). Create a Script device in Siperb Admin Control Panel (RegistrationMode: Proxy) or configure SIPERB_DEVICE_TOKEN.`
    );
  }

  const { data: deviceDetail } = await fetchSiperbJson<SiperbDeviceRaw>(
    `/Users/${encodeURIComponent(session.UserId)}/Devices/${encodeURIComponent(
      resolved.deviceToken
    )}/?password=yes&settings_json=yes`,
    {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": session.SessionToken,
      },
    }
  );

  if (
    !deviceDetail ||
    typeof deviceDetail.Platform !== "string" ||
    deviceDetail.Platform.toLowerCase() !== "script"
  ) {
    throw new SiperbApiError(
      422,
      "siperb_device_not_script",
      "Configured SIPERB_DEVICE_TOKEN is not a Platform='script' device. Browser Phone SDK / SIP.js provisioning requires a Script device."
    );
  }

  const settings = deviceDetail.Settings_json ?? {};
  const wssUrl = buildSiperbWssUrl(
    settings.SipWssServer,
    settings.SipWebsocketPort,
    settings.SipServerPath
  );

  if (
    !wssUrl ||
    !settings.SipUsername ||
    !settings.SipPassword ||
    !settings.SipDomain ||
    !settings.SipContact
  ) {
    throw new SiperbApiError(
      422,
      "siperb_provisioning_incomplete",
      "Siperb Script device Settings_json omitted required WSS/SIP fields (SipWssServer, SipUsername, SipPassword, SipDomain, or SipContact)."
    );
  }

  const registrationMode =
    typeof settings.RegistrationMode === "string"
      ? settings.RegistrationMode
      : typeof deviceDetail.RegistrationMode === "string"
        ? deviceDetail.RegistrationMode
        : "Proxy";

  const isSiperbProxy =
    registrationMode === "Proxy" ||
    String(settings.SipWssServer ?? "").toLowerCase().endsWith(".siperb.com");

  const extraHeaders: string[] = [];
  if (isSiperbProxy) {
    extraHeaders.push(`X-Siperb-Sid: ${session.SessionToken}`);
    extraHeaders.push(`X-Siperb-Uid: ${session.UserId}`);
    if (settings.SipJwt) {
      extraHeaders.push(`Authorization: Bearer ${settings.SipJwt}`);
    }
  }

  const provisionedIce = parseSiperbIceServers(
    settings.IceStunServerJson ?? settings.SipIceStunServerJson
  );

  return {
    userId: session.UserId,
    sessionToken: session.SessionToken,
    deviceToken: resolved.deviceToken,
    profileName:
      options?.callerDisplayName ??
      (typeof settings.profileName === "string" ? settings.profileName : null),
    registrationMode,
    wssUrl,
    sipDomain: settings.SipDomain,
    sipUsername: settings.SipUsername,
    sipPassword: settings.SipPassword,
    sipContact: settings.SipContact,
    sipJwt: typeof settings.SipJwt === "string" ? settings.SipJwt : null,
    extraHeaders,
    iceServers: provisionedIce,
  };
}

export async function matchSiperbOutboundConnection(params: {
  userId: string;
  sessionToken: string;
  destinationDigits: string;
  preferredConnectionName: string;
}): Promise<SafeSiperbConnectionSummary | null> {
  const conns = await listSiperbConnections(
    { UserId: params.userId, SessionToken: params.sessionToken },
    { destinationDigits: params.destinationDigits }
  ).catch(() => null);
  const cleanConns = (conns ?? [])
    .map(sanitizeSiperbConnection)
    .filter((c): c is SafeSiperbConnectionSummary => Boolean(c && c.enabled));

  if (cleanConns.length === 0) {
    return null;
  }

  return (
    cleanConns.find(
      (c) => c.name.toLowerCase() === params.preferredConnectionName.toLowerCase()
    ) ?? cleanConns[0]
  );
}

export async function inspectSiperbDiagnostics(): Promise<SafeSiperbDiagnosticsReport> {
  const cfg = getSiperbEnvConfig();
  if (!cfg.pat) {
    return {
      configured: false,
      patConfigured: false,
      deviceTokenConfigured: Boolean(cfg.deviceToken),
      preferredConnectionName: cfg.connectionName,
      apiReachable: false,
      apiError:
        "SIPERB_PAT is not set in server environment variables (.env.local / Vercel Env).",
      userIdMasked: null,
      totalDevices: 0,
      scriptDevicesCount: 0,
      selectedScriptDevice: null,
      scriptDeviceRegisterLogCount: null,
      scriptDeviceLastRegisterEvent: null,
      connectionsCount: 0,
      targetConnection: null,
      wssUrlMasked: null,
      sipContactPresent: false,
      hasSipJwt: false,
    };
  }

  try {
    const session = await loginSiperbWithPat({ forceRefresh: true });
    const [devices, connections] = await Promise.all([
      listSiperbDevices(session),
      listSiperbConnections(session),
    ]);

    const resolved = await resolveSiperbScriptDeviceToken(session, devices);
    const scriptRaw = resolved.deviceToken
      ? devices.find((d) => getDeviceTokenFromRaw(d) === resolved.deviceToken) ?? null
      : null;

    let selectedSummary = scriptRaw ? sanitizeSiperbDevice(scriptRaw) : null;
    let wssUrlMasked: string | null = null;
    let sipContactPresent = false;
    let hasSipJwt = false;
    let registerLogCount: number | null = null;
    let lastRegisterEvent: string | null = null;

    if (resolved.deviceToken) {
      try {
        const { data: detail } = await fetchSiperbJson<SiperbDeviceRaw>(
          `/Users/${encodeURIComponent(session.UserId)}/Devices/${encodeURIComponent(
            resolved.deviceToken
          )}/?password=no&settings_json=yes`,
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "X-Api-Key": session.SessionToken,
            },
          }
        );
        selectedSummary = sanitizeSiperbDevice(detail) ?? selectedSummary;
        const s = detail.Settings_json ?? {};
        wssUrlMasked = buildSiperbWssUrl(
          s.SipWssServer,
          s.SipWebsocketPort,
          s.SipServerPath
        );
        sipContactPresent = Boolean(s.SipContact);
        hasSipJwt = Boolean(s.SipJwt);

        const regLogsRes = await fetchSiperbJson<unknown>(
          `/Users/${encodeURIComponent(session.UserId)}/Devices/${encodeURIComponent(
            resolved.deviceToken
          )}/RegisterLog?limit=3`,
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "X-Api-Key": session.SessionToken,
            },
          }
        ).catch(() => null);
        if (regLogsRes && Array.isArray(regLogsRes.data)) {
          registerLogCount = regLogsRes.data.length;
          const first = regLogsRes.data[0] as Record<string, unknown> | undefined;
          if (first) {
            lastRegisterEvent =
              typeof first.type === "string"
                ? first.type
                : typeof first.Event === "string"
                  ? first.Event
                  : typeof first.Method === "string"
                    ? first.Method
                    : "Recorded";
          }
        }
      } catch {
        // Keep base device list summary if detailed settings query fails
      }
    }

    const sanitizedConns = connections
      .map(sanitizeSiperbConnection)
      .filter((c): c is SafeSiperbConnectionSummary => Boolean(c));

    let targetConn =
      sanitizedConns.find(
        (c) => c.name.toLowerCase() === cfg.connectionName.toLowerCase()
      ) ??
      sanitizedConns.find((c) => c.type.toLowerCase() === "outboundregistration") ??
      sanitizedConns[0] ??
      null;

    if (targetConn) {
      const connDetail = await fetchSiperbConnectionDetail(session, targetConn.id);
      if (connDetail) {
        targetConn = sanitizeSiperbConnection(connDetail) ?? targetConn;
      }
    }

    return {
      configured: Boolean(resolved.deviceToken && targetConn),
      patConfigured: true,
      deviceTokenConfigured: Boolean(cfg.deviceToken),
      preferredConnectionName: cfg.connectionName,
      apiReachable: true,
      apiError: null,
      userIdMasked: maskId(session.UserId),
      totalDevices: devices.length,
      scriptDevicesCount: resolved.scriptDevicesCount,
      selectedScriptDevice: selectedSummary,
      scriptDeviceRegisterLogCount: registerLogCount,
      scriptDeviceLastRegisterEvent: lastRegisterEvent,
      connectionsCount: sanitizedConns.length,
      targetConnection: targetConn,
      wssUrlMasked,
      sipContactPresent,
      hasSipJwt,
    };
  } catch (err) {
    return {
      configured: false,
      patConfigured: true,
      deviceTokenConfigured: Boolean(cfg.deviceToken),
      preferredConnectionName: cfg.connectionName,
      apiReachable: false,
      apiError:
        err instanceof Error ? err.message : "Failed to query Siperb API.",
      userIdMasked: null,
      totalDevices: 0,
      scriptDevicesCount: 0,
      selectedScriptDevice: null,
      scriptDeviceRegisterLogCount: null,
      scriptDeviceLastRegisterEvent: null,
      connectionsCount: 0,
      targetConnection: null,
      wssUrlMasked: null,
      sipContactPresent: false,
      hasSipJwt: false,
    };
  }
}
