import {
  resolveTinyAsrOption,
  TINYASR_LANGUAGE_OPTIONS,
  voiceSettingsSchema,
  type VoiceLine,
  type VoiceSettings
} from "@jittle-lamp/shared";
import { Check, createElement } from "lucide";

import { LevelMeter, levelMeterStyles } from "./level-meter";
import { createSilentAudioContext, LevelReader } from "./level-reader";
import { closeMicrophone, describeMicrophoneError, requestMicrophone } from "./microphone";
import { addPageStyles, pageElement, setText } from "./page-elements";
import { requestRecorder } from "./recorder-requests";
import {
  downloadLanguage,
  findOnDeviceRecognizer,
  pickSpokenLanguage,
  readLanguageAvailability,
  spokenLanguages,
  waitForLanguage,
  type LanguageDownload
} from "./speech-recognition";
import { SpeechTranscriber } from "./speech-transcriber";
import {
  canUseTinyAsrInExtension,
  downloadTinyAsrLanguage,
  isTinyAsrLanguageReady,
  TinyAsrLiveTranscriber,
  type LiveTranscriber
} from "./tinyasr-transcriber";

type LanguageState = "checking" | "none" | "needs-download" | "downloading" | "ready" | "failed" | "timed-out";
type Note = { text: string; tone?: "good" | "warn" | "bad" };

const noTranscript = "";
const readEveryMs = 50;
const speakingLevel = 25;

const microphoneStep = pageElement("microphone-step");
const microphoneNote = pageElement("microphone-note");
const allowButton = pageElement<HTMLButtonElement>("allow");
const settingsButton = pageElement<HTMLButtonElement>("open-settings");
const microphonePart = pageElement("microphone");
const microphoneSelect = pageElement<HTMLSelectElement>("microphones");
const languageStep = pageElement("language-step");
const languageSelect = pageElement<HTMLSelectElement>("languages");
const languageNote = pageElement("language-note");
const progress = pageElement("progress");
const progressFill = progress.querySelector("span");
const downloadButton = pageElement<HTMLButtonElement>("download");
const tryStep = pageElement("try-step");
const stage = pageElement("stage");
const invitation = pageElement("invitation");
const said = pageElement("said");
const interim = pageElement("interim");
const doneNote = pageElement("done-note");
const doneButton = pageElement<HTMLButtonElement>("done");

const useTinyAsr = canUseTinyAsrInExtension();
const recognizer = useTinyAsr ? null : findOnDeviceRecognizer();
let settings: VoiceSettings = voiceSettingsSchema.parse({});
let permission: PermissionState = "prompt";
let microphone: MediaStream | null = null;
let microphoneProblem: string | null = null;
let isAsking = false;
let language: string | null = null;
let languageState: LanguageState = "checking";
let downloadPercent: number | null = null;
let downloadDetail: string | null = null;
let downloadError: string | null = null;
let hasTried = false;
let transcriptProblem: string | null = null;
let saveProblem: string | null = null;

addPageStyles(levelMeterStyles);
const meter = new LevelMeter(pageElement("level"), 56);
const audio = createSilentAudioContext();
const levelReader = new LevelReader(audio);
let source: MediaStreamAudioSourceNode | null = null;
let readings: number[] = [];

function appendLines(lines: readonly VoiceLine[]): void {
  for (const line of lines) {
    const element = document.createElement("span");
    element.textContent = `${line.text} `;
    said.append(element);
  }
}

