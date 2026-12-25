import { beforeAll, describe, expect, it } from "bun:test";
import type { ArchiveVoice, SessionArchive } from "@jittle-lamp/shared";
import { and, eq } from "drizzle-orm";
import { zipSync } from "fflate";

import { createApp } from "../src/app";
import { createDb } from "../src/db";
import {
	evidenceArtifacts,
	evidences,
	organizationEvidenceTags,
} from "../src/db/schema";
import {
	AI_ACCESS_TOKEN_SCOPE,
	AI_MCP_TOKEN_SCOPE,
	createAiAccessToken,
} from "../src/services/ai-access-tokens";
import { ensureUserAndPersonalOrganization } from "../src/services/user-provisioning";
import { applyMigrations, createTestEnv } from "./test-utils";

const START = Date.parse("2026-12-01T08:00:00.000Z");
const at = (seconds: number): string =>
	new Date(START + seconds * 1000).toISOString();

const artifacts: SessionArchive["artifacts"] = [
	{
		kind: "recording.webm",
		relativePath: "recording.webm",
		mimeType: "video/webm",
	},
	{
		kind: "session.archive.json",
		relativePath: "session.archive.json",
		mimeType: "application/json",
	},
];

// A run an agent recorded with everything the guide asks for.
const fullArchive: SessionArchive = {
	schemaVersion: 5,
	sessionId: "agent-run-full-001",
	name: "Save a class",
	createdAt: at(0),
	updatedAt: at(40),
	phase: "ready",
	page: { url: "https://app.example.test/classes", title: "Classes" },
	recorder: {
		kind: "e2e-runner",
		runner: { name: "test-agent", version: "1.0.0" },
		testRun: { environment: "local" },
	},
	summary: { videoDurationMs: 40_000, actionCount: 2, requestCount: 2 },
	artifacts,
	sections: {
		actions: [
			{
				id: "act-start",
				seq: 0,
				at: at(0),
				tags: [],
				payload: {
					kind: "lifecycle",
					phase: "recording",
					detail: "Recording started",
				},
			},
			{
				id: "act-open",
				seq: 1,
				at: at(5),
				tags: ["step:open"],
				payload: {
					kind: "interaction",
					type: "navigation",
					url: "https://app.example.test/classes",
					title: "Classes",
				},
			},
			{
				id: "act-save",
				seq: 3,
				at: at(25),
				tags: ["step:save"],
				payload: {
					kind: "interaction",
					type: "click",
					target: {
						selectorAlternates: [],
						tagName: "button",
						textPreview: "Save",
					},
				},
			},
		],
		console: [
			{
				id: "con-1",
				seq: 5,
				at: at(27),
				tags: ["step:save"],
				payload: {
					kind: "console",
					level: "error",
					message: "Could not save class",
					args: [],
				},
			},
			{
				id: "con-warning",
				seq: 6,
				at: at(28),
				tags: [],
				payload: {
					kind: "console",
					level: "warn",
					message: "A component is deprecated",
					args: [],
				},
			},
		],
		network: [
			{
				id: "net-list",
				seq: 2,
				at: at(6),
				tags: ["step:open"],
				subtype: "fetch",
				payload: {
					kind: "network",
					method: "GET",
					url: "https://api.example.test/classes",
					status: 200,
					durationMs: 80,
					request: { headers: [], cookies: [] },
					response: {
						headers: [],
						setCookieHeaders: [],
						setCookies: [],
						body: {
							disposition: "captured",
							encoding: "utf8",
							value: '{"classes":[{"name":"Sunflower"}]}',
						},
					},
				},
			},
			{
				id: "net-save",
				seq: 4,
				at: at(26),
				tags: ["step:save"],
				subtype: "fetch",
				payload: {
					kind: "network",
					method: "POST",
					url: "https://api.example.test/classes",
					status: 500,
					durationMs: 120,
					request: {
						headers: [{ name: "x-request-id", value: "req-77" }],
						cookies: [],
						body: {
							disposition: "captured",
							encoding: "utf8",
							value: '{"name":"Tulip"}',
						},
					},
					response: {
						headers: [],
						setCookieHeaders: [],
						setCookies: [],
						body: {
							disposition: "captured",
							encoding: "utf8",
							value: '{"message":"capacity is required"}',
						},
					},
				},
			},
		],
	},
	annotations: [
		{
			id: "ann-open",
			kind: "step",
			stepId: "open",
			ordinal: 1,
			type: "action",
			label: "Open the class list",
			checkpointId: null,
			checkpointLabel: null,
			parentStepId: null,
			status: "passed",
			mode: null,
			startedAt: at(4),
			endedAt: at(8),
			videoOffsetMs: 4_000,
			videoEndOffsetMs: 8_000,
			detail: "Expected the list. Saw one class, Sunflower.",
			tags: [],
		},
		{
			id: "ann-save",
			kind: "step",
			stepId: "save",
			ordinal: 2,
			type: "assert",
			label: "Save a new class",
			checkpointId: null,
			checkpointLabel: null,
			parentStepId: null,
			status: "failed",
			mode: null,
			startedAt: at(24),
			endedAt: at(30),
			videoOffsetMs: 24_000,
			videoEndOffsetMs: 30_000,
			detail: "Expected the class to be saved. Saw an error.",
			tags: [],
		},
	],
	notes: ["Environment: local. Role: centre admin. Build: abc123."],
};

