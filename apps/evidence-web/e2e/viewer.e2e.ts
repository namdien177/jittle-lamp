import { execFileSync } from "node:child_process";

import { clock, momentsOf, sampleArchive, secondsOf } from "./support/evidence";
import { expect, readClipboard, test } from "./support/fixtures";
import { RECORDED } from "./support/record-class-app";
import { Viewer } from "./support/viewer";

test("E walks through what went wrong, with the video and the details alongside", async ({ page, addRecording }) => {
  const recording = await addRecording();
  const viewer = await Viewer.open(page, recording.path);

  await page.keyboard.press("e");
  await expect(viewer.details).toContainText("POST /classes");
  await expect(viewer.details).toContainText("CAPACITY_MISSING");
  await viewer.expectTime(secondsOf(recording.archive, RECORDED.failedSave));
  await expect(viewer.row("POST /classes 500")).toHaveAttribute("aria-current", "true");

  await page.keyboard.press("e");
  await expect(viewer.details).toContainText("Could not save class");
  await viewer.expectTime(secondsOf(recording.archive, RECORDED.failedSaveLog));
  await page.keyboard.press("Shift+E");
  await expect(viewer.details).toContainText("CAPACITY_MISSING");

  // Past the last one it starts again.
  await page.keyboard.press("e");
  await expect(viewer.details).toContainText("Could not save class");
  await page.keyboard.press("e");
  await expect(viewer.details).toContainText("CAPACITY_MISSING");
  await page.keyboard.press("Escape");
  await expect(viewer.details).toBeHidden();
});

test("a request copied as cURL can be sent again and fails the same way", async ({ page, addRecording }) => {
  const recording = await addRecording();
  const viewer = await Viewer.open(page, recording.path);
  await page.keyboard.press("e");
  await viewer.details.getByRole("button", { name: "cURL" }).click();

  const answer = execFileSync("bash", ["-c", `${await readClipboard(page)} --silent`]).toString();
  expect(JSON.parse(answer)).toEqual({ message: "capacity is required", code: "CAPACITY_MISSING" });
});

test("a link to a moment opens on that moment for someone else", async ({ page, context, addRecording }) => {
  const recording = await addRecording();
  const { failed } = momentsOf(recording.archive);
  const viewer = await Viewer.open(page, recording.path);
  await page.getByRole("slider", { name: "Seek" }).fill(String(failed));
  await viewer.expectShows("failed");
  await viewer.copy(`Link at ${clock(failed)}`);

  const opened = await Viewer.open(await context.newPage(), await readClipboard(page));
  await opened.expectTime(failed);
  await opened.expectShows("failed");
});

test("steps to reproduce are ready to paste into a ticket", async ({ page, addRecording }) => {
  const recording = await addRecording();
  const viewer = await Viewer.open(page, recording.path);
  await page.keyboard.press("e");
  await viewer.copy("Steps to reproduce");

  const steps = await readClipboard(page);
  expect(steps).toMatch(/1\. Open http\S+\n2\. Input "Name" field\n3\. Click "Save" button\n/);
  expect(steps).toContain("What went wrong at 0:02\nPOST /classes returned 500");
  expect(steps).toContain(recording.id);
  // What came after the problem is not part of reproducing it.
  expect(steps).not.toContain("Capacity");
});

test("search reads inside bodies, and filters narrow to problems or one step", async ({ page, addRecording }) => {
  const recording = await addRecording();
  const viewer = await Viewer.open(page, recording.path);
  const all = await viewer.rows.count();

  await page.keyboard.press("/");
  await page.keyboard.type("capacity_missing");
  await expect(viewer.rows).toHaveCount(1);
  await expect(viewer.row("POST /classes 500")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer.rows).toHaveCount(all);

  await page.getByRole("tabpanel").getByRole("button", { name: "Problems", exact: true }).click();
  await expect(viewer.row("Could not save class")).toBeVisible();
  // The click that led to the problems stays; what came before it goes.
  await expect(viewer.row("Click Save")).toHaveCount(1);
  await expect(viewer.row("Input Name")).toHaveCount(0);
  await expect(viewer.row("Input Capacity")).toHaveCount(0);
  await page.getByRole("tabpanel").getByRole("button", { name: "Problems", exact: true }).click();

  await page.getByLabel("Show one test step").selectOption({ label: "2. Save the class with a capacity" });
  await expect(viewer.row("Input Capacity")).toBeVisible();
  await expect(viewer.row("Input Name")).toHaveCount(0);
});

test("whatever is typed right after / goes into the search, from any tab", async ({ page, addRecording }) => {
  const recording = await addRecording();
  await Viewer.open(page, recording.path);
  // Read in the same moment as the key press: a frame later, a fast "c" would already have opened Comments.
  const focusAfterSlash = () =>
    page.evaluate(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
      return document.activeElement?.getAttribute("aria-label");
    });
  for (const tab of ["Activity", /Requests/, /Comments/, "Info"]) {
    await page.getByRole("tab", { name: tab }).click();
    expect(await focusAfterSlash()).toMatch(/^Search /);
    await page.keyboard.press("Escape");
  }
});

