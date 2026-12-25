import { parseSessionArchiveJson, type SessionArchive } from "@jittle-lamp/shared";

export type PendingRecording = {
  sessionId: string;
  archive: SessionArchive;
  recordingBlob: Blob;
  jsonBlob: Blob;
  /** Left out for a recording without a voice, and in records from before there were voices. */
  voiceBlob?: Blob;
  voiceError?: string;
  evidenceId?: string;
};

// Blobs stay in the extension origin, never in page storage or Chrome's JSON storage.
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("jittle-lamp-recording-recovery", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("recordings");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("recordings", mode);
      const request = run(transaction.objectStore("recordings"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error("Recording storage was interrupted."));
      transaction.onerror = () => reject(transaction.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

export async function storePendingRecording(recording: PendingRecording): Promise<void> {
  // The exported JSON already contains the archive. A second structured clone can exceed
  // IndexedDB's per-value limit for long sessions even when there is plenty of disk space.
  const { archive: _archive, ...stored } = recording;
  await withStore("readwrite", (store) => store.put(stored, recording.sessionId));
}

export async function readPendingRecording(sessionId: string): Promise<PendingRecording | null> {
  const value = await withStore("readonly", (store) => store.get(sessionId));
  if (!value) return null;
  if (!(value.recordingBlob instanceof Blob) || !(value.jsonBlob instanceof Blob)) {
    throw new Error("The saved recording could not be read.");
  }
  const archive = parseSessionArchiveJson(await value.jsonBlob.text());
  if (archive.sessionId !== sessionId) {
    throw new Error("The saved recording could not be read.");
  }
  return { sessionId, archive, recordingBlob: value.recordingBlob, jsonBlob: value.jsonBlob,
    ...(value.voiceBlob instanceof Blob ? { voiceBlob: value.voiceBlob } : {}),
    ...(typeof value.voiceError === "string" ? { voiceError: value.voiceError } : {}),
    ...(typeof value.evidenceId === "string" ? { evidenceId: value.evidenceId } : {}) };
}

export async function deletePendingRecording(sessionId: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(sessionId));
}
