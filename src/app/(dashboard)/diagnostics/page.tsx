"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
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
import type {
  WebRtcDiagnosticsReport,
  WebRtcProvisionedSession,
} from "@/lib/webrtc/gateway-adapter";
import {
  connectAndRegisterSipUa,
  inspectMicrophonePermissionState,
  requestAndVerifyMicrophone,
} from "@/lib/webrtc/sip-browser";

interface BrowserProbeResult {
  secureContext: boolean;
  webrtcSupported: boolean;
  micStatus: string;
  micDetail: string;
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
    micStatus: "unknown",
    micDetail: "Not checked yet.",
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
      void inspectMicrophonePermissionState().then((mic) => {
        if (!active) return;
        setProbe((prev) => ({
          ...prev,
          secureContext: window.isSecureContext,
          webrtcSupported: typeof window.RTCPeerConnection === "function",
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
    const isSecure = window.isSecureContext;
    const hasRtc = typeof window.RTCPeerConnection === "function";

    setProbe((prev) => ({
      ...prev,
      secureContext: isSecure,
      webrtcSupported: hasRtc,
      micStatus: "checking",
      wssProbeStatus: report?.readyForRegistration ? "running" : "skipped",
      wssProbeDetail: report?.readyForRegistration
        ? "Provisioning session & testing WSS + SIP REGISTER handshake..."
        : "Skipped WSS registration test because gateway environment variables are incomplete.",
    }));

    const micRes = await requestAndVerifyMicrophone();
    const micStatus = micRes.ok ? "granted" : micRes.status;
    const micDetail = micRes.ok ? micRes.detail : micRes.error;

    if (!report?.readyForRegistration || !report.sipAccounts[0]) {
      setProbe({
        secureContext: isSecure,
        webrtcSupported: hasRtc,
        micStatus,
        micDetail,
        wssProbeStatus: "skipped",
        wssProbeDetail:
          "Skipped WSS handshake: configure ALLOW_BROWSER_SIP_WS=true, WSS URL, SIP domain, and gateway/provider credentials first.",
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

      await registerer.unregister().catch(() => {});
      await userAgent.stop().catch(() => {});

      setProbe({
        secureContext: isSecure,
        webrtcSupported: hasRtc,
        micStatus,
        micDetail,
        wssProbeStatus: "pass",
        wssProbeDetail: `WSS connected and SIP REGISTER succeeded against ${json.session.sipDomain} (${json.session.gatewayLabel}). Cleanly unregistered.`,
      });
      pushToast({
        tone: "success",
        title: "WebRTC probe succeeded",
        detail: "WSS TLS transport, SIP REGISTER, and browser audio passed.",
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "WSS / SIP registration probe failed.";
      setProbe({
        secureContext: isSecure,
        webrtcSupported: hasRtc,
        micStatus,
        micDetail,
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
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            WebRTC &amp; SIP Connection Diagnostics
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Live verification of SpoofWave SIP transport capabilities, STUN/TURN
            ICE settings, browser microphone access, and gateway readiness.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <Link
            href="/calling"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-sky-500/35 bg-sky-950/35 px-4 py-2 text-sm font-medium text-sky-200 hover:bg-sky-900/45"
          >
            <PhoneCall className="h-4 w-4" aria-hidden="true" />
            <span>Open Calling Console</span>
          </Link>

          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={loading}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Re-check Diagnostics</span>
          </button>
        </div>
      </div>

      {error && (
        <ProviderNotice
          tone="warning"
          title="Could not fetch diagnostics"
          description={error}
        />
      )}

      {loading && !report ? (
        <div
          aria-busy="true"
          aria-hidden="true"
          className="mw-skeleton space-y-4"
        >
          <div className="mw-skeleton-bar h-28 w-full" />
          <div className="mw-skeleton-bar h-44 w-full" />
        </div>
      ) : (
        report && (
          <>
            {/* SpoofWave Provider Transport Feasibility Assessment */}
            <section className="mw-card rounded-2xl border border-amber-500/35 bg-amber-950/15 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <ShieldAlert
                    className="mt-0.5 h-5 w-5 shrink-0 text-amber-400"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      SpoofWave Direct Browser WebRTC Determination
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-slate-200">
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

              <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-4 space-y-2">
                <p className="text-xs font-semibold text-slate-200">
                  Missing Provider Requirements (from SpoofWave OpenAPI &amp; Live Account):
                </p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-slate-300">
                  {report.missingProviderSpecs.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </section>

            {/* Server & Gateway Checklist */}
            <div className="grid gap-6 lg:grid-cols-12">
              <section className="mw-card lg:col-span-7 rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Stethoscope
                      className="h-5 w-5 text-sky-400"
                      aria-hidden="true"
                    />
                    <h2 className="text-base font-semibold text-slate-100">
                      Gateway &amp; Environment Checks
                    </h2>
                  </div>
                  <StatusBadge
                    variant={report.readyForCalls ? "success" : "neutral"}
                    label={report.gatewayLabel}
                  />
                </div>

                <ul className="space-y-2.5" role="list">
                  {report.checks.map((chk) => (
                    <li
                      key={chk.id}
                      className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {chk.status === "pass" ? (
                            <CheckCircle2
                              className="h-4 w-4 text-emerald-400 shrink-0"
                              aria-hidden="true"
                            />
                          ) : chk.status === "warn" ? (
                            <AlertTriangle
                              className="h-4 w-4 text-amber-400 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <XCircle
                              className="h-4 w-4 text-rose-400 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="text-xs font-semibold text-slate-100">
                            {chk.label}
                          </span>
                        </div>
                        {chk.envKey && (
                          <code className="text-[11px] font-mono text-sky-300">
                            {chk.envKey}
                          </code>
                        )}
                      </div>
                      <p className="mt-1.5 pl-6 text-xs leading-relaxed text-slate-300">
                        {chk.detail}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Browser Client Live Probe */}
              <section className="mw-card lg:col-span-5 rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-100">
                    Browser WebRTC &amp; WSS Probe
                  </h2>
                  <Wifi className="h-5 w-5 text-sky-400" aria-hidden="true" />
                </div>

                <p className="text-xs leading-relaxed text-slate-300">
                  Tests browser HTTPS context, <code className="font-mono">RTCPeerConnection</code>,
                  microphone capture, and (when configured) performs a non-calling SIP{" "}
                  <code className="font-mono">REGISTER</code> handshake to report real
                  connection errors.
                </p>

                <button
                  type="button"
                  onClick={() => void handleRunBrowserProbe()}
                  disabled={
                    probe.micStatus === "checking" ||
                    probe.wssProbeStatus === "running"
                  }
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                >
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {probe.wssProbeStatus === "running"
                      ? "Probing WSS & SIP..."
                      : "Run Browser Mic & WSS Probe"}
                  </span>
                </button>

                <div className="space-y-2.5 text-xs">
                  <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3 flex items-center justify-between">
                    <span className="text-slate-300">HTTPS / Secure Context</span>
                    <StatusBadge
                      variant={probe.secureContext ? "success" : "danger"}
                      label={probe.secureContext ? "Secure" : "Insecure Context"}
                    />
                  </div>

                  <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3 flex items-center justify-between">
                    <span className="text-slate-300">WebRTC API</span>
                    <StatusBadge
                      variant={probe.webrtcSupported ? "success" : "danger"}
                      label={probe.webrtcSupported ? "Supported" : "Unavailable"}
                    />
                  </div>

                  <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Microphone Permission</span>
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
                    <p className="text-[11px] text-slate-400">{probe.micDetail}</p>
                  </div>

                  <div className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">WSS &amp; SIP REGISTER</span>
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
                    <p className="text-[11px] text-slate-300">
                      {probe.wssProbeDetail}
                    </p>
                  </div>
                </div>
              </section>
            </div>

            {/* Live SIP Account Transport Table */}
            <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Server className="h-5 w-5 text-sky-400" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-100">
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
                          className="py-6 text-center text-sm text-slate-300"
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
                          <td data-label="Mode" className="font-mono text-xs uppercase text-sky-300">
                            {acc.mode}
                          </td>
                          <td data-label="Codecs & NAT" className="font-mono text-xs text-slate-300">
                            <div>{acc.codec ?? "—"}</div>
                            <div className="text-slate-400">{acc.nat ?? "—"}</div>
                          </td>
                          <td data-label="Caller ID" className="font-mono text-xs">
                            {acc.callerId ? (
                              <span className="text-emerald-300">+{acc.callerId}</span>
                            ) : (
                              <span className="text-slate-400">Unset</span>
                            )}
                          </td>
                          <td data-label="Compatibility">
                            <p className="text-xs leading-relaxed text-slate-200">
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

            {/* Self-Hosted Asterisk / FreeSWITCH Integration Blueprint */}
            <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    Self-Hosted Asterisk / FreeSWITCH WebRTC Gateway Templates
                  </h2>
                  <p className="mt-1 text-xs text-slate-300">
                    Host Asterisk or FreeSWITCH independently on a Linux/Docker
                    host to terminate browser WSS + DTLS-SRTP calls and bridge
                    them out over your SpoofWave SIP trunk.
                  </p>
                </div>
                <div className="flex gap-2">
                  {(["asterisk", "freeswitch"] as const).map((gw) => (
                    <button
                      key={gw}
                      type="button"
                      onClick={() => setActiveGatewayTab(gw)}
                      className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
                        activeGatewayTab === gw
                          ? "bg-blue-600 text-white"
                          : "border border-[var(--mw-border-strong)] bg-slate-900 text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      {gw === "freeswitch" ? "FreeSWITCH" : "Asterisk"}
                    </button>
                  ))}
                </div>
              </div>

              {selectedTemplate && (
                <div className="space-y-4">
                  <p className="text-xs text-slate-300">
                    {selectedTemplate.summary}
                  </p>
                  <div className="grid gap-4 lg:grid-cols-2">
                    {selectedTemplate.files.map((file) => (
                      <div
                        key={file.filename}
                        className="rounded-xl border border-[var(--mw-border)] bg-[#081020] overflow-hidden flex flex-col"
                      >
                        <div className="flex items-center justify-between border-b border-[var(--mw-border)] bg-[#0b1427] px-3.5 py-2">
                          <span className="font-mono text-xs font-semibold text-sky-300">
                            {file.filename}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(file.filename, file.content)
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--mw-border-strong)] bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                          >
                            {copiedFile === file.filename ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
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
                        <pre className="overflow-x-auto p-3.5 text-[11px] leading-relaxed font-mono text-slate-200">
                          {file.content}
                        </pre>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </>
        )
      )}
    </div>
  );
}
