import { momentsOf, sampleArchive, zipRecording } from "./support/evidence";
import { expect, test } from "./support/fixtures";
import { Viewer } from "./support/viewer";

const recordings = "[data-recording]";

test("a search stays in the address and survives a reload", async ({ page, addRecording }) => {
  await addRecording({ name: "Checkout fails with a 500" });
  await addRecording({ name: "Sign in loops" });
  await page.goto("/evidence");
  await expect(page.locator(recordings)).toHaveCount(2);

  await page.keyboard.press("/");
  await page.keyboard.type("checkout");
  await expect(page.locator(recordings)).toHaveCount(1);
  await expect(page).toHaveURL(/q=checkout/);
  await page.reload();
  await expect(page.locator(recordings)).toHaveCount(1);
  await expect(page.getByLabel("Search recordings")).toHaveValue("checkout");

  await page.getByLabel("Search recordings").fill("nothing is called this");
  await expect(page.locator(recordings)).toHaveCount(0);
  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(page.locator(recordings)).toHaveCount(2);
});

test("a pasted link finds its recording", async ({ page, stack, addRecording }) => {
  const wanted = await addRecording({ name: "The one in the ticket" });
  await addRecording({ name: "Another one" });
  await page.goto("/evidence");
  await page.getByLabel("Search recordings").fill(`${stack.webOrigin}${wanted.path}?t=4`);
  await expect(page.locator(recordings)).toHaveCount(1);
  await expect(page.locator(recordings)).toHaveAttribute("data-recording", wanted.id);
});

test("going through recordings and back keeps the place in the list", async ({ page, addRecording }) => {
  for (let index = 0; index < 30; index += 1) await addRecording({ name: `Recording ${index}` });
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto("/evidence");
  const row = page.locator(recordings).nth(24);
  const [opened, next] = [await row.getAttribute("data-recording"), await page.locator(recordings).nth(25).getAttribute("data-recording")];
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(opened!));
  await new Viewer(page).ready();

  await page.keyboard.press("]");
  await expect(page).toHaveURL(new RegExp(next!));
  await new Viewer(page).ready();
  await page.keyboard.press("[");
  await expect(page).toHaveURL(new RegExp(opened!));
  await new Viewer(page).ready();
  await page.getByRole("button", { name: "Back to recordings" }).click();
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
});

test("recordings picked with the keyboard are deleted together, and their links stop working", async ({ page, agent, addRecording }) => {
  for (const name of ["Keep", "Old one", "Old two", "Old three"]) await addRecording({ name });
  await page.goto("/evidence");
  await expect(page.locator(recordings)).toHaveCount(4);
  const newest = await page.locator(recordings).first().getAttribute("data-recording");

  await page.keyboard.press("j");
  await page.keyboard.press("x");
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await page.keyboard.press("Shift+X");
  await expect(page.getByText("3 selected")).toBeVisible();
  await page.getByRole("toolbar").getByRole("button", { name: /Delete/ }).click();
  await expect(page.getByRole("heading", { name: "Delete 3 recordings?" })).toBeVisible();
  await page.getByRole("button", { name: "Move to bin" }).click();
  await expect(page.locator(recordings)).toHaveCount(1);
  await page.reload();
  await expect(page.getByText("Keep", { exact: true }).first()).toBeVisible();

  await page.goto(`/evidence/${newest}`);
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByText(/not found|no longer|could not|unable/i).first()).toBeVisible();
  expect((await agent.request("GET", `/ai/evidences/${newest}/debug`)).status).toBe(404);
});

test("a new name shows in the list, in the viewer and to agents", async ({ page, agent, addRecording }) => {
  const recording = await addRecording({ name: "Untitled" });
  await page.goto("/evidence");
  await page.locator(recordings).hover();
  await page.getByRole("button", { name: /^More for/ }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Class saved without capacity");
  await page.keyboard.press("Enter");
  await expect(page.locator("li").filter({ hasText: "Class saved without capacity" })).toBeVisible();

  await Viewer.open(page, recording.path);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Class saved without capacity");
  expect((await agent.ask("GET", `/ai/evidences/${recording.id}/debug`)).evidence.title).toBe("Class saved without capacity");
});

test("long lists come in pages", async ({ page, addRecording }) => {
  test.slow();
  for (let batch = 0; batch < 6; batch += 1) await Promise.all(Array.from({ length: 9 }, (_, index) => addRecording({ name: `Recording ${batch}-${index}` })));
  await page.goto("/evidence");
  await expect(page.locator(recordings)).toHaveCount(50);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("51 to 54 of 54")).toBeVisible();
  await expect(page.locator(recordings)).toHaveCount(4);
  await page.getByRole("textbox", { name: "Page" }).fill("9");
  await page.keyboard.press("Enter");
  await expect(page.getByText("51 to 54 of 54")).toBeVisible();
});

test("a ZIP uploaded by hand opens like any other recording, and a broken one is refused", async ({ page }) => {
  await page.goto("/evidence");
  const input = page.locator("input[type=file]").first();
  await input.setInputFiles({ name: "broken.zip", mimeType: "application/zip", buffer: Buffer.from("not a zip") });
  await expect(page.getByRole("region", { name: /Notifications/ }).or(page.getByRole("status")).or(page.getByRole("alert")).filter({ hasText: /ZIP|archive|upload/i }).first()).toBeVisible();
  await expect(page.locator(recordings)).toHaveCount(0);

  await input.setInputFiles({ name: "recording.zip", mimeType: "application/zip", buffer: zipRecording(sampleArchive({ name: "Uploaded by hand" })) });
  const viewer = new Viewer(page);
  await viewer.ready();
  await expect(viewer.row("POST /classes 500")).toBeVisible();
  await page.goto("/evidence");
  await expect(page.locator(recordings)).toHaveCount(1);
  await expect(page.locator(recordings)).toContainText("Uploaded by hand");
});

test("a downloaded ZIP opens again on its own, without sending it anywhere", async ({ page, addRecording }, testInfo) => {
  const recording = await addRecording();
  const zipPath = testInfo.outputPath("downloaded.zip");
  await (await Viewer.open(page, recording.path)).downloadZip(zipPath);

  await page.goto("/quick-view");
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") sent.push(`${request.method()} ${request.url()}`);
  });
  await page.locator("input[type=file]").first().setInputFiles(zipPath);
  const viewer = new Viewer(page);
  await viewer.ready();
  await page.keyboard.press("e");
  await expect(viewer.details).toContainText("CAPACITY_MISSING");
  await page.getByRole("slider", { name: "Seek" }).fill(String(momentsOf(recording.archive).failed));
  await viewer.expectShows("failed");
  expect(sent).toEqual([]);
});
