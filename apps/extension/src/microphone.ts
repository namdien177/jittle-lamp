import { captureWithTimeout } from "./recording-capture-policy";

const microphoneTimeoutMs = 5_000;

/** Opens a microphone, with Chrome's question first when it was not allowed yet. */
export function requestMicrophone(microphoneId: string | null): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
      // Ideal, so a microphone that is not plugged in today gives way to the default one.
      ...(microphoneId === null ? {} : { deviceId: { ideal: microphoneId } })
    }
  });
}

/** Opens a microphone that is allowed already, which takes a moment and never minutes. */
export function openMicrophone(microphoneId: string | null): Promise<MediaStream> {
  return captureWithTimeout(requestMicrophone(microphoneId), microphoneTimeoutMs);
}

export function closeMicrophone(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

export function describeMicrophoneError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
      return "The microphone is not allowed. Allow it in the voice setup.";
    case "NotFoundError":
      return "No microphone was found.";
    case "NotReadableError":
      return "The microphone is used by another app or blocked by this computer.";
    default:
      return "The microphone did not start.";
  }
}
