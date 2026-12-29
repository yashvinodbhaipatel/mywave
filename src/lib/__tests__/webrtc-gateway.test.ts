import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWebRtcGatewayEnv } from "@/lib/env";
import { clearSpoofWaveCaches } from "@/lib/spoofwave/client";
import { resetThrottleForTests } from "@/lib/spoofwave/throttle";
import {
  buildWebRtcDiagnostics,
  provisionWebRtcGatewaySession,
} from "@/lib/webrtc/gateway-adapter";
import {
  buildSafeIceSummary,
  isValidIceUrl,
  mintEphemeralTurnCredentials,
  provisionWebRtcIceServers,
} from "@/lib/webrtc/ice";

describe("WebRTC Gateway Config, ICE Servers & Diagnostics", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    clearSpoofWaveCaches();
    resetThrottleForTests();
    process.env.SPOOFWAVE_API_KEY = "test-portal-key";
    delete process.env.ALLOW_BROWSER_SIP_WS;
    delete process.env.WEBRTC_GATEWAY_MODE;
    delete process.env.WEBRTC_SIP_WSS_URL;
    delete process.env.SPOOFWAVE_SIP_WSS_URL;
    delete process.env.WEBRTC_SIP_DOMAIN;
    delete process.env.SPOOFWAVE_SIP_DOMAIN;
    delete process.env.WEBRTC_SIP_REALM;
    delete process.env.WEBRTC_SIP_USERNAME;
    delete process.env.WEBRTC_SIP_PASSWORD;
    delete process.env.WEBRTC_AUTH_SHARED_SECRET;
    delete process.env.WEBRTC_STUN_URLS;
    delete process.env.WEBRTC_TURN_URL;
    delete process.env.WEBRTC_TURN_SECRET;
    delete process.env.WEBRTC_TURN_USERNAME;
    delete process.env.WEBRTC_TURN_CREDENTIAL;
    delete process.env.WEBRTC_ICE_SERVERS_JSON;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("rejects insecure ws:// URLs and validates strict wss:// transport", () => {
    process.env.ALLOW_BROWSER_SIP_WS = "true";
    process.env.WEBRTC_SIP_WSS_URL = "ws://insecure.example.com:8088/ws";
    process.env.WEBRTC_SIP_DOMAIN = "pbx.example.com";

    const invalid = getWebRtcGatewayEnv();
    expect(invalid.rawWssInvalid).toBe(true);
    expect(invalid.wssUrl).toBeNull();
    expect(invalid.ready).toBe(false);

    process.env.WEBRTC_SIP_WSS_URL = "wss://pbx.example.com:8089/ws";
    process.env.WEBRTC_GATEWAY_MODE = "asterisk";
    process.env.WEBRTC_SIP_USERNAME = "mywave-webrtc";
    process.env.WEBRTC_SIP_PASSWORD = "strong-gateway-password";

    const valid = getWebRtcGatewayEnv();
    expect(valid.mode).toBe("asterisk");
    expect(valid.authStrategy).toBe("gateway_extension");
    expect(valid.ready).toBe(true);
  });

  it("validates STUN/TURN URLs and mints ephemeral HMAC TURN credentials without leaking TURN secret", () => {
    expect(isValidIceUrl("stun:stun.l.google.com:19302")).toBe(true);
    expect(isValidIceUrl("turns:turn.example.com:5349?transport=tcp")).toBe(true);
    expect(isValidIceUrl("http://not-ice.example.com")).toBe(false);

    process.env.WEBRTC_STUN_URLS =
      "stun:stun.l.google.com:19302,http://invalid-stun.local";
    process.env.WEBRTC_TURN_URL = "turns:turn.example.com:5349?transport=tcp";
    process.env.WEBRTC_TURN_SECRET = "super-secret-coturn-key";

    const summary = buildSafeIceSummary();
    expect(summary.stunConfigured).toBe(true);
    expect(summary.turnConfigured).toBe(true);
    expect(summary.turnAuthMode).toBe("ephemeral_hmac");
    expect(summary.invalidEntriesCount).toBe(1);
    expect(JSON.stringify(summary)).not.toContain("super-secret-coturn-key");

    const servers = provisionWebRtcIceServers("sip3112_user");
    expect(servers).toHaveLength(2);
    const turn = servers[1];
    expect(turn.username).toMatch(/^\d+:sip3112_user$/);
    expect(turn.credential).toBeTruthy();
    expect(turn.credential).not.toBe("super-secret-coturn-key");

    const minted = mintEphemeralTurnCredentials({
      secret: "abc",
      identity: "user 1",
      ttlSeconds: 300,
      nowSeconds: 1_800_000_000,
    });
    expect(minted.expiresAt).toBe(1_800_000_300);
    expect(minted.username).toBe("1800000300:user_1");
  });

  it("reports missing SpoofWave WebRTC specs cleanly and never invents WSS URLs", () => {
    const diagnostics = buildWebRtcDiagnostics({
      overview: {
        balance: "0.0000",
        balanceNumber: 0,
        currency: "USD",
        planId: 1,
        planName: "Global",
        callerId: "917785466995",
        selectedSipAccountId: 3112,
        sipAccounts: [
          {
            id: 3112,
            name: "piyushlakkad033gmail",
            username: "piyushlakkad033gmail",
            hasPassword: true,
            passwordDisplay: "Configured (Hidden)",
            callerId: "917785466995",
            mode: "dynamic",
            host: "dynamic",
            status: 1,
            statusLabel: "Active",
            context: "billing",
            codec: "g729,gsm,alaw,ulaw",
            nat: "force_rport,comedia",
            qualify: "yes",
            accountcode: null,
            maxContacts: 100,
            allow: "g729,gsm,alaw,ulaw",
            disallow: "all",
          },
        ],
        message: "ok",
        fetchedAt: "2026-12-29T00:00:00.000Z",
        authMode: "bearer_api_key",
      },
      providerError: null,
    });

    expect(diagnostics.directSpoofWaveSupported).toBe(false);
    expect(diagnostics.readyForRegistration).toBe(false);
    expect(diagnostics.readyForCalls).toBe(false);
    expect(diagnostics.wssHostMasked).toBeNull();
    expect(diagnostics.accountZeroBalance).toBe(true);
    expect(diagnostics.missingProviderSpecs.length).toBeGreaterThanOrEqual(4);
    expect(diagnostics.sipAccounts[0].directBrowserWebRtcCompatible).toBe(false);
    expect(diagnostics.sipAccounts[0].trunkGatewayCompatible).toBe(true);
    expect(diagnostics.gatewayTemplates.map((t) => t.gateway)).toEqual([
      "asterisk",
      "freeswitch",
    ]);
  });

  it("provisions self-hosted Asterisk gateway sessions with ephemeral HMAC auth and ICE without exposing SpoofWave trunk passwords", async () => {
    process.env.ALLOW_BROWSER_SIP_WS = "true";
    process.env.WEBRTC_GATEWAY_MODE = "asterisk";
    process.env.WEBRTC_SIP_WSS_URL = "wss://pbx.example.com:8089/ws";
    process.env.WEBRTC_SIP_DOMAIN = "pbx.example.com";
    process.env.WEBRTC_SIP_USERNAME = "mywave-webrtc";
    process.env.WEBRTC_AUTH_SHARED_SECRET = "pbx-shared-hmac-secret-1234";
    process.env.WEBRTC_STUN_URLS = "stun:stun.l.google.com:19302";

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            success: true,
            balance: "10.0000",
            plan_id: 1,
            plan_name: "Global",
            callerid: "917785466995",
            selected_sip_account_id: 3112,
            sip_accounts: [
              {
                id: 3112,
                name: "piyushlakkad033gmail",
                username: "piyushlakkad033gmail",
                password: "TRUNK_PASSWORD_SHOULD_NOT_LEAK",
                callerid: "917785466995",
                mode: "dynamic",
                host: "dynamic",
                status: 1,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );

    const session = await provisionWebRtcGatewaySession({
      sipAccountId: 3112,
      callerIdDigits: "917785466995",
      callerDisplayName: "Office Line",
    });

    expect(session.gatewayMode).toBe("asterisk");
    expect(session.authStrategy).toBe("ephemeral_hmac");
    expect(session.wssUrl).toBe("wss://pbx.example.com:8089/ws");
    expect(session.sipDomain).toBe("pbx.example.com");
    expect(session.username).toMatch(/^\d+:mywave-webrtc:sip3112$/);
    expect(session.password).not.toBe("TRUNK_PASSWORD_SHOULD_NOT_LEAK");
    expect(session.password).not.toBe("pbx-shared-hmac-secret-1234");
    expect(session.iceServers).toEqual([{ urls: "stun:stun.l.google.com:19302" }]);
    expect(session.extraHeaders).toContain("X-MyWave-SIP-Account: 3112");
    expect(session.extraHeaders).toContain("X-MyWave-CallerID: +917785466995");
  });
});
