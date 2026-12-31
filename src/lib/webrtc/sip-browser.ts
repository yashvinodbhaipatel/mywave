import type { Invitation, Inviter, Registerer, Session, URI, UserAgent } from "sip.js";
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
  response?: {
    message?: {
      statusCode?: number;
      reasonPhrase?: string;
      getHeader?: (name: string) => string | undefined;
    };
  }
): string {
  const code = response?.message?.statusCode;
  const reason = response?.message?.reasonPhrase;
  const reasonHdr =
    typeof response?.message?.getHeader === "function"
      ? response.message.getHeader("Reason")?.trim()
      : undefined;
  if (code) {
    return `${prefix}: SIP ${code}${reason ? ` ${reason}` : ""}${
      reasonHdr ? ` (${reasonHdr})` : ""
    }`;
  }
  return prefix;
}

export interface WebRtcMediaCapabilitiesReport {
  secureContext: boolean;
  rtcPeerConnection: boolean;
  mediaDevices: boolean;
  dtlsSrtpSupported: boolean;
  audioCodecs: string[];
  opusSupported: boolean;
}

export function inspectWebRtcMediaCapabilities(): WebRtcMediaCapabilitiesReport {
  if (typeof window === "undefined") {
    return {
      secureContext: false,
      rtcPeerConnection: false,
      mediaDevices: false,
      dtlsSrtpSupported: false,
      audioCodecs: [],
      opusSupported: false,
    };
  }

  const rtcSupported = typeof window.RTCPeerConnection === "function";
  const mediaDevices = Boolean(
    navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function"
  );
  let audioCodecs: string[] = [];
  if (
    typeof RTCRtpSender !== "undefined" &&
    typeof RTCRtpSender.getCapabilities === "function"
  ) {
    const caps = RTCRtpSender.getCapabilities("audio");
    const unique = new Set<string>();
    for (const codec of caps?.codecs ?? []) {
      const mime = codec.mimeType?.replace(/^audio\//i, "").toUpperCase();
      if (mime && mime !== "CN" && mime !== "TELEPHONE-EVENT" && mime !== "RTX") {
        unique.add(mime);
      }
    }
    audioCodecs = Array.from(unique);
  }

  return {
    secureContext: window.isSecureContext,
    rtcPeerConnection: rtcSupported,
    mediaDevices,
    dtlsSrtpSupported: rtcSupported && window.isSecureContext,
    audioCodecs,
    opusSupported: audioCodecs.some((c) => c === "OPUS"),
  };
}

export interface BrowserIceProbeResult {
  status: "pass" | "warn" | "fail";
  candidateTypes: string[];
  hasHost: boolean;
  hasSrflx: boolean;
  hasRelay: boolean;
  detail: string;
}

export async function probeBrowserIceCandidates(params: {
  iceServers: RTCIceServer[];
  timeoutMs?: number;
}): Promise<BrowserIceProbeResult> {
  if (typeof window === "undefined" || typeof window.RTCPeerConnection !== "function") {
    return {
      status: "fail",
      candidateTypes: [],
      hasHost: false,
      hasSrflx: false,
      hasRelay: false,
      detail: "Browser RTCPeerConnection API is unavailable.",
    };
  }

  const types = new Set<string>();
  const pc = new RTCPeerConnection({ iceServers: params.iceServers });
  pc.createDataChannel("mywave-ice-probe");

  try {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, params.timeoutMs ?? 3500);
      pc.onicecandidate = (event) => {
        if (!event.candidate) {
          clearTimeout(timer);
          resolve();
          return;
        }
        const raw = event.candidate.candidate || "";
        const typMatch = raw.match(/\btyp\s+([a-z]+)/i);
        if (typMatch?.[1]) {
          types.add(typMatch[1].toLowerCase());
        }
      };
      void pc
        .createOffer()
        .then((offer) => pc.setLocalDescription(offer))
        .catch(() => {
          clearTimeout(timer);
          resolve();
        });
    });
  } finally {
    pc.close();
  }

  const candidateTypes = Array.from(types);
  const hasHost = types.has("host");
  const hasSrflx = types.has("srflx");
  const hasRelay = types.has("relay");

  if (params.iceServers.length === 0) {
    return {
      status: hasHost ? "warn" : "fail",
      candidateTypes,
      hasHost,
      hasSrflx,
      hasRelay,
      detail: hasHost
        ? `Gathered local host ICE only (${candidateTypes.join(", ")}); configure STUN/TURN or Siperb ICE for NAT traversal.`
        : "No ICE candidates gathered.",
    };
  }

  if (hasRelay || hasSrflx) {
    return {
      status: "pass",
      candidateTypes,
      hasHost,
      hasSrflx,
      hasRelay,
      detail: `Gathered ICE candidates: ${candidateTypes.join(", ")}${
        hasRelay ? " (TURN relay confirmed)." : " (STUN srflx confirmed; add TURN if strict corporate firewalls block UDP)."
      }`,
    };
  }

  return {
    status: "warn",
    candidateTypes,
    hasHost,
    hasSrflx,
    hasRelay,
    detail: candidateTypes.length > 0
      ? `Only gathered ${candidateTypes.join(", ")}; STUN/TURN servers did not return srflx or relay candidates within timeout.`
      : "No ICE candidates gathered from configured STUN/TURN servers.",
  };
}

