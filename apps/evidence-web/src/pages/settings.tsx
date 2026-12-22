import {
	AlertTriangle,
	CalendarClock,
	Check,
	Copy,
	ExternalLink,
	FileArchive,
	KeyRound,
	Plus,
	ShieldCheck,
	Trash2,
	UserCog,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import type { MigrationCompatibility, ReceiverCode } from "@jittle-lamp/shared";
import { Link, Outlet } from "react-router";

import {
	buildAiEvidencePrompt,
	cacheAiAccessTokenSecret,
	clearCachedAiAccessTokenSecret,
} from "../ai-prompt";
import type { ApiAiAccessToken, ApiAutomationApiToken } from "../api";
import { useClerk } from "../auth";
import { SettingsLayout, SettingsSection, SettingsSections } from "../components/page";
import { Badge } from "../components/ui/badge";
import { Button, buttonVariants } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { ConfirmDialog } from "../components/ui/dialog";
import { Field } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { Skeleton } from "../components/ui/skeleton";
import { SimpleSelect } from "../components/ui/select";
import { apiOrigin } from "../env";
import { cn } from "../lib/cn";
import { PersonAvatar } from "../library/recording-bits";
import {
	useAccountProfile,
	useAiAccessTokens,
	useAutomationApiTokens,
	useCreateAiAccessToken,
	useCreateAutomationApiToken,
	useCreateMigrationReceiverCode,
	useRevokeMigrationReceiverCode,
	useInboundMigrations,
	useCheckMigrationCompatibility,
	usePairMigration,
	useMigrationStatus,
	useStartMigrationRun,
	useMigrationRunAction,
	useFinalizeMigration,
	useAbortMigrationFinalization,
	useBreakMigration,
	useRevokeAiAccessToken,
	useRevokeAutomationApiToken,
} from "../queries";
import {
	migrationActions,
	migrationProgressPercent,
} from "../migration-ui-state";
import { useToast } from "../toast";
import { copyToClipboard } from "../utils";
import { Hint } from "../components/ui/tooltip";

const INSTALL_COMMAND =
	"curl -fsSL https://raw.githubusercontent.com/namdien177/jittle-lamp/main/scripts/release/install-macos-desktop.sh | bash";

const DEFAULT_AI_TOKEN_LABEL = "AI evidence debugger";
const DEFAULT_MCP_TOKEN_LABEL = "AI MCP client";
const DEFAULT_AI_TOKEN_EXPIRY_DAYS = "90";
const DEFAULT_API_TOKEN_LABEL = "Automation evidence uploader";
const DEFAULT_API_TOKEN_EXPIRY_DAYS = "365";

const SESSION_ARCHIVE_STANDARD = `type IsoTimestamp = string; // ISO 8601 with timezone
type CapturePhase = "idle" | "armed" | "recording" | "processing" | "ready" | "failed";
type NetworkSubtype =
  | "xhr"
  | "fetch"
  | "document"
  | "stylesheet"
  | "script"
  | "image"
  | "font"
  | "media"
  | "websocket"
  | "other";

export interface SessionArchiveJson {
  schemaVersion: 3 | 4 | 5; // 3: browser extension, 4: adds recorder.kind and step annotations, 5: current
  sessionId: string; // 8-128 chars
  name: string;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  phase: CapturePhase;
  page: {
    url: string; // web page URL, or app://<bundle id> / screen://display/<id> for desktop recordings
    title: string;
    tabId?: number;
  };
  recorder?: ArchiveRecorder; // version 4 and later; omitted means the browser extension
  artifacts: SessionArtifact[];
  sections: {
    actions: ArchiveAction[];
    console: ArchiveConsoleEntry[];
    network: ArchiveNetworkEntry[];
  };
  annotations?: ArchiveAnnotation[];
  notes?: string[];
}

export type ArchiveRecorder =
  | { kind: "browser-extension"; extension: { kind: "browser-extension"; name: string; version: string } }
  | { kind: "e2e-runner"; runner: { name: string; version: string } }
  | {
      kind: "desktop-recorder";
      recorder: {
        name: string;
        version: string;
        os: string;
        source: { type: "display" | "window" | "application"; name: string; bundleId?: string; pid?: number };
      };
    };

export interface SessionArtifact {
  kind: "recording.webm" | "recording.mp4" | "session.archive.json"; // recording.mp4 has mimeType video/mp4
  relativePath: string;
  mimeType: string;
  bytes?: number;
}

export interface ArchiveAction {
  id: string;
  seq: number;
  at: IsoTimestamp;
  tags?: string[];
  payload: InteractionEvent | ErrorEvent | LifecycleEvent;
}

export interface ArchiveConsoleEntry {
  id: string;
  seq: number;
  at: IsoTimestamp;
  payload: {
    kind: "console";
    level: "debug" | "info" | "warn" | "error";
    message: string;
    args?: string[];
  };
}

export interface ArchiveNetworkEntry {
  id: string;
  seq: number;
  at: IsoTimestamp;
  subtype: NetworkSubtype;
  payload: NetworkEvent;
}

export type InteractionEvent =
  | { kind: "interaction"; type: "click"; selector?: string; x?: number; y?: number; target?: InteractionTarget }
  | { kind: "interaction"; type: "input"; selector?: string; value?: string; redacted?: boolean; target?: InteractionTarget }
  | { kind: "interaction"; type: "submit"; formSelector?: string; method?: string; action?: string }
  | { kind: "interaction"; type: "navigation"; url: string; title?: string; referrer?: string }
  | { kind: "interaction"; type: "keyboard"; eventType: "keydown" | "keyup"; key: string; redacted?: boolean }
  | { kind: "interaction"; type: "selection"; selectedText: string };

export interface InteractionTarget {
  selector?: string;
  tagName?: string;
  dataTestId?: string;
  id?: string;
  name?: string;
  role?: string | null;
  href?: string;
  textPreview?: string;
}

export interface NetworkEvent {
  kind: "network";
  method: string;
  url: string;
  subtype?: NetworkSubtype;
  status?: number;
  statusText?: string;
  durationMs?: number;
  requestId?: string;
  request: {
    headers?: NetworkHeader[];
    body?: NetworkBody;
  };
  response?: {
    headers?: NetworkHeader[];
    body?: NetworkBody;
  };
  failureText?: string;
}

export interface NetworkHeader {
  name: string;
  value: string;
}

export interface NetworkBody {
  disposition: "captured" | "truncated" | "omitted" | "unavailable";
  encoding?: "utf8" | "base64";
  mimeType?: string;
  value?: string;
  byteLength?: number;
  omittedByteLength?: number;
  reason?: string;
}

export interface ErrorEvent {
  kind: "error";
  message: string;
  stack?: string;
  source: "page" | "extension" | "runtime";
}

export interface LifecycleEvent {
  kind: "lifecycle";
  phase: CapturePhase;
  detail: string;
}

export interface ArchiveAnnotation {
  id: string;
  kind: "merge-group";
  memberIds: string[];
  tags?: string[];
  label: string;
  createdAt: IsoTimestamp;
}`;

type TokenBase = {
	id: string;
	label: string;
	token: string | null;
	tokenPrefix: string;
	scopes: string[];
	createdAt: number;
	expiresAt: number | null;
	lastUsedAt: number | null;
	revokedAt: number | null;
};

function formatDateTime(value: number | null, fallback = "Never"): string {
	if (!value) return fallback;
	return new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(value));
}

