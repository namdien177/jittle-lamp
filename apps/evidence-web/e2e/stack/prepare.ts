/// <reference types="bun-types" />

// Run by Bun once per test run: writes sign-in keys, builds the web app as it is deployed, and
// migrates one database that every test copies. It holds one person and their organisation, as
// after accepting an invitation, and nothing else.

import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeDevAuthEnv } from "../../../../scripts/dev/test-auth-env";
import { createDb } from "../../../backend/src/db";
import { organizationMembers, organizations, users } from "../../../backend/src/db/schema";
import { applyMigrations } from "../../../backend/test/test-utils";

const stackDir = process.argv[2];
if (!stackDir) throw new Error("Usage: bun prepare.ts <folder>");

const authEnv = await writeDevAuthEnv(join(stackDir, "auth.env"));

async function buildWebApp(): Promise<void> {
  const build = Bun.spawn(["bun", "--no-env-file", fileURLToPath(new URL("../../scripts/build.ts", import.meta.url))], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ...authEnv,
      // Same-origin, as behind the rewrites in vercel.json.
      JITTLE_LAMP_API_ORIGIN: "/api",
      JITTLE_LAMP_WEB_ORIGIN: "",
      EVIDENCE_WEB_OUT_DIR: join(stackDir!, "web")
    },
    stdout: "ignore",
    stderr: "inherit"
  });
  if ((await build.exited) !== 0) throw new Error("The web app did not build.");
}

async function prepareDatabase(): Promise<void> {
  const databaseUrl = `file:${join(stackDir!, "start.db")}`;
  await applyMigrations(databaseUrl);
  const db = createDb(databaseUrl);
  const clerkUserId = authEnv.JITTLE_LAMP_DEV_AUTH_USER_ID;
  if (!db || !clerkUserId) throw new Error("The database could not be prepared.");
  const [organization] = await db.insert(organizations).values({ name: "Fernwood QA", isPersonal: false }).returning();
  const [user] = await db.insert(users).values({ clerkUserId, activeOrgId: organization!.id }).returning();
  await db.insert(organizationMembers).values({ organizationId: organization!.id, userId: user!.id, role: "admin" });
}

// The runner's browser engine is a Node program and reads the built package.
async function buildSharedPackage(): Promise<void> {
  const build = Bun.spawn(["bun", "run", "build:js"], { cwd: fileURLToPath(new URL("../../../../packages/shared", import.meta.url)), stdout: "ignore", stderr: "ignore" });
  if ((await build.exited) !== 0) throw new Error("packages/shared did not build.");
}

await Promise.all([buildWebApp(), buildSharedPackage(), prepareDatabase()]);
