import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { LockKeyhole } from "lucide-react";

import { api, type ArtifactReadUrl } from "../api";
import { BrandMark, Wordmark } from "../components/brand";
import { Button } from "../components/ui/button";
import { Field } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { readStartSeconds } from "../evidence-rows";
import { EvidenceViewerContent } from "../evidence-viewer-content";
import {
  formatEvidenceDocumentTitle,
  nameArchiveAfterEvidence,
  resumeVideoFromUrl
} from "../evidence-viewer-helpers";
import { type RemoteEvidenceData, useUnlockPublicEvidence } from "../queries";

/**
 * A public share link: anyone with the password watches the recording and its timeline,
 * without signing in. Comments, tags and downloads stay with the organisation.
 */
function readUnlockError(error: Error | null): string | undefined {
  // Nothing has failed yet.
  if (!error) return undefined;
  return error.message || "Unable to open this evidence.";
}

export function PublicSharedEvidence({ slug }: { slug: string }): React.JSX.Element {
  const unlock = useUnlockPublicEvidence(slug);
  const [password, setPassword] = useState("");

  if (unlock.data) {
    return <PublicEvidenceViewer slug={slug} password={password} loaded={unlock.data} />;
  }

  const submit = (): void => {
    if (!password || unlock.isPending) return;
    unlock.mutate(password);
  };

  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden bg-background p-6">
      <div aria-hidden className="pointer-events-none absolute inset-0 grid-backdrop opacity-40" />
      <section className="relative w-full max-w-md animate-rise rounded-md border border-border-strong bg-card/90 p-7 shadow-pop backdrop-blur">
        <Wordmark className="mb-6" />
        <div className="mb-1 flex items-center gap-2">
          <LockKeyhole className="size-5 text-primary" aria-hidden />
          <h1 className="font-display text-xl font-bold">Password protected evidence</h1>
        </div>
        <p className="mb-6 text-base text-muted-foreground">
          Enter the password from the person who shared this link.
        </p>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field label="Password" error={readUnlockError(unlock.error)}>
            <Input
              autoFocus
              type="password"
              autoComplete="off"
              value={password}
              disabled={unlock.isPending}
              onChange={(event) => setPassword(event.currentTarget.value)}
            />
          </Field>
          <Button type="submit" className="w-full" disabled={!password || unlock.isPending}>
            {unlock.isPending ? "Opening…" : "View evidence"}
          </Button>
        </form>
      </section>
    </main>
  );
}

function PublicEvidenceViewer(props: {
  slug: string;
  password: string;
  loaded: RemoteEvidenceData;
}): React.JSX.Element {
  const { slug, password, loaded } = props;
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const latestVideoUrlRef = useRef<ArtifactReadUrl>(loaded.videoReadUrl);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = formatEvidenceDocumentTitle(loaded.evidence.title || loaded.session.archive.name);
    return () => {
      document.title = previousTitle;
    };
  }, [loaded]);

  // Signed links expire; the same password fetches fresh ones before they do.
  useEffect(() => {
    let cancelled = false;
    const renew = async (): Promise<void> => {
      try {
        const playback = await api.unlockPublicShareLink(slug, password);
        const videoReadUrl = playback.readUrls.find((readUrl) => readUrl.artifactId === loaded.videoArtifact.id);
        if (cancelled || !videoReadUrl) return;
        latestVideoUrlRef.current = videoReadUrl;
      } catch {
        // Non-fatal; the next attempt or a video error will recover.
      }
    };
    const delay = Math.max(30_000, loaded.videoReadUrl.renewAfterMs);
    const timer = window.setInterval(() => void renew(), delay);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [slug, password, loaded]);

  const fetchVideoBytes = async (): Promise<Uint8Array | null> => {
    try {
      const response = await fetch(latestVideoUrlRef.current.url);
      if (!response.ok) throw new Error(`Failed to fetch recording (${response.status}).`);
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      return null;
    }
  };

  const viewerArchive = nameArchiveAfterEvidence(loaded.session.archive, loaded.evidence.title);

  return (
    <EvidenceViewerContent
      key={loaded.evidenceId}
      loadedArchive={viewerArchive}
      loadedTimeline={loaded.session.timeline}
      loadedMergeGroups={loaded.session.mergeGroups}
      videoSrc={loaded.session.videoUrl}
      recordingBytesInitial={loaded.session.recordingBytes}
      canDownloadZip={false}
      linkUrl={`${window.location.origin}/share/${encodeURIComponent(slug)}`}
      startAtSeconds={readStartSeconds(searchParams)}
      headerLeading={
        <Link to="/" aria-label="Go to Jittle Lamp" className="shrink-0 rounded-md">
          <BrandMark className="size-7" />
        </Link>
      }
      fetchVideoBytes={fetchVideoBytes}
      onVideoError={(videoEl) => resumeVideoFromUrl(videoEl, latestVideoUrlRef.current.url)}
      onClose={() => navigate("/")}
      viewerMode="page"
    />
  );
}
