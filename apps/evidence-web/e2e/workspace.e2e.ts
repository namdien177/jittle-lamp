import { expect, test } from "./support/fixtures";
import { Viewer } from "./support/viewer";

test("search goes to a page by any of its words, or to a recording", async ({ page, addRecording }) => {
  const recording = await addRecording({ name: "Refund email shows the wrong currency" });
  await page.goto("/test-cases");
  const search = page.getByRole("combobox", { name: "Search", exact: true });

  await page.keyboard.press("ControlOrMeta+k");
  await search.fill("fernwood audit");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: /^Activity/ }).click();
  await expect(page).toHaveURL(/\/activity$/);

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

/** Every page and the place the sidebar marks for it. */
const PAGES: Record<string, string | null> = {
  "/evidence": "Recordings",
  "/test-cases": "Test cases",
  "/test-cases/review": "Review queue",
  "/test-cases/import": "Import",
  "/test-cases/settings/variables": "Variables",
  "/test-cases/settings/webhooks": "Webhooks",
  "/test-cases/settings/slack": "Slack previews",
  "/documents": null,
  "/organisations": "Organisations",
  "/organisations/:org": "Members",
  "/organisations/:org/roles": "Roles",
  "/organisations/:org/invitations": "Invitations",
  "/organisations/:org/activity": "Activity",
  "/organisations/:org/evidences": "Recording tags",
  "/organisations/:org/storage": "Storage",
  "/organisations/:org/options": "Options",
  "/settings": "Profile",
  "/settings/ai-tokens": "AI tokens",
  "/settings/api-tokens": "API tokens",
  "/settings/migration": "Migration",
  "/quick-view": null,
  "/privacy": null
};

for (const width of [1440, 390]) {
  test(`every page opens clean, fits and marks its place at ${width}px`, async ({ page, account, addRecording }) => {
    test.slow();
    await addRecording();
    await page.setViewportSize({ width, height: 900 });
    for (const [path, place] of Object.entries(PAGES)) {
      await test.step(path, async () => {
        await page.goto(path.replace(":org", account.orgId));
        await expect(page.getByRole("heading").first()).toBeVisible();
        await expect(page.getByText(/something went wrong|page not found/i)).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), "sideways scrolling").toBeLessThanOrEqual(width);
        if (width === 1440) await expect(page.locator('nav a[aria-current="page"]')).toHaveText(place ? [place] : []);
      });
    }
  });
}