function createSetupTranscriber(): LiveTranscriber {
  const onHeard = (lines: VoiceLine[], words: string): void => {
    appendLines(lines);
    interim.textContent = words;
    if (lines.length > 0) hasTried = true;
    invitation.hidden = said.childElementCount > 0 || words !== "";
    stage.scrollTop = stage.scrollHeight;
    render();
  };
  const onReplace = (lines: VoiceLine[], words: string): void => {
    said.replaceChildren();
    appendLines(lines);
    interim.textContent = words;
    if (lines.length > 0) hasTried = true;
    invitation.hidden = said.childElementCount > 0 || words !== "";
    stage.scrollTop = stage.scrollHeight;
    render();
  };
  const onState = ({ transcript, message }: { transcript: string; message: string | null }): void => {
    transcriptProblem = transcript === "unavailable" ? message : null;
    render();
  };

  if (useTinyAsr) {
    return new TinyAsrLiveTranscriber({
      sessionId: "voice-setup",
      elapsedMs: () => Math.round(performance.now()),
      onHeard,
      onReplace,
      onState
    });
  }

  const speech = new SpeechTranscriber({
    recognizer,
    sessionId: "voice-setup",
    elapsedMs: () => Math.round(performance.now()),
    onHeard,
    onState
  });
  return {
    get lines() {
      return speech.lines;
    },
    get model() {
      return null;
    },
    get resolvedLanguage() {
      return null;
    },
    listen: (input) => speech.listen(input),
    rest: () => speech.rest(),
    finish: () => speech.finish()
  };
}

const transcriber = createSetupTranscriber();

allowButton.addEventListener("click", () => void openMicrophone());
settingsButton.addEventListener("click", () => {
  const site = encodeURIComponent(chrome.runtime.getURL("").replace(/\/$/, ""));
  void chrome.tabs.create({ url: `chrome://settings/content/siteDetails?site=${site}` });
});
microphoneSelect.addEventListener("change", () => {
  settings = { ...settings, microphoneId: microphoneSelect.value || null };
  void openMicrophone();
});
languageSelect.addEventListener("change", () => {
  said.replaceChildren();
  interim.textContent = "";
  invitation.hidden = false;
  hasTried = false;
  void chooseLanguage(languageSelect.value || null);
});
downloadButton.addEventListener("click", () => {
  if (!language) return;
  if (useTinyAsr) {
    void followTinyAsrDownload(language);
  } else if (recognizer) {
    void followChromeDownload(language, downloadLanguage(recognizer, language));
  }
});
doneButton.addEventListener("click", () => void save());
navigator.mediaDevices.addEventListener("devicechange", () => void showMicrophones());

async function start(): Promise<void> {
  const status = await navigator.permissions.query({ name: "microphone" });
  permission = status.state;
  status.addEventListener("change", () => {
    permission = status.state;
    render();
    // Allowed from Chrome's settings instead of from here.
    if (permission === "granted" && !microphone) void openMicrophone();
  });
  render();

  try {
    const { voice } = (await requestRecorder({ type: "jl/popup-get-state" })).state;
    settings = voiceSettingsSchema.parse(voice);
  } catch {
    // Without the saved choices the setup starts from the beginning.
  }
  if (permission === "granted") void openMicrophone();
  await showLanguages();
}

async function openMicrophone(): Promise<void> {
  const hadFocus = document.activeElement === allowButton;
  isAsking = true;
  microphoneProblem = null;
  render();
  try {
    const opened = await requestMicrophone(settings.microphoneId);
    if (microphone) closeMicrophone(microphone);
    microphone = opened;
    listenTo(opened);
    await showMicrophones();
  } catch (error) {
    microphoneProblem = describeMicrophoneProblem(error);
  } finally {
    isAsking = false;
    permission = (await navigator.permissions.query({ name: "microphone" })).state;
    render();
  }
  if (hadFocus && microphone) languageSelect.focus();
}

function describeMicrophoneProblem(error: unknown): string {
  if (!(error instanceof DOMException) || error.name !== "NotAllowedError") {
    return `${describeMicrophoneError(error)} Check it and try again.`;
  }
  if (error.message.includes("system")) {
    return "Your computer does not let Chrome use the microphone. Allow it in the computer's privacy settings, then try again.";
  }
  return "Chrome closed the question without an answer. Try again and press Allow.";
}

