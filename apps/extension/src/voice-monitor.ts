import {
  voiceMonitorMessageSchema,
  voiceMonitorPortName,
  type VoiceLine,
  type VoiceMonitorMessage,
  type VoiceStatus
} from "@jittle-lamp/shared";

const reconnectDelayMs = 1_000;

export const voiceOffStatus: VoiceStatus = {
  type: "status",
  microphone: "off",
  transcript: "off",
  language: null,
  message: null
};

/** The recorder's side: tells everybody who watches what the microphone hears. */
export class VoiceMonitor {
  private readonly ports = new Set<chrome.runtime.Port>();
  private status = voiceOffStatus;
  private sessionId: string | null = null;
  private lines: VoiceLine[] = [];
  private interim = "";

  accept(port: chrome.runtime.Port): void {
    if (port.name !== voiceMonitorPortName) return;

    this.ports.add(port);
    port.onDisconnect.addListener(() => this.ports.delete(port));
    port.postMessage(this.status);
    if (this.sessionId === null) return;
    port.postMessage({ type: "lines", sessionId: this.sessionId, lines: this.lines } satisfies VoiceMonitorMessage);
    if (this.interim) port.postMessage({ type: "heard", lines: [], interim: this.interim } satisfies VoiceMonitorMessage);
  }

  begin(sessionId: string): void {
    this.sessionId = sessionId;
    this.lines = [];
    this.interim = "";
    this.send({ type: "lines", sessionId, lines: [] });
  }

  showStatus(status: VoiceStatus): void {
    this.status = status;
    this.send(status);
  }

  hear(lines: VoiceLine[], interim: string): void {
    if (lines.length === 0 && interim === this.interim) return;
    this.lines.push(...lines);
    this.interim = interim;
    this.send({ type: "heard", lines, interim });
  }

  replace(lines: VoiceLine[], interim: string): void {
    this.lines = [...lines];
    this.interim = interim;
    if (this.sessionId !== null) {
      this.send({ type: "lines", sessionId: this.sessionId, lines: this.lines });
    }
    this.send({ type: "heard", lines: [], interim });
  }

  showLevel(level: number, elapsedMs: number): void {
    this.send({ type: "level", level, elapsedMs });
  }

  /** The recording is over. Closing the ports says so to everybody at once. */
  end(): void {
    this.status = voiceOffStatus;
    this.interim = "";
    for (const port of this.ports) port.disconnect();
    this.ports.clear();
  }

  private send(message: VoiceMonitorMessage): void {
    for (const port of this.ports) port.postMessage(message);
  }
}

type VoiceMonitorHandlers = Readonly<{
  onMessage: (message: VoiceMonitorMessage) => void;
  /** Nothing records any more, or not yet. */
  onClosed: () => void;
}>;

/** The watching side. Keeps looking for a recorder about once a second until it is closed. */
export class VoiceMonitorClient {
  private port: chrome.runtime.Port | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private isOpen = false;

  constructor(private readonly handlers: VoiceMonitorHandlers) {}

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.connect();
  }

  close(): void {
    this.isOpen = false;
    clearTimeout(this.retryTimer);
    this.port?.disconnect();
    this.port = null;
  }

  private connect(): void {
    try {
      const port = chrome.runtime.connect({ name: voiceMonitorPortName });
      this.port = port;
      port.onMessage.addListener((raw: unknown) => {
        const message = voiceMonitorMessageSchema.safeParse(raw);
        if (message.success && this.port === port) this.handlers.onMessage(message.data);
      });
      port.onDisconnect.addListener(() => {
        // Reading it tells Chrome that nobody listening is expected.
        void chrome.runtime.lastError;
        if (this.port !== port) return;
        this.port = null;
        this.handlers.onClosed();
        this.retryTimer = setTimeout(() => this.connect(), reconnectDelayMs);
      });
    } catch {
      // The extension was updated and this page still runs the old one. It cannot connect again.
      this.isOpen = false;
    }
  }
}
