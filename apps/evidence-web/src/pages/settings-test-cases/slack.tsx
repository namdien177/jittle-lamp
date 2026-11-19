import React, { useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { MessageSquare, Plus, Trash2 } from "lucide-react";

import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/dialog";
import { EmptyState } from "../../components/ui/empty";
import { Skeleton } from "../../components/ui/skeleton";
import { Hint } from "../../components/ui/tooltip";
import { formatRelativeTime } from "../../utils";
import { testAdminApi, type SlackInstallation, type SlackInstallationListing } from "../../test-cases/admin-api";
import {
  testAdminKeys,
  useSlackInstallations,
  useTestAdminMutation,
  useTestPermissions,
  useTokenGetter
} from "../../test-cases/admin-queries";
import { AdminCard, ErrorNote, ReadOnlyNotice, pressable } from "../../test-cases/admin-ui";

// Settings → Slack previews: add the Jittle Lamp Slack app to a workspace so evidence links show
// a card there. Each person connects their own Slack account the first time Slack asks.

function InstallNotice(props: { tone: "success" | "error"; text: string }): React.JSX.Element {
  if (props.tone === "error") return <ErrorNote error={props.text} />;
  return (
    <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
      {props.text}
    </p>
  );
}

// Slack sends the installing browser back here with ?code=&state=; the backend checks the state
// was issued to this signed-in user before it saves the workspace.
function CompleteInstall(props: { code: string; state: string; onInstalled: () => void }): React.JSX.Element {
  const getToken = useTokenGetter();
  // A Slack code works once, so the result is kept for the life of the page.
  const completion = useQuery({
    queryKey: ["slack-install-complete", props.code],
    queryFn: async () => {
      await testAdminApi.completeSlackInstall(getToken, { code: props.code, state: props.state });
      props.onInstalled();
      return true;
    },
    retry: false,
    staleTime: Number.POSITIVE_INFINITY
  });
  if (completion.isPending) return <InstallNotice tone="success" text="Adding Slack…" />;
  if (completion.error instanceof Error) return <InstallNotice tone="error" text={completion.error.message} />;
  if (completion.isError) return <InstallNotice tone="error" text="Slack was not added." />;
  return <InstallNotice tone="success" text="Slack is connected. Evidence links shared there now show a preview." />;
}

function InstallResult(props: { onInstalled: () => void }): React.JSX.Element | null {
  const [searchParams] = useSearchParams();
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  // Slack's consent screen was cancelled.
  if (searchParams.get("error")) return <InstallNotice tone="error" text="Slack was not added. The install was cancelled on Slack." />;
  // Opened directly, not as the return from Slack.
  if (!code || !state) return null;
  return <CompleteInstall code={code} state={state} onInstalled={props.onInstalled} />;
}

// One state per return: loading, server not set up, nothing installed, the list.
function Workspaces(props: {
  // Undefined while the list loads.
  listing: SlackInstallationListing | undefined;
  onRemove: (installation: SlackInstallation) => void;
}): React.JSX.Element {
  if (!props.listing) return <Skeleton className="h-24" />;
  if (!props.listing.configured) {
    return <ErrorNote error="The Slack app is not set up on this server yet. Ask whoever runs Jittle Lamp to add the Slack app credentials." />;
  }
  if (props.listing.installations.length === 0) {
    return (
      <EmptyState icon={<MessageSquare aria-hidden />} title="No Slack workspaces" description="Add Jittle Lamp to a Slack workspace to show previews of evidence links." />
    );
  }
  return (
    <ul className="grid gap-2" aria-label="Slack workspaces">
      {props.listing.installations.map((installation) => (
        <WorkspaceRow key={installation.id} installation={installation} onRemove={() => props.onRemove(installation)} />
      ))}
    </ul>
  );
}

function WorkspaceRow(props: { installation: SlackInstallation; onRemove: () => void }): React.JSX.Element {
  const name = props.installation.teamName ?? props.installation.teamId;
  return (
    <li className="flex items-center gap-3 rounded-md border border-border px-4 py-3">
      <MessageSquare className="size-4 text-muted-foreground" aria-hidden />
      <span className="text-sm font-semibold text-foreground">{name}</span>
      <span className="text-sm text-muted-foreground">added {formatRelativeTime(props.installation.createdAt)}</span>
      <span className="ml-auto">
        <Hint label="Remove">
          <Button variant="ghost" size="icon-sm" aria-label={`Remove Slack from ${name}`} onClick={props.onRemove}>
            <Trash2 aria-hidden />
          </Button>
        </Hint>
      </span>
    </li>
  );
}

export function SettingsSlackPreviewsPage(): React.JSX.Element {
  const permissions = useTestPermissions();
  const canManage = permissions.can("test_config.manage");
  const installations = useSlackInstallations();
  const [removing, setRemoving] = useState<SlackInstallation | null>(null);
  const authorize = useTestAdminMutation((getToken, _input: void) => testAdminApi.authorizeSlackInstall(getToken), []);
  const remove = useTestAdminMutation((getToken, installationId: string) => testAdminApi.removeSlackInstallation(getToken, installationId), [
    testAdminKeys.slackInstallations
  ]);

  if (!canManage && !permissions.loading) {
    return (
      <div className="grid gap-4">
        <ReadOnlyNotice permission="test_config.manage" />
      </div>
    );
  }

  const addToSlack = async (): Promise<void> => {
    const { url } = await authorize.mutateAsync();
    window.location.assign(url);
  };
  const configured = installations.data?.configured === true;

  return (
    <div className="grid gap-4">
      <InstallResult onInstalled={() => void installations.refetch()} />
      <AdminCard
        title="Slack previews"
        description="Evidence links shared in Slack show the title, recorder, date and thumbnail. People connect their own Jittle Lamp account the first time, and only those who can open the evidence see its details."
        actions={
          <Button size="sm" className={pressable} disabled={!configured || authorize.isPending} onClick={() => void addToSlack()}>
            <Plus aria-hidden />
            Add to Slack
          </Button>
        }
      >
        <ErrorNote error={installations.error ?? authorize.error ?? remove.error} />
        <Workspaces listing={installations.data} onRemove={setRemoving} />
      </AdminCard>
      <ConfirmDialog
        open={removing !== null}
        destructive
        title="Remove Slack from this workspace?"
        description="Evidence links shared there go back to plain links. Cards already posted stay as they are."
        confirmLabel="Remove"
        busy={remove.isPending}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (!removing) return;
          void remove.mutateAsync(removing.id).finally(() => setRemoving(null));
        }}
      />
    </div>
  );
}
