import { expect, test } from "./support/fixtures";
import { sampleArchive } from "./support/evidence";
import { Viewer } from "./support/viewer";

// Server-side OpenAI BYOK voice settings UI + embedded Whisper Small transcript controls in the viewer.

test("admin configures OpenAI BYOK voice transcription settings with reactive model selection", async ({ page }) => {
  await page.goto("/test-cases/settings/ai-model");
  await expect(page.getByText("Voice transcription (OpenAI BYOK)")).toBeVisible({ timeout: 15_000 });

  const enableToggle = page.getByRole("checkbox", { name: "Enable server-side OpenAI transcription" });
  await expect(enableToggle).not.toBeChecked();
  await enableToggle.click();
  await expect(enableToggle).toBeChecked();

  // Default max auto duration is 300s (5 minutes).
  await expect(page.getByLabel("Max duration (sec)")).toHaveValue("300");

  await page.getByRole("button", { name: "Save voice transcription" }).click();
  await expect(page.getByText("Voice transcription settings saved")).toBeVisible();

  // Persists across reload.
  await page.reload();
  const reloadedToggle = page.getByRole("checkbox", { name: "Enable server-side OpenAI transcription" });
  await expect(reloadedToggle).toBeChecked();
  await page.getByText("Voice transcription (OpenAI BYOK)").scrollIntoViewIfNeeded();
});

test("recording with voice (even without live lines) offers the Transcript tab with Whisper Small and serves the worker bundle", async ({
  page,
  stack,
  account,
  agent
}) => {
  const archive = sampleArchive({
    voice: {
      mimeType: "audio/webm",
      startOffsetMs: 0,
      durationMs: 12_000,
      language: null,
      levels: [0, 35, 55, 20, 0],
      lines: []
    }
  });
  const { evidence } = await agent.upload(archive, account.orgId, new TextEncoder().encode("voice-webm-bytes"));
  const evidencePath = `/evidence/${encodeURIComponent(evidence.id)}?orgId=${encodeURIComponent(account.orgId)}`;

  // Verify the lazy Whisper Small Web Worker bundle is built and served as JS.
  const workerResponse = await page.request.get(`${stack.webOrigin}/whisper-worker.js`);
  expect(workerResponse.status()).toBe(200);
  expect(workerResponse.headers()["content-type"] ?? "").toContain("javascript");

  await Viewer.open(page, evidencePath);
  const transcriptTab = page.getByRole("tab", { name: "Transcript" });
  await expect(transcriptTab).toBeVisible();
  await transcriptTab.click();

  const bar = page.getByTestId("voice-enhancement-bar");
  await expect(bar).toBeVisible();
  await expect(bar.getByText("No transcript yet")).toBeVisible();
  await expect(bar.getByLabel("Transcription language")).toHaveValue("en-vi");
  await expect(bar.getByRole("button", { name: "Whisper Small" })).toBeVisible();
});
