import { afterEach, describe, expect, test } from "bun:test";
import { zipSync, unzipSync, type Zippable } from "fflate";
import { sessionArchiveSchema, voiceArtifactMimeType, type ArchiveVoice, type SessionArchive } from "@jittle-lamp/shared";

import type { EvidencePlayback } from "../apps/evidence-web/src/api";
import { buildReviewedSessionZip } from "../apps/evidence-web/src/archive-export";
import { downloadEvidenceAsZip } from "../apps/evidence-web/src/download-evidence";
import { loadRemoteSessionArtifacts, loadSessionZip, remoteVoiceLoader } from "../apps/evidence-web/src/loader";
import { InvalidEvidenceUploadError, prepareManualEvidenceUploadFile } from "../apps/evidence-web/src/manual-upload";
import { findRemoteVoice } from "../apps/evidence-web/src/queries";
import { CANONICAL_NOW, canonicalArchiveBundles, canonicalRecordingBytes } from "./fixtures/canonical-fixtures";

const voiceBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 9, 9, 9]);
const voice: ArchiveVoice = {
  mimeType: "audio/webm;codecs=opus",
  startOffsetMs: 300,
  durationMs: 4_000,
  language: "en-US",
  levels: [0, 40, 80],
  lines: [{ id: "s:voice:000000", startMs: 1_000, endMs: 2_500, text: "Now I press save" }]
};
const archive = sessionArchiveSchema.parse(canonicalArchiveBundles.small);

function zipWith(input: { archive: SessionArchive; voice?: Uint8Array }): File {
  const files: Zippable = {
    "session/session.archive.json": new TextEncoder().encode(JSON.stringify(input.archive)),
    "session/recording.webm": canonicalRecordingBytes
  };
  if (input.voice) files["session/voice.webm"] = input.voice;
  return new File([zipSync(files) as Uint8Array<ArrayBuffer>], "session.zip", { type: "application/zip" });
}

describe("a ZIP with a voice", () => {
  test("opens with it, and the reviewed ZIP keeps the sound and the words", async () => {
    const loaded = await loadSessionZip(zipWith({ archive: { ...archive, voice }, voice: voiceBytes }));
    expect(await loaded.loadVoice?.()).toEqual(voiceBytes);
    expect(loaded.timeline.some((item) => item.kind === "voice" && item.label === "Now I press save")).toBe(true);

    const reviewed = buildReviewedSessionZip({ archive: loaded.archive, mergeGroups: [], recordingBytes: loaded.recordingBytes, voiceBytes: await loaded.loadVoice!() });
    const again = await loadSessionZip(new File([reviewed as Uint8Array<ArrayBuffer>], "again.zip"));
    expect(await again.loadVoice?.()).toEqual(voiceBytes);
    expect(again.archive.voice).toEqual(voice);
  });

  test("uploads it as a third file, which the source metadata lists too", async () => {
    const prepared = await prepareManualEvidenceUploadFile(zipWith({ archive: { ...archive, voice }, voice: voiceBytes }));
    expect(prepared.artifacts.map((artifact) => artifact.key)).toEqual(["recording", "archive", "voice"]);
    expect(prepared.artifacts[2]).toMatchObject({ kind: "attachment", mimeType: voiceArtifactMimeType, bytes: voiceBytes.byteLength, payload: voiceBytes });
    expect(prepared.artifacts[2]!.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(JSON.parse(prepared.sourceMetadata).artifacts).toHaveLength(3);
  });

  test("does not take a sound for the voice when the archive has none, or an empty file", async () => {
    const undeclared = zipWith({ archive, voice: voiceBytes });
    expect((await loadSessionZip(undeclared)).loadVoice).toBeNull();
    expect((await prepareManualEvidenceUploadFile(undeclared)).artifacts.map((artifact) => artifact.key)).toEqual(["recording", "archive"]);
    const empty = zipWith({ archive: { ...archive, voice }, voice: new Uint8Array() });
    expect((await loadSessionZip(empty)).loadVoice).toBeNull();
    expect((await prepareManualEvidenceUploadFile(empty)).artifacts).toHaveLength(2);
  });

  test("refuses a voice the server would refuse", async () => {
    const file = zipWith({ archive: { ...archive, voice }, voice: new Uint8Array(10 * 1024 * 1024 + 1) });
    await expect(prepareManualEvidenceUploadFile(file)).rejects.toBeInstanceOf(InvalidEvidenceUploadError);
  });
});

describe("a ZIP without a voice", () => {
  test("opens, exports and uploads as before", async () => {
    const loaded = await loadSessionZip(zipWith({ archive }));
    expect(loaded.loadVoice).toBeNull();
    const reviewed = { archive, mergeGroups: [], recordingBytes: canonicalRecordingBytes, now: new Date(CANONICAL_NOW) };
    const zip = buildReviewedSessionZip({ ...reviewed, voiceBytes: null });
    expect(Object.keys(unzipSync(zip))).toEqual(["session.archive.json", "recording.webm"]);
    expect(zip).toEqual(buildReviewedSessionZip(reviewed));
    const prepared = await prepareManualEvidenceUploadFile(zipWith({ archive }));
    expect(prepared.artifacts.map((artifact) => artifact.key)).toEqual(["recording", "archive"]);
  });
});

describe("a stored voice", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });
  /** Serves these addresses and remembers what was asked for. */
  function serve(files: Record<string, BodyInit>): string[] {
    const asked: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      const body = files[String(input)];
      return body === undefined ? new Response("", { status: 403 }) : new Response(body);
    }) as typeof fetch;
    return asked;
  }

  test("is not fetched with the recording, then once however often it is asked for", async () => {
    const asked = serve({ "https://files.test/archive": JSON.stringify({ ...archive, voice }), "https://files.test/voice": voiceBytes });
    const session = await loadRemoteSessionArtifacts({
      archiveUrl: "https://files.test/archive",
      videoUrl: "https://files.test/video",
      voice: { url: "https://files.test/voice", renewUrl: async () => null }
    });
    expect(asked).toEqual(["https://files.test/archive"]);
    expect(await Promise.all([session.loadVoice!(), session.loadVoice!()])).toEqual([voiceBytes, voiceBytes]);
    expect(asked.filter((url) => url.endsWith("/voice"))).toHaveLength(1);
  });

  test("is fetched with a new link when the first one expired", async () => {
    serve({ "https://files.test/voice?new": voiceBytes });
    const load = remoteVoiceLoader({ url: "https://files.test/voice?old", renewUrl: async () => "https://files.test/voice?new" });
    expect(await load()).toEqual(voiceBytes);
  });

  test("that cannot be fetched can be asked for again", async () => {
    serve({});
    const load = remoteVoiceLoader({ url: "https://files.test/voice", renewUrl: async () => "https://files.test/voice" });
    await expect(load()).rejects.toThrow("403");
    serve({ "https://files.test/voice": voiceBytes });
    expect(await load()).toEqual(voiceBytes);
  });

  test("is found among the stored files, with its newest link", async () => {
    const stored = (id: string, kind: string, mimeType: string, uploadStatus = "uploaded") => ({ id, evidenceId: "e", kind, mimeType, bytes: 1, checksum: "", uploadStatus, createdAt: 0, updatedAt: 0 });
    const link = (artifactId: string, url: string) => ({ artifactId, url, expiresAt: 0, renewAfterMs: 0 });
    const playback = (url: string, artifacts = [stored("v", "recording", "video/webm"), stored("p", "attachment", "image/png"), stored("s", "attachment", voiceArtifactMimeType)]) =>
      ({ evidence: {}, artifacts, readUrls: [link("s", url)] }) as unknown as EvidencePlayback;

    const found = findRemoteVoice(playback("first"), async () => playback("second"));
    expect(found?.url).toBe("first");
    expect(await found?.renewUrl()).toBe("second");
    expect(findRemoteVoice(playback("first", [stored("v", "recording", "video/webm")]), async () => playback("second"))).toBeNull();
    expect(findRemoteVoice(playback("first", [stored("s", "attachment", voiceArtifactMimeType, "pending")]), async () => playback("second"))).toBeNull();
  });
});

