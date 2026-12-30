"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Delete,
  History,
  Mic,
  MicOff,
  Pause,
  Pencil,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Stethoscope,
  Wifi,
} from "lucide-react";
import type { Invitation, Inviter, Registerer, Session, UserAgent } from "sip.js";
import { CallerIdManager } from "@/components/CallerIdManager";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import {
  isCallerIdPermittedForSipAccount,
  resolveAutoCallerIdForSipAccount,
  type CallerIdInventoryItem,
} from "@/lib/caller-id-policy";
import type { SpoofWaveSipTrunkConfig } from "@/lib/env";
import type { SafeSiperbDiagnosticsReport } from "@/lib/siperb/types";
import type {
  AuthorizedCallerIdEntry,
  HlrResponse,
  NormalizedCallRate,
  SafeAccountOverview,
  SpoofWavePlan,
} from "@/lib/spoofwave/types";
import {
  composeE164FromCountryAndInput,
  COUNTRY_DIAL_CODES,
  splitE164IntoCountryAndLocal,
} from "@/lib/webrtc/country-codes";
import type { WebRtcProvisionedSession } from "@/lib/webrtc/gateway-adapter";
import type { SafeIceConfigSummary } from "@/lib/webrtc/ice";
import {
  connectAndRegisterSipUa,
  createAuthorizedSipInviter,
  disconnectAndUnregisterSipUa,
  formatSipResponseError,
  inspectMicrophonePermissionState,
  requestAndVerifyMicrophone,
  toggleSipSessionHold,
  type MicPermissionStatus,
  type RegistrationStatus,
  type TransportStatus,
} from "@/lib/webrtc/sip-browser";

interface SipCallingStateResponse {
  success: boolean;
  providerConfigured: boolean;
  wssConfigured: boolean;
  wssHostConfigured: boolean;
  sipDomainConfigured: boolean;
  webrtc?: {
    gatewayMode: string;
    authStrategy: string;
    sipRealm: string | null;
    iceSummary: SafeIceConfigSummary;
    maxCallDurationSeconds?: number;
    incomingSupported?: boolean;
  };
  siperb?: SafeSiperbDiagnosticsReport | null;
  spoofwaveTrunk?: SpoofWaveSipTrunkConfig | null;
  account: SafeAccountOverview | null;
  authorizedCallerIds: AuthorizedCallerIdEntry[];
  callerIds: CallerIdInventoryItem[];
  activeCallerId?: CallerIdInventoryItem | null;
  providerGap: { title: string; description: string } | null;
  message?: string;
}

type CallLifecycle =
  | "idle"
  | "checking_mic"
  | "connecting_ws"
  | "registering"
  | "dialing"
  | "ringing"
  | "in_call"
  | "on_hold"
  | "ended"
  | "failed";

interface SessionCallLogEntry {
  id: string;
  startedAt: string;
  direction: "outbound" | "inbound";
  remoteParty: string;
  callerId: string | null;
  gatewayLabel: string;
  status: "connected" | "ended" | "declined" | "failed";
  durationSeconds: number;
  detail: string;
}

