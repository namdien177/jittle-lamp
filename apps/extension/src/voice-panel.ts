import {
  formatRowTime,
  resolveTinyAsrOption,
  type PopupVoiceState,
  type VoiceLine,
  type VoiceMonitorMessage,
  type VoiceStatus
} from "@jittle-lamp/shared";
import { ArrowDown, createElement, Mic, MicOff } from "lucide";

import { LevelMeter, levelMeterStyles } from "./level-meter";
import { addPageStyles, pageElement, setText } from "./page-elements";
import { requestRecorder } from "./recorder-requests";
import { VoiceMonitorClient, voiceOffStatus } from "./voice-monitor";

const stateLabel = pageElement("state-label");
const stateElement = pageElement("state");
const time = pageElement("time");
const muteButton = pageElement<HTMLButtonElement>("mute");
const note = pageElement("note");
const scroller = pageElement("scroller");
const lineList = pageElement("lines");
const interimLine = pageElement("interim");
const interimText = pageElement("interim-text");
const empty = pageElement("empty");
const emptyText = pageElement("empty-text");
const emptySetup = pageElement<HTMLButtonElement>("empty-setup");
const latestButton = pageElement<HTMLButtonElement>("latest");
const opensCheckbox = pageElement<HTMLInputElement>("opens");
const setupButton = pageElement<HTMLButtonElement>("setup");

// Close enough to the end to count as reading along.
const nearEndPixels = 32;

let status: VoiceStatus = voiceOffStatus;
// Only a running recording reports its loudness, so the first report says that one is running.
let isRecording = false;
let sessionId: string | null = null;
let voice: PopupVoiceState | null = null;
let isFollowing = true;
let isChanging = false;
let problem: string | null = null;

addPageStyles(levelMeterStyles);
const meter = new LevelMeter(pageElement("level"), 48);
latestButton.append(createElement(ArrowDown), "Latest words");

const monitor = new VoiceMonitorClient({
  onMessage: receive,
  onClosed: () => {
    if (isRecording) void readVoice();
    isRecording = false;
    status = voiceOffStatus;
    showInterim("");
    meter.rest();
    render();
  }
});

muteButton.addEventListener("click", () => {
  const isOn = status.microphone === "on" || status.microphone === "paused";
  void change({ type: isOn ? "jl/popup-turn-off-voice" : "jl/popup-turn-on-voice" });
});
for (const button of [setupButton, emptySetup]) {
  button.addEventListener("click", () => void change({ type: "jl/popup-open-voice-setup" }));
}
opensCheckbox.addEventListener("change", () => {
  void change({ type: "jl/popup-save-opens-transcript", opensTranscript: opensCheckbox.checked });
});
scroller.addEventListener("scroll", () => {
  isFollowing = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < nearEndPixels;
  latestButton.hidden = isFollowing;
});
latestButton.addEventListener("click", () => {
  isFollowing = true;
  scrollToEnd();
  scroller.focus({ preventScroll: true });
});
// The voice setup changes the choices in a window of its own.
window.addEventListener("focus", () => void readVoice());

function receive(message: VoiceMonitorMessage): void {
  switch (message.type) {
    case "level":
      if (!isRecording) startShowing();
      setText(time, formatRowTime(message.elapsedMs));
      if (status.microphone === "on") meter.push(message.level);
      return;
    case "status":
      status = message;
      if (message.microphone !== "on") meter.rest();
      if (message.microphone === "on") problem = null;
      void readVoice();
      render();
      return;
    case "lines":
      // A finished recording keeps its words here until the next one starts; also replace cleanly
      // if live language auto-detection replayed the opening lines.
      if (message.sessionId !== sessionId || shouldReplaceLines(message.lines)) {
        lineList.replaceChildren();
      }
      sessionId = message.sessionId;
      addLines(message.lines.slice(lineList.childElementCount));
      render();
      return;
    case "heard":
      showInterim(message.interim);
      addLines(message.lines, "true");
      render();
  }
}

function startShowing(): void {
  isRecording = true;
  render();
}

function shouldReplaceLines(nextLines: readonly VoiceLine[]): boolean {
  const existingCount = lineList.childElementCount;
  if (existingCount === 0) return false;
  if (nextLines.length < existingCount) return true;
  for (let i = 0; i < existingCount; i += 1) {
    const textCell = lineList.children[i]?.lastElementChild?.textContent ?? "";
    if (textCell !== nextLines[i]?.text) return true;
  }
  return false;
}