function formatExpiry(value: number | null): string {
	if (!value) return "Permanent";
	return new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(value));
}

function formatTokenPrefix(prefix: string): string {
	return `${prefix}...`;
}

function activeTokens<T extends TokenBase>(tokens: T[]): T[] {
	const now = Date.now();
	return tokens.filter(
		(token) =>
			token.revokedAt === null &&
			(token.expiresAt === null || token.expiresAt > now),
	);
}

function TokenWarning(props: { children: React.ReactNode }): React.JSX.Element {
	return (
		<div className="flex gap-3 rounded-md border border-warning/35 bg-warning/10 p-3 text-sm text-muted-foreground">
			{/* One 20px line of text-sm: the 16px icon sits 2px down to share its centre. */}
			<AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
			<p>{props.children}</p>
		</div>
	);
}

function TokenStatusBadge(props: { token: TokenBase }): React.JSX.Element {
	const expired =
		props.token.expiresAt !== null && props.token.expiresAt <= Date.now();
	if (props.token.revokedAt) return <Badge variant="muted">Revoked</Badge>;
	if (expired) return <Badge variant="muted">Expired</Badge>;
	if (props.token.lastUsedAt) return <Badge variant="success">Used</Badge>;
	return <Badge variant="outline">New</Badge>;
}

function CreatedTokenPanel(props: {
	token: string;
	copyLabel: string;
	copied: boolean;
	onCopy: () => void;
	extraAction?: React.ReactNode;
	children: React.ReactNode;
}): React.JSX.Element {
	return (
		<div className="rounded-md bg-primary/8 p-3 text-sm">
			<div className="mb-1 flex items-center gap-2 font-medium text-foreground">
				<ShieldCheck className="size-4 text-primary" aria-hidden />
				New token is ready
			</div>
			<p className="mb-2 text-muted-foreground">{props.children}</p>
			<div className="flex items-center gap-2 overflow-hidden rounded-md border border-border bg-background pl-3 pr-1.5 font-mono text-sm">
				<code className="flex-1 truncate py-2">
					{props.token}
				</code>
				<div className="my-1 flex shrink-0 items-center gap-1">
					{props.extraAction}
					<button
						type="button"
						onClick={props.onCopy}
						className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-2.5 py-1.5 font-medium text-foreground transition-colors hover:bg-muted"
					>
						{props.copied ? (
							<Check className="size-3.5 text-primary" aria-hidden />
						) : (
							<Copy className="size-3.5" aria-hidden />
						)}
						{props.copied ? "Copied" : props.copyLabel}
					</button>
				</div>
			</div>
		</div>
	);
}

function TokenSecret(props: {
	token: TokenBase;
	onCopy: () => void;
}): React.JSX.Element {
	const value = props.token.token ?? formatTokenPrefix(props.token.tokenPrefix);
	return (
		<span
			className="inline-flex min-w-0 items-center gap-1.5 font-mono"
		>
			<KeyRound className="size-3.5" aria-hidden />
			<span className="break-all">{value}</span>
			<Hint label="Copy">
				<Button
					variant="ghost"
					size="icon-sm"
					className="size-7"
					disabled={!props.token.token}
					onClick={props.onCopy}
					aria-label={`Copy ${props.token.label}`}
				>
					<Copy aria-hidden />
				</Button>
			</Hint>
		</span>
	);
}

function PermanentTokenOption(props: { isPermanent: boolean; isDisabled: boolean; onChange: (isPermanent: boolean) => void }): React.JSX.Element {
	return (
		<label className="flex items-center gap-2 text-sm text-muted-foreground md:col-span-3">
			<Checkbox checked={props.isPermanent} disabled={props.isDisabled} onCheckedChange={props.onChange} />
			Never expires
		</label>
	);
}

