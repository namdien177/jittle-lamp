import React from "react";
import { useSearchParams } from "react-router";
import { useMutation, useQuery } from "@tanstack/react-query";

import { Button } from "../components/ui/button";
import { StatusScreen } from "../components/status-screen";
import { RequireAuth } from "../components/workspace/require-auth";
import { testAdminApi } from "../test-cases/admin-api";
import { useTokenGetter } from "../test-cases/admin-queries";

// Connects a Slack account to the Jittle Lamp account signed in here, in two visits:
// 1. From Slack's "Connect" prompt (?state=): the person sees which Slack account is meant and
//    confirms; Slack then asks them to sign in to Slack.
// 2. Back from Sign in with Slack (?code=&state=): the backend links the account only when the
//    Slack sign-in matches the account the prompt was sent to, so a forwarded link links nothing.

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

function ConnectError(props: { error: unknown }): React.JSX.Element | null {
  // Nothing failed yet.
  if (!props.error) return null;
  return <> {errorMessage(props.error, "Unable to connect Slack.")}</>;
}

function ConfirmConnect(props: { state: string }): React.JSX.Element {
  const getToken = useTokenGetter();
  const preview = useQuery({
    queryKey: ["slack-connect", props.state],
    queryFn: () => testAdminApi.previewSlackConnect(getToken, props.state),
    retry: false
  });
  const start = useMutation({
    mutationFn: () => testAdminApi.startSlackConnect(getToken, props.state),
    onSuccess: (response) => window.location.assign(response.url)
  });

  if (preview.isPending) return <StatusScreen loading title="Connect Slack" detail="Checking the Slack link…" />;
  if (preview.isError) {
    return <StatusScreen tone="error" title="Unable to connect Slack" detail={errorMessage(preview.error, "The Slack link could not be checked.")} />;
  }

  const workspace = preview.data.teamName ?? "this Slack workspace";
  return (
    <StatusScreen
      tone={start.isError ? "error" : "neutral"}
      title="Connect Slack"
      detail={
        <>
          Link the Slack account <strong>{preview.data.slackUser.name}</strong> in <strong>{workspace}</strong> to your Jittle Lamp account.
          Slack asks you to sign in to that account next. Slack previews then use your access: you see details of evidence you can open
          here, and cards you share show its title, recorder, date and thumbnail to the conversation.
          <ConnectError error={start.error} />
        </>
      }
    >
      <Button disabled={start.isPending || start.isSuccess} onClick={() => start.mutate()}>
        Continue to Slack
      </Button>
    </StatusScreen>
  );
}

function CompleteConnect(props: { code: string; state: string }): React.JSX.Element {
  const getToken = useTokenGetter();
  // A Slack code works once, so the result is kept for the life of the page.
  const completion = useQuery({
    queryKey: ["slack-connect-complete", props.code],
    queryFn: () => testAdminApi.completeSlackConnect(getToken, { code: props.code, state: props.state }),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY
  });

  if (completion.isPending) return <StatusScreen loading title="Connect Slack" detail="Checking your Slack sign-in…" />;
  if (completion.isError) {
    return <StatusScreen tone="error" title="Unable to connect Slack" detail={errorMessage(completion.error, "Slack could not be connected.")} />;
  }
  return <StatusScreen title="Slack connected" detail="Evidence links you share in Slack now show a preview. You can close this tab and go back to Slack." />;
}

function SlackConnectSteps(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const state = searchParams.get("state");
  const code = searchParams.get("code");
  // Slack's sign-in was cancelled or refused.
  if (searchParams.get("error")) {
    return <StatusScreen tone="error" title="Slack sign-in cancelled" detail="Nothing was connected. Share the link in Slack again to start over." />;
  }
  // Opened without the link from Slack.
  if (!state) return <StatusScreen tone="error" title="Missing Slack link" detail="Open this page from the Connect button in Slack." />;
  // Back from Sign in with Slack.
  if (code) return <CompleteConnect code={code} state={state} />;
  return <ConfirmConnect state={state} />;
}

export function SlackConnectPage(): React.JSX.Element {
  return (
    <RequireAuth>
      <SlackConnectSteps />
    </RequireAuth>
  );
}
