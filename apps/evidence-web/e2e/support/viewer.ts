import { expect, type Locator, type Page } from "playwright/test";

import { type ClassAppState, STATE_COLOURS } from "./class-app";

/** The recording page, by what a person sees and presses. */
export class Viewer {
  readonly rows: Locator;
  readonly details: Locator;
  readonly video: Locator;

  constructor(readonly page: Page) {
    this.rows = page.locator(".jl-vm-row");
    this.details = page.locator(".jl-vm-inspector");
    this.video = page.locator("video");
  }

  static async open(page: Page, path: string): Promise<Viewer> {
    await page.goto(path);
    const viewer = new Viewer(page);
    await viewer.ready();
    return viewer;
  }

  async ready(): Promise<void> {
    await expect(this.rows.first()).toBeVisible();
    await expect.poll(() => this.video.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
  }

  time(): Promise<number> {
    return this.video.evaluate((video: HTMLVideoElement) => video.currentTime);
  }

  async expectTime(seconds: number): Promise<void> {
    await expect.poll(async () => Math.abs((await this.time()) - seconds), { message: `the video is at ${seconds}s` }).toBeLessThan(0.35);
  }

  /** Reads the picture, not the clock: which state of the recorded app is on screen? */
  async expectShows(state: ClassAppState): Promise<void> {
    await expect.poll(() => this.readState(), { message: "what the video shows" }).toBe(state);
  }

  private async readState(): Promise<ClassAppState | undefined> {
    const image = (await this.video.screenshot()).toString("base64");
    const colour = await this.page.evaluate(async (data) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${data}`;
      await picture.decode();
      const canvas = new OffscreenCanvas(picture.width, picture.height);
      const context = canvas.getContext("2d");
      context?.drawImage(picture, 0, 0);
      return [...(context?.getImageData(Math.round(picture.width * 0.3), Math.round(picture.height * 0.4), 1, 1).data ?? [])];
    }, image);
    const states = Object.keys(STATE_COLOURS) as ClassAppState[];
    return states.find((state) => STATE_COLOURS[state].every((value, channel) => Math.abs(value - (colour[channel] ?? -999)) < 40));
  }

  /** A row by what it says, read the way a screen reader reads it. */
  row(name: string | RegExp): Locator {
    return this.rows.and(this.page.getByRole("button", { name }));
  }

  async downloadZip(saveAs: string): Promise<void> {
    await this.page.getByRole("button", { name: "More options" }).click();
    const [download] = await Promise.all([this.page.waitForEvent("download"), this.page.getByRole("menuitem", { name: "Download ZIP" }).click()]);
    await download.saveAs(saveAs);
  }

  async copy(item: string | RegExp): Promise<void> {
    await this.page.getByRole("button", { name: "Copy", exact: true }).click();
    await this.page.getByRole("menuitem", { name: item }).click();
  }
}
