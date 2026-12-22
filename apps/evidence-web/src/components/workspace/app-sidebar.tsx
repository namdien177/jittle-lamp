import React, { useEffect, useRef } from "react";
import { ArrowLeft, Inbox, Moon, Puzzle, Search, Settings, Sun } from "lucide-react";
import { Link } from "react-router";

import { UserButton } from "../../auth";
import { NotificationBell } from "../../notifications/notification-bell";
import { useAccountProfile } from "../../queries";
import { Kbd } from "../ui/kbd";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar
} from "../ui/sidebar";
import { currentDestination, isSettingsPath, mainDestinations, organisationIdFrom, settingsGroups, type Destination } from "./navigation";
import { OrgSwitcher } from "./org-switcher";
import { searchShortcutLabel } from "./search-palette";

const CHROME_EXTENSION_URL = "https://chromewebstore.google.com/detail/ddllejobfkkbmijlflllnnfihfbmhmfh";

function DestinationMenu(props: { destinations: readonly Destination[]; current: Destination | null }): React.JSX.Element {
  return (
    <SidebarMenu>
      {props.destinations.map((destination) => {
        const Icon = destination.icon;
        const isCurrent = destination.to === props.current?.to;
        return (
          <SidebarMenuItem key={destination.to}>
            <SidebarMenuButton render={<Link to={destination.to} aria-current={isCurrent ? "page" : undefined} />} isActive={isCurrent} tooltip={destination.label}>
              <Icon aria-hidden />
              <span>{destination.label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

function InboxItem(): React.JSX.Element {
  return (
    <SidebarMenuItem>
      <NotificationBell side="right" align="start">
        {(trigger, state) => (
          <>
            <SidebarMenuButton render={trigger} aria-label={state.label} tooltip="Inbox">
              <Inbox aria-hidden />
              <span>Inbox</span>
            </SidebarMenuButton>
            {state.badge ? <SidebarMenuBadge className="bg-primary/15 text-foreground">{state.badge}</SidebarMenuBadge> : null}
          </>
        )}
      </NotificationBell>
    </SidebarMenuItem>
  );
}

function SidebarUser(props: { isDark: boolean; onToggleTheme: () => void }): React.JSX.Element {
  const user = useAccountProfile().data?.user;
  return (
    <div className="flex items-center gap-2 group-data-[collapsible=icon]:flex-col">
      <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
        <UserButton />
        <div className="min-w-0 group-data-[collapsible=icon]:hidden">
          <p className="truncate text-sm font-medium text-foreground">{user?.displayName ?? "Signed in"}</p>
          <p className="truncate text-xs text-muted-foreground">{user?.email ?? ""}</p>
        </div>
      </div>
      <SidebarMenuButton onClick={props.onToggleTheme} aria-label="Toggle theme" tooltip={props.isDark ? "Light theme" : "Dark theme"} className="size-7 shrink-0 justify-center p-0">
        {props.isDark ? <Sun aria-hidden /> : <Moon aria-hidden />}
      </SidebarMenuButton>
    </div>
  );
}

function MainNavigation(props: { pathname: string; onSearch: () => void }): React.JSX.Element {
  return (
    <>
      <SidebarHeader className="gap-2 pb-1 pt-2.5">
        <SidebarMenu>
          <SidebarMenuItem>
            <OrgSwitcher />
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={props.onSearch} tooltip="Search">
              <Search aria-hidden />
              <span>Search</span>
            </SidebarMenuButton>
            <SidebarMenuBadge>
              <Kbd className="bg-transparent">{searchShortcutLabel}</Kbd>
            </SidebarMenuBadge>
          </SidebarMenuItem>
          <InboxItem />
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="pt-2">
        <nav aria-label="Main" className="px-2">
          <DestinationMenu destinations={mainDestinations} current={currentDestination(mainDestinations, props.pathname)} />
        </nav>
      </SidebarContent>
    </>
  );
}

function SettingsNavigation(props: { pathname: string; backTo: string }): React.JSX.Element {
  const organizations = useAccountProfile().data?.organizations ?? [];
  const namedId = organisationIdFrom(props.pathname);
  // An organisation's own pages list that organisation, also when another one is active.
  const organisation = organizations.find((candidate) => candidate.id === namedId) ?? organizations.find((candidate) => candidate.isActive) ?? null;
  const groups = settingsGroups(organisation);
  const current = currentDestination(groups.flatMap((group) => group.items), props.pathname);
  const listRef = useRef<HTMLElement | null>(null);
  // The list is longer than a small window: keep the open page in sight, also once the organisation's group arrives.
  useEffect(() => {
    listRef.current?.querySelector("[aria-current=page]")?.scrollIntoView({ block: "nearest" });
  }, [current?.to, organisation?.id]);
  return (
    <>
      <SidebarHeader className="pb-1 pt-2.5">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton render={<Link to={props.backTo} aria-label="Back from settings" />} tooltip="Back" className="h-8 text-foreground">
              <ArrowLeft aria-hidden />
              <span className="font-semibold">Settings</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="pt-1">
        <nav ref={listRef} aria-label="Settings">
          {groups.map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel className="truncate">{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <DestinationMenu destinations={group.items} current={current} />
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
    </>
  );
}

export function AppSidebar(props: { pathname: string; settingsBackTo: string; isDark: boolean; onToggleTheme: () => void; onSearch: () => void }): React.JSX.Element {
  const { pathname } = props;
  const { setOpenMobile } = useSidebar();
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);
  const isSettings = isSettingsPath(pathname);
  return (
    <Sidebar>
      {isSettings ? <SettingsNavigation pathname={pathname} backTo={props.settingsBackTo} /> : <MainNavigation pathname={pathname} onSearch={props.onSearch} />}
      <SidebarFooter className="gap-2">
        {isSettings ? null : (
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton render={<Link to="/settings" />} tooltip="Settings">
                <Settings aria-hidden />
                <span>Settings</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton render={<a href={CHROME_EXTENSION_URL} target="_blank" rel="noreferrer" />} tooltip="Get the browser extension">
                <Puzzle aria-hidden />
                <span>Browser extension</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
        <SidebarUser isDark={props.isDark} onToggleTheme={props.onToggleTheme} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
