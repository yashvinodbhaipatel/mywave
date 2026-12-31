"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Mic,
  PhoneCall,
  RefreshCw,
  Server,
  ShieldAlert,
  Stethoscope,
  Wifi,
  XCircle,
} from "lucide-react";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import { Button, ButtonLink } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { Tabs } from "@/components/ui/Tabs";
import type {
  WebRtcDiagnosticsReport,
  WebRtcProvisionedSession,
} from "@/lib/webrtc/gateway-adapter";
import {
  connectAndRegisterSipUa,
  disconnectAndUnregisterSipUa,
  inspectMicrophonePermissionState,
  inspectWebRtcMediaCapabilities,
  probeBrowserIceCandidates,
  requestAndVerifyMicrophone,
  type WebRtcMediaCapabilitiesReport,
} from "@/lib/webrtc/sip-browser";

interface BrowserProbeResult {
  secureContext: boolean;
  webrtcSupported: boolean;
  dtlsSrtpSupported: boolean;
  opusSupported: boolean;
  audioCodecs: string[];
  micStatus: string;
  micDetail: string;
  iceProbeStatus: "not_run" | "running" | "pass" | "warn" | "fail";
  iceProbeDetail: string;
  wssProbeStatus: "not_run" | "skipped" | "running" | "pass" | "fail";
  wssProbeDetail: string;
}

