import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Cpu, Loader2, Sparkles, Square } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import type {
  ArchiveVoice,
  EvidenceVoiceTranscriptionState,
  TinyAsrContextBias,
  VoiceTranscriptionLanguageMode
} from "@jittle-lamp/shared";
import type { LoadVoice } from "@jittle-lamp/viewer-react";

import { api, type FetchToken } from "../api";
import { transcribeVoiceWithTinyAsr, type LocalTinyAsrProgress } from "./local-tinyasr";

export type CloudVoiceContext = {
  evidenceId: string;
  orgId: string;
  getToken: FetchToken;
  /** Re-fetches the latest `session.archive.json` voice section from S3 after server AI finishes. */
  reloadVoice: () => Promise<ArchiveVoice | null>;
};

export type TranscriptEnhancementBarProps = {
  sessionId: string;
  voice: ArchiveVoice;
  videoDurationMs: number;
  loadVoice: LoadVoice | null;
  contextBias?: TinyAsrContextBias | null;
  cloud?: CloudVoiceContext | null;
  onVoiceUpdated: (nextVoice: ArchiveVoice) => void;
  onNotify: (text: string, tone: "success" | "error") => void;
};

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: VoiceTranscriptionLanguageMode; label: string }> = [
  { value: "en-vi", label: "EN + VI" },
  { value: "auto", label: "Auto" },
  { value: "vi", label: "Tiếng Việt" },
  { value: "en", label: "English" }
];

