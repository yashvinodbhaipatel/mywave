import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROVIDER_CAPABILITY_MATRIX } from "@/lib/spoofwave/types";
import {
  assignAuthorizedCallerId,
  clearSpoofWaveCaches,
  fetchCallAccount,
  findLongestPrefixMatch,
  sanitizeSipAccount,
  SpoofWaveApiError,
} from "@/lib/spoofwave/client";
import {
  getThrottleTelemetry,
  resetThrottleForTests,
  scheduleAuthenticatedSpoofWaveCall,
  SpoofWaveCooldownError,
} from "@/lib/spoofwave/throttle";

describe("SpoofWave SIP Sanitization & Rate Matching", () => {
  it("never exposes raw SIP passwords in sanitized SIP accounts", () => {
    const dynamicSafe = sanitizeSipAccount({
      id: 3,
      name: "JohnDoe",
      username: "JohnDoe",
      password: "superSecretSipPassword123",
      callerid: "12025550123",
      mode: "dynamic",
      host: "dynamic",
      status: 1,
    });

    expect("password" in dynamicSafe).toBe(false);
    expect(dynamicSafe.hasPassword).toBe(true);
    expect(dynamicSafe.passwordDisplay).toBe("Configured (Hidden)");
    expect(JSON.stringify(dynamicSafe)).not.toContain("superSecretSipPassword123");

    const staticSafe = sanitizeSipAccount({
      id: 1868,
      name: "JohnDoe_7f92",
      username: "JohnDoe_7f92",
      password: null,
      callerid: null,
      mode: "static_ip",
      host: "203.0.113.25",
      status: 1,
    });
    expect(staticSafe.hasPassword).toBe(false);
    expect(staticSafe.passwordDisplay).toBe("Not Applicable (Static IP)");
  });

  it("finds longest matching dialing prefix for a destination number", () => {
    const match = findLongestPrefixMatch("551199998888", [
      {
        destination: "Brazil - Other",
        prefix: "55",
        rateInitial: 0.02052,
        rateFormatted: "0.02052",
        initBlock: 60,
        billingBlock: 60,
        planName: "Global",
      },
      {
        destination: "Brazil - Sao Paulo",
        prefix: "5511",
        rateInitial: 0.01944,
        rateFormatted: "0.01944",
        initBlock: 60,
        billingBlock: 60,
        planName: "Global",
      },
    ]);

    expect(match?.prefix).toBe("5511");
    expect(match?.destination).toBe("Brazil - Sao Paulo");
  });

  it("transparently marks SpoofWave billing and top-up endpoints as undocumented in OpenAPI", () => {
    const billing = PROVIDER_CAPABILITY_MATRIX.find((item) => item.id === "billing_topup");
    expect(billing).toBeDefined();
    expect(billing?.status).toBe("undocumented");
    expect(billing?.endpoint).toContain("Not present");
    expect(billing?.details).toContain("openapi.yaml v1.0.0");
  });
});

describe("SpoofWave Upstream Throttle & SIP Caller ID Assignment", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    clearSpoofWaveCaches();
    resetThrottleForTests();
    process.env.SPOOFWAVE_API_KEY = "test-portal-api-key";
    delete process.env.MYWAVE_AUTHORIZED_CALLER_IDS;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  const makeAccountPayload = (callerId: string | null) =>
    JSON.stringify({
      success: true,
      message: "Account details retrieved.",
      balance: "45.0000",
      plan_id: 1,
      plan_name: "Global",
      callerid: callerId,
      selected_sip_account_id: 3,
      sip_accounts: [
        {
          id: 3,
          name: "JohnDoe",
          username: "JohnDoe",
          password: "hidden",
          callerid: callerId,
          mode: "dynamic",
          host: "dynamic",
          status: 1,
        },
      ],
    });

  it("submits new Caller ID directly to SpoofWave for an owned SIP account without requiring MYWAVE_AUTHORIZED_CALLER_IDS", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        async () =>
          new Response(makeAccountPayload("12025550123"), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
      )
      .mockImplementationOnce(
        async (_url, init) => {
          const sent = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          expect(sent.sip_account_id).toBe(3);
          expect(sent.callerid).toBe("19551234567");
          return new Response(
            JSON.stringify({
              success: true,
              message: "Caller ID updated.",
              balance: "45.0000",
              plan_id: 1,
              plan_name: "Global",
              callerid: "19551234567",
              selected_sip_account_id: 3,
              sip_accounts: [
                {
                  id: 3,
                  name: "JohnDoe",
                  username: "JohnDoe",
                  password: "hidden",
                  callerid: "19551234567",
                  mode: "dynamic",
                  host: "dynamic",
                  status: 1,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      )
      .mockImplementationOnce(
        async () =>
          new Response(makeAccountPayload("19551234567"), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
      );
    vi.stubGlobal("fetch", fetchMock);

    const res = await assignAuthorizedCallerId({
      sipAccountId: 3,
      callerIdInput: "+19551234567",
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(res.overview.sipAccounts[0].callerId).toBe("19551234567");
    expect(res.updatedMessage).toBe("Caller ID updated.");
  });

  it("blocks assignment for unauthorized SIP accounts before posting callerid update", async () => {
    const fetchMock = vi.fn().mockImplementationOnce(
      async () =>
        new Response(makeAccountPayload("12025550123"), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      assignAuthorizedCallerId({
        sipAccountId: 9999, // not owned by account
        callerIdInput: "+12025550199",
      })
    ).rejects.toMatchObject({
      status: 404,
      code: "sip_account_not_found",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1); // Only ownership read; never POSTed update
  });

  it("surfaces real SpoofWave upstream rejection errors without faking success", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        async () =>
          new Response(makeAccountPayload("12025550123"), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
      )
      .mockImplementationOnce(
        async () =>
          new Response(
            JSON.stringify({
              success: false,
              message: "Caller ID rejected by carrier policy.",
            }),
            { status: 403, headers: { "Content-Type": "application/json" } }
          )
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      assignAuthorizedCallerId({
        sipAccountId: 3,
        callerIdInput: "+12025550199",
      })
    ).rejects.toMatchObject({
      status: 403,
      message: "Caller ID rejected by carrier policy.",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2); // Read + SpoofWave rejection
  });

  it("activates cooldown on HTTP 429 Retry-After", async () => {
    await expect(
      scheduleAuthenticatedSpoofWaveCall(async () => ({
        status: 429,
        retryAfterSeconds: 120,
        value: null,
      }))
    ).rejects.toThrowError(SpoofWaveCooldownError);

    const telemetry = getThrottleTelemetry();
    expect(telemetry.inCooldown).toBe(true);
    expect(telemetry.cooldownRemainingSeconds).toBeGreaterThan(0);

    await expect(
      fetchCallAccount({ forceRefresh: true })
    ).rejects.toThrowError(SpoofWaveApiError);
  });
});
