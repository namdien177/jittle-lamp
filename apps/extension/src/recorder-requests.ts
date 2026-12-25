import { popupResponseSchema, type PopupResponse, type VoiceSettings } from "@jittle-lamp/shared";

type VoicePageRequest =
  | { type: "jl/popup-get-state" }
  | { type: "jl/popup-turn-on-voice" }
  | { type: "jl/popup-turn-off-voice" }
  | { type: "jl/popup-open-voice-setup" }
  | { type: "jl/popup-save-voice-settings"; settings: VoiceSettings }
  | { type: "jl/popup-save-opens-transcript"; opensTranscript: boolean };

/** Asks the service worker, from the voice setup or the transcript panel. */
export async function requestRecorder(request: VoicePageRequest): Promise<PopupResponse> {
  return popupResponseSchema.parse(await chrome.runtime.sendMessage(request));
}
