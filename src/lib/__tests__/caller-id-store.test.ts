import { describe, expect, it } from "vitest";
import {
  createSavedCallerIdRecord,
  deleteSavedCallerIdRecord,
  isCallerIdPermittedForSipAccount,
  MAX_SAVED_CALLER_IDS,
  mergeCallerIdInventory,
  resolveAutoCallerIdForSipAccount,
  signSavedCallerIds,
  updateSavedCallerIdRecord,
  verifySavedCallerIdsToken,
  type SavedCallerIdRecord,
} from "@/lib/caller-id-store";
import { validateCallerIdLabel } from "@/lib/validation";

describe("Caller ID Label Validation & Signed Cookie Store", () => {
  const secret = "caller-id-cookie-test-secret-123456";

  it("validates custom Caller ID labels", () => {
    expect(validateCallerIdLabel("  Support   Desk  ")).toEqual({
      valid: true,
      value: "Support Desk",
    });
    expect(validateCallerIdLabel("").valid).toBe(false);
    expect(validateCallerIdLabel("a".repeat(41)).valid).toBe(false);
    expect(validateCallerIdLabel("Bad\nLabel").valid).toBe(false);
  });

  it("signs and verifies saved Caller ID records and rejects tampering", () => {
    const created = createSavedCallerIdRecord({
      digits: "12025550123",
      label: "Main Office",
      existing: [],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const token = signSavedCallerIds(created.records, secret);
    const verified = verifySavedCallerIdsToken(token, secret);
    expect(verified).toHaveLength(1);
    expect(verified[0].digits).toBe("12025550123");
    expect(verified[0].label).toBe("Main Office");

    // Tampered payload
    const [payload, sig] = token.split(".");
    const tamperedSig = sig.slice(0, -1) + (sig.endsWith("a") ? "b" : "a");
    expect(verifySavedCallerIdsToken(`${payload}.${tamperedSig}`, secret)).toEqual([]);
    expect(verifySavedCallerIdsToken(token, "wrong-secret-value-12345678")).toEqual([]);
  });

  it("supports create, edit, duplicate rejection, max bound, and delete", () => {
    let records: SavedCallerIdRecord[] = [];
    const c1 = createSavedCallerIdRecord({
      digits: "12025550123",
      label: "Support",
      existing: records,
    });
    expect(c1.ok).toBe(true);
    if (!c1.ok) return;
    records = c1.records;

    // Duplicate number rejected with 409
    const dup = createSavedCallerIdRecord({
      digits: "12025550123",
      label: "Duplicate",
      existing: records,
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.status).toBe(409);

    // Edit label and number
    const edited = updateSavedCallerIdRecord({
      id: c1.record.id,
      digits: "442079460192",
      label: "London Desk",
      existing: records,
      isAuthorizedNumber: () => false,
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.record.formatted).toBe("+442079460192");
    expect(edited.record.label).toBe("London Desk");
    records = edited.records;

    // Delete
    const removed = deleteSavedCallerIdRecord({
      id: c1.record.id,
      existing: records,
    });
    expect(removed.ok).toBe(true);
    if (removed.ok) expect(removed.records).toHaveLength(0);

    // Max bound
    const full: SavedCallerIdRecord[] = Array.from(
      { length: MAX_SAVED_CALLER_IDS },
      (_, i) => ({
        id: `cid_${i}`,
        digits: `120255501${String(i).padStart(2, "0")}`,
        formatted: `+120255501${String(i).padStart(2, "0")}`,
        label: `Line ${i}`,
        isDefault: false,
        createdAt: "2026-12-29T00:00:00.000Z",
        updatedAt: "2026-12-29T00:00:00.000Z",
      })
    );
    const over = createSavedCallerIdRecord({
      digits: "12025559999",
      label: "Overflow",
      existing: full,
    });
    expect(over.ok).toBe(false);
  });

  it("blocks arbitrary and unassigned numbers while auto-selecting provider-assigned SIP Caller IDs without fake OTP claims", () => {
    const saved: SavedCallerIdRecord[] = [
      {
        id: "cid_unverified",
        digits: "12025550155",
        formatted: "+12025550155",
        label: "UI Added Number",
        isDefault: true, // tampered/stale default flag on unverified number must be stripped
        createdAt: "2026-12-29T00:00:00.000Z",
        updatedAt: "2026-12-29T00:00:00.000Z",
      },
      {
        id: "cid_primary_name",
        digits: "918347745188",
        formatted: "+918347745188",
        label: "Business Line",
        isDefault: false,
        createdAt: "2026-12-29T00:00:00.000Z",
        updatedAt: "2026-12-29T00:00:00.000Z",
      },
    ];

    const sip3112 = {
      id: 3112,
      name: "primary",
      username: "primary",
      hasPassword: true,
      passwordDisplay: "Configured (Hidden)",
      callerId: "918347745188",
      mode: "dynamic",
      host: "dynamic",
      status: 1,
      statusLabel: "Active" as const,
      context: null,
      codec: null,
      nat: null,
      qualify: null,
      accountcode: null,
      maxContacts: 100,
      allow: null,
      disallow: null,
    };

    const sip3113 = {
      ...sip3112,
      id: 3113,
      username: "secondary",
      callerId: "442079460111",
    };

    const inventory = mergeCallerIdInventory({
      savedRecords: saved,
      overview: {
        balance: "10.0000",
        balanceNumber: 10,
        currency: "USD",
        planId: 1,
        planName: "Global",
        callerId: "918347745188",
        selectedSipAccountId: 3112,
        sipAccounts: [sip3112, sip3113],
        message: "ok",
        fetchedAt: "2026-12-29T00:00:00.000Z",
        authMode: "bearer_api_key",
      },
      envAllowlist: ["12025550199"],
    });

    // Arbitrary UI number stays blocked and loses any unauthorized isDefault flag
    const uiItem = inventory.find((i) => i.digits === "12025550155");
    expect(uiItem?.verificationStatus).toBe("unverified");
    expect(uiItem?.spoofwaveVerified).toBe(false);
    expect(uiItem?.providerAssigned).toBe(false);
    expect(uiItem?.providerPermitted).toBe(false);
    expect(uiItem?.authorized).toBe(false);
    expect(uiItem?.isDefault).toBe(false);
    expect(uiItem?.eligibleForSipDefault).toBe(false);
    expect(uiItem?.eligibleForOutboundCall).toBe(false);

    // Server allowlist number is authorized for assignment, not directly permitted until assigned by SpoofWave
    const allowItem = inventory.find((i) => i.digits === "12025550199");
    expect(allowItem?.verificationStatus).toBe("allowlisted_unverified");
    expect(allowItem?.spoofwaveVerified).toBe(false);
    expect(allowItem?.providerPermitted).toBe(false);
    expect(allowItem?.authorized).toBe(true);
    expect(allowItem?.eligibleForSipDefault).toBe(true);
    expect(allowItem?.eligibleForOutboundCall).toBe(false);

    // Provider-assigned SIP Caller ID keeps custom display name, is auto-marked default,
    // is permitted without manual verification, and never falsely claims SpoofWave OTP verification
    const providerItem = inventory.find((i) => i.digits === "918347745188");
    expect(providerItem?.verificationStatus).toBe("provider_assigned");
    expect(providerItem?.label).toBe("Business Line");
    expect(providerItem?.spoofwaveVerified).toBe(false);
    expect(providerItem?.providerAssigned).toBe(true);
    expect(providerItem?.providerPermitted).toBe(true);
    expect(providerItem?.authorized).toBe(true);
    expect(providerItem?.isDefault).toBe(true);
    expect(providerItem?.eligibleForOutboundCall).toBe(true);

    const secondaryItem = inventory.find((i) => i.digits === "442079460111");
    expect(secondaryItem?.verificationStatus).toBe("provider_assigned");
    expect(secondaryItem?.providerPermitted).toBe(true);

    // Auto-selection & per-SIP permission checks
    const auto3112 = resolveAutoCallerIdForSipAccount({
      inventory,
      sipAccount: sip3112,
      accountCallerId: "918347745188",
    });
    expect(auto3112?.digits).toBe("918347745188");
    expect(auto3112?.label).toBe("Business Line");

    const auto3113 = resolveAutoCallerIdForSipAccount({
      inventory,
      sipAccount: sip3113,
      accountCallerId: "918347745188",
    });
    expect(auto3113?.digits).toBe("442079460111");

    // Cross-SIP Caller ID mismatch and arbitrary numbers are rejected for sip3112
    expect(
      isCallerIdPermittedForSipAccount(secondaryItem, sip3112, "918347745188")
    ).toBe(false);
    expect(
      isCallerIdPermittedForSipAccount(uiItem, sip3112, "918347745188")
    ).toBe(false);
    expect(
      isCallerIdPermittedForSipAccount(allowItem, sip3112, "918347745188")
    ).toBe(false);
  });
});
