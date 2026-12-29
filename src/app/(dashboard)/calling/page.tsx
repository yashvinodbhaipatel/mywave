"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  CheckCircle2,
  Mic,
  MicOff,
  Pencil,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { Inviter, Registerer, Session, UserAgent } from "sip.js";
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
import type {
  AuthorizedCallerIdEntry,
  HlrResponse,
  NormalizedCallRate,
  SafeAccountOverview,
  SpoofWavePlan,
} from "@/lib/spoofwave/types";
import type { WebRtcProvisionedSession } from "@/lib/webrtc/gateway-adapter";
import type { SafeIceConfigSummary } from "@/lib/webrtc/ice";
import {
  connectAndRegisterSipUa,
  formatSipResponseError,
  inspectMicrophonePermissionState,
  requestAndVerifyMicrophone,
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
  };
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
  | "ended"
  | "failed";

const DIALPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];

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
  const destInputId = useId();
  const destErrorId = useId();

  const [state, setState] = useState<SipCallingStateResponse | null>(null);
  const [plans, setPlans] = useState<SpoofWavePlan[]>([]);
  const [selectedSipId, setSelectedSipId] = useState<string>("");
  const [selectedPlanId, setSelectedPlanId] = useState<string>("");
  const [selectedCallerId, setSelectedCallerId] = useState<string>("");
  const [destination, setDestination] = useState<string>("");
  const [destError, setDestError] = useState<string | null>(null);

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
  const [callSeconds, setCallSeconds] = useState(0);

  const audioRef = useRef<HTMLAudioElement>(null);
  const uaRef = useRef<UserAgent | null>(null);
  const registererRef = useRef<Registerer | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const activeGatewaySessionRef = useRef<WebRtcProvisionedSession | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopCallTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cleanupSipUa = useCallback(async () => {
    stopCallTimer();
    try {
      const reg = registererRef.current;
      if (reg) await reg.unregister().catch(() => {});
    } catch {
      // Ignore cleanup errors
    }
    try {
      const ua = uaRef.current;
      if (ua) await ua.stop().catch(() => {});
    } catch {
      // Ignore cleanup errors
    }
    registererRef.current = null;
    uaRef.current = null;
    sessionRef.current = null;
    activeGatewaySessionRef.current = null;
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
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

      const gwMode = callJson.webrtc?.gatewayMode;
      const isGw = gwMode === "asterisk" || gwMode === "freeswitch";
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

        const gwMode = callJson.webrtc?.gatewayMode;
        const isGw = gwMode === "asterisk" || gwMode === "freeswitch";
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
    const cleaned = raw.trim().replace(/[\s().-]/g, "");
    const withoutPlus = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
    return /^[1-9][0-9]{6,14}$/.test(withoutPlus) ? withoutPlus : null;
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

  const handleConnectAndRegister = async () => {
    if (!state?.wssConfigured) {
      pushToast({
        tone: "error",
        title: "WebRTC gateway unconfigured",
        detail:
          "Configure a SpoofWave WSS endpoint or self-hosted Asterisk/FreeSWITCH gateway first (see Diagnostics).",
      });
      return;
    }
    const sipId = Number.parseInt(selectedSipId, 10);
    if (!Number.isInteger(sipId) || sipId < 1) return;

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
    setCallStatus("idle");
    setStatusDetail("Disconnected from WSS gateway.");
    setGatewayBusy(false);
  };

  const handleStartCall = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = normalizeDestDigits(destination);
    if (!digits) {
      setDestError("Enter 7-15 international digits with country code.");
      return;
    }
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
          "Configure a WSS SIP endpoint or self-hosted Asterisk/FreeSWITCH gateway (see /diagnostics) to enable calling.",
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
    setCallSeconds(0);
    setMuted(false);

    try {
      const res = await fetch("/api/sip-calling", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "provision_call",
          sip_account_id: sipId,
          caller_id: activeCaller.digits,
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
      const { UserAgent, Inviter, SessionState } = await import("sip.js");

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
        });
        ua = registered.userAgent;
        uaRef.current = registered.userAgent;
        registererRef.current = registered.registerer;
        activeGatewaySessionRef.current = sessionCfg;
      }

      const targetUri = UserAgent.makeURI(`sip:${digits}@${sessionCfg.sipDomain}`);
      if (!targetUri) {
        throw new Error("Invalid SIP destination URI.");
      }

      const inviter = new Inviter(ua, targetUri);
      sessionRef.current = inviter;
      let rejectedReason: string | null = null;

      inviter.stateChange.addListener((newState) => {
        if (newState === SessionState.Establishing) {
          setCallStatus("ringing");
          setStatusDetail(`Ringing +${digits} via ${sessionCfg.gatewayLabel}...`);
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
          setCallStatus("in_call");
          setStatusDetail(`Connected to +${digits}`);
          stopCallTimer();
          timerRef.current = setInterval(() => {
            setCallSeconds((prev) => prev + 1);
          }, 1000);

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
          setIceStatus("closed");
          if (rejectedReason) {
            setCallStatus("failed");
            setStatusDetail(rejectedReason);
          } else {
            setCallStatus("ended");
            setStatusDetail("Call ended");
          }
        }
      });

      setCallStatus("dialing");
      setStatusDetail(`Sending SIP INVITE to +${digits}...`);
      await inviter.invite({
        requestOptions: {
          extraHeaders: sessionCfg.extraHeaders,
        },
        sessionDescriptionHandlerOptions: {
          constraints: { audio: true, video: false },
        },
        requestDelegate: {
          onTrying: () => {
            setStatusDetail(`SIP 100 Trying (+${digits})...`);
          },
          onProgress: (response) => {
            setCallStatus("ringing");
            setStatusDetail(
              `SIP ${response.message.statusCode ?? 180} ${
                response.message.reasonPhrase ?? "Ringing"
              } (+${digits})...`
            );
          },
          onReject: (response) => {
            const msg = formatSipResponseError("Call rejected by SIP server", response);
            rejectedReason = msg;
            setCallStatus("failed");
            setStatusDetail(msg);
            pushToast({
              tone: "error",
              title: "SIP call rejected",
              detail: msg,
            });
          },
        },
      });
    } catch (err) {
      setCallStatus("failed");
      const msg = err instanceof Error ? err.message : "SIP call failed.";
      setStatusDetail(msg);
      pushToast({ tone: "error", title: "SIP call failed", detail: msg });
      sessionRef.current = null;
    }
  };

  const handleKeypadPress = async (key: string) => {
    if (callStatus === "in_call" && sessionRef.current) {
      try {
        await sessionRef.current.info({
          requestOptions: {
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
      track.enabled = !nextMuted;
    }
    setMuted(nextMuted);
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
      if (active.state === SessionState.Established) {
        await active.bye();
      } else if ("cancel" in active && typeof (active as Inviter).cancel === "function") {
        await (active as Inviter).cancel();
      }
    } catch {
      // Ignore hang-up race errors
    } finally {
      setCallStatus("ended");
      setStatusDetail("Call terminated");
      await cleanupSipUa();
    }
  };

  const isSelfHostedGateway =
    state?.webrtc?.gatewayMode === "asterisk" ||
    state?.webrtc?.gatewayMode === "freeswitch";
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
    callStatus === "in_call";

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
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            Authorized SIP Calling
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            WebRTC SIP console using verified credentials, authorized Caller IDs, and live
            tariffs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/diagnostics"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-sky-500/35 bg-sky-950/35 px-4 py-2 text-sm font-medium text-sky-200 hover:bg-sky-900/45"
          >
            <Stethoscope className="h-4 w-4" aria-hidden="true" />
            <span>Diagnostics</span>
          </Link>

          <button
            type="button"
            onClick={() => void loadCallingState()}
            disabled={loading}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Sync SIP Status</span>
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
          details={[
            "Missing SpoofWave WebRTC specs: WSS gateway URL, SIP registrar domain/realm, DTLS-SRTP/ICE codec confirmation, STUN/TURN, and temporary token API.",
            "Resolution: Configure a self-hosted Asterisk/FreeSWITCH WebRTC gateway or wait for SpoofWave support details — inspect live checks on Diagnostics (/diagnostics).",
          ]}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Credential, Plan & Destination Form */}
        <section className="mw-card lg:col-span-7 rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-100">
              Authorized Call Setup
            </h2>
            {state?.wssConfigured ? (
              <StatusBadge
                variant="success"
                label={
                  isSelfHostedGateway
                    ? `WSS Gateway (${state.webrtc?.gatewayMode?.toUpperCase()})`
                    : "WSS Gateway Configured"
                }
              />
            ) : (
              <StatusBadge variant="neutral" label="WSS Undocumented" />
            )}
          </div>

          <form onSubmit={handleStartCall} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor={sipSelectId}
                  className="block text-xs font-medium text-slate-300"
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
                  className="mw-select mt-1.5 w-full"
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

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={callerSelectId}
                    className="block text-xs font-medium text-slate-300"
                  >
                    Active Outbound Caller ID
                  </label>
                  <button
                    type="button"
                    onClick={() => setManageCallerIdsOpen(true)}
                    className="text-[11px] font-semibold text-sky-400 underline underline-offset-2 hover:text-sky-300"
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
                  disabled={
                    permittedCallerIdsForSip.length === 0 || isActiveCall
                  }
                  className="mw-select mt-1.5 w-full font-mono"
                >
                  {permittedCallerIdsForSip.length === 0 ? (
                    <option value="">
                      No provider-permitted Caller ID for this SIP
                    </option>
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
                        className="whitespace-normal text-left sm:whitespace-nowrap"
                      />
                    </div>

                    {!editingCallerName && (
                      <button
                        type="button"
                        onClick={openInlineNameEdit}
                        disabled={isActiveCall}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-slate-800 disabled:opacity-50"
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
                              if (
                                e.nativeEvent.isComposing ||
                                e.keyCode === 229
                              ) {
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
                          aria-describedby={
                            callerNameError ? callerNameErrorId : undefined
                          }
                          placeholder="e.g. Support Desk, Business Line"
                          className="mw-input mt-1 min-h-10 w-full text-sm"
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
                          className="min-h-10 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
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
                          className="min-h-10 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  <p className="text-[11px] leading-relaxed text-slate-300">
                    Assigned to SIP #{selectedSipObj?.id ?? "—"} (
                    {selectedSipObj?.username ?? "—"}) — selected automatically with
                    no extra MyWave verification needed.{" "}
                    {!state?.wssConfigured
                      ? "Dialing stays disabled until SpoofWave supports/documents a WSS SIP gateway."
                      : selectedSipObj?.status !== 1
                        ? "Dialing is disabled while this SIP account is inactive."
                        : "Provider SIP gateway and Caller ID permissions are ready."}
                  </p>
                </>
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-amber-200">
                    No Caller ID is currently assigned on this SIP account. Open{" "}
                    <strong>Manage Caller IDs</strong> to assign a Caller ID you
                    own to this SIP account via SpoofWave.
                  </p>
                  <button
                    type="button"
                    onClick={() => setManageCallerIdsOpen(true)}
                    className="shrink-0 rounded-lg border border-sky-500/40 bg-sky-950/35 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-900/45"
                  >
                    Open Manage Caller IDs
                  </button>
                </div>
              )}
            </div>

            {/* Plan selector matching SpoofWave webphone docs */}
            <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label
                    htmlFor={planSelectId}
                    className="block text-xs font-medium text-slate-300"
                  >
                    Billing Plan Selector (Current:{" "}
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
                    className="mw-select mt-1.5 w-full"
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        #{p.id} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => setPlanConfirmOpen(true)}
                  disabled={
                    !selectedPlanId ||
                    selectedPlanId === String(state?.account?.planId) ||
                    isActiveCall
                  }
                  className="min-h-12 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-50"
                >
                  Apply Plan
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor={destInputId}
                className="block text-xs font-medium text-slate-300"
              >
                Authorized Destination Number (E.164 with country code){" "}
                <span aria-hidden="true" className="text-sky-400">
                  *
                </span>
              </label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                <input
                  id={destInputId}
                  type="tel"
                  inputMode="tel"
                  required
                  pattern="^\+?[1-9][0-9]{6,14}$"
                  value={destination}
                  onChange={(e) => {
                    setDestination(e.target.value);
                    if (destError) setDestError(null);
                  }}
                  aria-invalid={destError ? "true" : "false"}
                  aria-describedby={destError ? destErrorId : undefined}
                  placeholder="+12025550123"
                  disabled={isActiveCall}
                  className={`mw-input flex-1 font-mono ${
                    destError ? "user-invalid-fallback" : ""
                  }`}
                />
                <button
                  type="button"
                  onClick={() => void handleCheckRate()}
                  disabled={rateLoading || !destination.trim()}
                  className="min-h-12 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-50"
                >
                  {rateLoading ? "Checking..." : "Check Rate"}
                </button>
                <button
                  type="button"
                  onClick={() => setHlrConfirmOpen(true)}
                  disabled={!destination.trim() || hlrBusy}
                  className="min-h-12 rounded-xl border border-sky-500/35 bg-sky-950/35 px-4 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-900/40 disabled:opacity-50"
                >
                  HLR Check ($0.01)
                </button>
              </div>
              {destError && (
                <p id={destErrorId} className="mt-1.5 text-xs text-rose-300">
                  {destError}
                </p>
              )}
            </div>

            {rateCheckedFor && (
              <div className="rounded-xl border border-blue-500/30 bg-[#081020] p-3 text-xs">
                {rateMatch ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-200">
                      Route: <strong>{rateMatch.destination}</strong> (+{rateMatch.prefix})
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

            {/* Dial / Mute / Hang-up Controls */}
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="submit"
                disabled={
                  !sipSupportsConnection || !callerPermittedForCall || isActiveCall
                }
                className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <PhoneCall className="h-4 w-4" aria-hidden="true" />
                <span>
                  {!state?.wssConfigured
                    ? "Dial Disabled (No Provider WSS)"
                    : !selectedSipObj
                      ? "Dial Disabled (No Dynamic SIP)"
                      : selectedSipObj.status !== 1
                        ? "Dial Disabled (SIP Inactive)"
                        : !callerPermittedForCall
                          ? "Dial Blocked (Caller ID Not Permitted)"
                          : isActiveCall
                            ? "Call Active"
                            : "Place SIP Call"}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleMute}
                disabled={callStatus !== "in_call"}
                aria-pressed={muted}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-4 py-2.5 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-45"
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
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-45"
              >
                <PhoneOff className="h-4 w-4" aria-hidden="true" />
                <span>Hang Up</span>
              </button>
            </div>
          </form>
        </section>

        {/* Right: Call Status & Keypad */}
        <section className="mw-card lg:col-span-5 rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-100">
              WebPhone Telemetry & Keypad
            </h2>
            <Activity className="h-5 w-5 text-sky-400" aria-hidden="true" />
          </div>

          <div className="rounded-2xl border border-[var(--mw-border)] bg-[#081020] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs uppercase tracking-wider text-slate-400">
                Session Status
              </span>
              {state?.wssConfigured ? (
                <StatusBadge
                  variant={
                    callStatus === "in_call"
                      ? "success"
                      : callStatus === "failed"
                        ? "danger"
                        : "info"
                  }
                  label={callStatus.replace("_", " ").toUpperCase()}
                />
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300">
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>WSS Gateway Missing</span>
                </span>
              )}
            </div>

            <p className="text-2xl font-bold font-mono tabular-nums text-slate-50">
              {formatSeconds(callSeconds)}
            </p>
            <p className="text-xs text-slate-300">{statusDetail}</p>

            {/* WebRTC Stack Telemetry Grid */}
            <div className="grid grid-cols-2 gap-2 border-t border-[var(--mw-border)] pt-3 text-[11px]">
              <div className="rounded-lg border border-[var(--mw-border)] bg-[#0b1427] p-2">
                <span className="block text-slate-400">WSS Transport</span>
                <span
                  className={`font-semibold ${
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
              <div className="rounded-lg border border-[var(--mw-border)] bg-[#0b1427] p-2">
                <span className="block text-slate-400">SIP Registration</span>
                <span
                  className={`font-semibold ${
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
              <div className="rounded-lg border border-[var(--mw-border)] bg-[#0b1427] p-2">
                <span className="block text-slate-400">Microphone</span>
                <span
                  className={`font-semibold ${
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
              <div className="rounded-lg border border-[var(--mw-border)] bg-[#0b1427] p-2">
                <span className="block text-slate-400">ICE / STUN / TURN</span>
                <span className="font-semibold text-sky-200">
                  {iceStatus !== "idle"
                    ? iceStatus.toUpperCase()
                    : state?.webrtc?.iceSummary.iceServersCount
                      ? `${state.webrtc.iceSummary.iceServersCount} Server(s)`
                      : "None"}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleCheckMicrophone()}
                disabled={micStatus === "checking" || isActiveCall}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                <Mic className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                <span>Check Mic</span>
              </button>

              {registrationStatus === "registered" ? (
                <button
                  type="button"
                  onClick={() => void handleDisconnectGateway()}
                  disabled={gatewayBusy || isActiveCall}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-950/30 px-2.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-900/40 disabled:opacity-50"
                >
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Disconnect SIP</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConnectAndRegister()}
                  disabled={!state?.wssConfigured || gatewayBusy || isActiveCall}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-950/35 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-900/45 disabled:opacity-45"
                >
                  <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {gatewayBusy ? "Connecting..." : "Connect & Register"}
                  </span>
                </button>
              )}
            </div>

            <p className="text-[11px] text-slate-400">{micDetail}</p>

            <p className="border-t border-[var(--mw-border)] pt-2 text-[11px] text-slate-300">
              Active CID:{" "}
              {selectedCallerObj ? (
                <span className="font-mono font-semibold text-sky-300">
                  {selectedCallerObj.formatted}{" "}
                  <span className="font-sans font-normal text-slate-200">
                    ({selectedCallerObj.label})
                  </span>
                </span>
              ) : (
                <span className="text-amber-300">None permitted</span>
              )}
            </p>
          </div>

          {/* Interactive Dialpad */}
          <div>
            <p className="mb-2 text-xs font-medium text-slate-400">
              Keypad Input (E.164 Digits)
            </p>
            <div className="grid grid-cols-3 gap-2">
              {DIALPAD_KEYS.map((key) => {
                const disabled =
                  callStatus === "in_call"
                    ? false
                    : isActiveCall || !/^[0-9]$/.test(key);
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={disabled}
                    onClick={() => void handleKeypadPress(key)}
                    className="min-h-12 rounded-xl border border-[var(--mw-border)] bg-[#081020] text-base font-semibold font-mono text-slate-100 hover:border-blue-500/45 hover:bg-slate-800 disabled:opacity-45"
                  >
                    {key}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex justify-between text-xs text-slate-400">
              <button
                type="button"
                disabled={isActiveCall || !destination}
                onClick={() => setDestination((prev) => prev.slice(0, -1))}
                className="rounded-lg px-2 py-1 hover:text-slate-100 disabled:opacity-40"
              >
                Backspace
              </button>
              <button
                type="button"
                disabled={isActiveCall || !destination}
                onClick={() => {
                  setDestination("");
                  setRateMatch(null);
                  setRateCheckedFor(null);
                }}
                className="rounded-lg px-2 py-1 hover:text-slate-100 disabled:opacity-40"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-3 text-xs text-emerald-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>
              Real calls never simulate success. SpoofWave balance:{" "}
              <strong className="font-mono">
                {state?.account ? `$${state.account.balance} USD` : "—"}
              </strong>
            </span>
          </div>
          <audio ref={audioRef} autoPlay className="hidden" />
        </section>
      </div>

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
                  const gwMode = prev.webrtc?.gatewayMode;
                  const isGw = gwMode === "asterisk" || gwMode === "freeswitch";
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
