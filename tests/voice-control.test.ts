import { describe, expect, test } from "bun:test";

import { popupStateSchema, voiceSettingsSchema, type CapturePhase, type PopupState, type VoiceStatus } from "@jittle-lamp/shared";

import { deriveVoiceControl, findMicrophoneProblem, missingVoiceDetail, saysVoiceIsMissing, silentMicrophoneMessage } from "../apps/extension/src/voice-control";

function stateWith(voice: Partial<PopupState["voice"]>, phase?: CapturePhase): PopupState {
  const at = "2026-01-01T00:00:00.000Z";
  return popupStateSchema.parse({
    activeSession: phase
      ? { sessionId: "jl_test1234", name: "Shop", phase, createdAt: at, updatedAt: at, page: { title: "Shop", url: "https://example.com" }, artifacts: [], eventCount: 0 }
      : null,
    companion: { status: "offline", origin: "http://127.0.0.1:48115", checkedAt: at },
    voice: { ...voiceSettingsSchema.parse({}), microphonePermission: "granted", ...voice },
    canStart: !phase,
    canStop: Boolean(phase)
  });
}

function statusOf(microphone: VoiceStatus["microphone"], message: string | null = null): VoiceStatus {
  return { type: "status", microphone, transcript: "on", language: "en-US", message };
}

describe("the Voice button", () => {
  test("is a plain choice before a recording", () => {
    expect(deriveVoiceControl(stateWith({ enabled: false }), null)).toMatchObject({ look: "off", isPressed: false, request: "jl/popup-turn-on-voice", showsTranscript: false });
    expect(deriveVoiceControl(stateWith({ enabled: true }), null)).toMatchObject({ look: "on", isPressed: true, request: "jl/popup-turn-off-voice", showsTranscript: true });
    expect(deriveVoiceControl(null, null)).toMatchObject({ look: "off", isPressed: false });
  });

  test("shows that the microphone is not allowed any more, and can still be turned off", () => {
    expect(deriveVoiceControl(stateWith({ enabled: true, microphonePermission: "prompt" }), null)).toMatchObject({ look: "failed", isPressed: true, request: "jl/popup-turn-off-voice" });
  });

  test("mutes and unmutes during a recording", () => {
    expect(deriveVoiceControl(stateWith({ enabled: true }, "recording"), statusOf("on"))).toMatchObject({ look: "on", isPressed: true, title: "Mute your voice" });
    expect(deriveVoiceControl(stateWith({ enabled: true }, "recording"), statusOf("muted"))).toMatchObject({ look: "muted", isPressed: false, request: "jl/popup-turn-on-voice" });
    expect(deriveVoiceControl(stateWith({ enabled: true }, "paused"), statusOf("paused"))).toMatchObject({ look: "on", request: "jl/popup-turn-off-voice" });
    // Before the recorder has told, the choice for this recording is the best answer there is.
    expect(deriveVoiceControl(stateWith({ enabled: true }, "recording"), null)).toMatchObject({ look: "on" });
  });

  test("is off, not muted, in a recording that never had a voice", () => {
    expect(deriveVoiceControl(stateWith({ enabled: false }, "recording"), statusOf("off"))).toMatchObject({ look: "off", request: "jl/popup-turn-on-voice" });
    expect(deriveVoiceControl(stateWith({ enabled: false }, "recording"), null)).toMatchObject({ look: "off" });
  });

  test("offers to try a failed microphone again", () => {
    expect(deriveVoiceControl(stateWith({ enabled: true }, "recording"), statusOf("failed", "No microphone was found."))).toMatchObject({
      look: "failed", isPressed: false, request: "jl/popup-turn-on-voice", title: "No microphone was found. Press to try again."
    });
  });
});

describe("what the bar says about the microphone", () => {
  test("covers a failure and a silence, but not a missing transcript", () => {
    expect(findMicrophoneProblem(statusOf("failed", "No microphone was found."))).toBe("No microphone was found.");
    expect(findMicrophoneProblem(statusOf("on", silentMicrophoneMessage))).toBe(silentMicrophoneMessage);
    expect(findMicrophoneProblem(statusOf("on", "This browser cannot turn speech into text."))).toBeNull();
    expect(findMicrophoneProblem(null)).toBeNull();
  });

  test("covers a voice that was not saved", () => {
    expect(saysVoiceIsMissing(`Saved.${missingVoiceDetail("The voice could not be saved.")}`)).toBeTrue();
    expect(saysVoiceIsMissing(`Saved.${missingVoiceDetail(undefined)}`)).toBeFalse();
  });
});
