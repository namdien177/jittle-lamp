/// <reference types="bun-types" />

// Run by Bun for tests that need a run: the real runner, a small app for it to test, and recorded
// model turns in place of a model. It joins the pool whose token arrives on standard input.

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { startWorker } from "../../../../packages/e2e-runner/src/daemon/worker";
import { startFixtureApp } from "../../../../packages/e2e-runner/test/fixtures/app/server";

const [apiOrigin, workDir] = process.argv.slice(2);
if (!apiOrigin || !workDir) throw new Error("Usage: bun runner.ts <API address> <work folder>");

const login = { email: "admin@example.test", password: randomUUID() };
const app = startFixtureApp(login);
const model = `mock:${fileURLToPath(new URL("../../../../packages/e2e-runner/test/fixtures/fixture-logout.mock.json", import.meta.url))}`;
console.log(`READY ${JSON.stringify({ appOrigin: app.url, login, model })}`);

for await (const registrationToken of console) {
  await startWorker({ apiOrigin, registrationToken, statePath: join(workDir, "runner.json"), workDir, concurrency: 1, pollMs: 200 });
  break;
}
app.stop();
process.exit(0);
