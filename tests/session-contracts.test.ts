import { describe, expect, test } from "bun:test";

import {
  appendDraftEvent,
  buildTimeline,
  buildVisibleActionRows,
  createSessionArchive,
  createSessionDraft,
  findRecordingArtifact,
  getStepAnnotations,
  parseSessionArchiveJson,
  pickSessionBundleFiles,
  recordingFileNameForMimeType,
  replaceMergeGroups,
  safeParseSessionArchiveJson,
  sanitizeCapturedUrl,
  sessionArchiveSchema,
  sessionArchiveV3Schema,
  sessionSchemaVersion,
  stepTag,
  parseIntegrationLabel,
  toExtensionWireArchive,
  transitionDraftPhase,
  upgradeSessionArchiveInput
} from "@jittle-lamp/shared";

import { makeDesktopRecorderArchive, mp4Bytes, safariSource } from "./fixtures/desktop-recorder-archive";
import { makeRunnerArchive, runnerSteps } from "./fixtures/e2e/runner-archive";

describe("session contracts", () => {
  test("creates a draft with local artifact paths", () => {
    const draft = createSessionDraft({
      page: {
        tabId: 7,
        title: "Example",
        url: "https://example.com"
      },
      now: new Date("2026-01-01T00:00:00.000Z")
    });

    expect(draft.artifacts.map((artifact) => artifact.kind)).toEqual([
      "recording.webm",
      "session.archive.json"
    ]);
    expect(draft.name).toBe("Example");
    expect(draft.page.tabId).toBe(7);
  });

  test("parses a bundle built from draft events", () => {
    const draft = transitionDraftPhase(
      appendDraftEvent(
        createSessionDraft({
          page: {
            title: "Example",
            url: "https://example.com"
          },
          now: new Date("2026-01-01T00:00:00.000Z")
        }),
        {
          kind: "interaction",
          type: "click",
          selector: "button.primary",
          x: 40,
          y: 24
        },
        new Date("2026-01-01T00:00:01.000Z")
      ),
      "ready",
      "Exported locally.",
      new Date("2026-01-01T00:00:02.000Z")
    );

    const archive = sessionArchiveSchema.parse(createSessionArchive(draft));

    expect(archive.schemaVersion).toBe(sessionSchemaVersion);
    expect(archive.phase).toBe("ready");
    expect(archive.sections.actions).toHaveLength(3);
    expect(archive.sections.console).toHaveLength(0);
    expect(archive.sections.network).toHaveLength(0);
    expect(archive.recorder).toMatchObject({ kind: "browser-extension", extension: { version: "unknown" } });
    expect(archive.summary).toEqual({
      videoDurationMs: null,
      actionCount: 1,
      requestCount: 0
    });
    expect(archive.artifacts[0]?.relativePath.endsWith("recording.webm")).toBeTrue();
  });

  test("stores the extension version used for a recording", () => {
    const draft = createSessionDraft({
      page: {
        title: "Example",
        url: "https://example.com"
      },
      now: new Date("2026-01-01T00:00:00.000Z")
    });

    const archive = createSessionArchive(draft, {
      recorder: {
        extension: {
          kind: "browser-extension",
          name: "jittle-lamp",
          version: "1.7.2",
          extensionId: "abcdefghijklmnop",
          manifestVersion: 3
        }
      }
    });

    expect(archive.recorder).toEqual({
      kind: "browser-extension",
      extension: {
        kind: "browser-extension",
        name: "jittle-lamp",
        version: "1.7.2",
        extensionId: "abcdefghijklmnop",
        manifestVersion: 3
      }
    });
  });

  test("stores video duration in the archive summary", () => {
    const draft = createSessionDraft({
      page: {
        title: "Example",
        url: "https://example.com"
      },
      now: new Date("2026-01-01T00:00:00.000Z")
    });

    const archive = createSessionArchive(draft, { videoDurationMs: 12_345 });

    expect(archive.summary.videoDurationMs).toBe(12_345);
  });

  test("adds fallback recorder data when parsing old archives", () => {
    const draft = createSessionDraft({
      page: {
        title: "Example",
        url: "https://example.com"
      },
      now: new Date("2026-01-01T00:00:00.000Z")
    });
    const rawArchive = createSessionArchive(draft);
    const { recorder: _recorder, summary: _summary, ...legacyArchive } = rawArchive;

    const parsed = sessionArchiveSchema.parse(legacyArchive);

    expect(parsed.recorder).toMatchObject({ kind: "browser-extension", extension: { name: "jittle-lamp", version: "unknown" } });
    expect(parsed.summary).toEqual({
      videoDurationMs: null,
      actionCount: null,
      requestCount: null
    });
  });

  test("preserves richer network payloads in exported bundles", () => {
    const draft = appendDraftEvent(
      createSessionDraft({
        page: {
          title: "Example",
          url: "https://example.com"
        },
        now: new Date("2026-01-01T00:00:00.000Z")
      }),
      {
        kind: "network",
        method: "POST",
        url: "https://example.com/api/login",
        status: 200,
        statusText: "OK",
        durationMs: 240,
        requestId: "123.45",
        request: {
          headers: [
            { name: "authorization", value: "Basic dXNlcjpzZWNyZXQ=" },
            { name: "cookie", value: "session=abc123; theme=dark" },
            { name: "content-type", value: "application/json" }
          ],
          cookies: [
            {
              cookie: {
                name: "session",
                value: "abc123",
                domain: "example.com",
                path: "/",
                httpOnly: true,
                secure: true
              },
              blockedReasons: []
            }
          ],
          body: {
            disposition: "captured",
            encoding: "utf8",
            mimeType: "application/json",
            value: '{"username":"user","password":"secret"}',
            byteLength: 39
          }
        },
        response: {
          headers: [
            { name: "content-type", value: "application/json" },
            { name: "set-cookie", value: "session=abc123; Path=/; HttpOnly; Secure" }
          ],
          setCookieHeaders: ["session=abc123; Path=/; HttpOnly; Secure"],
          setCookies: [
            {
              raw: "session=abc123; Path=/; HttpOnly; Secure",
              name: "session",
              value: "abc123",
              path: "/",
              httpOnly: true,
              secure: true,
              session: true
            }
          ],
          body: {
            disposition: "truncated",
            encoding: "base64",
            mimeType: "application/octet-stream",
            value: "YWJjZA==",
            byteLength: 2048,
            omittedByteLength: 2040,
            reason: "Body exceeded 65536 bytes and was truncated locally."
          }
        }
      },
      new Date("2026-01-01T00:00:01.000Z")
    );

    const archive = sessionArchiveSchema.parse(createSessionArchive(draft));
    const networkEvent = archive.sections.network[0]?.payload;

    if (!networkEvent) {
      throw new Error("Expected a network event in the exported bundle.");
    }

    expect(networkEvent.request.headers[0]?.value).toBe("Basic dXNlcjpzZWNyZXQ=");
    expect(networkEvent.request.cookies[0]?.cookie.value).toBe("abc123");
    expect(networkEvent.request.body?.value).toContain("secret");
    expect(networkEvent.response?.setCookieHeaders[0]).toContain("session=abc123");
    expect(networkEvent.response?.body?.encoding).toBe("base64");
    expect(networkEvent.response?.body?.disposition).toBe("truncated");
    expect(archive.summary.requestCount).toBe(1);
  });

  test("preserves tab context in exported rows", () => {
    const draft = appendDraftEvent(
      createSessionDraft({
        page: {
          tabId: 7,
          title: "Checkout",
          url: "https://example.com/checkout"
        },
        now: new Date("2026-01-01T00:00:00.000Z")
      }),
      {
        kind: "interaction",
        type: "click",
        selector: "#submit"
      },
      new Date("2026-01-01T00:00:01.000Z"),
      {
        tab: {
          id: 7,
          title: "Checkout",
          url: "https://example.com/checkout"
        }
      }
    );

    const archive = sessionArchiveSchema.parse(createSessionArchive(draft));
    const action = archive.sections.actions.find((entry) => entry.payload.kind === "interaction");

    expect(action?.tab).toEqual({
      id: 7,
      title: "Checkout",
      url: "https://example.com/checkout"
    });
  });

  test("preserves replay-capable interaction metadata in exported actions", () => {
    const draft = appendDraftEvent(
      createSessionDraft({
        page: {
          title: "Example",
          url: "https://example.com/form"
        },
        now: new Date("2026-01-01T00:00:00.000Z")
      }),
      {
        kind: "interaction",
        type: "click",
        selector: "button > span",
        x: 40,
        y: 24,
        clientX: 40,
        clientY: 24,
        pageX: 120,
        pageY: 144,
        button: 0,
        buttons: 1,
        clickCount: 1,
        pointerType: "mouse",
        modifiers: { alt: false, ctrl: false, meta: false, shift: true },
        page: {
          viewport: { width: 1440, height: 900 },
          document: { width: 1440, height: 2200 },
          scroll: { x: 0, y: 120 },
          devicePixelRatio: 2,
          url: "https://example.com/form",
          title: "Example"
        },
        target: {
          selector: "button > span",
          selectorAlternates: ['[data-testid="submit-label"]', "#submit", "button[name=submit]"],
          tagName: "span",
          dataTestId: "submit-label",
          role: null,
          textPreview: "Submit",
          rect: { left: 20, top: 12, width: 100, height: 32 }
        }
      },
      new Date("2026-01-01T00:00:01.000Z")
    );

    const archive = sessionArchiveSchema.parse(createSessionArchive(draft));
    const action = archive.sections.actions.find((entry) => entry.payload.kind === "interaction" && entry.payload.type === "click");

    if (!action || action.payload.kind !== "interaction" || action.payload.type !== "click") {
      throw new Error("Expected a click interaction in the exported actions.");
    }

    expect(action.payload.target?.rect?.width).toBe(100);
    expect(action.payload.target?.dataTestId).toBe("submit-label");
    expect(action.payload.page?.scroll.y).toBe(120);
    expect(action.payload.modifiers?.shift).toBeTrue();
    expect(action.payload.pointerType).toBe("mouse");
  });

  test("sanitizes captured urls before storing them", () => {
    expect(sanitizeCapturedUrl("https://example.com/path?q=secret#frag")).toBe("https://example.com/path");

    const draft = createSessionDraft({
      page: {
        title: "Example",
        url: "https://example.com/path?q=secret#frag"
      },
      now: new Date("2026-01-01T00:00:00.000Z")
    });

    expect(draft.page.url).toBe("https://example.com/path");
  });
});

