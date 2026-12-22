import {
  Activity,
  ArrowRightLeft,
  Bell,
  Bot,
  Building2,
  CircleDollarSign,
  ClipboardCheck,
  Database,
  FileUp,
  FlaskConical,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  Mail,
  MessageSquare,
  NotebookPen,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  Tags,
  UploadCloud,
  UserRound,
  UsersRound,
  Variable,
  Video,
  Webhook,
  Zap
} from "lucide-react";
import type React from "react";

import type { ApiOrganization } from "../../api";
import { testingSettingsBase } from "../../pages/settings-test-cases/routes";

// Where everything is. The sidebar, the header bar and the search all read this one list.

type Icon = React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

export type Destination = {
  to: string;
  label: string;
  icon: Icon;
  /** Only this address, not the ones below it. */
  isExact?: boolean;
  /** Other words people look for it by. */
  keywords?: string;
};

export type DestinationGroup = { label: string; items: readonly Destination[] };

export const mainDestinations: readonly Destination[] = [
  { to: "/evidence", label: "Recordings", icon: Video, keywords: "evidence library videos home" },
  { to: "/test-cases", label: "Test cases", icon: FlaskConical, keywords: "testing" },
  { to: "/test-cases/review", label: "Review queue", icon: ClipboardCheck, keywords: "approve drafts" },
  { to: "/test-cases/import", label: "Import", icon: FileUp, keywords: "test cases csv spreadsheet" }
];

const accountDestinations: readonly Destination[] = [
  { to: "/settings", label: "Profile", icon: UserRound, isExact: true, keywords: "account sign out plugin" },
  { to: "/settings/ai-tokens", label: "AI tokens", icon: Bot, keywords: "assistant mcp prompt" },
  { to: "/settings/api-tokens", label: "API tokens", icon: UploadCloud, keywords: "automation upload ci" },
  { to: "/organisations", label: "Organisations", icon: Building2, isExact: true, keywords: "workspaces switch create join" }
];

const testingDestinations: readonly Destination[] = [
  { to: `${testingSettingsBase}/variables`, label: "Variables", icon: Variable },
  { to: `${testingSettingsBase}/environments`, label: "Environments", icon: Globe },
  { to: `${testingSettingsBase}/credentials`, label: "Credentials", icon: KeyRound, keywords: "sign in passwords" },
  { to: `${testingSettingsBase}/queries`, label: "Queries", icon: Database, keywords: "sql database" },
  { to: `${testingSettingsBase}/actions`, label: "Actions", icon: Zap, keywords: "macros" },
  { to: `${testingSettingsBase}/tags`, label: "Test tags", icon: Tags },
  { to: `${testingSettingsBase}/agent-notes`, label: "Agent notes", icon: NotebookPen },
  { to: `${testingSettingsBase}/ai-model`, label: "AI model", icon: Bot },
  { to: `${testingSettingsBase}/model-spend`, label: "AI spend", icon: CircleDollarSign, keywords: "cost price" },
  { to: `${testingSettingsBase}/runner-pools`, label: "Runner pools", icon: Server },
  { to: `${testingSettingsBase}/test-runs`, label: "Run limits", icon: Gauge },
  { to: `${testingSettingsBase}/notifications`, label: "Notifications", icon: Bell },
  { to: `${testingSettingsBase}/webhooks`, label: "Webhooks", icon: Webhook },
  { to: `${testingSettingsBase}/slack`, label: "Slack previews", icon: MessageSquare, keywords: "links cards workspace" }
];

function organisationDestinations(orgId: string): Destination[] {
  const base = `/organisations/${orgId}`;
  return [
    { to: base, label: "Members", icon: UsersRound, isExact: true, keywords: "people team" },
    { to: `${base}/roles`, label: "Roles", icon: ShieldCheck, keywords: "permissions" },
    { to: `${base}/invitations`, label: "Invitations", icon: Mail, keywords: "invite code join requests" },
    { to: `${base}/activity`, label: "Activity", icon: Activity, keywords: "audit log" },
    { to: `${base}/evidences`, label: "Recording tags", icon: Tag, keywords: "evidence labels" },
    { to: `${base}/storage`, label: "Storage", icon: HardDrive, keywords: "usage bucket s3 quota" },
    { to: `${base}/options`, label: "Options", icon: SlidersHorizontal, keywords: "leave delete transfer organisation" },
    { to: "/settings/migration", label: "Migration", icon: ArrowRightLeft, keywords: "move import export" }
  ];
}

/** The settings of the person, of one organisation, and of its test cases. */
export function settingsGroups(organisation: Pick<ApiOrganization, "id" | "name"> | null): DestinationGroup[] {
  return [
    { label: "Account", items: accountDestinations },
    ...(organisation ? [{ label: organisation.name, items: organisationDestinations(organisation.id) }] : []),
    { label: "Testing", items: testingDestinations }
  ];
}

export function isSettingsPath(pathname: string): boolean {
  return /^\/(settings|organisations|test-cases\/settings)(\/|$)/.test(pathname);
}

/** The organisation a settings address is about, if it names one. */
export function organisationIdFrom(pathname: string): string | null {
  return /^\/organisations\/([^/]+)/.exec(pathname)?.[1] ?? null;
}

/** The one destination a page belongs to: the longest address that contains it. */
export function currentDestination(destinations: readonly Destination[], pathname: string): Destination | null {
  // A run is reached from its test case.
  const path = pathname.startsWith("/test-runs") ? "/test-cases" : pathname;
  const matches = destinations.filter((item) => path === item.to || (!item.isExact && path.startsWith(`${item.to}/`)));
  return matches.reduce<Destination | null>((longest, item) => (longest && longest.to.length >= item.to.length ? longest : item), null);
}

/** Pages one level down say what they are part of; everything else needs only its title. */
export function parentOf(pathname: string): { to: string; label: string } | null {
  if (/^\/test-cases\/import\/[^/]+/.test(pathname)) return { to: "/test-cases/import", label: "Import" };
  if (pathname.startsWith("/test-runs/")) return { to: "/test-cases", label: "Test cases" };
  if (/^\/test-cases\/(?!settings|import|review)[^/]+/.test(pathname)) return { to: "/test-cases", label: "Test cases" };
  return null;
}

/** Pages that bring their own columns and scroll areas and use the full height. */
/** What a page one level down is called until it sets its own title. */
export function detailTitle(pathname: string): string | null {
  if (pathname.startsWith("/test-cases/import/")) return "Import batch";
  if (pathname.startsWith("/test-runs/")) return "Test run";
  if (parentOf(pathname)) return "Test case";
  return null;
}

export function isFillPage(pathname: string): boolean {
  if (pathname === "/evidence") return true;
  return /^\/(test-cases|test-runs)(\/|$)/.test(pathname) && !/^\/test-cases\/(settings|import|review)(\/|$)/.test(pathname);
}

/** Every word typed has to be somewhere in the name, its section or its keywords. */
export function findDestinations(groups: readonly DestinationGroup[], query: string): (Destination & { section: string })[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return groups.flatMap((group) =>
    group.items
      .filter((item) => {
        const text = `${item.label} ${group.label} ${item.keywords ?? ""}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .map((item) => ({ ...item, section: group.label }))
  );
}
