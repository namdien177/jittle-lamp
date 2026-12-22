import React, { useEffect, useMemo, useRef, useState } from "react";
import { FileArchive, UploadCloud } from "lucide-react";

import { createWebPlaybackAdapter, createWebStorageAdapter } from "../adapters";
import { PublicTopbar } from "../components/public-topbar";
import { buttonVariants } from "../components/ui/button";
import { cn } from "../lib/cn";
import { EvidenceViewerContent } from "../evidence-viewer-content";
import type { LoadedSession } from "../loader";
import { useWebFileAdapter } from "../web-adapter";

type Phase =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; error: string }
  | { kind: "viewing"; loaded: LoadedSession };

export function QuickViewPage(): React.JSX.Element {
  const storageAdapter = useMemo(() => createWebStorageAdapter(), []);
  const playbackAdapter = useMemo(() => createWebPlaybackAdapter(), []);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const previousVideoUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previousVideoUrlRef.current) {
        playbackAdapter.releaseSource?.({
          videoPath: previousVideoUrlRef.current,
        });
      }
    };
  }, [playbackAdapter]);

  const handleFile = async (file: File): Promise<void> => {
    setPhase({ kind: "loading" });
    try {
      const loaded = await storageAdapter.loadFromZipFile?.(file);
      if (!loaded) throw new Error("Web ZIP storage adapter is unavailable.");
      if (previousVideoUrlRef.current) {
        playbackAdapter.releaseSource?.({
          videoPath: previousVideoUrlRef.current,
        });
      }
      previousVideoUrlRef.current = loaded.videoUrl;
      playbackAdapter.loadSource({
        videoPath: loaded.videoUrl,
        mimeType: "video/webm",
      });
      setPhase({ kind: "viewing", loaded });
    } catch (err) {
      setPhase({
        kind: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const fileAdapter = useWebFileAdapter({
    disabled: phase.kind === "loading",
    onFile: handleFile,
  });

  const closeViewer = (): void => {
    if (previousVideoUrlRef.current) {
      playbackAdapter.releaseSource?.({
        videoPath: previousVideoUrlRef.current,
      });
      previousVideoUrlRef.current = null;
    }
    setPhase({ kind: "idle" });
  };

  if (phase.kind === "viewing") {
    const fetchVideoBytes = async (): Promise<Uint8Array | null> => {
      if (phase.loaded.recordingBytes.length > 0)
        return phase.loaded.recordingBytes;
      try {
        const response = await fetch(phase.loaded.videoUrl);
        if (!response.ok)
          throw new Error(`Failed to fetch recording (${response.status}).`);
        return new Uint8Array(await response.arrayBuffer());
      } catch {
        return null;
      }
    };
    return (
      <EvidenceViewerContent
        key={phase.loaded.archive.sessionId}
        loadedArchive={phase.loaded.archive}
        loadedTimeline={phase.loaded.timeline}
        loadedMergeGroups={phase.loaded.mergeGroups}
        videoSrc={phase.loaded.videoUrl}
        recordingBytesInitial={phase.loaded.recordingBytes}
        viewerMode="page"
        closeLabel="Close this recording"
        fetchVideoBytes={fetchVideoBytes}
        onVideoError={() => undefined}
        onClose={closeViewer}
      />
    );
  }

  const isLoading = phase.kind === "loading";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <PublicTopbar />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-4 py-12 sm:px-6">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-semibold tracking-tight">Open a recording from your computer</h1>
          <p className="mx-auto mt-3 max-w-md text-base text-muted-foreground">
            It plays in this browser. Nothing is uploaded.
          </p>
        </div>

        <div
          role="button"
          tabIndex={0}
          data-dragover={fileAdapter.isDragOver ? "true" : "false"}
          onDragOver={fileAdapter.onDragOver}
          onDragLeave={fileAdapter.onDragLeave}
          onDrop={fileAdapter.onDrop}
          onClick={fileAdapter.openDialog}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") fileAdapter.openDialog();
          }}
          className={cn(
            "group relative flex min-h-80 w-full cursor-pointer flex-col items-center justify-center gap-5 rounded-xl border-2 border-dashed border-border bg-card px-6 py-16 text-center transition-colors outline-none",
            "hover:border-primary hover:bg-primary/[0.05] focus-visible:border-primary",
            "data-[dragover=true]:border-primary data-[dragover=true]:bg-primary/[0.08]",
          )}
        >
          <span className="flex size-12 items-center justify-center rounded-md bg-muted text-muted-foreground transition-colors group-data-[dragover=true]:text-primary [&_svg]:size-6">
            {isLoading ? (
              <FileArchive aria-hidden className="animate-pulse" />
            ) : (
              <UploadCloud aria-hidden />
            )}
          </span>
          <div className="space-y-1">
            <p className="text-lg font-medium text-foreground">
              {isLoading
                ? "Opening the recording…"
                : "Drop the ZIP here"}
            </p>
            <p className="text-base text-muted-foreground">
              {isLoading
                ? "This can take a moment for large recordings."
                : "or choose it from your files"}
            </p>
          </div>
          {phase.kind === "error" ? (
            <p className="max-w-md break-words text-base text-destructive">
              {phase.error}
            </p>
          ) : null}
          {!isLoading ? (
            <span
              className={cn(
                buttonVariants({ variant: "default", size: "sm" }),
                "pointer-events-none",
              )}
            >
              Choose a file
            </span>
          ) : null}
          <input
            type="file"
            accept=".zip"
            className="hidden"
            ref={fileAdapter.inputRef}
            onChange={fileAdapter.onInputChange}
          />
        </div>

        <p className="mt-4 text-center text-sm text-muted-foreground">
          The ZIP must hold session.archive.json and the recording, as Jittle Lamp exports it.
        </p>
      </main>
    </div>
  );
}
