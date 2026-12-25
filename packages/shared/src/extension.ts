import { z } from "zod/v4";

import {
  captureSessionDraftSchema,
  isoTimestampSchema,
  interactionEventSchema,
  networkEventSchema,
  pageContextSchema,
  sessionArchiveSchema,
  sessionIdSchema
} from "./session";
import { voiceLineSchema } from "./voice";

export const popupGetStateRequestSchema = z.object({
  type: z.literal("jl/popup-get-state")
});

export const popupStartRecordingRequestSchema = z.object({
  type: z.literal("jl/popup-start-recording"),
  tabId: z.number().int().nonnegative().optional(),
  page: pageContextSchema.pick({ title: true, url: true }).partial().optional(),
  name: z.string().trim().min(1).max(160).optional(),
  captureTarget: z.enum(["tab", "desktop"]).default("tab"),
  playTabAudio: z.boolean().optional(),
  requestSiteAccess: z.boolean().optional(),
  // Opens the live transcript beside the page. Asked for in the message, because Chrome opens a side
  // panel only while it still knows about the click.
  openTranscript: z.boolean().optional()
});

export const popupStopRecordingRequestSchema = z.object({
  type: z.literal("jl/popup-stop-recording")
});

export const popupPauseRecordingRequestSchema = z.object({
  type: z.literal("jl/popup-pause-recording")
});

export const popupResumeRecordingRequestSchema = z.object({
  type: z.literal("jl/popup-resume-recording")
});

export const popupAbortRecordingRequestSchema = z.object({
  type: z.literal("jl/popup-abort-recording")
});

export const popupRetryUploadRequestSchema = z.object({
  type: z.literal("jl/popup-retry-upload")
});

export const popupSaveLocalRequestSchema = z.object({
  type: z.literal("jl/popup-save-local")
});

export const offscreenDownloadRequestSchema = z.object({
  type: z.literal("jl/download-artifact"),
  url: z.string().startsWith("blob:"),
  filename: z.string().min(1)
});

export const popupStartCloudSignInRequestSchema = z.object({
  type: z.literal("jl/popup-start-cloud-sign-in")
});

export const popupOpenEvidenceListRequestSchema = z.object({
  type: z.literal("jl/popup-open-evidence-list")
});

export const popupLogoutCloudRequestSchema = z.object({
  type: z.literal("jl/popup-logout-cloud")
});

export const popupUpdateSessionNameRequestSchema = z.object({
  type: z.literal("jl/popup-update-session-name"),
  name: z.string().trim().min(1).max(160)
});

// Turns the microphone on for the recording in progress, if any, and for the ones after it. Without
// permission yet, it opens the voice setup instead.
export const popupTurnOnVoiceRequestSchema = z.object({
  type: z.literal("jl/popup-turn-on-voice")
});

// Mutes the recording in progress and nothing else. Without one, the next recordings have no voice.
export const popupTurnOffVoiceRequestSchema = z.object({
  type: z.literal("jl/popup-turn-off-voice")
});

export const popupOpenVoiceSetupRequestSchema = z.object({
  type: z.literal("jl/popup-open-voice-setup")
});

export const popupOpenTranscriptRequestSchema = z.object({
  type: z.literal("jl/popup-open-transcript")
});

/** What the recorder needs to know about someone's voice; kept on their computer. */
export const voiceSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  // The language to transcribe, or null to record the voice without a transcript.
  language: z.string().min(2).max(35).nullable().default(null),
  // Null uses the computer's default microphone.
  microphoneId: z.string().min(1).nullable().default(null),
  opensTranscript: z.boolean().default(true)
});

export const popupSaveVoiceSettingsRequestSchema = z.object({
  type: z.literal("jl/popup-save-voice-settings"),
  settings: voiceSettingsSchema
});

// Apart from the other settings, because the panel that offers it may not know their newest values.
export const popupSaveOpensTranscriptRequestSchema = z.object({
  type: z.literal("jl/popup-save-opens-transcript"),
  opensTranscript: z.boolean()
});

export const popupRequestSchema = z.discriminatedUnion("type", [
  popupGetStateRequestSchema,
  popupStartRecordingRequestSchema,
  popupStopRecordingRequestSchema,
  popupPauseRecordingRequestSchema,
  popupResumeRecordingRequestSchema,
  popupAbortRecordingRequestSchema,
  popupRetryUploadRequestSchema,
  popupSaveLocalRequestSchema,
  popupStartCloudSignInRequestSchema,
  popupOpenEvidenceListRequestSchema,
  popupLogoutCloudRequestSchema,
  popupUpdateSessionNameRequestSchema,
  popupTurnOnVoiceRequestSchema,
  popupTurnOffVoiceRequestSchema,
  popupOpenVoiceSetupRequestSchema,
  popupOpenTranscriptRequestSchema,
  popupSaveVoiceSettingsRequestSchema,
  popupSaveOpensTranscriptRequestSchema
]);

