import { momentsOf, secondsOf } from "./support/evidence";
import { expect, readClipboard, test } from "./support/fixtures";
import { RECORDED } from "./support/record-class-app";
import { Viewer } from "./support/viewer";

const PASSWORD = "a password for this test";

test("someone without an account can watch a shared recording with its password, until the link is revoked", async ({ page, visitor, addRecording }) => {
  const recording = await addRecording();
  const { failed } = momentsOf(recording.archive);
  await Viewer.open(page, recording.path);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Who can open the link").click();
  await page.getByRole("option", { name: /password/i }).click();
  await expect(dialog.getByRole("button", { name: "Generate link" })).toBeDisabled();
  await dialog.getByLabel("Password").fill(PASSWORD);
  await dialog.getByRole("button", { name: "Generate link" }).click();
  await dialog.getByRole("button", { name: "Copy", exact: true }).first().click();
  const link = await readClipboard(page);

  await visitor.goto(`${link}?t=${failed}`);
  await visitor.getByLabel("Password").fill("not the password");
  await visitor.keyboard.press("Enter");
  await expect(visitor.getByRole("alert")).toBeVisible();
  await expect(visitor.locator("video")).toHaveCount(0);
  await visitor.getByLabel("Password").fill(PASSWORD);
  await visitor.keyboard.press("Enter");
  const shared = new Viewer(visitor);
  await shared.ready();
  await shared.expectShows("failed");
  // Watch only: nothing that belongs to the team.
  await expect(visitor.getByRole("tab", { name: /Comments/ })).toHaveCount(0);
  await expect(visitor.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
  await visitor.getByRole("button", { name: "More options" }).click();
  await expect(visitor.getByRole("menuitem", { name: /Download|Rename/ })).toHaveCount(0);

  // A visitor cannot step from the shared link to the recording itself.
  await visitor.goto(recording.path);
  await expect(visitor.locator("video")).toHaveCount(0);

  await dialog.getByRole("button", { name: "Revoke" }).click();
  await expect(dialog.getByRole("heading", { name: "Active links (0)" })).toBeVisible();
  await visitor.goto(link);
  await expect(visitor.getByRole("heading", { name: "This link does not open" })).toBeVisible();
  await expect(visitor.locator("video")).toHaveCount(0);
});

test("a members link opens for members and for nobody else", async ({ page, visitor, addRecording }) => {
  const recording = await addRecording();
  await Viewer.open(page, recording.path);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Generate link" }).click();
  await dialog.getByRole("button", { name: "Copy", exact: true }).first().click();
  const link = await readClipboard(page);

  await Viewer.open(page, link);
  await visitor.goto(link);
  await visitor.waitForLoadState("networkidle");
  await expect(visitor.locator("video")).toHaveCount(0);
});

test("Slack plays a recording to a connected person, until it is deleted", async ({ page, visitor, account, addRecording, addToSlack }) => {
  const recording = await addRecording();
  const playerPath = await addToSlack(recording.id);

  // Slack shows the player in a frame that is not signed in to Jittle Lamp.
  const player = await Viewer.open(visitor, playerPath);
  await player.row("POST /classes 500").click();
  await expect(player.details).toContainText("CAPACITY_MISSING");
  await player.expectTime(secondsOf(recording.archive, RECORDED.failedSave));

  await page.goto("/test-cases/settings/slack");
  await expect(page.getByRole("list", { name: "Slack workspaces" })).toContainText("Fernwood");

  await account.call("DELETE", `/evidences/${recording.id}`);
  await visitor.goto(playerPath);
  await expect(visitor.getByRole("heading", { name: "Unable to play evidence" })).toBeVisible();
  await expect(visitor.locator("video")).toHaveCount(0);
});