const bareArchive: SessionArchive = {
	...fullArchive,
	sessionId: "agent-run-bare-001",
	sections: {
		actions: [],
		console: [],
		network: fullArchive.sections.network.map((entry) => ({
			...entry,
			payload: {
				...entry.payload,
				response: { headers: [], setCookieHeaders: [], setCookies: [] },
			},
		})),
	},
	annotations: [],
	notes: [],
};

const withLostRequest = (
	archive: SessionArchive,
	sessionId: string,
): SessionArchive => ({
	...archive,
	sessionId,
	sections: {
		...archive.sections,
		network: [
			...archive.sections.network,
			{
				id: "net-lost",
				seq: 7,
				at: at(29),
				tags: [],
				subtype: "fetch",
				payload: {
					kind: "network",
					method: "GET",
					url: "https://api.example.test/teachers",
					request: { headers: [], cookies: [] },
					failureText: "net::ERR_CONNECTION_RESET",
				},
			},
		],
	},
});

const createAccount = async (databaseUrl: string, name: string) => {
	const db = createDb(databaseUrl);
	if (!db) throw new Error("Expected database");
	const owner = await ensureUserAndPersonalOrganization(db, {
		clerkUserId: `user_${name}_${crypto.randomUUID()}`,
		source: "clerk-callback",
		rawPayload: {},
	});
	const issue = (scopes: string[]) =>
		createAiAccessToken(db, {
			userId: owner.userId,
			label: `${name} token`,
			expiresAt: null,
			scopes,
		});
	const readOnly = await issue([AI_ACCESS_TOKEN_SCOPE]);
	const mcp = await issue([AI_ACCESS_TOKEN_SCOPE, AI_MCP_TOKEN_SCOPE]);
	return { owner, readOnlyToken: readOnly.token, mcpToken: mcp.token };
};

type Row = {
	id: string;
	time: string;
	offsetMs: number;
	section: string;
	label: string;
	severity: string;
	stepId: string | null;
	status: number | null;
};
type EventPage = {
	total: number;
	offset: number;
	nextOffset: number | null;
	events: Row[];
};

