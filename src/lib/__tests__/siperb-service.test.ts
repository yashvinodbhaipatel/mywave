import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSiperbCache,
  inspectSiperbDiagnostics,
  loginSiperbWithPat,
  matchSiperbOutboundConnection,
  provisionSiperbBrowserSession,
  SiperbApiError,
} from "../siperb/client";
import {
  composeE164FromCountryAndInput,
  splitE164IntoCountryAndLocal,
} from "../webrtc/country-codes";
import {
  createAuthorizedSipInviter,
  formatSipResponseError,
} from "../webrtc/sip-browser";

describe("Siperb API client and country-code dialing helpers", () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    clearSiperbCache();
    process.env = { ...envBackup };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...envBackup };
    clearSiperbCache();
  });

  it("authenticates against POST /Login with SIPERB_PAT and propagates 401 failures", async () => {
    await expect(loginSiperbWithPat()).rejects.toMatchObject({
      name: "SiperbApiError",
      status: 503,
      code: "siperb_not_configured",
    });

    process.env.SIPERB_PAT = "siperb_pat_test_secret_123456";

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Invalid PAT" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            UserId: "user_abc_999",
            SessionToken: "sid_secret_token_888",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    await expect(loginSiperbWithPat()).rejects.toBeInstanceOf(SiperbApiError);

    const session = await loginSiperbWithPat({ forceRefresh: true });
    expect(session.UserId).toBe("user_abc_999");
    expect(session.SessionToken).toBe("sid_secret_token_888");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("https://api.siperb.com/Login");
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
      Authorization: "Bearer siperb_pat_test_secret_123456",
    });
  });

  it("provisions Script device Settings_json and Proxy headers cleanly", async () => {
    process.env.SIPERB_PAT = "siperb_pat_test_secret_123456";

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            UserId: "user_abc_999",
            SessionToken: "sid_secret_token_888",
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              DeviceToken: "dev_web_01",
              Platform: "web",
              RegistrationMode: "Proxy",
            },
            {
              DeviceToken: "dev_script_02",
              Platform: "script",
              Description: "MyWave WebPhone",
              RegistrationMode: "Proxy",
            },
          ]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            DeviceToken: "dev_script_02",
            Platform: "script",
            RegistrationMode: "Proxy",
            Settings_json: {
              SipWssServer: "eu-west-1-sbc-1.siperb.com",
              SipWebsocketPort: 443,
              SipServerPath: "/ws",
              SipUsername: "mywave_script_user",
              SipPassword: "script_sip_password_secret",
              SipDomain: "eu-west-1.siperb.com",
              SipContact: "static_contact_xyz",
              SipJwt: "jwt_header.payload.sig",
              RegistrationMode: "Proxy",
              IceStunServerJson: JSON.stringify([{ urls: "stun:stun.l.google.com:19302" }]),
            },
          }),
          { status: 200 }
        )
      );

    const provisioned = await provisionSiperbBrowserSession({
      callerDisplayName: "MyWave Support",
    });

    expect(provisioned.wssUrl).toBe("wss://eu-west-1-sbc-1.siperb.com:443/ws");
    expect(provisioned.sipDomain).toBe("eu-west-1.siperb.com");
    expect(provisioned.sipContact).toBe("static_contact_xyz");
    expect(provisioned.extraHeaders).toEqual([
      "X-Siperb-Sid: sid_secret_token_888",
      "X-Siperb-Uid: user_abc_999",
      "Authorization: Bearer jwt_header.payload.sig",
    ]);
    expect(provisioned.iceServers).toEqual([{ urls: "stun:stun.l.google.com:19302" }]);
  });

  it("rejects browser provisioning when account lacks an enabled Script device", async () => {
    process.env.SIPERB_PAT = "siperb_pat_test_secret_123456";

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ UserId: "user_1", SessionToken: "sid_1" }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ DeviceToken: "dev_web_only", Platform: "web" }]),
          { status: 200 }
        )
      );

    await expect(provisionSiperbBrowserSession()).rejects.toMatchObject({
      status: 422,
      code: "siperb_script_device_missing",
    });
  });

  it("matches outbound Siperb connection (webwave) and masks secrets in diagnostics", async () => {
    process.env.SIPERB_PAT = "SUPER_SECRET_SIPERB_PAT_VALUE";
    process.env.SIPERB_CONNECTION_NAME = "webwave";

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/Login")) {
        return new Response(
          JSON.stringify({
            UserId: "uid_secret_12345",
            SessionToken: "sid_secret_99999",
          }),
          { status: 200 }
        );
      }
      if (url.includes("/Connections?q=12025550123")) {
        return new Response(
          JSON.stringify({
            ConnectionId: "conn_webwave",
            Name: "webwave",
            Type: "OutboundRegistration",
            DialPattern: ".",
            Weight: "0",
            Disabled: false,
            Status: { state: "UNKNOWN" },
            SbcServer: { Host: "eu-west-1-sbc-1.siperb.com" },
            Registration: {
              registrar_address: "sip.spoofwave.com",
              registrar_port: "5060",
              transport_type: "udp",
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/Devices")) {
        return new Response(
          JSON.stringify([
            {
              ProvisionToken: "tok_secret_script_777",
              Platform: "script",
              Description: "MyWave WebPhone",
              RegistrationMode: "Proxy",
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/Devices/tok_secret_script_777/RegisterLog")) {
        return new Response(JSON.stringify([{ Event: "REGISTER OK" }]), { status: 200 });
      }
      if (url.includes("/Devices/tok_secret_script_777/")) {
        return new Response(
          JSON.stringify({
            DeviceToken: "tok_secret_script_777",
            Platform: "script",
            RegistrationMode: "Proxy",
            Settings_json: {
              SipWssServer: "eu-west-1-sbc-1.siperb.com",
              SipWebsocketPort: 443,
              SipServerPath: "/ws",
              SipContact: "static_contact_abc",
              SipJwt: "SECRET_JWT_SHOULD_NOT_APPEAR",
              SipPassword: "SECRET_SIP_PASSWORD",
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/Connections")) {
        return new Response(
          JSON.stringify([
            {
              Id: "conn_webwave",
              Name: "webwave",
              Type: "OutboundRegistration",
              DialPattern: "Catch All",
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
      if (url.endsWith("/Connections/conn_webwave")) {
        return new Response(
          JSON.stringify({
            Id: "conn_webwave",
            Name: "webwave",
            Type: "OutboundRegistration",
            DialPattern: "Catch All",
            Enabled: true,
            Status: "Registered",
            RegisterBindingSBC: "eu-west-1-sbc-1.siperb.com",
            Registration: {
              Server: "sip.spoofwave.com",
              Port: 5060,
              Transport: "UDP",
            },
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const matched = await matchSiperbOutboundConnection({
      userId: "uid_secret_12345",
      sessionToken: "sid_secret_99999",
      destinationDigits: "12025550123",
      preferredConnectionName: "webwave",
    });
    expect(matched?.name).toBe("webwave");
    expect(matched?.registrationServer).toBe("sip.spoofwave.com");
    expect(matched?.registrationPort).toBe(5060);
    expect(matched?.transport).toBe("UDP");
    expect(matched?.sbcHost).toBe("eu-west-1-sbc-1.siperb.com");
    expect(matched?.statusLabel).toBe("UNKNOWN");
    expect(matched?.registered).toBeNull();

    const report = await inspectSiperbDiagnostics();
    expect(report.apiReachable).toBe(true);
    expect(report.scriptDevicesCount).toBe(1);
    expect(report.wssUrlMasked).toBe("wss://eu-west-1-sbc-1.siperb.com:443/ws");
    expect(report.targetConnection?.sbcHost).toBe("eu-west-1-sbc-1.siperb.com");
    expect(report.hasSipJwt).toBe(true);

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("SUPER_SECRET_SIPERB_PAT_VALUE");
    expect(serialized).not.toContain("sid_secret_99999");
    expect(serialized).not.toContain("tok_secret_script_777");
    expect(serialized).not.toContain("SECRET_JWT_SHOULD_NOT_APPEAR");
    expect(serialized).not.toContain("SECRET_SIP_PASSWORD");
    expect(fetchMock).toHaveBeenCalled();
  });

  it("composes and splits E.164 phone numbers cleanly across country codes", () => {
    expect(composeE164FromCountryAndInput("91", "09876543210")).toEqual({
      valid: true,
      digits: "919876543210",
      formatted: "+919876543210",
      matchedDialCode: "91",
    });

    expect(composeE164FromCountryAndInput("91", "+1 (202) 555-0123")).toEqual({
      valid: true,
      digits: "12025550123",
      formatted: "+12025550123",
      matchedDialCode: "1",
    });

    expect(splitE164IntoCountryAndLocal("+447700900077")).toEqual({
      dialCode: "44",
      localDigits: "7700900077",
    });

    expect(composeE164FromCountryAndInput("1", "abc").valid).toBe(false);
  });

  it("embeds Siperb Proxy headers directly onto SIP.js Inviter outgoing INVITE request", async () => {
    const { UserAgent } = await import("sip.js");
    const aor = UserAgent.makeURI("sip:u39a322@de2f1338ebfd5e857bc0254b4.siperb.com");
    const target = UserAgent.makeURI("sip:12025550123@de2f1338ebfd5e857bc0254b4.siperb.com");
    expect(aor).toBeDefined();
    expect(target).toBeDefined();

    const ua = new UserAgent({
      uri: aor!,
      contactName: "static_contact_xyz",
      transportOptions: {
        server: "wss://ws-eu-west-1.siperb.com:443/ws",
      },
    });

    const headers = [
      "X-Siperb-Sid: sid_secret_888",
      "X-Siperb-Uid: uid_secret_999",
      "Authorization: Bearer jwt_token_123",
    ];
    const inviter = await createAuthorizedSipInviter({
      userAgent: ua,
      targetUri: target!,
      extraHeaders: headers,
    });

    expect(inviter.request.extraHeaders).toEqual(
      expect.arrayContaining([
        "X-Siperb-Sid: sid_secret_888",
        "X-Siperb-Uid: uid_secret_999",
        "Authorization: Bearer jwt_token_123",
      ])
    );

    const formatted = formatSipResponseError("Call rejected by SIP server", {
      message: {
        statusCode: 404,
        reasonPhrase: "Not Found",
        getHeader: (name) => (name.toLowerCase() === "reason" ? "Q.850;cause=1" : undefined),
      },
    });
    expect(formatted).toBe(
      "Call rejected by SIP server: SIP 404 Not Found (Q.850;cause=1)"
    );
  });
});