describe("session archive v4", () => {
  const v3Json = () => {
    const draft = createSessionDraft({ page: { title: "Example", url: "https://example.com" }, now: new Date("2026-01-01T00:00:00.000Z") });
    const v4 = createSessionArchive(draft, {
      recorder: { extension: { kind: "browser-extension", name: "jittle-lamp", version: "1.8.2" } }
    });
    return JSON.stringify({ ...v4, schemaVersion: 3, recorder: { extension: v4.recorder.kind === "browser-extension" ? v4.recorder.extension : null } });
  };

  test("parseSessionArchiveJson upgrades v3 archives in memory", () => {
    const archive = parseSessionArchiveJson(v3Json());
    expect(archive.schemaVersion).toBe(sessionSchemaVersion);
    expect(archive.recorder).toEqual({
      kind: "browser-extension",
      extension: { kind: "browser-extension", name: "jittle-lamp", version: "1.8.2" }
    });
    expect(sessionArchiveV3Schema.safeParse(JSON.parse(v3Json())).success).toBe(true);
  });

  test("extensions keep writing v3: the wire format round-trips through the upgrade", () => {
    const archive = parseSessionArchiveJson(v3Json());
    const wire = toExtensionWireArchive(archive);
    expect(wire.schemaVersion).toBe(3);
    expect(wire.recorder).toEqual({ extension: { kind: "browser-extension", name: "jittle-lamp", version: "1.8.2" } });
    expect(parseSessionArchiveJson(JSON.stringify(wire))).toEqual(archive);
  });

  test("runner archives carry recorder kind, step annotations and step-tagged network entries", () => {
    const archive = parseSessionArchiveJson(JSON.stringify(makeRunnerArchive()));
    expect(archive.recorder.kind).toBe("e2e-runner");
    expect(getStepAnnotations(archive).map((step) => step.stepId)).toEqual([runnerSteps.open, runnerSteps.logout]);
    expect(archive.sections.network[1]?.tags).toEqual([stepTag(runnerSteps.logout)]);
    expect(() => toExtensionWireArchive(archive)).toThrow("Only browser-extension archives");
  });

  test("rejects unknown schema versions and malformed step annotations", () => {
    const runner = makeRunnerArchive();
    expect(safeParseSessionArchiveJson(JSON.stringify({ ...runner, schemaVersion: 6 })).success).toBe(false);
    const badStep = { ...runner, annotations: [{ kind: "step", id: "x", stepId: "st", ordinal: 0, type: "act", label: "x", status: "done" }] };
    expect(safeParseSessionArchiveJson(JSON.stringify(badStep)).success).toBe(false);
  });

  test("review edits replace merge groups and keep step annotations", () => {
    const archive = makeRunnerArchive();
    const next = replaceMergeGroups(archive.annotations, []);
    expect(next.map((annotation) => annotation.kind)).toEqual(["step", "step"]);
  });
});

