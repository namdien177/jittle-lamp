import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import type { SessionArchive } from "@jittle-lamp/shared";

import { RECORDED } from "./record-class-app";

const readShared = (name: string): Buffer => readFileSync(join(process.env.JL_E2E_STACK_DIR ?? "", name));

/** The real recording made in global setup, as a new session each time, with any changes a test needs. */
export function sampleArchive(changes: Partial<SessionArchive> = {}): SessionArchive {
  const archive = JSON.parse(readShared("session.archive.json").toString()) as SessionArchive;
  return { ...archive, sessionId: `e2e-${randomUUID()}`, ...changes };
}

export function zipRecording(archive: unknown, voiceBytes?: Uint8Array): Buffer {
  return Buffer.from(
    zipSync(
      {
        "session.archive.json": strToU8(JSON.stringify(archive)),
        "recording.webm": new Uint8Array(readShared("recording.webm")),
        ...(voiceBytes ? { "voice.webm": voiceBytes } : {})
      },
      { level: 0 }
    )
  );
}

/** Where on the video an event is, in seconds. */
export function secondsOf(archive: SessionArchive, eventId: string): number {
  const events = [...archive.sections.actions, ...archive.sections.network, ...archive.sections.console];
  const event = events.find((candidate) => candidate.id === eventId);
  if (!event) throw new Error(`The recording has no event ${eventId}`);
  return (Date.parse(event.at) - Date.parse(archive.createdAt)) / 1000;
}

/** 0:07, as people and agents write a moment. */
export function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Whole seconds that fall inside a state of the recorded app, clear of its edges. */
export function momentsOf(archive: SessionArchive): { saving: number; failed: number } {
  const failedAt = secondsOf(archive, RECORDED.failedSaveLog);
  return { saving: Math.floor(failedAt), failed: Math.ceil(failedAt + 0.4) };
}
