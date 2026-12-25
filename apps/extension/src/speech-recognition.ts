// Chrome's speech recognition, used only in the way that keeps the sound on this computer.
// TypeScript does not know the parts for that yet, so they are written down here.

export type SpeechResult = Readonly<{
  isFinal: boolean;
  0?: Readonly<{ transcript: string }>;
  // Seconds from the start of the recognition; from Chrome 159, and 0 when Chrome does not know.
  speechStartTime?: number;
  speechEndTime?: number;
}>;

export type SpeechResultEvent = Readonly<{
  resultIndex: number;
  results: ArrayLike<SpeechResult | undefined>;
}>;

export interface SpeechRecognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  /** From Chrome 151: adds the punctuation nobody says aloud. */
  unspokenPunctuation?: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: Readonly<{ error: string }>) => void) | null;
  onend: (() => void) | null;
  start(track: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}

export type LanguageAvailability = "unavailable" | "downloadable" | "downloading" | "available";
type LanguageRequest = { langs: string[]; processLocally: true };

export interface SpeechRecognizerConstructor {
  new (): SpeechRecognizer;
  available(request: LanguageRequest): Promise<LanguageAvailability>;
  install(request: LanguageRequest): Promise<boolean>;
}

const availabilityTimeoutMs = 3_000;
const downloadPollMs = 1_500;
const downloadTimeoutMs = 5 * 60 * 1_000;

/** Languages Chrome can transcribe on a computer, named the way their speakers do. */
export const spokenLanguages = [
  { code: "en-US", name: "English" },
  { code: "vi-VN", name: "Tiếng Việt" },
  { code: "zh-CN", name: "中文（简体）" },
  { code: "zh-TW", name: "中文（繁體）" },
  { code: "ja-JP", name: "日本語" },
  { code: "ko-KR", name: "한국어" },
  { code: "th-TH", name: "ไทย" },
  { code: "id-ID", name: "Bahasa Indonesia" },
  { code: "hi-IN", name: "हिन्दी" },
  { code: "de-DE", name: "Deutsch" },
  { code: "fr-FR", name: "Français" },
  { code: "es-ES", name: "Español" },
  { code: "it-IT", name: "Italiano" },
  { code: "pt-BR", name: "Português (Brasil)" },
  { code: "pl-PL", name: "Polski" },
  { code: "ru-RU", name: "Русский" },
  { code: "tr-TR", name: "Türkçe" }
] as const;

/** Recognition that works on this computer, or null when this browser only has one that does not. */
export function findOnDeviceRecognizer(): SpeechRecognizerConstructor | null {
  const scope = globalThis as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const candidate = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
  if (typeof candidate !== "function") return null;

  const recognizer = candidate as SpeechRecognizerConstructor;
  if (typeof recognizer.available !== "function" || typeof recognizer.install !== "function") return null;
  // Older browsers send the sound to a server and ignore a setting they do not know. Never use those.
  if (!("processLocally" in new recognizer())) return null;
  return recognizer;
}

export async function readLanguageAvailability(
  recognizer: SpeechRecognizerConstructor,
  language: string
): Promise<LanguageAvailability> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<LanguageAvailability>((resolve) => {
    timer = setTimeout(() => resolve("unavailable"), availabilityTimeoutMs);
  });
  try {
    return await Promise.race([recognizer.available({ langs: [language], processLocally: true }), tooLate]);
  } catch {
    return "unavailable";
  } finally {
    clearTimeout(timer);
  }
}

export type LanguageDownload = "ready" | "failed" | "timed-out";

/** Downloads a language. Call it straight from a click: Chrome refuses it otherwise. */
export function downloadLanguage(recognizer: SpeechRecognizerConstructor, language: string): Promise<LanguageDownload> {
  let hasFailed = false;
  recognizer.install({ langs: [language], processLocally: true }).then(
    (isInstalled) => {
      hasFailed = !isInstalled;
    },
    () => {
      hasFailed = true;
    }
  );
  return waitForLanguage(recognizer, language, () => hasFailed);
}

/** Waits for a download that is already going on. */
export async function waitForLanguage(
  recognizer: SpeechRecognizerConstructor,
  language: string,
  hasFailed: () => boolean = () => false
): Promise<LanguageDownload> {
  // Browsers built from Chromium that cannot download the language never answer, so ask instead of
  // waiting for the answer, and stop asking at some point.
  const endsAt = Date.now() + downloadTimeoutMs;
  while (Date.now() < endsAt) {
    if ((await readLanguageAvailability(recognizer, language)) === "available") return "ready";
    if (hasFailed()) return "failed";
    await new Promise((resolve) => setTimeout(resolve, downloadPollMs));
  }
  return "timed-out";
}

/** The first language somebody reads that is offered, else English, else the first one there is. */
export function pickSpokenLanguage(preferred: readonly string[], offered: readonly string[]): string | null {
  for (const wanted of preferred) {
    const match = offered.find((code) => code.toLowerCase() === wanted.toLowerCase());
    if (match) return match;

    const base = languageBase(wanted);
    const sibling = offered.find((code) => languageBase(code) === base);
    if (sibling) return sibling;
  }
  return offered.find((code) => code === "en-US") ?? offered[0] ?? null;
}

/** "de" for de-AT. Chinese keeps its script, because the two are written differently. */
function languageBase(code: string): string {
  const { language, script } = new Intl.Locale(code).maximize();
  if (language === "zh") return `${language}-${script}`;
  return language;
}