function listenTo(stream: MediaStream): void {
  source?.disconnect();
  source = audio.createMediaStreamSource(stream);
  source.connect(levelReader.node);
  void audio.resume();
  stream.getAudioTracks()[0]?.addEventListener("ended", () => {
    if (microphone !== stream) return;
    microphone = null;
    meter.rest();
    microphoneProblem = "The microphone was disconnected. Plug it in or use another one.";
    render();
  });
}

setInterval(() => {
  if (!microphone) return;
  readings.push(levelReader.read());
  if (readings.length < 2) return;
  const level = Math.max(...readings);
  readings = [];
  meter.push(level);
  stage.dataset.hearing = String(level >= speakingLevel && languageState === "ready");
}, readEveryMs);

async function showMicrophones(): Promise<void> {
  if (!microphone) return;
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "audioinput");
  const isSystemChoice = (device: MediaDeviceInfo): boolean =>
    device.deviceId === "default" || device.deviceId === "communications";
  const options = [
    new Option(devices.find((device) => device.deviceId === "default")?.label || "Default microphone", ""),
    ...devices
      .filter((device) => !isSystemChoice(device))
      .map((device) => new Option(device.label || "Microphone", device.deviceId))
  ];
  microphoneSelect.replaceChildren(...options);
  microphoneSelect.value = settings.microphoneId ?? "";
  // The microphone chosen last time is not plugged in.
  if (microphoneSelect.selectedIndex < 0) microphoneSelect.value = "";
}

async function showLanguages(): Promise<void> {
  languageSelect.replaceChildren(new Option("Checking available speech models…", noTranscript));
  languageSelect.disabled = true;

  const offered = useTinyAsr
    ? TINYASR_LANGUAGE_OPTIONS.map(({ code, name }) => ({ code, name }))
    : await findChromeOfferedLanguages();
  languageSelect.replaceChildren(
    ...offered.map(({ code, name }) => new Option(name, code)),
    new Option("No transcript", noTranscript)
  );
  languageSelect.disabled = offered.length === 0;

  const code = pickFirstLanguage(offered.map((entry) => entry.code));
  languageSelect.value = code ?? noTranscript;
  await chooseLanguage(code);
}

function pickFirstLanguage(offered: readonly string[]): string | null {
  // Voice is only on once the setup was finished, so no language was a choice then.
  if (settings.enabled && settings.language === null) return null;
  if (settings.language !== null && offered.includes(settings.language)) {
    return settings.language;
  }
  // Auto-detect is the best default for TinyASR: it handles English, Vietnamese, and 15+ languages
  // without forcing users to lock a single language up front, and can be changed anytime in Voice setup.
  if (useTinyAsr && offered.includes("auto")) return "auto";
  if (settings.language === null) return pickSpokenLanguage(navigator.languages, offered);
  return pickSpokenLanguage([settings.language, ...navigator.languages], offered);
}

async function findChromeOfferedLanguages(): Promise<Array<(typeof spokenLanguages)[number]>> {
  if (!recognizer) return [];
  const availabilities = await Promise.all(spokenLanguages.map(({ code }) => readLanguageAvailability(recognizer, code)));
  return spokenLanguages.filter((_, index) => availabilities[index] !== "unavailable");
}

async function chooseLanguage(code: string | null): Promise<void> {
  language = code;
  downloadPercent = null;
  downloadDetail = null;
  downloadError = null;
  if (!code || (!useTinyAsr && !recognizer)) {
    showLanguageState("none");
    return;
  }

  showLanguageState("checking");
  if (useTinyAsr) {
    const cached = await isTinyAsrLanguageReady(code);
    if (language !== code) return;
    showLanguageState(cached ? "ready" : "needs-download");
    return;
  }

  const availability = await readLanguageAvailability(recognizer!, code);
  if (language !== code) return;
  if (availability === "available") {
    showLanguageState("ready");
    return;
  }
  if (availability === "downloading") {
    await followChromeDownload(code, waitForLanguage(recognizer!, code));
    return;
  }
  showLanguageState("needs-download");
}