test("the keyboard plays, pauses and moves the video", async ({ page, addRecording }) => {
  const recording = await addRecording();
  const viewer = await Viewer.open(page, recording.path);
  const paused = () => viewer.video.evaluate((video: HTMLVideoElement) => video.paused);

  await page.keyboard.press("Space");
  await expect.poll(paused).toBe(false);
  await expect.poll(() => viewer.time()).toBeGreaterThan(0.3);
  await page.keyboard.press("k");
  await expect.poll(paused).toBe(true);
  const before = await viewer.time();
  await page.keyboard.press("ArrowRight");
  await viewer.expectTime(before + 5);
  await page.keyboard.press("ArrowLeft");
  await viewer.expectTime(before);

  // Clicking a row must not leave Space pressing the row instead of playing.
  await viewer.row("Click Save").first().click();
  await page.keyboard.press("Space");
  await expect.poll(paused).toBe(false);

  await page.keyboard.press("?");
  await expect(page.getByText("Keyboard shortcuts").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".jl-vm-sheet")).toHaveCount(0);
});

test("full screen shows the player with its controls", async ({ page, addRecording }) => {
  const recording = await addRecording();
  await Viewer.open(page, recording.path);
  await page.getByRole("button", { name: "Full screen" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.querySelector("video") !== null && document.fullscreenElement !== null)).toBe(true);
  await page.mouse.move(400, 400);
  await expect(page.getByRole("button", { name: "Play", exact: true }).last()).toBeVisible();
  await expect(page.getByRole("slider", { name: "Seek" })).toBeVisible();
});

test("a recording with thousands of requests stays light and reaches its last one", async ({ page, addRecording }) => {
  const sample = sampleArchive();
  const [load] = sample.sections.network;
  const startedAt = Date.parse(sample.createdAt);
  const requests = Array.from({ length: 3000 }, (_, index) => ({
    ...load!,
    id: `net-${index}`,
    seq: 1000 + index,
    at: new Date(startedAt + index * 2).toISOString(),
    payload: { ...load!.payload, url: `https://api.example.test/poll/${index}` }
  }));
  const recording = await addRecording({ sections: { ...sample.sections, network: requests } });
  const viewer = await Viewer.open(page, recording.path);

  await page.getByRole("tab", { name: /Requests/ }).click();
  await expect(viewer.row("/poll/0")).toHaveCount(1);
  expect(await viewer.rows.count()).toBeLessThan(80);
  await viewer.rows.first().hover();
  await page.mouse.wheel(0, 1_000_000);
  await expect(viewer.row("/poll/2999")).toBeInViewport({ ratio: 1 });
  expect(await viewer.rows.count()).toBeLessThan(80);

  // The rows that are not drawn take the space of drawn ones, so the scrollbar tells the truth.
  const { listHeight, rowHeight } = await viewer.rows.last().evaluate((row) => {
    let list = row.parentElement!;
    while (list.scrollHeight <= list.clientHeight) list = list.parentElement!;
    return { listHeight: list.scrollHeight, rowHeight: row.getBoundingClientRect().height };
  });
  expect(Math.round(listHeight / rowHeight)).toBe(3000);
});

test("a narrow window stacks the panel under an uncropped video", async ({ page, addRecording }) => {
  const sample = sampleArchive();
  const [load] = sample.sections.network;
  const longUrl = { ...load!, payload: { ...load!.payload, url: `https://api.example.test/${"a-very-long-path-".repeat(30)}` } };
  const recording = await addRecording({ sections: { ...sample.sections, network: [longUrl] } });
  await page.setViewportSize({ width: 760, height: 1000 });
  const viewer = await Viewer.open(page, recording.path);

  const video = (await viewer.video.boundingBox())!;
  const panel = (await page.getByRole("complementary", { name: "Recording details" }).boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual(video.y + video.height);
  expect(video.width / video.height).toBeCloseTo(1280 / 720, 1);
  expect(panel.x + panel.width).toBeLessThanOrEqual(760);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(760);
});

test("actions merged into one arrive merged in the downloaded ZIP", async ({ page, addRecording }, testInfo) => {
  const recording = await addRecording();
  const viewer = await Viewer.open(page, recording.path);
  await viewer.row("Input Name").click();
  await viewer.row("Click Save").first().click({ modifiers: ["Shift"] });
  await viewer.row("Click Save").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: /merge/i }).click();
  await page.keyboard.type("Fill in the form");
  await page.keyboard.press("Enter");
  await expect(viewer.row("Fill in the form")).toBeVisible();
  await expect(viewer.row("Input Name")).toHaveCount(0);

  const zipPath = testInfo.outputPath("merged.zip");
  await viewer.downloadZip(zipPath);
  await page.goto("/quick-view");
  await page.locator("input[type=file]").first().setInputFiles(zipPath);
  await viewer.ready();
  await viewer.row("Fill in the form").click({ button: "right" });
  await page.getByRole("menuitem", { name: /undo merge/i }).click();
  await expect(viewer.row("Input Name")).toBeVisible();
});
