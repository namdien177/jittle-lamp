import { expect, test } from "./support/fixtures";
import { Viewer } from "./support/viewer";

test("search goes to a page by any of its words, or to a recording", async ({ page, addRecording }) => {
  const recording = await addRecording({ name: "Refund email shows the wrong currency" });
  await page.goto("/test-cases");
  const search = page.getByRole("combobox", { name: "Search", exact: true });

  await page.keyboard.press("ControlOrMeta+k");
  await search.fill("storage");
  await page.getByRole("option", { name: /^Storage/ }).click();
  await expect(page).toHaveURL(/\/storage$/);

  await page.keyboard.press("ControlOrMeta+k");
  await search.fill("refund");
  await expect(page.getByRole("option", { name: /Refund email/ })).toBeVisible();
  await page.getByRole("option", { name: /Refund email/ }).click();
  await expect(page).toHaveURL(new RegExp(recording.id));
  await new Viewer(page).ready();
});

test("settings lead back to where you were", async ({ page }) => {
  await page.goto("/test-cases?status=active");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("navigation", { name: "Settings" });
  for (const name of ["Members", "Roles", "Storage"]) {
    await settings.getByRole("link", { name, exact: true }).click();
    await expect(settings.locator('[aria-current="page"]')).toHaveText(name);
  }
  await page.getByRole("link", { name: "Back from settings" }).click();
  await expect(page).toHaveURL(/\/test-cases\?status=active$/);
});

test("the theme and the sidebar stay as they were left", async ({ page }) => {
  await page.goto("/evidence");
  const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
  const contentStart = () => page.locator("main").first().evaluate((main) => Math.round(main.getBoundingClientRect().left));
  await expect(page.locator("main").first()).toBeVisible();
  const before = { dark: await isDark(), start: await contentStart() };

  await page.keyboard.press("ControlOrMeta+b");
  await expect.poll(contentStart).not.toBe(before.start);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Search", exact: true }).fill("theme");
  await page.getByRole("option", { name: /theme$/ }).click();
  await expect.poll(isDark).toBe(!before.dark);

  await page.reload();
  await expect.poll(isDark).toBe(!before.dark);
  await expect.poll(contentStart).not.toBe(before.start);
});

const PAGES = [
  "/evidence",
  "/test-cases",
  "/documents",
  "/organisations",
  "/organisations/:org",
  "/organisations/:org/roles",
  "/organisations/:org/invitations",
  "/organisations/:org/activity",
  "/organisations/:org/evidences",
  "/organisations/:org/storage",
  "/organisations/:org/options",
  "/settings",
  "/settings/ai-tokens",
  "/settings/api-tokens",
  "/settings/migration",
  "/quick-view",
  "/privacy"
];

for (const width of [1440, 390]) {
  test(`every page opens clean and fits at ${width}px`, async ({ page, account, addRecording }) => {
    test.slow();
    await addRecording();
    await page.setViewportSize({ width, height: 900 });
    for (const path of PAGES) {
      await test.step(path, async () => {
        await page.goto(path.replace(":org", account.orgId));
        await expect(page.getByRole("heading").first()).toBeVisible();
        await expect(page.getByText(/something went wrong|page not found/i)).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), "sideways scrolling").toBeLessThanOrEqual(width);
      });
    }
  });
}
