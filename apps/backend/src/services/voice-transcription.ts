import { createHash } from "node:crypto";
import {
	type ArchiveVoice,
	buildOpenAiTranscriptionCatalog,
	classifyOpenAiTranscriptionModel,
	type EvidenceVoiceTranscriptionState,
	estimateVoiceTranscriptionCostUsd,
	extensionArchiveSchemaVersion,
	findVoiceSpeechWindows,
	generateArchiveEntryId,
	isVoiceArtifact,
	MAX_AUTO_VOICE_DURATION_SECONDS,
	type ModelAccountEvent,
	maskVoice,
	normalizeOpenAiVoiceModelId,
	type RunModelAccount,
	resolveReactiveOpenAiModelOrder,
	runnerArchiveV4SchemaVersion,
	type SaveBrowserVoiceTranscriptRequest,
	type SaveBrowserVoiceTranscriptResponse,
	type SessionArchive,
	sessionArchiveSchema,
	splitPhraseIntoLines,
	stripOpenAiPrefix,
	toExtensionWireArchive,
	type UpdateVoiceTranscriptionSettingsRequest,
	type VoiceLine,
	type VoiceTranscriptionJob,
	type VoiceTranscriptionLanguageMode,
	type VoiceTranscriptionModelOption,
	type VoiceTranscriptionModelsResponse,
	type VoiceTranscriptionSettings,
	voiceModelIdProblem,
} from "@jittle-lamp/shared";
import {
	and,
	desc,
	eq,
	gte,
	inArray,
	isNull,
	notInArray,
	sql,
} from "drizzle-orm";
import type { Logger } from "pino";

import {
	evidenceArtifacts,
	evidences,
	organizationMigrationStates,
	organizationStorageTransfers,
	organizationVoiceSettings,
	voiceTranscriptionJobs,
} from "../db/schema";
import { createUuidV7 } from "../db/uuid";
import { HttpError, notFound } from "../http/test-http";
import { withBusyRetry } from "./db-busy";
import {
	applyModelAccountEvents,
	budgetMonthStart,
	listModelAccounts,
	orderedUsableAccounts,
	resolveRunAccounts,
} from "./model-accounts";
import { nullableEquals } from "./organization-storage";
import {
	defaultOutboundPolicy,
	guardedFetch,
	type OutboundPolicy,
} from "./outbound-http";
import type { StorageRegistry } from "./storage-registry";
import { createTaskQueue } from "./task-queue";
import type { TestSecrets } from "./test-config";
import { budgetDayStart } from "./test-run-budget";
import type { BackendDb } from "./user-provisioning";
import {
	buildVoiceGlossaryPrompt,
	sliceVoiceWithFfmpeg,
	type VoiceAudioSlicer,
} from "./voice-audio-slicer";

// Server-side BYOK voice transcription (OpenAI first, reactive model selection, auto-triggered
// only for recordings with voice strictly under 5 minutes) plus shared archive voice persistence.

const OPENAI_API_ORIGIN = "https://api.openai.com";
const MODEL_LIST_CACHE_TTL_MS = 5 * 60_000;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_LINE_LENGTH = 500;
const MAX_VOICE_LINES = 5_000;
const DEFAULT_DAILY_BUDGET_USD = 1;
const DEFAULT_MONTHLY_BUDGET_USD = 10;
const DEFAULT_DAILY_MAX_JOBS = 50;
const TRANSFER_ACTIVE_STATUSES = [
	"queued",
	"running",
	"pause_requested",
	"paused",
] as const;

const roundUsd = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
const sha256 = (body: Uint8Array) => createHash("sha256").update(body);

const unprocessable = (code: string, message: string) =>
	new HttpError(422, code, message);

type VoiceSettingsRow = typeof organizationVoiceSettings.$inferSelect;
type VoiceJobRow = typeof voiceTranscriptionJobs.$inferSelect;
type ArtifactRow = typeof evidenceArtifacts.$inferSelect;

type OpenAiTranscriptionSegment = {
	start: number;
	end: number;
	text: string;
};

type OpenAiTranscriptionResponse = {
	text?: string;
	language?: string;
	segments?: Array<{ start?: number; end?: number; text?: string }>;
};

class OpenAiHttpError extends Error {
	constructor(
		readonly status: number,
		readonly body: string,
		readonly retryAfterHeader: string | null,
	) {
		super(`OpenAI request failed (${status}): ${body.slice(0, 240)}`);
		this.name = "OpenAiHttpError";
	}
}

const parseRetryAfterMs = (headerValue: string | null): number | null => {
	if (!headerValue) return null;
	const seconds = Number(headerValue);
	if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1_000));
	const parsed = Date.parse(headerValue);
	return Number.isNaN(parsed) ? null : Math.max(0, parsed - Date.now());
};

const classifyAccountFailure = (
	error: OpenAiHttpError,
): {
	kind: "auth_failed" | "quota_exhausted" | "rate_limited";
	retryAfterMs: number | null;
} | null => {
	if (error.status === 401 || error.status === 403) {
		return { kind: "auth_failed", retryAfterMs: null };
	}
	if (error.status === 402) {
		return { kind: "quota_exhausted", retryAfterMs: null };
	}
	if (error.status === 429) {
		const isQuota = /insufficient[_ ]quota|quota|billing|credit/i.test(
			error.body,
		);
		return {
			kind: isQuota ? "quota_exhausted" : "rate_limited",
			retryAfterMs: parseRetryAfterMs(error.retryAfterHeader),
		};
	}
	return null;
};

const isModelUnavailableError = (error: OpenAiHttpError): boolean => {
	if (error.status === 404) return true;
	if (error.status === 400 || error.status === 403) {
		return /model[_ ]not[_ ]found|does not exist|not supported|unsupported|do not have access/i.test(
			error.body,
		);
	}
	return false;
};

const serializeLikeOriginal = (
	archive: SessionArchive,
	originalVersion: unknown,
): string => {
	if (
		originalVersion === extensionArchiveSchemaVersion &&
		archive.recorder.kind === "browser-extension"
	) {
		return `${JSON.stringify(toExtensionWireArchive(archive))}\n`;
	}
	if (originalVersion === runnerArchiveV4SchemaVersion) {
		return `${JSON.stringify({ ...archive, schemaVersion: runnerArchiveV4SchemaVersion })}\n`;
	}
	return `${JSON.stringify(archive)}\n`;
};

