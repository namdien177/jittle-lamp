import { useQuery } from "@tanstack/react-query";
import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";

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
import { SimpleDialog } from "../components/ui/dialog";
import { Field } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { SimpleSelect } from "../components/ui/select";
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
  useCopyEvidence,
  useCreateAiAccessToken,
  useMoveEvidence,
  usePublicShareLink,
  useRenameEvidence,
  useRemoteEvidence,
  useShareLinkResolution,
  type RemoteEvidenceData
} from "../queries";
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
      tone="error"
      title="Evidence is restricted"
      detail={
        <>
          This evidence is only available to members of <strong>{orgName}</strong>. Ask an owner to
          invite you, then reload this page.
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
  const [renameValue, setRenameValue] = useState("");
  const discussion = useEvidenceDiscussion(loaded, isDiscussionEnabled);
  const createAiToken = useCreateAiAccessToken();
  const renameEvidence = useRenameEvidence();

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

  if (auth.isLoaded && !auth.isSignedIn) {
    return <StatusScreen title="Sign in required" detail="Sign in to view this evidence." />;
  }
  if (query.isPending || !auth.isLoaded) {
    return (
      <StatusScreen
        loading
        title="Loading evidence"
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
  if (!loaded) return <StatusScreen loading title="Loading evidence" />;

  const currentUserId = accountQuery.data?.localUserId ?? accountQuery.data?.userId ?? null;
  const membership = accountQuery.data?.organizations.find((org) => org.id === loaded.evidence.orgId);
  const isCreator = currentUserId !== null && loaded.evidence.createdBy === currentUserId;
  const canRenameEvidence =
    isCreator || membership?.role === "owner" || membership?.role === "admin" || membership?.role === "moderator";
  const closeDialog = (): void => setDialog(null);

  const openRenameDialog = (): void => {
    setRenameValue(loaded.evidence.title || loaded.session.archive.name);
    setDialog("rename");
  };

  const submitRename = (): void => {
    const title = renameValue.trim();
    if (title.length === 0 || title === loaded.evidence.title) {
      closeDialog();
      return;
    }
    renameEvidence.mutate(
      { evidenceId: loaded.evidenceId, title },
      {
        onSuccess: () => {
          toast.success("Evidence renamed", title);
          closeDialog();
        },
        onError: (error) =>
          toast.error(
            "Rename failed",
            error instanceof Error ? error.message : undefined,
          ),
      },
    );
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
        key={loaded.evidenceId}
        loadedArchive={viewerArchive}
        loadedTimeline={loaded.session.timeline}
        loadedMergeGroups={loaded.session.mergeGroups}
        videoSrc={loaded.session.videoUrl}
        recordingBytesInitial={loaded.session.recordingBytes}
        fetchVideoBytes={fetchVideoBytes}
        onVideoError={handleVideoError}
        onClose={() => navigate("/evidence")}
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
          ...(membership ? { onShare: () => setDialog("share") } : {}),
          ...(canRenameEvidence ? { onRename: openRenameDialog, renaming: renameEvidence.isPending } : {}),
          onCopyEvidence: () => setDialog("copy"),
          onCopyLlmPrompt: () => void copyLlmPrompt(),
          copyingLlmPrompt: createAiToken.isPending || aiTokensQuery.isFetching,
          ...(isCreator ? { onTransferEvidence: () => setDialog("transfer") } : {})
        }}
      />
      {dialog === "share" ? <ShareDialog evidence={loaded.evidence} onClose={closeDialog} /> : null}
      {dialog === "copy" || dialog === "transfer" ? (
        <WorkspaceEvidenceActionDialog
          evidence={loaded.evidence}
          action={dialog}
          organizations={accountQuery.data?.organizations ?? []}
          onClose={closeDialog}
        />
      ) : null}
      <SimpleDialog
        open={dialog === "rename"}
        onClose={() => closeDialog()}
        size="sm"
        title="Rename evidence"
        description="Keep it searchable."
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => closeDialog()}
              disabled={renameEvidence.isPending}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={submitRename}
              disabled={
                renameEvidence.isPending ||
                renameValue.trim().length === 0 ||
                renameValue.trim() === loaded.evidence.title
              }
            >
              {renameEvidence.isPending ? "Saving…" : "Save"}
            </Button>
          </>
        }
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitRename();
          }}
        >
          <Field label="Session name">
            <Input
              autoFocus
              value={renameValue}
              onChange={(event) => setRenameValue(event.currentTarget.value)}
              maxLength={200}
            />
          </Field>
        </form>
      </SimpleDialog>
    </>
  );
}

