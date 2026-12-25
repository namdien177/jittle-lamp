import { z } from "zod/v4";

import { archiveVoiceSchema } from "./voice";

// Version 4 (ADR 0002 decision 8) adds `recorder.kind` and `step` annotations. Version 5 (roadmap
// 2026-10-13 §5.4) adds the `integration` action payload for [Query]/[API] steps. Version 3 archives,
// still written by released extensions, and v4 archives from earlier runners are upgraded in memory
// on parse. Native desktop recordings (`desktop-recorder`, `recording.mp4`) are additive within v5:
// no existing archive changes shape, so there is nothing to upgrade. So is `voice`, in v3 too. Its
// file is described there and not in `artifacts`, because released desktop apps refuse a whole
// archive over an artifact kind they do not know, and ignore a field they do not know.
export const sessionSchemaVersion = 5;
export const runnerArchiveV4SchemaVersion = 4;
export const extensionArchiveSchemaVersion = 3;

export const isoTimestampSchema = z.string().datetime({ offset: true });
export const sessionIdSchema = z.string().min(8).max(128);
export const nonEmptyPathSchema = z.string().min(1);
export const archiveEntryIdSchema = z.string().min(1);

export const capturePhaseSchema = z.enum([
  "idle",
  "armed",
  "recording",
  "paused",
  "processing",
  "ready",
  "failed"
]);

export const artifactKindSchema = z.enum(["recording.webm", "recording.mp4", "session.archive.json"]);

// The browser extension and runner write WebM; the native macOS app writes H.264 MP4.
export const recordingArtifactMimeTypes = {
  "recording.webm": "video/webm",
  "recording.mp4": "video/mp4"
} as const;
export type RecordingArtifactKind = keyof typeof recordingArtifactMimeTypes;
export const recordingArtifactKinds = Object.keys(recordingArtifactMimeTypes) as RecordingArtifactKind[];

export function isRecordingArtifactKind(kind: string): kind is RecordingArtifactKind {
  return Object.hasOwn(recordingArtifactMimeTypes, kind);
}

export const sessionArtifactSchema = z.object({
  kind: artifactKindSchema,
  relativePath: nonEmptyPathSchema,
  mimeType: z.string().min(1),
  bytes: z.number().int().nonnegative().optional()
});

export const pageContextSchema = z.object({
  url: z.string().url(),
  title: z.string().min(1),
  tabId: z.number().int().nonnegative().optional()
});

export const tabContextSchema = z.object({
  id: z.number().int().nonnegative(),
  title: z.string().min(1).optional(),
  url: z.string().url().optional()
});

export const extensionRecorderInfoSchema = z.object({
  kind: z.literal("browser-extension"),
  name: z.string().min(1),
  version: z.string().min(1),
  extensionId: z.string().min(1).optional(),
  manifestVersion: z.number().int().positive().optional()
});

export const archiveRecorderInfoV3Schema = z.object({
  extension: extensionRecorderInfoSchema
});

export const e2eRunnerRecorderInfoSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  engine: z.object({ name: z.string().min(1), version: z.string().min(1) }).optional(),
  browser: z
    .object({
      name: z.string().min(1),
      version: z.string().min(1).optional(),
      headless: z.boolean().optional()
    })
    .optional(),
  viewport: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).optional()
});

// The native macOS app. `source` is what ScreenCaptureKit captured.
export const desktopRecorderInfoSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  os: z.string().min(1),
  source: z.object({
    type: z.enum(["display", "window", "application"]),
    name: z.string().min(1),
    bundleId: z.string().min(1).optional(),
    pid: z.number().int().nonnegative().optional()
  })
});

export const archiveTestRunRefSchema = z.object({
  runId: z.string().min(1).optional(),
  testCaseId: z.string().min(1).optional(),
  testCaseKey: z.string().min(1).optional(),
  transcriptVersion: z.number().int().positive().optional(),
  environment: z.string().min(1).optional()
});

export const archiveRecorderInfoSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("browser-extension"),
    extension: extensionRecorderInfoSchema
  }),
  z.object({
    kind: z.literal("e2e-runner"),
    runner: e2eRunnerRecorderInfoSchema,
    testRun: archiveTestRunRefSchema.optional()
  }),
  z.object({
    kind: z.literal("desktop-recorder"),
    recorder: desktopRecorderInfoSchema
  })
]);