async function followTinyAsrDownload(code: string): Promise<void> {
  const hadFocus = document.activeElement === downloadButton;
  downloadPercent = 0;
  downloadDetail = "Downloading TinyASR model…";
  downloadError = null;
  showLanguageState("downloading");
  if (hadFocus) languageSelect.focus();
  try {
    await downloadTinyAsrLanguage(code, {
      onProgress: (percent, detail) => {
        if (language !== code) return;
        downloadPercent = percent;
        downloadDetail = detail;
        renderLanguage();
      }
    });
    if (language === code) {
      downloadPercent = null;
      downloadDetail = null;
      showLanguageState("ready");
    }
  } catch (error) {
    if (language === code) {
      downloadPercent = null;
      downloadDetail = null;
      downloadError = error instanceof Error ? error.message : "Could not download the TinyASR model.";
      showLanguageState("failed");
    }
  }
}

async function followChromeDownload(code: string, download: Promise<LanguageDownload>): Promise<void> {
  const hadFocus = document.activeElement === downloadButton;
  showLanguageState("downloading");
  if (hadFocus) languageSelect.focus();
  const result = await download;
  if (language === code) showLanguageState(result);
}

function showLanguageState(state: LanguageState): void {
  languageState = state;
  transcriptProblem = null;
  render();
}

function render(): void {
  renderMicrophone();
  renderLanguage();
  renderTry();

  const problem = saveProblem ?? findMissingStep();
  doneButton.disabled = findMissingStep() !== null;
  setText(doneNote, problem ?? "");
  doneNote.dataset.tone = saveProblem ? "bad" : "";
}

function renderMicrophone(): void {
  const isBlocked = permission === "denied";
  const isOpen = microphone !== null;
  showNote(microphoneNote, describeMicrophone());
  allowButton.hidden = isOpen || isBlocked;
  allowButton.disabled = isAsking;
  setText(allowButton, microphoneProblem ? "Try again" : "Allow microphone");
  settingsButton.hidden = !isBlocked;
  microphonePart.hidden = !isOpen;
  setDone(microphoneStep, isOpen, "1");
}

function describeMicrophone(): Note {
  if (permission === "denied") {
    return {
      text: "The microphone is blocked. Open Chrome's settings, set Microphone to Allow, then come back here.",
      tone: "warn"
    };
  }
  if (microphoneProblem) return { text: microphoneProblem, tone: "bad" };
  if (microphone) return { text: "Say something. The bars move when it hears you." };
  if (isAsking) {
    return {
      text: 'Press Allow in Chrome\'s question. Pick "Allow while visiting the site" so you are asked only once.'
    };
  }
  return {
    text: 'Chrome will ask you once. Pick "Allow while visiting the site", because "Allow this time" ends when you close this window.'
  };
}

function renderLanguage(): void {
  languageStep.inert = microphone === null;
  showNote(languageNote, describeLanguage());
  progress.hidden = languageState !== "downloading";
  if (progressFill) {
    if (downloadPercent !== null) {
      progress.dataset.determinate = "true";
      progressFill.style.width = `${Math.max(4, Math.min(100, downloadPercent))}%`;
    } else {
      delete progress.dataset.determinate;
      progressFill.style.width = "";
    }
  }
  downloadButton.hidden = !["needs-download", "failed", "timed-out"].includes(languageState);
  const sizeHint = useTinyAsr ? tinyAsrSizeHint() : "";
  setText(
    downloadButton,
    languageState === "needs-download" ? `Download ${languageName()}${sizeHint}` : "Try again"
  );
  setDone(languageStep, microphone !== null && isLanguageSettled(), "2");
}

