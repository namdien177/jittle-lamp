import { zipSync, type Zippable } from "fflate";

import {
  findRecordingArtifact,
  recordingFileName,
  replaceMergeGroups,
  sessionArchiveFileName,
  sessionArchiveSchema,
  voiceFileName,
  type ActionMergeGroup,
  type SessionArchive,
  type SessionExporter
} from "@jittle-lamp/shared";

export function buildReviewedArchive(input: {
  archive: SessionArchive;
  mergeGroups: ActionMergeGroup[];
  now?: Date;
}): SessionArchive {
  // The loaded archive is already parsed, so the viewer only swaps the merge groups in. Exports
  // validate the result once more (WebReviewedSessionZipExporter).
  return {
    ...input.archive,
    updatedAt: (input.now ?? new Date()).toISOString(),
    annotations: replaceMergeGroups(input.archive.annotations, input.mergeGroups)
  };
}

export type ReviewedSessionZipInput = {
  archive: SessionArchive;
  mergeGroups: ActionMergeGroup[];
  recordingBytes: Uint8Array;
  /** Null for a recording without a voice. */
  voiceBytes?: Uint8Array | null;
  now?: Date;
};

export class WebReviewedSessionZipExporter implements SessionExporter<ReviewedSessionZipInput, Uint8Array> {
  export(input: ReviewedSessionZipInput): Uint8Array {
    const archive = sessionArchiveSchema.parse(buildReviewedArchive(
      input.now
        ? {
            archive: input.archive,
            mergeGroups: input.mergeGroups,
            now: input.now
          }
        : {
            archive: input.archive,
            mergeGroups: input.mergeGroups
          }
    ));

    const files: Zippable = {
      [sessionArchiveFileName]: new TextEncoder().encode(`${JSON.stringify(archive)}\n`),
      [findRecordingArtifact(archive)?.kind ?? recordingFileName]: [input.recordingBytes, { level: 0 }]
    };
    if (input.voiceBytes) files[voiceFileName] = [input.voiceBytes, { level: 0 }];
    return zipSync(files);
  }
}

export function buildReviewedSessionZip(input: ReviewedSessionZipInput): Uint8Array {
  return new WebReviewedSessionZipExporter().export(input);
}
