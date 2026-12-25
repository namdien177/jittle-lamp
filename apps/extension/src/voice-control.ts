import type { PopupState, VoiceStatus } from "@jittle-lamp/shared";

export type VoiceControlView = Readonly<{
  look: "off" | "on" | "muted" | "failed";
  isPressed: boolean;
  /** What a press does; also the tooltip. */
  title: string;
  request: "jl/popup-turn-on-voice" | "jl/popup-turn-off-voice";
  showsTranscript: boolean;
}>;

const turnOn = "jl/popup-turn-on-voice";
const turnOff = "jl/popup-turn-off-voice";

/** What the Voice button shows and does. Before a recording it is a choice, during one it is the mute button. */
export function deriveVoiceControl(state: PopupState | null, status: VoiceStatus | null): VoiceControlView {
  const phase = state?.activeSession?.phase;
  if (phase === "recording" || phase === "paused") return deriveMuteButton(state?.voice.enabled ?? false, status);
  if (!state?.voice.enabled) {
    return { look: "off", isPressed: false, title: "Record your voice too", request: turnOn, showsTranscript: false };
  }
  if (state.voice.microphonePermission !== "granted") {
    return { look: "failed", isPressed: true, title: "The microphone is not allowed yet. Press to turn voice off.", request: turnOff, showsTranscript: false };
  }
  return { look: "on", isPressed: true, title: "Your voice will be recorded. Press to turn it off.", request: turnOff, showsTranscript: true };
}

/** What the recorder says about its microphone counts. Until it does, the choice for this recording has to do. */
function deriveMuteButton(isEnabled: boolean, status: VoiceStatus | null): VoiceControlView {
  const microphone = status?.microphone ?? (isEnabled ? "on" : "off");
  switch (microphone) {
    case "off":
      return { look: "off", isPressed: false, title: "Record your voice too", request: turnOn, showsTranscript: false };
    case "muted":
      // Everything stays in place while muted, so the button does not move away from the pointer.
      return { look: "muted", isPressed: false, title: "Your voice is muted. Press to go on.", request: turnOn, showsTranscript: true };
    case "failed":
      return { look: "failed", isPressed: false, title: `${status?.message ?? "The microphone stopped."} Press to try again.`, request: turnOn, showsTranscript: true };
    case "on":
    case "paused":
      return { look: "on", isPressed: true, title: "Mute your voice", request: turnOff, showsTranscript: true };
  }
}

/** Sent as the recorder's message while the microphone is on and gives no sound at all. */
export const silentMicrophoneMessage = "Cannot hear your microphone. Say something, or check that it is on.";

/** What the recorder bar says about the microphone, or null while all is well. */
export function findMicrophoneProblem(status: VoiceStatus | null): string | null {
  if (status?.microphone === "failed") return status.message;
  if (status?.message === silentMicrophoneMessage) return status.message;
  return null;
}

const missingVoiceText = "Saved without the voice:";

/** Added to what is said about a saved recording. */
export function missingVoiceDetail(problem: string | undefined): string {
  if (!problem) return "";
  return ` ${missingVoiceText} ${problem}`;
}

export function saysVoiceIsMissing(text: string | undefined): boolean {
  return text?.includes(missingVoiceText) ?? false;
}