function describeLanguage(): Note {
  switch (languageState) {
    case "checking":
      return { text: "Checking…" };
    case "none":
      if (languageSelect.disabled) {
        return {
          text: "This browser cannot turn speech into text. Your voice is still recorded; you can transcribe it in the web viewer.",
          tone: "warn"
        };
      }
      return {
        text: "Your voice is recorded without a live draft. You can transcribe it later with TinyASR or your organisation's OpenAI key."
      };
    case "needs-download":
      return {
        text: useTinyAsr
          ? "Downloads the on-device TinyASR model once (no audio leaves your computer). You can change this anytime from Voice setup in the transcript panel."
          : "Chrome needs to download this language first."
      };
    case "downloading":
      if (downloadDetail) {
        return {
          text: downloadPercent !== null ? `${downloadDetail} (${downloadPercent}%)` : downloadDetail
        };
      }
      return { text: "Downloading. This happens once and can take a few moments." };
    case "ready":
      return {
        text: useTinyAsr
          ? "Ready on this computer (TinyASR on-device). You can change this anytime from Voice setup in the transcript panel."
          : "Ready to use on this computer."
      };
    case "failed":
      return {
        text: downloadError
          ? `${downloadError} Try again, or choose "No transcript".`
          : 'The download did not work. Try again, or choose "No transcript".',
        tone: "bad"
      };
    case "timed-out":
      return {
        text: 'The download did not finish in 5 minutes. Try again, or choose "No transcript".',
        tone: "bad"
      };
  }
}

function renderTry(): void {
  tryStep.inert = microphone === null || !isLanguageSettled();
  setText(invitation, describeTry());
  const track = microphone?.getAudioTracks()[0];
  if (track && languageState === "ready") transcriber.listen({ track, language });
  if (!track || languageState !== "ready") transcriber.rest();
  setDone(tryStep, hasTried, "3");
}

function describeTry(): string {
  if (transcriptProblem) return transcriptProblem;
  if (languageState === "none") {
    return "There is nothing to read without a transcript. If the bars above move, your voice is recorded.";
  }
  return 'Say what you would say about a bug, like "I press Save and nothing happens." Your words show up here.';
}

function isLanguageSettled(): boolean {
  return languageState === "ready" || languageState === "none";
}

function findMissingStep(): string | null {
  if (!microphone) return "Allow the microphone to go on.";
  if (languageState === "checking") return "";
  if (languageState === "downloading") return "Waiting for the download.";
  if (!isLanguageSettled()) return 'Download the language, or choose "No transcript".';
  return null;
}

function languageName(): string {
  if (useTinyAsr) return resolveTinyAsrOption(language)?.name ?? "";
  return spokenLanguages.find((entry) => entry.code === language)?.name ?? "";
}

function tinyAsrSizeHint(): string {
  const option = resolveTinyAsrOption(language);
  return option ? ` (~${option.approxMb} MB)` : "";
}

function setDone(step: HTMLElement, isDone: boolean, number: string): void {
  if (step.dataset.done === String(isDone)) return;
  step.dataset.done = String(isDone);
  step.querySelector(".step-mark > span")?.replaceChildren(isDone ? createElement(Check) : number);
}

function showNote(element: HTMLElement, note: Note): void {
  setText(element, note.text);
  element.dataset.tone = note.tone ?? "";
}

async function save(): Promise<void> {
  doneButton.disabled = true;
  try {
    const response = await requestRecorder({
      type: "jl/popup-save-voice-settings",
      settings: { ...settings, language, enabled: true }
    });
    if (!response.ok) throw new Error(response.error ?? "The settings were not saved.");
    await closeWindow();
  } catch (error) {
    saveProblem = error instanceof Error ? error.message : String(error);
    render();
  }
}

async function closeWindow(): Promise<void> {
  transcriber.rest();
  if (microphone) closeMicrophone(microphone);
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id !== undefined) await chrome.tabs.remove(tab.id);
}

render();
void start();
