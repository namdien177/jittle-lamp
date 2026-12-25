import React from "react";
import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";

import { api } from "../api";
import { StatusScreen } from "../components/status-screen";
import { EvidenceViewerContent } from "../evidence-viewer-content";
import { loadPlaybackSession } from "../queries";

// The player Slack shows in an evidence's details pane (backend services/slack-unfurls.ts).
// Slack loads this page in a frame without the Jittle Lamp session: the signed ?token= names the
// Slack viewer, and the backend checks that viewer's own access before it returns playback links.

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : "The recording could not be loaded.");

async function loadSlackPlayer(token: string, signal: AbortSignal) {
  const playback = await api.loadSlackPlayerPlayback(token, signal);
  return loadPlaybackSession({ playback, reloadPlayback: () => api.loadSlackPlayerPlayback(token), shareSlug: null, orgId: playback.evidence.orgId, signal });
}
type SlackPlayerData = Awaited<ReturnType<typeof loadSlackPlayer>>;

// Copy and download read the recording again; failures leave those actions unavailable.
async function fetchRecordingBytes(player: SlackPlayerData): Promise<Uint8Array | null> {
  try {
    const response = await fetch(player.videoReadUrl.url);
    // Expired link or storage error.
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

function SlackPlayer(props: { token: string }): React.JSX.Element {
  const player = useQuery({
    queryKey: ["slack-player", props.token],
    queryFn: ({ signal }) => loadSlackPlayer(props.token, signal),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY
  });

  // Playback links and the recording are still loading.
  if (player.isPending) return <StatusScreen loading title="Loading evidence" detail="Fetching the recording…" />;
  // Expired or tampered link, access removed, or the recording is not ready.
  if (player.isError) return <StatusScreen tone="error" title="Unable to play evidence" detail={errorMessage(player.error)} />;

  const loaded = player.data;
  return (
    <EvidenceViewerContent
      key={loaded.evidence.id}
      loadedArchive={loaded.session.archive}
      loadedTimeline={loaded.session.timeline}
      loadedMergeGroups={loaded.session.mergeGroups}
      videoSrc={loaded.session.videoUrl}
      recordingBytesInitial={loaded.session.recordingBytes}
      fetchVideoBytes={() => fetchRecordingBytes(loaded)}
      loadVoice={loaded.session.loadVoice}
      onVideoError={() => undefined}
      // Slack owns the pane; there is nothing to close inside it.
      onClose={() => undefined}
      viewerMode="page"
      embedded
    />
  );
}

export function SlackEmbedPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  // Opened without the link Slack builds for each viewer.
  if (!token) return <StatusScreen tone="error" title="Missing player link" detail="Open this evidence from its preview in Slack." />;
  return <SlackPlayer token={token} />;
}