/** The tokens of one kind, or a line that says there are none. */
function TokenList<T extends TokenBase>(props: {
	tokens: T[];
	isPending: boolean;
	isRevoking: boolean;
	emptyText: string;
	describe: (token: T) => string;
	onCopy: (token: T) => void;
	onRevoke: (token: T) => void;
}): React.JSX.Element {
	if (props.isPending) return <Skeleton className="m-4 h-12" />;
	if (props.tokens.length === 0) return <p className="px-4 py-8 text-center text-sm text-muted-foreground">{props.emptyText}</p>;
	return (
		<ul className="divide-y divide-border">
			{props.tokens.map((token) => (
				<li key={token.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
					<div className="min-w-0 flex-1 basis-72">
						<p className="flex items-center gap-2">
							<span className="truncate font-medium text-foreground">{token.label}</span>
							<TokenStatusBadge token={token} />
						</p>
						<p className="text-muted-foreground">{props.describe(token)}</p>
						<p className="flex flex-wrap items-center gap-x-4 text-muted-foreground">
							<TokenSecret token={token} onCopy={() => props.onCopy(token)} />
							<span>Expires {formatExpiry(token.expiresAt)}</span>
							<span>Last used {formatDateTime(token.lastUsedAt)}</span>
						</p>
					</div>
					<Button variant="outline" size="sm" disabled={token.revokedAt !== null || props.isRevoking} onClick={() => props.onRevoke(token)}>
						Revoke
					</Button>
				</li>
			))}
		</ul>
	);
}

export function SettingsPage(): React.JSX.Element {
	return (
		<SettingsLayout>
			<Outlet />
		</SettingsLayout>
	);
}

export function SettingsOverviewPage(): React.JSX.Element {
	const clerk = useClerk();
	const profileQuery = useAccountProfile();
	const profile = profileQuery.data ?? null;
	const activeOrg = profile?.organizations.find((org) => org.isActive) ?? null;
	const name = profile?.user.displayName ?? profile?.user.email ?? "Signed in";
	const [copied, setCopied] = useState(false);

	const onCopy = (): void => {
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1800);
		void copyToClipboard(INSTALL_COMMAND).catch(() => undefined);
	};

	return (
		<SettingsSections>
			<SettingsSection title="Profile">
				{profileQuery.isPending ? (
					<Skeleton className="h-10 w-full" />
				) : (
					<div className="flex items-center gap-3">
						{profile?.user.imageUrl ? (
							<img src={profile.user.imageUrl} alt="" className="size-10 rounded-full object-cover" />
						) : (
							<PersonAvatar name={name} className="size-10 text-sm" />
						)}
						<div className="min-w-0 flex-1">
							<p className="truncate font-medium text-foreground">{name}</p>
							<p className="truncate text-sm text-muted-foreground">{profile?.user.email ?? ""}</p>
						</div>
						<Button variant="outline" size="sm" onClick={() => clerk.openUserProfile()}>
							<UserCog aria-hidden />
							Manage account
						</Button>
					</div>
				)}
			</SettingsSection>

			<SettingsSection title="Active organisation" description="New recordings are uploaded here.">
				<div className="flex items-center gap-3">
					<PersonAvatar name={activeOrg?.name ?? "?"} className="size-10 rounded-md text-sm" />
					<div className="min-w-0 flex-1">
						<p className="truncate font-medium text-foreground">{activeOrg?.name ?? "No active organisation"}</p>
						{activeOrg ? <p className="truncate text-sm text-muted-foreground">Your role is {activeOrg.role}</p> : null}
					</div>
					<Link to="/organisations" className={buttonVariants({ variant: "outline", size: "sm" })}>
						Change
					</Link>
				</div>
			</SettingsSection>

			<SettingsSection title="Recorders" description="Record from the browser, or from the desktop app on a Mac." bodyClassName="divide-y divide-border p-0">
				<div className="flex items-center gap-4 px-4 py-3">
					<p className="min-w-0 flex-1 text-sm font-medium">Browser extension</p>
					<a
						href="https://chromewebstore.google.com/detail/ddllejobfkkbmijlflllnnfihfbmhmfh"
						target="_blank"
						rel="noreferrer"
						className={buttonVariants({ variant: "outline", size: "sm" })}
					>
						Get it from the Chrome store
						<ExternalLink aria-hidden />
					</a>
				</div>
				<div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
					<p className="flex-1 basis-32 text-sm font-medium">Desktop app</p>
					<code className="min-w-0 max-w-full truncate rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs" title={INSTALL_COMMAND}>
						{INSTALL_COMMAND}
					</code>
					<Button variant="outline" size="sm" onClick={onCopy}>
						{copied ? <Check aria-hidden /> : <Copy aria-hidden />}
						{copied ? "Copied" : "Copy command"}
					</Button>
				</div>
			</SettingsSection>
		</SettingsSections>
	);
}

