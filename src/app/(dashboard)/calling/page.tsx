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
  Grid3X3,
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
  Volume1,
  Volume2,
  Wallet,
  Wifi,
} from "lucide-react";
import type { Invitation, Inviter, Registerer, Session, UserAgent } from "sip.js";
import { CallerIdManager } from "@/components/CallerIdManager";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import { Button, ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs } from "@/components/ui/Tabs";
import { Toggletip } from "@/components/ui/Toggletip";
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
  applyAudioOutputSink,
  connectAndRegisterSipUa,
  createAuthorizedSipInviter,
  disconnectAndUnregisterSipUa,
  formatSipResponseError,
  inspectAudioOutputDevices,
  inspectMicrophonePermissionState,
  promptBrowserAudioOutputPicker,
  requestAndVerifyMicrophone,
  toggleSipSessionHold,
  type AudioOutputDevice,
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
  const audioOutputSelectId = useId();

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
  const [dialerTab, setDialerTab] = useState<"keypad" | "recent">("keypad");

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
  const [speakerOn, setSpeakerOn] = useState(false);
  const [audioOutputs, setAudioOutputs] = useState<AudioOutputDevice[]>([]);
  const [setSinkIdSupported, setSetSinkIdSupported] = useState(true);
  const [selectOutputSupported, setSelectOutputSupported] = useState(false);
  const [defaultOutputId, setDefaultOutputId] = useState<string>("default");
  const [selectedOutputId, setSelectedOutputId] = useState<string>("default");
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
  const selectedOutputIdRef = useRef<string>("default");

  const attachRemoteAudioStream = useCallback((remoteStream?: MediaStream) => {
    const audioEl = audioRef.current;
    if (!audioEl || !remoteStream) return;
    if (audioEl.srcObject !== remoteStream) {
      audioEl.srcObject = remoteStream;
    }
    void applyAudioOutputSink(audioEl, selectedOutputIdRef.current).finally(() => {
      void audioEl.play().catch(() => {});
    });
  }, []);

  const applyAudioCaps = useCallback(
    (caps: Awaited<ReturnType<typeof inspectAudioOutputDevices>>) => {
      setSetSinkIdSupported(caps.setSinkIdSupported);
      setSelectOutputSupported(caps.selectAudioOutputSupported);
      setAudioOutputs(caps.devices);
      setDefaultOutputId(caps.defaultDeviceId);
    },
    []
  );

  const refreshAudioOutputs = useCallback(async () => {
    const caps = await inspectAudioOutputDevices();
    applyAudioCaps(caps);
    return caps;
  }, [applyAudioCaps]);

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
    selectedOutputIdRef.current = selectedOutputId;
  }, [selectedOutputId]);

  useEffect(() => {
    let active = true;
    void inspectMicrophonePermissionState().then((res) => {
      if (!active) return;
      setMicStatus(res.status);
      setMicDetail(res.detail);
    });
    void inspectAudioOutputDevices().then((caps) => {
      if (active) applyAudioCaps(caps);
    });

    const md =
      typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    const onDeviceChange = () => {
      void inspectAudioOutputDevices().then((caps) => {
        if (active) applyAudioCaps(caps);
      });
    };
    md?.addEventListener?.("devicechange", onDeviceChange);

    return () => {
      active = false;
      md?.removeEventListener?.("devicechange", onDeviceChange);
      if (hlrPollRef.current) clearTimeout(hlrPollRef.current);
      void cleanupSipUa();
    };
  }, [applyAudioCaps, cleanupSipUa]);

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
      void refreshAudioOutputs();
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
    void refreshAudioOutputs();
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
        if (sdh?.remoteMediaStream) {
          attachRemoteAudioStream(sdh.remoteMediaStream);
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
    void refreshAudioOutputs();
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
            | {
                remoteMediaStream?: MediaStream;
                peerConnection?: RTCPeerConnection;
              }
            | undefined;
          const pc = sdh?.peerConnection;
          if (pc) {
            setIceStatus(pc.iceConnectionState);
            pc.addEventListener("iceconnectionstatechange", () => {
              setIceStatus(pc.iceConnectionState);
            });
            pc.addEventListener("track", () => {
              if (sdh?.remoteMediaStream) {
                attachRemoteAudioStream(sdh.remoteMediaStream);
              }
            });
          }
          if (sdh?.remoteMediaStream) {
            attachRemoteAudioStream(sdh.remoteMediaStream);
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
          if (sdh?.remoteMediaStream) {
            attachRemoteAudioStream(sdh.remoteMediaStream);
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

  const handleToggleSpeaker = async () => {
    const nextSpeaker = !speakerOn;
    const caps = await refreshAudioOutputs();

    if (!caps.setSinkIdSupported) {
      if (audioRef.current) {
        audioRef.current.muted = false;
        audioRef.current.volume = 1;
      }
      setSpeakerOn(nextSpeaker);
      pushToast({
        tone: "info",
        title: nextSpeaker ? "Speaker preference enabled" : "Default output selected",
        detail:
          "Safari/mobile browsers manage hardware speaker vs. earpiece switching from the OS audio control sheet.",
      });
      return;
    }

    if (nextSpeaker) {
      let targetDeviceId =
        caps.preferredSpeakerDeviceId ??
        caps.devices.find(
          (d) =>
            d.deviceId !== caps.defaultDeviceId &&
            d.deviceId !== "communications"
        )?.deviceId ??
        null;

      if (!targetDeviceId && caps.selectAudioOutputSupported) {
        const picked = await promptBrowserAudioOutputPicker();
        if (picked) {
          targetDeviceId = picked.deviceId;
          await refreshAudioOutputs();
        }
      }

      const sinkToApply = targetDeviceId ?? caps.defaultDeviceId;
      selectedOutputIdRef.current = sinkToApply;
      setSelectedOutputId(sinkToApply);

      if (audioRef.current) {
        const result = await applyAudioOutputSink(audioRef.current, sinkToApply);
        if (!result.ok && !result.unsupported) {
          pushToast({
            tone: "error",
            title: "Speaker switch failed",
            detail: result.error,
          });
          return;
        }
      }

      const matchedLabel =
        caps.devices.find((d) => d.deviceId === sinkToApply)?.label ??
        "System Speaker";
      setSpeakerOn(true);
      pushToast({
        tone: "success",
        title: "Call audio on Speaker",
        detail: `Audio output routed to ${matchedLabel}.`,
      });
      return;
    }

    const fallbackSink = caps.defaultDeviceId;
    selectedOutputIdRef.current = fallbackSink;
    setSelectedOutputId(fallbackSink);
    if (audioRef.current) {
      await applyAudioOutputSink(audioRef.current, fallbackSink);
    }
    setSpeakerOn(false);
    pushToast({
      tone: "info",
      title: "Standard audio output restored",
      detail: "Routed back to default audio output device.",
    });
  };

  const handleSelectAudioOutput = async (nextSinkId: string) => {
    selectedOutputIdRef.current = nextSinkId;
    setSelectedOutputId(nextSinkId);
    const chosen = audioOutputs.find((d) => d.deviceId === nextSinkId);
    setSpeakerOn(
      Boolean(chosen?.isSpeakerLike || (nextSinkId !== defaultOutputId && chosen))
    );

    if (audioRef.current) {
      const res = await applyAudioOutputSink(audioRef.current, nextSinkId);
      if (!res.ok) {
        pushToast({
          tone: res.unsupported ? "info" : "error",
          title: "Audio output notice",
          detail: res.error,
        });
        return;
      }
    }
    pushToast({
      tone: "success",
      title: "Audio output updated",
      detail: chosen?.label
        ? `Output switched to ${chosen.label}.`
        : "Output device updated.",
    });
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
    <div className="space-y-6 lg:space-y-8 min-w-0">
      <PageHeader
        breadcrumbs={[
          { label: "MyWave", href: "/" },
          { label: "Workspace" },
          { label: "SIP Calling" },
        ]}
        title="SIP Calling"
        subtitle="Browser WebRTC dialer · Authorized Caller IDs & live SpoofWave tariffs."
        titleBadge={
          state?.account ? (
            <span
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs font-semibold tabular-nums shadow-[inset_0_1px_0_var(--mw-glass-highlight)] ${
                state.account.balanceNumber > 0
                  ? "border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)] text-[var(--mw-success-ink)]"
                  : "border-[var(--mw-badge-warning-border)] bg-[var(--mw-badge-warning-bg)] text-[var(--mw-warning-ink)]"
              }`}
            >
              ${state.account.balance} USD
            </span>
          ) : null
        }
        actions={
          <>
            <ButtonLink
              href="/diagnostics"
              variant="info"
              size="md"
              className="flex-1 sm:flex-initial"
            >
              <Stethoscope className="h-4 w-4" aria-hidden="true" />
              <span>Diagnostics</span>
            </ButtonLink>

            <Button
              variant="secondary"
              size="md"
              onClick={() => void loadCallingState()}
              disabled={loading}
              className="flex-1 sm:flex-initial"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Sync Status</span>
            </Button>
          </>
        }
      />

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
        <GlassCard elevation="elevated" padding="compact">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4 min-w-0">
              <div className="rounded-xl border border-[#A78BFA]/30 bg-[#8B5CF6]/14 p-2 text-[var(--mw-accent-bright)] shrink-0">
                <Server className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    variant={
                      isSiperbGateway && state?.siperb?.apiReachable
                        ? state.wssConfigured
                          ? "success"
                          : "warning"
                        : state?.wssConfigured
                          ? "info"
                          : "danger"
                    }
                    pulse={Boolean(registrationStatus === "registered" || state?.wssConfigured)}
                    label={
                      isSiperbGateway
                        ? state.wssConfigured
                          ? `Siperb WSS (${state.siperb?.targetConnection?.name ?? "webwave"})`
                          : "Siperb Setup Partial"
                        : `SpoofWave ${state?.spoofwaveTrunk?.transport ?? "UDP"}`
                    }
                  />
                  {state?.account && Number.parseFloat(state.account.balance) <= 0 && (
                    <>
                      <StatusBadge
                        variant="warning"
                        label="Balance $0.00 — Top up for PSTN"
                      />
                      <ButtonLink
                        href="/rates#topup-modal"
                        variant="primary"
                        size="xs"
                      >
                        <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Top Up Balance</span>
                      </ButtonLink>
                    </>
                  )}
                </div>
                <p className="hidden text-xs text-[var(--mw-text-secondary)] sm:block">
                  WebRTC WSS →{" "}
                  <span className="font-mono text-[var(--mw-text)]">
                    {state?.siperb?.targetConnection?.sbcHost ??
                      state?.siperb?.wssUrlMasked ??
                      "Siperb SBC Pending"}
                  </span>{" "}
                  →{" "}
                  <span className="font-mono text-[var(--mw-text)]">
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

            <ButtonLink
              href="/diagnostics"
              variant="info"
              size="xs"
              className="hidden sm:inline-flex shrink-0"
            >
              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
              <span>8-Layer Diagnostics</span>
            </ButtonLink>
          </div>
        </GlassCard>
      )}

      {/* Incoming Call Notification Banner (when registered UA receives SIP INVITE) */}
      {incomingCall && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)] p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-[var(--mw-badge-success-bg)] p-2.5 text-[var(--mw-success-ink)]">
              <PhoneIncoming className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[var(--mw-text)]">
                Incoming SIP Call
              </p>
              <p className="font-mono text-xs text-[var(--mw-success-ink)]">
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
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#5CE1B9] to-[#2DD4BF] px-4 py-2 text-xs font-semibold text-[#090A12] hover:brightness-105"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Answer</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDeclineIncoming()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-gradient-to-b from-[#D62250] to-[#BE123C] px-4 py-2 text-xs font-semibold text-[#F5F3FF] hover:from-[#E11D48] hover:to-[#C9204B]"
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
          className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--mw-badge-danger-border)] bg-[var(--mw-badge-danger-bg)] p-4 text-xs text-[var(--mw-danger-ink)]"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mw-danger-icon)]" aria-hidden="true" />
            <div>
              <p className="font-semibold text-[var(--mw-text)]">Call Setup / SIP Error</p>
              <p className="mt-0.5 text-[var(--mw-danger-ink)]">{callError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCallError(null)}
            className="rounded-lg border border-[var(--mw-badge-danger-border)] px-2 py-1 text-[11px] font-medium text-[var(--mw-danger-ink)] hover:bg-[#FB7185]/20"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Layer 2 Focus Hero: Softphone Dialer Card — First on mobile for instant one-handed dialing, Right column on desktop */}
        <section className="mw-glass-hero order-1 min-w-0 lg:order-2 lg:col-span-5 rounded-2xl border p-4 sm:p-6 space-y-4">
          {/* Recessed Glass Bay: Live Status, Timer & Connection Quick Bar */}
          <div className="mw-glass-well rounded-2xl border p-4 space-y-3">
            <div className="sr-only" aria-live="polite">
              {`Call status: ${callStatus.replace("_", " ")}. ${statusDetail}`}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2.5 min-w-0">
                <p
                  className={`mw-type-hero font-mono ${
                    callStatus === "in_call"
                      ? "text-[var(--mw-success-ink)]"
                      : callStatus === "failed"
                        ? "text-[var(--mw-danger-icon)]"
                        : callStatus === "dialing" ||
                            callStatus === "ringing" ||
                            callStatus === "connecting_ws"
                          ? "text-[var(--mw-brand-ink)]"
                          : "text-[var(--mw-text)]"
                  }`}
                >
                  {formatSeconds(callSeconds)}
                </p>
                <span className="truncate text-xs text-[var(--mw-text-secondary)]">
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
                <StatusBadge variant="danger" label="WSS MISSING" />
              )}
            </div>

            {/* One-tap Connection, Mic & Caller ID Quick Strip */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {registrationStatus === "registered" ? (
                <button
                  type="button"
                  onClick={() => void handleDisconnectGateway()}
                  disabled={gatewayBusy || isActiveCall}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--mw-success-ink)] transition-colors hover:brightness-105 disabled:opacity-50"
                >
                  <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>SIP Connected · Tap to Disconnect</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConnectAndRegister()}
                  disabled={!state?.wssConfigured || gatewayBusy || isActiveCall}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--mw-brand-ink)] transition-colors hover:bg-[var(--mw-control-hover)] disabled:opacity-45"
                >
                  <Wifi className="h-3.5 w-3.5 text-[var(--mw-brand-ink)]" aria-hidden="true" />
                  <span>{gatewayBusy ? "Connecting..." : "Connect & Register"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCheckMicrophone()}
                disabled={micStatus === "checking" || isActiveCall}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
                  micStatus === "granted"
                    ? "border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)] text-[var(--mw-success-ink)] hover:brightness-105"
                    : micStatus === "denied" || micStatus === "insecure_context"
                      ? "border-[var(--mw-badge-danger-border)] bg-[var(--mw-badge-danger-bg)] text-[var(--mw-danger-ink)] hover:brightness-105"
                      : "border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] text-[var(--mw-text)] hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)]"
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

              <button
                type="button"
                onClick={() => void handleToggleSpeaker()}
                aria-pressed={speakerOn}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  speakerOn
                    ? "border-[#8B5CF6] bg-[#7B52F6] text-[#F5F3FF] shadow-[0_0_14px_-4px_rgba(139,92,246,0.5)] hover:bg-[#8B5CF6]"
                    : "border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] text-[var(--mw-text)] hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)]"
                }`}
              >
                {speakerOn ? (
                  <Volume2 className="h-3.5 w-3.5 text-[#F5F3FF]" aria-hidden="true" />
                ) : (
                  <Volume1 className="h-3.5 w-3.5 text-[var(--mw-text-secondary)]" aria-hidden="true" />
                )}
                <span>{speakerOn ? "Speaker On" : "Speaker"}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--mw-border)] pt-2 text-[11px] text-[var(--mw-text-secondary)]">
              <span className="truncate">
                CID:{" "}
                {selectedCallerObj ? (
                  <strong className="font-mono text-[var(--mw-brand-ink)]">
                    {selectedCallerObj.formatted}
                  </strong>
                ) : (
                  <span className="text-[var(--mw-warning-ink)]">Assign Caller ID</span>
                )}{" "}
                <span className="text-[var(--mw-text-muted)]">
                  · SIP #{selectedSipObj?.id ?? "—"}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setManageCallerIdsOpen(true)}
                className="font-semibold text-[var(--mw-brand-ink)] underline underline-offset-2 hover:text-[var(--mw-text)]"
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
                  className="block text-xs font-medium text-[var(--mw-text-secondary)]"
                >
                  Destination Number{" "}
                  <span aria-hidden="true" className="text-[var(--mw-accent-bright)]">
                    *
                  </span>
                </label>
                <span className="text-[11px] text-[var(--mw-text-muted)]">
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
                <p id={destErrorId} className="text-xs text-[var(--mw-danger-ink)]">
                  {destError}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleCheckRate()}
                  disabled={rateLoading || !destination.trim()}
                  className="min-h-10 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] px-3 py-2 text-xs font-semibold text-[var(--mw-text)] shadow-[inset_0_1px_0_var(--mw-glass-highlight)] transition-colors hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)] disabled:opacity-50"
                >
                  {rateLoading ? "Checking..." : "Check Rate"}
                </button>
                <button
                  type="button"
                  onClick={() => setHlrConfirmOpen(true)}
                  disabled={!destination.trim() || hlrBusy}
                  className="min-h-10 rounded-xl border border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)] px-3 py-2 text-xs font-semibold text-[var(--mw-brand-ink)] shadow-[inset_0_1px_0_var(--mw-glass-highlight)] transition-colors hover:bg-[var(--mw-control-hover)] hover:border-[#A78BFA]/50 disabled:opacity-50"
                >
                  HLR ($0.01)
                </button>
              </div>
            </div>

            {rateCheckedFor && (
              <div className="mw-glass-well rounded-xl border border-[#A78BFA]/35 p-3 text-xs">
                {rateMatch ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[var(--mw-text)]">
                      <strong>{rateMatch.destination}</strong> (+{rateMatch.prefix})
                    </span>
                    <span className="font-mono font-semibold text-[var(--mw-success-ink)]">
                      ${rateMatch.rateFormatted} USD/min ({rateMatch.initBlock}s/
                      {rateMatch.billingBlock}s)
                    </span>
                  </div>
                ) : (
                  <span className="text-[var(--mw-warning-ink)]">
                    No rate match found for +{rateCheckedFor} on selected plan.
                  </span>
                )}
              </div>
            )}

            {hlrJob && (
              <div className="mw-glass-well rounded-xl border border-[#A78BFA]/35 p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--mw-brand-ink)]">
                    HLR Job #{hlrJob.job.id.slice(0, 10)}…
                  </span>
                  <StatusBadge
                    variant={hlrJob.job.state === "complete" ? "success" : "warning"}
                    label={hlrJob.job.state}
                  />
                </div>
                {hlrJob.job.results?.[0] && (
                  <p className="font-mono text-[var(--mw-text)]">
                    Valid: {String(hlrJob.job.results[0].valid)} · Network:{" "}
                    {hlrJob.job.results[0].network ?? "—"} · Country:{" "}
                    {hlrJob.job.results[0].country ?? "—"}
                  </p>
                )}
              </div>
            )}

            {/* Animated Sliding-Pill Tabs: Keypad vs Recent Calls */}
            <div className="space-y-4">
              <Tabs
                label="Dialer view"
                fullWidth
                options={[
                  { id: "keypad", label: "Keypad", icon: Grid3X3 },
                  {
                    id: "recent",
                    label: "Recent Calls",
                    count: callHistory.length,
                    icon: History,
                  },
                ]}
                value={dialerTab}
                onChange={setDialerTab}
              />

              {dialerTab === "keypad" ? (
                <div role="tabpanel" aria-label="Keypad" className="mw-tab-panel-fade">
                  <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--mw-text-secondary)]">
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
                        className="rounded px-1.5 py-0.5 hover:text-[var(--mw-text)] disabled:opacity-40"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        aria-label="Backspace digit"
                        disabled={isActiveCall || !destination}
                        onClick={() => setDestination((prev) => prev.slice(0, -1))}
                        className="inline-flex min-h-8 min-w-9 items-center justify-center rounded-lg border border-[var(--mw-border)] bg-[var(--mw-control-bg)] px-2 text-[var(--mw-text)] transition-colors hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)] disabled:opacity-40"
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
                          className="mw-touch-key flex min-h-14 flex-col items-center justify-center rounded-2xl border border-[var(--mw-border)] py-1.5 disabled:opacity-45"
                        >
                          <span className="text-lg font-semibold font-mono text-[var(--mw-text)] leading-tight">
                            {key}
                          </span>
                          {sub ? (
                            <span className="text-[9px] tracking-widest text-[var(--mw-text-muted)]">
                              {sub}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div role="tabpanel" aria-label="Recent Calls" className="mw-tab-panel-fade min-h-[16.5rem]">
                  {callHistory.length === 0 ? (
                    <EmptyState
                      icon={History}
                      title="No recent calls yet"
                      description="WebRTC call attempts from this browser session appear here with status codes and tap-to-redial."
                      className="min-h-[16.5rem] py-6 px-4"
                    />
                  ) : (
                    <ul
                      role="list"
                      className="mw-glass-well max-h-[16.5rem] overflow-y-auto divide-y divide-[var(--mw-border)] rounded-xl border p-2"
                    >
                      {callHistory.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            disabled={isActiveCall}
                            onClick={() => {
                              setDestination(item.remoteParty);
                              setDestError(null);
                              const matched = splitE164IntoCountryAndLocal(item.remoteParty);
                              if (matched) setCountryDialCode(matched.dialCode);
                              setDialerTab("keypad");
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-[#8B5CF6]/[0.08] disabled:opacity-50"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-mono text-sm font-medium text-[var(--mw-text)]">
                                {item.remoteParty}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[var(--mw-text-secondary)] capitalize">
                                {item.direction} · {formatSeconds(item.durationSeconds)} ·{" "}
                                {new Date(item.startedAt).toLocaleTimeString()}
                              </p>
                            </div>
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
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Primary Call & In-Call Control Buttons */}
            <div className="space-y-2 pt-1">
              <button
                type="submit"
                disabled={
                  !sipSupportsConnection || !callerPermittedForCall || isActiveCall
                }
                className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl border border-[#A78BFA]/40 bg-gradient-to-r from-[#7B52F6] to-[#6D4AFF] px-6 py-3 text-base font-semibold text-[#F5F3FF] shadow-[0_10px_28px_-6px_rgba(139,92,246,0.52),inset_0_1px_0_rgba(245,243,255,0.24)] transition-all hover:from-[#8B5CF6] hover:to-[#7B52F6] disabled:cursor-not-allowed disabled:opacity-50"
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

              <div className="grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleHold()}
                  disabled={
                    (callStatus !== "in_call" && callStatus !== "on_hold") || holdBusy
                  }
                  aria-pressed={onHold}
                  className="inline-flex min-h-12 flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] px-2 py-2 text-[11px] sm:text-xs font-medium text-[var(--mw-text)] shadow-[inset_0_1px_0_var(--mw-glass-highlight)] transition-colors hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)] disabled:opacity-45"
                >
                  {onHold ? (
                    <Play className="h-4 w-4 text-[var(--mw-success-ink)] shrink-0" aria-hidden="true" />
                  ) : (
                    <Pause className="h-4 w-4 text-[var(--mw-warning-icon)] shrink-0" aria-hidden="true" />
                  )}
                  <span>{onHold ? "Resume" : "Hold"}</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleMute}
                  disabled={callStatus !== "in_call" && callStatus !== "on_hold"}
                  aria-pressed={muted}
                  className="inline-flex min-h-12 flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] px-2 py-2 text-[11px] sm:text-xs font-medium text-[var(--mw-text)] shadow-[inset_0_1px_0_var(--mw-glass-highlight)] transition-colors hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)] disabled:opacity-45"
                >
                  {muted ? (
                    <MicOff className="h-4 w-4 text-[var(--mw-warning-icon)] shrink-0" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4 text-[var(--mw-success-ink)] shrink-0" aria-hidden="true" />
                  )}
                  <span>{muted ? "Unmute" : "Mute"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleToggleSpeaker()}
                  aria-pressed={speakerOn}
                  className={`inline-flex min-h-12 flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 rounded-xl border px-2 py-2 text-[11px] sm:text-xs font-medium transition-all ${
                    speakerOn
                      ? "border-[#8B5CF6] bg-[#7B52F6] text-[#F5F3FF] shadow-[0_0_16px_-6px_rgba(139,92,246,0.5),inset_0_1px_0_rgba(245,243,255,0.16)] hover:bg-[#8B5CF6]"
                      : "border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] text-[var(--mw-text)] shadow-[inset_0_1px_0_var(--mw-glass-highlight)] hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)]"
                  }`}
                >
                  {speakerOn ? (
                    <Volume2 className="h-4 w-4 text-[#F5F3FF] shrink-0" aria-hidden="true" />
                  ) : (
                    <Volume1 className="h-4 w-4 text-[var(--mw-text-secondary)] shrink-0" aria-hidden="true" />
                  )}
                  <span>Speaker</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleHangUp()}
                  disabled={!isActiveCall}
                  className="inline-flex min-h-12 flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 rounded-xl border border-[#FB7185]/45 bg-gradient-to-b from-[#D62250] to-[#BE123C] px-2 py-2 text-[11px] sm:text-xs font-semibold text-[#F5F3FF] shadow-[0_8px_20px_-6px_rgba(251,113,133,0.45),inset_0_1px_0_rgba(255,255,255,0.2)] transition-colors hover:from-[#E11D48] hover:to-[#C9204B] disabled:opacity-45"
                >
                  <PhoneOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>End</span>
                </button>
              </div>
            </div>
          </form>
        </section>

        {/* Layer 1 Elevated Setup & Telemetry Column — Collapsible on Mobile, Always Open on Desktop */}
        <div className="order-2 min-w-0 lg:order-1 lg:col-span-7 space-y-6">
          <button
            type="button"
            onClick={() => setMobileSetupOpen((prev) => !prev)}
            aria-expanded={mobileSetupOpen}
            className="glass-panel flex min-h-12 w-full max-w-full items-center justify-between gap-4 rounded-2xl border px-4 py-3 text-left lg:hidden"
          >
            <div className="min-w-0 flex-1 overflow-hidden">
              <p className="text-sm font-semibold text-[var(--mw-text)]">
                Line Settings, Plans &amp; Telemetry
              </p>
              <p className="truncate text-xs text-[var(--mw-text-secondary)]">
                SIP #{selectedSipObj?.id ?? "—"} · Plan #{state?.account?.planId ?? "—"} ·{" "}
                {transportStatus.toUpperCase()} / {registrationStatus.toUpperCase()}
              </p>
            </div>
            {mobileSetupOpen ? (
              <ChevronUp className="h-5 w-5 shrink-0 text-[var(--mw-accent-bright)]" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-5 w-5 shrink-0 text-[var(--mw-accent-bright)]" aria-hidden="true" />
            )}
          </button>

          <div className={mobileSetupOpen ? "min-w-0 space-y-6" : "hidden min-w-0 space-y-6 lg:block"}>
            {/* Card 1: SIP Line, Caller ID, Plan & Prefix */}
            <GlassCard elevation="elevated" padding="default" className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="mw-type-label">Trunk &amp; Routing</p>
                  <h2 className="mw-type-section mt-1">
                    Authorized Call Setup
                  </h2>
                </div>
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
                    className="block truncate text-xs font-medium text-[var(--mw-text-secondary)]"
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
                      className="block truncate text-xs font-medium text-[var(--mw-text-secondary)]"
                    >
                      Outbound Caller ID
                    </label>
                    <button
                      type="button"
                      onClick={() => setManageCallerIdsOpen(true)}
                      className="shrink-0 whitespace-nowrap text-xs font-semibold text-[var(--mw-brand-ink)] underline underline-offset-2 hover:text-[var(--mw-text)]"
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

              {/* Active Caller ID Recessed Glass Bay + Inline Display Name Edit */}
              <div className="mw-glass-well rounded-xl border border-[var(--mw-border-strong)] p-4 space-y-3">
                {selectedCallerObj ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className="h-2 w-2 rounded-full bg-[var(--mw-success-ink)] shrink-0"
                          aria-hidden="true"
                        />
                        <span className="text-xs font-medium text-[var(--mw-text-secondary)]">
                          Active Caller ID
                        </span>
                        <span className="font-mono text-sm font-semibold text-[var(--mw-brand-ink)]">
                          {selectedCallerObj.formatted}
                        </span>
                        <span className="text-xs font-medium text-[var(--mw-text)] truncate">
                          ({selectedCallerObj.label})
                        </span>
                        <StatusBadge
                          variant="success"
                          label={
                            selectedCallerObj.spoofwaveVerified
                              ? "Verified by SpoofWave"
                              : "Assigned by SIP account · No extra verification needed"
                          }
                        />
                      </div>

                      {!editingCallerName && (
                        <button
                          type="button"
                          onClick={openInlineNameEdit}
                          disabled={isActiveCall}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--mw-border-strong)] bg-[var(--mw-surface-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--mw-brand-ink)] transition-colors hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)] disabled:opacity-50"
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
                            className="block text-[11px] font-medium text-[var(--mw-text-secondary)]"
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
                              className="mt-1 text-xs text-[var(--mw-danger-ink)]"
                            >
                              {callerNameError}
                            </p>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={savingCallerName}
                            onClick={() => void handleSaveCallerDisplayName()}
                          >
                            {savingCallerName ? "Saving..." : "Save Name"}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={savingCallerName}
                            onClick={() => {
                              setEditingCallerName(false);
                              setCallerNameError(null);
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    )}

                    <p className="text-[11px] leading-relaxed text-[var(--mw-text-secondary)]">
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
                    <p className="text-xs text-[var(--mw-warning-ink)]">
                      No Caller ID is currently assigned on this SIP account. Open{" "}
                      <strong>Manage Caller IDs</strong> to assign a Caller ID you own to
                      this SIP account via SpoofWave.
                    </p>
                    <Button
                      variant="info"
                      size="sm"
                      onClick={() => setManageCallerIdsOpen(true)}
                      className="shrink-0"
                    >
                      Open Manage Caller IDs
                    </Button>
                  </div>
                )}
              </div>

              {/* Plan Selector + Optional 5-Digit Prefix */}
              <div className="mw-glass-well grid grid-cols-1 gap-4 rounded-xl border p-4 sm:grid-cols-12 sm:items-end">
                <div className="min-w-0 sm:col-span-6">
                  <label
                    htmlFor={planSelectId}
                    className="block text-xs font-medium text-[var(--mw-text-secondary)]"
                  >
                    Billing Plan (Current:{" "}
                    <span className="text-[var(--mw-brand-ink)]">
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
                    className="min-h-12 w-full rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] px-3 py-2 text-xs font-semibold text-[var(--mw-text)] shadow-[inset_0_1px_0_var(--mw-glass-highlight)] transition-colors hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)] disabled:opacity-50"
                  >
                    Apply
                  </button>
                </div>

                <div className="min-w-0 sm:col-span-4">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={planPrefixInputId}
                      className="block text-[11px] font-medium text-[var(--mw-text-secondary)]"
                    >
                      Optional 5-Digit Prefix
                    </label>
                    <Toggletip
                      label="About Optional 5-Digit Plan Prefix"
                      content="Optional SpoofWave routing prefix prepended before E.164 digits when targeting a custom plan route (exactly 5 digits, digits 0–9 only)."
                    />
                  </div>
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
                    <p id={planPrefixErrorId} className="mt-1 text-xs text-[var(--mw-danger-ink)]">
                      {planPrefixError}
                    </p>
                  )}
                </div>
              </div>
            </GlassCard>

            {/* Card 2: Detailed WebRTC Signal & Media Telemetry */}
            <GlassCard elevation="elevated" padding="default" className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <Activity className="mt-1 h-4 w-4 text-[var(--mw-brand-ink)] shrink-0" aria-hidden="true" />
                  <div>
                    <p className="mw-type-label">Media &amp; Transport</p>
                    <h2 className="mw-type-section mt-0.5">
                      WebPhone Signal Telemetry
                    </h2>
                  </div>
                </div>
                {state?.webrtc?.maxCallDurationSeconds && (
                  <span className="inline-flex items-center gap-1 text-xs text-[var(--mw-text-secondary)]">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    Limit {Math.round(state.webrtc.maxCallDurationSeconds / 60)}m
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs sm:grid-cols-4">
                <div className="mw-glass-well rounded-xl border p-4">
                  <span className="block text-[11px] font-medium text-[var(--mw-text-secondary)]">WSS Transport</span>
                  <span
                    className={`mt-1 block font-semibold ${
                      transportStatus === "connected"
                        ? "text-[var(--mw-success-ink)]"
                        : transportStatus === "error" || transportStatus === "disconnected"
                          ? "text-[var(--mw-danger-icon)]"
                          : "text-[var(--mw-brand-ink)]"
                    }`}
                  >
                    {transportStatus.toUpperCase()}
                  </span>
                </div>
                <div className="mw-glass-well rounded-xl border p-4">
                  <span className="block text-[11px] font-medium text-[var(--mw-text-secondary)]">SIP Registration</span>
                  <span
                    className={`mt-1 block font-semibold ${
                      registrationStatus === "registered"
                        ? "text-[var(--mw-success-ink)]"
                        : registrationStatus === "failed"
                          ? "text-[var(--mw-danger-icon)]"
                          : registrationStatus === "registering"
                            ? "text-[var(--mw-brand-ink)]"
                            : "text-[var(--mw-text)]"
                    }`}
                  >
                    {registrationStatus.toUpperCase()}
                  </span>
                </div>
                <div className="mw-glass-well rounded-xl border p-4">
                  <span className="block text-[11px] font-medium text-[var(--mw-text-secondary)]">Microphone</span>
                  <span
                    className={`mt-1 block font-semibold ${
                      micStatus === "granted"
                        ? "text-[var(--mw-success-ink)]"
                        : micStatus === "denied" || micStatus === "insecure_context"
                          ? "text-[var(--mw-danger-icon)]"
                          : "text-[var(--mw-warning-icon)]"
                    }`}
                  >
                    {micStatus.replace("_", " ").toUpperCase()}
                  </span>
                </div>
                <div className="mw-glass-well rounded-xl border p-4">
                  <span className="block text-[11px] font-medium text-[var(--mw-text-secondary)]">ICE / STUN</span>
                  <span className="mt-1 block font-semibold text-[var(--mw-brand-ink)]">
                    {iceStatus !== "idle"
                      ? iceStatus.toUpperCase()
                      : state?.webrtc?.iceSummary.iceServersCount
                        ? `${state.webrtc.iceSummary.iceServersCount} Server(s)`
                        : "Default STUN"}
                  </span>
                </div>
              </div>

              {/* Speaker / Audio Output Routing Selector */}
              <div className="mw-glass-well rounded-xl border p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={audioOutputSelectId}
                      className="text-xs font-medium text-[var(--mw-text-secondary)]"
                    >
                      Speaker / Audio Output Device
                    </label>
                    <Toggletip
                      label="About speaker & audio output routing"
                      content="Desktop and Android browsers supporting Web Audio setSinkId switch directly between your built-in speaker, headphones, or Bluetooth audio. On iOS/Safari, loudspeaker routing uses the OS audio sheet during live calls."
                    />
                  </div>
                  <StatusBadge
                    variant={speakerOn ? "info" : "neutral"}
                    label={
                      speakerOn
                        ? "Speaker Active"
                        : setSinkIdSupported
                          ? "Default Output"
                          : "OS Audio Routing"
                    }
                  />
                </div>

                {setSinkIdSupported && audioOutputs.length > 0 ? (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <select
                      id={audioOutputSelectId}
                      value={selectedOutputId}
                      onChange={(e) => void handleSelectAudioOutput(e.target.value)}
                      className="mw-select min-h-11 w-full min-w-0 flex-1 text-base sm:text-sm"
                    >
                      {audioOutputs.map((out) => (
                        <option key={out.deviceId} value={out.deviceId}>
                          {out.label}
                          {out.isSpeakerLike ? " (Speaker)" : ""}
                        </option>
                      ))}
                    </select>
                    {selectOutputSupported && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          void promptBrowserAudioOutputPicker().then(async (picked) => {
                            if (!picked) return;
                            await refreshAudioOutputs();
                            await handleSelectAudioOutput(picked.deviceId);
                          });
                        }}
                      >
                        Choose Output
                      </Button>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                    {setSinkIdSupported
                      ? "Grant microphone access (`Check Mic`) to enumerate named speakers/headsets, or tap Speaker during a call."
                      : "This browser delegates speaker vs. earpiece switching to your operating system's call audio sheet."}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)] p-4 text-xs text-[var(--mw-text)]">
                <div className="flex items-start gap-2 min-w-0">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mw-success-ink)]"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {micDetail} · SpoofWave balance:{" "}
                    <strong className="font-mono text-[var(--mw-success-ink)]">
                      {state?.account ? `$${state.account.balance} USD` : "—"}
                    </strong>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <Link
                    href="/rates#topup-modal"
                    className="font-semibold text-[var(--mw-warning-ink)] underline underline-offset-2 hover:text-[var(--mw-text)]"
                  >
                    Top Up Balance
                  </Link>
                  <Link
                    href="/diagnostics"
                    className="font-semibold text-[var(--mw-brand-ink)] underline underline-offset-2 hover:text-[var(--mw-text)]"
                  >
                    Open Diagnostics
                  </Link>
                </div>
              </div>
            </GlassCard>
          </div>
        </div>
        <audio ref={audioRef} autoPlay playsInline className="hidden" />
      </div>

      {/* Recent Session Calls & Provider CDR Notice (Stackable Cards on Mobile) */}
      <GlassCard elevation="elevated" padding="default" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex items-start gap-2">
            <History className="mt-1 h-4 w-4 text-[var(--mw-brand-ink)] shrink-0" aria-hidden="true" />
            <div>
              <p className="mw-type-label">Local Session Log</p>
              <h2 className="mw-type-section mt-0.5">
                Recent Browser Session Calls
              </h2>
            </div>
          </div>
          <ButtonLink href="/call-history" variant="ghost" size="xs">
            Provider Call History (/call-history)
          </ButtonLink>
        </div>

        {callHistory.length === 0 ? (
          <EmptyState
            icon={History}
            title="No browser WebRTC calls placed in this session yet"
            description="Live SIP call attempts (with actual SIP status codes and duration) appear here automatically — SpoofWave does not expose a REST CDR listing endpoint."
          />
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
                    <td data-label="Time" className="font-mono text-xs text-[var(--mw-text-secondary)]">
                      {new Date(item.startedAt).toLocaleTimeString()}
                    </td>
                    <td data-label="Dir" className="capitalize">
                      {item.direction}
                    </td>
                    <td data-label="Number" className="font-mono">
                      {item.remoteParty}
                    </td>
                    <td data-label="Caller ID" className="font-mono text-[var(--mw-brand-ink)]">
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
                    <td data-label="Detail" className="text-xs text-[var(--mw-text-secondary)]">
                      {item.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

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
        <div className="flex items-center gap-2 rounded-lg border border-[#FBBF24]/35 bg-[#FBBF24]/10 p-3 text-xs text-[#FEF3C7]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#FBBF24]" aria-hidden="true" />
          <span>Protected by automatic idempotency key to prevent duplicate charges.</span>
        </div>
      </ConfirmDialog>
    </div>
  );
}