// Roadmap 2026-10-13 §5.4: v5 adds the `integration` action payload for [Query]/[API] steps.
describe("session archive v5", () => {
  test("upgrades a v4 runner archive in memory without touching its entries", () => {
    const raw = { ...makeRunnerArchive(), schemaVersion: 4 };
    const archive = parseSessionArchiveJson(JSON.stringify(raw));
    expect(archive.schemaVersion).toBe(sessionSchemaVersion);
    expect(archive.sections.actions).toHaveLength(raw.sections.actions.length);
    expect(archive.annotations).toEqual(raw.annotations);
    expect(upgradeSessionArchiveInput({ schemaVersion: 4, x: 1 })).toEqual({ schemaVersion: 5, x: 1 });
    expect(upgradeSessionArchiveInput({ schemaVersion: 5, x: 1 })).toEqual({ schemaVersion: 5, x: 1 });
  });

  test("carries an integration entry tagged with its step and labels it in the timeline", () => {
    const runner = makeRunnerArchive();
    const entry = {
      id: "act-sql-1",
      seq: 99,
      at: runner.sections.actions[0]?.at ?? runner.createdAt,
      tags: [stepTag(runnerSteps.open)],
      payload: {
        kind: "integration",
        integration: "sql",
        profile: "PCF_UAT_DB",
        statement: "select id, name from students where level = $1 LIMIT 50",
        rowCount: 2,
        sample: [{ id: "stu-1", name: "Ann", email: "[redacted]" }],
        durationMs: 42
      }
    };
    const archive = parseSessionArchiveJson(JSON.stringify({ ...runner, sections: { ...runner.sections, actions: [...runner.sections.actions, entry] } }));
    const stored = archive.sections.actions.find((action) => action.id === "act-sql-1");
    expect(stored?.payload).toMatchObject({ kind: "integration", integration: "sql", profile: "PCF_UAT_DB", rowCount: 2 });
    const item = buildTimeline(archive).find((candidate) => candidate.id === "act-sql-1");
    expect(item?.kind).toBe("integration");
    expect(buildVisibleActionRows(archive, [])).toContainEqual({ id: entry.id, memberActionIds: [entry.id] });
    expect(item?.label.split("\n")[0]).toBe("SQL PCF_UAT_DB · 2 rows · 42ms");
    expect(parseIntegrationLabel(item?.label ?? "")).toEqual({
      header: "SQL PCF_UAT_DB · 2 rows · 42ms",
      statement: "select id, name from students where level = $1 LIMIT 50",
      sample: [{ id: "stu-1", name: "Ann", email: "[redacted]" }]
    });
    expect(parseIntegrationLabel("click button")).toBeNull();
    // A query step mode is a valid archive step mode.
    const withQueryStep = { ...runner, annotations: runner.annotations.map((annotation) => (annotation.kind === "step" ? { ...annotation, type: "query", mode: "query" } : annotation)) };
    expect(safeParseSessionArchiveJson(JSON.stringify(withQueryStep)).success).toBe(true);
    expect(safeParseSessionArchiveJson(JSON.stringify({ ...runner, sections: { ...runner.sections, actions: [{ ...entry, payload: { ...entry.payload, integration: "ftp" } }] } })).success).toBe(false);
  });
});

