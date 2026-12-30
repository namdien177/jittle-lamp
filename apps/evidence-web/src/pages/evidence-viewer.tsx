import { useQuery } from "@tanstack/react-query";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { parseSessionArchiveJson, type ArchiveVoice } from "@jittle-lamp/shared";

import {
  buildTargetEvidenceLlmPrompt,
  cacheAiAccessTokenSecret,
  clearCachedInactiveAiAccessTokenSecrets,
  readCachedActivePermanentAiAccessTokenSecret,
  readVisibleActivePermanentAiDebugTokenSecret
} from "../ai-prompt";
import { useAuth } from "../auth";
import { api, type ApiEvidenceSummary, type ApiOrganization, type ArtifactReadUrl, type FetchToken } from "../api";
import { Button } from "../components/ui/button";
import { StatusScreen } from "../components/status-screen";
import { RequireAuth } from "../components/workspace/require-auth";
import { readStartSeconds } from "../evidence-rows";
import { EvidenceViewerContent } from "../evidence-viewer-content";
import {
  formatEvidenceDocumentTitle,
  nameArchiveAfterEvidence,
  resumeVideoFromUrl
} from "../evidence-viewer-helpers";
import {
  useAccountProfile,
  useAiAccessTokens,
  useCreateAiAccessToken,
  usePublicShareLink,
  useRemoteEvidence,
  useShareLinkResolution,
  type RemoteEvidenceData
} from "../queries";
import { findNeighbours, readLibraryState } from "../library/library-model";
import { RecordingOrganisationDialog, RenameRecordingDialog } from "../library/recording-dialogs";
import { ShareDialog } from "../share-dialog";
import { useToast } from "../toast";
import { copyToClipboard } from "../utils";
import { useEvidenceDiscussion } from "../use-evidence-discussion";
import { PublicSharedEvidence } from "./public-shared-evidence";

const permanentAiTokenLabel = "AI evidence debugger";

function RestrictedShareScreen({ orgName }: { orgName: string }): React.JSX.Element {
  const navigate = useNavigate();
  return (
    <StatusScreen
      title="This recording is not open to you"
      detail={
        <>
          Only members of <strong className="font-medium text-foreground">{orgName}</strong> can watch it. Ask one of its owners to invite you, then reload this page.
        </>
      }
    >
      <Button
        onClick={() => {
          const here = window.location.pathname + window.location.search;
          navigate(`/join?redirect=${encodeURIComponent(here)}`);
        }}
      >
        I have a code
      </Button>
    </StatusScreen>
  );
}