export const archiveSummarySchema = z.object({
  videoDurationMs: z.number().nonnegative().nullable().default(null),
  actionCount: z.number().int().nonnegative().nullable().default(null),
  requestCount: z.number().int().nonnegative().nullable().default(null)
});

export const defaultArchiveRecorderInfo = {
  kind: "browser-extension",
  extension: {
    kind: "browser-extension",
    name: "jittle-lamp",
    version: "unknown"
  }
} satisfies z.input<typeof archiveRecorderInfoSchema>;

export const consoleEventSchema = z.object({
  kind: z.literal("console"),
  level: z.enum(["debug", "info", "warn", "error"]),
  message: z.string(),
  args: z.array(z.string()).default([])
});

export const networkHeaderSchema = z.object({
  name: z.string().min(1),
  value: z.string()
});

export const networkCookieSchema = z.object({
  name: z.string().min(1),
  value: z.string(),
  domain: z.string().min(1).optional(),
  path: z.string().min(1).optional(),
  expires: z.number().finite().optional(),
  size: z.number().int().nonnegative().optional(),
  httpOnly: z.boolean().optional(),
  secure: z.boolean().optional(),
  session: z.boolean().optional(),
  sameSite: z.string().min(1).optional(),
  priority: z.string().min(1).optional(),
  sameParty: z.boolean().optional(),
  sourcePort: z.number().int().optional(),
  sourceScheme: z.string().min(1).optional(),
  partitionKey: z.string().min(1).optional(),
  partitioned: z.boolean().optional()
});

export const networkAssociatedCookieSchema = z.object({
  cookie: networkCookieSchema,
  blockedReasons: z.array(z.string().min(1)).default([])
});

export const networkSetCookieSchema = networkCookieSchema.extend({
  raw: z.string().min(1)
});

export const networkBodyCaptureSchema = z.object({
  disposition: z.enum(["captured", "truncated", "omitted", "unavailable"]),
  encoding: z.enum(["utf8", "base64"]).optional(),
  mimeType: z.string().min(1).optional(),
  value: z.string().optional(),
  byteLength: z.number().int().nonnegative().optional(),
  omittedByteLength: z.number().int().nonnegative().optional(),
  reason: z.string().min(1).optional()
});

export const networkSubtypeSchema = z.enum([
  "xhr",
  "fetch",
  "document",
  "stylesheet",
  "script",
  "image",
  "font",
  "media",
  "websocket",
  "other"
]);

export const networkEventSchema = z.object({
  kind: z.literal("network"),
  method: z.string().min(1),
  url: z.string().url(),
  subtype: networkSubtypeSchema.optional(),
  status: z.number().int().min(100).max(599).optional(),
  statusText: z.string().min(1).optional(),
  durationMs: z.number().nonnegative().optional(),
  requestId: z.string().min(1).optional(),
  request: z.object({
    headers: z.array(networkHeaderSchema).default([]),
    cookies: z.array(networkAssociatedCookieSchema).default([]),
    body: networkBodyCaptureSchema.optional()
  }),
  response: z
    .object({
      headers: z.array(networkHeaderSchema).default([]),
      setCookieHeaders: z.array(z.string().min(1)).default([]),
      setCookies: z.array(networkSetCookieSchema).default([]),
      body: networkBodyCaptureSchema.optional()
    })
    .optional(),
  failureText: z.string().min(1).optional()
});

export const interactionPointerTypeSchema = z.enum(["mouse", "pen", "touch"]);

export const interactionModifiersSchema = z.object({
  alt: z.boolean().default(false),
  ctrl: z.boolean().default(false),
  meta: z.boolean().default(false),
  shift: z.boolean().default(false)
});

export const interactionRectSchema = z.object({
  left: z.number().finite(),
  top: z.number().finite(),
  width: z.number().finite(),
  height: z.number().finite()
});

export const interactionPageMetricsSchema = z.object({
  viewport: z.object({
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative()
  }),
  document: z.object({
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative()
  }),
  scroll: z.object({
    x: z.number().finite(),
    y: z.number().finite()
  }),
  devicePixelRatio: z.number().positive().optional(),
  url: z.string().url().optional(),
  title: z.string().min(1).optional()
});

