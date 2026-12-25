import { voiceSettingsSchema, type PopupVoiceState, type VoiceSettings } from "@jittle-lamp/shared";

const voiceSettingsStorageKey = "jittle-lamp.voice-settings";

// Read from storage every time: Chrome stops the service worker during a recording, and what it
// kept in memory is gone with it.
export async function readVoiceSettings(): Promise<VoiceSettings> {
  const stored = await chrome.storage.local.get(voiceSettingsStorageKey);
  const settings = voiceSettingsSchema.safeParse(stored[voiceSettingsStorageKey]);
  if (settings.success) return settings.data;
  return voiceSettingsSchema.parse({});
}

export async function saveVoiceSettings(settings: VoiceSettings): Promise<void> {
  await chrome.storage.local.set({ [voiceSettingsStorageKey]: settings });
}

export async function readPopupVoiceState(): Promise<PopupVoiceState> {
  const [settings, microphonePermission] = await Promise.all([readVoiceSettings(), readMicrophonePermission()]);
  return { ...settings, microphonePermission };
}

export async function readMicrophonePermission(): Promise<PopupVoiceState["microphonePermission"]> {
  try {
    return (await navigator.permissions.query({ name: "microphone" })).state;
  } catch {
    return "prompt";
  }
}
