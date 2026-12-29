import type { Registerer, UserAgent } from "sip.js";
import type { WebRtcProvisionedSession } from "./gateway-adapter";

export type TransportStatus = "disconnected" | "connecting" | "connected" | "error";
export type RegistrationStatus =
  | "unregistered"
  | "registering"
  | "registered"
  | "failed";
export type MicPermissionStatus =
  | "unknown"
  | "checking"
  | "granted"
  | "denied"
  | "unavailable"
  | "insecure_context";

export function formatSipResponseError(
  prefix: string,
  response?: { message?: { statusCode?: number; reasonPhrase?: string } }
): string {
  const code = response?.message?.statusCode;
  const reason = response?.message?.reasonPhrase;
  if (code) {
    return `${prefix}: SIP ${code}${reason ? ` ${reason}` : ""}`;
  }
  return prefix;
}

export async function inspectMicrophonePermissionState(): Promise<{
  status: MicPermissionStatus;
  detail: string;
}> {
  if (typeof window === "undefined") {
    return { status: "unknown", detail: "Browser environment required." };
  }
  if (!window.isSecureContext) {
    return {
      status: "insecure_context",
      detail:
        "Microphone access requires HTTPS (or localhost) secure context.",
    };
  }
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    return {
      status: "unavailable",
      detail: "Browser does not expose navigator.mediaDevices.getUserMedia.",
    };
  }

  try {
    if (navigator.permissions && typeof navigator.permissions.query === "function") {
      const result = await navigator.permissions.query({
        name: "microphone" as PermissionName,
      });
      if (result.state === "granted") {
        return { status: "granted", detail: "Microphone permission granted." };
      }
      if (result.state === "denied") {
        return {
          status: "denied",
          detail:
            "Microphone access blocked in browser site settings. Allow microphone access to place WebRTC calls.",
        };
      }
    }
  } catch {
    // Some browsers (e.g. Safari/Firefox) restrict Permissions.query("microphone")
  }

  return {
    status: "unknown",
    detail: "Click Check Mic (or dial) to grant browser microphone permission.",
  };
}

export async function requestAndVerifyMicrophone(): Promise<{
  ok: true;
  detail: string;
} | {
  ok: false;
  status: MicPermissionStatus;
  error: string;
}> {
  if (typeof window === "undefined" || !window.isSecureContext) {
    return {
      ok: false,
      status: "insecure_context",
      error: "WebRTC microphone access requires HTTPS or http://localhost.",
    };
  }
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    return {
      ok: false,
      status: "unavailable",
      error: "No WebRTC audio capture API available in this browser.",
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const audioTracks = stream.getAudioTracks();
    const label = audioTracks[0]?.label?.trim();
    for (const track of stream.getTracks()) {
      track.stop();
    }
    if (audioTracks.length === 0) {
      return {
        ok: false,
        status: "unavailable",
        error: "No audio input device found.",
      };
    }
    return {
      ok: true,
      detail: label ? `Microphone ready (${label})` : "Microphone permission granted.",
    };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return {
        ok: false,
        status: "denied",
        error:
          "Microphone permission denied. Allow microphone access in browser settings and retry.",
      };
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return {
        ok: false,
        status: "unavailable",
        error: "No microphone hardware detected on this device.",
      };
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return {
        ok: false,
        status: "unavailable",
        error: "Microphone is busy or locked by another application.",
      };
    }
    return {
      ok: false,
      status: "unavailable",
      error:
        err instanceof Error
          ? `Microphone check failed: ${err.message}`
          : "Could not access microphone.",
    };
  }
}