// The native macOS app (apps/desktop/DESIGN.md): a third recorder kind and an MP4 artifact,
// both additive within v5.
describe("desktop recorder archives", () => {
  test("a desktop-recorder archive with an MP4 recording validates as v5", () => {
    const written = makeDesktopRecorderArchive();
    const archive = parseSessionArchiveJson(JSON.stringify(written));
    expect(archive.schemaVersion).toBe(sessionSchemaVersion);
    expect(archive.recorder).toEqual({
      kind: "desktop-recorder",
      recorder: { name: "jittle-lamp-desktop", version: "0.1.0", os: "macOS 26.1", source: safariSource }
    });
    expect(archive.page).toEqual({ url: "app://com.apple.Safari", title: "Safari" });
    expect(findRecordingArtifact(archive)).toEqual({
      kind: "recording.mp4",
      relativePath: "jl_desktop_fixture/recording.mp4",
      mimeType: "video/mp4",
      bytes: 8
    });
    expect(archive.sections.console.map((entry) => entry.payload.level)).toEqual(["info", "error"]);
    expect(buildTimeline(archive).filter((item) => item.section === "console")).toHaveLength(2);
  });

  test("display and window captures validate with screen:// and app:// page URLs", () => {
    const display = makeDesktopRecorderArchive({
      source: { type: "display", name: "Built-in Retina Display" },
      pageUrl: "screen://display/1"
    });
    expect(display.page.url).toBe("screen://display/1");
    expect(display.recorder.kind === "desktop-recorder" && display.recorder.recorder.source).toEqual({
      type: "display",
      name: "Built-in Retina Display"
    });
    const window = makeDesktopRecorderArchive({ source: { type: "window", name: "Checkout — Safari", bundleId: "com.apple.Safari", pid: 1 } });
    expect(window.page.url).toBe("app://com.apple.Safari");
  });

  test("rejects malformed desktop recorder info", () => {
    const valid = makeDesktopRecorderArchive();
    const withRecorder = (recorder: unknown) => safeParseSessionArchiveJson(JSON.stringify({ ...valid, recorder })).success;
    const info = valid.recorder.kind === "desktop-recorder" ? valid.recorder.recorder : null;
    expect(withRecorder({ kind: "desktop-recorder", recorder: { ...info, source: { ...safariSource, type: "tab" } } })).toBe(false);
    expect(withRecorder({ kind: "desktop-recorder", recorder: { ...info, os: undefined } })).toBe(false);
    expect(withRecorder({ kind: "desktop-recorder", recorder: { ...info, source: { ...safariSource, pid: -1 } } })).toBe(false);
    expect(withRecorder({ kind: "mobile-recorder", recorder: info })).toBe(false);
    expect(
      safeParseSessionArchiveJson(JSON.stringify({ ...valid, artifacts: [{ kind: "recording.mov", relativePath: "x", mimeType: "video/quicktime" }] })).success
    ).toBe(false);
  });

  test("desktop archives cannot be written in the extension's v3 wire format", () => {
    expect(() => toExtensionWireArchive(makeDesktopRecorderArchive())).toThrow("Only browser-extension archives");
  });

  test("v3 extension archives and v4 runner archives still upgrade to v5", () => {
    const draft = createSessionDraft({ page: { title: "Example", url: "https://example.com" }, now: new Date("2026-01-01T00:00:00.000Z") });
    const v5 = createSessionArchive(draft);
    const v3 = { ...v5, schemaVersion: 3, recorder: { extension: { kind: "browser-extension", name: "jittle-lamp", version: "1.8.2" } } };
    const upgradedV3 = parseSessionArchiveJson(JSON.stringify(v3));
    expect(upgradedV3.schemaVersion).toBe(sessionSchemaVersion);
    expect(upgradedV3.recorder.kind).toBe("browser-extension");
    expect(findRecordingArtifact(upgradedV3)?.kind).toBe("recording.webm");

    const upgradedV4 = parseSessionArchiveJson(JSON.stringify({ ...makeRunnerArchive(), schemaVersion: 4 }));
    expect(upgradedV4.schemaVersion).toBe(sessionSchemaVersion);
    expect(upgradedV4.recorder.kind).toBe("e2e-runner");
  });

  test("bundles carry recording.webm or recording.mp4, never both", () => {
    const archiveJson = new TextEncoder().encode(JSON.stringify(makeDesktopRecorderArchive()));
    const picked = pickSessionBundleFiles({ "jl_desktop_fixture/session.archive.json": archiveJson, "jl_desktop_fixture/recording.mp4": mp4Bytes });
    expect(picked.recording).toEqual(mp4Bytes);
    expect(picked.recordingFileName).toBe("recording.mp4");
    expect(picked.recordingMimeType).toBe("video/mp4");

    const webm = pickSessionBundleFiles({ "session.archive.json": archiveJson, "recording.webm": new Uint8Array([0x1a]) });
    expect(webm.recordingFileName).toBe("recording.webm");
    expect(webm.recordingMimeType).toBe("video/webm");

    expect(() => pickSessionBundleFiles({ "session.archive.json": archiveJson })).toThrow(
      "recording.webm or recording.mp4 not found in bundle."
    );
    expect(() =>
      pickSessionBundleFiles({ "session.archive.json": archiveJson, "recording.webm": new Uint8Array([0x1a]), "recording.mp4": mp4Bytes })
    ).toThrow("Bundle must contain only one of recording.webm or recording.mp4.");

    expect(recordingFileNameForMimeType("video/mp4")).toBe("recording.mp4");
    expect(recordingFileNameForMimeType("video/mp4; codecs=avc1.640028")).toBe("recording.mp4");
    expect(recordingFileNameForMimeType("video/webm;codecs=vp9")).toBe("recording.webm");
  });
});
