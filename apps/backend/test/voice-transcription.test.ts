import { beforeAll, beforeEach, describe, expect, it } from "bun:test";
import {
	type ArchiveVoice,
	parseSessionArchiveJson,
	type SessionArchive,
	voiceArtifactMimeType,
} from "@jittle-lamp/shared";
import { eq } from "drizzle-orm";
import { SignJWT } from "jose";

import { createApp } from "../src/app";
import { createDb } from "../src/db";
import {
	evidenceArtifacts,
	evidences,
	organizationModelAccounts,
	organizationVoiceSettings,
	testCredentials,
	voiceTranscriptionJobs,
} from "../src/db/schema";
import { createEnvKeyProvider } from "../src/services/test-config";
import { ensureUserAndPersonalOrganization } from "../src/services/user-provisioning";
import type { VoiceAudioSlicer } from "../src/services/voice-audio-slicer";
import {
	applyMigrations,
	getAuthFixture,
	sha256Hex,
	TEST_APP_SECRET,
} from "./test-utils";

const TEST_MASTER_KEY = Buffer.from(
	"0123456789abcdef0123456789abcdef",
).toString("base64");

type OpenAiCall = {
	url: string;
	method: string;
	auth: string | null;
	model: string | null;
	responseFormat: string | null;
	prompt: string | null;
	language: string | null;
};

const makeArchive = (input: {
	sessionId: string;
	videoDurationMs: number;
	voice?: ArchiveVoice;
}): SessionArchive => ({
	schemaVersion: 5,
	sessionId: input.sessionId,
	name: "Invoice bug",
	createdAt: "2026-12-30T05:00:00.000Z",
	updatedAt: new Date(
		Date.parse("2026-12-30T05:00:00.000Z") + input.videoDurationMs,
	).toISOString(),
	phase: "ready",
	page: { url: "https://app.example.test/invoices/create", title: "Invoices" },
	recorder: {
		kind: "browser-extension",
		extension: {
			kind: "browser-extension",
			name: "jittle-lamp",
			version: "1.9.0",
		},
	},
	summary: {
		actionCount: 1,
		requestCount: 0,
		videoDurationMs: input.videoDurationMs,
	},
	artifacts: [
		{
			kind: "recording.webm",
			relativePath: `${input.sessionId}/recording.webm`,
			mimeType: "video/webm",
			bytes: 9,
		},
		{
			kind: "session.archive.json",
			relativePath: `${input.sessionId}/session.archive.json`,
			mimeType: "application/json",
		},
	],
	sections: {
		actions: [
			{
				id: "act-1",
				seq: 1,
				at: "2026-12-30T05:00:01.000Z",
				tags: [],
				payload: {
					kind: "interaction",
					type: "click",
					target: {
						tagName: "BUTTON",
						textPreview: "Save Invoice",
						selectorAlternates: [],
					},
				},
			},
		],
		console: [],
		network: [],
	},
	annotations: [],
	notes: [],
	...(input.voice ? { voice: input.voice } : {}),
});

