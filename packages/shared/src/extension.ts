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
  requestSiteAccess: z.boolean().optional()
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
  popupUpdateSessionNameRequestSchema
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

export const popupStateSchema = z.object({
  activeSession: popupSessionSummarySchema.nullable(),
  companion: companionStateSchema,
  cloud: cloudAuthStateSchema.default({
    status: "unknown",
    checkedAt: "1970-01-01T00:00:00.000Z"
  }),
  recordingOperation: recordingOperationSchema.nullable().default(null),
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

export const offscreenStartRecordingRequestSchema = z.object({
  type: z.literal("jl/offscreen-start-recording"),
  sessionId: sessionIdSchema,
  tabId: z.number().int().nonnegative(),
  streamId: z.string().min(1).optional(),
  captureTarget: z.enum(["tab", "desktop"]).default("tab"),
  captureAudio: z.boolean().optional(),
  playTabAudio: z.boolean().optional()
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
  offscreenSaveLocalRequestSchema
]);

export const offscreenResponseSchema = z.object({
  ok: z.boolean(),
  recordingBytes: z.number().int().nonnegative().optional(),
  eventBytes: z.number().int().nonnegative().optional(),
  destination: z.enum(["cloud", "companion", "downloads"]).optional(),
  outputDir: z.string().min(1).optional(),
  cloudUrl: z.string().url().optional(),
  displaySurface: z.string().min(1).optional(),
  error: z.string().min(1).optional()
});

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