export async function connectAndRegisterSipUa(params: {
  session: WebRtcProvisionedSession;
  timeoutMs?: number;
  onTransportChange?: (status: TransportStatus, detail?: string) => void;
  onRegistrationChange?: (status: RegistrationStatus, detail?: string) => void;
}): Promise<{
  userAgent: UserAgent;
  registerer: Registerer;
}> {
  const { UserAgent, Registerer, TransportState, RegistererState } = await import(
    "sip.js"
  );

  const uri = UserAgent.makeURI(
    `sip:${params.session.username}@${params.session.sipDomain}`
  );
  if (!uri) {
    throw new Error(
      `Invalid SIP AOR URI (sip:${params.session.username}@${params.session.sipDomain}).`
    );
  }

  let settledConnect = false;
  let disconnectError: Error | null = null;

  const ua = new UserAgent({
    uri,
    displayName:
      params.session.callerDisplayName ??
      params.session.callerIdFormatted ??
      undefined,
    authorizationUsername: params.session.username,
    authorizationPassword: params.session.password,
    delegate: {
      onConnect: () => {
        params.onTransportChange?.("connected", `WSS connected to ${params.session.wssUrl}`);
      },
      onDisconnect: (error) => {
        if (error) {
          disconnectError = error;
          params.onTransportChange?.("error", error.message);
        } else {
          params.onTransportChange?.("disconnected", "WSS transport closed.");
        }
      },
    },
    transportOptions: {
      server: params.session.wssUrl,
    },
    sessionDescriptionHandlerFactoryOptions: {
      iceGatheringTimeout: params.session.iceGatheringTimeoutMs,
      peerConnectionConfiguration: {
        iceServers: params.session.iceServers,
      },
    },
  });

  ua.transport.stateChange.addListener((tState) => {
    if (tState === TransportState.Connecting) {
      params.onTransportChange?.("connecting", `Opening WSS to ${params.session.wssUrl}...`);
    } else if (tState === TransportState.Connected) {
      params.onTransportChange?.("connected", "Secure WSS transport connected.");
    } else if (tState === TransportState.Disconnected && settledConnect) {
      params.onTransportChange?.(
        disconnectError ? "error" : "disconnected",
        disconnectError?.message ?? "WSS disconnected."
      );
    }
  });

  const timeoutMs = params.timeoutMs ?? 10_000;
  params.onTransportChange?.("connecting", `Connecting WSS to ${params.session.wssUrl}...`);

  await withTimeout(
    ua.start(),
    timeoutMs,
    `WSS connection timed out after ${Math.round(timeoutMs / 1000)}s connecting to ${params.session.wssUrl}.`
  );
  settledConnect = true;

  if (!ua.transport.isConnected()) {
    const errMsg =
      (disconnectError as Error | null)?.message ??
      `Failed to open WSS connection to ${params.session.wssUrl}.`;
    await ua.stop().catch(() => {});
    throw new Error(errMsg);
  }
  params.onTransportChange?.("connected", "Secure WSS transport connected.");

  const registerer = new Registerer(ua);
  registerer.stateChange.addListener((regState) => {
    if (regState === RegistererState.Registered) {
      params.onRegistrationChange?.(
        "registered",
        `Registered as ${params.session.username}@${params.session.sipDomain}`
      );
    } else if (regState === RegistererState.Unregistered) {
      params.onRegistrationChange?.("unregistered", "SIP unregistered.");
    }
  });

  params.onRegistrationChange?.(
    "registering",
    `Registering ${params.session.username}@${params.session.sipDomain}...`
  );

  try {
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        let finished = false;
        void registerer
          .register({
            requestDelegate: {
              onAccept: () => {
                if (finished) return;
                finished = true;
                params.onRegistrationChange?.(
                  "registered",
                  `Registered (${params.session.gatewayLabel})`
                );
                resolve();
              },
              onReject: (response) => {
                if (finished) return;
                finished = true;
                const msg = formatSipResponseError("SIP REGISTER rejected", response);
                params.onRegistrationChange?.("failed", msg);
                reject(new Error(msg));
              },
            },
          })
          .catch((err) => {
            if (finished) return;
            finished = true;
            const msg =
              err instanceof Error ? err.message : "SIP REGISTER failed.";
            params.onRegistrationChange?.("failed", msg);
            reject(new Error(msg));
          });
      }),
      timeoutMs,
      `SIP REGISTER timed out after ${Math.round(timeoutMs / 1000)}s (no response from ${params.session.sipDomain}).`
    );
  } catch (err) {
    await registerer.dispose().catch(() => {});
    await ua.stop().catch(() => {});
    throw err;
  }

  return { userAgent: ua, registerer };
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}