function useRenewArtifactUrls(input: {
  enabled: boolean;
  loaded: RemoteEvidenceData | null;
  getToken: FetchToken;
  onRenewed: (urls: { videoReadUrl: ArtifactReadUrl; archiveReadUrl: ArtifactReadUrl }) => void;
}): void {
  const { enabled, loaded, getToken, onRenewed } = input;
  const onRenewedRef = useRef(onRenewed);
  onRenewedRef.current = onRenewed;

  useEffect(() => {
    if (!enabled || !loaded) return;
    let cancelled = false;
    const renew = async (): Promise<void> => {
      try {
        const [videoReadUrl, archiveReadUrl] = await Promise.all([
          api.createArtifactReadUrl(getToken, loaded.evidenceId, loaded.videoArtifact.id, loaded.orgId),
          api.createArtifactReadUrl(getToken, loaded.evidenceId, loaded.archiveArtifact.id, loaded.orgId)
        ]);
        if (cancelled) return;
        onRenewedRef.current({ videoReadUrl, archiveReadUrl });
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
  }, [enabled, loaded, getToken]);
}

function RemoteEvidenceLoader(props: {
  evidenceId: string;
  orgId?: string | undefined;
  startAtSeconds: number | null;
}): React.JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const auth = useAuth();
  const toast = useToast();
  const query = useRemoteEvidence({
    remoteEvidenceId: props.evidenceId,
    ...(props.orgId !== undefined ? { orgId: props.orgId } : {})
  });
  const accountQuery = useAccountProfile();
  const aiTokensQuery = useAiAccessTokens(false);
  // The video goes first; comments, tags and who recorded it follow.
  const [isDiscussionEnabled, setDiscussionEnabled] = useState(false);
  const [dialog, setDialog] = useState<"share" | "rename" | "copy" | "transfer" | null>(null);

  const stableGetToken: FetchToken = useRef(() => auth.getToken()).current;
  const latestUrlsRef = useRef<{ videoReadUrl: ArtifactReadUrl; archiveReadUrl: ArtifactReadUrl } | null>(null);
  const loaded: RemoteEvidenceData | null = query.data?.kind === "loaded" ? query.data.data : null;
  const infoQuery = useQuery({
    queryKey: ["evidence-info", loaded?.evidenceId, loaded?.orgId],
    queryFn: () => api.loadEvidence(stableGetToken, loaded!.evidenceId, loaded?.orgId),
    enabled: isDiscussionEnabled && Boolean(loaded),
  });
  const discussion = useEvidenceDiscussion(loaded, isDiscussionEnabled);
  const createAiToken = useCreateAiAccessToken();

  if (loaded) {
    latestUrlsRef.current = { videoReadUrl: loaded.videoReadUrl, archiveReadUrl: loaded.archiveReadUrl };
  }

  useEffect(() => {
    if (!loaded) return;
    const previousTitle = document.title;
    document.title = formatEvidenceDocumentTitle(loaded.evidence.title || loaded.session.archive.name);
    return () => {
      document.title = previousTitle;
    };
  }, [loaded]);

  useRenewArtifactUrls({
    enabled: Boolean(loaded && auth.isSignedIn),
    loaded,
    getToken: stableGetToken,
    onRenewed: (urls) => {
      latestUrlsRef.current = urls;
    }
  });

  const cloudVoice = useMemo(() => {
    if (!loaded) return null;
    return {
      evidenceId: loaded.evidenceId,
      orgId: loaded.evidence.orgId,
      getToken: stableGetToken,
      reloadVoice: async (): Promise<ArchiveVoice | null> => {
        const signed = await api.createArtifactReadUrl(
          stableGetToken,
          loaded.evidenceId,
          loaded.archiveArtifact.id,
          loaded.evidence.orgId
        );
        const response = await fetch(signed.url, { cache: "no-store" });
        if (!response.ok) return null;
        return parseSessionArchiveJson(await response.text()).voice ?? null;
      }
    };
  }, [loaded, stableGetToken]);

  if (auth.isLoaded && !auth.isSignedIn) {
    return <StatusScreen title="Sign in required" detail="Sign in to view this evidence." />;
  }
  if (query.isPending || !auth.isLoaded) {
    return (
      <StatusScreen
        loading
        title="Opening the recording"
        detail="Fetching evidence artifacts…"
      />
    );
  }
  if (query.isError) {
    return (
      <StatusScreen
        tone="error"
        title="Unable to load evidence"
        detail={query.error instanceof Error ? query.error.message : "Unknown error"}
      />
    );
  }
  if (query.data?.kind === "restricted") {
    return <RestrictedShareScreen orgName={query.data.orgName} />;
  }
  if (!loaded) return <StatusScreen loading title="Opening the recording" />;

  const currentUserId = accountQuery.data?.localUserId ?? accountQuery.data?.userId ?? null;
  const membership = accountQuery.data?.organizations.find((org) => org.id === loaded.evidence.orgId);
  const isCreator = currentUserId !== null && loaded.evidence.createdBy === currentUserId;
  const canRenameEvidence =
    isCreator || membership?.role === "owner" || membership?.role === "admin" || membership?.role === "moderator";
  const title = loaded.evidence.title || loaded.session.archive.name;
  const closeDialog = (): void => setDialog(null);
  const library = readLibraryState(location.state);
  const neighbours = findNeighbours(library?.recordingIds ?? [], loaded.evidenceId);
  // Takes this one's place in the history, so Back still leads to the list.
  const openNeighbour = (id: string | null): (() => void) | null => {
    if (id === null) return null;
    return () => void navigate(`/evidence/${encodeURIComponent(id)}`, { replace: true, state: location.state });
  };
  const close = (): void => {
    if (library) void navigate(-1);
    else void navigate("/evidence");
  };

  const fetchVideoBytes = async (): Promise<Uint8Array | null> => {
    let url = latestUrlsRef.current?.videoReadUrl.url ?? loaded.videoReadUrl.url;
    if (loaded.recordingArtifact.id !== loaded.videoArtifact.id) {
      try {
        url = (
          await api.createArtifactReadUrl(
            stableGetToken,
            loaded.evidenceId,
            loaded.recordingArtifact.id,
            loaded.orgId
          )
        ).url;
      } catch {
        return null;
      }
    }
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Failed to fetch recording (${response.status}).`);
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      return null;
    }
  };

  const handleVideoError = (videoEl: HTMLVideoElement): void => {
    const latest = latestUrlsRef.current;
    if (!latest) return;
    resumeVideoFromUrl(videoEl, latest.videoReadUrl.url);
  };

  const copyLlmPrompt = async (): Promise<void> => {
    if (createAiToken.isPending) return;
    try {
      const tokenResult = await aiTokensQuery.refetch();
      const accessTokens = tokenResult.data?.accessTokens ?? [];
      clearCachedInactiveAiAccessTokenSecrets(accessTokens);
      let token =
        readVisibleActivePermanentAiDebugTokenSecret(accessTokens) ??
        readCachedActivePermanentAiAccessTokenSecret(accessTokens);

      if (!token) {
        const payload = await createAiToken.mutateAsync({
          label: permanentAiTokenLabel,
          access: "debug",
          permanent: true
        });
        token = payload.accessToken.token ?? payload.token;
        cacheAiAccessTokenSecret(payload.accessToken.id, payload.token);
      }

      await copyToClipboard(
        buildTargetEvidenceLlmPrompt({
          token,
          evidenceId: loaded.evidenceId,
          evidenceUrl: `${window.location.origin}/evidence/${encodeURIComponent(loaded.evidenceId)}`,
          title: loaded.evidence.title || loaded.session.archive.name,
          ...(loaded.orgId ? { orgId: loaded.orgId } : {})
        })
      );
      toast.success("LLM prompt copied", "Paste it into your AI chat to investigate this evidence.");
    } catch (error) {
      toast.error(
        "Unable to copy LLM prompt",
        error instanceof Error ? error.message : undefined,
      );
    }
  };

  const viewerArchive = nameArchiveAfterEvidence(loaded.session.archive, loaded.evidence.title);
  const linkSearch = new URLSearchParams({ orgId: loaded.evidence.orgId });
  const linkUrl = `${window.location.origin}/evidence/${encodeURIComponent(loaded.evidenceId)}?${linkSearch.toString()}`;

  return (
    <>
      <EvidenceViewerContent
        // A recording can be uploaded again under the same id: its files are then other ones.
        key={loaded.recordingArtifact.id}
        loadedArchive={viewerArchive}
        loadedTimeline={loaded.session.timeline}
        loadedMergeGroups={loaded.session.mergeGroups}
        videoSrc={loaded.session.videoUrl}
        recordingBytesInitial={loaded.session.recordingBytes}
        fetchVideoBytes={fetchVideoBytes}
        loadVoice={loaded.session.loadVoice}
        cloudVoice={cloudVoice}
        onVideoError={handleVideoError}
        onClose={close}
        closeLabel="Back to recordings"
        viewerMode="page"
        linkUrl={linkUrl}
        startAtSeconds={props.startAtSeconds}
        onVideoReady={() => setDiscussionEnabled(true)}
        onTabOpen={(tab) => {
          // A recording whose video never loads still has its comments.
          if (tab === "comments" || tab === "info") setDiscussionEnabled(true);
        }}
        recordedBy={infoQuery.data?.evidence.createdByProfile ?? loaded.evidence.createdByProfile ?? null}
        discussion={discussion}
        actions={{
          ...(neighbours ? { neighbours: { onPrevious: openNeighbour(neighbours.previousId), onNext: openNeighbour(neighbours.nextId) } } : {}),
          ...(membership ? { onShare: () => setDialog("share") } : {}),
          ...(canRenameEvidence ? { onRename: () => setDialog("rename") } : {}),
          onCopyEvidence: () => setDialog("copy"),
          onCopyLlmPrompt: () => void copyLlmPrompt(),
          copyingLlmPrompt: createAiToken.isPending || aiTokensQuery.isFetching,
          ...(isCreator ? { onTransferEvidence: () => setDialog("transfer") } : {})
        }}
      />
      {dialog === "share" ? <ShareDialog evidence={loaded.evidence} onClose={closeDialog} /> : null}
      {dialog === "copy" || dialog === "transfer" ? (
        <RecordingOrganisationDialog
          recording={loaded.evidence}
          action={dialog}
          organizations={accountQuery.data?.organizations ?? []}
          onClose={closeDialog}
        />
      ) : null}
      {dialog === "rename" ? <RenameRecordingDialog recording={{ id: loaded.evidenceId, title }} onClose={closeDialog} /> : null}
    </>
  );
}

export function SharedEvidencePage(): React.JSX.Element {
  const { shareToken } = useParams();
  if (!shareToken) return <StatusScreen tone="error" title="This link is not complete" />;
  return <SharedEvidenceGate shareToken={shareToken} />;
}

function SharedEvidenceGate({ shareToken }: { shareToken: string }): React.JSX.Element {
  const publicLink = usePublicShareLink(shareToken);
  if (publicLink.isPending) {
    return <StatusScreen loading title="Opening the recording" detail="Checking the share link…" />;
  }
  // A public link opens with its password, without signing in.
  if (publicLink.data) {
    return <PublicSharedEvidence slug={shareToken} />;
  }
  // Any other link is internal: members sign in and it resolves inside their organisation.
  return (
    <RequireAuth>
      <SharedEvidenceRedirect shareToken={shareToken} />
    </RequireAuth>
  );
}

function SharedEvidenceRedirect({ shareToken }: { shareToken: string }): React.JSX.Element {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const startAtSeconds = readStartSeconds(searchParams);
  const query = useShareLinkResolution(shareToken);

  useEffect(() => {
    if (query.data?.shareLink.access !== "granted") return;
    const evidencePath = `/evidence/${encodeURIComponent(query.data.shareLink.evidenceId)}`;
    const search = new URLSearchParams({ orgId: query.data.shareLink.orgId });
    // A link to a moment still opens at that moment.
    if (startAtSeconds !== null) search.set("t", String(startAtSeconds));
    navigate(`${evidencePath}?${search.toString()}`, { replace: true });
  }, [navigate, query.data, startAtSeconds]);

  if (query.isPending) {
    return <StatusScreen loading title="Opening the recording" detail="Checking share access..." />;
  }
  if (query.isError) {
    return (
      <StatusScreen
        tone="error"
        title="This link does not open"
        detail={query.error instanceof Error ? query.error.message : "Unknown error"}
      />
    );
  }
  if (query.data?.shareLink.access === "denied") {
    return <RestrictedShareScreen orgName={query.data.organization.name} />;
  }

  return <StatusScreen loading title="Opening the recording" />;
}

export function CloudEvidencePage(): React.JSX.Element {
  const { evidenceId } = useParams();
  const [searchParams] = useSearchParams();
  if (!evidenceId) return <StatusScreen tone="error" title="This link is not complete" />;
  return (
    <RemoteEvidenceLoader
      // Each recording starts afresh: its video goes first again, and no dialog stays open.
      key={evidenceId}
      evidenceId={evidenceId}
      orgId={searchParams.get("orgId") ?? undefined}
      startAtSeconds={readStartSeconds(searchParams)}
    />
  );
}

/**
 * The shared viewer on one cloud evidence, embedded in another page (the test run detail). The
 * host controls the step filter; video URLs are renewed like on the evidence page. With
 * `paneContainer` the stream renders into the host's drawer and its Info tab carries `infoPanel`
 * plus the discussion and tags, which load once `discussionEnabled` (the drawer is open).
 */
export function EmbeddedEvidenceViewer(props: {
  evidenceId: string;
  activeStepId: string | null;
  onActiveStepIdChange: (stepId: string | null) => void;
  stepOffsetsMs?: Readonly<Record<string, number>>;
  onPlayingStepIdChange?: (stepId: string | null) => void;
  actionsContainer?: HTMLElement | null;
  paneContainer?: HTMLElement | null;
  infoPanel?: React.ReactNode;
  discussionEnabled?: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const auth = useAuth();
  const query = useRemoteEvidence({ remoteEvidenceId: props.evidenceId });
  const stableGetToken: FetchToken = useRef(() => auth.getToken()).current;
  const latestUrlsRef = useRef<{ videoReadUrl: ArtifactReadUrl; archiveReadUrl: ArtifactReadUrl } | null>(null);
  const loaded: RemoteEvidenceData | null = query.data?.kind === "loaded" ? query.data.data : null;
  if (loaded && !latestUrlsRef.current) latestUrlsRef.current = { videoReadUrl: loaded.videoReadUrl, archiveReadUrl: loaded.archiveReadUrl };
  const isDiscussionEnabled = props.discussionEnabled === true;
  const discussion = useEvidenceDiscussion(loaded, isDiscussionEnabled);

  useRenewArtifactUrls({
    enabled: Boolean(loaded && auth.isSignedIn),
    loaded,
    getToken: stableGetToken,
    onRenewed: (urls) => {
      latestUrlsRef.current = urls;
    }
  });

  if (query.isPending) return <StatusScreen loading title="Opening the recording" detail="Fetching the run recording…" />;
  if (query.isError) {
    return <StatusScreen tone="error" title="Unable to load evidence" detail={query.error instanceof Error ? query.error.message : "Unknown error"} />;
  }
  if (query.data?.kind === "restricted") return <RestrictedShareScreen orgName={query.data.orgName} />;
  if (!loaded) return <StatusScreen loading title="Opening the recording" />;

  const fetchVideoBytes = async (): Promise<Uint8Array | null> => {
    try {
      const url = loaded.recordingArtifact.id === loaded.videoArtifact.id
        ? latestUrlsRef.current?.videoReadUrl.url ?? loaded.videoReadUrl.url
        : (await api.createArtifactReadUrl(stableGetToken, loaded.evidenceId, loaded.recordingArtifact.id, loaded.orgId)).url;
      const response = await fetch(url);
      return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
    } catch {
      return null;
    }
  };

  const handleVideoError = (videoEl: HTMLVideoElement): void => {
    const latest = latestUrlsRef.current;
    if (!latest || videoEl.src === latest.videoReadUrl.url) return;
    const currentTime = videoEl.currentTime;
    videoEl.src = latest.videoReadUrl.url;
    videoEl.load();
    videoEl.currentTime = currentTime;
  };

  return (
    <EvidenceViewerContent
      key={loaded.recordingArtifact.id}
      {...(isDiscussionEnabled ? { discussion } : {})}
      loadedArchive={loaded.session.archive}
      loadedTimeline={loaded.session.timeline}
      loadedMergeGroups={loaded.session.mergeGroups}
      videoSrc={loaded.session.videoUrl}
      recordingBytesInitial={loaded.session.recordingBytes}
      fetchVideoBytes={fetchVideoBytes}
      loadVoice={loaded.session.loadVoice}
      onVideoError={handleVideoError}
      onClose={props.onClose}
      viewerMode="page"
      recordedBy={loaded.evidence.createdByProfile ?? null}
      activeStepId={props.activeStepId}
      onActiveStepIdChange={props.onActiveStepIdChange}
      {...(props.stepOffsetsMs ? { stepOffsetsMs: props.stepOffsetsMs } : {})}
      embedded
      {...(props.onPlayingStepIdChange ? { onPlayingStepIdChange: props.onPlayingStepIdChange } : {})}
      actionsContainer={props.actionsContainer ?? null}
      {...(props.paneContainer !== undefined ? { paneContainer: props.paneContainer } : {})}
      {...(props.infoPanel !== undefined ? { infoPanel: props.infoPanel } : {})}
    />
  );
}