export default function DiagnosticsPage() {
  const router = useRouter();
  const { pushToast } = useToast();

  const [report, setReport] = useState<WebRtcDiagnosticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeGatewayTab, setActiveGatewayTab] = useState<"asterisk" | "freeswitch">(
    "asterisk"
  );
  const [copiedFile, setCopiedFile] = useState<string | null>(null);

  const [probe, setProbe] = useState<BrowserProbeResult>({
    secureContext: true,
    webrtcSupported: true,
    dtlsSrtpSupported: true,
    opusSupported: true,
    audioCodecs: [],
    micStatus: "unknown",
    micDetail: "Not checked yet.",
    iceProbeStatus: "not_run",
    iceProbeDetail: "Run probe to test RTCPeerConnection ICE/STUN/TURN gathering.",
    wssProbeStatus: "not_run",
    wssProbeDetail: "Run probe to test browser microphone, WebRTC APIs, and SIP WSS registration.",
  });

  const fetchDiagnosticsReport = useCallback(
    async (forceRefresh = true) => {
      const res = await fetch(
        `/api/calling/diagnostics${forceRefresh ? "?refresh=1" : ""}`,
        { cache: "no-store" }
      );
      if (res.status === 401) {
        router.push("/login");
        return null;
      }
      const json = (await res.json()) as {
        success: boolean;
        diagnostics?: WebRtcDiagnosticsReport;
        message?: string;
      };
      if (!res.ok || !json.success || !json.diagnostics) {
        throw new Error(json.message ?? "Could not load WebRTC diagnostics.");
      }
      return json.diagnostics;
    },
    [router]
  );

  const handleRefresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const diagnostics = await fetchDiagnosticsReport(true);
      if (diagnostics) setReport(diagnostics);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load diagnostics."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchDiagnosticsReport(true)
      .then((diagnostics) => {
        if (active && diagnostics) setReport(diagnostics);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load diagnostics."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    if (typeof window !== "undefined") {
      const mediaCaps: WebRtcMediaCapabilitiesReport = inspectWebRtcMediaCapabilities();
      void inspectMicrophonePermissionState().then((mic) => {
        if (!active) return;
        setProbe((prev) => ({
          ...prev,
          secureContext: mediaCaps.secureContext,
          webrtcSupported: mediaCaps.rtcPeerConnection,
          dtlsSrtpSupported: mediaCaps.dtlsSrtpSupported,
          opusSupported: mediaCaps.opusSupported,
          audioCodecs: mediaCaps.audioCodecs,
          micStatus: mic.status,
          micDetail: mic.detail,
        }));
      });
    }

    return () => {
      active = false;
    };
  }, [fetchDiagnosticsReport]);

  const handleRunBrowserProbe = async () => {
    if (typeof window === "undefined") return;
    const mediaCaps = inspectWebRtcMediaCapabilities();

    setProbe((prev) => ({
      ...prev,
      secureContext: mediaCaps.secureContext,
      webrtcSupported: mediaCaps.rtcPeerConnection,
      dtlsSrtpSupported: mediaCaps.dtlsSrtpSupported,
      opusSupported: mediaCaps.opusSupported,
      audioCodecs: mediaCaps.audioCodecs,
      micStatus: "checking",
      iceProbeStatus: "running",
      iceProbeDetail: "Gathering browser WebRTC ICE candidates...",
      wssProbeStatus: report?.readyForRegistration ? "running" : "skipped",
      wssProbeDetail: report?.readyForRegistration
        ? "Provisioning session & testing WSS + SIP REGISTER handshake..."
        : "Skipped WSS registration test because gateway/Siperb configuration is incomplete.",
    }));

    let iceServersForProbe: RTCIceServer[] = [];
    let iceTimeoutMs = 3500;
    try {
      const iceRes = await fetch("/api/calling/diagnostics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      if (iceRes.ok) {
        const iceJson = (await iceRes.json()) as {
          iceServers?: RTCIceServer[];
          iceGatheringTimeoutMs?: number;
        };
        iceServersForProbe = iceJson.iceServers ?? [];
        iceTimeoutMs = iceJson.iceGatheringTimeoutMs ?? 3500;
      }
    } catch {
      // Fallback to empty list if POST fails
    }

    const [micRes, iceProbeRes] = await Promise.all([
      requestAndVerifyMicrophone(),
      probeBrowserIceCandidates({
        iceServers: iceServersForProbe,
        timeoutMs: iceTimeoutMs,
      }),
    ]);
    const micStatus = micRes.ok ? "granted" : micRes.status;
    const micDetail = micRes.ok ? micRes.detail : micRes.error;

    if (!report?.readyForRegistration || !report.sipAccounts[0]) {
      setProbe({
        secureContext: mediaCaps.secureContext,
        webrtcSupported: mediaCaps.rtcPeerConnection,
        dtlsSrtpSupported: mediaCaps.dtlsSrtpSupported,
        opusSupported: mediaCaps.opusSupported,
        audioCodecs: mediaCaps.audioCodecs,
        micStatus,
        micDetail,
        iceProbeStatus: iceProbeRes.status,
        iceProbeDetail: iceProbeRes.detail,
        wssProbeStatus: "skipped",
        wssProbeDetail:
          "Skipped WSS handshake: configure ALLOW_BROWSER_SIP_WS=true and SIPERB_PAT (or WSS gateway vars) first.",
      });
      return;
    }

    const testSipId =
      report.sipAccounts.find((a) => a.status === 1)?.id ??
      report.sipAccounts[0].id;

    try {
      const res = await fetch("/api/sip-calling", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "provision_registration",
          sip_account_id: testSipId,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        session?: WebRtcProvisionedSession;
      };
      if (!res.ok || !json.success || !json.session) {
        throw new Error(json.message ?? "Gateway session provisioning failed.");
      }

      const { userAgent, registerer } = await connectAndRegisterSipUa({
        session: json.session,
        timeoutMs: 9000,
      });

      await disconnectAndUnregisterSipUa({
        userAgent,
        registerer,
        extraHeaders: json.session.registerExtraHeaders ?? json.session.extraHeaders,
      });

      setProbe({
        secureContext: mediaCaps.secureContext,
        webrtcSupported: mediaCaps.rtcPeerConnection,
        dtlsSrtpSupported: mediaCaps.dtlsSrtpSupported,
        opusSupported: mediaCaps.opusSupported,
        audioCodecs: mediaCaps.audioCodecs,
        micStatus,
        micDetail,
        iceProbeStatus: iceProbeRes.status,
        iceProbeDetail: iceProbeRes.detail,
        wssProbeStatus: "pass",
        wssProbeDetail: `WSS connected and SIP REGISTER succeeded against ${json.session.sipDomain} (${json.session.gatewayLabel}). Registration passed — outbound PSTN routing still requires an actual call test.`,
      });
      pushToast({
        tone: "success",
        title: "WebRTC REGISTER probe succeeded",
        detail: "WSS TLS transport, SIP REGISTER, and browser mic/ICE passed.",
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "WSS / SIP registration probe failed.";
      setProbe({
        secureContext: mediaCaps.secureContext,
        webrtcSupported: mediaCaps.rtcPeerConnection,
        dtlsSrtpSupported: mediaCaps.dtlsSrtpSupported,
        opusSupported: mediaCaps.opusSupported,
        audioCodecs: mediaCaps.audioCodecs,
        micStatus,
        micDetail,
        iceProbeStatus: iceProbeRes.status,
        iceProbeDetail: iceProbeRes.detail,
        wssProbeStatus: "fail",
        wssProbeDetail: msg,
      });
      pushToast({
        tone: "error",
        title: "WebRTC connection probe failed",
        detail: msg,
      });
    }
  };

  const handleCopy = async (filename: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedFile(filename);
      setTimeout(() => setCopiedFile(null), 2000);
    } catch {
      pushToast({
        tone: "error",
        title: "Copy failed",
        detail: "Select and copy the snippet manually.",
      });
    }
  };

  const selectedTemplate = report?.gatewayTemplates.find(
    (t) => t.gateway === activeGatewayTab
  );

  return (
    <div className="space-y-8 min-w-0">
      <PageHeader
        breadcrumbs={[
          { label: "MyWave", href: "/" },
          { label: "System" },
          { label: "Diagnostics" },
        ]}
        title="WebRTC & SIP Diagnostics"
        subtitle="Live verification of SpoofWave SIP transport capabilities, STUN/TURN ICE settings, browser microphone access, and gateway readiness."
        titleBadge={
          report ? (
            <StatusBadge
              variant={report.readyForCalls ? "success" : "warning"}
              pulse={report.readyForCalls}
              label={
                report.readyForCalls
                  ? `Ready (${report.gatewayMode})`
                  : "Setup Incomplete"
              }
            />
          ) : null
        }
        actions={
          <>
            <ButtonLink href="/calling" variant="info" size="md">
              <PhoneCall className="h-4 w-4" aria-hidden="true" />
              <span>Open Calling Console</span>
            </ButtonLink>

            <Button
              variant="secondary"
              size="md"
              onClick={() => void handleRefresh()}
              disabled={loading}
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Re-check Diagnostics</span>
            </Button>
          </>
        }
      />

      {error && (
        <ProviderNotice
          tone="warning"
          title="Could not fetch diagnostics"
          description={error}
        />
      )}

      {loading && !report ? (
        <SkeletonRows rows={5} />
      ) : (
        report && (
          <>
            {/* 8-Layer Readiness Breakdown (Distinguishes Registration from Working Calls) */}
            <GlassCard elevation="hero" padding="default" className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="mw-type-label">8-Layer Path Matrix</p>
                  <h2 className="mw-type-section mt-1">
                    End-to-End Readiness Matrix (Siperb + SpoofWave + Browser)
                  </h2>
                  <p className="mw-type-supporting-sm mt-1">
                    Tracks every layer separately so SIP registration is never confused with verified outbound audio calling.
                  </p>
                </div>
                <StatusBadge
                  variant={report.readyForCalls ? "success" : "warning"}
                  label={
                    report.readyForCalls
                      ? `Gateway Ready (${report.gatewayMode})`
                      : "Setup Incomplete"
                  }
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {report.readinessDimensions.map((dim) => {
                  const isMic = dim.id === "browser_mic";
                  const badgeVariant = isMic
                    ? probe.micStatus === "granted"
                      ? "success"
                      : probe.micStatus === "denied" || probe.micStatus === "insecure_context"
                        ? "danger"
                        : "warning"
                    : dim.status === "pass"
                      ? "success"
                      : dim.status === "warn"
                        ? "warning"
                        : "danger";
                  const badgeLabel = isMic
                    ? probe.micStatus.toUpperCase()
                    : dim.status === "pass"
                      ? "OK"
                      : dim.status === "warn"
                        ? "WARN"
                        : "BLOCKED";
                  const detailText = isMic ? probe.micDetail : dim.detail;

                  return (
                    <div
                      key={dim.id}
                      className="mw-glass-well rounded-xl border p-4 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <span className="text-xs font-semibold text-[var(--mw-text)] min-w-0">
                          {dim.label}
                        </span>
                        <StatusBadge variant={badgeVariant} label={badgeLabel} />
                      </div>
                      <p className="text-[11px] leading-relaxed text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                        {detailText}
                      </p>
                    </div>
                  );
                })}
              </div>
            </GlassCard>

            {/* Siperb Hosted Gateway + SpoofWave SIP Trunk + Media Match Cards */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <section className="mw-card min-w-0 rounded-2xl border p-4 space-y-2.5 text-xs">
                <h2 className="mw-type-card-title text-sm">
                  Siperb Hosted SBC &amp; Provisioning
                </h2>
                <dl className="space-y-1.5">
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">API / PAT</dt>
                    <dd className="min-w-0 font-mono text-[var(--mw-text)] [overflow-wrap:anywhere]">
                      {report.siperb?.apiReachable
                        ? `Connected (${report.siperb.userIdMasked ?? "ok"})`
                        : report.siperb?.patConfigured
                          ? "Auth Error"
                          : "Unset"}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">Script Devices</dt>
                    <dd className="min-w-0 font-mono text-[var(--mw-brand-ink)]">
                      {report.siperb
                        ? `${report.siperb.scriptDevicesCount} script / ${report.siperb.totalDevices} total`
                        : "—"}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">Target Connection</dt>
                    <dd className="min-w-0 font-mono text-[var(--mw-warning-ink)] [overflow-wrap:anywhere]">
                      {report.siperb?.targetConnection
                        ? `${report.siperb.targetConnection.name} (${report.siperb.targetConnection.type})`
                        : report.siperb?.preferredConnectionName ?? "webwave"}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">SBC / Registration</dt>
                    <dd className="min-w-0 font-mono text-[var(--mw-text)] break-all">
                      {report.siperb?.targetConnection?.sbcHost ?? "eu-west-1-sbc-1.siperb.com"}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="mw-card min-w-0 rounded-2xl border p-4 space-y-2.5 text-xs">
                <h2 className="mw-type-card-title text-sm">
                  SpoofWave SIP &amp; Auth Status (Masked)
                </h2>
                <dl className="space-y-1.5">
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">SIP Server</dt>
                    <dd className="min-w-0 font-mono text-[var(--mw-brand-ink)] [overflow-wrap:anywhere]">
                      {report.spoofwaveTrunk.domain}:{report.spoofwaveTrunk.port} ({report.spoofwaveTrunk.transport})
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">DNS A Record</dt>
                    <dd className="min-w-0 font-mono text-[var(--mw-text)] [overflow-wrap:anywhere]">
                      {report.dnsProbe.resolvedIps[0] ?? "Unresolved"}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">REST API Auth</dt>
                    <dd className="min-w-0 font-mono text-[var(--mw-text)] [overflow-wrap:anywhere]">
                      {report.authStatus.spoofwaveApiAuth}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">Balance</dt>
                    <dd
                      className={`min-w-0 font-mono font-semibold ${
                        report.accountZeroBalance ? "text-[var(--mw-warning-icon)]" : "text-[var(--mw-success-ink)]"
                      }`}
                    >
                      {report.accountBalanceUsd ? `$${report.accountBalanceUsd} USD` : "—"}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="mw-card min-w-0 rounded-2xl border p-4 space-y-2.5 text-xs">
                <h2 className="mw-type-card-title text-sm">
                  WebRTC Media &amp; Codec Match
                </h2>
                <dl className="space-y-1.5">
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">DTLS-SRTP</dt>
                    <dd className="font-semibold text-[var(--mw-success-ink)]">
                      {probe.dtlsSrtpSupported ? "Supported" : "Unavailable"}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">Browser Codecs</dt>
                    <dd className="min-w-0 font-mono text-[var(--mw-text)] [overflow-wrap:anywhere]">
                      {probe.audioCodecs.length > 0
                        ? probe.audioCodecs.slice(0, 4).join(", ")
                        : "WebRTC RTP"}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-[var(--mw-text-secondary)]">SpoofWave Codecs</dt>
                    <dd className="min-w-0 font-mono text-[var(--mw-warning-ink)] [overflow-wrap:anywhere]">
                      {report.mediaRequirements.spoofwaveTrunkFlags.slice(0, 4).join(", ")}
                    </dd>
                  </div>
                </dl>
                <p className="border-t border-[var(--mw-border)] pt-2 text-[11px] leading-relaxed text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                  {report.mediaRequirements.codecMatchNote}
                </p>
              </section>
            </div>

            {/* SpoofWave Provider Transport Feasibility Assessment */}
            <section className="mw-card rounded-2xl border border-[#FBBF24]/35 bg-[#FBBF24]/[0.07] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <ShieldAlert
                    className="mt-0.5 h-5 w-5 shrink-0 text-[#FBBF24]"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="mw-type-card-title">
                      SpoofWave Direct Browser WebRTC Determination
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--mw-text-secondary)]">
                      {report.directSpoofWaveSummary}
                    </p>
                  </div>
                </div>
                <StatusBadge
                  variant={report.readyForCalls ? "success" : "warning"}
                  label={
                    report.readyForCalls
                      ? `Gateway Ready (${report.gatewayMode})`
                      : "Direct SpoofWave WSS Missing"
                  }
                />
              </div>

              <div className="mw-glass-well rounded-xl border p-4 space-y-2">
                <p className="text-xs font-semibold text-[var(--mw-text)]">
                  Missing Provider Requirements (from SpoofWave OpenAPI &amp; Live Account):
                </p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-[var(--mw-text-secondary)]">
                  {report.missingProviderSpecs.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </section>

            {/* Server & Gateway Checklist */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <section className="mw-card min-w-0 lg:col-span-7 rounded-2xl border p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Stethoscope
                      className="h-5 w-5 text-[var(--mw-brand-ink)] shrink-0"
                      aria-hidden="true"
                    />
                    <h2 className="mw-type-card-title min-w-0">
                      Gateway &amp; Environment Checks
                    </h2>
                  </div>
                  <StatusBadge
                    variant={report.readyForCalls ? "success" : "neutral"}
                    label={report.gatewayLabel}
                  />
                </div>

                <ul className="space-y-3" role="list">
                  {report.checks.map((chk) => (
                    <li
                      key={chk.id}
                      className="mw-glass-well rounded-xl border p-4 min-w-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-start gap-2 min-w-0">
                          {chk.status === "pass" ? (
                            <CheckCircle2
                              className="mt-0.5 h-4 w-4 text-[var(--mw-success-ink)] shrink-0"
                              aria-hidden="true"
                            />
                          ) : chk.status === "warn" ? (
                            <AlertTriangle
                              className="mt-0.5 h-4 w-4 text-[var(--mw-warning-icon)] shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <XCircle
                              className="mt-0.5 h-4 w-4 text-[var(--mw-danger-icon)] shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="min-w-0 text-xs font-semibold text-[var(--mw-text)] [overflow-wrap:anywhere]">
                            {chk.label}
                          </span>
                        </div>
                        {chk.envKey && (
                          <code className="min-w-0 max-w-full break-all text-[11px] font-mono text-[var(--mw-brand-ink)]">
                            {chk.envKey}
                          </code>
                        )}
                      </div>
                      <p className="mt-1.5 pl-6 text-xs leading-relaxed text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                        {chk.detail}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Browser Client Live Probe */}
              <section className="mw-card min-w-0 lg:col-span-5 rounded-2xl border p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="mw-type-card-title min-w-0">
                    Browser WebRTC &amp; WSS Probe
                  </h2>
                  <Wifi className="h-5 w-5 text-[var(--mw-brand-ink)] shrink-0" aria-hidden="true" />
                </div>

                <p className="text-xs leading-relaxed text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                  Tests browser HTTPS context, <code className="font-mono text-[var(--mw-text)]">RTCPeerConnection</code>,
                  microphone capture, and (when configured) performs a non-calling SIP{" "}
                  <code className="font-mono text-[var(--mw-text)]">REGISTER</code> handshake to report real
                  connection errors.
                </p>

                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  onClick={() => void handleRunBrowserProbe()}
                  disabled={
                    probe.micStatus === "checking" ||
                    probe.wssProbeStatus === "running"
                  }
                >
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {probe.wssProbeStatus === "running"
                      ? "Probing WSS & SIP..."
                      : "Run Browser Mic & WSS Probe"}
                  </span>
                </Button>

                <div className="space-y-2.5 text-xs">
                  <div className="mw-glass-well rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[var(--mw-text-secondary)]">HTTPS / Secure Context</span>
                    <StatusBadge
                      variant={probe.secureContext ? "success" : "danger"}
                      label={probe.secureContext ? "Secure" : "Insecure Context"}
                    />
                  </div>

                  <div className="mw-glass-well rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[var(--mw-text-secondary)]">WebRTC API</span>
                    <StatusBadge
                      variant={probe.webrtcSupported ? "success" : "danger"}
                      label={probe.webrtcSupported ? "Supported" : "Unavailable"}
                    />
                  </div>

                  <div className="mw-glass-well rounded-xl border p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[var(--mw-text-secondary)]">Microphone Permission</span>
                      <StatusBadge
                        variant={
                          probe.micStatus === "granted"
                            ? "success"
                            : probe.micStatus === "denied" ||
                                probe.micStatus === "insecure_context"
                              ? "danger"
                              : "warning"
                        }
                        label={probe.micStatus.toUpperCase()}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">{probe.micDetail}</p>
                  </div>

                  <div className="mw-glass-well rounded-xl border p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[var(--mw-text-secondary)]">ICE / STUN / TURN Gather</span>
                      <StatusBadge
                        variant={
                          probe.iceProbeStatus === "pass"
                            ? "success"
                            : probe.iceProbeStatus === "fail"
                              ? "danger"
                              : probe.iceProbeStatus === "warn"
                                ? "warning"
                                : "neutral"
                        }
                        label={probe.iceProbeStatus.toUpperCase()}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">{probe.iceProbeDetail}</p>
                  </div>

                  <div className="mw-glass-well rounded-xl border p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[var(--mw-text-secondary)]">WSS &amp; SIP REGISTER</span>
                      <StatusBadge
                        variant={
                          probe.wssProbeStatus === "pass"
                            ? "success"
                            : probe.wssProbeStatus === "fail"
                              ? "danger"
                              : "neutral"
                        }
                        label={probe.wssProbeStatus.toUpperCase()}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                      {probe.wssProbeDetail}
                    </p>
                  </div>
                </div>
              </section>
            </div>

            {/* Live SIP Account Transport Table */}
            <section className="mw-card rounded-2xl border p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Server className="h-5 w-5 text-[var(--mw-brand-ink)]" aria-hidden="true" />
                <h2 className="mw-type-card-title">
                  Live SpoofWave SIP Account Compatibility ({report.sipAccounts.length})
                </h2>
              </div>

              <div className="table-wrapper">
                <table className="mw-table mw-table-stackable">
                  <caption className="visually-hidden">
                    SpoofWave SIP account WebRTC and trunk compatibility matrix
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">SIP Account</th>
                      <th scope="col">Mode</th>
                      <th scope="col">Codecs &amp; NAT</th>
                      <th scope="col">Caller ID</th>
                      <th scope="col">Compatibility Assessment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.sipAccounts.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-6 text-center text-sm text-[var(--mw-text-secondary)]"
                        >
                          No SpoofWave SIP accounts loaded.
                        </td>
                      </tr>
                    ) : (
                      report.sipAccounts.map((acc) => (
                        <tr key={acc.id}>
                          <th scope="row" data-label="SIP Account" className="font-mono">
                            #{acc.id} — {acc.username}
                          </th>
                          <td data-label="Mode" className="font-mono text-xs uppercase text-[var(--mw-brand-ink)]">
                            {acc.mode}
                          </td>
                          <td data-label="Codecs & NAT" className="font-mono text-xs text-[var(--mw-text-secondary)]">
                            <div>{acc.codec ?? "—"}</div>
                            <div className="text-[var(--mw-text-muted)]">{acc.nat ?? "—"}</div>
                          </td>
                          <td data-label="Caller ID" className="font-mono text-xs">
                            {acc.callerId ? (
                              <span className="text-[var(--mw-success-ink)]">+{acc.callerId}</span>
                            ) : (
                              <span className="text-[var(--mw-text-muted)]">Unset</span>
                            )}
                          </td>
                          <td data-label="Compatibility">
                            <p className="text-xs leading-relaxed text-[var(--mw-text-secondary)]">
                              {acc.compatibilityNote}
                            </p>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Hosted Gateway Architecture Blueprint */}
            <section className="mw-card rounded-2xl border border-[#A78BFA]/30 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="mw-type-card-title">
                    Hosted Gateway Architecture (Zero VPS Required with Siperb)
                  </h2>
                  <p className="mt-1 text-xs text-[var(--mw-text-secondary)]">
                    Keeps MyWave on GitHub &amp; Vercel while bridging browser WebRTC WSS + DTLS-SRTP to SpoofWave via Siperb&apos;s SBC.
                  </p>
                </div>
                <StatusBadge
                  variant={report.gatewayArchitecture.providerKind === "siperb" ? "info" : "warning"}
                  label={
                    report.gatewayArchitecture.providerKind === "siperb"
                      ? "Siperb Hosted SBC (No VPS)"
                      : "Gateway Required"
                  }
                />
              </div>

              <pre className="mw-glass-well overflow-x-auto rounded-xl border p-4 font-mono text-xs leading-relaxed text-[var(--mw-brand-ink)]">
                {report.gatewayArchitecture.diagramLines.join("\n")}
              </pre>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 text-xs">
                <div className="mw-glass-well min-w-0 rounded-xl border p-4 space-y-2">
                  <h3 className="font-semibold text-[var(--mw-text)]">
                    Minimum Requirements
                  </h3>
                  <ul className="list-disc space-y-1 pl-4 text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                    {report.gatewayArchitecture.minimumHostRequirements.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div className="mw-glass-well min-w-0 rounded-xl border p-4 space-y-2">
                  <h3 className="font-semibold text-[var(--mw-text)]">
                    Network / Firewall Paths
                  </h3>
                  <ul className="list-disc space-y-1 pl-4 font-mono text-[11px] text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                    {report.gatewayArchitecture.requiredPorts.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div className="mw-glass-well min-w-0 rounded-xl border p-4 space-y-2">
                  <h3 className="font-semibold text-[var(--mw-text)]">
                    Provider Verification Checklist
                  </h3>
                  <ul className="list-disc space-y-1 pl-4 text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                    {report.gatewayArchitecture.questionsForSpoofWave.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>

            {/* Troubleshooting Guide */}
            <section className="mw-card rounded-2xl border p-5 space-y-3">
              <h2 className="mw-type-card-title">
                Troubleshooting &amp; Deployment Notes
              </h2>
              <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-[var(--mw-text-secondary)]">
                {report.troubleshootingSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </section>

            {/* Self-Hosted Asterisk / FreeSWITCH Integration Blueprint */}
            <GlassCard elevation="elevated" padding="default" className="space-y-4">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <h2 className="mw-type-card-title">
                    Self-Hosted Asterisk / FreeSWITCH WebRTC Gateway Templates
                  </h2>
                  <p className="mw-type-supporting-sm mt-1">
                    Host Asterisk or FreeSWITCH independently on a Linux/Docker
                    host to terminate browser WSS + DTLS-SRTP calls and bridge
                    them out over your SpoofWave SIP trunk.
                  </p>
                </div>
                <Tabs
                  label="Gateway configuration template"
                  options={[
                    { id: "asterisk", label: "Asterisk" },
                    { id: "freeswitch", label: "FreeSWITCH" },
                  ]}
                  value={activeGatewayTab}
                  onChange={setActiveGatewayTab}
                />
              </div>

              {selectedTemplate && (
                <div key={activeGatewayTab} className="mw-tab-panel-fade space-y-4">
                  <p className="text-xs text-[var(--mw-text-secondary)]">
                    {selectedTemplate.summary}
                  </p>
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {selectedTemplate.files.map((file) => (
                      <div
                        key={file.filename}
                        className="mw-glass-well min-w-0 rounded-xl border overflow-hidden flex flex-col"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--mw-border)] bg-[var(--mw-control-bg)] px-3.5 py-2">
                          <span className="font-mono text-xs font-semibold text-[var(--mw-brand-ink)] break-all">
                            {file.filename}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(file.filename, file.content)
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--mw-border-strong)] bg-[var(--mw-surface-secondary)] px-2 py-1 text-[11px] text-[var(--mw-text)] transition-colors hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)]"
                          >
                            {copiedFile === file.filename ? (
                              <>
                                <Check className="h-3 w-3 text-[var(--mw-success-ink)]" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="overflow-x-auto p-3.5 text-[11px] leading-relaxed font-mono text-[var(--mw-text)]">
                          {file.content}
                        </pre>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </GlassCard>
          </>
        )
      )}
    </div>
  );
}
