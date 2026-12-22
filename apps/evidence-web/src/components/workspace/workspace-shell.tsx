import React, { useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Link, useLocation } from "react-router";

import type { ApiOrganization } from "../../api";
import { cn } from "../../lib/cn";
import { useAccountProfile } from "../../queries";
import { PageHeaderSlotProvider } from "../page";
import { Separator } from "../ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "../ui/sidebar";
import { TooltipProvider } from "../ui/tooltip";
import { useUploadEvidence } from "../upload-evidence-button";
import { AppSidebar } from "./app-sidebar";
import { InviteRequiredScreen, isInviteRequiredError } from "./invite-required";
import { currentDestination, detailTitle, isFillPage, isSettingsPath, mainDestinations, organisationIdFrom, parentOf, settingsGroups } from "./navigation";
import { SearchPalette, useSearchShortcut } from "./search-palette";

function useTheme(): [boolean, () => void] {
  const [isDark, setDark] = useState(() => {
    if (typeof window === "undefined") return false;
    const stored = window.localStorage.getItem("jl-theme");
    if (stored === "dark") return true;
    if (stored === "light") return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    window.localStorage.setItem("jl-theme", isDark ? "dark" : "light");
  }, [isDark]);
  return [isDark, () => setDark((value) => !value)];
}

/** An organisation that is moving to another server takes no changes until it has arrived. */
export function isReadOnlyOrganisation(organisation: Pick<ApiOrganization, "migrationAccessState"> | undefined): boolean {
  const state = organisation?.migrationAccessState;
  return Boolean(state) && !["writable", "diverged"].includes(state ?? "");
}

type Crumb = { label: string; to?: string };
type PageName = { parent: Crumb | null; title: string };

function usePageName(pathname: string): PageName {
  const organizations = useAccountProfile().data?.organizations;
  return useMemo(() => {
    if (!isSettingsPath(pathname)) return { parent: parentOf(pathname), title: detailTitle(pathname) ?? currentDestination(mainDestinations, pathname)?.label ?? "" };
    const namedId = organisationIdFrom(pathname);
    const organisation = organizations?.find((candidate) => candidate.id === namedId) ?? organizations?.find((candidate) => candidate.isActive) ?? null;
    const groups = settingsGroups(organisation);
    const current = currentDestination(groups.flatMap((group) => group.items), pathname);
    const group = groups.find((candidate) => current !== null && candidate.items.some((item) => item.to === current.to));
    return { parent: group ? { label: group.label } : null, title: current?.label ?? "Settings" };
  }, [organizations, pathname]);
}

function ParentCrumb({ parent }: { parent: Crumb }): React.JSX.Element {
  return (
    <>
      {parent.to ? (
        <Link to={parent.to} className="hidden shrink-0 transition-colors hover:text-foreground sm:inline">
          {parent.label}
        </Link>
      ) : (
        <span className="hidden min-w-0 truncate sm:inline">{parent.label}</span>
      )}
      <ChevronRight aria-hidden className="hidden size-3.5 shrink-0 opacity-60 sm:inline" />
    </>
  );
}

function InsetHeader(props: { name: PageName; isHeading: boolean; titleRef: (node: HTMLSpanElement | null) => void; actionsRef: (node: HTMLDivElement | null) => void }): React.JSX.Element {
  const { parent, title } = props.name;
  // Settings pages have no title of their own: this one is their heading.
  const Title = props.isHeading ? "h1" : "span";
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-2 md:px-3">
      <SidebarTrigger className="-ml-0.5" />
      <Separator orientation="vertical" className="mr-1 h-4" />
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-muted-foreground">
        {parent ? <ParentCrumb parent={parent} /> : null}
        {/* <PageHeader> puts its title here; the name of the page shows until it does. */}
        <span ref={props.titleRef} aria-current="page" className="peer/title flex min-w-0 items-center empty:hidden" />
        <Title className="truncate text-sm font-medium leading-normal tracking-normal text-foreground peer-[:not(:empty)]/title:hidden">{title}</Title>
      </nav>
      <div ref={props.actionsRef} className="flex shrink-0 items-center gap-1.5" />
    </header>
  );
}

