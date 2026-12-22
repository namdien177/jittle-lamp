import { useState } from "react";

import type { EvidenceDiscussion } from "./evidence-viewer-content";
import {
  useAccountProfile,
  useCreateEvidenceComment,
  useEvidenceComments,
  useEvidenceTags,
  useUpdateEvidenceTags,
  type RemoteEvidenceData
} from "./queries";
import { useToast } from "./toast";

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  return fallback;
}

/**
 * The comments and tags of one recording, for the viewer. They load once `isEnabled`, so they never
 * compete with the video for the first request.
 */
export function useEvidenceDiscussion(loaded: RemoteEvidenceData | null, isEnabled: boolean): EvidenceDiscussion {
  const toast = useToast();
  const account = useAccountProfile();
  const [draft, setDraft] = useState("");
  const evidenceId = isEnabled && loaded ? loaded.evidenceId : null;
  const comments = useEvidenceComments(evidenceId, loaded?.orgId);
  const tags = useEvidenceTags(loaded?.orgId, isEnabled);
  const createComment = useCreateEvidenceComment();
  const updateTags = useUpdateEvidenceTags();
  if (!loaded) return {};

  const submit = (body: string): void => {
    if (!body.trim() || createComment.isPending) return;
    createComment.mutate(
      { evidenceId: loaded.evidenceId, body: body.trim(), ...(loaded.orgId ? { orgId: loaded.orgId } : {}) },
      { onSuccess: () => setDraft("") }
    );
  };

  const readNotice = (): string | null => {
    if (comments.isError) return messageOf(comments.error, "Comments could not be loaded.");
    if (createComment.isError) return messageOf(createComment.error, "Your comment was not saved. Send it again.");
    return null;
  };

  return {
    comments: (comments.data?.comments ?? []).map(({ id, body, authorLabel, createdAt }) => ({ id, body, authorLabel, createdAt })),
    commentsLoading: comments.isPending,
    commentDraft: draft,
    commentSaving: createComment.isPending,
    commentNotice: readNotice(),
    onCommentDraftChange: setDraft,
    onSubmitComment: submit,
    evidenceTags: loaded.evidence.tags,
    availableEvidenceTags: tags.data?.tags ?? [],
    // Anyone in the evidence's organisation can tag it.
    canUpdateEvidenceTags: account.data?.organizations.some((org) => org.id === loaded.evidence.orgId) === true,
    evidenceTagsSaving: updateTags.isPending || tags.isPending,
    onEvidenceTagsChange: (tagIds) =>
      updateTags.mutate(
        { evidenceId: loaded.evidenceId, tagIds },
        { onError: (error) => toast.error("Tags were not saved", messageOf(error, "Try again.")) }
      )
  };
}
