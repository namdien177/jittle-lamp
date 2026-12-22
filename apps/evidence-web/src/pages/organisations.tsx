import React, { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import {
  Navigate,
  Outlet,
  Link,
  useNavigate,
  useOutletContext,
  useParams,
  useSearchParams,
} from "react-router";
import { z } from "zod/v4";
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Copy,
  KeyRound,
  Mail,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  Users,
} from "lucide-react";

import { useAuth } from "../auth";
import {
  api,
  type ApiActivityLog,
  type ApiEvidenceSummary,
  type ApiEvidenceTag,
  type ApiInvitationCode,
  type ApiJoinRequest,
  type ApiMember,
  type ApiOrgSummary,
  type ApiOrganizationRole,
  type FetchToken,
  type OrganizationPermission,
  type OrganizationRoleKey,
} from "../api";
import { SettingsLayout, SettingsSection, SettingsSections } from "../components/page";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Field } from "../components/ui/field";
import { SimpleSelect } from "../components/ui/select";
import { ConfirmDialog, SimpleDialog } from "../components/ui/dialog";
import { EmptyState } from "../components/ui/empty";
import { Skeleton } from "../components/ui/skeleton";
import { cn } from "../lib/cn";
import { PersonAvatar } from "../library/recording-bits";
import { ErrorNote, Toggle } from "../test-cases/admin-ui";
import { groupPermissions, permissionInfo } from "./organisation-permissions";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/table";
import {
  useAcceptInvitation,
  useAccountProfile,
  useCreateEvidenceTag,
  useCreateInvitation,
  useCreateInvitationCode,
  useCreateOrganization,
  useDeleteOrganization,
  useDeleteEvidenceTag,
  useDeleteInvitationCode,
  useDeleteEvidence,
  useEvidenceTags,
  useEvidences,
  useLeaveOrganization,
  useOrganizationActivity,
  useOrganizationInvitations,
  useOrganizationJoinRequests,
  useOrganizationMembers,
  useOrganizationRoles,
  useOrganizations,
  useRemoveMember,
  useReviewJoinRequest,
  useSelectActiveOrganization,
  useSetInvitationCodeLocked,
  useUpdateOrganizationRole,
  useUpdateOrganizationSettings,
  useUpdateEvidenceTag,
  useUpdateMemberRole,
} from "../queries";
import { useToast } from "../toast";
import { copyToClipboard } from "../utils";
import { Hint } from "../components/ui/tooltip";

type SortKey = "name" | "joinedAt" | "role";
type RoleFilter = "all" | OrganizationRoleKey;

const createOrgSchema = z.object({
  name: z.string().trim().min(1, "Organisation name is required.").max(100),
});
const acceptInvitationSchema = z.object({
  token: z.string().trim().min(1, "Invitation code is required."),
  password: z.string().optional(),
});
const codeSchema = z.object({
  label: z.string().trim().min(1, "Label is required.").max(80),
  role: z.enum(["admin", "moderator", "developer", "qa_engineer"]),
  password: z.string().optional(),
  emailDomain: z
    .string()
    .trim()
    .transform((value) => value.replace(/^@/, "").toLowerCase())
    .pipe(
      z.union([
        z.literal(""),
        z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Use a valid domain."),
      ]),
    ),
  expiresDays: z.string().regex(/^\d*$/, "Use whole days only."),
  guestDays: z.string(),
});
const directInvitationSchema = z.object({
  email: z.string().trim().email("Use a valid email address."),
  role: z.enum(["admin", "moderator", "developer", "qa_engineer"]),
  expiresDays: z.string().regex(/^\d+$/, "Use whole days only."),
});
const evidenceTagFormSchema = z.object({
  name: z.string().trim().min(1, "Tag name is required.").max(40),
  color: z.string().trim().min(1, "Color is required."),
});

type CreateOrgValues = z.infer<typeof createOrgSchema>;
type AcceptInvitationValues = z.infer<typeof acceptInvitationSchema>;
type CodeValues = z.infer<typeof codeSchema>;
type DirectInvitationValues = z.infer<typeof directInvitationSchema>;
type EvidenceTagFormValues = z.infer<typeof evidenceTagFormSchema>;

const sortOptions: Array<{ label: string; value: SortKey }> = [
  { label: "Name", value: "name" },
  { label: "Date joined", value: "joinedAt" },
  { label: "Role", value: "role" },
];
const roleFilterOptions: Array<{ label: string; value: RoleFilter }> = [
  { label: "All roles", value: "all" },
  { label: "Admin", value: "admin" },
  { label: "Moderator", value: "moderator" },
  { label: "QA Engineer", value: "qa_engineer" },
  { label: "Developer", value: "developer" },
];
const editableRoleOptions: Array<{
  label: string;
  value: OrganizationRoleKey;
}> = [
  { label: "Admin", value: "admin" },
  { label: "Moderator", value: "moderator" },
  { label: "QA Engineer", value: "qa_engineer" },
  { label: "Developer", value: "developer" },
];
const guestDayOptions: Array<{ label: string; value: string }> = [
  { label: "Permanent", value: "" },
  { label: "1 day", value: "1" },
  { label: "3 days", value: "3" },
  { label: "7 days", value: "7" },
  { label: "14 days", value: "14" },
  { label: "30 days", value: "30" },
];

function relTime(value: number): string {
  const diff = Date.now() - value;
  const day = 24 * 60 * 60 * 1000;
  if (Math.abs(diff) < day) return "today";
  const days = Math.round(Math.abs(diff) / day);
  return diff >= 0 ? `${days}d ago` : `in ${days}d`;
}

