import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { startClassApp } from "../support/class-app";
import { recordClassApp } from "../support/record-class-app";

/** Prepares what all tests share and leaves its folder in JL_E2E_STACK_DIR for the workers. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const stackDir = mkdtempSync(join(tmpdir(), "jl-web-e2e-"));
  process.env.JL_E2E_STACK_DIR = stackDir;
  // Stays up during the tests, so a request copied from the recording can be sent again.
  const classApp = await startClassApp();
  const removeAll = async (): Promise<void> => {
    await classApp.stop();
    rmSync(stackDir, { recursive: true, force: true });
  };

  try {
    execFileSync("bun", ["--no-env-file", fileURLToPath(new URL("./prepare.ts", import.meta.url)), stackDir], { stdio: ["ignore", "ignore", "inherit"] });
    const { archive, video } = await recordClassApp(classApp.origin, stackDir);
    writeFileSync(join(stackDir, "recording.webm"), video);
    writeFileSync(join(stackDir, "session.archive.json"), JSON.stringify(archive));
  } catch (error) {
    await removeAll();
    throw error;
  }
  return removeAll;
}