export async function toggleSipSessionHold(params: {
  session: Session;
  hold: boolean;
  keepMuted?: boolean;
  extraHeaders?: string[];
}): Promise<void> {
  const { SessionState, Web } = await import("sip.js");
  if (params.session.state !== SessionState.Established) {
    throw new Error("Hold/Resume is only available during an active connected call.");
  }

  const modifiers = params.hold ? [Web.holdModifier] : [];
  params.session.sessionDescriptionHandlerModifiersReInvite = modifiers;
  await params.session.invite({
    sessionDescriptionHandlerModifiers: modifiers,
    ...(params.extraHeaders && params.extraHeaders.length > 0
      ? { requestOptions: { extraHeaders: params.extraHeaders } }
      : {}),
  });

  const sdh = params.session.sessionDescriptionHandler as
    | { localMediaStream?: MediaStream }
    | undefined;
  const tracks = sdh?.localMediaStream?.getAudioTracks() ?? [];
  for (const track of tracks) {
    track.enabled = params.hold ? false : !params.keepMuted;
  }
}

export async function createAuthorizedSipInviter(params: {
  userAgent: UserAgent;
  targetUri: URI;
  extraHeaders?: string[];
}): Promise<Inviter> {
  const { Inviter } = await import("sip.js");
  return new Inviter(params.userAgent, params.targetUri, {
    ...(params.extraHeaders && params.extraHeaders.length > 0
      ? { extraHeaders: params.extraHeaders }
      : {}),
    sessionDescriptionHandlerOptions: {
      constraints: { audio: true, video: false },
    },
  });
}

