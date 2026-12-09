import React, { useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";

import type { ApiEvidenceSummary, ShareLinkScope } from "./api";
import { SimpleDialog } from "./components/ui/dialog";
import { Button } from "./components/ui/button";
import { Badge } from "./components/ui/badge";
import { Field } from "./components/ui/field";
import { Input } from "./components/ui/input";
import { SimpleSelect } from "./components/ui/select";
import { EmptyState } from "./components/ui/empty";
import { Skeleton } from "./components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "./components/ui/table";
import { useCreateShareLink, useRevokeShareLink, useShareLinks } from "./queries";
import { useToast } from "./toast";
import { copyToClipboard, formatRelativeTime } from "./utils";

const EXPIRY_OPTIONS = [
  { label: "Permanent", value: "0" },
  { label: "1 hour", value: "3600000" },
  { label: "24 hours", value: "86400000" },
  { label: "7 days", value: "604800000" },
  { label: "30 days", value: "2592000000" }
];

const DEFAULT_EXPIRY = "0";

const SCOPE_OPTIONS: { label: string; value: ShareLinkScope }[] = [
  { label: "Organisation members", value: "internal" },
  { label: "Anyone with the password", value: "public" }
];

const MIN_PASSWORD_LENGTH = 8;

function isShareLinkScope(value: string): value is ShareLinkScope {
  return value === "internal" || value === "public";
}

// Only a public link carries a password.
function readLinkPassword(scope: ShareLinkScope, password: string): string | undefined {
  if (scope === "internal") return undefined;
  return password;
}

function PublicLinkNote({ scope }: { scope: ShareLinkScope }): React.JSX.Element | null {
  if (scope === "internal") return null;
  return (
    <p className="text-base text-muted-foreground">
      Anyone with this link and the password can watch it. The password is not shown again.
    </p>
  );
}

function SharePasswordField(props: {
  scope: ShareLinkScope;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}): React.JSX.Element | null {
  // Internal links open for signed-in members and take no password.
  if (props.scope === "internal") return null;
  return (
    <Field
      label="Password"
      hint={`At least ${MIN_PASSWORD_LENGTH} characters. Share it separately from the link.`}
      className="min-w-56 flex-1"
    >
      <Input
        type="password"
        autoComplete="new-password"
        value={props.value}
        maxLength={128}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      />
    </Field>
  );
}

function ScopeBadge({ scope }: { scope: ShareLinkScope }): React.JSX.Element {
  if (scope === "public") return <Badge variant="warning">Password</Badge>;
  return <Badge>Members</Badge>;
}

function buildShareUrl(slug: string): string {
  return `${window.location.origin}/share/${encodeURIComponent(slug)}`;
}

export function ShareDialog(props: {
  evidence: ApiEvidenceSummary;
  onClose: () => void;
}): React.JSX.Element {
  const { evidence, onClose } = props;
  const toast = useToast();
  const shareLinksQuery = useShareLinks(evidence.id);
  const createShareLink = useCreateShareLink();
  const revokeShareLink = useRevokeShareLink();
  const [expiry, setExpiry] = useState<string>(DEFAULT_EXPIRY);
  const [scope, setScope] = useState<ShareLinkScope>("internal");
  const [password, setPassword] = useState("");
  const [createdLink, setCreatedLink] = useState<{ slug: string; expiresAt: number; scope: ShareLinkScope } | null>(null);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);

  const shareLinks = shareLinksQuery.data?.shareLinks ?? [];
  const loading = shareLinksQuery.isFetching;
  const busy = createShareLink.isPending || revokeShareLink.isPending;
  const passwordTooShort = scope === "public" && password.length < MIN_PASSWORD_LENGTH;

  const changeScope = (value: string): void => {
    if (!isShareLinkScope(value)) return;
    setScope(value);
    setPassword("");
  };

  const handleCreate = async (): Promise<void> => {
    // A public link needs a password of the minimum length; the button is disabled until then.
    if (passwordTooShort) return;
    try {
      const result = await createShareLink.mutateAsync({
        evidenceId: evidence.id,
        expiresInMs: Number.parseInt(expiry, 10),
        scope,
        password: readLinkPassword(scope, password)
      });
      setCreatedLink({
        slug: result.shareLink.slug,
        expiresAt: result.shareLink.expiresAt,
        scope: result.shareLink.scope
      });
      setPassword("");
      toast.success("Share link created");
    } catch (error) {
      toast.error("Unable to create share link", error instanceof Error ? error.message : undefined);
    }
  };

  const handleRevoke = async (shareLinkId: string): Promise<void> => {
    try {
      await revokeShareLink.mutateAsync({ shareLinkId, evidenceId: evidence.id });
      toast.success("Share link revoked");
    } catch (error) {
      toast.error("Unable to revoke share link", error instanceof Error ? error.message : undefined);
    }
  };

  const handleCopy = async (slug: string, copiedId: string): Promise<void> => {
    try {
      await copyToClipboard(buildShareUrl(slug));
      setCopiedLinkId(copiedId);
      window.setTimeout(() => setCopiedLinkId((current) => (current === copiedId ? null : current)), 1800);
      toast.success("Share URL copied");
    } catch (error) {
      toast.error("Unable to copy URL", error instanceof Error ? error.message : undefined);
    }
  };

  const activeLinks = shareLinks.filter((l) => l.revokedAt === null && (l.expiresAt === 0 || l.expiresAt > Date.now()));
  const inactiveLinks = shareLinks.filter((l) => !(l.revokedAt === null && (l.expiresAt === 0 || l.expiresAt > Date.now())));

  return (
    <SimpleDialog
      open
      onClose={onClose}
      size="lg"
      title={`Share · ${evidence.title}`}
      description="Members links open for signed-in members of your organisation. Password links open for anyone you give the password to, watch-only. Active links can be copied again later."
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/50 p-3">
        <Field label="Who can open" className="w-56">
          <SimpleSelect
            ariaLabel="Who can open the link"
            options={SCOPE_OPTIONS}
            value={scope}
            onValueChange={changeScope}
          />
        </Field>
        <Field label="Expires after" className="w-44">
          <SimpleSelect
            ariaLabel="Link expiry"
            options={EXPIRY_OPTIONS}
            value={expiry}
            onValueChange={setExpiry}
          />
        </Field>
        <SharePasswordField scope={scope} value={password} disabled={busy} onChange={setPassword} />
        <Button onClick={() => void handleCreate()} disabled={busy || passwordTooShort}>
          <Link2 aria-hidden />
          {createShareLink.isPending ? "Generating…" : "Generate link"}
        </Button>
      </div>

      {createdLink ? (
        <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/[0.07] p-3">
          <p className="text-base font-medium text-brand-300">
            Share URL ready
          </p>
          <PublicLinkNote scope={createdLink.scope} />
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2.5 py-1.5 font-mono text-sm text-muted-foreground">
              {buildShareUrl(createdLink.slug)}
            </code>
            <Button size="sm" onClick={() => void handleCopy(createdLink.slug, "created")}>
              {copiedLinkId === "created" ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copiedLinkId === "created" ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      ) : null}

      <section className="space-y-2">
        <h3 className="text-base font-semibold">Active links ({activeLinks.length})</h3>
        {loading ? (
          <Skeleton className="h-10 w-full" />
        ) : activeLinks.length === 0 ? (
          <EmptyState
            className="py-8"
            icon={<Link2 aria-hidden />}
            title="No active share links"
            description="Generate one above to give your team scoped access."
          />
        ) : (
          <div className="overflow-hidden rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Link</TableHead>
                  <TableHead>Access</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeLinks.map((link) => (
                  <TableRow key={link.id}>
                    <TableCell className="font-mono text-base">{link.id.slice(0, 14)}…</TableCell>
                    <TableCell>
                      <ScopeBadge scope={link.scope} />
                    </TableCell>
                    <TableCell className="text-base text-muted-foreground">
                      {formatRelativeTime(link.createdAt)}
                    </TableCell>
                    <TableCell className="text-base text-muted-foreground">
                      {link.expiresAt === 0 ? "Never" : formatRelativeTime(link.expiresAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleCopy(link.slug, link.id)}
                        disabled={busy}
                      >
                        {copiedLinkId === link.id ? <Check aria-hidden /> : <Copy aria-hidden />}
                        {copiedLinkId === link.id ? "Copied" : "Copy"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleRevoke(link.id)}
                        disabled={busy}
                      >
                        Revoke
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      {inactiveLinks.length > 0 ? (
        <section className="space-y-2">
          <h3 className="text-base font-semibold">History ({inactiveLinks.length})</h3>
          <div className="overflow-hidden rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Link</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {inactiveLinks.map((link) => {
                  const revoked = link.revokedAt !== null;
                  return (
                    <TableRow key={link.id}>
                      <TableCell className="font-mono text-base">{link.id.slice(0, 14)}…</TableCell>
                      <TableCell>
                        <Badge variant={revoked ? "danger" : "warning"}>
                          {revoked ? "Revoked" : "Expired"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-base text-muted-foreground">
                        {formatRelativeTime(link.revokedAt ?? link.expiresAt)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
    </SimpleDialog>
  );
}
