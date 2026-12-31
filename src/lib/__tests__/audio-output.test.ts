import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyAudioOutputSink,
  classifySpeakerDevice,
  inspectAudioOutputDevices,
} from "../webrtc/sip-browser";

describe("WebRTC Speaker & Audio Output Routing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("identifies built-in/external speakers while excluding headsets and earpieces", () => {
    expect(classifySpeakerDevice("MacBook Pro Speakers")).toBe(true);
    expect(classifySpeakerDevice("Built-in Output (Speakerphone)")).toBe(true);
    expect(classifySpeakerDevice("Studio Display Speakers")).toBe(true);

    expect(classifySpeakerDevice("AirPods Pro (Hands-Free)")).toBe(false);
    expect(classifySpeakerDevice("Earpiece")).toBe(false);
    expect(classifySpeakerDevice("USB Headphones")).toBe(false);
    expect(classifySpeakerDevice("")).toBe(false);
  });

  it("enumerates audiooutput devices and selects preferred speaker ID when setSinkId is supported", async () => {
    const enumerateDevices = vi.fn().mockResolvedValue([
      { kind: "audioinput", deviceId: "mic-1", label: "Built-in Mic" },
      { kind: "audiooutput", deviceId: "default", label: "Default - AirPods Pro" },
      { kind: "audiooutput", deviceId: "spk-mac", label: "MacBook Pro Speakers" },
    ]);

    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("HTMLMediaElement", {
      prototype: { setSinkId: vi.fn() },
    });
    vi.stubGlobal("navigator", {
      mediaDevices: { enumerateDevices },
    });

    const caps = await inspectAudioOutputDevices();
    expect(caps.setSinkIdSupported).toBe(true);
    expect(caps.devices).toHaveLength(2);
    expect(caps.defaultDeviceId).toBe("default");
    expect(caps.preferredSpeakerDeviceId).toBe("spk-mac");
  });

  it("routes HTMLAudioElement sink cleanly when setSinkId succeeds", async () => {
    const mockSetSinkId = vi.fn().mockImplementation(async function (
      this: { sinkId?: string },
      id: string
    ) {
      this.sinkId = id;
    });

    const mockAudioEl = {
      muted: true,
      volume: 0.2,
      sinkId: "default",
      setSinkId: mockSetSinkId,
    } as unknown as HTMLAudioElement;

    const result = await applyAudioOutputSink(mockAudioEl, "spk-mac");
    expect(result).toEqual({ ok: true, appliedSinkId: "spk-mac" });
    expect(mockSetSinkId).toHaveBeenCalledWith("spk-mac");
    expect(mockAudioEl.muted).toBe(false);
    expect(mockAudioEl.volume).toBe(1);
  });

  it("reports unsupported cleanly on browsers without HTMLMediaElement.setSinkId", async () => {
    const mockAudioEl = {
      muted: true,
      volume: 0.5,
    } as unknown as HTMLAudioElement;

    const result = await applyAudioOutputSink(mockAudioEl, "spk-mac");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.unsupported).toBe(true);
    }
    expect(mockAudioEl.muted).toBe(false);
    expect(mockAudioEl.volume).toBe(1);
  });
});
