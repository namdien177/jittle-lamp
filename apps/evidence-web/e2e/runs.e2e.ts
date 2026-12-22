import { readFileSync } from "node:fs";

import { expect, test } from "./support/fixtures";
import { Viewer } from "./support/viewer";

const transcript = readFileSync(new URL("../../../packages/e2e-runner/test/fixtures/fixture-logout.transcript.md", import.meta.url), "utf8");

test("a test case written by a person runs in a real browser, and people and agents can follow what it did", async ({ page, account, agent, runner }) => {
  test.setTimeout(90_000);
  await page.goto("/test-cases");
  await page.getByRole("button", { name: /New/ }).first().click();
  await page.getByLabel("Describe the test").fill("Admin logout returns a clean login form");
  await page.getByRole("button", { name: "Write steps myself" }).click();
  const steps = page.getByRole("region", { name: "Case" });
  await steps.getByRole("tab", { name: "Text" }).click();
  await steps.getByRole("textbox", { name: "Transcript document" }).fill(transcript);
  await steps.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByText("TC-0001, v2")).toBeVisible();
  await steps.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Run", exact: true }).first().click();
  await page.getByRole("dialog", { name: "Run TC-0001" }).getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Open run" }).click();
  await expect(page.getByText("passed", { exact: true })).toBeVisible({ timeout: 60_000 });
  const results = page.getByRole("list", { name: "Test run steps" });
  await expect(results.getByRole("listitem")).toHaveCount(6);
  await expect(page.locator('nav a[aria-current="page"]')).toHaveText("Test cases");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Test cases" })).toBeVisible();
  const run = new Viewer(page);
  await expect(run.video).toBeVisible();
  await results.getByRole("button", { name: /choose "Sign out"/ }).click();
  await expect.poll(() => run.time()).toBeGreaterThan(0.5);

  await page.getByRole("link", { name: "Recordings" }).click();
  await page.locator("[data-recording]").filter({ hasText: "TC-0001: Admin logout" }).click();
  const viewer = new Viewer(page);
  await viewer.ready();
  await page.getByLabel("Show one test step").selectOption({ label: '4. open the account menu and choose "Sign out"' });
  await page.getByRole("tab", { name: /Requests/ }).click();
  await expect(viewer.row("POST /api/logout 204")).toBeVisible();
  await expect(viewer.row("POST /api/login")).toHaveCount(0);

  const { evidences } = await account.call<{ evidences: { id: string }[] }>("GET", `/evidences?orgId=${account.orgId}`);
  const { recording, artifacts } = await agent.ask("GET", `/ai/evidences/${evidences[0]!.id}/debug`);
  expect(recording.testRun).toMatchObject({ testCaseKey: "TC-0001", environment: "staging" });
  expect(recording.steps.map((step: { status: string }) => step.status)).toEqual(Array(10).fill("passed"));
  // Chrome drops the answer to the sign-in, because the page moves on at once.
  expect(recording.gaps.map((gap: { code: string }) => gap.code)).toEqual(["missing_response_bodies"]);
  const archive = artifacts.find((artifact: { role: string }) => artifact.role === "session_archive");
  const recorded = await (await fetch(archive.readUrl.url)).text();
  expect(recorded).toContain("/api/login");
  expect(recorded).not.toContain(runner.password);
});