export const popupSessionSummarySchema = captureSessionDraftSchema
  .pick({
    sessionId: true,
    name: true,
    phase: true,
    createdAt: true,
    updatedAt: true,
    page: true,
    artifacts: true
  })
  .extend({
    eventCount: z.number().int().nonnegative(),
    statusText: z.string().min(1).optional()
  });

export const companionStateSchema = z.object({
  status: z.enum(["online", "offline"]),
  origin: z.string().url(),
  outputDir: z.string().min(1).optional(),
  checkedAt: isoTimestampSchema,
  error: z.string().min(1).optional()
});

export const cloudAuthStateSchema = z.object({
  status: z.enum(["signed-in", "signed-out", "unknown"]),
  origin: z.string().url().optional(),
  accountLabel: z.string().min(1).optional(),
  checkedAt: isoTimestampSchema,
  error: z.string().min(1).optional()
});

export const recordingOperationSchema = z.enum([
  "starting",
  "stopping",
  "pausing",
  "resuming",
  "aborting",
  "retrying-upload",
  "saving-local"
]);

export const popupVoiceStateSchema = voiceSettingsSchema.extend({
  microphonePermission: z.enum(["granted", "prompt", "denied"]).default("prompt")
});

export const popupStateSchema = z.object({
  activeSession: popupSessionSummarySchema.nullable(),
  companion: companionStateSchema,
  cloud: cloudAuthStateSchema.default({
    status: "unknown",
    checkedAt: "1970-01-01T00:00:00.000Z"
  }),
  recordingOperation: recordingOperationSchema.nullable().default(null),
  voice: popupVoiceStateSchema.default(() => popupVoiceStateSchema.parse({})),
  canStart: z.boolean(),
  canStop: z.boolean()
});

export const popupResponseSchema = z.object({
  ok: z.boolean(),
  state: popupStateSchema,
  error: z.string().min(1).optional()
});

export const contentBeginCaptureMessageSchema = z.object({
  type: z.literal("jl/content-begin-capture"),
  sessionId: sessionIdSchema
});

export const contentEndCaptureMessageSchema = z.object({
  type: z.literal("jl/content-end-capture"),
  sessionId: sessionIdSchema
});

export const contentToggleWidgetMessageSchema = z.object({
  type: z.literal("jl/content-toggle-widget"),
  state: popupStateSchema.optional()
});

export const contentRefreshWidgetMessageSchema = z.object({
  type: z.literal("jl/content-refresh-widget"),
  state: popupStateSchema
});

export const contentWidgetPingMessageSchema = z.object({
  type: z.literal("jl/content-widget-ping")
});

export const backgroundToContentMessageSchema = z.discriminatedUnion("type", [
  contentBeginCaptureMessageSchema,
  contentEndCaptureMessageSchema,
  contentToggleWidgetMessageSchema,
  contentRefreshWidgetMessageSchema,
  contentWidgetPingMessageSchema
]);

export const contentReadyMessageSchema = z.object({
  type: z.literal("jl/content-ready"),
  sessionId: sessionIdSchema,
  page: pageContextSchema.omit({ tabId: true })
});

export const interactionMessageSchema = z.object({
  type: z.literal("jl/interaction"),
  sessionId: sessionIdSchema,
  payload: interactionEventSchema
});

export const contentNetworkMessageSchema = z.object({
  type: z.literal("jl/network"),
  sessionId: sessionIdSchema,
  payload: networkEventSchema
});

export const contentRuntimeMessageSchema = z.discriminatedUnion("type", [
  contentReadyMessageSchema,
  interactionMessageSchema,
  contentNetworkMessageSchema
]);

/** What the offscreen recorder needs to record a voice. */
export const voiceCaptureSchema = voiceSettingsSchema.pick({ language: true, microphoneId: true });

export const offscreenStartRecordingRequestSchema = z.object({
  type: z.literal("jl/offscreen-start-recording"),
  sessionId: sessionIdSchema,
  tabId: z.number().int().nonnegative(),
  streamId: z.string().min(1).optional(),
  captureTarget: z.enum(["tab", "desktop"]).default("tab"),
  captureAudio: z.boolean().optional(),
  playTabAudio: z.boolean().optional(),
  // Left out when the person records without their voice.
  voice: voiceCaptureSchema.optional()
});

// During a recording: starts the microphone, or brings back one that was muted.
export const offscreenTurnOnMicrophoneRequestSchema = z.object({
  type: z.literal("jl/offscreen-turn-on-microphone"),
  sessionId: sessionIdSchema,
  voice: voiceCaptureSchema
});

export const offscreenMuteMicrophoneRequestSchema = z.object({
  type: z.literal("jl/offscreen-mute-microphone"),
  sessionId: sessionIdSchema
});

export const offscreenStopAndExportRequestSchema = z.object({
  type: z.literal("jl/offscreen-stop-and-export"),
  sessionId: sessionIdSchema,
  archive: sessionArchiveSchema,
  cloudRequired: z.boolean().optional(),
  cloudAuthToken: z.string().min(1).optional()
});