const DIALPAD_ITEMS: Array<{ key: string; sub: string }> = [
  { key: "1", sub: "" },
  { key: "2", sub: "ABC" },
  { key: "3", sub: "DEF" },
  { key: "4", sub: "GHI" },
  { key: "5", sub: "JKL" },
  { key: "6", sub: "MNO" },
  { key: "7", sub: "PQRS" },
  { key: "8", sub: "TUV" },
  { key: "9", sub: "WXYZ" },
  { key: "*", sub: "DTMF" },
  { key: "0", sub: "+" },
  { key: "#", sub: "DTMF" },
];

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function AuthorizedCallingPage() {
  const router = useRouter();
  const { pushToast } = useToast();
  const sipSelectId = useId();
  const planSelectId = useId();
  const callerSelectId = useId();
  const callerNameInputId = useId();
  const callerNameErrorId = useId();
  const countrySelectId = useId();
  const destInputId = useId();
  const destErrorId = useId();
  const planPrefixInputId = useId();
  const planPrefixErrorId = useId();

  const [state, setState] = useState<SipCallingStateResponse | null>(null);
  const [plans, setPlans] = useState<SpoofWavePlan[]>([]);
  const [selectedSipId, setSelectedSipId] = useState<string>("");
  const [selectedPlanId, setSelectedPlanId] = useState<string>("");
  const [selectedCallerId, setSelectedCallerId] = useState<string>("");
  const [countryDialCode, setCountryDialCode] = useState<string>("91");
  const [destination, setDestination] = useState<string>("");
  const [destError, setDestError] = useState<string | null>(null);
  const [planDialPrefix, setPlanDialPrefix] = useState<string>("");
  const [planPrefixError, setPlanPrefixError] = useState<string | null>(null);
  const [mobileSetupOpen, setMobileSetupOpen] = useState(false);

  // Inline display-name editor for the active Caller ID
  const [editingCallerName, setEditingCallerName] = useState(false);
  const [callerNameDraft, setCallerNameDraft] = useState("");
  const [callerNameError, setCallerNameError] = useState<string | null>(null);
  const [savingCallerName, setSavingCallerName] = useState(false);
  const callerNameInputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Rate check state
  const [rateLoading, setRateLoading] = useState(false);
  const [rateMatch, setRateMatch] = useState<NormalizedCallRate | null>(null);
  const [rateCheckedFor, setRateCheckedFor] = useState<string | null>(null);

  // Optional HLR pre-flight check ($0.01)
  const [hlrConfirmOpen, setHlrConfirmOpen] = useState(false);
  const [hlrBusy, setHlrBusy] = useState(false);
  const [hlrJob, setHlrJob] = useState<HlrResponse | null>(null);
  const hlrPollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Plan & Manage Caller IDs modal state
  const [planConfirmOpen, setPlanConfirmOpen] = useState(false);
  const [planSaving, setPlanSaving] = useState(false);
  const [manageCallerIdsOpen, setManageCallerIdsOpen] = useState(false);
  const manageDialogRef = useRef<HTMLDialogElement>(null);

  // Real SIP.js WebRTC connection, registration, microphone & call controls
  const [callStatus, setCallStatus] = useState<CallLifecycle>("idle");
  const [statusDetail, setStatusDetail] = useState<string>("Idle");
  const [callError, setCallError] = useState<string | null>(null);
  const [transportStatus, setTransportStatus] =
    useState<TransportStatus>("disconnected");
  const [registrationStatus, setRegistrationStatus] =
    useState<RegistrationStatus>("unregistered");
  const [micStatus, setMicStatus] = useState<MicPermissionStatus>("unknown");
  const [micDetail, setMicDetail] = useState<string>(
    "Check microphone permission before calling."
  );
  const [iceStatus, setIceStatus] = useState<string>("idle");
  const [gatewayBusy, setGatewayBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [holdBusy, setHoldBusy] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [incomingCall, setIncomingCall] = useState<{
    remoteParty: string;
    displayName: string | null;
  } | null>(null);
  const [callHistory, setCallHistory] = useState<SessionCallLogEntry[]>([]);

  const audioRef = useRef<HTMLAudioElement>(null);
  const uaRef = useRef<UserAgent | null>(null);
  const registererRef = useRef<Registerer | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const incomingInviteRef = useRef<Invitation | null>(null);
  const activeGatewaySessionRef = useRef<WebRtcProvisionedSession | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const callSecondsRef = useRef<number>(0);

  const stopCallTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const appendCallHistory = useCallback((entry: Omit<SessionCallLogEntry, "id">) => {
    setCallHistory((prev) => [
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      },
      ...prev.slice(0, 19),
    ]);
  }, []);

  const cleanupSipUa = useCallback(async () => {
    stopCallTimer();
    const extraHeaders =
      activeGatewaySessionRef.current?.registerExtraHeaders ??
      activeGatewaySessionRef.current?.extraHeaders;
    await disconnectAndUnregisterSipUa({
      userAgent: uaRef.current,
      registerer: registererRef.current,
      extraHeaders,
    });
    registererRef.current = null;
    uaRef.current = null;
    sessionRef.current = null;
    incomingInviteRef.current = null;
    activeGatewaySessionRef.current = null;
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
    setIncomingCall(null);
    setMuted(false);
    setOnHold(false);
    setHoldBusy(false);
    setTransportStatus("disconnected");
    setRegistrationStatus("unregistered");
    setIceStatus("idle");
  }, [stopCallTimer]);

  useEffect(() => {
    void inspectMicrophonePermissionState().then((res) => {
      setMicStatus(res.status);
      setMicDetail(res.detail);
    });
    return () => {
      if (hlrPollRef.current) clearTimeout(hlrPollRef.current);
      void cleanupSipUa();
    };
  }, [cleanupSipUa]);

  useEffect(() => {
    const dialog = manageDialogRef.current;
    if (!dialog) return;
    if (manageCallerIdsOpen && !dialog.open) {
      dialog.showModal();
    } else if (!manageCallerIdsOpen && dialog.open) {
      dialog.close();
      dialog.returnValue = "";
    }
  }, [manageCallerIdsOpen]);

  useEffect(() => {
    const dialog = manageDialogRef.current;
    if (!dialog) return;
    const onClose = () => {
      dialog.returnValue = "";
      if (manageCallerIdsOpen) setManageCallerIdsOpen(false);
    };
    const onCancel = () => {
      setManageCallerIdsOpen(false);
    };
    dialog.addEventListener("close", onClose);
    dialog.addEventListener("cancel", onCancel);
    return () => {
      dialog.removeEventListener("close", onClose);
      dialog.removeEventListener("cancel", onCancel);
    };
  }, [manageCallerIdsOpen]);

  const fetchCallingBundle = useCallback(async (forceRefresh = false) => {
    const [callRes, plansRes] = await Promise.all([
      fetch(`/api/sip-calling${forceRefresh ? "?refresh=1" : ""}`, {
        cache: "no-store",
      }),
      fetch("/api/rates?mode=plans", { cache: "no-store" }),
    ]);
    if (callRes.status === 401 || plansRes.status === 401) {
      router.push("/login");
      return null;
    }

    const callJson = (await callRes.json()) as SipCallingStateResponse;
    if (!callRes.ok || !callJson.success) {
      throw new Error(callJson.message ?? "Failed to load SIP calling state.");
    }

    const plansJson = (await plansRes.json()) as {
      success: boolean;
      plans?: SpoofWavePlan[];
    };

    return { callJson, plans: plansJson.plans ?? [] };
  }, [router]);

  const loadCallingState = async () => {
    setLoading(true);
    setError(null);
    try {
      const bundle = await fetchCallingBundle(true);
      if (!bundle) return;
      const { callJson, plans: loadedPlans } = bundle;
      setState(callJson);
      setPlans(loadedPlans);

      const modeRaw = callJson.webrtc?.gatewayMode;
      const isGw =
        modeRaw === "siperb" || modeRaw === "asterisk" || modeRaw === "freeswitch";
      const poolAccounts = isGw
        ? callJson.account?.sipAccounts ?? []
        : callJson.account?.sipAccounts.filter((a) => a.mode === "dynamic") ?? [];
      const activeAccount =
        poolAccounts.find((a) => a.status === 1) ?? poolAccounts[0] ?? null;
      const chosenSip =
        poolAccounts.find((a) => String(a.id) === selectedSipId) ?? activeAccount;

      if (chosenSip && !selectedSipId) {
        setSelectedSipId(String(chosenSip.id));
      }
      if (callJson.account?.planId && !selectedPlanId) {
        setSelectedPlanId(String(callJson.account.planId));
      }

      const autoCaller = resolveAutoCallerIdForSipAccount({
        inventory: callJson.callerIds,
        sipAccount: chosenSip,
        accountCallerId: callJson.account?.callerId ?? null,
      });
      if (autoCaller) {
        setSelectedCallerId(autoCaller.digits);
        const parsedCountry = splitE164IntoCountryAndLocal(autoCaller.formatted);
        if (parsedCountry && !destination.trim()) {
          setCountryDialCode(parsedCountry.dialCode);
        }
      } else {
        setSelectedCallerId("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to initialize calling console.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    // Sync actual assigned Caller ID from SpoofWave on page load/refresh
    fetchCallingBundle(true)
      .then((bundle) => {
        if (!active || !bundle) return;
        const { callJson, plans: loadedPlans } = bundle;
        setState(callJson);
        setPlans(loadedPlans);

        const modeRaw = callJson.webrtc?.gatewayMode;
        const isGw =
          modeRaw === "siperb" || modeRaw === "asterisk" || modeRaw === "freeswitch";
        const poolAccounts = isGw
          ? callJson.account?.sipAccounts ?? []
          : callJson.account?.sipAccounts.filter((a) => a.mode === "dynamic") ?? [];
        const preferredSip =
          poolAccounts.find((a) => a.status === 1) ?? poolAccounts[0] ?? null;
        if (preferredSip) {
          setSelectedSipId((prev) => prev || String(preferredSip.id));
        }
        if (callJson.account?.planId) {
          setSelectedPlanId((prev) => prev || String(callJson.account?.planId));
        }
        const autoCaller = resolveAutoCallerIdForSipAccount({
          inventory: callJson.callerIds,
          sipAccount: preferredSip,
          accountCallerId: callJson.account?.callerId ?? null,
        });
        if (autoCaller) {
          setSelectedCallerId(autoCaller.digits);
          const parsedCountry = splitE164IntoCountryAndLocal(autoCaller.formatted);
          if (parsedCountry) {
            setCountryDialCode(parsedCountry.dialCode);
          }
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to initialize calling console."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchCallingBundle]);

  const normalizeDestDigits = (raw: string): string | null => {
    const res = composeE164FromCountryAndInput(countryDialCode, raw);
    return res.valid && res.digits ? res.digits : null;
  };

  const handleCheckRate = async () => {
    const digits = normalizeDestDigits(destination);
    if (!digits) {
      setDestError("Enter 7-15 international digits with country code (e.g. +12025550123).");
      return;
    }
    setDestError(null);
    setRateLoading(true);
    try {
      const planId = selectedPlanId || String(state?.account?.planId ?? 1);
      const res = await fetch(
        `/api/rates?mode=lookup&number=${encodeURIComponent(digits)}&plan=${encodeURIComponent(
          planId
        )}`,
        { cache: "no-store" }
      );
      const json = (await res.json()) as {
        success: boolean;
        match: NormalizedCallRate | null;
        message?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Rate check failed.");
      }
      setRateMatch(json.match);
      setRateCheckedFor(digits);
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Destination rate lookup failed",
        detail: err instanceof Error ? err.message : "Unknown error.",
      });
    } finally {
      setRateLoading(false);
    }
  };

  const pollHlrJob = async (jobId: string, attempt = 0) => {
    if (attempt > 8) return;
    try {
      const res = await fetch("/api/hlr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "hlr_status", job_id: jobId }),
      });
      const json = (await res.json()) as HlrResponse;
      setHlrJob(json);
      if (json.job && json.job.state !== "complete" && json.job.state !== "rejected") {
        hlrPollRef.current = setTimeout(() => {
          void pollHlrJob(jobId, attempt + 1);
        }, 5200);
      }
    } catch {
      // Stop polling on error; user can inspect last job state
    }
  };

  const handleStartHlr = async () => {
    const digits = normalizeDestDigits(destination);
    if (!digits) {
      setHlrConfirmOpen(false);
      setDestError("Enter a valid E.164 international number before running HLR.");
      return;
    }

    setHlrBusy(true);
    try {
      const res = await fetch("/api/hlr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "hlr_lookup",
          number: `+${digits}`,
          confirmedCostAck: true,
        }),
      });
      const json = (await res.json()) as HlrResponse & { message?: string };
      if (!res.ok && res.status !== 202) {
        throw new Error(json.message ?? "HLR request failed.");
      }
      setHlrJob(json);
      setHlrConfirmOpen(false);
      pushToast({
        tone: "info",
        title: "HLR lookup submitted",
        detail: `Job ${json.job.id} (${json.job.state})`,
      });
      if (json.job.state !== "complete" && json.job.state !== "rejected") {
        hlrPollRef.current = setTimeout(() => {
          void pollHlrJob(json.job.id, 1);
        }, 5200);
      }
    } catch (err) {
      pushToast({
        tone: "error",
        title: "HLR lookup failed",
        detail: err instanceof Error ? err.message : "Request error.",
      });
    } finally {
      setHlrBusy(false);
    }
  };

  const handleSwitchPlanConfirm = async () => {
    const planNum = Number.parseInt(selectedPlanId, 10);
    if (!Number.isInteger(planNum) || planNum < 1) return;
    setPlanSaving(true);
    try {
      const res = await fetch("/api/sip-accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_id: planNum }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        account?: SafeAccountOverview;
      };
      if (!res.ok || !json.success || !json.account) {
        throw new Error(json.message ?? "Could not switch billing plan.");
      }
      setState((prev) => (prev ? { ...prev, account: json.account! } : prev));
      setPlanConfirmOpen(false);
      pushToast({
        tone: "success",
        title: "Calling plan updated",
        detail: json.message ?? `Active plan set to ${json.account.planName}.`,
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Plan update failed",
        detail: err instanceof Error ? err.message : "Failed to switch plan.",
      });
    } finally {
      setPlanSaving(false);
    }
  };

  const handleCheckMicrophone = async () => {
    setMicStatus("checking");
    const result = await requestAndVerifyMicrophone();
    if (result.ok) {
      setMicStatus("granted");
      setMicDetail(result.detail);
      pushToast({
        tone: "success",
        title: "Microphone ready",
        detail: result.detail,
      });
    } else {
      setMicStatus(result.status);
      setMicDetail(result.error);
      pushToast({
        tone: "error",
        title: "Microphone check failed",
        detail: result.error,
      });
    }
  };

  const handleIncomingInvite = useCallback(
    (invitation: Invitation) => {
      const remoteUser = invitation.remoteIdentity?.uri?.user ?? "unknown";
      const displayName = invitation.remoteIdentity?.displayName ?? null;
      const formattedRemote = /^[1-9][0-9]{6,14}$/.test(remoteUser)
        ? `+${remoteUser}`
        : remoteUser;

      if (sessionRef.current || incomingInviteRef.current) {
        void invitation.reject({ statusCode: 486, reasonPhrase: "Busy Here" }).catch(() => {});
        return;
      }

      incomingInviteRef.current = invitation;
      setIncomingCall({ remoteParty: formattedRemote, displayName });
      setStatusDetail(`Incoming call from ${displayName ?? formattedRemote}`);

      void import("sip.js").then(({ SessionState }) => {
        invitation.stateChange.addListener((newState) => {
          if (newState === SessionState.Terminated && incomingInviteRef.current === invitation) {
            incomingInviteRef.current = null;
            setIncomingCall(null);
            setStatusDetail("Incoming call cancelled before answer.");
            appendCallHistory({
              startedAt: new Date().toISOString(),
              direction: "inbound",
              remoteParty: formattedRemote,
              callerId: activeGatewaySessionRef.current?.callerIdFormatted ?? null,
              gatewayLabel: activeGatewaySessionRef.current?.gatewayLabel ?? "Siperb Gateway",
              status: "declined",
              durationSeconds: 0,
              detail: "Cancelled or timed out before answer",
            });
          }
        });
      });
    },
    [appendCallHistory]
  );

  const startActiveTimer = useCallback(
    (maxSeconds: number, onLimitReached: () => void) => {
      stopCallTimer();
      callSecondsRef.current = 0;
      setCallSeconds(0);
      timerRef.current = setInterval(() => {
        callSecondsRef.current += 1;
        setCallSeconds(callSecondsRef.current);
        if (callSecondsRef.current >= maxSeconds) {
          stopCallTimer();
          onLimitReached();
        }
      }, 1000);
    },
    [stopCallTimer]
  );

  const handleAnswerIncoming = async () => {
    const invitation = incomingInviteRef.current;
    if (!invitation) return;

    setCallError(null);
    setCallStatus("checking_mic");
    setStatusDetail("Checking browser microphone before answering...");
    const micCheck = await requestAndVerifyMicrophone();
    if (!micCheck.ok) {
      setMicStatus(micCheck.status);
      setMicDetail(micCheck.error);
      setCallError(micCheck.error);
      setCallStatus("failed");
      return;
    }
    setMicStatus("granted");
    setMicDetail(micCheck.detail);

    const { SessionState } = await import("sip.js");
    const remoteUser = invitation.remoteIdentity?.uri?.user ?? "unknown";
    const remoteParty = /^[1-9][0-9]{6,14}$/.test(remoteUser)
      ? `+${remoteUser}`
      : remoteUser;
    const gatewayLabel = activeGatewaySessionRef.current?.gatewayLabel ?? "Siperb Gateway";
    const maxSec = state?.webrtc?.maxCallDurationSeconds ?? 3600;
    const startedAt = new Date().toISOString();

    incomingInviteRef.current = null;
    setIncomingCall(null);
    sessionRef.current = invitation;

    invitation.stateChange.addListener((newState) => {
      if (newState === SessionState.Established) {
        setCallStatus("in_call");
        setStatusDetail(`Connected (Inbound ${remoteParty})`);
        startActiveTimer(maxSec, () => {
          setStatusDetail(`Reached ${maxSec}s call limit; disconnecting.`);
          void handleHangUp();
        });
        const sdh = invitation.sessionDescriptionHandler as
          | {
              remoteMediaStream?: MediaStream;
              peerConnection?: RTCPeerConnection;
            }
          | undefined;
        if (sdh?.peerConnection) {
          setIceStatus(sdh.peerConnection.iceConnectionState);
          sdh.peerConnection.addEventListener("iceconnectionstatechange", () => {
            setIceStatus(sdh.peerConnection?.iceConnectionState ?? "unknown");
          });
        }
        if (sdh?.remoteMediaStream && audioRef.current) {
          audioRef.current.srcObject = sdh.remoteMediaStream;
          void audioRef.current.play().catch(() => {});
        }
      } else if (newState === SessionState.Terminated) {
        stopCallTimer();
        sessionRef.current = null;
        setOnHold(false);
        setIceStatus("closed");
        setCallStatus("ended");
        setStatusDetail("Inbound call ended");
        appendCallHistory({
          startedAt,
          direction: "inbound",
          remoteParty,
          callerId: activeGatewaySessionRef.current?.callerIdFormatted ?? null,
          gatewayLabel,
          status: "ended",
          durationSeconds: callSecondsRef.current,
          detail: "Completed inbound SIP call",
        });
      }
    });

    try {
      await invitation.accept({
        sessionDescriptionHandlerOptions: {
          constraints: { audio: true, video: false },
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not answer incoming call.";
      setCallError(msg);
      setCallStatus("failed");
      setStatusDetail(msg);
      sessionRef.current = null;
    }
  };

  const handleDeclineIncoming = async () => {
    const invitation = incomingInviteRef.current;
    if (!invitation) return;
    const remoteUser = invitation.remoteIdentity?.uri?.user ?? "unknown";
    const remoteParty = /^[1-9][0-9]{6,14}$/.test(remoteUser)
      ? `+${remoteUser}`
      : remoteUser;
    incomingInviteRef.current = null;
    setIncomingCall(null);
    try {
      await invitation.reject({ statusCode: 486, reasonPhrase: "Busy Here" });
    } catch {
      // Ignore reject errors if already cancelled
    }
    appendCallHistory({
      startedAt: new Date().toISOString(),
      direction: "inbound",
      remoteParty,
      callerId: activeGatewaySessionRef.current?.callerIdFormatted ?? null,
      gatewayLabel: activeGatewaySessionRef.current?.gatewayLabel ?? "Siperb Gateway",
      status: "declined",
      durationSeconds: 0,
      detail: "Declined in MyWave console",
    });
  };

  const handleConnectAndRegister = async () => {
    if (!state?.wssConfigured) {
      pushToast({
        tone: "error",
        title: "WebRTC gateway unconfigured",
        detail:
          "Configure Siperb (SIPERB_PAT + Script device) or a self-hosted Asterisk/FreeSWITCH gateway first (see Diagnostics).",
      });
      return;
    }
    const sipId = Number.parseInt(selectedSipId, 10);
    if (!Number.isInteger(sipId) || sipId < 1) return;

    setCallError(null);
    setGatewayBusy(true);
    setStatusDetail("Connecting to WSS and registering SIP UA...");
    try {
      const res = await fetch("/api/sip-calling", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "provision_registration",
          sip_account_id: sipId,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        session?: WebRtcProvisionedSession;
      };
      if (!res.ok || !json.success || !json.session) {
        throw new Error(json.message ?? "Could not provision SIP WebRTC session.");
      }

      await cleanupSipUa();
      const { userAgent, registerer } = await connectAndRegisterSipUa({
        session: json.session,
        onTransportChange: (st, detail) => {
          setTransportStatus(st);
          if (detail) setStatusDetail(detail);
        },
        onRegistrationChange: (st, detail) => {
          setRegistrationStatus(st);
          if (detail) setStatusDetail(detail);
        },
        onIncomingInvite: handleIncomingInvite,
      });
      uaRef.current = userAgent;
      registererRef.current = registerer;
      activeGatewaySessionRef.current = json.session;
      pushToast({
        tone: "success",
        title: "SIP WebRTC registered",
        detail: `Connected to ${json.session.sipDomain} via ${json.session.gatewayLabel}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "SIP registration failed.";
      setCallError(msg);
      setStatusDetail(msg);
      pushToast({
        tone: "error",
        title: "Gateway registration failed",
        detail: msg,
      });
      await cleanupSipUa();
    } finally {
      setGatewayBusy(false);
    }
  };

  const handleDisconnectGateway = async () => {
    setGatewayBusy(true);
    await cleanupSipUa();
    setCallError(null);
    setCallStatus("idle");
    setStatusDetail("Disconnected from WSS gateway.");
    setGatewayBusy(false);
  };

  const handleStartCall = async (e: React.FormEvent) => {
    e.preventDefault();
    setCallError(null);
    const cleanPrefix = planDialPrefix.trim();
    if (cleanPrefix && !/^[0-9]{5}$/.test(cleanPrefix)) {
      setPlanPrefixError("SpoofWave plan dialing prefix must be blank or 5 digits.");
      return;
    }
    setPlanPrefixError(null);

    const composed = composeE164FromCountryAndInput(countryDialCode, destination);
    if (!composed.valid || !composed.digits || !composed.formatted) {
      setDestError(
        composed.error ?? "Enter a valid phone number with country code."
      );
      return;
    }
    const digits = composed.digits;
    const dialTargetUser = cleanPrefix ? `${cleanPrefix}${digits}` : digits;
    const formattedDest = composed.formatted;
    setDestError(null);

    const activeCaller = selectedCallerObj;
    if (
      !activeCaller ||
      !isCallerIdPermittedForSipAccount(activeCaller, selectedSipObj, accountCallerId)
    ) {
      pushToast({
        tone: "error",
        title: "Caller ID not assigned on SIP account",
        detail:
          "Use your SpoofWave-assigned SIP Caller ID or assign a number to your SIP account via Manage Caller IDs first.",
      });
      return;
    }

    if (!state?.wssConfigured) {
      pushToast({
        tone: "error",
        title: "SIP-over-WebSocket unavailable",
        detail:
          "Configure Siperb (SIPERB_PAT + Script device) or a self-hosted Asterisk/FreeSWITCH gateway (see /diagnostics) to enable calling.",
      });
      return;
    }

    const sipId = Number.parseInt(selectedSipId, 10);
    if (!Number.isInteger(sipId) || sipId < 1 || !selectedSipObj || selectedSipObj.status !== 1) {
      pushToast({
        tone: "error",
        title: "Active SIP account required",
        detail: "Select an active SIP account first.",
      });
      return;
    }

    // 1. Verify microphone access before provisioning credentials
    setCallStatus("checking_mic");
    setStatusDetail("Checking browser microphone access...");
    setMicStatus("checking");
    const micCheck = await requestAndVerifyMicrophone();
    if (!micCheck.ok) {
      setMicStatus(micCheck.status);
      setMicDetail(micCheck.error);
      setCallError(micCheck.error);
      setCallStatus("failed");
      setStatusDetail(micCheck.error);
      pushToast({
        tone: "error",
        title: "Microphone permission required",
        detail: micCheck.error,
      });
      return;
    }
    setMicStatus("granted");
    setMicDetail(micCheck.detail);

    setCallStatus("connecting_ws");
    setStatusDetail("Provisioning WebRTC SIP session on server...");
    callSecondsRef.current = 0;
    setCallSeconds(0);
    setMuted(false);
    setOnHold(false);

    const startedAt = new Date().toISOString();
    let activeGatewayLabel = "WebRTC Gateway";

    try {
      const res = await fetch("/api/sip-calling", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "provision_call",
          sip_account_id: sipId,
          caller_id: activeCaller.digits,
          destination: formattedDest,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        session?: WebRtcProvisionedSession;
      };
      if (!res.ok || !json.success || !json.session) {
        throw new Error(json.message ?? "Could not start SIP WebSocket session.");
      }

      const sessionCfg = json.session;
      activeGatewayLabel = sessionCfg.gatewayLabel;
      const maxSec =
        sessionCfg.maxCallDurationSeconds ??
        state?.webrtc?.maxCallDurationSeconds ??
        3600;
      const { UserAgent, SessionState } = await import("sip.js");

      // Re-use already registered UA only if it matches current SIP/gateway session; else reconnect cleanly
      let ua = uaRef.current;
      const existingCfg = activeGatewaySessionRef.current;
      if (
        !ua ||
        !ua.transport.isConnected() ||
        registrationStatus !== "registered" ||
        !existingCfg ||
        existingCfg.sipAccountId !== sessionCfg.sipAccountId ||
        existingCfg.wssUrl !== sessionCfg.wssUrl
      ) {
        await cleanupSipUa();
        setCallStatus("registering");
        const registered = await connectAndRegisterSipUa({
          session: sessionCfg,
          onTransportChange: (st, detail) => {
            setTransportStatus(st);
            if (detail) setStatusDetail(detail);
          },
          onRegistrationChange: (st, detail) => {
            setRegistrationStatus(st);
            if (detail) setStatusDetail(detail);
          },
          onIncomingInvite: handleIncomingInvite,
        });
        ua = registered.userAgent;
        uaRef.current = registered.userAgent;
        registererRef.current = registered.registerer;
        activeGatewaySessionRef.current = sessionCfg;
      } else {
        activeGatewaySessionRef.current = sessionCfg;
      }

      const targetUri = UserAgent.makeURI(
        `sip:${dialTargetUser}@${sessionCfg.sipDomain}`
      );
      if (!targetUri) {
        throw new Error("Invalid SIP destination URI.");
      }

      // IMPORTANT: SIP.js Inviter reads initial INVITE extraHeaders (X-Siperb-Sid, X-Siperb-Uid, SipJwt)
      // from constructor options, NOT inviter.invite({ requestOptions }).
      const inviter = await createAuthorizedSipInviter({
        userAgent: ua,
        targetUri,
        extraHeaders: sessionCfg.extraHeaders,
      });
      sessionRef.current = inviter;
      let rejectedReason: string | null = null;
      let rejectedBanner: string | null = null;
      let wasEstablished = false;

      inviter.stateChange.addListener((newState) => {
        if (newState === SessionState.Establishing) {
          setCallStatus("ringing");
          setStatusDetail(`Ringing ${formattedDest} via ${sessionCfg.gatewayLabel}...`);
          const sdh = inviter.sessionDescriptionHandler as
            | { peerConnection?: RTCPeerConnection }
            | undefined;
          const pc = sdh?.peerConnection;
          if (pc) {
            setIceStatus(pc.iceConnectionState);
            pc.addEventListener("iceconnectionstatechange", () => {
              setIceStatus(pc.iceConnectionState);
            });
          }
        } else if (newState === SessionState.Established) {
          // Only mark connected when real SIP 200 OK + ACK / Established triggers
          wasEstablished = true;
          setCallStatus("in_call");
          setStatusDetail(`Connected to ${formattedDest}`);
          startActiveTimer(maxSec, () => {
            setStatusDetail(`Reached ${maxSec}s call limit; disconnecting.`);
            void handleHangUp();
          });

          const sdh = inviter.sessionDescriptionHandler as
            | {
                remoteMediaStream?: MediaStream;
                peerConnection?: RTCPeerConnection;
              }
            | undefined;
          if (sdh?.peerConnection) {
            setIceStatus(sdh.peerConnection.iceConnectionState);
          }
          if (sdh?.remoteMediaStream && audioRef.current) {
            audioRef.current.srcObject = sdh.remoteMediaStream;
            void audioRef.current.play().catch(() => {});
          }
        } else if (newState === SessionState.Terminated) {
          stopCallTimer();
          sessionRef.current = null;
          setOnHold(false);
          setIceStatus("closed");
          if (rejectedReason) {
            setCallStatus("failed");
            setCallError(rejectedBanner ?? rejectedReason);
            setStatusDetail(rejectedReason);
            appendCallHistory({
              startedAt,
              direction: "outbound",
              remoteParty: formattedDest,
              callerId: activeCaller.formatted,
              gatewayLabel: sessionCfg.gatewayLabel,
              status: "failed",
              durationSeconds: 0,
              detail: rejectedReason,
            });
          } else {
            setCallStatus("ended");
            setStatusDetail("Call ended");
            appendCallHistory({
              startedAt,
              direction: "outbound",
              remoteParty: formattedDest,
              callerId: activeCaller.formatted,
              gatewayLabel: sessionCfg.gatewayLabel,
              status: wasEstablished ? "ended" : "declined",
              durationSeconds: callSecondsRef.current,
              detail: wasEstablished
                ? `Connected for ${formatSeconds(callSecondsRef.current)}`
                : "Cancelled before answer",
            });
          }
        }
      });

      setCallStatus("dialing");
      setStatusDetail(`Sending SIP INVITE to ${formattedDest}...`);
      await inviter.invite({
        sessionDescriptionHandlerOptions: {
          constraints: { audio: true, video: false },
        },
        requestDelegate: {
          onTrying: () => {
            setStatusDetail(`SIP 100 Trying (${formattedDest})...`);
          },
          onProgress: (response) => {
            setCallStatus("ringing");
            setStatusDetail(
              `SIP ${response.message.statusCode ?? 180} ${
                response.message.reasonPhrase ?? "Ringing"
              } (${formattedDest})...`
            );
          },
          onReject: (response) => {
            const baseMsg = formatSipResponseError("Call rejected by SIP server", response);
            const statusCode = response.message.statusCode;
            const balanceZero = Boolean(
              state?.account && state.account.balanceNumber <= 0
            );
            const hint =
              statusCode === 404
                ? balanceZero
                  ? " Siperb authenticated and delivered INVITE to sip.spoofwave.com (100 Trying), and SpoofWave Asterisk (context: billing) rejected the route with 404 because your SpoofWave balance is $0.0000 USD. Top up your SpoofWave account or verify destination coverage."
                  : ` SpoofWave Asterisk authenticated your SIP account (100 Trying) and returned 404. Verify the number is covered on Plan #${state?.account?.planId ?? "?"} or enter the 5-digit plan dialing prefix from SpoofWave Plans.`
                : "";
            const fullMsg = `${baseMsg}.${hint}`;
            rejectedReason = baseMsg;
            rejectedBanner = fullMsg;
            setCallError(fullMsg);
            setCallStatus("failed");
            setStatusDetail(baseMsg);
            pushToast({
              tone: "error",
              title: "SIP call rejected",
              detail: fullMsg,
            });
          },
        },
      });
    } catch (err) {
      setCallStatus("failed");
      const msg = err instanceof Error ? err.message : "SIP call failed.";
      setCallError(msg);
      setStatusDetail(msg);
      appendCallHistory({
        startedAt,
        direction: "outbound",
        remoteParty: formattedDest,
        callerId: activeCaller.formatted,
        gatewayLabel: activeGatewayLabel,
        status: "failed",
        durationSeconds: 0,
        detail: msg,
      });
      pushToast({ tone: "error", title: "SIP call failed", detail: msg });
      sessionRef.current = null;
    }
  };

  const handleKeypadPress = async (key: string) => {
    if ((callStatus === "in_call" || callStatus === "on_hold") && sessionRef.current) {
      try {
        const extraHeaders = activeGatewaySessionRef.current?.extraHeaders;
        await sessionRef.current.info({
          requestOptions: {
            ...(extraHeaders && extraHeaders.length > 0 ? { extraHeaders } : {}),
            body: {
              contentDisposition: "render",
              contentType: "application/dtmf-relay",
              content: `Signal=${key}\r\nDuration=160`,
            },
          },
        });
      } catch {
        // Ignore DTMF send failure on unsupported endpoints
      }
      return;
    }
    if (/^[0-9]$/.test(key)) {
      setDestination((prev) => `${prev}${key}`);
      if (destError) setDestError(null);
    }
  };

  const handleToggleMute = () => {
    const sdh = sessionRef.current?.sessionDescriptionHandler as
      | { localMediaStream?: MediaStream }
      | undefined;
    const tracks = sdh?.localMediaStream?.getAudioTracks() ?? [];
    if (tracks.length === 0) return;
    const nextMuted = !muted;
    for (const track of tracks) {
      track.enabled = onHold ? false : !nextMuted;
    }
    setMuted(nextMuted);
  };

  const handleToggleHold = async () => {
    const active = sessionRef.current;
    if (!active || (callStatus !== "in_call" && callStatus !== "on_hold")) return;
    const nextHold = !onHold;
    setHoldBusy(true);
    try {
      await toggleSipSessionHold({
        session: active,
        hold: nextHold,
        keepMuted: muted,
        extraHeaders: activeGatewaySessionRef.current?.extraHeaders,
      });
      setOnHold(nextHold);
      setCallStatus(nextHold ? "on_hold" : "in_call");
      setStatusDetail(nextHold ? "Call placed on hold (SIP re-INVITE)" : "Call resumed");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not toggle call hold.";
      setCallError(msg);
      pushToast({ tone: "error", title: "Hold action failed", detail: msg });
    } finally {
      setHoldBusy(false);
    }
  };

  const handleHangUp = async () => {
    const active = sessionRef.current;
    if (!active) {
      setCallStatus("idle");
      setStatusDetail("Idle");
      await cleanupSipUa();
      return;
    }
    try {
      const { SessionState } = await import("sip.js");
      const extraHeaders = activeGatewaySessionRef.current?.extraHeaders;
      if (active.state === SessionState.Established) {
        await active.bye(
          extraHeaders && extraHeaders.length > 0
            ? { requestOptions: { extraHeaders } }
            : undefined
        );
      } else if ("cancel" in active && typeof (active as Inviter).cancel === "function") {
        await (active as Inviter).cancel(
          extraHeaders && extraHeaders.length > 0 ? { extraHeaders } : undefined
        );
      }
    } catch {
      // Ignore hang-up race errors
    } finally {
      stopCallTimer();
      sessionRef.current = null;
      setOnHold(false);
      setCallStatus("ended");
      setStatusDetail("Call terminated");
      await cleanupSipUa();
    }
  };

  const gwMode = state?.webrtc?.gatewayMode ?? "disabled";
  const isSiperbGateway = gwMode === "siperb";
  const isSelfHostedGateway =
    isSiperbGateway || gwMode === "asterisk" || gwMode === "freeswitch";
  const allSipAccounts = state?.account?.sipAccounts ?? [];
  const dynamicAccounts = allSipAccounts.filter((a) => a.mode === "dynamic");
  const selectableSipAccounts = isSelfHostedGateway
    ? allSipAccounts
    : dynamicAccounts;
  const selectedSipObj =
    selectableSipAccounts.find((a) => String(a.id) === selectedSipId) ?? null;
  const accountCallerId = state?.account?.callerId ?? null;

  const isActiveCall =
    callStatus === "checking_mic" ||
    callStatus === "connecting_ws" ||
    callStatus === "registering" ||
    callStatus === "dialing" ||
    callStatus === "ringing" ||
    callStatus === "in_call" ||
    callStatus === "on_hold";

  const callerIds = state?.callerIds ?? [];
  const permittedCallerIdsForSip = callerIds.filter((c) =>
    isCallerIdPermittedForSipAccount(c, selectedSipObj, accountCallerId)
  );
  const selectedCallerObj =
    permittedCallerIdsForSip.find((c) => c.digits === selectedCallerId) ??
    resolveAutoCallerIdForSipAccount({
      inventory: callerIds,
      sipAccount: selectedSipObj,
      accountCallerId,
    });
  const sipSupportsConnection = Boolean(
    state?.wssConfigured &&
      selectedSipObj &&
      selectedSipObj.status === 1 &&
      (isSelfHostedGateway || selectedSipObj.mode === "dynamic")
  );
  const callerPermittedForCall = Boolean(
    selectedCallerObj &&
      isCallerIdPermittedForSipAccount(
        selectedCallerObj,
        selectedSipObj,
        accountCallerId
      )
  );

  const handleSipAccountChange = (nextSipId: string) => {
    setSelectedSipId(nextSipId);
    const nextSip =
      selectableSipAccounts.find((a) => String(a.id) === nextSipId) ?? null;
    const autoCaller = resolveAutoCallerIdForSipAccount({
      inventory: callerIds,
      sipAccount: nextSip,
      accountCallerId,
    });
    setSelectedCallerId(autoCaller?.digits ?? "");
    setEditingCallerName(false);
    setCallerNameError(null);
  };

  const openInlineNameEdit = () => {
    if (!selectedCallerObj) return;
    setCallerNameDraft(selectedCallerObj.label);
    setCallerNameError(null);
    setEditingCallerName(true);
    setTimeout(() => {
      callerNameInputRef.current?.focus();
    }, 0);
  };

  const handleSaveCallerDisplayName = async () => {
    if (!selectedCallerObj) return;
    const trimmed = callerNameDraft.trim();
    if (!trimmed || trimmed.length > 40) {
      setCallerNameError("Display name must be between 1 and 40 characters.");
      callerNameInputRef.current?.focus();
      return;
    }

    setSavingCallerName(true);
    setCallerNameError(null);
    try {
      const res = await fetch("/api/caller-ids", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "rename",
          id: selectedCallerObj.id,
          label: trimmed,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        inventory?: CallerIdInventoryItem[];
      };
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Could not update display name.");
      }

      if (json.inventory) {
        setState((prev) => (prev ? { ...prev, callerIds: json.inventory! } : prev));
      }
      setEditingCallerName(false);
      pushToast({
        tone: "success",
        title: "Display name updated",
        detail: `${selectedCallerObj.formatted} is now labeled "${trimmed}".`,
      });
    } catch (err) {
      setCallerNameError(
        err instanceof Error ? err.message : "Could not update display name."
      );
    } finally {
      setSavingCallerName(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-slate-50 sm:text-3xl">
              SIP Calling
            </h1>
            {state?.account && (
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${
                  state.account.balanceNumber > 0
                    ? "border-emerald-500/35 bg-emerald-950/35 text-emerald-300"
                    : "border-amber-500/35 bg-amber-950/35 text-amber-200"
                }`}
              >
                ${state.account.balance} USD
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-400 sm:text-sm sm:text-slate-300">
            WebRTC dialer · Verified Caller IDs &amp; live tariffs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/diagnostics"
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-sky-500/35 bg-sky-950/35 px-3.5 py-2 text-xs font-medium text-sky-200 hover:bg-sky-900/45 sm:flex-initial sm:text-sm"
          >
            <Stethoscope className="h-4 w-4" aria-hidden="true" />
            <span>Diagnostics</span>
          </Link>

          <button
            type="button"
            onClick={() => void loadCallingState()}
            disabled={loading}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-3.5 py-2 text-xs font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-60 sm:flex-initial sm:text-sm"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Sync Status</span>
          </button>
        </div>
      </div>

      {error && (
        <ProviderNotice
          tone="warning"
          title="Could not load calling workspace"
          description={error}
        />
      )}

      {state?.providerGap && (
        <ProviderNotice
          tone="warning"
          title={state.providerGap.title}
          description={state.providerGap.description}
          details={
            isSiperbGateway
              ? [
                  "Siperb browser WebRTC requires an enabled Script device (Platform: script, RegistrationMode: Proxy) plus SIPERB_PAT in server environment variables.",
                  "Check Diagnostics (/diagnostics) to inspect live Siperb Script device provisioning, WSS URL, and OutboundRegistration connection health.",
                ]
              : [
                  "SpoofWave SIP uses standard UDP on sip.spoofwave.com:5060 without native browser WSS.",
                  "Hosted fix (no VPS): set ALLOW_BROWSER_SIP_WS=true + SIPERB_PAT (Siperb Proxy + webwave OutboundRegistration), or inspect live checks on /diagnostics.",
                ]
          }
        />
      )}

      {/* Hosted Siperb + SpoofWave SIP Trunk Strip */}
      {(state?.siperb || state?.spoofwaveTrunk) && (
        <section className="rounded-2xl border border-[var(--mw-border)] bg-[#081020] p-3.5 sm:p-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="mt-0.5 rounded-xl border border-sky-500/30 bg-sky-950/35 p-2 text-sky-300 shrink-0">
                <Server className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge
                    variant={
                      isSiperbGateway && state?.siperb?.apiReachable
                        ? state.wssConfigured
                          ? "success"
                          : "warning"
                        : state?.wssConfigured
                          ? "info"
                          : "neutral"
                    }
                    label={
                      isSiperbGateway
                        ? state.wssConfigured
                          ? `Siperb WSS (${state.siperb?.targetConnection?.name ?? "webwave"})`
                          : "Siperb Setup Partial"
                        : `SpoofWave ${state?.spoofwaveTrunk?.transport ?? "UDP"}`
                    }
                  />
                  {state?.account && Number.parseFloat(state.account.balance) <= 0 && (
                    <StatusBadge
                      variant="warning"
                      label="Balance $0.00 — Top up for PSTN"
                    />
                  )}
                </div>
                <p className="hidden text-xs text-slate-400 sm:block">
                  WebRTC WSS →{" "}
                  <span className="font-mono text-slate-200">
                    {state?.siperb?.targetConnection?.sbcHost ??
                      state?.siperb?.wssUrlMasked ??
                      "Siperb SBC Pending"}
                  </span>{" "}
                  →{" "}
                  <span className="font-mono text-slate-200">
                    {state?.spoofwaveTrunk?.domain ?? "sip.spoofwave.com"}:
                    {state?.spoofwaveTrunk?.port ?? 5060}{" "}
                    {state?.spoofwaveTrunk?.transport ?? "UDP"}
                  </span>
                  {state?.siperb?.targetConnection
                    ? ` · Connection "${state.siperb.targetConnection.name}": ${state.siperb.targetConnection.statusLabel}`
                    : ""}
                </p>
              </div>
            </div>

            <Link
              href="/diagnostics"
              className="hidden sm:inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-950/30 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-900/40"
            >
              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
              <span>8-Layer Diagnostics</span>
            </Link>
          </div>
        </section>
      )}

      {/* Incoming Call Notification Banner (when registered UA receives SIP INVITE) */}
      {incomingCall && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-emerald-500/45 bg-emerald-950/40 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-emerald-500/20 p-2.5 text-emerald-300">
              <PhoneIncoming className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-emerald-100">
                Incoming SIP Call
              </p>
              <p className="font-mono text-xs text-emerald-200">
                {incomingCall.displayName
                  ? `${incomingCall.displayName} (${incomingCall.remoteParty})`
                  : incomingCall.remoteParty}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleAnswerIncoming()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Answer</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDeclineIncoming()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
            >
              <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Decline</span>
            </button>
          </div>
        </div>
      )}

      {/* Call Error Banner */}
      {callError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-950/35 p-4 text-xs text-rose-100"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <div>
              <p className="font-semibold text-rose-100">Call Setup / SIP Error</p>
              <p className="mt-0.5 text-rose-200">{callError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCallError(null)}
            className="rounded-lg border border-rose-500/35 px-2 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-900/40"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Softphone Dialer Card — First on mobile for instant one-handed dialing, Right column on desktop */}
        <section className="mw-card order-1 min-w-0 lg:order-2 lg:col-span-5 rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-4 sm:p-5 space-y-4">
          {/* Compact Live Status, Timer & Connection Quick Bar */}
          <div className="rounded-2xl border border-[var(--mw-border)] bg-[#081020] p-3.5 space-y-2.5">
            <div className="sr-only" aria-live="polite">
              {`Call status: ${callStatus.replace("_", " ")}. ${statusDetail}`}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2.5 min-w-0">
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-50">
                  {formatSeconds(callSeconds)}
                </p>
                <span className="truncate text-xs text-slate-400">
                  {statusDetail}
                </span>
              </div>
              {state?.wssConfigured ? (
                <StatusBadge
                  variant={
                    callStatus === "in_call"
                      ? "success"
                      : callStatus === "on_hold"
                        ? "warning"
                        : callStatus === "failed"
                          ? "danger"
                          : callStatus === "ended"
                            ? "neutral"
                            : "info"
                  }
                  label={callStatus.replace("_", " ").toUpperCase()}
                />
              ) : (
                <StatusBadge variant="warning" label="WSS MISSING" />
              )}
            </div>

            {/* One-tap Connection, Mic & Caller ID Quick Strip */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {registrationStatus === "registered" ? (
                <button
                  type="button"
                  onClick={() => void handleDisconnectGateway()}
                  disabled={gatewayBusy || isActiveCall}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-950/30 px-2.5 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-900/40 disabled:opacity-50"
                >
                  <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>SIP Connected · Tap to Disconnect</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConnectAndRegister()}
                  disabled={!state?.wssConfigured || gatewayBusy || isActiveCall}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-950/35 px-2.5 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-900/45 disabled:opacity-45"
                >
                  <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{gatewayBusy ? "Connecting..." : "Connect & Register"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCheckMicrophone()}
                disabled={micStatus === "checking" || isActiveCall}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
                  micStatus === "granted"
                    ? "border-emerald-500/30 bg-emerald-950/20 text-emerald-300 hover:bg-emerald-950/35"
                    : micStatus === "denied" || micStatus === "insecure_context"
                      ? "border-rose-500/35 bg-rose-950/25 text-rose-300 hover:bg-rose-950/40"
                      : "border-[var(--mw-border-strong)] bg-slate-900 text-slate-200 hover:bg-slate-800"
                }`}
              >
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {micStatus === "granted"
                    ? "Mic Ready"
                    : micStatus === "checking"
                      ? "Checking..."
                      : "Check Mic"}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--mw-border)] pt-2 text-[11px] text-slate-300">
              <span className="truncate">
                CID:{" "}
                {selectedCallerObj ? (
                  <strong className="font-mono text-sky-300">
                    {selectedCallerObj.formatted}
                  </strong>
                ) : (
                  <span className="text-amber-300">Assign Caller ID</span>
                )}{" "}
                <span className="text-slate-400">
                  · SIP #{selectedSipObj?.id ?? "—"}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setManageCallerIdsOpen(true)}
                className="font-semibold text-sky-400 underline underline-offset-2 hover:text-sky-300"
              >
                Caller IDs
              </button>
            </div>
          </div>

          <form onSubmit={handleStartCall} className="space-y-3.5">
            {/* Phone Number Entry & Country Selector (>=16px on mobile to avoid iOS zoom) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={destInputId}
                  className="block text-xs font-medium text-slate-300"
                >
                  Destination Number{" "}
                  <span aria-hidden="true" className="text-sky-400">
                    *
                  </span>
                </label>
                <span className="text-[11px] text-slate-400">
                  Local digits or +E.164
                </span>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <div className="col-span-5 min-w-0">
                  <label htmlFor={countrySelectId} className="sr-only">
                    Destination Country Code
                  </label>
                  <select
                    id={countrySelectId}
                    value={countryDialCode}
                    onChange={(e) => {
                      setCountryDialCode(e.target.value);
                      if (destError) setDestError(null);
                    }}
                    disabled={isActiveCall}
                    className="mw-select min-h-12 w-full min-w-0 text-base sm:text-sm"
                  >
                    {COUNTRY_DIAL_CODES.map((c) => (
                      <option key={`${c.iso}-${c.dialCode}`} value={c.dialCode}>
                        {c.iso} (+{c.dialCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-7 min-w-0">
                  <input
                    id={destInputId}
                    type="tel"
                    inputMode="tel"
                    size={1}
                    value={destination}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDestination(val);
                      if (destError) setDestError(null);
                      const matched = splitE164IntoCountryAndLocal(val);
                      if (matched) setCountryDialCode(matched.dialCode);
                    }}
                    aria-invalid={destError ? "true" : "false"}
                    aria-describedby={destError ? destErrorId : undefined}
                    placeholder="Phone or +code"
                    disabled={isActiveCall}
                    className={`mw-input min-h-12 w-full min-w-0 font-mono text-base sm:text-lg ${
                      destError ? "user-invalid-fallback" : ""
                    }`}
                  />
                </div>
              </div>

              {destError && (
                <p id={destErrorId} className="text-xs text-rose-300">
                  {destError}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => void handleCheckRate()}
                  disabled={rateLoading || !destination.trim()}
                  className="min-h-10 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-50"
                >
                  {rateLoading ? "Checking..." : "Check Rate"}
                </button>
                <button
                  type="button"
                  onClick={() => setHlrConfirmOpen(true)}
                  disabled={!destination.trim() || hlrBusy}
                  className="min-h-10 rounded-xl border border-sky-500/35 bg-sky-950/35 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-900/40 disabled:opacity-50"
                >
                  HLR ($0.01)
                </button>
              </div>
            </div>

            {rateCheckedFor && (
              <div className="rounded-xl border border-blue-500/30 bg-[#081020] p-3 text-xs">
                {rateMatch ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-200">
                      <strong>{rateMatch.destination}</strong> (+{rateMatch.prefix})
                    </span>
                    <span className="font-mono font-semibold text-emerald-300">
                      ${rateMatch.rateFormatted} USD/min ({rateMatch.initBlock}s/
                      {rateMatch.billingBlock}s)
                    </span>
                  </div>
                ) : (
                  <span className="text-amber-200">
                    No rate match found for +{rateCheckedFor} on selected plan.
                  </span>
                )}
              </div>
            )}

            {hlrJob && (
              <div className="rounded-xl border border-sky-500/30 bg-[#081020] p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sky-300">
                    HLR Job #{hlrJob.job.id.slice(0, 10)}…
                  </span>
                  <StatusBadge
                    variant={hlrJob.job.state === "complete" ? "success" : "warning"}
                    label={hlrJob.job.state}
                  />
                </div>
                {hlrJob.job.results?.[0] && (
                  <p className="font-mono text-slate-200">
                    Valid: {String(hlrJob.job.results[0].valid)} · Network:{" "}
                    {hlrJob.job.results[0].network ?? "—"} · Country:{" "}
                    {hlrJob.job.results[0].country ?? "—"}
                  </p>
                )}
              </div>
            )}

            {/* Big Touch-Friendly 3x4 Keypad */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  {callStatus === "in_call" || callStatus === "on_hold"
                    ? "Live DTMF Keypad"
                    : "Dialpad"}
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={isActiveCall || !destination}
                    onClick={() => {
                      setDestination("");
                      setDestError(null);
                      setRateMatch(null);
                      setRateCheckedFor(null);
                    }}
                    className="rounded px-1.5 py-0.5 hover:text-slate-100 disabled:opacity-40"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    aria-label="Backspace digit"
                    disabled={isActiveCall || !destination}
                    onClick={() => setDestination((prev) => prev.slice(0, -1))}
                    className="inline-flex min-h-8 min-w-9 items-center justify-center rounded-lg border border-[var(--mw-border)] bg-[#081020] px-2 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                  >
                    <Delete className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {DIALPAD_ITEMS.map(({ key, sub }) => {
                  const isDtmfCapable = callStatus === "in_call" || callStatus === "on_hold";
                  const disabled = isDtmfCapable
                    ? false
                    : isActiveCall || !/^[0-9]$/.test(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={disabled}
                      onClick={() => void handleKeypadPress(key)}
                      aria-label={sub ? `Dial ${key} ${sub}` : `Dial ${key}`}
                      className="mw-touch-key flex min-h-14 flex-col items-center justify-center rounded-2xl border border-[var(--mw-border)] bg-[#081020] py-1.5 hover:border-blue-500/45 hover:bg-slate-800 disabled:opacity-45"
                    >
                      <span className="text-lg font-semibold font-mono text-slate-100 leading-tight">
                        {key}
                      </span>
                      {sub ? (
                        <span className="text-[9px] tracking-widest text-slate-400">
                          {sub}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Primary Call & In-Call Control Buttons */}
            <div className="space-y-2 pt-1">
              <button
                type="submit"
                disabled={
                  !sipSupportsConnection || !callerPermittedForCall || isActiveCall
                }
                className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 py-3 text-base font-semibold text-white shadow-lg shadow-blue-950/40 hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <PhoneCall className="h-5 w-5" aria-hidden="true" />
                <span>
                  {!state?.wssConfigured
                    ? isSiperbGateway
                      ? "Dial Disabled (Complete Siperb Setup)"
                      : "Dial Disabled (No WSS Gateway)"
                    : !selectedSipObj
                      ? "Dial Disabled (Select SIP Account)"
                      : selectedSipObj.status !== 1
                        ? "Dial Disabled (SIP Inactive)"
                        : !callerPermittedForCall
                          ? "Dial Blocked (Caller ID Not Permitted)"
                          : isActiveCall
                            ? onHold
                              ? "Call On Hold"
                              : "Call Active"
                            : "Place Call"}
                </span>
              </button>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleHold()}
                  disabled={
                    (callStatus !== "in_call" && callStatus !== "on_hold") || holdBusy
                  }
                  aria-pressed={onHold}
                  className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-2 py-2 text-xs font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-45 sm:text-sm"
                >
                  {onHold ? (
                    <Play className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Pause className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  )}
                  <span>{onHold ? "Resume" : "Hold"}</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleMute}
                  disabled={callStatus !== "in_call" && callStatus !== "on_hold"}
                  aria-pressed={muted}
                  className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-2 py-2 text-xs font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-45 sm:text-sm"
                >
                  {muted ? (
                    <MicOff className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  )}
                  <span>{muted ? "Unmute" : "Mute"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleHangUp()}
                  disabled={!isActiveCall}
                  className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-2 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-45 sm:text-sm"
                >
                  <PhoneOff className="h-4 w-4" aria-hidden="true" />
                  <span>End</span>
                </button>
              </div>
            </div>
          </form>
        </section>

        {/* Line Settings, Plans & Telemetry Column — Collapsible on Mobile, Always Open on Desktop */}
        <div className="order-2 min-w-0 lg:order-1 lg:col-span-7 space-y-5">
          <button
            type="button"
            onClick={() => setMobileSetupOpen((prev) => !prev)}
            aria-expanded={mobileSetupOpen}
            className="flex min-h-12 w-full max-w-full items-center justify-between gap-3 rounded-2xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-4 py-3 text-left lg:hidden"
          >
            <div className="min-w-0 flex-1 overflow-hidden">
              <p className="text-sm font-semibold text-slate-100">
                Line Settings, Plans &amp; Telemetry
              </p>
              <p className="truncate text-xs text-slate-400">
                SIP #{selectedSipObj?.id ?? "—"} · Plan #{state?.account?.planId ?? "—"} ·{" "}
                {transportStatus.toUpperCase()} / {registrationStatus.toUpperCase()}
              </p>
            </div>
            {mobileSetupOpen ? (
              <ChevronUp className="h-5 w-5 shrink-0 text-sky-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-5 w-5 shrink-0 text-sky-400" aria-hidden="true" />
            )}
          </button>

          <div className={mobileSetupOpen ? "min-w-0 space-y-5" : "hidden min-w-0 space-y-5 lg:block"}>
            {/* Card 1: SIP Line, Caller ID, Plan & Prefix */}
            <section className="mw-card min-w-0 rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-4 sm:p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-100">
                  Authorized Call Setup
                </h2>
                {state?.wssConfigured ? (
                  <StatusBadge
                    variant="success"
                    label={
                      isSiperbGateway
                        ? "Siperb Hosted WSS"
                        : isSelfHostedGateway
                          ? `WSS Gateway (${gwMode.toUpperCase()})`
                          : "WSS Gateway Configured"
                    }
                  />
                ) : (
                  <StatusBadge variant="neutral" label="WSS Gateway Unready" />
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <label
                    htmlFor={sipSelectId}
                    className="block truncate text-xs font-medium text-slate-300"
                  >
                    {isSelfHostedGateway
                      ? "Owned SIP Trunk Account"
                      : "Owned Dynamic SIP Account"}
                  </label>
                  <select
                    id={sipSelectId}
                    value={selectedSipId}
                    onChange={(e) => handleSipAccountChange(e.target.value)}
                    disabled={selectableSipAccounts.length === 0 || isActiveCall}
                    className="mw-select mt-1.5 w-full min-w-0 max-w-full truncate text-base sm:text-sm"
                  >
                    {selectableSipAccounts.length === 0 ? (
                      <option value="">No compatible SIP accounts</option>
                    ) : (
                      selectableSipAccounts.map((acc) => (
                        <option key={acc.id} value={String(acc.id)}>
                          #{acc.id} — {acc.username} ({acc.mode} · {acc.statusLabel})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={callerSelectId}
                      className="block truncate text-xs font-medium text-slate-300"
                    >
                      Outbound Caller ID
                    </label>
                    <button
                      type="button"
                      onClick={() => setManageCallerIdsOpen(true)}
                      className="shrink-0 whitespace-nowrap text-xs font-semibold text-sky-400 underline underline-offset-2 hover:text-sky-300"
                    >
                      Manage Caller IDs
                    </button>
                  </div>
                  <select
                    id={callerSelectId}
                    value={selectedCallerObj ? selectedCallerObj.digits : ""}
                    onChange={(e) => {
                      setSelectedCallerId(e.target.value);
                      setEditingCallerName(false);
                    }}
                    disabled={permittedCallerIdsForSip.length === 0 || isActiveCall}
                    className="mw-select mt-1.5 w-full min-w-0 max-w-full truncate font-mono text-base sm:text-sm"
                  >
                    {permittedCallerIdsForSip.length === 0 ? (
                      <option value="">No provider-permitted Caller ID for this SIP</option>
                    ) : null}
                    {callerIds.map((entry) => {
                      const permittedHere = isCallerIdPermittedForSipAccount(
                        entry,
                        selectedSipObj,
                        accountCallerId
                      );
                      const tag = entry.spoofwaveVerified
                        ? "Verified"
                        : permittedHere
                          ? "Assigned by SIP account"
                          : entry.providerAssigned
                            ? "Other SIP Account"
                            : entry.sources.includes("env_allowlist")
                              ? "Allowlist — Assign First"
                              : "Unverified · Blocked";
                      return (
                        <option
                          key={entry.id}
                          value={entry.digits}
                          disabled={!permittedHere}
                        >
                          {entry.formatted} — {entry.label} [{tag}]
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              {/* Active Caller ID Banner + Inline Display Name Edit */}
              <div className="rounded-xl border border-[var(--mw-border-strong)] bg-[#081020] p-3.5 space-y-2.5">
                {selectedCallerObj ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className="h-2 w-2 rounded-full bg-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Active Caller ID
                        </span>
                        <span className="font-mono text-sm font-bold text-sky-300">
                          {selectedCallerObj.formatted}
                        </span>
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          ({selectedCallerObj.label})
                        </span>
                        <StatusBadge
                          variant="success"
                          label={
                            selectedCallerObj.spoofwaveVerified
                              ? "Verified by SpoofWave"
                              : "Assigned by SIP account · No extra verification needed"
                          }
                          className="!whitespace-normal text-left max-w-full sm:!whitespace-nowrap"
                        />
                      </div>

                      {!editingCallerName && (
                        <button
                          type="button"
                          onClick={openInlineNameEdit}
                          disabled={isActiveCall}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-slate-800 disabled:opacity-50"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          <span>Edit Display Name</span>
                        </button>
                      )}
                    </div>

                    {editingCallerName && (
                      <div className="flex flex-col gap-2 border-t border-[var(--mw-border)] pt-2.5 sm:flex-row sm:items-end">
                        <div className="flex-1">
                          <label
                            htmlFor={callerNameInputId}
                            className="block text-[11px] font-medium text-slate-300"
                          >
                            Display Name for {selectedCallerObj.formatted}
                          </label>
                          <input
                            ref={callerNameInputRef}
                            id={callerNameInputId}
                            type="text"
                            maxLength={40}
                            value={callerNameDraft}
                            onChange={(e) => {
                              setCallerNameDraft(e.target.value);
                              if (callerNameError) setCallerNameError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                                  return;
                                }
                                void handleSaveCallerDisplayName();
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                setEditingCallerName(false);
                                setCallerNameError(null);
                              }
                            }}
                            aria-invalid={callerNameError ? "true" : "false"}
                            aria-describedby={callerNameError ? callerNameErrorId : undefined}
                            placeholder="e.g. Support Desk, Business Line"
                            className="mw-input mt-1 min-h-11 w-full text-base sm:text-sm"
                          />
                          {callerNameError && (
                            <p
                              id={callerNameErrorId}
                              role="alert"
                              className="mt-1 text-xs text-rose-300"
                            >
                              {callerNameError}
                            </p>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={savingCallerName}
                            onClick={() => void handleSaveCallerDisplayName()}
                            className="min-h-11 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                          >
                            {savingCallerName ? "Saving..." : "Save Name"}
                          </button>
                          <button
                            type="button"
                            disabled={savingCallerName}
                            onClick={() => {
                              setEditingCallerName(false);
                              setCallerNameError(null);
                            }}
                            className="min-h-11 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    <p className="text-[11px] leading-relaxed text-slate-300">
                      Assigned to SIP #{selectedSipObj?.id ?? "—"} (
                      {selectedSipObj?.username ?? "—"}) — selected automatically with no
                      extra MyWave verification needed.{" "}
                      {!state?.wssConfigured
                        ? "Dialing stays disabled until a compatible WebRTC WSS gateway (such as Siperb) is provisioned."
                        : selectedSipObj?.status !== 1
                          ? "Dialing is disabled while this SIP account is inactive."
                          : "Gateway WSS registration and Caller ID permissions are ready."}
                    </p>
                  </>
                ) : (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-amber-200">
                      No Caller ID is currently assigned on this SIP account. Open{" "}
                      <strong>Manage Caller IDs</strong> to assign a Caller ID you own to
                      this SIP account via SpoofWave.
                    </p>
                    <button
                      type="button"
                      onClick={() => setManageCallerIdsOpen(true)}
                      className="min-h-10 shrink-0 rounded-lg border border-sky-500/40 bg-sky-950/35 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-900/45"
                    >
                      Open Manage Caller IDs
                    </button>
                  </div>
                )}
              </div>

              {/* Plan Selector + Optional 5-Digit Prefix */}
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-[var(--mw-border)] bg-[#081020] p-4 sm:grid-cols-12 sm:items-end">
                <div className="min-w-0 sm:col-span-6">
                  <label
                    htmlFor={planSelectId}
                    className="block text-xs font-medium text-slate-300"
                  >
                    Billing Plan (Current:{" "}
                    <span className="text-sky-300">
                      {state?.account?.planName ?? "—"}
                    </span>
                    )
                  </label>
                  <select
                    id={planSelectId}
                    value={selectedPlanId}
                    onChange={(e) => setSelectedPlanId(e.target.value)}
                    disabled={plans.length === 0 || isActiveCall}
                    className="mw-select mt-1.5 w-full min-w-0 max-w-full truncate text-base sm:text-sm"
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        #{p.id} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0 sm:col-span-2">
                  <button
                    type="button"
                    onClick={() => setPlanConfirmOpen(true)}
                    disabled={
                      !selectedPlanId ||
                      selectedPlanId === String(state?.account?.planId) ||
                      isActiveCall
                    }
                    className="min-h-12 w-full rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-50"
                  >
                    Apply
                  </button>
                </div>

                <div className="min-w-0 sm:col-span-4">
                  <label
                    htmlFor={planPrefixInputId}
                    className="block text-[11px] font-medium text-slate-400"
                  >
                    Optional 5-Digit Prefix
                  </label>
                  <input
                    id={planPrefixInputId}
                    type="text"
                    inputMode="numeric"
                    size={1}
                    maxLength={5}
                    value={planDialPrefix}
                    onChange={(e) => {
                      setPlanDialPrefix(e.target.value.replace(/[^0-9]/g, ""));
                      if (planPrefixError) setPlanPrefixError(null);
                    }}
                    aria-invalid={planPrefixError ? "true" : "false"}
                    aria-describedby={planPrefixError ? planPrefixErrorId : undefined}
                    placeholder="5 digits"
                    disabled={isActiveCall}
                    className="mw-input mt-1.5 min-h-12 w-full min-w-0 font-mono text-base sm:text-sm"
                  />
                  {planPrefixError && (
                    <p id={planPrefixErrorId} className="mt-1 text-xs text-rose-300">
                      {planPrefixError}
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* Card 2: Detailed WebRTC Signal & Media Telemetry */}
            <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-sky-400" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-slate-100">
                    WebPhone Signal Telemetry
                  </h2>
                </div>
                {state?.webrtc?.maxCallDurationSeconds && (
                  <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    Limit {Math.round(state.webrtc.maxCallDurationSeconds / 60)}m
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3">
                  <span className="block text-[11px] text-slate-400">WSS Transport</span>
                  <span
                    className={`mt-0.5 block font-semibold ${
                      transportStatus === "connected"
                        ? "text-emerald-300"
                        : transportStatus === "error"
                          ? "text-rose-300"
                          : "text-slate-200"
                    }`}
                  >
                    {transportStatus.toUpperCase()}
                  </span>
                </div>
                <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3">
                  <span className="block text-[11px] text-slate-400">SIP Registration</span>
                  <span
                    className={`mt-0.5 block font-semibold ${
                      registrationStatus === "registered"
                        ? "text-emerald-300"
                        : registrationStatus === "failed"
                          ? "text-rose-300"
                          : "text-slate-200"
                    }`}
                  >
                    {registrationStatus.toUpperCase()}
                  </span>
                </div>
                <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3">
                  <span className="block text-[11px] text-slate-400">Microphone</span>
                  <span
                    className={`mt-0.5 block font-semibold ${
                      micStatus === "granted"
                        ? "text-emerald-300"
                        : micStatus === "denied" || micStatus === "insecure_context"
                          ? "text-rose-300"
                          : "text-amber-200"
                    }`}
                  >
                    {micStatus.replace("_", " ").toUpperCase()}
                  </span>
                </div>
                <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3">
                  <span className="block text-[11px] text-slate-400">ICE / STUN</span>
                  <span className="mt-0.5 block font-semibold text-sky-200">
                    {iceStatus !== "idle"
                      ? iceStatus.toUpperCase()
                      : state?.webrtc?.iceSummary.iceServersCount
                        ? `${state.webrtc.iceSummary.iceServersCount} Server(s)`
                        : "Default STUN"}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-3 text-xs text-emerald-200">
                <div className="flex items-start gap-2">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                    aria-hidden="true"
                  />
                  <span>
                    {micDetail} · SpoofWave balance:{" "}
                    <strong className="font-mono">
                      {state?.account ? `$${state.account.balance} USD` : "—"}
                    </strong>
                  </span>
                </div>
                <Link
                  href="/diagnostics"
                  className="font-semibold text-sky-300 underline underline-offset-2 hover:text-sky-200"
                >
                  Open Diagnostics
                </Link>
              </div>
            </section>
          </div>
        </div>
        <audio ref={audioRef} autoPlay className="hidden" />
      </div>

      {/* Recent Session Calls & Provider CDR Notice (Stackable Cards on Mobile) */}
      <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-100">
              Recent Browser Session Calls
            </h2>
          </div>
          <Link
            href="/call-history"
            className="text-xs font-semibold text-sky-400 underline underline-offset-2 hover:text-sky-300"
          >
            Provider Call History (/call-history)
          </Link>
        </div>

        {callHistory.length === 0 ? (
          <p className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-4 text-xs text-slate-400">
            No WebRTC calls placed in this browser session yet. Live SIP call attempts (with
            actual SIP status codes and duration) appear here automatically — SpoofWave does
            not expose a REST CDR listing endpoint.
          </p>
        ) : (
          <div className="table-wrapper">
            <table className="mw-table mw-table-stackable">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Dir</th>
                  <th>Remote Party</th>
                  <th>Caller ID</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {callHistory.map((item) => (
                  <tr key={item.id}>
                    <td data-label="Time" className="font-mono text-xs text-slate-400">
                      {new Date(item.startedAt).toLocaleTimeString()}
                    </td>
                    <td data-label="Dir" className="capitalize">
                      {item.direction}
                    </td>
                    <td data-label="Number" className="font-mono">
                      {item.remoteParty}
                    </td>
                    <td data-label="Caller ID" className="font-mono text-sky-300">
                      {item.callerId ?? "—"}
                    </td>
                    <td data-label="Status">
                      <StatusBadge
                        variant={
                          item.status === "ended" || item.status === "connected"
                            ? "success"
                            : item.status === "failed"
                              ? "danger"
                              : "warning"
                        }
                        label={item.status}
                      />
                    </td>
                    <td data-label="Duration" className="font-mono">
                      {formatSeconds(item.durationSeconds)}
                    </td>
                    <td data-label="Detail" className="text-xs text-slate-300">
                      {item.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <dialog
        ref={manageDialogRef}
        aria-label="Manage Caller IDs"
        className="mw-modal mw-modal-wide"
      >
        <div className="max-h-[85dvh] overflow-y-auto p-5 sm:p-6">
          {manageCallerIdsOpen && (
            <CallerIdManager
              mode="modal"
              onCloseModal={() => setManageCallerIdsOpen(false)}
              onInventoryChange={(nextInventory, nextAccount) => {
                setState((prev) => {
                  if (!prev) return prev;
                  const resolvedAccount =
                    nextAccount !== undefined ? nextAccount : prev.account;
                  const nextGwMode = prev.webrtc?.gatewayMode;
                  const isGw =
                    nextGwMode === "siperb" ||
                    nextGwMode === "asterisk" ||
                    nextGwMode === "freeswitch";
                  const nextPool = isGw
                    ? resolvedAccount?.sipAccounts ?? []
                    : resolvedAccount?.sipAccounts.filter(
                        (a) => a.mode === "dynamic"
                      ) ?? [];
                  const nextSip =
                    nextPool.find((a) => String(a.id) === selectedSipId) ??
                    nextPool[0] ??
                    null;
                  const autoCaller = resolveAutoCallerIdForSipAccount({
                    inventory: nextInventory,
                    sipAccount: nextSip,
                    accountCallerId: resolvedAccount?.callerId ?? null,
                  });
                  if (autoCaller) {
                    setSelectedCallerId(autoCaller.digits);
                  } else {
                    setSelectedCallerId("");
                  }
                  return {
                    ...prev,
                    callerIds: nextInventory,
                    account: resolvedAccount,
                  };
                });
              }}
            />
          )}
        </div>
      </dialog>

      <ConfirmDialog
        open={planConfirmOpen}
        title="Confirm Billing Plan Switch"
        description={`Update your SpoofWave account billing plan to #${selectedPlanId}?`}
        confirmLabel="Update Plan"
        busy={planSaving}
        onConfirm={() => void handleSwitchPlanConfirm()}
        onCancel={() => setPlanConfirmOpen(false)}
      />

      <ConfirmDialog
        open={hlrConfirmOpen}
        tone="warning"
        title="Confirm Paid HLR Lookup ($0.01 USD)"
        description={`Submitting an HLR carrier lookup for ${destination} charges $0.01 USD from your SpoofWave balance using POST /api/call (action: hlr_lookup).`}
        confirmLabel="Charge $0.01 & Run HLR"
        busy={hlrBusy}
        onConfirm={() => void handleStartHlr()}
        onCancel={() => setHlrConfirmOpen(false)}
      >
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-950/30 p-3 text-xs text-amber-100">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <span>Protected by automatic idempotency key to prevent duplicate charges.</span>
        </div>
      </ConfirmDialog>
    </div>
  );
}