export const interactionTargetSchema = z.object({
  selector: z.string().min(1).optional(),
  selectorAlternates: z.array(z.string().min(1)).default([]),
  tagName: z.string().min(1).optional(),
  dataTestId: z.string().min(1).optional(),
  id: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  role: z.string().min(1).nullable().optional(),
  href: z.string().min(1).optional(),
  textPreview: z.string().max(240).optional(),
  inputType: z.string().min(1).optional(),
  rect: interactionRectSchema.optional()
});

const baseInteractionSchema = z.object({
  kind: z.literal("interaction"),
  selector: z.string().min(1).optional(),
  valuePreview: z.string().max(240).optional(),
  target: interactionTargetSchema.optional(),
  page: interactionPageMetricsSchema.optional()
});

export const clickInteractionEventSchema = baseInteractionSchema.extend({
  type: z.literal("click"),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  clientX: z.number().finite().optional(),
  clientY: z.number().finite().optional(),
  pageX: z.number().finite().optional(),
  pageY: z.number().finite().optional(),
  button: z.number().int().optional(),
  buttons: z.number().int().optional(),
  clickCount: z.number().int().nonnegative().optional(),
  pointerType: interactionPointerTypeSchema.optional(),
  modifiers: interactionModifiersSchema.optional()
});

export const inputInteractionEventSchema = baseInteractionSchema.extend({
  type: z.literal("input"),
  inputType: z.string().min(1).optional(),
  inputKind: z.enum(["text", "textarea", "select", "checkbox", "radio", "contenteditable", "other"]).optional(),
  value: z.string().optional(),
  valueLength: z.number().int().nonnegative().optional(),
  redacted: z.boolean().optional(),
  checked: z.boolean().optional(),
  selectedIndex: z.number().int().optional(),
  selectionStart: z.number().int().nonnegative().nullable().optional(),
  selectionEnd: z.number().int().nonnegative().nullable().optional(),
  isComposing: z.boolean().optional()
});

export const submitInteractionEventSchema = baseInteractionSchema.extend({
  type: z.literal("submit"),
  formSelector: z.string().min(1).optional(),
  submitterSelector: z.string().min(1).optional(),
  method: z.string().min(1).optional(),
  action: z.string().url().optional()
});

export const navigationInteractionEventSchema = baseInteractionSchema.extend({
  type: z.literal("navigation"),
  url: z.string().url(),
  title: z.string().min(1).optional(),
  navigationType: z.enum(["pushState", "replaceState", "popstate", "hashchange", "location", "submit"]).optional(),
  referrer: z.string().url().optional()
});

export const keyboardInteractionEventSchema = baseInteractionSchema.extend({
  type: z.literal("keyboard"),
  eventType: z.enum(["keydown", "keyup"]),
  key: z.string().min(1),
  code: z.string().min(1).optional(),
  location: z.number().int().nonnegative().optional(),
  repeat: z.boolean().optional(),
  isComposing: z.boolean().optional(),
  redacted: z.boolean().optional(),
  modifiers: interactionModifiersSchema.optional()
});

export const selectionInteractionEventSchema = baseInteractionSchema.extend({
  type: z.literal("selection"),
  selectedText: z.string().min(1).max(500),
  selectedTextLength: z.number().int().positive().optional(),
  anchorSelector: z.string().min(1).optional(),
  focusSelector: z.string().min(1).optional()
});

export const interactionEventSchema = z.discriminatedUnion("type", [
  clickInteractionEventSchema,
  inputInteractionEventSchema,
  submitInteractionEventSchema,
  navigationInteractionEventSchema,
  keyboardInteractionEventSchema,
  selectionInteractionEventSchema
]);

export const errorEventSchema = z.object({
  kind: z.literal("error"),
  message: z.string().min(1),
  stack: z.string().optional(),
  source: z.enum(["page", "extension", "runtime"])
});

export const lifecycleEventSchema = z.object({
  kind: z.literal("lifecycle"),
  phase: capturePhaseSchema,
  detail: z.string().min(1)
});

// One call a run made outside the browser: a [Query] step's SQL or an [API] step's request
// (roadmap 2026-10-13 §5.4). Statement and sample rows arrive redacted; the sample is what the run
// page shows as the picked rows.
export const integrationEventSchema = z.object({
  kind: z.literal("integration"),
  integration: z.enum(["sql", "http"]),
  profile: z.string().min(1),
  statement: z.string(),
  rowCount: z.number().int().nonnegative(),
  sample: z.array(z.record(z.string(), z.unknown())).default([]),
  durationMs: z.number().nonnegative()
});