export const offscreenStopRecordingRequestSchema = z.object({
  type: z.literal("jl/offscreen-stop-recording"),
  sessionId: sessionIdSchema
});

export const offscreenPauseRecordingRequestSchema = z.object({
  type: z.literal("jl/offscreen-pause-recording"),
  sessionId: sessionIdSchema
});

export const offscreenResumeRecordingRequestSchema = z.object({
  type: z.literal("jl/offscreen-resume-recording"),
  sessionId: sessionIdSchema
});

export const offscreenAbortRecordingRequestSchema = z.object({
  type: z.literal("jl/offscreen-abort-recording"),
  sessionId: sessionIdSchema
});

export const offscreenRetryCloudUploadRequestSchema = z.object({
  type: z.literal("jl/offscreen-retry-cloud-upload"),
  sessionId: sessionIdSchema,
  cloudAuthToken: z.string().min(1)
});

export const offscreenSaveLocalRequestSchema = z.object({
  type: z.literal("jl/offscreen-save-local"),
  sessionId: sessionIdSchema
});

export const offscreenRecordingLimitReachedMessageSchema = z.object({
  type: z.literal("jl/offscreen-recording-limit-reached"),
  sessionId: sessionIdSchema,
  reason: z.literal("size"),
  recordingBytes: z.number().int().nonnegative()
});

export const offscreenRequestSchema = z.discriminatedUnion("type", [
  offscreenStartRecordingRequestSchema,
  offscreenStopRecordingRequestSchema,
  offscreenStopAndExportRequestSchema,
  offscreenPauseRecordingRequestSchema,
  offscreenResumeRecordingRequestSchema,
  offscreenAbortRecordingRequestSchema,
  offscreenRetryCloudUploadRequestSchema,
  offscreenSaveLocalRequestSchema,
  offscreenTurnOnMicrophoneRequestSchema,
  offscreenMuteMicrophoneRequestSchema
]);

export const offscreenResponseSchema = z.object({
  ok: z.boolean(),
  recordingBytes: z.number().int().nonnegative().optional(),
  eventBytes: z.number().int().nonnegative().optional(),
  destination: z.enum(["cloud", "companion", "downloads"]).optional(),
  outputDir: z.string().min(1).optional(),
  cloudUrl: z.string().url().optional(),
  displaySurface: z.string().min(1).optional(),
  // Why the voice is missing from a recording that otherwise works.
  voiceError: z.string().min(1).optional(),
  error: z.string().min(1).optional()
});

// The offscreen recorder reports the voice over this port, straight to the recorder bar and the
// transcript panel. The service worker stays out of it.
export const voiceMonitorPortName = "jl/voice-monitor";

export const voiceStatusSchema = z.object({
  type: z.literal("status"),
  microphone: z.enum(["on", "muted", "paused", "failed", "off"]),
  // "unavailable" says the voice is recorded but nothing can write it down; `message` says why.
  transcript: z.enum(["on", "off", "unavailable"]),
  language: z.string().min(2).nullable(),
  message: z.string().min(1).nullable()
});

export const voiceMonitorMessageSchema = z.discriminatedUnion("type", [
  voiceStatusSchema,
  // Everything said so far, for a panel that opens midway.
  z.object({ type: z.literal("lines"), sessionId: sessionIdSchema, lines: z.array(voiceLineSchema) }),
  // New lines, and what is being said right now ("" when that became a line).
  z.object({ type: z.literal("heard"), lines: z.array(voiceLineSchema), interim: z.string() }),
  z.object({ type: z.literal("level"), level: z.number().min(0).max(100), elapsedMs: z.number().nonnegative() })
]);

export type PopupRequest = z.infer<typeof popupRequestSchema>;
export type PopupResponse = z.infer<typeof popupResponseSchema>;
export type PopupSessionSummary = z.infer<typeof popupSessionSummarySchema>;
export type CompanionState = z.infer<typeof companionStateSchema>;
export type CloudAuthState = z.infer<typeof cloudAuthStateSchema>;
export type RecordingOperation = z.infer<typeof recordingOperationSchema>;
export type PopupState = z.infer<typeof popupStateSchema>;
export type BackgroundToContentMessage = z.infer<typeof backgroundToContentMessageSchema>;
export type ContentRuntimeMessage = z.infer<typeof contentRuntimeMessageSchema>;
export type OffscreenRequest = z.infer<typeof offscreenRequestSchema>;
export type OffscreenResponse = z.infer<typeof offscreenResponseSchema>;
export type VoiceSettings = z.infer<typeof voiceSettingsSchema>;
export type VoiceCapture = z.infer<typeof voiceCaptureSchema>;
export type PopupVoiceState = z.infer<typeof popupVoiceStateSchema>;
export type VoiceStatus = z.infer<typeof voiceStatusSchema>;
export type VoiceMonitorMessage = z.infer<typeof voiceMonitorMessageSchema>;
