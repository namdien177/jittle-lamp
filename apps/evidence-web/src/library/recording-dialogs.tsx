import React, { useState } from "react";

import type { ApiEvidenceSummary, ApiEvidenceTag, ApiOrganization } from "../api";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { SimpleDialog } from "../components/ui/dialog";
import { Field } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { SimpleSelect } from "../components/ui/select";
import { Skeleton } from "../components/ui/skeleton";
import { useCopyEvidence, useMoveEvidence, useRenameEvidence, useUpdateEvidenceTags } from "../queries";
import { useToast } from "../toast";
import { toggleId } from "./library-model";
import { RecordingTag } from "./recording-bits";

// Dialogs for one recording, used by the library and the viewer.

function reasonOf(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

function DialogButtons(props: { action: string; busyAction: string; busy: boolean; disabled: boolean; onCancel: () => void; onSubmit: () => void }): React.JSX.Element {
  return (
    <>
      <Button variant="ghost" size="sm" onClick={props.onCancel} disabled={props.busy}>
        Cancel
      </Button>
      <Button size="sm" onClick={props.onSubmit} disabled={props.busy || props.disabled}>
        {props.busy ? props.busyAction : props.action}
      </Button>
    </>
  );
}

export function RenameRecordingDialog(props: { recording: Pick<ApiEvidenceSummary, "id" | "title">; onClose: () => void }): React.JSX.Element {
  const { recording, onClose } = props;
  const toast = useToast();
  const rename = useRenameEvidence();
  const [value, setValue] = useState(recording.title);
  const title = value.trim();
  const isUnchanged = title.length === 0 || title === recording.title;

  const submit = (): void => {
    if (isUnchanged) {
      onClose();
      return;
    }
    rename.mutate(
      { evidenceId: recording.id, title },
      {
        onSuccess: () => {
          toast.success("Recording renamed", title);
          onClose();
        },
        onError: (error) => toast.error("Could not rename the recording", reasonOf(error))
      }
    );
  };

  return (
    <SimpleDialog
      open
      onClose={onClose}
      size="sm"
      title="Rename recording"
      footer={<DialogButtons action="Rename" busyAction="Renaming" busy={rename.isPending} disabled={isUnchanged} onCancel={onClose} onSubmit={submit} />}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field label="Name" htmlFor="recording-name">
          <Input id="recording-name" autoFocus value={value} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setValue(event.currentTarget.value)} maxLength={200} />
        </Field>
      </form>
    </SimpleDialog>
  );
}

export function RecordingTagsDialog(props: { recording: ApiEvidenceSummary; tags: readonly ApiEvidenceTag[]; loading: boolean; onClose: () => void }): React.JSX.Element {
  const { recording, tags, loading, onClose } = props;
  const toast = useToast();
  const updateTags = useUpdateEvidenceTags();
  const [selectedIds, setSelectedIds] = useState(() => recording.tags.map((tag) => tag.id));

  const submit = (): void =>
    updateTags.mutate(
      { evidenceId: recording.id, tagIds: selectedIds },
      {
        onSuccess: () => {
          toast.success("Tags saved", recording.title);
          onClose();
        },
        onError: (error) => toast.error("Could not save the tags", reasonOf(error))
      }
    );

  return (
    <SimpleDialog
      open
      onClose={onClose}
      size="sm"
      title="Edit tags"
      description={recording.title}
      footer={<DialogButtons action="Save" busyAction="Saving" busy={updateTags.isPending} disabled={loading} onCancel={onClose} onSubmit={submit} />}
    >
      {loading ? <Skeleton className="h-24 w-full" /> : null}
      {!loading && tags.length === 0 ? <p className="text-sm text-muted-foreground">Your organisation has no tags yet. Add them in Settings, under Recording tags.</p> : null}
      <div className="-mx-2 grid">
        {tags.map((tag) => (
          <label key={tag.id} className="flex h-9 cursor-pointer items-center gap-3 rounded-md px-2 hover:bg-accent">
            <Checkbox checked={selectedIds.includes(tag.id)} onCheckedChange={() => setSelectedIds((ids) => toggleId(ids, tag.id))} />
            <RecordingTag tag={tag} />
          </label>
        ))}
      </div>
    </SimpleDialog>
  );
}

const organisationActions = {
  copy: { title: "Copy to another organisation", description: "They get their own copy. This one stays here.", action: "Copy", busy: "Copying", done: "Recording copied", failed: "Could not copy the recording" },
  transfer: { title: "Move to another organisation", description: "It leaves this organisation and its share links stop working.", action: "Move", busy: "Moving", done: "Recording moved", failed: "Could not move the recording" }
} as const;

export function RecordingOrganisationDialog(props: {
  recording: Pick<ApiEvidenceSummary, "id" | "orgId" | "title">;
  action: "copy" | "transfer";
  organizations: readonly ApiOrganization[];
  onClose: () => void;
}): React.JSX.Element {
  const { recording, action, onClose } = props;
  const toast = useToast();
  const copyEvidence = useCopyEvidence();
  const moveEvidence = useMoveEvidence();
  const targets = props.organizations.filter((organization) => organization.id !== recording.orgId);
  const [targetOrgId, setTargetOrgId] = useState(targets[0]?.id ?? "");
  const mutation = action === "copy" ? copyEvidence : moveEvidence;
  const words = organisationActions[action];

  const submit = (): void =>
    mutation.mutate(
      { evidenceId: recording.id, targetOrgId },
      {
        onSuccess: () => {
          toast.success(words.done, `${recording.title} is now in ${targets.find((target) => target.id === targetOrgId)?.name ?? "the other organisation"}.`);
          onClose();
        },
        onError: (error) => toast.error(words.failed, reasonOf(error))
      }
    );

  return (
    <SimpleDialog
      open
      onClose={onClose}
      size="sm"
      title={words.title}
      description={words.description}
      footer={<DialogButtons action={words.action} busyAction={words.busy} busy={mutation.isPending} disabled={!targetOrgId} onCancel={onClose} onSubmit={submit} />}
    >
      {targets.length === 0 ? (
        <p className="text-sm text-muted-foreground">You are only in this organisation. Join or create another one first.</p>
      ) : (
        <Field label="Organisation">
          <SimpleSelect ariaLabel="Organisation" value={targetOrgId} onValueChange={setTargetOrgId} options={targets.map((target) => ({ label: target.name, value: target.id }))} />
        </Field>
      )}
    </SimpleDialog>
  );
}
