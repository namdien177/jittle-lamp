// Stands in for Chrome's on-device speech recognition, which the browsers used for tests cannot
// download. It behaves like Chrome 159: phrases arrive word by word, then once more as a final
// result with its time in the session. The test put into __said what it hears: one list of phrases
// for each time somebody starts to talk, because a mute or a pause ends a session.
class FakeSpeechRecognition extends EventTarget {
  static available({ processLocally }) {
    return Promise.resolve(processLocally ? "available" : "unavailable");
  }

  static install() {
    return Promise.resolve(true);
  }

  lang = "";
  continuous = false;
  interimResults = false;
  processLocally = false;
  unspokenPunctuation = false;
  #timers = [];
  static #sessions = 0;

  start(track) {
    if (!this.processLocally) throw new Error("The voice must stay on this computer.");
    if (track?.kind !== "audio" || track.readyState !== "live") throw new DOMException("No live audio track", "InvalidStateError");
    this.#emit("start");
    this.#emit("audiostart");
    const phrases = globalThis.__said[FakeSpeechRecognition.#sessions] ?? [];
    FakeSpeechRecognition.#sessions += 1;
    for (const [index, phrase] of phrases.entries()) {
      const words = phrase.text.split(" ");
      const wordMs = ((phrase.endSeconds - phrase.startSeconds) * 1000) / words.length;
      words.forEach((_, word) => {
        this.#later(phrase.startSeconds * 1000 + wordMs * (word + 1), () => this.#hear(index, words.slice(0, word + 1).join(" "), null));
      });
      this.#later(phrase.endSeconds * 1000 + 250, () => this.#hear(index, phrase.text, phrase));
    }
  }

  stop() {
    this.#end();
  }

  abort() {
    this.#end();
  }

  #end() {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
    setTimeout(() => this.#emit("end"));
  }

  #later(delayMs, run) {
    this.#timers.push(setTimeout(run, delayMs));
  }

  #hear(index, transcript, final) {
    const result = Object.assign([{ transcript, confidence: 1 }], {
      isFinal: final !== null,
      speechStartTime: final?.startSeconds ?? 0,
      speechEndTime: final?.endSeconds ?? 0
    });
    const results = [];
    results[index] = result;
    this.#emit("result", { resultIndex: index, results });
  }

  #emit(type, detail = {}) {
    const event = Object.assign(new Event(type), detail);
    this.dispatchEvent(event);
    this[`on${type}`]?.(event);
  }
}

globalThis.SpeechRecognition = FakeSpeechRecognition;
globalThis.webkitSpeechRecognition = FakeSpeechRecognition;