const toJobDto = (row: VoiceJobRow): VoiceTranscriptionJob => ({
	id: row.id,
	evidenceId: row.evidenceId,
	trigger: row.trigger,
	status: row.status,
	provider: row.provider,
	requestedModel: row.requestedModel,
	resolvedModel: row.resolvedModel,
	audioDurationMs: row.audioDurationMs,
	billedDurationMs: row.billedDurationMs,
	costUsd: roundUsd(row.costUsd),
	lineCount: row.lineCount,
	errorCode: row.errorCode,
	errorMessage: row.errorMessage,
	createdAt: row.createdAt,
	startedAt: row.startedAt,
	finishedAt: row.finishedAt,
});

const defaultSettingsRow = (orgId: string): VoiceSettingsRow => ({
	orgId,
	enabled: false,
	autoTranscribe: true,
	provider: "openai",
	model: "auto",
	languageMode: "en-vi",
	maxAutoDurationSeconds: MAX_AUTO_VOICE_DURATION_SECONDS,
	dailyBudgetUsd: DEFAULT_DAILY_BUDGET_USD,
	monthlyBudgetUsd: DEFAULT_MONTHLY_BUDGET_USD,
	dailyMaxJobs: DEFAULT_DAILY_MAX_JOBS,
	updatedBy: null,
	updatedAt: 0,
});

const readSettingsRow = async (
	db: BackendDb,
	orgId: string,
): Promise<VoiceSettingsRow> => {
	const row = await db.query.organizationVoiceSettings.findFirst({
		where: eq(organizationVoiceSettings.orgId, orgId),
	});
	return row ?? defaultSettingsRow(orgId);
};

const readVoiceUsage = async (db: BackendDb, orgId: string, now: number) => {
	const dayStart = budgetDayStart(now);
	const monthStart = budgetMonthStart(now);
	const [row] = await db
		.select({
			todayUsd: sql<number>`coalesce(sum(case when ${voiceTranscriptionJobs.status} = 'succeeded' and ${voiceTranscriptionJobs.finishedAt} >= ${dayStart} then ${voiceTranscriptionJobs.costUsd} else 0 end), 0)`,
			monthUsd: sql<number>`coalesce(sum(case when ${voiceTranscriptionJobs.status} = 'succeeded' then ${voiceTranscriptionJobs.costUsd} else 0 end), 0)`,
			todayJobs: sql<number>`coalesce(sum(case when ${voiceTranscriptionJobs.status} in ('queued', 'running', 'succeeded') and ${voiceTranscriptionJobs.createdAt} >= ${dayStart} then 1 else 0 end), 0)`,
			monthBilledMs: sql<number>`coalesce(sum(case when ${voiceTranscriptionJobs.status} = 'succeeded' then ${voiceTranscriptionJobs.billedDurationMs} else 0 end), 0)`,
		})
		.from(voiceTranscriptionJobs)
		.where(
			and(
				eq(voiceTranscriptionJobs.orgId, orgId),
				gte(voiceTranscriptionJobs.createdAt, monthStart),
			),
		);
	return {
		todayUsd: roundUsd(Number(row?.todayUsd ?? 0)),
		monthUsd: roundUsd(Number(row?.monthUsd ?? 0)),
		todayJobs: Number(row?.todayJobs ?? 0),
		monthMinutes:
			Math.round((Number(row?.monthBilledMs ?? 0) / 60_000) * 100) / 100,
	};
};

const openAiAccountStatus = async (
	db: BackendDb,
	orgId: string,
	now: number,
) => {
	const accounts = await listModelAccounts(db, orgId, now);
	const openAiAccounts = accounts.filter(
		(account) => account.provider === "openai",
	);
	const usable = orderedUsableAccounts(openAiAccounts, "openai", now);
	return {
		configured: openAiAccounts.some((account) => account.keyConfigured),
		usable: usable.length,
		total: openAiAccounts.length,
	};
};

export const getVoiceTranscriptionSettings = async (
	db: BackendDb,
	orgId: string,
	now = Date.now(),
): Promise<VoiceTranscriptionSettings> => {
	const [row, usage, accountStatus] = await Promise.all([
		readSettingsRow(db, orgId),
		readVoiceUsage(db, orgId, now),
		openAiAccountStatus(db, orgId, now),
	]);
	return {
		enabled: row.enabled,
		autoTranscribe: row.autoTranscribe,
		provider: "openai",
		model: row.model,
		languageMode: row.languageMode as VoiceTranscriptionLanguageMode,
		maxAutoDurationSeconds: Math.min(
			row.maxAutoDurationSeconds,
			MAX_AUTO_VOICE_DURATION_SECONDS,
		),
		dailyBudgetUsd: row.dailyBudgetUsd,
		monthlyBudgetUsd: row.monthlyBudgetUsd,
		dailyMaxJobs: row.dailyMaxJobs,
		usage,
		accountStatus,
	};
};

export const saveVoiceTranscriptionSettings = async (
	db: BackendDb,
	input: {
		orgId: string;
		userId: string;
		request: UpdateVoiceTranscriptionSettingsRequest;
		now?: number;
	},
): Promise<VoiceTranscriptionSettings> => {
	const { request } = input;
	const problem = voiceModelIdProblem(request.model);
	if (problem) {
		throw unprocessable("VOICE_MODEL_INVALID", problem);
	}
	const now = input.now ?? Date.now();
	const normalizedModel = normalizeOpenAiVoiceModelId(request.model);
	const values = {
		enabled: request.enabled,
		autoTranscribe: request.autoTranscribe,
		provider: "openai" as const,
		model: normalizedModel,
		languageMode: request.languageMode,
		maxAutoDurationSeconds: Math.min(
			request.maxAutoDurationSeconds,
			MAX_AUTO_VOICE_DURATION_SECONDS,
		),
		dailyBudgetUsd: request.dailyBudgetUsd,
		monthlyBudgetUsd: request.monthlyBudgetUsd,
		dailyMaxJobs: request.dailyMaxJobs,
		updatedBy: input.userId,
		updatedAt: now,
	};
	await db
		.insert(organizationVoiceSettings)
		.values({ orgId: input.orgId, ...values })
		.onConflictDoUpdate({
			target: organizationVoiceSettings.orgId,
			set: values,
		});
	return getVoiceTranscriptionSettings(db, input.orgId, now);
};

// ---------------------------------------------------------------------------------------------
// Safe S3 archive rewrite for both server-side AI and browser Whisper transcripts
// ---------------------------------------------------------------------------------------------

