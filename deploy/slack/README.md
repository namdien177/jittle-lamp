# Slack app for evidence previews

The backend (`apps/backend/src/routes/slack.ts`) shows Jittle Lamp evidence links in Slack as Work Objects. Each person who shares or opens a link connects their own Jittle Lamp account once, and every card and details pane is checked against that account. Links protected by a password stay plain links, so the password is always asked for.

## Create the app

1. On https://api.slack.com/apps choose **Create New App**, then **From a manifest**, and paste `manifest.json`. Replace `jittlelamp.dev` and `api.jittlelamp.dev` if this deployment uses other hosts. `unfurl_domains` and `redirect_urls` use the web app's host (`WEB_APP_ORIGIN`); the event and interactivity URLs use the backend's public origin (`JITTLE_LAMP_API_ORIGIN`). The `openid` user scope is for Sign in with Slack, which proves a person's Slack account before it is linked.
2. Under **Work Object Previews**, turn previews on and select the **File** entity type.
3. For the player in the details pane, open **Work Objects and rich previews**: add the web app's host (`jittlelamp.dev`) to the embed domain allow list, and turn on `allow-same-origin` for the embed frame. The player page (`/embed/slack`) still signs in with its own 10-minute link, not cookies; `allow-same-origin` only gives the frame the web app's origin, so the browser can read the recording and archive from storage the same way the web viewer does.
4. To let other workspaces install it, turn on **Manage Distribution** → public distribution.
5. Copy the client ID, client secret and signing secret from **Basic Information** into the backend as `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `SLACK_SIGNING_SECRET`. The backend also needs `APP_SECRET`, `WEB_APP_ORIGIN` and `JL_SECRETS_MASTER_KEY` (bot tokens are stored encrypted).

## Add it to a workspace

In Jittle Lamp, open **Settings → Testing → Slack previews** and choose **Add to Slack** (needs the `test_config.manage` permission). Slack sends the browser back to that page when the install finishes.

## Embedded player limits

Slack lets an app that is not distributed show embeds in its own workspace. A distributed app needs Slack's invitation-only embeds pilot (https://docs.slack.dev/messaging/work-objects-embeds); until Slack admits the app, other workspaces get the card and details pane without the player.

A player link works for 10 minutes and only for the Slack person who opened the pane. Each load checks again that they are still connected, the workspace still has the app, and their Jittle Lamp role can view and download the evidence.