/** Puts something in place of globals for as long as `run` takes, also where another test left them read-only. */
async function withGlobals(replacements: Record<string, unknown>, run: () => Promise<void>): Promise<void> {
  const before = Object.keys(replacements).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  try {
    for (const [name, value] of Object.entries(replacements)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    await run();
  } finally {
    for (const [name, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

describe("a recording downloaded from the library", () => {
  test("still comes without its voice when only that cannot be loaded, and says so", async () => {
    const saved: Blob[] = [];
    class FakeUrl extends URL {
      static override createObjectURL = (blob: Blob): string => {
        saved.push(blob);
        return "blob:saved";
      };
    }
    const link = { click: () => undefined, remove: () => undefined };
    const files = [["video", "recording", "video/webm"], ["events", "network-log", "application/json"], ["sound", "attachment", voiceArtifactMimeType]] as const;
    const fakeFetch = async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      const read = /artifacts\/(\w+)\/read-url/.exec(url)?.[1];
      if (read) return Response.json({ url: `https://files.example.test/${read}`, expiresAt: 1, renewAfterMs: 1 });
      if (url.endsWith("/sound")) return new Response("gone", { status: 404 });
      if (url.endsWith("/video") || url.endsWith("/events")) return new Response(new TextEncoder().encode(JSON.stringify({ ...archive, voice })));
      return Response.json({ artifacts: files.map(([id, kind, mimeType]) => ({ id, kind, mimeType, uploadStatus: "uploaded" })) });
    };
    const page = {
      URL: FakeUrl,
      fetch: fakeFetch,
      document: { createElement: () => link, body: { appendChild: () => link } },
      window: { location: { origin: "https://app.example.test" } }
    };

    await withGlobals(page, async () => {
      expect(await downloadEvidenceAsZip({ getToken: async () => "token", evidenceId: "ev", title: "Saving" })).toEqual({ hasAllFiles: false });
      expect(Object.keys(unzipSync(new Uint8Array(await saved[0]!.arrayBuffer()))).sort()).toEqual(["recording.webm", "session.archive.json"]);
    });
  });
});