const organizationIsMovingFiles = async (db: BackendDb, orgId: string) => {
	const [migration, transfer] = await Promise.all([
		db.query.organizationMigrationStates.findFirst({
			where: and(
				eq(organizationMigrationStates.organizationId, orgId),
				notInArray(organizationMigrationStates.accessState, [
					"writable",
					"diverged",
				]),
			),
			columns: { organizationId: true },
		}),
		db.query.organizationStorageTransfers.findFirst({
			where: and(
				eq(organizationStorageTransfers.orgId, orgId),
				inArray(organizationStorageTransfers.status, [
					...TRANSFER_ACTIVE_STATUSES,
				]),
			),
			columns: { id: true },
		}),
	]);
	return Boolean(migration || transfer);
};

const sameObjectRows = (artifact: ArtifactRow) =>
	and(
		eq(evidenceArtifacts.s3Key, artifact.s3Key),
		nullableEquals(evidenceArtifacts.storageId, artifact.storageId),
		eq(evidenceArtifacts.checksum, artifact.checksum),
	);

const loadEvidenceArtifactsForVoice = async (
	db: BackendDb,
	evidenceId: string,
	orgId: string,
) => {
	const evidence = await db.query.evidences.findFirst({
		where: and(
			eq(evidences.id, evidenceId),
			eq(evidences.orgId, orgId),
			isNull(evidences.deletedAt),
		),
		columns: { id: true, orgId: true },
		with: {
			artifacts: { orderBy: desc(evidenceArtifacts.createdAt) },
		},
	});
	if (!evidence) return null;
	const uploaded = evidence.artifacts.filter(
		(artifact) => artifact.uploadStatus === "uploaded",
	);
	const voiceArtifact = uploaded.find(isVoiceArtifact) ?? null;
	const archiveArtifact =
		uploaded.find((artifact) => artifact.kind === "network-log") ?? null;
	return { evidence, voiceArtifact, archiveArtifact };
};

const readArchiveArtifact = async (
	storageRegistry: StorageRegistry,
	artifact: ArtifactRow,
): Promise<{ archive: SessionArchive; originalVersion: unknown }> => {
	if (artifact.bytes > MAX_ARCHIVE_BYTES) {
		throw unprocessable(
			"ARCHIVE_TOO_LARGE",
			"Session archive is too large to update its transcript.",
		);
	}
	const storage = await storageRegistry.forArtifact(artifact);
	const bytes = await storage.getObject({ key: artifact.s3Key });
	const raw: unknown = JSON.parse(new TextDecoder().decode(bytes));
	const archive = sessionArchiveSchema.parse(raw);
	const originalVersion =
		raw && typeof raw === "object"
			? (raw as { schemaVersion?: unknown }).schemaVersion
			: undefined;
	return { archive, originalVersion };
};

const persistUpdatedArchiveVoice = async (input: {
	db: BackendDb;
	storageRegistry: StorageRegistry;
	orgId: string;
	archiveArtifact: ArtifactRow;
	archive: SessionArchive;
	originalVersion: unknown;
	nextVoice: ArchiveVoice;
	now: number;
}): Promise<{ lineCount: number }> => {
	if (await organizationIsMovingFiles(input.db, input.orgId)) {
		throw new HttpError(
			409,
			"ORG_STORAGE_MOVING",
			"Transcript updates pause while the organisation is moving files.",
		);
	}
	const sanitizedVoice = maskVoice({
		...input.nextVoice,
		lines: input.nextVoice.lines.slice(0, MAX_VOICE_LINES),
	});
	const nextArchive: SessionArchive = {
		...input.archive,
		voice: sanitizedVoice,
	};
	const body = new TextEncoder().encode(
		serializeLikeOriginal(nextArchive, input.originalVersion),
	);
	const digest = sha256(body).digest();
	const storage = await input.storageRegistry.forArtifact(
		input.archiveArtifact,
	);
	await storage.putObject({
		key: input.archiveArtifact.s3Key,
		body,
		contentType: input.archiveArtifact.mimeType,
		checksumSha256: digest.toString("base64"),
	});
	await withBusyRetry(() =>
		input.db
			.update(evidenceArtifacts)
			.set({
				bytes: body.byteLength,
				checksum: `sha256:${digest.toString("hex")}`,
				updatedAt: input.now,
			})
			.where(sameObjectRows(input.archiveArtifact)),
	);
	return { lineCount: sanitizedVoice.lines.length };
};

export const saveBrowserVoiceTranscript = async (input: {
	db: BackendDb;
	storageRegistry: StorageRegistry;
	orgId: string;
	evidenceId: string;
	request: SaveBrowserVoiceTranscriptRequest;
	now?: number;
}): Promise<SaveBrowserVoiceTranscriptResponse> => {
	const now = input.now ?? Date.now();
	const found = await loadEvidenceArtifactsForVoice(
		input.db,
		input.evidenceId,
		input.orgId,
	);
	if (!found) throw notFound("EVIDENCE_NOT_FOUND", "Evidence not found");
	if (!found.voiceArtifact || !found.archiveArtifact) {
		throw unprocessable(
			"VOICE_NOT_FOUND",
			"This recording does not have a voice track to update.",
		);
	}
	const { archive, originalVersion } = await readArchiveArtifact(
		input.storageRegistry,
		found.archiveArtifact,
	);
	if (!archive.voice) {
		throw unprocessable(
			"VOICE_NOT_FOUND",
			"This recording archive has no voice metadata.",
		);
	}
	const normalizedLines: VoiceLine[] = input.request.lines.map(
		(line, index) => ({
			id:
				line.id.trim() ||
				generateArchiveEntryId(archive.sessionId, "voice", index),
			startMs: Math.max(0, Math.round(line.startMs)),
			endMs: Math.max(Math.round(line.startMs), Math.round(line.endMs)),
			text: line.text.trim().slice(0, MAX_LINE_LENGTH),
		}),
	);
	const nextVoice: ArchiveVoice = {
		...archive.voice,
		language: input.request.language ?? archive.voice.language,
		lines: normalizedLines,
		source: "browser-whisper",
		model: input.request.model,
		transcribedAt: new Date(now).toISOString(),
	};
	const { lineCount } = await persistUpdatedArchiveVoice({
		db: input.db,
		storageRegistry: input.storageRegistry,
		orgId: input.orgId,
		archiveArtifact: found.archiveArtifact,
		archive,
		originalVersion,
		nextVoice,
		now,
	});
	return {
		evidenceId: input.evidenceId,
		lineCount,
		source: "browser-whisper",
		model: input.request.model,
		updatedAt: now,
	};
};