export async function disconnectAndUnregisterSipUa(params: {
  userAgent: UserAgent | null;
  registerer: Registerer | null;
  extraHeaders?: string[];
  timeoutMs?: number;
}): Promise<void> {
  const { registerer, userAgent, extraHeaders } = params;
  const timeoutMs = params.timeoutMs ?? 2000;

  if (registerer) {
    try {
      const { RegistererState } = await import("sip.js");
      if (registerer.state === RegistererState.Registered) {
        await withTimeout(
          new Promise<void>((resolve) => {
            void registerer
              .unregister({
                ...(extraHeaders && extraHeaders.length > 0
                  ? { requestOptions: { extraHeaders } }
                  : {}),
                requestDelegate: {
                  onAccept: () => resolve(),
                  onReject: () => resolve(),
                },
              })
              .catch(() => resolve());
          }),
          timeoutMs,
          "SIP unregister timed out"
        ).catch(() => {});
      }
    } catch {
      // Ignore unregister errors during teardown
    }
  }

  if (userAgent) {
    try {
      await userAgent.stop().catch(() => {});
    } catch {
      // Ignore transport shutdown errors
    }
  }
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
  onIncomingInvite?: (invitation: Invitation) => void;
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
    contactName: params.session.contactName ?? undefined,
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
      onInvite: (invitation) => {
        params.onIncomingInvite?.(invitation);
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

  const registerer = new Registerer(
    ua,
    params.session.registerExtraHeaders && params.session.registerExtraHeaders.length > 0
      ? { extraHeaders: params.session.registerExtraHeaders }
      : undefined
  );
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

export interface AudioOutputDevice {
  deviceId: string;
  label: string;
  isSpeakerLike: boolean;
}

export interface AudioOutputCapabilities {
  setSinkIdSupported: boolean;
  selectAudioOutputSupported: boolean;
  devices: AudioOutputDevice[];
  preferredSpeakerDeviceId: string | null;
  defaultDeviceId: string;
}

export function classifySpeakerDevice(label: string): boolean {
  const lower = label.toLowerCase();
  if (!lower) return false;
  const looksExternalOrHeadset =
    /earpiece|headphone|headset|airpods|earbuds|hands-free|communications/i.test(
      lower
    );
  const looksLikeSpeaker =
    /speaker|built-in.*output|macbook.*speakers|mac mini speakers|studio display|loudspeaker|external audio/i.test(
      lower
    );
  return looksLikeSpeaker && !looksExternalOrHeadset;
}

export async function inspectAudioOutputDevices(): Promise<AudioOutputCapabilities> {
  if (typeof window === "undefined") {
    return {
      setSinkIdSupported: false,
      selectAudioOutputSupported: false,
      devices: [],
      preferredSpeakerDeviceId: null,
      defaultDeviceId: "default",
    };
  }

  const setSinkIdSupported =
    typeof HTMLMediaElement !== "undefined" &&
    "setSinkId" in HTMLMediaElement.prototype;
  const mediaDevices = navigator.mediaDevices as
    | (MediaDevices & {
        selectAudioOutput?: (options?: {
          deviceId?: string;
        }) => Promise<MediaDeviceInfo>;
      })
    | undefined;
  const selectAudioOutputSupported = Boolean(
    mediaDevices && typeof mediaDevices.selectAudioOutput === "function"
  );

  if (!mediaDevices || typeof mediaDevices.enumerateDevices !== "function") {
    return {
      setSinkIdSupported,
      selectAudioOutputSupported,
      devices: [],
      preferredSpeakerDeviceId: null,
      defaultDeviceId: "default",
    };
  }

  try {
    const raw = await mediaDevices.enumerateDevices();
    const outputs = raw.filter((d) => d.kind === "audiooutput");
    let unnamedIndex = 1;
    const devices: AudioOutputDevice[] = outputs.map((item) => {
      const cleanLabel = item.label.trim();
      const fallbackLabel =
        item.deviceId === "default"
          ? "Default System Output"
          : item.deviceId === "communications"
            ? "Communications Output"
            : `Audio Output ${unnamedIndex++}`;
      const label = cleanLabel || fallbackLabel;
      return {
        deviceId: item.deviceId || "default",
        label,
        isSpeakerLike: classifySpeakerDevice(label),
      };
    });

    const explicitSpeaker = devices.find(
      (d) => d.isSpeakerLike && d.deviceId !== "default"
    );
    const defaultSpeakerFallback = devices.find(
      (d) => d.deviceId === "default" && d.isSpeakerLike
    );
    const preferredSpeakerDeviceId =
      explicitSpeaker?.deviceId ?? defaultSpeakerFallback?.deviceId ?? null;
    const defaultDeviceId =
      devices.find((d) => d.deviceId === "default")?.deviceId ??
      devices[0]?.deviceId ??
      "default";

    return {
      setSinkIdSupported,
      selectAudioOutputSupported,
      devices,
      preferredSpeakerDeviceId,
      defaultDeviceId,
    };
  } catch {
    return {
      setSinkIdSupported,
      selectAudioOutputSupported,
      devices: [],
      preferredSpeakerDeviceId: null,
      defaultDeviceId: "default",
    };
  }
}

export async function applyAudioOutputSink(
  audioEl: HTMLAudioElement | null,
  sinkId: string
): Promise<
  | { ok: true; appliedSinkId: string }
  | { ok: false; unsupported?: boolean; error: string }
> {
  if (!audioEl) {
    return { ok: false, error: "Audio playback element is not ready." };
  }

  const target = audioEl as HTMLAudioElement & {
    setSinkId?: (id: string) => Promise<void>;
    sinkId?: string;
  };

  target.muted = false;
  target.volume = 1;

  if (typeof target.setSinkId !== "function") {
    return {
      ok: false,
      unsupported: true,
      error:
        "This browser delegates speaker vs. earpiece switching to your operating system audio controls.",
    };
  }

  try {
    await target.setSinkId(sinkId);
    return {
      ok: true,
      appliedSinkId: target.sinkId || sinkId,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Could not switch audio output: ${err.message}`
          : "Could not switch browser audio output.",
    };
  }
}

export async function promptBrowserAudioOutputPicker(): Promise<AudioOutputDevice | null> {
  if (typeof window === "undefined") return null;
  const mediaDevices = navigator.mediaDevices as
    | (MediaDevices & {
        selectAudioOutput?: (options?: {
          deviceId?: string;
        }) => Promise<MediaDeviceInfo>;
      })
    | undefined;
  if (!mediaDevices || typeof mediaDevices.selectAudioOutput !== "function") {
    return null;
  }

  try {
    const picked = await mediaDevices.selectAudioOutput();
    if (!picked) return null;
    const label = picked.label.trim() || "Selected Speaker Output";
    return {
      deviceId: picked.deviceId,
      label,
      isSpeakerLike: classifySpeakerDevice(label),
    };
  } catch {
    return null;
  }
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
