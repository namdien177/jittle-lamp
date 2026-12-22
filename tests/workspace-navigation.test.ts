import { describe, expect, test } from "bun:test";

import { currentDestination, findDestinations, isFillPage, isSettingsPath, mainDestinations, organisationIdFrom, parentOf, settingsGroups } from "../apps/evidence-web/src/components/workspace/navigation";

const organisation = { id: "org-1", name: "Fernwood QA" };
const groups = settingsGroups(organisation);
const settings = groups.flatMap((group) => group.items);
const labelAt = (pathname: string): string | undefined => currentDestination(settings, pathname)?.label;

describe("where a page belongs", () => {
  test("the main sidebar marks one place", () => {
    expect(currentDestination(mainDestinations, "/evidence")?.label).toBe("Recordings");
    expect(currentDestination(mainDestinations, "/test-cases/TC-12")?.label).toBe("Test cases");
    expect(currentDestination(mainDestinations, "/test-cases/review")?.label).toBe("Review queue");
    expect(currentDestination(mainDestinations, "/test-cases/import/batch-1")?.label).toBe("Import");
    expect(currentDestination(mainDestinations, "/test-runs/run-1")?.label).toBe("Test cases");
    expect(currentDestination(mainDestinations, "/privacy")).toBeNull();
  });

  test("settings mark one place, and members are not every organisation page", () => {
    expect(labelAt("/settings")).toBe("Profile");
    expect(labelAt("/settings/ai-tokens")).toBe("AI tokens");
    expect(labelAt("/organisations")).toBe("Organisations");
    expect(labelAt("/organisations/org-1")).toBe("Members");
    expect(labelAt("/organisations/org-1/storage")).toBe("Storage");
    expect(labelAt("/test-cases/settings/webhooks")).toBe("Webhooks");
  });

  test("only settings addresses show the settings sidebar", () => {
    for (const path of ["/settings", "/settings/migration", "/organisations/org-1/roles", "/test-cases/settings/variables"]) expect(isSettingsPath(path)).toBe(true);
    for (const path of ["/evidence", "/test-cases", "/test-cases/settings-check", "/test-runs/run-1"]) expect(isSettingsPath(path)).toBe(false);
    expect(organisationIdFrom("/organisations/org-1/roles")).toBe("org-1");
    expect(organisationIdFrom("/organisations")).toBeNull();
  });

  test("without an organisation there are no organisation pages", () => {
    expect(settingsGroups(null).map((group) => group.label)).toEqual(["Account", "Testing"]);
  });
});

test("only pages one level down name their parent", () => {
  expect(parentOf("/test-cases/TC-12")).toEqual({ to: "/test-cases", label: "Test cases" });
  expect(parentOf("/test-runs/run-1")?.label).toBe("Test cases");
  expect(parentOf("/test-cases/import/batch-1")?.label).toBe("Import");
  for (const path of ["/evidence", "/test-cases", "/test-cases/import", "/test-cases/review", "/test-cases/settings/variables", "/settings"]) expect(parentOf(path)).toBeNull();
});

test("lists fill the window, forms scroll as a page", () => {
  for (const path of ["/evidence", "/test-cases", "/test-cases/TC-12", "/test-runs/run-1"]) expect(isFillPage(path)).toBe(true);
  for (const path of ["/test-cases/import", "/test-cases/review", "/test-cases/settings/variables", "/organisations", "/settings"]) expect(isFillPage(path)).toBe(false);
});

describe("finding a page by name", () => {
  const found = (query: string): string[] => findDestinations([{ label: "Go to", items: mainDestinations }, ...groups], query).map((item) => item.to);

  test("matches names, sections and other words for them", () => {
    expect(found("webhook")).toEqual(["/test-cases/settings/webhooks"]);
    expect(found("fernwood members")).toEqual(["/organisations/org-1"]);
    expect(found("audit")).toEqual(["/organisations/org-1/activity"]);
  });

  test("every word has to match, and no words match nothing", () => {
    expect(found("webhook banana")).toEqual([]);
    expect(found("  ")).toEqual([]);
  });
});