// ---------------------------------------------------------------------------------------------
// OpenAI transcription + reactive model discovery & background worker
// ---------------------------------------------------------------------------------------------

export type VoiceTranscriber = {
	listModels: (input: {
		orgId: string;
		actorUserId: string | null;
		forceRefresh?: boolean;
	}) => Promise<VoiceTranscriptionModelsResponse>;
	invalidateModelsCache: (orgId: string) => void;
	getEvidenceState: (input: {
		orgId: string;
		evidenceId: string;
		canTrigger: boolean;
	}) => Promise<EvidenceVoiceTranscriptionState>;
	scheduleAuto: (input: { orgId: string; evidenceId: string }) => void;
	triggerManual: (input: {
		orgId: string;
		evidenceId: string;
		requestedBy: string;
		model?: string;
		languageMode?: VoiceTranscriptionLanguageMode;
		force?: boolean;
	}) => Promise<VoiceTranscriptionJob>;
	idle: () => Promise<void>;
};

type ModelCacheEntry = {
	fetchedAt: number;
	response: VoiceTranscriptionModelsResponse;
};

const normalizeLinesForArchive = (
	sessionId: string,
	phrases: readonly { text: string; startMs: number; endMs: number }[],
): VoiceLine[] => {
	const lines: VoiceLine[] = [];
	for (const phrase of phrases) {
		const trimmed = phrase.text.replace(/\s+/g, " ").trim();
		if (!trimmed) continue;
		const previousEnd = lines.at(-1)?.endMs ?? 0;
		const startMs = Math.max(0, Math.round(phrase.startMs), previousEnd);
		const endMs = Math.max(startMs, Math.round(phrase.endMs));
		for (const split of splitPhraseIntoLines({
			text: trimmed,
			startMs,
			endMs,
		})) {
			lines.push({
				id: generateArchiveEntryId(sessionId, "voice", lines.length),
				startMs: split.startMs,
				endMs: split.endMs,
				text: split.text.slice(0, MAX_LINE_LENGTH),
			});
			if (lines.length >= MAX_VOICE_LINES) return lines;
		}
	}
	return lines;
};

const isoLanguageParam = (
	mode: VoiceTranscriptionLanguageMode,
): string | null => {
	if (mode === "en" || mode === "vi") return mode;
	// Omit language for "auto" and "en-vi" so OpenAI handles English + Vietnamese code-switching.
	return null;
};