function describeTranscriptOrigin(voice: ArchiveVoice): string {
  if (voice.source === "server-ai") {
    return voice.model ? `OpenAI · ${voice.model.replace(/^openai\//, "")}` : "OpenAI AI";
  }
  if (voice.source === "browser-tinyasr") {
    const tag = voice.model?.replace(/^tinyasr\//, "");
    return tag ? `On-device · TinyASR (${tag})` : "On-device · TinyASR";
  }
  if (voice.source === "browser-whisper") {
    return "On-device · Whisper Small";
  }
  if (voice.lines.length === 0) return "No transcript yet";
  if (voice.model?.startsWith("tinyasr/")) {
    return `Live · TinyASR (${voice.model.replace(/^tinyasr\//, "")})`;
  }
  return "Live browser draft";
}

function isJobActive(state: EvidenceVoiceTranscriptionState | undefined): boolean {
  const status = state?.latestJob?.status;
  return status === "queued" || status === "running";
}

export function TranscriptEnhancementBar(props: TranscriptEnhancementBarProps): React.JSX.Element {
  const { sessionId, voice, videoDurationMs, loadVoice, contextBias, cloud, onVoiceUpdated, onNotify } = props;
  const queryClient = useQueryClient();
  const [languageMode, setLanguageMode] = useState<VoiceTranscriptionLanguageMode>("en-vi");
  const [localProgress, setLocalProgress] = useState<LocalTinyAsrProgress | null>(null);
  const [localBusy, setLocalBusy] = useState(false);
  const [serverTriggering, setServerTriggering] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const syncedJobIdRef = useRef<string | null>(null);
  const onVoiceUpdatedRef = useRef(onVoiceUpdated);
  onVoiceUpdatedRef.current = onVoiceUpdated;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const cloudRef = useRef(cloud);
  cloudRef.current = cloud;

  const serverQuery = useQuery({
    queryKey: ["evidence-voice-transcription", cloud?.evidenceId, cloud?.orgId],
    queryFn: () => api.getEvidenceVoiceTranscription(cloud!.getToken, cloud!.evidenceId, cloud!.orgId),
    enabled: Boolean(cloud),
    retry: false,
    refetchInterval: (query) => (isJobActive(query.state.data) ? 2_500 : false)
  });

  const serverState = serverQuery.data;
  const latestJob = serverState?.latestJob ?? null;
  const serverRunning = serverTriggering || isJobActive(serverState);

  // When a server-side OpenAI job transitions to succeeded, pull the rewritten archive voice live.
  useEffect(() => {
    if (!cloudRef.current || !latestJob || latestJob.status !== "succeeded") return;
    if (syncedJobIdRef.current === latestJob.id) return;
    // Skip redundant fetch if the archive already carries this model + newer timestamp.
    if (
      voice.source === "server-ai" &&
      voice.transcribedAt &&
      latestJob.finishedAt &&
      Date.parse(voice.transcribedAt) >= latestJob.finishedAt - 2_000
    ) {
      syncedJobIdRef.current = latestJob.id;
      return;
    }
    syncedJobIdRef.current = latestJob.id;
    let cancelled = false;
    void cloudRef.current
      .reloadVoice()
      .then((fresh) => {
        if (cancelled || !fresh) return;
        onVoiceUpdatedRef.current(fresh);
        onNotifyRef.current(
          `Transcript updated with ${latestJob.resolvedModel?.replace(/^openai\//, "") ?? "OpenAI"}`,
          "success"
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [latestJob, voice.source, voice.transcribedAt]);

  // Cancel in-flight local transcription on unmount.
  useEffect(() => () => abortRef.current?.abort(), []);

  const maxServerMs = (serverState?.maxAutoDurationSeconds ?? 300) * 1_000;
  const effectiveDurationMs = Math.max(voice.durationMs, videoDurationMs);
  const underServerDurationLimit = effectiveDurationMs < maxServerMs;
  const canRunServerAi = Boolean(
    cloud &&
      serverState?.serverEnabled &&
      serverState.accountConfigured &&
      serverState.canTrigger &&
      underServerDurationLimit
  );

  const runServerAi = async (): Promise<void> => {
    if (!cloud || serverRunning || localBusy) return;
    setErrorMessage(null);
    setServerTriggering(true);
    try {
      const job = await api.triggerEvidenceVoiceTranscription(
        cloud.getToken,
        cloud.evidenceId,
        { languageMode },
        cloud.orgId
      );
      syncedJobIdRef.current = null;
      await queryClient.invalidateQueries({
        queryKey: ["evidence-voice-transcription", cloud.evidenceId, cloud.orgId]
      });
      onNotify(`Queued OpenAI transcription (${job.requestedModel})`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not start server transcription.";
      setErrorMessage(message);
      onNotify(message, "error");
    } finally {
      setServerTriggering(false);
    }
  };

  const runLocalTinyAsr = async (): Promise<void> => {
    if (!loadVoice || localBusy || serverRunning) return;
    setErrorMessage(null);
    setLocalBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const bytes = await loadVoice();
      if (!bytes || bytes.byteLength === 0) {
        throw new Error("Could not load the voice audio file.");
      }
      const result = await transcribeVoiceWithTinyAsr({
        voiceBytes: bytes,
        sessionId,
        voice,
        languageMode,
        context: contextBias ?? null,
        signal: controller.signal,
        onProgress: setLocalProgress
      });

      const nextVoice: ArchiveVoice = {
        ...voice,
        language: result.language || voice.language,
        lines: result.lines,
        source: "browser-tinyasr",
        model: result.model,
        transcribedAt: new Date().toISOString()
      };
      onVoiceUpdated(nextVoice);

      // Persist back to the recording on the server when the viewer is signed in with edit rights.
      if (cloud && serverState?.canTrigger) {
        try {
          await api.saveBrowserVoiceTranscript(
            cloud.getToken,
            cloud.evidenceId,
            {
              lines: result.lines,
              language: result.language,
              model: result.model
            },
            cloud.orgId
          );
          onNotify(`Transcribed with TinyASR (${result.model.replace(/^tinyasr\//, "")}) and saved`, "success");
        } catch {
          onNotify(
            `Transcribed locally with TinyASR (${result.model.replace(/^tinyasr\//, "")}); could not save to server`,
            "error"
          );
        }
      } else {
        onNotify(`Transcribed on this device with TinyASR (${result.model.replace(/^tinyasr\//, "")})`, "success");
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        onNotify("On-device transcription cancelled", "success");
      } else {
        const message = error instanceof Error ? error.message : "On-device TinyASR failed.";
        setErrorMessage(message);
        onNotify(message, "error");
      }
    } finally {
      abortRef.current = null;
      setLocalBusy(false);
      setLocalProgress(null);
    }
  };

  const cancelLocal = (): void => {
    abortRef.current?.abort();
  };

  return (
    <div data-testid="voice-enhancement-bar">
      <div className="jl-vm-transcript-banner-row">
        <div className="jl-vm-transcript-banner-meta">
          {serverRunning ? (
            <>
              <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
              <span className="jl-vm-transcript-banner-status">
                Transcribing with OpenAI
                {latestJob?.requestedModel && latestJob.requestedModel !== "auto"
                  ? ` (${latestJob.requestedModel.replace(/^openai\//, "")})`
                  : " (auto)"}
                …
              </span>
            </>
          ) : (
            <span className="jl-vm-transcript-banner-status">{describeTranscriptOrigin(voice)}</span>
          )}
        </div>

        <div className="jl-vm-transcript-banner-actions">
          <select
            aria-label="Transcription language"
            value={languageMode}
            disabled={localBusy || serverRunning}
            onChange={(event) => setLanguageMode(event.target.value as VoiceTranscriptionLanguageMode)}
            className="jl-vm-transcript-select"
          >
            {LANGUAGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          {localBusy ? (
            <button type="button" onClick={cancelLocal} className="jl-vm-transcript-btn">
              <Square size={12} aria-hidden />
              Stop
            </button>
          ) : loadVoice ? (
            <button
              type="button"
              disabled={serverRunning}
              onClick={() => void runLocalTinyAsr()}
              title="Run embedded TinyASR locally in this browser (~35 MB cached model, WASM)"
              className="jl-vm-transcript-btn"
            >
              <Cpu size={13} aria-hidden />
              TinyASR
            </button>
          ) : null}

          {canRunServerAi ? (
            <button
              type="button"
              disabled={serverRunning || localBusy}
              onClick={() => void runServerAi()}
              title="Re-transcribe on the server with your organisation's OpenAI BYOK key"
              className="jl-vm-transcript-btn jl-vm-transcript-btn-primary"
            >
              <Sparkles size={13} aria-hidden />
              OpenAI AI
            </button>
          ) : null}
        </div>
      </div>

      {localBusy && localProgress ? (
        <div className="jl-vm-transcript-progress" role="status" aria-live="polite">
          <div className="jl-vm-transcript-progress-row">
            <span className="truncate">{localProgress.detail}</span>
            {localProgress.percent !== null ? <span className="jl-vm-num">{localProgress.percent}%</span> : null}
          </div>
          <div className="jl-vm-transcript-progress-track">
            <div className="jl-vm-transcript-progress-fill" style={{ width: `${localProgress.percent ?? 28}%` }} />
          </div>
        </div>
      ) : null}

      {!localBusy && !serverRunning && latestJob?.status === "skipped" && latestJob.errorCode === "OVER_DURATION_LIMIT" ? (
        <p className="jl-vm-transcript-note">
          Server auto-AI skips recordings 5 min or longer. Use TinyASR to transcribe locally.
        </p>
      ) : null}

      {!localBusy && !serverRunning && !errorMessage && latestJob?.status === "failed" && latestJob.errorMessage ? (
        <p className="jl-vm-transcript-error" role="status">
          OpenAI transcription failed: {latestJob.errorMessage}
        </p>
      ) : null}

      {errorMessage ? (
        <p className="jl-vm-transcript-error" role="status">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