describe("server-side BYOK voice transcription & browser Whisper persistence", () => {
	let app: ReturnType<typeof createApp>["app"];
	let db: NonNullable<ReturnType<typeof createDb>>;
	let voiceTranscriber: NonNullable<
		ReturnType<typeof createApp>["voiceTranscriber"]
	>;
	let userToken = "";
	const objects = new Map<string, Uint8Array>();
	const openAiCalls: OpenAiCall[] = [];
	let openAiResponder: (
		call: OpenAiCall,
		request: Request,
	) => Promise<Response> | Response = () =>
		Response.json({ text: "Default transcript" });

	const fakeSlicer: VoiceAudioSlicer = async ({ windows }) =>
		windows.map((window, index) => ({
			startMs: window.startMs,
			endMs: window.endMs,
			bytes: new TextEncoder().encode(`slice-${index}`),
			mimeType: "audio/webm",
			fileName: `chunk-${index}.webm`,
		}));

	const call = (
		method: string,
		path: string,
		input: {
			body?: BodyInit;
			contentType?: string;
			token?: string;
		} = {},
	) =>
		app.handle(
			new Request(new URL(path, "http://localhost"), {
				method,
				headers: {
					authorization: `Bearer ${input.token ?? userToken}`,
					...(input.contentType ? { "content-type": input.contentType } : {}),
				},
				...(input.body !== undefined ? { body: input.body } : {}),
			}),
		);

	const jsonCall = (
		method: string,
		path: string,
		body?: unknown,
		token?: string,
	) =>
		call(method, path, {
			...(body !== undefined ? { body: JSON.stringify(body) } : {}),
			contentType: "application/json",
			...(token ? { token } : {}),
		});

	const uploadRecording = async (input: {
		sessionId: string;
		videoDurationMs: number;
		voice?: ArchiveVoice;
	}) => {
		const archiveText = `${JSON.stringify(makeArchive(input))}\n`;
		const recordingBody = "the video";
		const voiceBody = "the voice";
		const artifacts = [
			{
				key: "recording",
				kind: "recording",
				mimeType: "video/webm",
				bytes: recordingBody.length,
				checksum: `sha256:${await sha256Hex(recordingBody)}`,
				body: recordingBody,
			},
			{
				key: "archive",
				kind: "network-log",
				mimeType: "application/json",
				bytes: Buffer.byteLength(archiveText),
				checksum: `sha256:${await sha256Hex(archiveText)}`,
				body: archiveText,
			},
			...(input.voice
				? [
						{
							key: "voice",
							kind: "attachment",
							mimeType: voiceArtifactMimeType,
							bytes: voiceBody.length,
							checksum: `sha256:${await sha256Hex(voiceBody)}`,
							body: voiceBody,
						},
					]
				: []),
		];

		const startResponse = await jsonCall(
			"POST",
			"/evidences/desktop-sessions/sync/start",
			{
				sessionId: input.sessionId,
				title: `Recording ${input.sessionId}`,
				artifacts: artifacts.map(({ body: _body, ...decl }) => decl),
			},
		);
		expect(startResponse.status).toBe(200);
		const started = (await startResponse.json()) as {
			evidenceId: string;
			uploadSessions: Array<{
				key: string;
				uploadId: string;
				uploadUrl: string;
				storageKey: string;
			}>;
		};

		for (const session of started.uploadSessions) {
			const spec = artifacts.find((entry) => entry.key === session.key);
			if (!spec) throw new Error(`Missing spec for ${session.key}`);
			const putRes = await call("PUT", session.uploadUrl, {
				body: spec.body,
				contentType: spec.mimeType,
			});
			expect(putRes.status).toBe(204);
			const completeRes = await jsonCall(
				"POST",
				`/evidences/uploads/${session.uploadId}/complete`,
				{
					bytes: spec.bytes,
					checksum: spec.checksum,
					mimeType: spec.mimeType,
				},
			);
			expect(completeRes.status).toBe(200);
		}
		await voiceTranscriber.idle();
		return started;
	};

	const addOpenAiAccount = async (label: string, apiKey: string) => {
		const res = await jsonCall("POST", "/test-model-accounts", {
			provider: "openai",
			label,
			apiKey,
			enabled: true,
			overBudget: "stop",
		});
		expect(res.status).toBe(201);
		return (await res.json()) as { id: string; label: string };
	};

	beforeAll(async () => {
		const databaseUrl = `file:/tmp/jittle-lamp-voice-ai-${crypto.randomUUID()}.db`;
		await applyMigrations(databaseUrl);
		const opened = createDb(databaseUrl);
		if (!opened) throw new Error("Database was not created");
		db = opened;

		await ensureUserAndPersonalOrganization(db, {
			clerkUserId: "user_voice_ai",
			source: "clerk-callback",
			rawPayload: {},
		});

		const { privateKey, jwtKey } = await getAuthFixture();
		userToken = await new SignJWT({ scope: "read write" })
			.setProtectedHeader({ alg: "RS256" })
			.setSubject("user_voice_ai")
			.setAudience("test-audience")
			.setIssuedAt()
			.setExpirationTime("5m")
			.sign(privateKey);

		const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const request =
				input instanceof Request ? input : new Request(String(input), init);
			const url = request.url;
			const auth = request.headers.get("authorization");
			let model: string | null = null;
			let responseFormat: string | null = null;
			let prompt: string | null = null;
			let language: string | null = null;
			if (request.method === "POST" && init?.body instanceof FormData) {
				model = (init.body.get("model") as string | null) ?? null;
				responseFormat =
					(init.body.get("response_format") as string | null) ?? null;
				prompt = (init.body.get("prompt") as string | null) ?? null;
				language = (init.body.get("language") as string | null) ?? null;
			}
			const record: OpenAiCall = {
				url,
				method: request.method,
				auth,
				model,
				responseFormat,
				prompt,
				language,
			};
			openAiCalls.push(record);
			return openAiResponder(record, request);
		}) as typeof fetch;

		const created = createApp(
			{
				NODE_ENV: "development",
				APP_SECRET: TEST_APP_SECRET,
				DATABASE_URL: databaseUrl,
				CLERK_JWT_KEY: jwtKey,
				CLERK_AUDIENCE: "test-audience",
				JL_SECRETS_MASTER_KEY: TEST_MASTER_KEY,
				LOG_LEVEL: "silent",
			},
			{
				keyProvider: createEnvKeyProvider({ masterKey: TEST_MASTER_KEY }),
				fetch: fakeFetch,
				voiceAudioSlicer: fakeSlicer,
				artifactStorage: {
					mode: "s3",
					putObject: async ({ key, body }) => {
						objects.set(key, Uint8Array.from(body));
					},
					getObject: async ({ key }) => {
						const found = objects.get(key);
						if (!found) throw new Error(`Missing object ${key}`);
						return Uint8Array.from(found);
					},
					deleteObject: async ({ key }) => {
						objects.delete(key);
					},
					createReadUrl: async ({ key }) => ({
						url: `https://storage.test/${key}`,
						expiresAt: Date.now() + 900_000,
						ttlSeconds: 900,
					}),
				},
			},
		);

		app = created.app;
		if (!created.voiceTranscriber) {
			throw new Error("Expected voiceTranscriber");
		}
		voiceTranscriber = created.voiceTranscriber;
	});

	beforeEach(async () => {
		objects.clear();
		openAiCalls.length = 0;
		await db.delete(voiceTranscriptionJobs);
		await db.delete(organizationVoiceSettings);
		await db.delete(organizationModelAccounts);
		await db.delete(testCredentials);
		await db.delete(evidences);
		openAiResponder = (record) => {
			if (record.url.endsWith("/v1/models")) {
				return Response.json({
					data: [
						{ id: "gpt-4o-mini-transcribe" },
						{ id: "whisper-1" },
						{ id: "gpt-5" },
					],
				});
			}
			return Response.json({
				text: "Mình click Save Invoice nhưng API báo lỗi 422, password is hunter2",
			});
		};
	});

	it("rejects Claude models and durations above 5 minutes in settings", async () => {
		const claudeRes = await jsonCall("PUT", "/voice-transcription/settings", {
			enabled: true,
			autoTranscribe: true,
			provider: "openai",
			model: "anthropic/claude-sonnet-4-5",
			languageMode: "en-vi",
			maxAutoDurationSeconds: 300,
			dailyBudgetUsd: 1,
			monthlyBudgetUsd: 10,
			dailyMaxJobs: 50,
		});
		expect(claudeRes.status).toBe(422);

		const overFiveMinRes = await jsonCall(
			"PUT",
			"/voice-transcription/settings",
			{
				enabled: true,
				autoTranscribe: true,
				provider: "openai",
				model: "auto",
				languageMode: "en-vi",
				maxAutoDurationSeconds: 360,
				dailyBudgetUsd: 1,
				monthlyBudgetUsd: 10,
				dailyMaxJobs: 50,
			},
		);
		expect(overFiveMinRes.status).toBe(422);
	});

	it("reactively discovers live OpenAI transcription models as soon as an OpenAI account is added", async () => {
		const before = await jsonCall("GET", "/voice-transcription/models");
		expect(before.status).toBe(200);
		const beforeData = (await before.json()) as {
			source: string;
			accountConfigured: boolean;
		};
		expect(beforeData.source).toBe("fallback");
		expect(beforeData.accountConfigured).toBe(false);

		openAiResponder = (record) => {
			if (record.url.endsWith("/v1/models")) {
				return Response.json({
					data: [
						{ id: "gpt-transcribe" },
						{ id: "gpt-4o-mini-transcribe" },
						{ id: "whisper-1" },
					],
				});
			}
			return Response.json({ text: "ok" });
		};

		await addOpenAiAccount("Primary OpenAI", "sk-test-live-1234");
		const after = await jsonCall("GET", "/voice-transcription/models");
		expect(after.status).toBe(200);
		const afterData = (await after.json()) as {
			source: string;
			accountConfigured: boolean;
			recommendedModelId: string;
			models: Array<{ id: string; available: boolean }>;
		};
		expect(afterData.source).toBe("live");
		expect(afterData.accountConfigured).toBe(true);
		expect(afterData.recommendedModelId).toBe("openai/gpt-transcribe");
		expect(afterData.models.map((m) => m.id)).toEqual([
			"openai/gpt-transcribe",
			"openai/gpt-4o-mini-transcribe",
			"openai/whisper-1",
		]);
	});

	it("auto-transcribes ONLY recordings with voice strictly under 5 minutes, masks secrets, and tracks BYOK spend", async () => {
		await addOpenAiAccount("Team OpenAI", "sk-test-team-9999");
		const saveRes = await jsonCall("PUT", "/voice-transcription/settings", {
			enabled: true,
			autoTranscribe: true,
			provider: "openai",
			model: "auto",
			languageMode: "en-vi",
			maxAutoDurationSeconds: 300,
			dailyBudgetUsd: 2,
			monthlyBudgetUsd: 20,
			dailyMaxJobs: 20,
		});
		expect(saveRes.status).toBe(200);

		// 1. Recording WITHOUT voice: must NOT trigger OpenAI at all.
		await uploadRecording({
			sessionId: "sess-no-voice-001",
			videoDurationMs: 25_000,
		});
		expect(
			openAiCalls.filter((c) => c.url.includes("/audio/transcriptions")),
		).toHaveLength(0);

		// 2. Recording WITH voice at 5 minutes (300,000 ms): must SKIP with OVER_DURATION_LIMIT.
		const longUpload = await uploadRecording({
			sessionId: "sess-long-voice-001",
			videoDurationMs: 300_000,
			voice: {
				mimeType: "audio/webm",
				startOffsetMs: 0,
				durationMs: 300_000,
				language: "en-US",
				levels: [20, 40, 20],
				lines: [{ id: "old", startMs: 0, endMs: 1_000, text: "bad draft" }],
			},
		});
		expect(
			openAiCalls.filter((c) => c.url.includes("/audio/transcriptions")),
		).toHaveLength(0);
		const longStateRes = await jsonCall(
			"GET",
			`/evidences/${longUpload.evidenceId}/voice-transcription`,
		);
		const longState = (await longStateRes.json()) as {
			latestJob: { status: string; errorCode: string | null } | null;
		};
		expect(longState.latestJob?.status).toBe("skipped");
		expect(longState.latestJob?.errorCode).toBe("OVER_DURATION_LIMIT");

		// 3. Recording WITH voice under 5 minutes (45s with two speech bursts): auto-transcribes!
		const levels = [
			...Array.from({ length: 10 }, () => 0),
			...Array.from({ length: 30 }, () => 55),
			...Array.from({ length: 20 }, () => 0),
			...Array.from({ length: 30 }, () => 60),
		];
		const shortUpload = await uploadRecording({
			sessionId: "sess-short-voice-001",
			videoDurationMs: 45_000,
			voice: {
				mimeType: "audio/webm",
				startOffsetMs: 1_000,
				durationMs: 44_000,
				language: "en-US",
				levels,
				lines: [
					{ id: "old-1", startMs: 1_500, endMs: 3_000, text: "wrong english" },
				],
			},
		});

		const audioCalls = openAiCalls.filter((c) =>
			c.url.includes("/audio/transcriptions"),
		);
		expect(audioCalls.length).toBeGreaterThanOrEqual(2);
		expect(audioCalls[0]?.model).toBe("gpt-4o-mini-transcribe");
		// Bilingual en-vi omits single language lock and sends UI glossary prompt.
		expect(audioCalls[0]?.language).toBeNull();
		expect(audioCalls[0]?.prompt).toContain("English and Vietnamese");
		expect(audioCalls[0]?.prompt).toContain("Save Invoice");

		// Rewritten archive in S3 has new lines, masked secret, and provenance metadata.
		const archiveSession = shortUpload.uploadSessions.find(
			(s) => s.key === "archive",
		);
		if (!archiveSession) throw new Error("Missing archive session");
		const storedArchiveBytes = objects.get(archiveSession.storageKey);
		expect(storedArchiveBytes).toBeDefined();
		const updatedArchive = parseSessionArchiveJson(
			new TextDecoder().decode(storedArchiveBytes),
		);
		expect(updatedArchive.voice?.source).toBe("server-ai");
		expect(updatedArchive.voice?.model).toBe("openai/gpt-4o-mini-transcribe");
		expect(updatedArchive.voice?.lines.length).toBeGreaterThanOrEqual(2);
		expect(
			updatedArchive.voice?.lines.some((line) =>
				line.text.includes("Save Invoice"),
			),
		).toBe(true);
		expect(
			updatedArchive.voice?.lines.some((line) => line.text.includes("hunter2")),
		).toBe(false);
		expect(
			updatedArchive.voice?.lines.some((line) => line.text.includes("****")),
		).toBe(true);

		// Artifact checksum & bytes updated to match rewritten S3 object.
		const artifactRow = await db.query.evidenceArtifacts.findFirst({
			where: eq(evidenceArtifacts.id, archiveSession.uploadId),
		});
		expect(artifactRow?.bytes).toBe(storedArchiveBytes?.byteLength);

		// Spend appears in the BYOK model account's spend.
		const accountsRes = await jsonCall("GET", "/test-model-accounts");
		const accounts = (await accountsRes.json()) as Array<{
			usage: { todayUsd: number; monthUsd: number };
		}>;
		expect(accounts[0]?.usage.todayUsd).toBeGreaterThan(0);
	});

	it("reactively fails over across models and OpenAI accounts, and enforces daily job limits", async () => {
		const first = await addOpenAiAccount("Rate-limited key", "sk-test-first-1");
		await addOpenAiAccount("Backup key", "sk-test-backup-2");
		await jsonCall("PUT", "/voice-transcription/settings", {
			enabled: true,
			autoTranscribe: true,
			provider: "openai",
			model: "auto",
			languageMode: "en-vi",
			maxAutoDurationSeconds: 300,
			dailyBudgetUsd: 5,
			monthlyBudgetUsd: 50,
			dailyMaxJobs: 1,
		});

		openAiResponder = (record) => {
			if (record.url.endsWith("/v1/models")) {
				return Response.json({
					data: [{ id: "gpt-4o-mini-transcribe" }, { id: "whisper-1" }],
				});
			}
			if (record.model === "gpt-4o-mini-transcribe") {
				return new Response(
					JSON.stringify({
						error: { code: "model_not_found", message: "Model does not exist" },
					}),
					{ status: 404 },
				);
			}
			if (record.auth === "Bearer sk-test-first-1") {
				return new Response("rate limit", {
					status: 429,
					headers: { "retry-after": "120" },
				});
			}
			return Response.json({
				language: "vi",
				text: "Bấm nút Save bị lỗi",
				segments: [{ start: 0.4, end: 2.8, text: "Bấm nút Save bị lỗi" }],
			});
		};

		const uploaded = await uploadRecording({
			sessionId: "sess-failover-001",
			videoDurationMs: 12_000,
			voice: {
				mimeType: "audio/webm",
				startOffsetMs: 500,
				durationMs: 10_000,
				language: null,
				levels: [0, 50, 50, 0],
				lines: [],
			},
		});

		const stateRes = await jsonCall(
			"GET",
			`/evidences/${uploaded.evidenceId}/voice-transcription`,
		);
		const state = (await stateRes.json()) as {
			latestJob: { status: string; resolvedModel: string | null } | null;
		};
		expect(state.latestJob?.status).toBe("succeeded");
		expect(state.latestJob?.resolvedModel).toBe("openai/whisper-1");

		// First key is now in cooldown.
		const accountsRes = await jsonCall("GET", "/test-model-accounts");
		const accounts = (await accountsRes.json()) as Array<{
			id: string;
			lastErrorCode: string | null;
		}>;
		expect(accounts.find((a) => a.id === first.id)?.lastErrorCode).toBe(
			"rate_limited",
		);

		// Second recording hits dailyMaxJobs = 1 and is skipped with DAILY_JOB_LIMIT_EXCEEDED.
		const second = await uploadRecording({
			sessionId: "sess-limit-002",
			videoDurationMs: 10_000,
			voice: {
				mimeType: "audio/webm",
				startOffsetMs: 0,
				durationMs: 8_000,
				language: null,
				levels: [0, 40, 0],
				lines: [],
			},
		});
		const secondStateRes = await jsonCall(
			"GET",
			`/evidences/${second.evidenceId}/voice-transcription`,
		);
		const secondState = (await secondStateRes.json()) as {
			latestJob: { status: string; errorCode: string | null } | null;
		};
		expect(secondState.latestJob?.status).toBe("skipped");
		expect(secondState.latestJob?.errorCode).toBe("DAILY_JOB_LIMIT_EXCEEDED");

		// Manual trigger also returns 429 DAILY_JOB_LIMIT_EXCEEDED.
		const manualRes = await jsonCall(
			"POST",
			`/evidences/${second.evidenceId}/voice-transcription`,
			{ languageMode: "en-vi" },
		);
		expect(manualRes.status).toBe(429);
	});

	it("persists browser Whisper Small transcripts to the S3 archive with secret masking", async () => {
		const uploaded = await uploadRecording({
			sessionId: "sess-whisper-local-001",
			videoDurationMs: 420_000, // 7 minutes: skipped by server auto-AI, fine for local Whisper Small!
			voice: {
				mimeType: "audio/webm",
				startOffsetMs: 0,
				durationMs: 420_000,
				language: null,
				levels: [10, 40, 20],
				lines: [],
			},
		});

		const saveRes = await jsonCall(
			"PUT",
			`/evidences/${uploaded.evidenceId}/voice-transcript`,
			{
				language: "mul",
				model: "onnx-community/whisper-small",
				lines: [
					{
						id: "w-1",
						startMs: 1_000,
						endMs: 4_500,
						text: "Mình login với otp: 482910 rồi bấm Save",
					},
				],
			},
		);
		expect(saveRes.status).toBe(200);
		const saved = (await saveRes.json()) as {
			lineCount: number;
			source: string;
			model: string;
		};
		expect(saved.lineCount).toBe(1);
		expect(saved.source).toBe("browser-whisper");
		expect(saved.model).toBe("onnx-community/whisper-small");

		const archiveSession = uploaded.uploadSessions.find(
			(s) => s.key === "archive",
		);
		if (!archiveSession) throw new Error("Missing archive session");
		const updatedArchive = parseSessionArchiveJson(
			new TextDecoder().decode(objects.get(archiveSession.storageKey)),
		);
		expect(updatedArchive.voice?.source).toBe("browser-whisper");
		expect(updatedArchive.voice?.lines[0]?.text).toBe(
			"Mình login với otp: **** rồi bấm Save",
		);
	});
});