export function SettingsAiTokensPage(): React.JSX.Element {
	const toast = useToast();
	const aiTokensQuery = useAiAccessTokens();
	const createAiToken = useCreateAiAccessToken();
	const revokeAiToken = useRevokeAiAccessToken();
	const [copiedAiToken, setCopiedAiToken] = useState(false);
	const [copiedAiPrompt, setCopiedAiPrompt] = useState(false);
	const [aiTokenLabel, setAiTokenLabel] = useState(DEFAULT_AI_TOKEN_LABEL);
	const [aiTokenAccess, setAiTokenAccess] = useState<"debug" | "mcp">("debug");
	const [aiTokenExpiryDays, setAiTokenExpiryDays] = useState(
		DEFAULT_AI_TOKEN_EXPIRY_DAYS,
	);
	const [aiTokenPermanent, setAiTokenPermanent] = useState(false);
	const [createdAiToken, setCreatedAiToken] = useState<{
		id: string;
		token: string;
	} | null>(null);
	const [tokenToRevoke, setTokenToRevoke] = useState<ApiAiAccessToken | null>(
		null,
	);

	const aiTokens = activeTokens(aiTokensQuery.data?.accessTokens ?? []);
	const mcpApiOrigin = new URL(apiOrigin, window.location.origin).href.replace(
		/\/+$/,
		"",
	);

	const onCopyAiToken = (): void => {
		if (!createdAiToken) return;
		setCopiedAiToken(true);
		window.setTimeout(() => setCopiedAiToken(false), 1800);
		void copyToClipboard(createdAiToken.token)
			.then(() => toast.success("AI token copied"))
			.catch((error) =>
				toast.error(
					"Unable to copy AI token",
					error instanceof Error ? error.message : undefined,
				),
			);
	};

	const onCopyAiPrompt = (): void => {
		if (!createdAiToken) return;
		setCopiedAiPrompt(true);
		window.setTimeout(() => setCopiedAiPrompt(false), 1800);
		void copyToClipboard(buildAiEvidencePrompt(createdAiToken.token))
			.then(() => toast.success("AI prompt copied"))
			.catch((error) =>
				toast.error(
					"Unable to copy AI prompt",
					error instanceof Error ? error.message : undefined,
				),
			);
	};

	const onCopyListedAiToken = (token: ApiAiAccessToken): void => {
		if (!token.token) {
			toast.error(
				"Token secret is not available",
				"Create a new token to show it here.",
			);
			return;
		}
		void copyToClipboard(token.token)
			.then(() => toast.success("AI token copied"))
			.catch((error) =>
				toast.error(
					"Unable to copy AI token",
					error instanceof Error ? error.message : undefined,
				),
			);
	};

	const onCreateAiToken = (event: React.FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const trimmedLabel =
			aiTokenLabel.trim() ||
			(aiTokenAccess === "mcp" ? DEFAULT_MCP_TOKEN_LABEL : DEFAULT_AI_TOKEN_LABEL);
		const parsedDays = Number.parseInt(aiTokenExpiryDays, 10);
		const expiresInDays = Number.isFinite(parsedDays)
			? Math.min(365, Math.max(1, parsedDays))
			: 90;

		createAiToken.mutate(
			{
				label: trimmedLabel,
				access: aiTokenAccess,
				permanent: aiTokenPermanent,
				...(aiTokenPermanent ? {} : { expiresInDays }),
			},
			{
				onSuccess: (payload) => {
					setAiTokenLabel(DEFAULT_AI_TOKEN_LABEL);
					setAiTokenAccess("debug");
					setAiTokenExpiryDays(DEFAULT_AI_TOKEN_EXPIRY_DAYS);
					setAiTokenPermanent(false);
					setCreatedAiToken({
						id: payload.accessToken.id,
						token: payload.token,
					});
					if (payload.accessToken.expiresAt === null) {
						cacheAiAccessTokenSecret(payload.accessToken.id, payload.token);
					}
					setCopiedAiToken(false);
					setCopiedAiPrompt(false);
					toast.success("AI token created");
				},
				onError: (error) => {
					toast.error(
						"Unable to create AI token",
						error instanceof Error ? error.message : undefined,
					);
				},
			},
		);
	};

	const onConfirmRevokeAiToken = (): void => {
		if (!tokenToRevoke) return;
		revokeAiToken.mutate(tokenToRevoke.id, {
			onSuccess: () => {
				toast.success("AI token revoked");
				clearCachedAiAccessTokenSecret(tokenToRevoke.id);
				if (createdAiToken?.id === tokenToRevoke.id) {
					setCreatedAiToken(null);
					setCopiedAiToken(false);
					setCopiedAiPrompt(false);
				}
				setTokenToRevoke(null);
			},
			onError: (error) => {
				toast.error(
					"Unable to revoke AI token",
					error instanceof Error ? error.message : undefined,
				);
			},
		});
	};

	return (
		<SettingsSections>
			<SettingsSection
				title="New AI token"
				description="Lets an AI assistant such as Codex or Claude Code open your recordings."
			>
				<div className="flex flex-col gap-5">
					<TokenWarning>
						An LLM or user with this token can load the evidence session and
						inspect captured request data.
					</TokenWarning>

					<form
						className="grid gap-3 md:grid-cols-[minmax(0,1fr)_8rem_auto]"
						onSubmit={onCreateAiToken}
					>
						<Field
							label="Access"
							className="md:col-span-3"
							hint={
								aiTokenAccess === "mcp"
									? "MCP can create, change, share, and delete evidence with your current permissions. It cannot access organisation settings or manage members, roles, or tokens."
									: "Read evidence sessions and captured request data that your account can view and download."
							}
						>
							<SimpleSelect<"debug" | "mcp">
								ariaLabel="AI token access"
								value={aiTokenAccess}
								options={[
									{ value: "debug", label: "Evidence debug, read only" },
									{ value: "mcp", label: "MCP, act as your account" },
								]}
								disabled={createAiToken.isPending}
								onValueChange={(access) => {
									setAiTokenAccess(access);
									if (
										aiTokenLabel === DEFAULT_AI_TOKEN_LABEL ||
										aiTokenLabel === DEFAULT_MCP_TOKEN_LABEL
									) {
										setAiTokenLabel(
											access === "mcp"
												? DEFAULT_MCP_TOKEN_LABEL
												: DEFAULT_AI_TOKEN_LABEL,
										);
									}
								}}
							/>
						</Field>
						<Field label="Label" htmlFor="ai-token-label">
							<Input
								id="ai-token-label"
								value={aiTokenLabel}
								onChange={(event) => setAiTokenLabel(event.target.value)}
								placeholder={DEFAULT_AI_TOKEN_LABEL}
								disabled={createAiToken.isPending}
							/>
						</Field>
						<Field label="Days" htmlFor="ai-token-expiry">
							<Input
								id="ai-token-expiry"
								type="number"
								min={1}
								max={365}
								value={aiTokenExpiryDays}
								onChange={(event) => setAiTokenExpiryDays(event.target.value)}
								disabled={createAiToken.isPending || aiTokenPermanent}
							/>
						</Field>
						<div className="flex items-end">
							<Button
								type="submit"
								className="w-full md:w-auto"
								disabled={createAiToken.isPending}
							>
								<Plus aria-hidden />
								{createAiToken.isPending ? "Creating..." : "Create token"}
							</Button>
						</div>
						<PermanentTokenOption isPermanent={aiTokenPermanent} isDisabled={createAiToken.isPending} onChange={setAiTokenPermanent} />
					</form>

					{createdAiToken ? (
						<CreatedTokenPanel
							token={createdAiToken.token}
							copyLabel="Copy token"
							copied={copiedAiToken}
							onCopy={onCopyAiToken}
							extraAction={
								<button
									type="button"
									onClick={onCopyAiPrompt}
									className="inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 font-medium text-primary-foreground transition-colors hover:bg-primary/90"
								>
									{copiedAiPrompt ? (
										<Check className="size-3.5" aria-hidden />
									) : (
										<Copy className="size-3.5" aria-hidden />
									)}
									{copiedAiPrompt ? "Copied prompt" : "Copy prompt"}
								</button>
							}
						>
							This token stays visible here. Keep it only where evidence access is
							allowed.
						</CreatedTokenPanel>
					) : null}
				</div>
			</SettingsSection>
			<SettingsSection title="Your AI tokens" bodyClassName="p-0">
				<TokenList
					tokens={aiTokens}
					isPending={aiTokensQuery.isPending}
					isRevoking={revokeAiToken.isPending}
					emptyText="No AI tokens yet."
					describe={(token) =>
						token.scopes.includes("mcp") ? `Acts on recordings with your permissions, not on settings (MCP, ${token.tokenVersion})` : `Reads recordings only (${token.tokenVersion})`
					}
					onCopy={onCopyListedAiToken}
					onRevoke={setTokenToRevoke}
				/>
			</SettingsSection>
			<SettingsSection
				title="Connect Codex or Claude Code"
				description="Create a token with MCP access, then run the local MCP command."
			>
				<div className="space-y-3 text-sm">
					<p className="text-muted-foreground">
						Set <code>JL_AI_TOKEN</code> to your token in the environment that
						starts your client. Install Bun and the Jittle Lamp repository
						dependencies, then replace the example path with your checkout's
						absolute path.
					</p>
					<details>
						<summary className="cursor-pointer font-medium">
							Codex configuration
						</summary>
						<p className="mt-2 text-muted-foreground">
							Add to your Codex config.toml.
						</p>
						<pre className="mt-2 overflow-x-auto rounded-md bg-secondary p-3 text-sm">
							<code>{`[mcp_servers.jittlelamp]\ncommand = "bun"\nargs = ["run", "/absolute/path/jittle-lamp/apps/mcp/src/index.ts"]\nenv_vars = ["JL_AI_TOKEN"]\n\n[mcp_servers.jittlelamp.env]\nJITTLE_LAMP_API_ORIGIN = ${JSON.stringify(mcpApiOrigin)}`}</code>
						</pre>
					</details>
					<details>
						<summary className="cursor-pointer font-medium">
							Claude Code configuration
						</summary>
						<p className="mt-2 text-muted-foreground">
							Add to your project's .mcp.json.
						</p>
						<pre className="mt-2 overflow-x-auto rounded-md bg-secondary p-3 text-sm">
							<code>{JSON.stringify({
								mcpServers: {
									jittlelamp: {
										command: "bun",
										args: [
											"run",
											"/absolute/path/jittle-lamp/apps/mcp/src/index.ts",
										],
										env: {
											JL_AI_TOKEN: "${JL_AI_TOKEN}",
											JITTLE_LAMP_API_ORIGIN: mcpApiOrigin,
										},
									},
								},
							}, null, 2)}</code>
						</pre>
					</details>
					<a
						href="https://github.com/namdien177/jittle-lamp/blob/main/docs/mcp.md"
						target="_blank"
						rel="noreferrer"
						className={buttonVariants({ variant: "ghost", size: "sm" })}
					>
						MCP setup and tools
						<ExternalLink aria-hidden />
					</a>
				</div>
			</SettingsSection>
			<ConfirmDialog
				open={Boolean(tokenToRevoke)}
				title="Revoke AI token"
				description={
					tokenToRevoke
						? `${tokenToRevoke.label} will stop working immediately.`
						: undefined
				}
				confirmLabel="Revoke"
				destructive
				busy={revokeAiToken.isPending}
				onConfirm={onConfirmRevokeAiToken}
				onCancel={() => setTokenToRevoke(null)}
			/>
		</SettingsSections>
	);
}