function ReadOnlyNotice({ organisation }: { organisation: ApiOrganization }): React.JSX.Element {
  const linkClass = "font-medium underline underline-offset-2";
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-4 border-b border-warning/30 bg-warning/10 px-4 py-1.5 text-sm text-foreground">
      This organisation is read-only while it moves to another server.
      <Link className={linkClass} to="/settings/migration">
        View migration
      </Link>
      {organisation.migrationDestinationWebOrigin ? (
        <a className={linkClass} href={organisation.migrationDestinationWebOrigin} rel="noreferrer" target="_blank">
          Open the new server
        </a>
      ) : null}
    </div>
  );
}

function PageArea({ pathname, children }: { pathname: string; children: React.ReactNode }): React.JSX.Element {
  if (isFillPage(pathname)) return <div className="flex min-h-0 flex-1 flex-col overflow-hidden [&>*]:min-h-0 [&>*]:flex-1">{children}</div>;
  return (
    <div className="jl-scroll min-h-0 flex-1 overflow-y-auto">
      <div className="flex min-h-full flex-col px-4 py-6 md:px-8">{children}</div>
    </div>
  );
}

export function WorkspaceShell({ children }: { children: React.ReactNode }): React.JSX.Element {
  const location = useLocation();
  const account = useAccountProfile();
  const organisation = account.data?.organizations.find((candidate) => candidate.id === account.data.activeOrgId);
  const isReadOnly = isReadOnlyOrganisation(organisation);
  const [isDark, toggleTheme] = useTheme();
  const [isSearchOpen, setSearchOpen] = useState(false);
  const [titleSlot, setTitleSlot] = useState<HTMLSpanElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);
  const slots = useMemo(() => ({ title: titleSlot, actions: actionsSlot }), [titleSlot, actionsSlot]);
  const name = usePageName(location.pathname);
  // Here and not in the search: an upload goes on after the search has closed.
  const upload = useUploadEvidence();
  useSearchShortcut(() => setSearchOpen((isOpen) => !isOpen));

  // The way out of the settings leads to where they were opened from.
  const [settingsBackTo, setSettingsBackTo] = useState("/evidence");
  const address = location.pathname + location.search;
  if (!isSettingsPath(location.pathname) && address !== settingsBackTo) setSettingsBackTo(address);

  // Signed in to Clerk but not registered: registration is invite-only.
  if (isInviteRequiredError(account.error)) return <InviteRequiredScreen />;

  // A recording gets the whole window, and the viewer brings its own header with the way back.
  const isRecording = /^\/evidence\/[^/]+/.test(location.pathname);

  return (
    <TooltipProvider>
      <SidebarProvider className="jl-app">
        {isRecording ? null : (
          <AppSidebar pathname={location.pathname} settingsBackTo={settingsBackTo} isDark={isDark} onToggleTheme={toggleTheme} onSearch={() => setSearchOpen(true)} />
        )}
        <SidebarInset className={cn(isRecording && "md:m-0 md:rounded-none md:border-0 md:shadow-none")}>
          {isRecording ? null : <InsetHeader name={name} isHeading={isSettingsPath(location.pathname)} titleRef={setTitleSlot} actionsRef={setActionsSlot} />}
          {isReadOnly && organisation ? <ReadOnlyNotice organisation={organisation} /> : null}
          <PageHeaderSlotProvider slots={slots}>
            {isRecording ? <div className="min-h-0 flex-1 overflow-hidden">{children}</div> : <PageArea pathname={location.pathname}>{children}</PageArea>}
          </PageHeaderSlotProvider>
        </SidebarInset>
        {isSearchOpen ? (
          <SearchPalette isDark={isDark} onToggleTheme={toggleTheme} onUpload={isReadOnly || upload.uploading ? undefined : upload.pick} onClose={() => setSearchOpen(false)} />
        ) : null}
        {upload.input}
      </SidebarProvider>
    </TooltipProvider>
  );
}
