/// <reference types="bun-types" />

// Run by Bun for tests of the player inside Slack. Slack itself cannot be reached from a test, so
// this leaves what Slack would have left: the app in a workspace, the signed-in person's Slack
// account connected, and the player link Slack shows them for one recording.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

import { createDb } from "../../../backend/src/db";
import { slackInstallations, slackUserLinks } from "../../../backend/src/db/schema";
import { SLACK_BOT_SCOPES } from "../../../backend/src/services/slack-installations";
import { signSlackEmbedToken } from "../../../backend/src/services/slack-tokens";

const [stackDir, databasePath, evidenceId] = process.argv.slice(2);
if (!stackDir || !databasePath || !evidenceId) throw new Error("Usage: bun slack.ts <prepared folder> <database file> <recording id>");

const { APP_SECRET: appSecret } = parseEnv(readFileSync(join(stackDir, "auth.env"), "utf8"));
const db = createDb(`file:${databasePath}`);
const evidence = await db?.query.evidences.findFirst({ where: (evidences, { eq }) => eq(evidences.id, evidenceId) });
if (!appSecret || !db || !evidence) throw new Error("The Slack workspace could not be prepared.");

const teamId = "T0FERNWOOD";
const viewer = { teamId, slackUserId: "U0VIEWER", userId: evidence.createdBy };
await db.insert(slackInstallations).values({
  teamId,
  teamName: "Fernwood",
  orgId: evidence.orgId,
  installedBy: evidence.createdBy,
  scopes: SLACK_BOT_SCOPES.join(","),
  botTokenEnc: "never read by these tests"
});
await db.insert(slackUserLinks).values(viewer);
const token = await signSlackEmbedToken(appSecret, { ...viewer, evidenceId });

console.log(`READY ${JSON.stringify({ playerPath: `/embed/slack?token=${encodeURIComponent(token)}` })}`);