function buildAutomationUploadCurl(token: string): string {
	return [
		`curl -X POST "${apiOrigin}/automation/evidences/zip?title=My%20automation%20run"`,
		`  -H "Authorization: Bearer ${token}"`,
		'  -H "Content-Type: application/zip"',
		"  --data-binary @evidence.zip",
	].join(" \\\n");
}

export function SettingsApiTokensPage(): React.JSX.Element {
	const toast = useToast();
	const profileQuery = useAccountProfile();
	const apiTokensQuery = useAutomationApiTokens();
	const createApiToken = useCreateAutomationApiToken();
	const revokeApiToken = useRevokeAutomationApiToken();
	const [apiTokenLabel, setApiTokenLabel] = useState(DEFAULT_API_TOKEN_LABEL);
	const [apiTokenExpiryDays, setApiTokenExpiryDays] = useState(
		DEFAULT_API_TOKEN_EXPIRY_DAYS,
	);
	const [apiTokenPermanent, setApiTokenPermanent] = useState(false);
	const [copiedApiToken, setCopiedApiToken] = useState(false);
	const [copiedCurl, setCopiedCurl] = useState(false);
	const [copiedArchiveStandard, setCopiedArchiveStandard] = useState(false);
	const [createdApiToken, setCreatedApiToken] = useState<{
		id: string;
		token: string;
	} | null>(null);
	const [tokenToRevoke, setTokenToRevoke] =
		useState<ApiAutomationApiToken | null>(null);

	const profile = profileQuery.data ?? null;
	const activeOrg = profile?.organizations.find((org) => org.isActive) ?? null;
	const orgNameById = useMemo(() => {
		const names = new Map<string, string>();
		for (const org of profile?.organizations ?? []) names.set(org.id, org.name);
		return names;
	}, [profile?.organizations]);
	const apiTokens = activeTokens(apiTokensQuery.data?.apiTokens ?? []);

	const onCopyCreatedApiToken = (): void => {
		if (!createdApiToken) return;
		setCopiedApiToken(true);
		window.setTimeout(() => setCopiedApiToken(false), 1800);
		void copyToClipboard(createdApiToken.token)
			.then(() => toast.success("API token copied"))
			.catch((error) =>
				toast.error(
					"Unable to copy API token",
					error instanceof Error ? error.message : undefined,
				),
			);
	};

	const onCopyCreatedCurl = (): void => {
		if (!createdApiToken) return;
		setCopiedCurl(true);
		window.setTimeout(() => setCopiedCurl(false), 1800);
		void copyToClipboard(buildAutomationUploadCurl(createdApiToken.token))
			.then(() => toast.success("Upload command copied"))
			.catch((error) =>
				toast.error(
					"Unable to copy upload command",
					error instanceof Error ? error.message : undefined,
				),
			);
	};

	const onCopyArchiveStandard = (): void => {
		setCopiedArchiveStandard(true);
		window.setTimeout(() => setCopiedArchiveStandard(false), 1800);
		void copyToClipboard(SESSION_ARCHIVE_STANDARD)
			.then(() => toast.success("Archive standard copied"))
			.catch((error) =>
				toast.error(
					"Unable to copy archive standard",
					error instanceof Error ? error.message : undefined,
				),
			);
	};

	const onCopyListedApiToken = (token: ApiAutomationApiToken): void => {
		if (!token.token) {
			toast.error("Token secret is not available");
			return;
		}
		void copyToClipboard(token.token)
			.then(() => toast.success("API token copied"))
			.catch((error) =>
				toast.error(
					"Unable to copy API token",
					error instanceof Error ? error.message : undefined,
				),
			);
	};

	const onCreateApiToken = (event: React.FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const trimmedLabel = apiTokenLabel.trim() || DEFAULT_API_TOKEN_LABEL;
		const parsedDays = Number.parseInt(apiTokenExpiryDays, 10);
		const expiresInDays = Number.isFinite(parsedDays)
			? Math.min(3650, Math.max(1, parsedDays))
			: 365;

		createApiToken.mutate(
			{
				label: trimmedLabel,
				permanent: apiTokenPermanent,
				...(activeOrg ? { orgId: activeOrg.id } : {}),
				...(apiTokenPermanent ? {} : { expiresInDays }),
			},
			{
				onSuccess: (payload) => {
					setApiTokenLabel(DEFAULT_API_TOKEN_LABEL);
					setApiTokenExpiryDays(DEFAULT_API_TOKEN_EXPIRY_DAYS);
					setApiTokenPermanent(false);
					setCreatedApiToken({
						id: payload.apiToken.id,
						token: payload.token,
					});
					setCopiedApiToken(false);
					setCopiedCurl(false);
					toast.success("API token created");
				},
				onError: (error) => {
					toast.error(
						"Unable to create API token",
						error instanceof Error ? error.message : undefined,
					);
				},
			},
		);
	};

	const onConfirmRevokeApiToken = (): void => {
		if (!tokenToRevoke) return;
		revokeApiToken.mutate(tokenToRevoke.id, {
			onSuccess: () => {
				toast.success("API token revoked");
				if (createdApiToken?.id === tokenToRevoke.id) {
					setCreatedApiToken(null);
					setCopiedApiToken(false);
					setCopiedCurl(false);
				}
				setTokenToRevoke(null);
			},
			onError: (error) => {
				toast.error(
					"Unable to revoke API token",
					error instanceof Error ? error.message : undefined,
				);
			},
		});
	};

	return (
		<SettingsSections>
			<SettingsSection
				title="New API token"
				description="Lets a script or CI job upload recordings."
			>
				<div className="flex flex-col gap-5">
					<TokenWarning>
						This token can create evidence in the active organisation.
					</TokenWarning>

					<form
						className="grid gap-3 md:grid-cols-[minmax(0,1fr)_8rem_auto]"
						onSubmit={onCreateApiToken}
					>
						<Field label="Label" htmlFor="api-token-label">
							<Input
								id="api-token-label"
								value={apiTokenLabel}
								onChange={(event) => setApiTokenLabel(event.target.value)}
								placeholder={DEFAULT_API_TOKEN_LABEL}
								disabled={createApiToken.isPending}
							/>
						</Field>
						<Field label="Days" htmlFor="api-token-expiry">
							<Input
								id="api-token-expiry"
								type="number"
								min={1}
								max={3650}
								value={apiTokenExpiryDays}
								onChange={(event) => setApiTokenExpiryDays(event.target.value)}
								disabled={createApiToken.isPending || apiTokenPermanent}
							/>
						</Field>
						<div className="flex items-end">
							<Button
								type="submit"
								className="w-full md:w-auto"
								disabled={
									createApiToken.isPending ||
									profileQuery.isPending ||
									activeOrg === null
								}
							>
								<Plus aria-hidden />
								{createApiToken.isPending ? "Creating..." : "Create token"}
							</Button>
						</div>
						<PermanentTokenOption isPermanent={apiTokenPermanent} isDisabled={createApiToken.isPending} onChange={setApiTokenPermanent} />
					</form>

					{createdApiToken ? (
						<CreatedTokenPanel
							token={createdApiToken.token}
							copyLabel="Copy token"
							copied={copiedApiToken}
							onCopy={onCopyCreatedApiToken}
							extraAction={
								<button
									type="button"
									onClick={onCopyCreatedCurl}
									className="inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 font-medium text-primary-foreground transition-colors hover:bg-primary/90"
								>
									{copiedCurl ? (
										<Check className="size-3.5" aria-hidden />
									) : (
										<Copy className="size-3.5" aria-hidden />
									)}
									{copiedCurl ? "Copied curl" : "Copy curl"}
								</button>
							}
						>
							Use this as a Bearer token when uploading automation evidence.
						</CreatedTokenPanel>
					) : null}
				</div>
			</SettingsSection>
			<SettingsSection title="Your API tokens" bodyClassName="p-0">
				<TokenList
					tokens={apiTokens}
					isPending={apiTokensQuery.isPending}
					isRevoking={revokeApiToken.isPending}
					emptyText="No API tokens yet."
					describe={(token) => `Uploads to ${orgNameById.get(token.orgId) ?? "an organisation"} (${token.scopes.join(", ") || "no scopes"})`}
					onCopy={onCopyListedApiToken}
					onRevoke={setTokenToRevoke}
				/>
			</SettingsSection>
			<SettingsSection
				title="What to upload"
				description="One ZIP of at most 20 MB with session.archive.json, and recording.webm or recording.mp4."
				bodyClassName="p-0"
				actions={
					<Button type="button" variant="outline" size="sm" onClick={onCopyArchiveStandard}>
						{copiedArchiveStandard ? <Check aria-hidden /> : <Copy aria-hidden />}
						{copiedArchiveStandard ? "Copied" : "Copy the types"}
					</Button>
				}
			>
				<details>
					<summary className="cursor-pointer px-4 py-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
						The types of session.archive.json (schemaVersion 3, 4 or 5)
					</summary>
					<pre className="jl-scroll max-h-[32rem] overflow-auto border-t border-border bg-muted/50 p-4 text-xs leading-relaxed text-muted-foreground">
						<code>{SESSION_ARCHIVE_STANDARD}</code>
					</pre>
				</details>
			</SettingsSection>
			<ConfirmDialog
				open={Boolean(tokenToRevoke)}
				title="Revoke API token"
				description={
					tokenToRevoke
						? `${tokenToRevoke.label} will stop working immediately.`
						: undefined
				}
				confirmLabel="Revoke"
				destructive
				busy={revokeApiToken.isPending}
				onConfirm={onConfirmRevokeApiToken}
				onCancel={() => setTokenToRevoke(null)}
			/>
		</SettingsSections>
	);
}