function WorkspaceEvidenceActionDialog(props: {
  evidence: ApiEvidenceSummary;
  action: "copy" | "transfer";
  organizations: ApiOrganization[];
  onClose: () => void;
}): React.JSX.Element {
  const toast = useToast();
  const copyEvidence = useCopyEvidence();
  const moveEvidence = useMoveEvidence();
  const targetOrganizations = props.organizations.filter(
    (org) => org.id !== props.evidence.orgId,
  );
  const [targetOrgId, setTargetOrgId] = useState(
    targetOrganizations[0]?.id ?? "",
  );
  const targetOrg = targetOrganizations.find((org) => org.id === targetOrgId);
  const mutation = props.action === "copy" ? copyEvidence : moveEvidence;
  const busy = mutation.isPending;
  const verb = props.action === "copy" ? "Copy" : "Transfer";

  const submit = (): void => {
    if (!targetOrgId || busy) return;
    mutation.mutate(
      { evidenceId: props.evidence.id, targetOrgId },
      {
        onSuccess: () => {
          toast.success(
            props.action === "copy" ? "Evidence copied" : "Evidence transferred",
            targetOrg ? `${props.evidence.title} -> ${targetOrg.name}` : undefined,
          );
          props.onClose();
        },
        onError: (error) =>
          toast.error(
            `${verb} failed`,
            error instanceof Error ? error.message : undefined,
          ),
      },
    );
  };

  return (
    <SimpleDialog
      open
      onClose={props.onClose}
      size="sm"
      title={`${verb} evidence`}
      description={
        props.action === "copy"
          ? "Create a separate evidence entry in another workspace."
          : "Move this evidence to another workspace and invalidate existing share links."
      }
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={props.onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={submit}
            disabled={busy || targetOrganizations.length === 0 || !targetOrgId}
          >
            {busy ? `${verb}ing…` : verb}
          </Button>
        </>
      }
    >
      {targetOrganizations.length === 0 ? (
        <p className="text-base text-muted-foreground">
          Join or create another workspace before using this action.
        </p>
      ) : (
        <Field label="Destination workspace">
          <SimpleSelect
            ariaLabel="Destination workspace"
            value={targetOrgId}
            onValueChange={setTargetOrgId}
            options={targetOrganizations.map((org) => ({
              label: org.name,
              value: org.id,
            }))}
          />
        </Field>
      )}
    </SimpleDialog>
  );
}

export function SharedEvidencePage(): React.JSX.Element {
  const { shareToken } = useParams();
  if (!shareToken) return <StatusScreen tone="error" title="Missing share token" />;
  return <SharedEvidenceGate shareToken={shareToken} />;
}

function SharedEvidenceGate({ shareToken }: { shareToken: string }): React.JSX.Element {
  const publicLink = usePublicShareLink(shareToken);
  if (publicLink.isPending) {
    return <StatusScreen loading title="Opening evidence" detail="Checking the share link…" />;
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
    return <StatusScreen loading title="Opening evidence" detail="Checking share access..." />;
  }
  if (query.isError) {
    return (
      <StatusScreen
        tone="error"
        title="Unable to open share link"
        detail={query.error instanceof Error ? query.error.message : "Unknown error"}
      />
    );
  }
  if (query.data?.shareLink.access === "denied") {
    return <RestrictedShareScreen orgName={query.data.organization.name} />;
  }

  return <StatusScreen loading title="Opening evidence" />;
}

export function CloudEvidencePage(): React.JSX.Element {
  const { evidenceId } = useParams();
  const [searchParams] = useSearchParams();
  if (!evidenceId) return <StatusScreen tone="error" title="Missing evidence id" />;
  return (
    <RemoteEvidenceLoader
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

  if (query.isPending) return <StatusScreen loading title="Loading evidence" detail="Fetching the run recording…" />;
  if (query.isError) {
    return <StatusScreen tone="error" title="Unable to load evidence" detail={query.error instanceof Error ? query.error.message : "Unknown error"} />;
  }
  if (query.data?.kind === "restricted") return <RestrictedShareScreen orgName={query.data.orgName} />;
  if (!loaded) return <StatusScreen loading title="Loading evidence" />;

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
      key={loaded.evidenceId}
      {...(isDiscussionEnabled ? { discussion } : {})}
      loadedArchive={loaded.session.archive}
      loadedTimeline={loaded.session.timeline}
      loadedMergeGroups={loaded.session.mergeGroups}
      videoSrc={loaded.session.videoUrl}
      recordingBytesInitial={loaded.session.recordingBytes}
      fetchVideoBytes={fetchVideoBytes}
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