export const createVoiceTranscriber = (input: {
	db: BackendDb;
	storageRegistry: StorageRegistry;
	secrets: TestSecrets;
	logger: Logger;
	outbound?: OutboundPolicy;
	fetch?: typeof fetch;
	audioSlicer?: VoiceAudioSlicer;
	now?: () => number;
}): VoiceTranscriber => {
	const { db, storageRegistry, secrets, logger } = input;
	const now = input.now ?? Date.now;
	const outbound = input.outbound ?? defaultOutboundPolicy;
	const baseFetch = input.fetch ?? fetch;
	const requestUrl = (url: string, init: RequestInit): Promise<Response> =>
		input.fetch
			? baseFetch(url, init)
			: guardedFetch(baseFetch, outbound, url, init);
	const sliceAudio = input.audioSlicer ?? sliceVoiceWithFfmpeg;

	// One job at a time keeps memory & CPU flat on a Raspberry Pi 4.
	const queue = createTaskQueue(1);
	const inFlightEvidences = new Set<string>();
	const pendingJobs = new Set<Promise<unknown>>();
	const modelCache = new Map<string, ModelCacheEntry>();

	const resolveOpenAiAccounts = (
		orgId: string,
		actorUserId: string | null,
		reason: string,
	) =>
		resolveRunAccounts(db, secrets, {
			orgId,
			modelIds: ["openai/whisper-1"],
			actorUserId,
			reason,
			now: now(),
		});

	const fetchOpenAiLiveModelIds = async (
		orgId: string,
		accounts: readonly RunModelAccount[],
	): Promise<{ ids: string[] | null; warning: string | null }> => {
		const events: ModelAccountEvent[] = [];
		let lastWarning: string | null = null;

		for (const account of accounts) {
			if (!account.apiKey) continue;
			try {
				const response = await requestUrl(`${OPENAI_API_ORIGIN}/v1/models`, {
					method: "GET",
					headers: { authorization: `Bearer ${account.apiKey}` },
				});
				if (!response.ok) {
					const body = await response.text().catch(() => "");
					const httpError = new OpenAiHttpError(
						response.status,
						body,
						response.headers.get("retry-after"),
					);
					const failure = classifyAccountFailure(httpError);
					if (failure) {
						events.push({
							accountId: account.id,
							kind: failure.kind,
							at: new Date(now()).toISOString(),
							retryAfterMs: failure.retryAfterMs,
							message: httpError.message,
						});
						lastWarning = `OpenAI account "${account.label}" returned HTTP ${response.status}.`;
						continue;
					}
					lastWarning = `Could not list OpenAI models (HTTP ${response.status}).`;
					break;
				}
				const payload = (await response.json()) as {
					data?: Array<{ id?: string }>;
				};
				const ids = (payload.data ?? []).flatMap((entry) =>
					typeof entry.id === "string" ? [entry.id] : [],
				);
				if (events.length > 0) {
					await applyModelAccountEvents(db, orgId, events, now());
				}
				return { ids, warning: null };
			} catch (error) {
				lastWarning =
					error instanceof Error
						? error.message
						: "Could not reach OpenAI to inspect models.";
			}
		}

		if (events.length > 0) {
			await applyModelAccountEvents(db, orgId, events, now());
		}
		return { ids: null, warning: lastWarning };
	};

	const listModels: VoiceTranscriber["listModels"] = async ({
		orgId,
		actorUserId,
		forceRefresh,
	}) => {
		const cached = modelCache.get(orgId);
		if (
			!forceRefresh &&
			cached &&
			now() - cached.fetchedAt < MODEL_LIST_CACHE_TTL_MS
		) {
			return cached.response;
		}
		const accounts = await resolveOpenAiAccounts(
			orgId,
			actorUserId,
			"voice.models.list",
		);
		if (accounts.length === 0) {
			const fallback = buildOpenAiTranscriptionCatalog(null);
			return {
				provider: "openai",
				source: "fallback",
				accountConfigured: false,
				recommendedModelId: fallback.recommendedModelId,
				fetchedAt: now(),
				warning: null,
				models: fallback.models,
			};
		}

		const live = await fetchOpenAiLiveModelIds(orgId, accounts);
		const catalog = buildOpenAiTranscriptionCatalog(live.ids);
		const response: VoiceTranscriptionModelsResponse = {
			provider: "openai",
			source: catalog.source,
			accountConfigured: true,
			recommendedModelId: catalog.recommendedModelId,
			fetchedAt: now(),
			warning: live.warning,
			models: catalog.models,
		};
		modelCache.set(orgId, { fetchedAt: now(), response });
		return response;
	};

	const callOpenAiAudioTranscription = async (args: {
		apiKey: string;
		model: VoiceTranscriptionModelOption;
		audio: Uint8Array;
		mimeType: string;
		fileName: string;
		languageMode: VoiceTranscriptionLanguageMode;
		prompt: string | null;
	}): Promise<{
		text: string;
		language: string | null;
		segments: OpenAiTranscriptionSegment[];
	}> => {
		const form = new FormData();
		const blob = new Blob([args.audio as Uint8Array<ArrayBuffer>], {
			type: args.mimeType.split(";")[0]?.trim() || "audio/webm",
		});
		form.append("file", blob, args.fileName);
		form.append("model", args.model.modelId);

		const isDiarize = args.model.modelId.includes("diarize");
		const isWhisper = args.model.modelId === "whisper-1";
		if (isDiarize) {
			form.append("response_format", "diarized_json");
			form.append("chunking_strategy", "auto");
		} else if (isWhisper) {
			form.append("response_format", "verbose_json");
			form.append("timestamp_granularities[]", "segment");
		} else {
			form.append("response_format", "json");
		}

		const lang = isoLanguageParam(args.languageMode);
		if (lang) form.append("language", lang);
		if (args.prompt && args.model.supportsPrompt) {
			form.append("prompt", args.prompt);
		}

		const response = await requestUrl(
			`${OPENAI_API_ORIGIN}/v1/audio/transcriptions`,
			{
				method: "POST",
				headers: { authorization: `Bearer ${args.apiKey}` },
				body: form,
			},
		);
		if (!response.ok) {
			const body = await response.text().catch(() => "");
			throw new OpenAiHttpError(
				response.status,
				body,
				response.headers.get("retry-after"),
			);
		}
		const payload = (await response.json()) as OpenAiTranscriptionResponse;
		const segments: OpenAiTranscriptionSegment[] = (payload.segments ?? [])
			.filter(
				(segment): segment is { start: number; end: number; text: string } =>
					typeof segment.start === "number" &&
					typeof segment.end === "number" &&
					typeof segment.text === "string" &&
					segment.text.trim().length > 0,
			)
			.map((segment) => ({
				start: segment.start,
				end: segment.end,
				text: segment.text.trim(),
			}));
		return {
			text: (payload.text ?? "").trim(),
			language: typeof payload.language === "string" ? payload.language : null,
			segments,
		};
	};

	const transcribeWithModelAndAccount = async (args: {
		account: RunModelAccount;
		model: VoiceTranscriptionModelOption;
		audio: Uint8Array;
		mimeType: string;
		archive: SessionArchive;
		voice: ArchiveVoice;
		languageMode: VoiceTranscriptionLanguageMode;
	}): Promise<{
		lines: VoiceLine[];
		language: string | null;
		billedDurationMs: number;
	}> => {
		const apiKey = args.account.apiKey;
		if (!apiKey) throw new Error("OpenAI account has no API key.");
		const prompt = args.model.supportsPrompt
			? buildVoiceGlossaryPrompt(args.archive, args.languageMode)
			: null;
		const offsetMs = args.voice.startOffsetMs;

		// Native timestamp models (whisper-1, gpt-4o-transcribe-diarize): one single request, zero ffmpeg work.
		if (args.model.timestamps === "native") {
			const result = await callOpenAiAudioTranscription({
				apiKey,
				model: args.model,
				audio: args.audio,
				mimeType: args.mimeType,
				fileName: "voice.webm",
				languageMode: args.languageMode,
				prompt,
			});
			const phrases =
				result.segments.length > 0
					? result.segments.map((segment) => ({
							text: segment.text,
							startMs: offsetMs + segment.start * 1_000,
							endMs: offsetMs + segment.end * 1_000,
						}))
					: result.text
						? [
								{
									text: result.text,
									startMs: offsetMs,
									endMs: offsetMs + Math.max(1_000, args.voice.durationMs),
								},
							]
						: [];
			return {
				lines: normalizeLinesForArchive(args.archive.sessionId, phrases),
				language: result.language,
				billedDurationMs: args.voice.durationMs,
			};
		}

		// Chunked GPT transcription models (gpt-transcribe, gpt-4o-mini-transcribe, gpt-4o-transcribe):
		// use the 10 Hz loudness envelope to skip silence and slice into natural speech windows.
		const windows = findVoiceSpeechWindows(
			args.voice.levels,
			args.voice.durationMs,
		);
		if (windows.length === 0) {
			return { lines: [], language: null, billedDurationMs: 0 };
		}

		// Single short window: send the original file directly with zero ffmpeg overhead.
		const firstWindow = windows[0];
		if (
			windows.length === 1 &&
			firstWindow &&
			args.voice.durationMs <= 30_000
		) {
			const result = await callOpenAiAudioTranscription({
				apiKey,
				model: args.model,
				audio: args.audio,
				mimeType: args.mimeType,
				fileName: "voice.webm",
				languageMode: args.languageMode,
				prompt,
			});
			const phrases = result.text
				? [
						{
							text: result.text,
							startMs: offsetMs + firstWindow.startMs,
							endMs: offsetMs + firstWindow.endMs,
						},
					]
				: [];
			return {
				lines: normalizeLinesForArchive(args.archive.sessionId, phrases),
				language: result.language,
				billedDurationMs: args.voice.durationMs,
			};
		}

		// Multi-window recording: slice active speech spans with ffmpeg; fall back to full file if ffmpeg is unavailable.
		let chunks: Awaited<ReturnType<VoiceAudioSlicer>>;
		try {
			chunks = await sliceAudio({
				audio: args.audio,
				mimeType: args.mimeType,
				windows,
			});
		} catch (error) {
			logger.warn(
				{
					event: "voice.transcription.slice_fallback",
					error: error instanceof Error ? error.message : String(error),
				},
				"ffmpeg voice slicing failed; transcribing full voice file",
			);
			const result = await callOpenAiAudioTranscription({
				apiKey,
				model: args.model,
				audio: args.audio,
				mimeType: args.mimeType,
				fileName: "voice.webm",
				languageMode: args.languageMode,
				prompt,
			});
			const fallbackStart = firstWindow?.startMs ?? 0;
			const fallbackEnd = windows.at(-1)?.endMs ?? args.voice.durationMs;
			const phrases = result.text
				? [
						{
							text: result.text,
							startMs: offsetMs + fallbackStart,
							endMs: offsetMs + fallbackEnd,
						},
					]
				: [];
			return {
				lines: normalizeLinesForArchive(args.archive.sessionId, phrases),
				language: result.language,
				billedDurationMs: args.voice.durationMs,
			};
		}

		const phrases: { text: string; startMs: number; endMs: number }[] = [];
		let billedDurationMs = 0;
		let detectedLanguage: string | null = null;
		for (const chunk of chunks) {
			const result = await callOpenAiAudioTranscription({
				apiKey,
				model: args.model,
				audio: chunk.bytes,
				mimeType: chunk.mimeType,
				fileName: chunk.fileName,
				languageMode: args.languageMode,
				prompt,
			});
			billedDurationMs += Math.max(0, chunk.endMs - chunk.startMs);
			detectedLanguage ??= result.language;
			if (result.text) {
				phrases.push({
					text: result.text,
					startMs: offsetMs + chunk.startMs,
					endMs: offsetMs + chunk.endMs,
				});
			}
		}
		return {
			lines: normalizeLinesForArchive(args.archive.sessionId, phrases),
			language: detectedLanguage,
			billedDurationMs,
		};
	};

	const checkOrgVoiceLimits = async (
		orgId: string,
		settings: VoiceSettingsRow,
		audioDurationMs: number,
	): Promise<{ code: string; message: string } | null> => {
		const maxMs =
			Math.min(
				settings.maxAutoDurationSeconds,
				MAX_AUTO_VOICE_DURATION_SECONDS,
			) * 1_000;
		if (audioDurationMs >= maxMs) {
			const minutes = Math.round((maxMs / 60_000) * 10) / 10;
			return {
				code: "OVER_DURATION_LIMIT",
				message: `Server voice transcription only runs on voice recordings under ${minutes} minutes. Use on-device Whisper Small in the viewer instead.`,
			};
		}
		const usage = await readVoiceUsage(db, orgId, now());
		if (
			settings.dailyMaxJobs !== null &&
			usage.todayJobs >= settings.dailyMaxJobs
		) {
			return {
				code: "DAILY_JOB_LIMIT_EXCEEDED",
				message: `Daily voice transcription limit reached (${settings.dailyMaxJobs} recordings/day).`,
			};
		}
		if (
			settings.dailyBudgetUsd !== null &&
			usage.todayUsd >= settings.dailyBudgetUsd
		) {
			return {
				code: "BUDGET_EXCEEDED",
				message: `Daily voice transcription budget reached ($${settings.dailyBudgetUsd.toFixed(2)}).`,
			};
		}
		if (
			settings.monthlyBudgetUsd !== null &&
			usage.monthUsd >= settings.monthlyBudgetUsd
		) {
			return {
				code: "BUDGET_EXCEEDED",
				message: `Monthly voice transcription budget reached ($${settings.monthlyBudgetUsd.toFixed(2)}).`,
			};
		}
		return null;
	};

	const executeJob = async (args: {
		jobId: string;
		orgId: string;
		evidenceId: string;
		requestedModel: string;
		languageMode: VoiceTranscriptionLanguageMode;
		requestedBy: string | null;
	}) => {
		const startedAt = now();
		await withBusyRetry(() =>
			db
				.update(voiceTranscriptionJobs)
				.set({ status: "running", startedAt, updatedAt: startedAt })
				.where(eq(voiceTranscriptionJobs.id, args.jobId)),
		);

		const failJob = async (
			status: "failed" | "skipped",
			code: string,
			message: string,
			extra: Partial<typeof voiceTranscriptionJobs.$inferInsert> = {},
		) => {
			const finishedAt = now();
			await withBusyRetry(() =>
				db
					.update(voiceTranscriptionJobs)
					.set({
						status,
						errorCode: code,
						errorMessage: message.slice(0, 1_000),
						finishedAt,
						updatedAt: finishedAt,
						...extra,
					})
					.where(eq(voiceTranscriptionJobs.id, args.jobId)),
			);
		};

		try {
			const found = await loadEvidenceArtifactsForVoice(
				db,
				args.evidenceId,
				args.orgId,
			);
			if (!found?.voiceArtifact || !found.archiveArtifact) {
				await failJob(
					"skipped",
					"VOICE_NOT_FOUND",
					"Recording has no uploaded voice track.",
				);
				return;
			}
			const voiceArtifact = found.voiceArtifact;
			const archiveArtifact = found.archiveArtifact;
			const { archive, originalVersion } = await readArchiveArtifact(
				storageRegistry,
				archiveArtifact,
			);
			const archiveVoice = archive.voice;
			if (!archiveVoice) {
				await failJob(
					"skipped",
					"VOICE_NOT_FOUND",
					"Session archive has no voice metadata.",
				);
				return;
			}

			const evidenceDurationMs = Math.max(
				archiveVoice.durationMs,
				archive.summary.videoDurationMs ?? 0,
			);
			const settings = await readSettingsRow(db, args.orgId);
			const maxMs =
				Math.min(
					settings.maxAutoDurationSeconds,
					MAX_AUTO_VOICE_DURATION_SECONDS,
				) * 1_000;
			if (evidenceDurationMs >= maxMs) {
				await failJob(
					"skipped",
					"OVER_DURATION_LIMIT",
					`Server voice transcription only runs on voice recordings under ${Math.round(maxMs / 60_000)} minutes.`,
					{
						audioDurationMs: archiveVoice.durationMs,
						voiceArtifactId: voiceArtifact.id,
						archiveArtifactId: archiveArtifact.id,
					},
				);
				return;
			}

			const accounts = await resolveOpenAiAccounts(
				args.orgId,
				args.requestedBy,
				"voice.transcribe",
			);
			if (accounts.length === 0) {
				await failJob(
					"failed",
					"MODEL_KEY_MISSING",
					"No usable OpenAI account is configured (missing key, disabled, paused or over budget).",
					{ audioDurationMs: archiveVoice.durationMs },
				);
				return;
			}

			// Reactive model resolution: read live catalog for "auto" (or resolve explicit pick).
			const catalog =
				args.requestedModel === "auto"
					? (
							await listModels({
								orgId: args.orgId,
								actorUserId: args.requestedBy,
							})
						).models
					: [];
			const candidateModels = resolveReactiveOpenAiModelOrder({
				requestedModel: args.requestedModel,
				catalog,
			});

			const voiceStorage = await storageRegistry.forArtifact(voiceArtifact);
			const audioBytes = await voiceStorage.getObject({
				key: voiceArtifact.s3Key,
			});

			const accountEvents: ModelAccountEvent[] = [];
			let winner: {
				model: VoiceTranscriptionModelOption;
				account: RunModelAccount;
				lines: VoiceLine[];
				language: string | null;
				billedDurationMs: number;
			} | null = null;
			let lastError: unknown = null;

			for (const model of candidateModels) {
				let modelUnavailable = false;
				for (const account of accounts) {
					if (!account.apiKey) continue;
					try {
						const transcribed = await transcribeWithModelAndAccount({
							account,
							model,
							audio: audioBytes,
							mimeType: voiceArtifact.mimeType,
							archive,
							voice: archiveVoice,
							languageMode: args.languageMode,
						});
						winner = { model, account, ...transcribed };
						break;
					} catch (error) {
						lastError = error;
						if (error instanceof OpenAiHttpError) {
							const accountFailure = classifyAccountFailure(error);
							if (accountFailure) {
								accountEvents.push({
									accountId: account.id,
									kind: accountFailure.kind,
									at: new Date(now()).toISOString(),
									retryAfterMs: accountFailure.retryAfterMs,
									message: error.message,
								});
								continue;
							}
							if (isModelUnavailableError(error)) {
								modelUnavailable = true;
								break;
							}
						}
						throw error;
					}
				}
				if (winner) break;
				if (!modelUnavailable && args.requestedModel !== "auto") break;
			}

			if (accountEvents.length > 0) {
				await applyModelAccountEvents(db, args.orgId, accountEvents, now());
			}
			if (!winner) {
				const message =
					lastError instanceof Error
						? lastError.message
						: "No OpenAI transcription model could complete this recording.";
				await failJob("failed", "TRANSCRIPTION_FAILED", message, {
					audioDurationMs: archiveVoice.durationMs,
				});
				return;
			}

			const finishedAt = now();
			const costUsd = estimateVoiceTranscriptionCostUsd(
				winner.billedDurationMs,
				winner.model.estimatedUsdPerMinute,
			);
			const nextLanguage =
				args.languageMode === "en-vi"
					? "mul"
					: (winner.language ?? archiveVoice.language);
			const nextVoice: ArchiveVoice = {
				...archiveVoice,
				language: nextLanguage,
				lines: winner.lines,
				source: "server-ai",
				model: winner.model.id,
				transcribedAt: new Date(finishedAt).toISOString(),
			};

			const { lineCount } = await persistUpdatedArchiveVoice({
				db,
				storageRegistry,
				orgId: args.orgId,
				archiveArtifact,
				archive,
				originalVersion,
				nextVoice,
				now: finishedAt,
			});

			await withBusyRetry(() =>
				db
					.update(voiceTranscriptionJobs)
					.set({
						status: "succeeded",
						provider: "openai",
						resolvedModel: winner.model.id,
						accountId: winner.account.id,
						voiceArtifactId: voiceArtifact.id,
						archiveArtifactId: archiveArtifact.id,
						audioDurationMs: archiveVoice.durationMs,
						billedDurationMs: winner.billedDurationMs,
						costUsd,
						lineCount,
						errorCode: null,
						errorMessage: null,
						finishedAt,
						updatedAt: finishedAt,
					})
					.where(eq(voiceTranscriptionJobs.id, args.jobId)),
			);

			logger.info(
				{
					event: "voice.transcription.succeeded",
					orgId: args.orgId,
					evidenceId: args.evidenceId,
					model: winner.model.id,
					lineCount,
					costUsd,
				},
				"voice transcription finished",
			);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			logger.warn(
				{
					event: "voice.transcription.failed",
					orgId: args.orgId,
					evidenceId: args.evidenceId,
					error: message,
				},
				"voice transcription failed",
			);
			await failJob("failed", "TRANSCRIPTION_FAILED", message);
		}
	};

	const enqueueJob = (evidenceId: string, task: () => Promise<void>): void => {
		inFlightEvidences.add(evidenceId);
		const promise = queue
			.run(task)
			.catch((error: unknown) => {
				logger.warn(
					{
						event: "voice.transcription.queue_error",
						evidenceId,
						error: error instanceof Error ? error.message : String(error),
					},
					"voice transcription queue error",
				);
			})
			.finally(() => {
				inFlightEvidences.delete(evidenceId);
				pendingJobs.delete(promise);
			});
		pendingJobs.add(promise);
	};

	const scheduleAuto: VoiceTranscriber["scheduleAuto"] = ({
		orgId,
		evidenceId,
	}) => {
		if (inFlightEvidences.has(evidenceId)) return;
		enqueueJob(evidenceId, async () => {
			const settings = await readSettingsRow(db, orgId);
			if (!settings.enabled || !settings.autoTranscribe) return;

			const found = await loadEvidenceArtifactsForVoice(db, evidenceId, orgId);
			// ONLY runs when the recording actually has a voice track and an uploaded archive.
			if (!found?.voiceArtifact || !found.archiveArtifact) return;

			const existing = await db.query.voiceTranscriptionJobs.findFirst({
				where: and(
					eq(voiceTranscriptionJobs.orgId, orgId),
					eq(voiceTranscriptionJobs.evidenceId, evidenceId),
					inArray(voiceTranscriptionJobs.status, [
						"queued",
						"running",
						"succeeded",
					]),
				),
				columns: { id: true },
			});
			if (existing) return;

			let archive: SessionArchive;
			try {
				({ archive } = await readArchiveArtifact(
					storageRegistry,
					found.archiveArtifact,
				));
			} catch {
				return;
			}
			if (!archive.voice || archive.voice.source === "server-ai") return;

			const evidenceDurationMs = Math.max(
				archive.voice.durationMs,
				archive.summary.videoDurationMs ?? 0,
			);
			const createdAt = now();
			const limitFailure = await checkOrgVoiceLimits(
				orgId,
				settings,
				evidenceDurationMs,
			);
			if (limitFailure) {
				await db.insert(voiceTranscriptionJobs).values({
					id: createUuidV7(),
					orgId,
					evidenceId,
					voiceArtifactId: found.voiceArtifact.id,
					archiveArtifactId: found.archiveArtifact.id,
					trigger: "auto",
					status: "skipped",
					provider: "openai",
					requestedModel: settings.model,
					audioDurationMs: archive.voice.durationMs,
					errorCode: limitFailure.code,
					errorMessage: limitFailure.message,
					createdAt,
					finishedAt: createdAt,
					updatedAt: createdAt,
				});
				return;
			}

			const jobId = createUuidV7();
			await db.insert(voiceTranscriptionJobs).values({
				id: jobId,
				orgId,
				evidenceId,
				voiceArtifactId: found.voiceArtifact.id,
				archiveArtifactId: found.archiveArtifact.id,
				trigger: "auto",
				status: "queued",
				provider: "openai",
				requestedModel: settings.model,
				audioDurationMs: archive.voice.durationMs,
				createdAt,
				updatedAt: createdAt,
			});

			await executeJob({
				jobId,
				orgId,
				evidenceId,
				requestedModel: settings.model,
				languageMode: settings.languageMode as VoiceTranscriptionLanguageMode,
				requestedBy: null,
			});
		});
	};

	const triggerManual: VoiceTranscriber["triggerManual"] = async ({
		orgId,
		evidenceId,
		requestedBy,
		model,
		languageMode,
	}) => {
		const found = await loadEvidenceArtifactsForVoice(db, evidenceId, orgId);
		if (!found) throw notFound("EVIDENCE_NOT_FOUND", "Evidence not found");
		if (!found.voiceArtifact || !found.archiveArtifact) {
			throw unprocessable(
				"VOICE_NOT_FOUND",
				"This recording does not have a voice track to transcribe.",
			);
		}
		if (inFlightEvidences.has(evidenceId)) {
			const active = await db.query.voiceTranscriptionJobs.findFirst({
				where: and(
					eq(voiceTranscriptionJobs.orgId, orgId),
					eq(voiceTranscriptionJobs.evidenceId, evidenceId),
				),
				orderBy: desc(voiceTranscriptionJobs.createdAt),
			});
			if (active) return toJobDto(active);
		}

		const settings = await readSettingsRow(db, orgId);
		if (!settings.enabled) {
			throw new HttpError(
				422,
				"VOICE_TRANSCRIPTION_DISABLED",
				"Enable server voice transcription in Settings → AI model before sending audio to OpenAI.",
			);
		}
		const requestedModel = model
			? normalizeOpenAiVoiceModelId(model)
			: settings.model;
		const modelProblem = voiceModelIdProblem(requestedModel);
		if (modelProblem) throw unprocessable("VOICE_MODEL_INVALID", modelProblem);

		const { archive } = await readArchiveArtifact(
			storageRegistry,
			found.archiveArtifact,
		);
		if (!archive.voice) {
			throw unprocessable(
				"VOICE_NOT_FOUND",
				"This recording archive has no voice metadata.",
			);
		}

		const evidenceDurationMs = Math.max(
			archive.voice.durationMs,
			archive.summary.videoDurationMs ?? 0,
		);
		const limitFailure = await checkOrgVoiceLimits(
			orgId,
			settings,
			evidenceDurationMs,
		);
		if (limitFailure) {
			const status = limitFailure.code === "OVER_DURATION_LIMIT" ? 422 : 429;
			throw new HttpError(status, limitFailure.code, limitFailure.message);
		}

		const accountStatus = await openAiAccountStatus(db, orgId, now());
		if (accountStatus.usable === 0) {
			throw new HttpError(
				422,
				"MODEL_KEY_MISSING",
				accountStatus.configured
					? "Every OpenAI account is disabled, paused or over budget."
					: "Add an OpenAI account in Settings → AI model to run server voice transcription.",
			);
		}

		const effectiveLanguageMode =
			languageMode ?? (settings.languageMode as VoiceTranscriptionLanguageMode);
		const createdAt = now();
		const jobId = createUuidV7();
		const [inserted] = await db
			.insert(voiceTranscriptionJobs)
			.values({
				id: jobId,
				orgId,
				evidenceId,
				voiceArtifactId: found.voiceArtifact.id,
				archiveArtifactId: found.archiveArtifact.id,
				trigger: "manual",
				status: "queued",
				provider: "openai",
				requestedModel,
				audioDurationMs: archive.voice.durationMs,
				requestedBy,
				createdAt,
				updatedAt: createdAt,
			})
			.returning();
		if (!inserted) {
			throw new Error("Could not create voice transcription job.");
		}

		enqueueJob(evidenceId, () =>
			executeJob({
				jobId,
				orgId,
				evidenceId,
				requestedModel,
				languageMode: effectiveLanguageMode,
				requestedBy,
			}),
		);
		return toJobDto(inserted);
	};

	const getEvidenceState: VoiceTranscriber["getEvidenceState"] = async ({
		orgId,
		evidenceId,
		canTrigger,
	}) => {
		const [found, settings, accountStatus, latest] = await Promise.all([
			loadEvidenceArtifactsForVoice(db, evidenceId, orgId),
			readSettingsRow(db, orgId),
			openAiAccountStatus(db, orgId, now()),
			db.query.voiceTranscriptionJobs.findFirst({
				where: and(
					eq(voiceTranscriptionJobs.orgId, orgId),
					eq(voiceTranscriptionJobs.evidenceId, evidenceId),
				),
				orderBy: desc(voiceTranscriptionJobs.createdAt),
			}),
		]);
		if (!found) throw notFound("EVIDENCE_NOT_FOUND", "Evidence not found");
		return {
			hasVoice: Boolean(found.voiceArtifact && found.archiveArtifact),
			serverEnabled: settings.enabled,
			autoTranscribe: settings.autoTranscribe,
			accountConfigured: accountStatus.usable > 0,
			configuredModel: settings.model,
			maxAutoDurationSeconds: Math.min(
				settings.maxAutoDurationSeconds,
				MAX_AUTO_VOICE_DURATION_SECONDS,
			),
			canTrigger,
			latestJob: latest ? toJobDto(latest) : null,
		};
	};

	return {
		listModels,
		invalidateModelsCache: (orgId) => {
			modelCache.delete(orgId);
		},
		getEvidenceState,
		scheduleAuto,
		triggerManual,
		idle: async () => {
			while (pendingJobs.size > 0) {
				await Promise.all([...pendingJobs]);
			}
		},
	};
};

// Re-export helpers for direct unit testing.
export { classifyOpenAiTranscriptionModel, stripOpenAiPrefix };