describe("AI evidence context", () => {
	let app: ReturnType<typeof createApp>["app"];
	let db: NonNullable<ReturnType<typeof createDb>>;
	let account: Awaited<ReturnType<typeof createAccount>>;
	let stranger: Awaited<ReturnType<typeof createAccount>>;
	let evidenceId = "";

	const call = async (
		path: string,
		input: { token?: string; method?: string; body?: unknown } = {},
	) =>
		app.handle(
			new Request(`http://localhost${path}`, {
				method: input.method ?? "GET",
				headers: {
					...(input.token ? { authorization: `Bearer ${input.token}` } : {}),
					...(input.body ? { "content-type": "application/json" } : {}),
				},
				...(input.body ? { body: JSON.stringify(input.body) } : {}),
			}),
		);

	const upload = async (
		archive: SessionArchive,
		extraFiles: Record<string, Uint8Array> = {},
	) => {
		const zip = zipSync({
			...extraFiles,
			"session.archive.json": new TextEncoder().encode(JSON.stringify(archive)),
			"recording.webm": Uint8Array.from([1, 2, 3, 4]),
		});
		const response = await app.handle(
			new Request(
				`http://localhost/automation/evidences/zip?orgId=${account.owner.organizationId}`,
				{
					method: "POST",
					headers: {
						authorization: `Bearer ${account.mcpToken}`,
						"content-type": "application/zip",
					},
					body: Uint8Array.from(zip).buffer,
				},
			),
		);
		expect(response.status).toBe(200);
		return (await response.json()) as {
			evidence: { id: string };
			gaps: { code: string; message: string }[];
		};
	};

	const listEvents = async (query: string, token = account.readOnlyToken) => {
		const response = await call(`/ai/evidences/${evidenceId}/events?${query}`, {
			token,
		});
		expect(response.status).toBe(200);
		return (await response.json()) as EventPage;
	};

	const idsOf = (page: EventPage): string[] =>
		page.events.map((event) => event.id);

	beforeAll(async () => {
		const databaseUrl = `file:/tmp/jittle-lamp-ai-evidence-${crypto.randomUUID()}.db`;
		await applyMigrations(databaseUrl);
		const opened = createDb(databaseUrl);
		if (!opened) throw new Error("Expected database");
		db = opened;
		account = await createAccount(databaseUrl, "owner");
		stranger = await createAccount(databaseUrl, "stranger");
		app = createApp(
			createTestEnv({
				DATABASE_URL: databaseUrl,
				WEB_APP_ORIGIN: "https://web.example.test",
			}),
		).app;
		evidenceId = (await upload(fullArchive)).evidence.id;
	});

	describe("upload", () => {
		it("reports no gaps for a recording with steps, notes and responses", async () => {
			const uploaded = await upload({
				...fullArchive,
				sessionId: "agent-run-full-002",
			});
			expect(uploaded.gaps).toEqual([]);
		});

		it("accepts a bare recording and says what is missing", async () => {
			const uploaded = await upload(bareArchive);
			expect(uploaded.gaps.map((gap) => gap.code)).toEqual([
				"no_steps",
				"no_notes",
				"no_actions",
				"no_console",
				"missing_response_bodies",
			]);
			expect(uploaded.gaps.at(-1)?.message).toContain("2 of 2");
		});

		it("does not ask for the response of a request that never got one", async () => {
			const complete = await upload(
				withLostRequest(fullArchive, "agent-run-lost-001"),
			);
			expect(complete.gaps).toEqual([]);

			const bare = await upload(
				withLostRequest(bareArchive, "agent-run-lost-002"),
			);
			expect(bare.gaps.at(-1)?.message).toContain("2 of 2");
		});
	});

	describe("debug", () => {
		it("returns the recording's outline, comments and tags in one call", async () => {
			const [tag] = await db
				.insert(organizationEvidenceTags)
				.values({
					orgId: account.owner.organizationId,
					name: "Regression",
					color: "red",
				})
				.returning({ id: organizationEvidenceTags.id });
			if (!tag) throw new Error("Expected a tag");
			for (const body of ["0:26 The save returns 500", "Seen twice today"]) {
				const commented = await call(`/evidences/${evidenceId}/comments`, {
					token: account.mcpToken,
					method: "POST",
					body: { body },
				});
				expect(commented.status).toBe(200);
			}
			const tagged = await call(`/evidences/${evidenceId}/tags`, {
				token: account.mcpToken,
				method: "PATCH",
				body: { tagIds: [tag.id] },
			});
			expect(tagged.status).toBe(200);

			const response = await call(`/ai/evidences/${evidenceId}/debug`, {
				token: account.readOnlyToken,
			});
			expect(response.status).toBe(200);
			const debug = (await response.json()) as Record<string, unknown> & {
				evidence: { url: string };
			};
			expect(debug.evidence.url).toBe(
				`https://web.example.test/evidence/${evidenceId}`,
			);
			expect(debug.recordingUnavailableReason).toBeNull();
			expect(debug.recording).toEqual({
				page: { url: "https://app.example.test/classes", title: "Classes" },
				recorder: "e2e-runner",
				testRun: {
					environment: "local",
					testCaseKey: null,
					testCaseId: null,
					runId: null,
				},
				startedAt: at(0),
				durationMs: 40_000,
				counts: { actions: 2, requests: 2, console: 2, problems: 2 },
				steps: [
					{
						stepId: "open",
						ordinal: 1,
						label: "Open the class list",
						checkpoint: null,
						status: "passed",
						time: "0:04",
						offsetMs: 4_000,
						detail: "Expected the list. Saw one class, Sunflower.",
					},
					{
						stepId: "save",
						ordinal: 2,
						label: "Save a new class",
						checkpoint: null,
						status: "failed",
						time: "0:24",
						offsetMs: 24_000,
						detail: "Expected the class to be saved. Saw an error.",
					},
				],
				problems: [
					{
						eventId: "net-save",
						time: "0:26",
						offsetMs: 26_000,
						severity: "error",
						source: "request",
						title: "POST /classes returned 500",
						cause: 'Click "Save" button',
					},
					{
						eventId: "con-1",
						time: "0:27",
						offsetMs: 27_000,
						severity: "error",
						source: "console",
						title: "Could not save class",
						cause: 'Click "Save" button',
					},
				],
				notes: ["Environment: local. Role: centre admin. Build: abc123."],
				voice: null,
				gaps: [],
			});
			expect(debug.tags).toEqual([{ id: tag.id, name: "Regression" }]);
			expect(debug.comments).toEqual([
				expect.objectContaining({
					body: "0:26 The save returns 500",
					offsetMs: 26_000,
				}),
				expect.objectContaining({ body: "Seen twice today", offsetMs: null }),
			]);
		});

		it("says whether the token can place markers, notes and labels", async () => {
			const canAnnotate = async (token: string) => {
				const response = await call(
					`/ai/evidences/${evidenceId}/debug?includeReadUrls=false`,
					{ token },
				);
				const debug = (await response.json()) as {
					access: { canAnnotate: boolean };
				};
				return debug.access.canAnnotate;
			};
			expect(await canAnnotate(account.readOnlyToken)).toBe(false);
			expect(await canAnnotate(account.mcpToken)).toBe(true);
		});

		it("still answers when the session archive cannot be read", async () => {
			const uploaded = await upload({
				...fullArchive,
				sessionId: "agent-run-unreadable",
			});
			await db
				.update(evidenceArtifacts)
				.set({ s3Key: "uploads/gone/automation-archive-missing" })
				.where(
					and(
						eq(evidenceArtifacts.evidenceId, uploaded.evidence.id),
						eq(evidenceArtifacts.kind, "network-log"),
					),
				);
			const response = await call(
				`/ai/evidences/${uploaded.evidence.id}/debug`,
				{ token: account.readOnlyToken },
			);
			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({
				recording: null,
				recordingUnavailableReason: "archive_unreadable",
			});
			const events = await call(
				`/ai/evidences/${uploaded.evidence.id}/events`,
				{ token: account.readOnlyToken },
			);
			expect(events.status).toBe(409);
			expect(await events.json()).toMatchObject({
				error: { code: "SESSION_ARCHIVE_UNAVAILABLE" },
			});
		});
	});

	describe("events", () => {
		it("lists actions, requests and console output in time order", async () => {
			const page = await listEvents("");
			expect(idsOf(page)).toEqual([
				"act-start",
				"act-open",
				"net-list",
				"act-save",
				"net-save",
				"con-1",
				"con-warning",
			]);
			expect(page.events[4]).toEqual(
				expect.objectContaining({
					time: "0:26",
					offsetMs: 26_000,
					section: "network",
					label: "POST https://api.example.test/classes",
					severity: "error",
					stepId: "save",
					status: 500,
					durationMs: 120,
				}),
			);
		});

		it.each([
			["section=network", ["net-list", "net-save"]],
			// The same list as recording.problems: warnings are not among them.
			["problems=true", ["net-save", "con-1"]],
			["stepId=open", ["act-open", "net-list"]],
			["fromMs=25000&toMs=26000", ["act-save", "net-save"]],
			// Bodies, headers and labels are all searched, whatever the case.
			['q="NAME":"Sunflower"', ["net-list"]],
			["q=req-77", ["net-save"]],
			["q=could not save", ["con-1"]],
			["q=nothing-like-this", []],
			// Searched as text: an expression must not run on the server.
			["q=/POST|GET/", []],
			["section=network&problems=true", ["net-save"]],
		])("filters by %s", async (query, expected) => {
			expect(idsOf(await listEvents(query))).toEqual(expected);
		});

		it("pages through the list", async () => {
			const first = await listEvents("limit=4");
			expect(first).toMatchObject({ total: 7, offset: 0, nextOffset: 4 });
			expect(first.events).toHaveLength(4);
			const last = await listEvents("limit=4&offset=4");
			expect(last).toMatchObject({ total: 7, offset: 4, nextOffset: null });
			expect(idsOf(last)).toEqual(["net-save", "con-1", "con-warning"]);
		});

		it.each(["limit=0", "limit=201", "section=video", "offset=-1"])(
			"rejects %s",
			async (query) => {
				const response = await call(
					`/ai/evidences/${evidenceId}/events?${query}`,
					{ token: account.readOnlyToken },
				);
				expect(response.status).toBe(422);
			},
		);

		it("returns one event in full", async () => {
			const response = await call(
				`/ai/evidences/${evidenceId}/events/net-save`,
				{ token: account.readOnlyToken },
			);
			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({
				event: {
					id: "net-save",
					time: "0:26",
					payload: {
						request: { body: { value: '{"name":"Tulip"}' } },
						response: { body: { value: '{"message":"capacity is required"}' } },
					},
				},
			});
		});

		it.each([
			[64 * 1024, "captured", null],
			[64 * 1024 + 1, "truncated", "session_archive"],
		])(
			"with a body of %d characters says %s",
			async (length, disposition, reason) => {
				const [save] = fullArchive.sections.network.slice(-1);
				if (!save?.payload.response) throw new Error("Expected a response");
				const uploaded = await upload({
					...fullArchive,
					sessionId: `agent-run-body-${length}`,
					sections: {
						...fullArchive.sections,
						network: [
							{
								...save,
								payload: {
									...save.payload,
									response: {
										...save.payload.response,
										body: {
											disposition: "captured",
											value: "x".repeat(length),
										},
									},
								},
							},
						],
					},
				});
				const response = await call(
					`/ai/evidences/${uploaded.evidence.id}/events/net-save`,
					{ token: account.readOnlyToken },
				);
				const { event } = (await response.json()) as {
					event: {
						payload: {
							response: {
								body: { disposition: string; value: string; reason?: string };
							};
						};
					};
				};
				const { body } = event.payload.response;
				expect(body.disposition).toBe(disposition);
				expect(body.value).toHaveLength(64 * 1024);
				if (reason === null) expect(body.reason).toBeUndefined();
				if (reason !== null) expect(body.reason).toContain(reason);
			},
		);

		it("answers 404 for an event that is not in the recording", async () => {
			const response = await call(
				`/ai/evidences/${evidenceId}/events/net-unknown`,
				{ token: account.readOnlyToken },
			);
			expect(response.status).toBe(404);
			expect(await response.json()).toMatchObject({
				error: { code: "EVIDENCE_EVENT_NOT_FOUND" },
			});
		});
	});

	describe("voice", () => {
		const voice: ArchiveVoice = {
			mimeType: "audio/webm",
			startOffsetMs: 0,
			durationMs: 40_000,
			language: "en-SG",
			levels: [],
			lines: [
				{
					id: "agent-run-voice:voice:000000",
					startMs: 24_500,
					endMs: 26_000,
					text: "I save it without a capacity",
				},
				{
					id: "agent-run-voice:voice:000001",
					startMs: 31_000,
					endMs: 33_000,
					text: "Nothing tells me what went wrong",
				},
			],
		};
		const read = async (path: string) => {
			const response = await call(path, { token: account.readOnlyToken });
			expect(response.status).toBe(200);
			return response.json();
		};
		let spokenId = "";

		beforeAll(async () => {
			const uploaded = await upload(
				{ ...fullArchive, sessionId: "agent-run-voice", voice },
				{ "voice.webm": Uint8Array.from([1, 2, 3]) },
			);
			spokenId = uploaded.evidence.id;
			expect(uploaded.gaps).toEqual([]);
		});

		it("is in the outline, with the file it was said in", async () => {
			const debug = await read(`/ai/evidences/${spokenId}/debug`);
			expect(debug.recording.voice).toEqual({
				language: "en-SG",
				durationMs: 40_000,
				lines: [
					{
						eventId: "agent-run-voice:voice:000000",
						time: "0:24",
						offsetMs: 24_500,
						text: "I save it without a capacity",
					},
					{
						eventId: "agent-run-voice:voice:000001",
						time: "0:31",
						offsetMs: 31_000,
						text: "Nothing tells me what went wrong",
					},
				],
			});
			expect(
				debug.artifacts.map((artifact: { role: string }) => artifact.role),
			).toContainValues(["recording", "session_archive", "voice"]);
			expect(debug.debug.recommendedArtifactRole).toBe("session_archive");
		});

		it.each([
			["section=voice", ["voice:000000", "voice:000001"]],
			["q=WITHOUT A capacity", ["voice:000000"]],
			// Said while the class was being saved.
			["section=voice&stepId=save", ["voice:000000"]],
			["section=voice&fromMs=30000", ["voice:000001"]],
			["section=voice&problems=true", []],
			// What the recording calls its own fields is not something anybody said.
			["section=voice&q=durationMs", []],
		])("is found by %s", async (query, expected) => {
			const page: EventPage = await read(
				`/ai/evidences/${spokenId}/events?${query}`,
			);
			expect(idsOf(page)).toEqual(
				expected.map((id) => `agent-run-voice:${id}`),
			);
		});

		it("opens as a single event", async () => {
			const { event } = await read(
				`/ai/evidences/${spokenId}/events/agent-run-voice:voice:000001`,
			);
			expect(event).toMatchObject({
				section: "voice",
				kind: "voice",
				time: "0:31",
				severity: "info",
				label: "Nothing tells me what went wrong",
				payload: {
					text: "Nothing tells me what went wrong",
					durationMs: 2_000,
				},
			});
		});

		it("is cut to 200 lines in the outline and whole in the events", async () => {
			const uploaded = await upload({
				...fullArchive,
				sessionId: "agent-run-talkative",
				voice: {
					...voice,
					language: null,
					lines: Array.from({ length: 201 }, (_, index) => ({
						id: `line-${index}`,
						startMs: index * 100,
						endMs: index * 100 + 90,
						text: `Line ${index}`,
					})),
				},
			});
			const { id } = uploaded.evidence;
			const debug = await read(`/ai/evidences/${id}/debug`);
			expect(debug.recording.voice.language).toBeNull();
			expect(debug.recording.voice.lines).toHaveLength(200);
			const page: EventPage = await read(
				`/ai/evidences/${id}/events?section=voice`,
			);
			expect(page.total).toBe(201);
		});
	});

	describe("access", () => {
		const paths = (id: string) => [
			`/ai/evidences/${id}/debug`,
			`/ai/evidences/${id}/events`,
			`/ai/evidences/${id}/events/net-save`,
		];

		it("needs a token", async () => {
			for (const path of paths(evidenceId)) {
				expect((await call(path)).status).toBe(401);
			}
		});

		it("hides evidence from accounts outside its organisation", async () => {
			for (const path of paths(evidenceId)) {
				const response = await call(path, { token: stranger.mcpToken });
				expect(response.status).toBe(404);
			}
		});

		it("hides evidence that was moved to the bin", async () => {
			const uploaded = await upload({
				...fullArchive,
				sessionId: "agent-run-binned",
			});
			await db
				.update(evidences)
				.set({ deletedAt: Date.now() })
				.where(eq(evidences.id, uploaded.evidence.id));
			for (const path of paths(uploaded.evidence.id)) {
				const response = await call(path, { token: account.mcpToken });
				expect(response.status).toBe(404);
			}
		});

		it("keeps read-only tokens from placing markers", async () => {
			const response = await call(`/evidences/${evidenceId}/comments`, {
				token: account.readOnlyToken,
				method: "POST",
				body: { body: "0:26 Not allowed" },
			});
			expect(response.status).toBe(403);
		});
	});
});