function addLines(lines: readonly VoiceLine[], isNew = "false"): void {
  for (const line of lines) {
    const element = document.createElement("li");
    element.className = "line";
    element.dataset.new = isNew;
    const at = document.createElement("span");
    at.textContent = formatRowTime(line.startMs);
    const text = document.createElement("span");
    text.textContent = line.text;
    element.append(at, text);
    lineList.append(element);
  }
  if (isFollowing) scrollToEnd();
}

function showInterim(text: string): void {
  interimText.textContent = text;
  interimLine.hidden = text === "";
}

function scrollToEnd(): void {
  scroller.scrollTop = scroller.scrollHeight;
}

function render(): void {
  const { label, look } = describeState();
  setText(stateLabel, label);
  stateElement.dataset.look = look;
  document.body.dataset.look = look;
  time.hidden = !isRecording;

  const isOn = look === "on" || look === "paused";
  muteButton.hidden = !isRecording;
  muteButton.disabled = isChanging;
  const muteLabel = describeMute(look, isOn);
  if (muteButton.textContent !== muteLabel) muteButton.replaceChildren(createElement(isOn ? MicOff : Mic), muteLabel);

  const hasWords = lineList.childElementCount > 0 || !interimLine.hidden;
  empty.hidden = hasWords;
  const explanation = describeEmpty();
  setText(emptyText, explanation.text);
  emptySetup.hidden = !explanation.needsSetup;

  const warning = findWarning(hasWords);
  note.hidden = warning === null || !isRecording;
  setText(note, warning ?? "");
}

/** What goes above the words. Without any words, the empty panel says why there is no transcript. */
function findWarning(hasWords: boolean): string | null {
  if (problem) return problem;
  const isAboutMicrophone = status.microphone === "failed" || status.transcript === "on";
  if (hasWords || isAboutMicrophone) return status.message;
  return null;
}

function describeState(): { label: string; look: string } {
  if (!isRecording) return { label: "Not recording", look: "idle" };
  switch (status.microphone) {
    case "on":
      return { label: "Recording", look: "on" };
    case "muted":
      return { label: "Muted", look: "muted" };
    case "paused":
      return { label: "Paused", look: "paused" };
    case "failed":
      return { label: "No microphone", look: "failed" };
    case "off":
      return { label: "Voice is off", look: "off" };
  }
}

function describeMute(look: string, isOn: boolean): string {
  if (isOn) return "Mute";
  if (look === "muted") return "Unmute";
  if (look === "failed") return "Try again";
  return "Turn on voice";
}

function describeEmpty(): { text: string; needsSetup: boolean } {
  if (!isRecording) return { text: "Start a recording with Voice turned on. What you say shows up here.", needsSetup: voice?.enabled !== true };
  if (status.microphone === "off") return { text: "This recording has no voice yet.", needsSetup: false };
  if (status.microphone === "failed") return { text: "Your words show up here once the microphone works.", needsSetup: true };
  if (status.transcript === "on") return { text: "Listening. Say what you see.", needsSetup: false };
  return { text: status.message ?? "Your voice is recorded without a transcript.", needsSetup: status.message !== null };
}

async function readVoice(): Promise<void> {
  try {
    showVoice((await requestRecorder({ type: "jl/popup-get-state" })).state.voice);
  } catch {
    // The service worker is starting. The next status asks again.
  }
}

async function change(request: Parameters<typeof requestRecorder>[0]): Promise<void> {
  if (isChanging) return;
  isChanging = true;
  problem = null;
  render();
  try {
    const response = await requestRecorder(request);
    showVoice(response.state.voice);
    if (!response.ok) problem = response.error ?? "That did not work. Try again.";
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    isChanging = false;
    render();
  }
}

function describeConfiguredLanguage(code: string | null): string {
  if (code === null) return "No transcript";
  return resolveTinyAsrOption(code)?.name ?? code;
}

function showVoice(next: PopupVoiceState): void {
  voice = next;
  opensCheckbox.checked = next.opensTranscript;
  setupButton.title = `Change microphone or language (currently: ${describeConfiguredLanguage(next.language)})`;
  render();
}

render();
void readVoice();
monitor.open();