export const sessionEventPayloadSchema = z.union([
  consoleEventSchema,
  networkEventSchema,
  interactionEventSchema,
  errorEventSchema,
  lifecycleEventSchema
]);

export const sessionEventSchema = z.object({
  at: isoTimestampSchema,
  tab: tabContextSchema.optional(),
  payload: sessionEventPayloadSchema
});

export const archiveActionPayloadSchema = z.union([
  interactionEventSchema,
  errorEventSchema,
  lifecycleEventSchema,
  integrationEventSchema
]);

export const archiveActionSchema = z.object({
  id: archiveEntryIdSchema,
  seq: z.number().int().nonnegative(),
  at: isoTimestampSchema,
  tab: tabContextSchema.optional(),
  tags: z.array(z.string().min(1)).default([]),
  payload: archiveActionPayloadSchema
});

export const archiveConsoleEntrySchema = z.object({
  id: archiveEntryIdSchema,
  seq: z.number().int().nonnegative(),
  at: isoTimestampSchema,
  tab: tabContextSchema.optional(),
  tags: z.array(z.string().min(1)).optional(),
  payload: consoleEventSchema
});

export const archiveNetworkEntrySchema = z.object({
  id: archiveEntryIdSchema,
  seq: z.number().int().nonnegative(),
  at: isoTimestampSchema,
  tab: tabContextSchema.optional(),
  tags: z.array(z.string().min(1)).optional(),
  subtype: networkSubtypeSchema,
  payload: networkEventSchema
});

export const actionMergeGroupSchema = z.object({
  id: archiveEntryIdSchema,
  kind: z.literal("merge-group"),
  memberIds: z.array(archiveEntryIdSchema).min(2),
  tags: z.array(z.string().min(1)).default([]),
  label: z.string().min(1),
  createdAt: isoTimestampSchema
});

export const archiveStepStatusSchema = z.enum(["running", "passed", "failed", "blocked", "skipped"]);
export const archiveStepModeSchema = z.enum(["agent", "replayed", "handoff", "deterministic", "api-replayed", "api-handoff", "query"]);

// One executed test-case step. Entries recorded while the step ran carry the tag `step:<stepId>`.
export const stepAnnotationSchema = z.object({
  id: archiveEntryIdSchema,
  kind: z.literal("step"),
  stepId: z.string().min(1),
  ordinal: z.number().int().positive(),
  type: z.string().min(1),
  label: z.string().min(1),
  checkpointId: z.string().min(1).nullable().default(null),
  checkpointLabel: z.string().min(1).nullable().default(null),
  parentStepId: z.string().min(1).nullable().default(null),
  status: archiveStepStatusSchema,
  mode: archiveStepModeSchema.nullable().default(null),
  startedAt: isoTimestampSchema,
  endedAt: isoTimestampSchema.nullable().default(null),
  videoOffsetMs: z.number().nonnegative(),
  videoEndOffsetMs: z.number().nonnegative().nullable().default(null),
  detail: z.string().nullable().default(null),
  tags: z.array(z.string().min(1)).default([])
});

export const archiveAnnotationSchema = z.discriminatedUnion("kind", [actionMergeGroupSchema, stepAnnotationSchema]);

export const stepTag = (stepId: string): string => `step:${stepId}`;
export const checkpointTag = (checkpointId: string): string => `checkpoint:${checkpointId}`;

const archiveSummaryDefault = {
  videoDurationMs: null,
  actionCount: null,
  requestCount: null
};

// The wire format released extensions write. Kept so v3 files can be validated and upgraded.
export const sessionArchiveV3Schema = z.object({
  schemaVersion: z.literal(extensionArchiveSchemaVersion),
  sessionId: sessionIdSchema,
  name: z.string().min(1),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  phase: capturePhaseSchema,
  page: pageContextSchema,
  recorder: archiveRecorderInfoV3Schema.default({ extension: defaultArchiveRecorderInfo.extension }),
  summary: archiveSummarySchema.default(archiveSummaryDefault),
  artifacts: z.array(sessionArtifactSchema),
  sections: z.object({
    actions: z.array(archiveActionSchema).default([]),
    console: z.array(archiveConsoleEntrySchema.omit({ tags: true })).default([]),
    network: z.array(archiveNetworkEntrySchema.omit({ tags: true })).default([])
  }),
  annotations: z.array(actionMergeGroupSchema).default([]),
  notes: z.array(z.string()).default([]),
  voice: archiveVoiceSchema.optional()
});