const mutationError = (error: unknown): string =>
	error instanceof Error ? error.message : "The migration request failed.";

function ProgressRow(props: {
	label: string;
	completed: number;
	total: number;
}): React.JSX.Element {
	const percent = migrationProgressPercent(props.completed, props.total);
	return (
		<div className="grid gap-1">
			<div className="flex justify-between text-sm text-muted-foreground">
				<span>{props.label}</span>
				<span>{props.completed.toLocaleString()} / {props.total.toLocaleString()}</span>
			</div>
			<div className="h-2 overflow-hidden rounded-full bg-muted">
				<div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
			</div>
		</div>
	);
}

export function SettingsMigrationPage(): React.JSX.Element {
	const toast = useToast();
	const profileQuery = useAccountProfile();
	const activeOrg = profileQuery.data?.organizations.find((org) => org.isActive) ?? null;
	const canSend = Boolean(activeOrg && !activeOrg.isPersonal && activeOrg.role === "admin");
	const statusQuery = useMigrationStatus(canSend ? activeOrg?.id ?? null : null);
	const inboundQuery = useInboundMigrations();
	const createReceiver = useCreateMigrationReceiverCode();
	const revokeReceiver = useRevokeMigrationReceiverCode();
	const checkCompatibility = useCheckMigrationCompatibility();
	const pair = usePairMigration();
	const startRun = useStartMigrationRun();
	const runAction = useMigrationRunAction();
	const finalize = useFinalizeMigration();
	const abort = useAbortMigrationFinalization();
	const breakLink = useBreakMigration();
	const [receiverCode, setReceiverCode] = useState<ReceiverCode | null>(null);
	const [targetApiOrigin, setTargetApiOrigin] = useState("");
	const [passphrase, setPassphrase] = useState("");
	const [compatibility, setCompatibility] = useState<MigrationCompatibility | null>(null);
	const [finalizeConfirmed, setFinalizeConfirmed] = useState(false);
	const [breakConfirmation, setBreakConfirmation] = useState("");
	const status = statusQuery.data;
	const actions = migrationActions(status);
	const run = status?.run;
	const orgId = activeOrg?.id ?? "";
	const busy =
		pair.isPending || startRun.isPending || runAction.isPending || finalize.isPending ||
		abort.isPending || breakLink.isPending;

	const reportError = (title: string) => (error: unknown) =>
		toast.error(title, mutationError(error));

	return (
		<SettingsSections>
			<SettingsSection title="Receive data" description="Create a one-time code valid for 15 minutes.">
				<div className="grid gap-3">
					{receiverCode ? (
						<div className="grid gap-2 rounded-md border border-border bg-muted p-3 font-mono text-sm">
							<span className="break-all">{receiverCode.apiOrigin}</span>
							<span className="break-all font-semibold text-foreground">{receiverCode.passphrase}</span>
							<span className="text-muted-foreground">Expires {formatDateTime(receiverCode.expiresAt)}</span>
						</div>
					) : null}
					<div className="flex flex-wrap gap-2">
						<Button
							disabled={createReceiver.isPending}
							onClick={() => createReceiver.mutate(undefined, {
								onSuccess: ({ receiverCode: code }) => setReceiverCode(code),
								onError: reportError("Unable to create receiver code"),
							})}
						>
							{receiverCode ? "Generate new code" : "Generate receiver code"}
						</Button>
						{receiverCode ? (
							<Button variant="outline" disabled={revokeReceiver.isPending} onClick={() =>
								revokeReceiver.mutate(receiverCode.id, {
									onSuccess: () => setReceiverCode(null),
									onError: reportError("Unable to revoke receiver code"),
								})
							}>Revoke</Button>
						) : null}
					</div>
					{(inboundQuery.data?.migrations ?? []).map((migration) => (
						<div key={migration.link?.id} className="rounded-md border border-border p-3 text-sm">
							<div className="flex justify-between gap-2"><span>{migration.link?.remoteApiOrigin}</span><Badge variant="outline">{migration.run?.status ?? migration.accessState}</Badge></div>
							{migration.run ? <ProgressRow label="Records" {...migration.run.progress.records} /> : null}
						</div>
					))}
				</div>
			</SettingsSection>

			<SettingsSection title="Send active organisation" description="Check compatibility before redeeming a receiver code.">
				{canSend && activeOrg ? (
					<div className="grid gap-3">
						<div className="grid gap-3 md:grid-cols-2">
							<Field label="Destination API origin" htmlFor="migration-origin">
								<Input id="migration-origin" type="url" placeholder="https://api.destination.example" value={targetApiOrigin} onChange={(event) => {
									setTargetApiOrigin(event.target.value);
									setCompatibility(null);
								}} />
							</Field>
							<Field label="One-time passphrase" htmlFor="migration-passphrase">
								<Input id="migration-passphrase" type="password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} />
							</Field>
						</div>
						<div className="flex flex-wrap gap-2">
							<Button variant="outline" disabled={!targetApiOrigin || checkCompatibility.isPending} onClick={() =>
								checkCompatibility.mutate({ orgId, targetApiOrigin }, {
									onSuccess: ({ compatibility: result }) => setCompatibility(result),
									onError: reportError("Destination is not compatible"),
								})
							}>Check compatibility</Button>
							<Button disabled={!compatibility || !passphrase || pair.isPending} onClick={() =>
								pair.mutate({ orgId, targetApiOrigin, passphrase }, {
									onSuccess: () => { setPassphrase(""); toast.success("Migration paired and queued"); },
									onError: reportError("Unable to pair migration"),
								})
							}>Pair and start</Button>
						</div>
						{compatibility ? (
							<div className="rounded-md border border-success/35 bg-success/10 p-3 text-sm">
								<p className="font-semibold">Compatible Jittle Lamp {compatibility.applicationVersion}</p>
								<p className="text-muted-foreground">Protocol {compatibility.protocolVersion}, {compatibility.features.join(", ")}</p>
							</div>
						) : null}
					</div>
				) : <p className="text-sm text-muted-foreground">Select a team organisation where you are an admin.</p>}
			</SettingsSection>

			{status?.link ? (
				<SettingsSection title="Current link" description={`${status.link.remoteApiOrigin}, ${status.link.state}`}>
					<div className="grid gap-4">
						{run ? (
							<div className="grid gap-3">
								<div className="flex flex-wrap items-center gap-2"><Badge variant="brand">{run.stage}</Badge><Badge variant="outline">{run.status}</Badge>{run.errorMessage ? <span className="text-sm text-destructive">{run.errorMessage}</span> : null}</div>
								<ProgressRow label="Identities" {...run.progress.identities} />
								<ProgressRow label="Records" {...run.progress.records} />
								<ProgressRow label="Artifacts" {...run.progress.artifacts} />
								<ProgressRow label="Bytes" completed={run.progress.bytes.transferred} total={run.progress.bytes.total} />
							</div>
						) : null}
						<div className="flex flex-wrap gap-2">
							{actions.canPause && run ? <Button variant="outline" disabled={busy} onClick={() => runAction.mutate({ orgId, runId: run.id, action: "pause" }, { onError: reportError("Unable to pause") })}>Pause</Button> : null}
							{actions.canResume && run ? <Button disabled={busy} onClick={() => runAction.mutate({ orgId, runId: run.id, action: "resume" }, { onError: reportError("Unable to resume") })}>Resume</Button> : null}
							{actions.canSync ? <Button disabled={busy} onClick={() => startRun.mutate({ orgId, kind: "delta" }, { onError: reportError("Unable to sync changes") })}>Sync changes</Button> : null}
							{actions.canRetry && run ? <><Button disabled={busy} onClick={() => runAction.mutate({ orgId, runId: run.id, action: "retry" }, { onError: reportError("Unable to retry") })}>Retry</Button><Button variant="outline" disabled={busy} onClick={() => runAction.mutate({ orgId, runId: run.id, action: "retry", override: true }, { onError: reportError("Unable to override retry") })}>Retry with override</Button></> : null}
						</div>
						{actions.canFinalize ? <label className="flex items-center gap-2 rounded-md border border-warning/35 bg-warning/10 p-3 text-sm"><Checkbox checked={finalizeConfirmed} onCheckedChange={setFinalizeConfirmed} />I understand the source becomes read-only.<Button className="ml-auto" disabled={!finalizeConfirmed || busy} onClick={() => finalize.mutate(orgId, { onError: reportError("Unable to finalize") })}>Finalize</Button></label> : null}
						{actions.canAbortFinalization ? <Button variant="outline" disabled={busy} onClick={() => abort.mutate(orgId, { onError: reportError("Unable to abort finalization") })}>Abort finalization</Button> : null}
						{actions.canBreak ? <div className="grid gap-2 rounded-md border border-destructive/35 p-3"><Field label={`Type ${activeOrg?.name} to unlock the source`} htmlFor="break-migration"><Input id="break-migration" value={breakConfirmation} onChange={(event) => setBreakConfirmation(event.target.value)} /></Field><Button variant="destructive" disabled={breakConfirmation !== activeOrg?.name || busy} onClick={() => breakLink.mutate(orgId, { onSuccess: () => setBreakConfirmation(""), onError: reportError("Unable to break migration") })}>Break migration</Button></div> : null}
					</div>
				</SettingsSection>
			) : null}
		</SettingsSections>
	);
}
