import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSpoofWaveSipTrunkConfig, getWebRtcGatewayEnv } from "@/lib/env";
import { clearSiperbCache } from "@/lib/siperb/client";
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
    clearSiperbCache();
    resetThrottleForTests();
    process.env.SPOOFWAVE_API_KEY = "test-portal-key";
    delete process.env.ALLOW_BROWSER_SIP_WS;
    delete process.env.WEBRTC_GATEWAY_MODE;
    delete process.env.SIPERB_PAT;
    delete process.env.SIPERB_DEVICE_TOKEN;
    delete process.env.SIPERB_CONNECTION_NAME;
    delete process.env.WEBRTC_SIP_WSS_URL;
    delete process.env.SPOOFWAVE_SIP_WSS_URL;
    delete process.env.WEBRTC_SIP_DOMAIN;
    delete process.env.SPOOFWAVE_SIP_DOMAIN;
    delete process.env.SPOOFWAVE_SIP_PORT;
    delete process.env.SPOOFWAVE_SIP_TRANSPORT;
    delete process.env.SPOOFWAVE_SIP_USERNAME;
    delete process.env.SPOOFWAVE_SIP_PASSWORD;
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
    delete process.env.WEBRTC_MAX_CALL_DURATION_SECONDS;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    clearSiperbCache();
    vi.unstubAllGlobals();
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

  it("provisions Siperb hosted WebRTC proxy session (webwave + Script device) and builds 8-layer diagnostics", async () => {
    process.env.MYWAVE_PASSWORD = "owner-password";
    process.env.SESSION_SECRET = "strong-session-secret-32-chars!!";
    process.env.ALLOW_BROWSER_SIP_WS = "true";
    process.env.WEBRTC_GATEWAY_MODE = "siperb";
    process.env.SIPERB_PAT = "siperb_pat_live_secret_000";
    process.env.SIPERB_CONNECTION_NAME = "webwave";
    process.env.SPOOFWAVE_SIP_DOMAIN = "sip.spoofwave.com";
    process.env.SPOOFWAVE_SIP_PORT = "5060";
    process.env.SPOOFWAVE_SIP_TRANSPORT = "UDP";
    process.env.SPOOFWAVE_SIP_USERNAME = "piyushlakkad033gmail";
    process.env.SPOOFWAVE_SIP_PASSWORD = "SPOOFWAVE_TRUNK_PASSWORD";
    process.env.WEBRTC_MAX_CALL_DURATION_SECONDS = "1800";

    const trunk = getSpoofWaveSipTrunkConfig();
    expect(trunk).toMatchObject({
      provider: "SpoofWave",
      domain: "sip.spoofwave.com",
      port: 5060,
      transport: "UDP",
      protocol: "SIP",
      usernameMasked: "pi***il",
      usernameConfigured: true,
      passwordConfigured: true,
      browserUdpSupported: false,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input) => {
        const url = String(input);
        if (url.includes("spoofwave.com/api/call")) {
          return new Response(
            JSON.stringify({
              success: true,
              balance: "12.5000",
              plan_id: 32,
              plan_name: "Global Special",
              callerid: "917785466995",
              selected_sip_account_id: 3112,
              sip_accounts: [
                {
                  id: 3112,
                  name: "piyushlakkad033gmail",
                  username: "piyushlakkad033gmail",
                  password: "SPOOFWAVE_TRUNK_PASSWORD",
                  callerid: "917785466995",
                  mode: "dynamic",
                  host: "dynamic",
                  status: 1,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.endsWith("/Login")) {
          return new Response(
            JSON.stringify({ UserId: "uid_siperb", SessionToken: "sid_siperb" }),
            { status: 200 }
          );
        }
        if (url.endsWith("/Devices")) {
          return new Response(
            JSON.stringify([
              {
                DeviceToken: "script_dev_1",
                Platform: "script",
                RegistrationMode: "Proxy",
              },
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/Devices/script_dev_1/")) {
          return new Response(
            JSON.stringify({
              DeviceToken: "script_dev_1",
              Platform: "script",
              RegistrationMode: "Proxy",
              Settings_json: {
                SipWssServer: "eu-west-1-sbc-1.siperb.com",
                SipWebsocketPort: 443,
                SipServerPath: "/ws",
                SipUsername: "siperb_proxy_user",
                SipPassword: "siperb_ephemeral_pw",
                SipDomain: "eu-west-1.siperb.com",
                SipContact: "static_contact_siperb",
                SipJwt: "siperb_jwt_token",
                RegistrationMode: "Proxy",
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes("/Connections?q=12025550123")) {
          return new Response(
            JSON.stringify([
              {
                Id: "conn_webwave",
                Name: "webwave",
                Type: "OutboundRegistration",
                DialPattern: "*",
                Enabled: true,
                Status: "Registered",
                RegisterBindingSBC: "eu-west-1-sbc-1.siperb.com",
                Registration: {
                  Server: "sip.spoofwave.com",
                  Port: 5060,
                  Transport: "UDP",
                },
              },
            ]),
            { status: 200 }
          );
        }
        return new Response("Not found", { status: 404 });
      })
    );

    const session = await provisionWebRtcGatewaySession({
      sipAccountId: 3112,
      callerIdDigits: "917785466995",
      callerDisplayName: "Office Line",
      destinationDigits: "12025550123",
    });

    expect(session.gatewayMode).toBe("siperb");
    expect(session.authStrategy).toBe("siperb_proxy");
    expect(session.wssUrl).toBe("wss://eu-west-1-sbc-1.siperb.com:443/ws");
    expect(session.sipDomain).toBe("eu-west-1.siperb.com");
    expect(session.contactName).toBe("static_contact_siperb");
    expect(session.maxCallDurationSeconds).toBe(1800);
    expect(session.password).not.toBe("SPOOFWAVE_TRUNK_PASSWORD");
    expect(session.registerExtraHeaders).toContain("X-Siperb-Sid: sid_siperb");
    expect(session.registerExtraHeaders).toContain("X-Siperb-Uid: uid_siperb");
    expect(session.registerExtraHeaders).toContain("Authorization: Bearer siperb_jwt_token");
    expect(session.extraHeaders).toEqual(session.registerExtraHeaders);
    expect(session.matchedConnection).toMatchObject({
      id: "conn_webwave",
      name: "webwave",
      type: "OutboundRegistration",
      server: "sip.spoofwave.com",
    });
    expect(session.iceServers).toEqual([{ urls: "stun:stun.l.google.com:19302" }]);

    const diagnostics = buildWebRtcDiagnostics({
      providerError: null,
      overview: {
        balance: "12.5000",
        balanceNumber: 12.5,
        currency: "USD",
        planId: 32,
        planName: "Global Special",
        callerId: "917785466995",
        selectedSipAccountId: 3112,
        message: "OK",
        fetchedAt: "2026-12-30T00:00:00.000Z",
        authMode: "bearer_api_key",
        sipAccounts: [
          {
            id: 3112,
            name: "piyushlakkad033gmail",
            username: "piyushlakkad033gmail",
            mode: "dynamic",
            host: "dynamic",
            status: 1,
            statusLabel: "Active",
            callerId: "917785466995",
            context: "from-internal",
            codec: "g729,alaw,ulaw",
            nat: null,
            qualify: "yes",
            accountcode: null,
            maxContacts: 1,
            allow: "ulaw,alaw",
            disallow: "all",
            hasPassword: true,
            passwordDisplay: "Configured (Hidden)",
          },
        ],
      },
      siperb: {
        configured: true,
        patConfigured: true,
        deviceTokenConfigured: false,
        preferredConnectionName: "webwave",
        apiReachable: true,
        apiError: null,
        userIdMasked: "ui***rb",
        totalDevices: 1,
        scriptDevicesCount: 1,
        selectedScriptDevice: {
          deviceTokenMasked: "sc***_1",
          platform: "script",
          description: "MyWave WebPhone",
          registrationMode: "Proxy",
          proxyEnabled: true,
          registered: true,
          latencyMs: 25,
        },
        scriptDeviceRegisterLogCount: 1,
        scriptDeviceLastRegisterEvent: "REGISTER OK",
        connectionsCount: 1,
        targetConnection: {
          id: "conn_webwave",
          name: "webwave",
          type: "OutboundRegistration",
          dialPattern: "Catch All",
          weight: 10,
          enabled: true,
          registrationServer: "sip.spoofwave.com",
          registrationPort: 5060,
          transport: "UDP",
          sbcHost: "eu-west-1-sbc-1.siperb.com",
          statusLabel: "Registered",
          registered: true,
        },
        wssUrlMasked: "wss://eu-west-1-sbc-1.siperb.com:443/ws",
        sipContactPresent: true,
        hasSipJwt: true,
      },
      dnsProbe: {
        domain: "sip.spoofwave.com",
        resolvedIps: ["198.51.100.10"],
        hasSipUdpSrv: true,
        hasSipWssSrv: false,
        summary: "Resolved A records without _sip._wss SRV.",
      },
    });

    expect(diagnostics.readinessDimensions).toHaveLength(8);
    expect(diagnostics.readinessDimensions.map((d) => d.id)).toEqual([
      "mywave_backend",
      "siperb_api",
      "siperb_wss",
      "browser_mic",
      "spoofwave_registration",
      "outbound_routing",
      "media_audio",
      "actual_call_test",
    ]);
    expect(
      diagnostics.readinessDimensions.find((d) => d.id === "actual_call_test")?.status
    ).toBe("warn");
  });
});