export const sessionArchiveV5Schema = z.object({
  schemaVersion: z.literal(sessionSchemaVersion),
  sessionId: sessionIdSchema,
  name: z.string().min(1),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  phase: capturePhaseSchema,
  page: pageContextSchema,
  recorder: archiveRecorderInfoSchema.default(defaultArchiveRecorderInfo),
  summary: archiveSummarySchema.default({
    videoDurationMs: null,
    actionCount: null,
    requestCount: null
  }),
  artifacts: z.array(sessionArtifactSchema),
  sections: z.object({
    actions: z.array(archiveActionSchema).default([]),
    console: z.array(archiveConsoleEntrySchema).default([]),
    network: z.array(archiveNetworkEntrySchema).default([])
  }),
  annotations: z.array(archiveAnnotationSchema).default([]),
  notes: z.array(z.string()).default([]),
  voice: archiveVoiceSchema.optional()
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The video and the events are worth reading without the voice, so a voice nobody can read is left out.
function withoutUnreadableVoice(raw: Record<string, unknown>): Record<string, unknown> {
  if (raw.voice === undefined || archiveVoiceSchema.safeParse(raw.voice).success) return raw;
  const { voice: _unreadable, ...rest } = raw;
  return rest;
}

// Lift a raw v3 or v4 archive to the v5 shape. Anything else passes through for v5 validation.
export function upgradeSessionArchiveInput(input: unknown): unknown {
  if (!isRecord(input)) return input;
  const raw = withoutUnreadableVoice(input);
  if (raw.schemaVersion === extensionArchiveSchemaVersion) {
    const recorder =
      isRecord(raw.recorder) && !("kind" in raw.recorder) ? { kind: "browser-extension", ...raw.recorder } : raw.recorder;
    return { ...raw, schemaVersion: sessionSchemaVersion, ...(recorder === undefined ? {} : { recorder }) };
  }
  // v4 → v5 only adds a payload kind and step modes; the shape is unchanged.
  if (raw.schemaVersion === runnerArchiveV4SchemaVersion) return { ...raw, schemaVersion: sessionSchemaVersion };
  return raw;
}

// Parses v3, v4 and v5 archives; the result is always v5.
export const sessionArchiveSchema = z.preprocess(upgradeSessionArchiveInput, sessionArchiveV5Schema);
// Kept for callers written against the v4 name; the shape is the current one.
export const sessionArchiveV4Schema = sessionArchiveV5Schema;

export const captureSessionDraftSchema = z.object({
  sessionId: sessionIdSchema,
  name: z.string().min(1),
  nameEdited: z.boolean().default(false),
  phase: capturePhaseSchema,
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  page: pageContextSchema,
  artifacts: z.array(sessionArtifactSchema),
  events: z.array(sessionEventSchema),
  notes: z.array(z.string()).default([])
});

export type NetworkSubtype = z.infer<typeof networkSubtypeSchema>;
export type CapturePhase = z.infer<typeof capturePhaseSchema>;
export type SessionArtifact = z.infer<typeof sessionArtifactSchema>;
// The extension's recorder info (v3 shape); createSessionArchive accepts it and adds `kind`.
export type ArchiveRecorderInfo = z.infer<typeof archiveRecorderInfoV3Schema>;
export type ArchiveRecorder = z.infer<typeof archiveRecorderInfoSchema>;
export type E2eRunnerRecorderInfo = z.infer<typeof e2eRunnerRecorderInfoSchema>;
export type DesktopRecorderInfo = z.infer<typeof desktopRecorderInfoSchema>;
export type ArchiveSummary = z.infer<typeof archiveSummarySchema>;
export type TabContext = z.infer<typeof tabContextSchema>;
export type SessionEvent = z.infer<typeof sessionEventSchema>;
export type SessionArchive = z.infer<typeof sessionArchiveV5Schema>;
export type IntegrationEvent = z.infer<typeof integrationEventSchema>;
export type SessionArchiveV3 = z.infer<typeof sessionArchiveV3Schema>;
export type ArchiveAction = z.infer<typeof archiveActionSchema>;
export type ArchiveConsoleEntry = z.infer<typeof archiveConsoleEntrySchema>;
export type ArchiveNetworkEntry = z.infer<typeof archiveNetworkEntrySchema>;
export type ArchiveAnnotation = z.infer<typeof archiveAnnotationSchema>;
export type ActionMergeGroup = z.infer<typeof actionMergeGroupSchema>;
export type StepAnnotation = z.infer<typeof stepAnnotationSchema>;
export type ArchiveStepStatus = z.infer<typeof archiveStepStatusSchema>;
export type ArchiveStepMode = z.infer<typeof archiveStepModeSchema>;
export type CaptureSessionDraft = z.infer<typeof captureSessionDraftSchema>;

export function sanitizeCapturedUrl(input: string): string {
  try {
    const url = new URL(input);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return input;
  }
}

export function createSessionName(input: { title: string; url: string }): string {
  const title = input.title.trim();

  if (title.length > 0) {
    return title;
  }

  const hostnameMatch = sanitizeCapturedUrl(input.url).match(/^[a-z]+:\/\/([^/]+)/i);

  if (hostnameMatch?.[1]) {
    return hostnameMatch[1];
  }

  return "Untitled session";
}

export function createSessionId(now: Date = new Date()): string {
  return `jl_${now.getTime().toString(36)}`;
}

export function createSessionArtifacts(sessionId: string): SessionArtifact[] {
  return [
    {
      kind: "recording.webm",
      relativePath: `${sessionId}/recording.webm`,
      mimeType: "video/webm"
    },
    {
      kind: "session.archive.json",
      relativePath: `${sessionId}/session.archive.json`,
      mimeType: "application/json"
    }
  ];
}

export function createSessionDraft(input: {
  page: { tabId?: number; title: string; url: string };
  now?: Date;
}): CaptureSessionDraft {
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();
  const sessionId = createSessionId(now);
  const sanitizedUrl = sanitizeCapturedUrl(input.page.url);

  return {
    sessionId,
    name: createSessionName({
      title: input.page.title,
      url: sanitizedUrl
    }),
    nameEdited: false,
    phase: "armed",
    createdAt: timestamp,
    updatedAt: timestamp,
    page: {
      tabId: input.page.tabId,
      title: input.page.title,
      url: sanitizedUrl
    },
    artifacts: createSessionArtifacts(sessionId),
    events: [
      {
        at: timestamp,
        payload: {
          kind: "lifecycle",
          phase: "armed",
          detail: "Session scaffold created from active tab."
        }
      }
    ],
    notes: []
  };
}

export function appendDraftEvent(
  draft: CaptureSessionDraft,
  payload: z.input<typeof sessionEventPayloadSchema>,
  now: Date = new Date(),
  context: { tab?: z.input<typeof tabContextSchema> | undefined } = {}
): CaptureSessionDraft {
  const timestamp = now.toISOString();

  return {
    ...draft,
    updatedAt: timestamp,
    events: [
      ...draft.events,
      {
        at: timestamp,
        ...(context.tab ? { tab: tabContextSchema.parse(context.tab) } : {}),
        payload: sessionEventPayloadSchema.parse(payload)
      }
    ]
  };
}

export function updateDraftPage(
  draft: CaptureSessionDraft,
  page: { tabId?: number; title: string; url: string },
  now: Date = new Date()
): CaptureSessionDraft {
  const sanitizedUrl = sanitizeCapturedUrl(page.url);

  return {
    ...draft,
    name: draft.nameEdited
      ? draft.name
      : createSessionName({
          title: page.title,
          url: sanitizedUrl
        }),
    updatedAt: now.toISOString(),
    page: {
      tabId: page.tabId,
      title: page.title,
      url: sanitizedUrl
    }
  };
}

export function transitionDraftPhase(
  draft: CaptureSessionDraft,
  phase: CapturePhase,
  detail: string,
  now: Date = new Date()
): CaptureSessionDraft {
  return appendDraftEvent(
    {
      ...draft,
      phase,
      updatedAt: now.toISOString()
    },
    {
      kind: "lifecycle",
      phase,
      detail
    },
    now
  );
}

export function renameSessionDraft(
  draft: CaptureSessionDraft,
  name: string,
  now: Date = new Date()
): CaptureSessionDraft {
  const trimmed = name.trim();

  if (trimmed.length === 0) {
    throw new Error("Session name cannot be empty.");
  }

  return {
    ...draft,
    name: trimmed,
    nameEdited: true,
    updatedAt: now.toISOString()
  };
}

export function generateArchiveEntryId(
  sessionId: string,
  section: "actions" | "console" | "network" | "voice",
  index: number
): string {
  return `${sessionId}:${section}:${String(index).padStart(6, "0")}`;
}

export function createSessionArchive(
  draft: CaptureSessionDraft,
  options: {
    recorder?: z.input<typeof archiveRecorderInfoSchema> | z.input<typeof archiveRecorderInfoV3Schema>;
    videoDurationMs?: number | null;
  } = {}
): SessionArchive {
  const actions: ArchiveAction[] = [];
  const consoleEntries: ArchiveConsoleEntry[] = [];
  const networkEntries: ArchiveNetworkEntry[] = [];
  let interactionCount = 0;

  for (let index = 0; index < draft.events.length; index += 1) {
    const event = draft.events[index];
    if (!event) continue;

    const seq = index;

    switch (event.payload.kind) {
      case "interaction":
        interactionCount += 1;
        actions.push({
          id: generateArchiveEntryId(draft.sessionId, "actions", actions.length),
          seq,
          at: event.at,
          ...(event.tab ? { tab: event.tab } : {}),
          tags: [],
          payload: event.payload
        });
        break;

      case "error":
      case "lifecycle":
        actions.push({
          id: generateArchiveEntryId(draft.sessionId, "actions", actions.length),
          seq,
          at: event.at,
          ...(event.tab ? { tab: event.tab } : {}),
          tags: [],
          payload: event.payload
        });
        break;

      case "console":
        consoleEntries.push({
          id: generateArchiveEntryId(draft.sessionId, "console", consoleEntries.length),
          seq,
          at: event.at,
          ...(event.tab ? { tab: event.tab } : {}),
          payload: event.payload
        });
        break;

      case "network":
        networkEntries.push({
          id: generateArchiveEntryId(draft.sessionId, "network", networkEntries.length),
          seq,
          at: event.at,
          ...(event.tab ? { tab: event.tab } : {}),
          subtype: event.payload.subtype ?? "other",
          payload: {
            ...event.payload,
            subtype: event.payload.subtype ?? "other"
          }
        });
        break;
    }
  }

  const recorder = options.recorder ?? defaultArchiveRecorderInfo;

  return sessionArchiveSchema.parse({
    schemaVersion: sessionSchemaVersion,
    sessionId: draft.sessionId,
    name: draft.name,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    phase: draft.phase,
    page: draft.page,
    recorder: "kind" in recorder ? recorder : { kind: "browser-extension", ...recorder },
    summary: {
      videoDurationMs: options.videoDurationMs ?? null,
      actionCount: interactionCount,
      requestCount: networkEntries.length
    },
    artifacts: draft.artifacts,
    sections: {
      actions,
      console: consoleEntries,
      network: networkEntries
    },
    annotations: [],
    notes: draft.notes
  });
}

// Released extensions write v3 until their next release (ADR 0002 decision 8). Only extension
// recordings without step annotations can be written in that format.
export function toExtensionWireArchive(archive: SessionArchive): SessionArchiveV3 {
  if (archive.recorder.kind !== "browser-extension") {
    throw new Error("Only browser-extension archives can be written as schema version 3.");
  }
  const { kind: _kind, ...recorder } = archive.recorder;
  return sessionArchiveV3Schema.parse({
    ...archive,
    schemaVersion: extensionArchiveSchemaVersion,
    recorder,
    annotations: archive.annotations.filter((annotation) => annotation.kind === "merge-group")
  });
}

// The archive's video, whichever recorder wrote it.
export function findRecordingArtifact(archive: Pick<SessionArchive, "artifacts">): SessionArtifact | undefined {
  return archive.artifacts.find((artifact) => isRecordingArtifactKind(artifact.kind));
}

export function getStepAnnotations(archive: Pick<SessionArchive, "annotations">): StepAnnotation[] {
  return archive.annotations
    .filter((annotation): annotation is StepAnnotation => annotation.kind === "step")
    .sort((a, b) => a.videoOffsetMs - b.videoOffsetMs || a.ordinal - b.ordinal);
}

// Review edits replace merge groups only; step annotations written by the runner are kept.
export function replaceMergeGroups(
  annotations: ReadonlyArray<ArchiveAnnotation>,
  mergeGroups: ReadonlyArray<ArchiveAnnotation>
): ArchiveAnnotation[] {
  return [
    ...annotations.filter((annotation) => annotation.kind !== "merge-group"),
    ...mergeGroups.filter((annotation) => annotation.kind === "merge-group")
  ];
}