function memberName(member: ApiMember): string {
  const fullName = [member.firstName, member.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();
  return fullName || member.displayName || member.email || "Unknown user";
}

function evidenceMethodLabel(method: string): string {
  return method.replace(/[._-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function RecordingSources({ members }: { members: ApiMember[] }): React.JSX.Element | null {
  const methods = new Map<string, number>();
  for (const member of members) for (const method of member.evidenceMethods) methods.set(method, (methods.get(method) ?? 0) + member.evidenceCount);
  const rows = [...methods.entries()].sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map(([, count]) => count));
  if (rows.length === 0) return null;
  return (
    <SettingsSection title="How they record" description="Recordings of the members on this page, by where they came from.">
      <ul className="grid gap-2.5">
        {rows.map(([method, count]) => (
          <li key={method} className="flex items-center gap-3 text-sm">
            <span className="w-32 truncate">{evidenceMethodLabel(method)}</span>
            <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-foreground/40" style={{ width: `${(count / max) * 100}%` }} />
            </span>
            <span className="w-12 text-right tabular-nums text-muted-foreground">{count.toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

function PagerButtons(props: { page: number; hasNext: boolean; onPage: (page: number) => void }): React.JSX.Element {
  return (
    <span className="flex items-center gap-1">
      <Hint label="Previous page">
        <Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={props.page <= 1} onClick={() => props.onPage(props.page - 1)}>
          <ChevronLeft aria-hidden />
        </Button>
      </Hint>
      <Hint label="Next page">
        <Button variant="ghost" size="icon-sm" aria-label="Next page" disabled={!props.hasNext} onClick={() => props.onPage(props.page + 1)}>
          <ChevronRight aria-hidden />
        </Button>
      </Hint>
    </span>
  );
}

function roleLabel(role: string): string {
  if (role === "admin") return "Admin";
  if (role === "moderator") return "Moderator";
  if (role === "qa_engineer") return "QA Engineer";
  if (role === "developer") return "Developer";
  return role;
}

/** The role as plain text: a coloured badge on every row says nothing. */
function RoleName({ role }: { role: string }): React.JSX.Element {
  return <span className="text-sm text-muted-foreground">{roleLabel(role)}</span>;
}

function getInviteUrl(code: string): string {
  return `${window.location.origin}/join?code=${encodeURIComponent(code)}`;
}

function canManageOthersEvidence(role: string | undefined): boolean {
  return role === "owner" || role === "admin" || role === "moderator";
}

function sortOrganizations(
  orgs: ApiOrgSummary[],
  activeOrgId: string | null,
  sort: SortKey,
): ApiOrgSummary[] {
  return [...orgs].sort((a, b) => {
    if (a.id === activeOrgId) return -1;
    if (b.id === activeOrgId) return 1;
    if (sort === "name") return a.name.localeCompare(b.name);
    if (sort === "role")
      return a.role.localeCompare(b.role) || a.name.localeCompare(b.name);
    return a.joinedAt - b.joinedAt;
  });
}

/* ── List ─────────────────────────────────────────────────────────────────── */

export function OrganisationsListPage(): React.JSX.Element {
  const navigate = useNavigate();
  const toast = useToast();
  const profileQuery = useAccountProfile();
  const orgsQuery = useOrganizations();
  const selectActiveOrganization = useSelectActiveOrganization();
  const [sort, setSort] = useState<SortKey>("name");
  const [showCreate, setShowCreate] = useState(false);
  const [showAccept, setShowAccept] = useState(false);

  const orgs = orgsQuery.data?.organizations ?? [];
  const activeOrgId = profileQuery.data?.activeOrgId ?? null;
  const ordered = useMemo(
    () => sortOrganizations(orgs, activeOrgId, sort),
    [activeOrgId, orgs, sort],
  );
  const loading = profileQuery.isPending || orgsQuery.isPending;
  const busy = selectActiveOrganization.isPending;
  const error =
    profileQuery.error instanceof Error
      ? profileQuery.error.message
      : orgsQuery.error instanceof Error
        ? orgsQuery.error.message
        : selectActiveOrganization.error instanceof Error
          ? selectActiveOrganization.error.message
          : null;

  const activate = async (id: string): Promise<void> => {
    await selectActiveOrganization.mutateAsync(id);
    toast.success("Organisation switched");
  };

  return (
    <SettingsLayout>
      <SettingsSection
        title="Organisations"
        description="New recordings go to the active organisation. Everyone in it can open them."
        bodyClassName="p-0"
        actions={
          <>
            <div className="w-36">
              <SimpleSelect ariaLabel="Order organisations" size="sm" options={sortOptions} value={sort} onValueChange={setSort} />
            </div>
            <Button variant="outline" size="sm" onClick={() => setShowAccept(true)}>
              <KeyRound aria-hidden />
              Accept invite
            </Button>
            <Button size="sm" onClick={() => setShowCreate(true)}>
              <Plus aria-hidden />
              Create
            </Button>
          </>
        }
      >
        <ErrorNote error={error} className="m-3" />
        {loading ? (
          <div className="grid gap-2 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : ordered.length === 0 ? (
          <EmptyState
            className="border-0"
            icon={<Building2 aria-hidden />}
            title="No organisations yet"
            description="Create one, or accept an invitation to join your team's."
          />
        ) : (
          <ul className="divide-y divide-border">
            {ordered.map((org) => (
              <OrganisationRow
                key={org.id}
                org={org}
                isActive={org.id === activeOrgId}
                isBusy={busy}
                onActivate={() =>
                  void activate(org.id).catch((err) =>
                    toast.error("Could not switch organisation", err instanceof Error ? err.message : undefined),
                  )
                }
              />
            ))}
          </ul>
        )}
      </SettingsSection>

      {showCreate ? (
        <CreateOrganizationDialog
          onClose={() => setShowCreate(false)}
          onCreated={(created) => {
            setShowCreate(false);
            navigate(`/organisations/${created.id}`);
          }}
        />
      ) : null}
      {showAccept ? (
        <AcceptInvitationDialog
          onClose={() => setShowAccept(false)}
          onAccepted={(id) => {
            setShowAccept(false);
            navigate(`/organisations/${id}`);
          }}
        />
      ) : null}
    </SettingsLayout>
  );
}

function OrganisationRow(props: { org: ApiOrgSummary; isActive: boolean; isBusy: boolean; onActivate: () => void }): React.JSX.Element {
  const { org } = props;
  const facts = [
    `${org.memberCount.toLocaleString()} member${org.memberCount === 1 ? "" : "s"}`,
    `${org.evidenceCount.toLocaleString()} recording${org.evidenceCount === 1 ? "" : "s"}`,
    `${org.commentCount.toLocaleString()} comment${org.commentCount === 1 ? "" : "s"}`,
  ];
  return (
    <li className="relative flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60">
      <PersonAvatar name={org.name} className="size-9 rounded-md text-xs" />
      <div className="min-w-0 flex-1">
        {/* The link covers the row; the button sits above it. */}
        <Link to={`/organisations/${org.id}`} className="truncate font-medium text-foreground outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
          {org.name}
        </Link>
        <p className="truncate text-sm text-muted-foreground">
          {org.isPersonal ? "Personal, " : ""}
          {facts.join(", ")}
        </p>
      </div>
      <span className="hidden sm:inline">
        <RoleName role={org.role} />
      </span>
      {props.isActive ? (
        <Badge variant="brand">Active</Badge>
      ) : (
        <Button variant="outline" size="sm" className="relative" disabled={props.isBusy} onClick={props.onActivate}>
          Switch to it
        </Button>
      )}
    </li>
  );
}

/* ── Detail layout (nested routes) ──────────────────────────────────────────── */

type OrgOutletContext = {
  orgId: string;
  org: ApiOrgSummary | null;
  activeOrgId: string | null;
  canManage: boolean;
  canAdmin: boolean;
  canReviewRequests: boolean;
  setError: (error: string | null) => void;
};

export function OrganisationDetailLayout(): React.JSX.Element {
  const { orgId = "" } = useParams();
  const profileQuery = useAccountProfile();
  const orgsQuery = useOrganizations();
  const [error, setError] = useState<string | null>(null);
  const orgs = orgsQuery.data?.organizations ?? [];
  const activeOrgId = profileQuery.data?.activeOrgId ?? null;
  const org = orgs.find((candidate) => candidate.id === orgId) ?? null;
  const canAdmin = org?.role === "admin";
  const canReviewRequests = org?.role === "admin" || org?.role === "moderator";
  const canManage = canAdmin || canReviewRequests;

  if (!org && orgsQuery.isSuccess)
    return <Navigate to="/organisations" replace />;

  const queryError =
    profileQuery.error instanceof Error
      ? profileQuery.error.message
      : orgsQuery.error instanceof Error
        ? orgsQuery.error.message
        : null;

  const context: OrgOutletContext = {
    orgId,
    org,
    activeOrgId,
    canManage,
    canAdmin,
    canReviewRequests,
    setError,
  };

  return (
    <SettingsLayout>
      <InactiveOrganisationNotice org={org} activeOrgId={activeOrgId} />
      <ErrorNote error={error ?? queryError} className="mb-5" />
      <Outlet context={context} />
    </SettingsLayout>
  );
}

/** These settings can be about another organisation than the one whose recordings are open. */
function InactiveOrganisationNotice(props: { org: ApiOrgSummary | null; activeOrgId: string | null }): React.JSX.Element | null {
  const { org, activeOrgId } = props;
  const toast = useToast();
  const selectActiveOrganization = useSelectActiveOrganization();
  if (!org || !activeOrgId || org.id === activeOrgId) return null;
  return (
    <div role="note" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 px-4 py-2.5 text-sm">
      <span>These are the settings of {org.name}. You are working in another organisation.</span>
      <Button
        variant="outline"
        size="sm"
        disabled={selectActiveOrganization.isPending}
        onClick={() =>
          selectActiveOrganization.mutate(org.id, {
            onSuccess: () => toast.success(`Switched to ${org.name}`),
            onError: (err) => toast.error("Could not switch organisation", err.message),
          })
        }
      >
        Switch to {org.name}
      </Button>
    </div>
  );
}

function useOrgContext(): OrgOutletContext {
  return useOutletContext<OrgOutletContext>();
}

/* ── Members tab ────────────────────────────────────────────────────────────── */

export function OrgMembersTab(): React.JSX.Element {
  const ctx = useOrgContext();
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [page, setPage] = useState(1);
  const [removing, setRemoving] = useState<ApiMember | null>(null);
  const localUserId = useAccountProfile().data?.localUserId;
  const trimmedSearch = search.trim();
  const membersQuery = useOrganizationMembers(ctx.orgId, {
    role: roleFilter,
    page,
    limit: 20,
    ...(trimmedSearch ? { search: trimmedSearch } : {}),
  });
  const updateMemberRole = useUpdateMemberRole();
  const removeMemberMutation = useRemoveMember();
  const result = membersQuery.data ?? {
    members: [],
    total: 0,
    page: 1,
    limit: 20,
  };
  const pages = Math.max(1, Math.ceil(result.total / result.limit));
  const busy = updateMemberRole.isPending || removeMemberMutation.isPending;
  const loading = membersQuery.isPending;
  const memberError =
    membersQuery.error instanceof Error
      ? membersQuery.error.message
      : updateMemberRole.error instanceof Error
        ? updateMemberRole.error.message
        : removeMemberMutation.error instanceof Error
          ? removeMemberMutation.error.message
          : null;

  const updateRole = async (
    member: ApiMember,
    role: OrganizationRoleKey,
  ): Promise<void> => {
    ctx.setError(null);
    await updateMemberRole.mutateAsync({
      orgId: ctx.orgId,
      membershipId: member.membershipId,
      role,
    });
  };

  const removeMember = async (member: ApiMember): Promise<void> => {
    ctx.setError(null);
    await removeMemberMutation.mutateAsync({
      orgId: ctx.orgId,
      membershipId: member.membershipId,
    });
  };

  const hasGuests = result.members.some((member) => member.guestExpiresAt);
  const columns = 5 + (hasGuests ? 1 : 0) + (ctx.canAdmin ? 1 : 0);

  return (
    <SettingsSections>
      <SettingsSection
        title="Members"
        description={ctx.org ? `${ctx.org.memberCount.toLocaleString()} in ${ctx.org.name}. Your role is ${roleLabel(ctx.org.role)}.` : undefined}
        bodyClassName="p-0"
        actions={
          <>
            <span className="relative block w-52">
              <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                aria-label="Search members"
                placeholder="Search members"
                className="h-7 pl-8"
                onChange={(e) => {
                  setPage(1);
                  setSearch(e.currentTarget.value);
                }}
              />
            </span>
            <span className="block w-36">
              <SimpleSelect
                ariaLabel="Filter members by role"
                size="sm"
                options={roleFilterOptions}
                value={roleFilter}
                onValueChange={(v) => {
                  setPage(1);
                  setRoleFilter(v);
                }}
              />
            </span>
          </>
        }
      >
        <ErrorNote error={memberError} className="m-3" />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Name</TableHead>
              <TableHead>Role</TableHead>
              <TableHead className="hidden text-right md:table-cell">Recordings</TableHead>
              <TableHead className="hidden text-right md:table-cell">Comments</TableHead>
              <TableHead className="hidden md:table-cell">Joined</TableHead>
              {hasGuests ? <TableHead className="hidden md:table-cell">Access ends</TableHead> : null}
              {ctx.canAdmin ? (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading
              ? [0, 1, 2].map((i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={columns} className="px-4">
                      <Skeleton className="h-9 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              : result.members.map((member) => (
                  <TableRow key={member.membershipId}>
                    <TableCell className="pl-4">
                      <span className="flex items-center gap-3">
                        <PersonAvatar name={memberName(member)} className="size-7" />
                        <span className="min-w-0">
                          <span className="block font-medium text-foreground">{memberName(member)}</span>
                          <span className="block text-xs text-muted-foreground">{member.email ?? "No email"}</span>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      {ctx.canAdmin ? (
                        <span className="block w-36">
                          <SimpleSelect
                            ariaLabel={`Change role for ${memberName(member)}`}
                            size="sm"
                            options={editableRoleOptions}
                            value={member.role as OrganizationRoleKey}
                            disabled={busy}
                            onValueChange={(v) =>
                              void updateRole(member, v).catch((err) => ctx.setError(err instanceof Error ? err.message : "Could not change the role."))
                            }
                          />
                        </span>
                      ) : (
                        <RoleName role={member.role} />
                      )}
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums text-muted-foreground md:table-cell">{member.evidenceCount.toLocaleString()}</TableCell>
                    <TableCell className="hidden text-right tabular-nums text-muted-foreground md:table-cell">{member.commentCount.toLocaleString()}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">{relTime(member.joinedAt)}</TableCell>
                    {hasGuests ? (
                      <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">{member.guestExpiresAt ? relTime(member.guestExpiresAt) : "Never"}</TableCell>
                    ) : null}
                    {ctx.canAdmin ? (
                      <TableCell className="pr-3 text-right">
                        {/* Nobody can remove themselves; Options has "Leave". */}
                        {member.userId === localUserId ? (
                          <span className="px-2.5 text-muted-foreground">You</span>
                        ) : (
                          <Button variant="ghost" size="sm" disabled={busy} aria-label={`Remove ${memberName(member)}`} onClick={() => setRemoving(member)}>
                            Remove
                          </Button>
                        )}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
            {!loading && result.members.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns} className="py-10 text-center text-muted-foreground">
                  No members match this filter.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        {pages > 1 ? (
          <div className="flex items-center justify-between gap-3 border-t border-border py-2 pl-4 pr-3 text-sm text-muted-foreground">
            Page {page} of {pages}
            <PagerButtons page={page} hasNext={page < pages} onPage={setPage} />
          </div>
        ) : null}
      </SettingsSection>
      <RecordingSources members={result.members} />
      <ConfirmDialog
        open={removing !== null}
        destructive
        title={`Remove ${removing ? memberName(removing) : "member"}?`}
        description="They lose access to this organisation. Their recordings stay."
        confirmLabel="Remove"
        busy={removeMemberMutation.isPending}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (!removing) return;
          void removeMember(removing)
            .catch((err) => ctx.setError(err instanceof Error ? err.message : "Could not remove the member."))
            .finally(() => setRemoving(null));
        }}
      />
    </SettingsSections>
  );
}

/* ── Invitations tab ────────────────────────────────────────────────────────── */

export function OrgInvitationsTab(): React.JSX.Element {
  const ctx = useOrgContext();
  const toast = useToast();
  const [showCreate, setShowCreate] = useState(false);
  const [showDirectInvite, setShowDirectInvite] = useState(false);
  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [createdDirectToken, setCreatedDirectToken] = useState<string | null>(
    null,
  );
  const [deletingCode, setDeletingCode] = useState<ApiInvitationCode | null>(null);
  const invitationsQuery = useOrganizationInvitations(
    ctx.orgId,
    ctx.canReviewRequests,
  );
  const createInvitation = useCreateInvitation();
  const createInvitationCode = useCreateInvitationCode();
  const setInvitationCodeLocked = useSetInvitationCodeLocked();
  const deleteInvitationCode = useDeleteInvitationCode();
  const invitations = invitationsQuery.data?.invitations ?? [];
  const codes = invitationsQuery.data?.codes ?? [];
  const busy =
    createInvitation.isPending ||
    createInvitationCode.isPending ||
    setInvitationCodeLocked.isPending ||
    deleteInvitationCode.isPending;
  const invitationError =
    invitationsQuery.error instanceof Error
      ? invitationsQuery.error.message
      : createInvitation.error instanceof Error
        ? createInvitation.error.message
        : createInvitationCode.error instanceof Error
          ? createInvitationCode.error.message
          : setInvitationCodeLocked.error instanceof Error
            ? setInvitationCodeLocked.error.message
            : deleteInvitationCode.error instanceof Error
              ? deleteInvitationCode.error.message
              : null;
  const form = useForm<CodeValues>({
    resolver: zodResolver(codeSchema),
    defaultValues: {
      label: "Team onboarding",
      role: "developer",
      password: "",
      emailDomain: "",
      expiresDays: "",
      guestDays: "",
    },
  });
  const directForm = useForm<DirectInvitationValues>({
    resolver: zodResolver(directInvitationSchema),
    defaultValues: {
      email: "",
      role: "developer",
      expiresDays: "7",
    },
  });

  if (!ctx.canReviewRequests) {
    return (
      <EmptyState
        icon={<Users aria-hidden />}
        title="Member access"
        description="Moderators and admins manage invitation links for this organisation."
      />
    );
  }

  const createCode = async (values: CodeValues): Promise<void> => {
    ctx.setError(null);
    try {
      const result = await createInvitationCode.mutateAsync({
        orgId: ctx.orgId,
        body: {
          label: values.label,
          role: values.role,
          emailDomain: values.emailDomain || null,
          expiresAt: values.expiresDays
            ? Date.now() + Number(values.expiresDays) * 86400000
            : null,
          guestExpiresAfterDays: values.guestDays
            ? Number(values.guestDays)
            : null,
          ...(values.password?.trim()
            ? { password: values.password.trim() }
            : {}),
        },
      });
      setCreatedCode(result.code.code);
      form.setValue("password", "");
      setShowCreate(false);
      toast.success("Invitation code created");
    } catch (err) {
      ctx.setError(
        err instanceof Error
          ? err.message
          : "Unable to create invitation code.",
      );
    }
  };

  const createDirectInvite = async (
    values: DirectInvitationValues,
  ): Promise<void> => {
    ctx.setError(null);
    try {
      const result = await createInvitation.mutateAsync({
        orgId: ctx.orgId,
        body: {
          email: values.email,
          role: values.role,
          ttlMs: Number(values.expiresDays) * 86400000,
        },
      });
      setCreatedDirectToken(result.invitation.token);
      directForm.reset({ email: "", role: "developer", expiresDays: "7" });
      setShowDirectInvite(false);
      toast.success("Invitation created");
    } catch (err) {
      ctx.setError(
        err instanceof Error ? err.message : "Unable to create invitation.",
      );
    }
  };

  const copyInvite = async (
    code: string,
    kind: "link" | "code",
  ): Promise<void> => {
    try {
      await copyToClipboard(kind === "link" ? getInviteUrl(code) : code);
      toast.success(kind === "link" ? "Invitation link copied" : "Code copied");
    } catch {
      toast.error("Unable to copy to the clipboard.");
    }
  };

  const toggleCode = async (code: ApiInvitationCode): Promise<void> => {
    ctx.setError(null);
    try {
      await setInvitationCodeLocked.mutateAsync({
        orgId: ctx.orgId,
        codeId: code.id,
        locked: !code.lockedAt,
      });
    } catch (err) {
      ctx.setError(
        err instanceof Error
          ? err.message
          : "Unable to update invitation code.",
      );
    }
  };

  const deleteCode = async (code: ApiInvitationCode): Promise<void> => {
    ctx.setError(null);
    try {
      await deleteInvitationCode.mutateAsync({
        orgId: ctx.orgId,
        codeId: code.id,
      });
    } catch (err) {
      ctx.setError(
        err instanceof Error
          ? err.message
          : "Unable to delete invitation code.",
      );
    }
  };

  const roleValue = form.watch("role");
  const guestDaysValue = form.watch("guestDays");
  const directRoleValue = directForm.watch("role");

  return (
    <SettingsSections>
      <JoinRequestsPanel
        orgId={ctx.orgId}
        enabled={ctx.canReviewRequests}
        setError={ctx.setError}
      />
      <SettingsSection
        title="Invitation codes"
        description="Anyone with the code or its link can join with the role you choose. Up to 3 codes."
        bodyClassName="p-0"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setShowDirectInvite(true)} disabled={busy}>
              <Mail aria-hidden />
              Invite by email
            </Button>
            <Button size="sm" onClick={() => setShowCreate(true)} disabled={busy || codes.length >= 3}>
              <Plus aria-hidden />
              Create code
            </Button>
          </>
        }
      >
        <ErrorNote error={invitationError} className="m-3" />
        {createdCode ? (
          <NewInvitation title="Your new code is ready" code={createdCode} onCopyLink={() => void copyInvite(createdCode, "link")} onDone={() => setCreatedCode(null)} />
        ) : null}
        {createdDirectToken ? (
          <NewInvitation title="Your new invitation is ready" code={createdDirectToken} onCopyLink={() => void copyInvite(createdDirectToken, "link")} onDone={() => setCreatedDirectToken(null)} />
        ) : null}
        {invitationsQuery.isPending ? (
          <div className="grid gap-2 p-4">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : codes.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">No codes yet. Create one to invite your team with a link.</p>
        ) : (
          <ul className="divide-y divide-border">
            {codes.map((code) => (
              <InvitationCodeRow
                key={code.id}
                code={code}
                isBusy={busy}
                onCopy={(kind) => void copyInvite(code.code ?? "", kind)}
                onToggleLock={() => void toggleCode(code)}
                onDelete={() => setDeletingCode(code)}
              />
            ))}
          </ul>
        )}
      </SettingsSection>

      {invitations.length > 0 ? (
        <SettingsSection title="Invited by email" bodyClassName="p-0">
          <ul className="divide-y divide-border text-sm">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="flex items-center gap-4 px-4 py-2.5">
                <span className="min-w-0 flex-1 truncate font-medium">{invitation.email}</span>
                <RoleName role={invitation.role} />
                <span className="w-20 text-right capitalize text-muted-foreground">{invitation.status}</span>
              </li>
            ))}
          </ul>
        </SettingsSection>
      ) : null}

      <ConfirmDialog
        open={deletingCode !== null}
        destructive
        title={`Delete "${deletingCode?.label ?? "code"}"?`}
        description="The code and its link stop working. People who already joined stay."
        confirmLabel="Delete"
        busy={deleteInvitationCode.isPending}
        onCancel={() => setDeletingCode(null)}
        onConfirm={() => {
          if (!deletingCode) return;
          void deleteCode(deletingCode).finally(() => setDeletingCode(null));
        }}
      />

      {showCreate ? (
        <SimpleDialog
          title="Create invitation code"
          description="Generate a reusable code your teammates can redeem to join."
          onClose={() => setShowCreate(false)}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowCreate(false)}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() => void form.handleSubmit(createCode)()}
                disabled={busy}
              >
                {busy ? "Creating…" : "Create"}
              </Button>
            </>
          }
        >
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void form.handleSubmit(createCode)(e);
            }}
          >
            <Field
              label="Label"
              error={form.formState.errors.label?.message}
              className="sm:col-span-2"
            >
              <Input autoFocus {...form.register("label")} />
            </Field>
            <Field label="Role">
              <SimpleSelect
                ariaLabel="Invitation role"
                options={editableRoleOptions}
                value={roleValue}
                onValueChange={(v) =>
                  form.setValue("role", v, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
              />
            </Field>
            <Field label="Password">
              <Input
                type="password"
                placeholder="Optional"
                {...form.register("password")}
              />
            </Field>
            <Field
              label="Email domain"
              error={form.formState.errors.emailDomain?.message}
            >
              <Input
                placeholder="littlelives.com"
                {...form.register("emailDomain")}
              />
            </Field>
            <Field
              label="Code expires (days)"
              error={form.formState.errors.expiresDays?.message}
            >
              <Input
                type="number"
                min="1"
                placeholder="No expiry"
                {...form.register("expiresDays")}
              />
            </Field>
            <Field label="Guest duration" className="sm:col-span-2">
              <SimpleSelect
                ariaLabel="Guest duration"
                options={guestDayOptions}
                value={guestDaysValue}
                onValueChange={(v) =>
                  form.setValue("guestDays", v, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
              />
            </Field>
          </form>
        </SimpleDialog>
      ) : null}

      {showDirectInvite ? (
        <SimpleDialog
          title="Invite by email"
          description="Create a single-use invitation with a required role."
          onClose={() => setShowDirectInvite(false)}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowDirectInvite(false)}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  void directForm.handleSubmit(createDirectInvite)()
                }
                disabled={busy}
              >
                {busy ? "Creating…" : "Create"}
              </Button>
            </>
          }
        >
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void directForm.handleSubmit(createDirectInvite)(event);
            }}
          >
            <Field
              label="Email"
              error={directForm.formState.errors.email?.message}
            >
              <Input autoFocus {...directForm.register("email")} />
            </Field>
            <Field label="Role">
              <SimpleSelect
                ariaLabel="Invitation role"
                options={editableRoleOptions}
                value={directRoleValue}
                onValueChange={(value) =>
                  directForm.setValue("role", value, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
              />
            </Field>
            <Field
              label="Expires (days)"
              error={directForm.formState.errors.expiresDays?.message}
            >
              <Input
                type="number"
                min="1"
                {...directForm.register("expiresDays")}
              />
            </Field>
          </form>
        </SimpleDialog>
      ) : null}
    </SettingsSections>
  );
}

function NewInvitation(props: { title: string; code: string; onCopyLink: () => void; onDone: () => void }): React.JSX.Element {
  return (
    <div className="grid gap-2 border-b border-border bg-primary/8 px-4 py-3">
      <p className="text-sm font-medium">{props.title}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-sm">{props.code}</code>
        <Button size="sm" onClick={props.onCopyLink}>
          <Copy aria-hidden />
          Copy link
        </Button>
        <Button variant="ghost" size="sm" onClick={props.onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** What a code allows, in words: "Password, only @littlelives.com, ends in 3d". */
function codeRules(code: ApiInvitationCode): string {
  const rules = [
    code.hasPassword ? "needs a password" : null,
    code.emailDomain ? `only @${code.emailDomain}` : null,
    code.guestExpiresAfterDays ? `access for ${code.guestExpiresAfterDays} days` : null,
    code.expiresAt ? `code ends ${relTime(code.expiresAt)}` : null,
  ];
  return [`Joins as ${roleLabel(code.role)}`, ...rules.filter(Boolean)].join(", ");
}

function InvitationCodeRow(props: {
  code: ApiInvitationCode;
  isBusy: boolean;
  onCopy: (kind: "link" | "code") => void;
  onToggleLock: () => void;
  onDelete: () => void;
}): React.JSX.Element {
  const { code } = props;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className={cn("truncate", code.lockedAt && "text-muted-foreground")}>{code.label}</span>
          {code.lockedAt ? <Badge variant="muted">Locked</Badge> : null}
        </p>
        <p className="text-sm text-muted-foreground">{codeRules(code)}</p>
        <p className="truncate font-mono text-xs text-muted-foreground">{code.code ?? "Created before links could be shown again"}</p>
      </div>
      <div className="flex items-center gap-1">
        {code.code ? (
          <>
            <Button variant="outline" size="sm" onClick={() => props.onCopy("link")}>
              <Copy aria-hidden />
              Copy link
            </Button>
            <Button variant="ghost" size="sm" onClick={() => props.onCopy("code")}>
              Copy code
            </Button>
          </>
        ) : null}
        <Button variant="ghost" size="sm" disabled={props.isBusy} onClick={props.onToggleLock}>
          {code.lockedAt ? "Unlock" : "Lock"}
        </Button>
        <Button variant="ghost" size="sm" disabled={props.isBusy} onClick={props.onDelete}>
          Delete
        </Button>
      </div>
    </li>
  );
}

/* ── Roles tab ──────────────────────────────────────────────────────────────── */

const adminOnlyPermissions = new Set<OrganizationPermission>([
  "roles.manage",
  "members.assign_role",
  "members.kick",
]);

export function OrgRolesTab(): React.JSX.Element {
  const ctx = useOrgContext();
  const rolesQuery = useOrganizationRoles(ctx.orgId);
  const updateRole = useUpdateOrganizationRole();
  const settingsMutation = useUpdateOrganizationSettings();
  const [selectedRoleKey, setSelectedRoleKey] =
    useState<OrganizationRoleKey>("moderator");
  const [pendingPermission, setPendingPermission] = useState<{
    role: OrganizationRoleKey;
    permission: OrganizationPermission;
  } | null>(null);
  const roles = rolesQuery.data?.roles ?? [];
  const permissions = rolesQuery.data?.permissions ?? [];
  const settingsBusy = settingsMutation.isPending;
  // `selectedRole` already falls back to a valid role when the stored key is
  // not present, and every consumer reads `selectedRole` (not the raw key), so
  // no effect is needed to "heal" the key — it is derived during render.
  const selectedRole =
    roles.find((role) => role.key === selectedRoleKey) ??
    roles.find((role) => role.key !== "admin") ??
    roles[0] ??
    null;

  const togglePermission = async (
    role: OrganizationRoleKey,
    permission: OrganizationPermission,
    enabled: boolean,
  ): Promise<void> => {
    const current = roles.find((candidate) => candidate.key === role);
    if (!current) return;
    const next = enabled
      ? Array.from(new Set([...current.permissions, permission]))
      : current.permissions.filter((item) => item !== permission);
    setPendingPermission({ role, permission });
    try {
      await updateRole.mutateAsync({ orgId: ctx.orgId, role, permissions: next });
    } finally {
      setPendingPermission((pending) =>
        pending?.role === role && pending.permission === permission
          ? null
          : pending,
      );
    }
  };

  if (rolesQuery.isPending) return <Skeleton className="h-64 w-full" />;

  if (rolesQuery.error instanceof Error) {
    return (
      <EmptyState
        icon={<KeyRound aria-hidden />}
        title="Roles unavailable"
        description={rolesQuery.error.message}
      />
    );
  }

  const isAdminRole = selectedRole?.key === "admin";

  return (
    <SettingsSections>
      <SettingsSection
        title="Roles"
        description={ctx.canAdmin ? "Choose a role, then what it may do. Changes save right away." : "What each role may do. Only admins can change it."}
        bodyClassName="p-0"
      >
        {selectedRole ? (
          <>
            <div role="radiogroup" aria-label="Role" className="flex flex-wrap gap-1 border-b border-border bg-muted/40 p-1.5">
              {roles.map((role) => (
                <button
                  key={role.key}
                  type="button"
                  role="radio"
                  aria-checked={role.key === selectedRole.key}
                  onClick={() => setSelectedRoleKey(role.key)}
                  className={cn(
                    "flex h-8 items-center gap-2 rounded-md px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    role.key === selectedRole.key ? "bg-background text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {role.name}
                  <span className="font-normal tabular-nums text-muted-foreground">{role.permissions.length}</span>
                </button>
              ))}
            </div>
            {isAdminRole ? <p className="border-b border-border px-4 py-2.5 text-sm text-muted-foreground">Admins can always do everything.</p> : null}
            {groupPermissions(permissions).map((group) => (
              <section key={group.label} aria-label={`${group.label} permissions`} className="border-b border-border last:border-b-0">
                <h3 className="flex items-center justify-between gap-2 px-4 pb-1 pt-4 text-sm font-semibold text-foreground">
                  {group.label}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {group.permissions.filter((permission) => isAdminRole || selectedRole.permissions.includes(permission)).length} of {group.permissions.length}
                  </span>
                </h3>
                <ul className="pb-2">
                  {group.permissions.map((permission) => (
                    <PermissionRow
                      key={permission}
                      permission={permission}
                      role={selectedRole}
                      canEdit={ctx.canAdmin}
                      isSaving={pendingPermission?.role === selectedRole.key && pendingPermission.permission === permission}
                      onChange={(next) =>
                        void togglePermission(selectedRole.key, permission, next).catch((err) => ctx.setError(err instanceof Error ? err.message : "Could not change the role."))
                      }
                    />
                  ))}
                </ul>
              </section>
            ))}
          </>
        ) : (
          <EmptyState className="border-0" icon={<KeyRound aria-hidden />} title="No roles found" description="This organisation does not have editable roles yet." />
        )}
      </SettingsSection>
      {ctx.org ? (
        <SettingsSection title="Joining">
          <Toggle
            label="Approve people before they join"
            description="When this is off, an invitation link lets people in right away."
            checked={ctx.org.requireInvitationApproval}
            disabled={!ctx.canAdmin || settingsBusy}
            onChange={(checked) =>
              void settingsMutation
                .mutateAsync({ orgId: ctx.orgId, requireInvitationApproval: checked })
                .catch((err) => ctx.setError(err instanceof Error ? err.message : "Could not save the setting."))
            }
          />
        </SettingsSection>
      ) : null}
    </SettingsSections>
  );
}

function PermissionRow(props: {
  permission: OrganizationPermission;
  role: ApiOrganizationRole;
  canEdit: boolean;
  isSaving: boolean;
  onChange: (isAllowed: boolean) => void;
}): React.JSX.Element {
  const { permission, role } = props;
  const info = permissionInfo[permission] ?? { label: permission };
  const isAdminOnly = adminOnlyPermissions.has(permission);
  const isAllowed = role.key === "admin" || (!isAdminOnly && role.permissions.includes(permission));
  const isDisabled = !props.canEdit || role.key === "admin" || isAdminOnly || props.isSaving;
  return (
    <li>
      <label aria-busy={props.isSaving} title={permission} className={cn("flex items-start gap-3 px-4 py-2 text-sm", !isDisabled && "cursor-pointer hover:bg-muted/60", props.isSaving && "animate-pulse")}>
        <Checkbox className="mt-0.5" checked={isAllowed} disabled={isDisabled} onCheckedChange={props.onChange} />
        <span className="min-w-0 flex-1">
          <span className={isAllowed ? "text-foreground" : "text-muted-foreground"}>{info.label}</span>
          {info.description ? <span className="block text-muted-foreground">{info.description}</span> : null}
        </span>
        {isAdminOnly && role.key !== "admin" ? <span className="shrink-0 text-muted-foreground">Admins only</span> : null}
      </label>
    </li>
  );
}

/* ── Activity tab ───────────────────────────────────────────────────────────── */


const activityActionLabels: Record<string, string> = {
  "evidence.created": "Evidence created",
  "evidence.deleted": "Evidence deleted",
  "evidence.renamed": "Evidence renamed",
  "evidence.download_url.created": "Evidence download link created",
  "evidence.comment.created": "Evidence comment created",
  "organization.invitation.created": "Invitation created",
  "organization.invitation.revoked": "Invitation revoked",
  "organization.member.left": "Member left",
  "organization.member.removed": "Member removed",
  "organization.member.role_updated": "Member role updated",
  "organization.renamed": "Organisation renamed",
  "organization.settings.updated": "Organisation settings updated",
  "organization.storage.created": "Storage created",
  "organization.storage.deleted": "Storage deleted",
  "organization.storage.updated": "Storage updated",
  "organization.storage.settings_updated": "Storage settings updated",
  "organization.storage.transfer_started": "Storage transfer started",
  "organization.storage.transfer_completed": "Storage transfer completed",
  "test_case.created": "Test case created",
  "test_case.deleted": "Test case deleted",
};

const activityActionValues = [
  ...Object.keys(activityActionLabels),
  "evidence.copied.in", "evidence.copied.out", "evidence.moved.in", "evidence.moved.out",
  "organization.invitation_code.created", "organization.invitation_code.deleted", "organization.role.updated",
  "organization.join_request.approved", "organization.join_request.rejected",
  "organization.storage.transfer_paused", "organization.storage.transfer_resumed", "organization.storage.transfer_cancelled",
  "runner_pool.created", "runner_pool.registration_token_rotated", "test_run.takeover_started", "test_run.takeover_ended", "test_run.takeover_expired",
  "test_config.agent_notes_updated", "test_config.credential_created", "test_config.credential_rotated", "test_config.data_key_rotated", "test_config.env_file_pulled",
  "test_config.model_prices_updated", "test_config.model_settings_updated", "test_config.notification_channel_created", "test_config.notification_channel_deleted",
  "test_config.secret_read", "test_config.webhook_created", "test_config.webhook_deleted", "test_config.webhook_secret_rotated", "test_config.webhook_updated",
].filter((value, index, values) => values.indexOf(value) === index);

function activityActionLabel(action: string): string {
  return activityActionLabels[action] ?? action.replace(/[._-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function activityTarget(log: ApiActivityLog): string | null {
  const url = log.metadata.entityUrl;
  return typeof url === "string" && url ? url : null;
}

const ACTIVITY_PAGE_SIZE = 25;

export function OrgActivityTab(): React.JSX.Element {
  const ctx = useOrgContext();
  const [action, setAction] = useState("");
  const [userId, setUserId] = useState("");
  const membersQuery = useOrganizationMembers(ctx.orgId, { limit: 100 });
  const memberNames = useMemo(() => new Map((membersQuery.data?.members ?? []).map((member) => [member.userId, memberName(member)])), [membersQuery.data?.members]);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
  const toMs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : null;
  const activityQuery = useOrganizationActivity(
    ctx.orgId,
    {
      ...(action.trim() ? { action: action.trim() } : {}),
      ...(userId.trim() ? { userId: userId.trim() } : {}),
      ...(fromMs !== null && Number.isFinite(fromMs) ? { from: fromMs } : {}),
      ...(toMs !== null && Number.isFinite(toMs) ? { to: toMs } : {}),
      page,
      limit: ACTIVITY_PAGE_SIZE,
    },
    ctx.canReviewRequests,
  );
  const logs = activityQuery.data?.logs ?? [];

  if (!ctx.canReviewRequests) {
    return (
      <EmptyState
        icon={<KeyRound aria-hidden />}
        title="Activity unavailable"
        description="Only moderators and admins can view activity logs."
      />
    );
  }

  const changeFilter = (apply: () => void): void => {
    setPage(1);
    apply();
  };

  return (
    <SettingsSection title="Activity" description="Who did what in this organisation, newest first." bodyClassName="p-0">
      <div className="grid gap-2 border-b border-border p-3 sm:grid-cols-2 lg:grid-cols-4">
        <SimpleSelect
          ariaLabel="Filter by action"
          size="sm"
          options={[{ value: "", label: "All actions" }, ...activityActionValues.map((value) => ({ value, label: activityActionLabel(value) }))]}
          value={action}
          onValueChange={(value) => changeFilter(() => setAction(value))}
        />
        <SimpleSelect
          ariaLabel="Filter by user"
          size="sm"
          options={[{ value: "", label: "Everyone" }, ...(membersQuery.data?.members ?? []).map((member) => ({ value: member.userId, label: memberName(member) }))]}
          value={userId}
          onValueChange={(value) => changeFilter(() => setUserId(value))}
        />
        <Input
          type="date"
          className="h-7"
          value={fromDate}
          aria-label="Filter activity from date"
          onChange={(event) => {
            const { value } = event.currentTarget;
            changeFilter(() => setFromDate(value));
          }}
        />
        <Input
          type="date"
          className="h-7"
          value={toDate}
          aria-label="Filter activity to date"
          onChange={(event) => {
            const { value } = event.currentTarget;
            changeFilter(() => setToDate(value));
          }}
        />
      </div>
      <ErrorNote error={activityQuery.error} className="m-3" />
      {activityQuery.isPending ? (
        <div className="grid gap-2 p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {logs.map((log) => (
            <ActivityRow key={log.id} log={log} actor={log.actorUserId ? memberNames.get(log.actorUserId) ?? "Unknown member" : "System"} />
          ))}
        </ul>
      )}
      {!activityQuery.isPending && logs.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">No activity matches this filter.</p>
      ) : null}
      {page > 1 || logs.length === ACTIVITY_PAGE_SIZE ? (
        <div className="flex items-center justify-between gap-3 border-t border-border py-2 pl-4 pr-3 text-sm text-muted-foreground">
          Page {page}
          <PagerButtons page={page} hasNext={logs.length === ACTIVITY_PAGE_SIZE} onPage={setPage} />
        </div>
      ) : null}
    </SettingsSection>
  );
}

function ActivityRow({ log, actor }: { log: ApiActivityLog; actor: string }): React.JSX.Element {
  const target = activityTarget(log);
  return (
    <li className="flex items-start gap-3 px-4 py-2.5 text-sm">
      <PersonAvatar name={actor} className="mt-0.5 size-6" />
      <div className="min-w-0 flex-1">
        <p className="break-words">
          {target ? (
            <Link to={target} className="font-medium text-foreground underline-offset-4 hover:underline">
              {log.message}
            </Link>
          ) : (
            <span className="font-medium text-foreground">{log.message}</span>
          )}
        </p>
        <p className="text-muted-foreground">
          {actor}
          {log.ipAddress ? <span> from {log.ipAddress}</span> : null}
        </p>
      </div>
      <span className="hidden w-48 shrink-0 truncate text-muted-foreground lg:block">{activityActionLabel(log.action)}</span>
      <time className="w-20 shrink-0 text-right text-muted-foreground" dateTime={new Date(log.createdAt).toISOString()} title={new Date(log.createdAt).toLocaleString()}>
        {relTime(log.createdAt)}
      </time>
    </li>
  );
}

/* ── Join requests tab content ──────────────────────────────────────────────── */

function JoinRequestsPanel(props: {
  orgId: string;
  enabled: boolean;
  setError: (error: string | null) => void;
}): React.JSX.Element {
  const requestsQuery = useOrganizationJoinRequests(props.orgId, props.enabled);
  const review = useReviewJoinRequest();
  const requests = requestsQuery.data?.requests ?? [];

  if (!props.enabled) return <></>;
  if (requests.length === 0 && !requestsQuery.isPending) return <></>;

  const decide = async (
    request: ApiJoinRequest,
    decision: "approved" | "rejected",
  ): Promise<void> => {
    props.setError(null);
    await review.mutateAsync({
      orgId: props.orgId,
      joinRequestId: request.id,
      decision,
    });
  };

  const answer = (request: ApiJoinRequest, decision: "approved" | "rejected"): void => {
    void decide(request, decision).catch((err) => props.setError(err instanceof Error ? err.message : "Could not answer the request."));
  };

  return (
    <SettingsSection title="Waiting to join" bodyClassName="p-0">
      <ul className="divide-y divide-border">
        {requests.map((request) => (
          <li key={request.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <PersonAvatar name={request.displayName} className="size-7" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{request.displayName}</span>
              <span className="block truncate text-muted-foreground">{request.email ?? request.clerkUserId}</span>
            </span>
            <RoleName role={request.requestedRole} />
            <Button variant="ghost" size="sm" disabled={review.isPending} onClick={() => answer(request, "rejected")}>
              Reject
            </Button>
            <Button size="sm" disabled={review.isPending} onClick={() => answer(request, "approved")}>
              Accept
            </Button>
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

/* ── Evidences tab ──────────────────────────────────────────────────────────── */

const defaultTagColor = "#22c55e";

export function OrgEvidencesTab(): React.JSX.Element {
  const ctx = useOrgContext();
  const toast = useToast();
  const tagsQuery = useEvidenceTags(ctx.orgId);
  const createTag = useCreateEvidenceTag();
  const updateTag = useUpdateEvidenceTag();
  const deleteTag = useDeleteEvidenceTag();
  const [editingTag, setEditingTag] = useState<ApiEvidenceTag | null>(null);
  const [deletingTag, setDeletingTag] = useState<ApiEvidenceTag | null>(null);
  const tags = tagsQuery.data?.tags ?? [];
  const canManageTags = canManageOthersEvidence(ctx.org?.role);
  const busy = createTag.isPending || updateTag.isPending || deleteTag.isPending;
  const error =
    tagsQuery.error instanceof Error
      ? tagsQuery.error.message
      : createTag.error instanceof Error
        ? createTag.error.message
        : updateTag.error instanceof Error
          ? updateTag.error.message
          : deleteTag.error instanceof Error
            ? deleteTag.error.message
            : null;

  const saveTag = async (values: EvidenceTagFormValues): Promise<void> => {
    if (!canManageTags) return;
    if (editingTag?.id) {
      await updateTag.mutateAsync({
        orgId: ctx.orgId,
        tagId: editingTag.id,
        name: values.name,
        color: values.color,
      });
      toast.success("Tag updated", values.name);
    } else {
      await createTag.mutateAsync({
        orgId: ctx.orgId,
        name: values.name,
        color: values.color,
      });
      toast.success("Tag created", values.name);
    }
    setEditingTag(null);
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deletingTag) return;
    await deleteTag.mutateAsync({ orgId: ctx.orgId, tagId: deletingTag.id });
    toast.success("Tag deleted", deletingTag.name);
    setDeletingTag(null);
  };

  return (
    <>
      <SettingsSection
        title="Recording tags"
        description="Everyone can filter the recordings by these."
        bodyClassName="p-0"
        actions={
          canManageTags ? (
            <Button size="sm" onClick={() => setEditingTag({ id: "", name: "", color: defaultTagColor })}>
              <Plus aria-hidden />
              New tag
            </Button>
          ) : null
        }
      >
        <ErrorNote error={error} className="m-3" />
        {tagsQuery.isPending ? (
          <div className="grid gap-2 p-4">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-8 w-full" />
            ))}
          </div>
        ) : tags.length === 0 ? (
          <EmptyState className="border-0" icon={<Tag aria-hidden />} title="No tags yet" />
        ) : (
          <ul className="divide-y divide-border">
            {tags.map((tag) => (
              <li key={tag.id} className="flex items-center gap-3 py-2 pl-4 pr-3 text-sm">
                <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                <span className="min-w-0 flex-1 truncate font-medium">{tag.name}</span>
                {canManageTags ? (
                  <>
                    <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={`Edit ${tag.name}`} onClick={() => setEditingTag(tag)}>
                      <Pencil aria-hidden />
                    </Button>
                    <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={`Delete ${tag.name}`} onClick={() => setDeletingTag(tag)}>
                      <Trash2 aria-hidden />
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>
      {editingTag ? (
        <EvidenceTagDialog
          tag={editingTag.id ? editingTag : null}
          busy={busy}
          onClose={() => (busy ? null : setEditingTag(null))}
          onSave={saveTag}
        />
      ) : null}
      <ConfirmDialog
        open={deletingTag !== null}
        title="Delete this tag?"
        description={
          deletingTag
            ? `${deletingTag.name} will be removed from every recording that uses it.`
            : undefined
        }
        confirmLabel="Delete"
        destructive
        busy={deleteTag.isPending}
        onConfirm={() =>
          void confirmDelete().catch((err) =>
            toast.error(
              "Delete failed",
              err instanceof Error ? err.message : undefined,
            ),
          )
        }
        onCancel={() => (deleteTag.isPending ? null : setDeletingTag(null))}
      />
    </>
  );
}

function EvidenceTagDialog(props: {
  tag: ApiEvidenceTag | null;
  busy: boolean;
  onClose: () => void;
  onSave: (values: EvidenceTagFormValues) => Promise<void>;
}): React.JSX.Element {
  const toast = useToast();
  const form = useForm<EvidenceTagFormValues>({
    resolver: zodResolver(evidenceTagFormSchema),
    defaultValues: {
      name: props.tag?.name ?? "",
      color: props.tag?.color ?? defaultTagColor,
    },
  });
  const color = form.watch("color");

  const submit = async (values: EvidenceTagFormValues): Promise<void> => {
    try {
      await props.onSave(values);
    } catch (error) {
      toast.error(
        props.tag ? "Update failed" : "Create failed",
        error instanceof Error ? error.message : undefined,
      );
    }
  };

  return (
    <SimpleDialog
      open
      onClose={props.onClose}
      size="sm"
      title={props.tag ? "Edit tag" : "New tag"}
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={props.busy} onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={props.busy}
            onClick={() => void form.handleSubmit(submit)()}
          >
            {props.busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit(submit)(event);
        }}
      >
        <Field label="Name" error={form.formState.errors.name?.message}>
          <Input autoFocus {...form.register("name")} />
        </Field>
        <Field label="Colour" error={form.formState.errors.color?.message}>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={color}
              className="size-10 rounded-md border border-border bg-transparent p-1"
              onChange={(event) =>
                form.setValue("color", event.currentTarget.value, {
                  shouldDirty: true,
                  shouldValidate: true,
                })
              }
            />
            <Input {...form.register("color")} />
          </div>
        </Field>
      </form>
    </SimpleDialog>
  );
}

/* ── Library tab ────────────────────────────────────────────────────────────── */

const ORG_LIBRARY_PAGE_SIZE = 24;

export function OrgLibraryTab(): React.JSX.Element {
  const ctx = useOrgContext();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const accountQuery = useAccountProfile();
  const search = params.get("q") ?? "";
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const setParam = (key: string, value: string, fallback: string): void => {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value === fallback) next.delete(key);
        else next.set(key, value);
        if (key !== "page") next.delete("page");
        return next;
      },
      { replace: true },
    );
  };
  const evidencesQuery = useEvidences({
    orgId: ctx.orgId,
    page,
    limit: ORG_LIBRARY_PAGE_SIZE,
    ...(search.trim() ? { search: search.trim() } : {}),
  });
  const membersQuery = useOrganizationMembers(ctx.orgId, { limit: 100 });
  const deleteEvidence = useDeleteEvidence();
  const [pendingDelete, setPendingDelete] = useState<ApiEvidenceSummary | null>(
    null,
  );
  const evidences = evidencesQuery.data?.evidences ?? [];
  const total = evidencesQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / ORG_LIBRARY_PAGE_SIZE));
  const currentUserId =
    accountQuery.data?.localUserId ?? accountQuery.data?.userId ?? null;
  const creators = useMemo(
    () =>
      new Map(
        (membersQuery.data?.members ?? []).map((member) => [
          member.userId,
          memberName(member),
        ]),
      ),
    [membersQuery.data?.members],
  );
  const loading = evidencesQuery.isPending || membersQuery.isPending;
  const libraryError =
    evidencesQuery.error instanceof Error
      ? evidencesQuery.error.message
      : membersQuery.error instanceof Error
        ? membersQuery.error.message
        : deleteEvidence.error instanceof Error
          ? deleteEvidence.error.message
        : null;
  const canDelete = (evidence: ApiEvidenceSummary): boolean =>
    evidence.createdBy === currentUserId ||
    canManageOthersEvidence(ctx.org?.role);

  const confirmDelete = (): void => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    deleteEvidence.mutate(target.id, {
      onSuccess: () => {
        toast.success("Evidence moved to bin", "It will purge after 30 days.");
        setPendingDelete(null);
      },
      onError: (error) => {
        toast.error(
          "Delete failed",
          error instanceof Error ? error.message : undefined,
        );
      },
    });
  };

  return (
    <>
      <Card className="overflow-hidden p-0">
        <div className="flex flex-col gap-3 border-b border-border px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label="Search organisation evidence"
              placeholder="Search evidence"
              value={search}
              onChange={(event) => setParam("q", event.currentTarget.value, "")}
              className="pl-9"
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {total} record{total === 1 ? "" : "s"}
          </p>
        </div>
        {libraryError ? (
          <div className="border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-base text-destructive">
            {libraryError}
          </div>
        ) : null}
        {loading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : evidences.length === 0 ? (
          <EmptyState
            className="m-2 border-0"
            title={search.trim() ? "No matches" : "No organisation evidence yet"}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Evidence</TableHead>
                <TableHead className="hidden md:table-cell">Creator</TableHead>
                <TableHead className="hidden sm:table-cell">Type</TableHead>
                <TableHead className="hidden lg:table-cell">Updated</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {evidences.map((evidence) => {
                const deletable = canDelete(evidence);

                return (
                  <TableRow key={evidence.id}>
                    <TableCell>
                      <span className="block font-medium text-foreground">
                        {evidence.title}
                      </span>
                      <span className="block truncate font-mono text-muted-foreground">
                        {evidence.id}
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-base text-muted-foreground md:table-cell">
                      {creators.get(evidence.createdBy) ?? evidence.createdBy}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <Badge variant="muted" className="capitalize">
                        {evidence.sourceType}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden text-base text-muted-foreground lg:table-cell">
                      {relTime(evidence.updatedAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            navigate(
                              `/evidence/${encodeURIComponent(evidence.id)}?${new URLSearchParams({
                                orgId: ctx.orgId,
                              }).toString()}`,
                            )
                          }
                        >
                          Open
                        </Button>
                        <Hint
                          label="Only the creator or evidence managers can delete this evidence"
                          disabled={deletable}
                        >
                          <span className="inline-flex">
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={!deletable || deleteEvidence.isPending}
                              onClick={() => setPendingDelete(evidence)}
                            >
                              <Trash2 aria-hidden />
                              Delete
                            </Button>
                          </span>
                        </Hint>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {!loading && totalPages > 1 ? (
          <div className="flex flex-col gap-2 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Page {Math.min(page, totalPages)} of {totalPages}
            </p>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setParam("page", String(page - 1), "1")}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setParam("page", String(page + 1), "1")}
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this evidence?"
        description={
          pendingDelete
            ? `“${pendingDelete.title}” will move to the bin and auto-purge after 30 days.`
            : undefined
        }
        confirmLabel="Delete"
        destructive
        busy={deleteEvidence.isPending}
        onConfirm={confirmDelete}
        onCancel={() =>
          deleteEvidence.isPending ? null : setPendingDelete(null)
        }
      />
    </>
  );
}

/* ── Options tab ────────────────────────────────────────────────────────────── */

export function OrgOptionsTab(): React.JSX.Element {
  const ctx = useOrgContext();
  const navigate = useNavigate();
  const toast = useToast();
  const leaveOrganization = useLeaveOrganization();
  const deleteOrganization = useDeleteOrganization();
  const [isConfirming, setConfirming] = useState(false);
  const canDeleteOrganization =
    ctx.org?.role === "admin" &&
    ctx.org.memberCount === 1 &&
    !ctx.org.isPersonal;

  const leave = async (): Promise<void> => {
    if (!ctx.org) return;
    try {
      await leaveOrganization.mutateAsync(ctx.org.id);
      toast.success("Left organisation");
      navigate("/organisations");
    } catch (err) {
      ctx.setError(
        err instanceof Error ? err.message : "Unable to leave organisation.",
      );
    }
  };

  const deleteOrg = async (): Promise<void> => {
    if (!ctx.org) return;
    try {
      await deleteOrganization.mutateAsync(ctx.org.id);
      toast.success("Organisation deleted");
      navigate("/organisations");
    } catch (err) {
      ctx.setError(
        err instanceof Error ? err.message : "Unable to delete organisation.",
      );
    }
  };

  if (!ctx.org) return <Skeleton className="h-24 w-full" />;

  const isPending = leaveOrganization.isPending || deleteOrganization.isPending;
  const exit = canDeleteOrganization
    ? {
        label: "Delete organisation",
        description: "You are its last member, so you can delete it with all its recordings.",
        question: `Delete ${ctx.org.name}?`,
        consequence: "This permanently removes the organisation and everything in it. It cannot be undone.",
        run: deleteOrg,
      }
    : {
        label: "Leave organisation",
        description: ctx.org.isPersonal ? "This is your personal organisation. You cannot leave it." : "You lose access to its recordings.",
        question: `Leave ${ctx.org.name}?`,
        consequence: "You lose access to its recordings until someone invites you again.",
        run: leave,
      };

  return (
    <SettingsSection title="Options" bodyClassName="divide-y divide-border p-0">
      {ctx.canAdmin ? (
        <div className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
          <div>
            <h3 className="text-sm font-medium">Transfer organisation</h3>
            <p className="text-muted-foreground">Handing it to another member is not available yet.</p>
          </div>
          <Button variant="outline" size="sm" disabled>
            Transfer
          </Button>
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
        <div>
          <h3 className="text-sm font-medium">{exit.label}</h3>
          <p className="text-muted-foreground">{exit.description}</p>
        </div>
        <Button variant="destructive" size="sm" disabled={isPending || ctx.org.isPersonal} onClick={() => setConfirming(true)}>
          {canDeleteOrganization ? "Delete" : "Leave"}
        </Button>
      </div>
      <ConfirmDialog
        open={isConfirming}
        destructive
        title={exit.question}
        description={exit.consequence}
        confirmLabel={canDeleteOrganization ? "Delete" : "Leave"}
        busy={isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void exit.run().finally(() => setConfirming(false))}
      />
    </SettingsSection>
  );
}

/* ── Dialogs ────────────────────────────────────────────────────────────────── */

function CreateOrganizationDialog(props: {
  onClose: () => void;
  onCreated: (organization: ApiOrgSummary) => void;
}): React.JSX.Element {
  const form = useForm<CreateOrgValues>({
    resolver: zodResolver(createOrgSchema),
    defaultValues: { name: "" },
  });
  const createOrganization = useCreateOrganization();
  const [error, setError] = useState<string | null>(null);
  const busy = createOrganization.isPending;

  const submit = async (values: CreateOrgValues): Promise<void> => {
    setError(null);
    try {
      const result = await createOrganization.mutateAsync(values.name.trim());
      props.onCreated(result.organization);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to create organisation.",
      );
    }
  };

  return (
    <SimpleDialog
      title="Create organisation"
      description="A separate place for one team's recordings, members and settings."
      onClose={props.onClose}
      size="sm"
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={props.onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => void form.handleSubmit(submit)()}
            disabled={busy}
          >
            {busy ? "Creating…" : "Create"}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit(submit)(e);
        }}
      >
        <Field label="Name" error={form.formState.errors.name?.message}>
          <Input autoFocus {...form.register("name")} />
        </Field>
      </form>
      {error ? <p className="text-base text-destructive">{error}</p> : null}
    </SimpleDialog>
  );
}

function AcceptInvitationDialog(props: {
  onClose: () => void;
  onAccepted: (orgId: string) => void;
}): React.JSX.Element {
  const auth = useAuth();
  const form = useForm<AcceptInvitationValues>({
    resolver: zodResolver(acceptInvitationSchema),
    defaultValues: { token: "", password: "" },
  });
  const acceptInvitation = useAcceptInvitation();
  const [requiresPassword, setRequiresPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = acceptInvitation.isPending;
  const getToken: FetchToken = () => auth.getToken();

  const submit = async (values: AcceptInvitationValues): Promise<void> => {
    setError(null);
    try {
      if (!requiresPassword) {
        const lookup = await api
          .lookupInvitation(getToken, values.token.trim())
          .catch(() => null);
        if (lookup?.code.requiresPassword) {
          setRequiresPassword(true);
          setError("This invitation code requires a password.");
          return;
        }
      }
      if (requiresPassword && !values.password) {
        setError("Enter the invitation password.");
        return;
      }
      const result = await acceptInvitation.mutateAsync({
        token: values.token.trim(),
        ...(requiresPassword && values.password
          ? { password: values.password }
          : {}),
      });
      props.onAccepted(result.organizationId);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to accept invitation.",
      );
    }
  };

  return (
    <SimpleDialog
      title="Accept invitation"
      description="Paste an invitation code an organisation owner shared with you."
      onClose={props.onClose}
      size="sm"
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={props.onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => void form.handleSubmit(submit)()}
            disabled={busy}
          >
            {busy ? "Joining…" : "Join"}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit(submit)(e);
        }}
      >
        <Field
          label="Invitation code"
          error={form.formState.errors.token?.message}
        >
          <Input autoFocus className="font-mono" {...form.register("token")} />
        </Field>
        {requiresPassword ? (
          <Field label="Password">
            <Input type="password" {...form.register("password")} />
          </Field>
        ) : null}
      </form>
      {error ? <p className="text-base text-destructive">{error}</p> : null}
    </SimpleDialog>
  );
}
