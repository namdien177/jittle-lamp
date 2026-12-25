import { beforeAll, beforeEach, describe, expect, it } from "bun:test";
import {
	type ArchiveVoice,
	maxVoiceUploadBytes,
	voiceArtifactMimeType,
	voiceFileName,
} from "@jittle-lamp/shared";
import { eq } from "drizzle-orm";
import { strToU8, unzipSync, zipSync } from "fflate";
import { SignJWT } from "jose";

import { createApp } from "../src/app";
import { createDb } from "../src/db";
import { evidenceArtifacts, evidences } from "../src/db/schema";
import { createAutomationApiToken } from "../src/services/automation-api-tokens";
import { ensureUserAndPersonalOrganization } from "../src/services/user-provisioning";
import {
	applyMigrations,
	bytesBody,
	createAutomationEvidenceZip,
	expectApiError,
	getAuthFixture,
	sha256Hex,
	TEST_APP_SECRET,
} from "./test-utils";

const MB = 1024 * 1024;

type ArtifactKey = "recording" | "archive" | "voice";
type DeclaredArtifact = {
	key: ArtifactKey;
	kind: string;
	mimeType: string;
	bytes: number;
	checksum: string;
};
type StartedUpload = {
	evidenceId: string;
	uploadSessions: {
		key: ArtifactKey;
		uploadId: string;
		uploadUrl: string;
		storageKey: string;
	}[];
};
type Playback = {
	evidence: { status: string };
	artifacts: { id: string; mimeType: string }[];
	readUrls: { artifactId: string; url: string }[];
};

const contents: Record<
	ArtifactKey,
	{ kind: string; mimeType: string; body: string }
> = {
	recording: { kind: "recording", mimeType: "video/webm", body: "the video" },
	archive: { kind: "network-log", mimeType: "application/json", body: "{}" },
	voice: {
		kind: "attachment",
		mimeType: voiceArtifactMimeType,
		body: "the voice",
	},
};

const declare = async (
	key: ArtifactKey,
	overrides: Partial<DeclaredArtifact> = {},
): Promise<DeclaredArtifact> => {
	const { kind, mimeType, body } = contents[key];
	return {
		key,
		kind,
		mimeType,
		bytes: body.length,
		checksum: `sha256:${await sha256Hex(body)}`,
		...overrides,
	};
};

const spoken: ArchiveVoice = {
	mimeType: "audio/webm",
	startOffsetMs: 0,
	durationMs: 3_000,
	language: "en-US",
	levels: [0, 40, 80],
	lines: [
		{ id: "line-1", startMs: 500, endMs: 2_000, text: "Now I press save" },
	],
};

const startRoutes = [
	"/evidences/desktop-sessions/sync/start",
	"/evidences/manual-uploads/start",
];

describe("voice files", () => {
	let app: ReturnType<typeof createApp>["app"];
	let db: NonNullable<ReturnType<typeof createDb>>;
	let userToken = "";
	let automationToken = "";
	let normalizedPayloads: string[] = [];
	const objects = new Map<string, Uint8Array>();

	const call = (
		method: string,
		path: string,
		input: {
			body?: BodyInit;
			contentType?: string;
			headers?: Record<string, string>;
			token?: string;
		} = {},
	) =>
		app.handle(
			new Request(new URL(path, "http://localhost"), {
				method,
				headers: {
					authorization: `Bearer ${input.token ?? userToken}`,
					"content-type": input.contentType ?? "application/json",
					...input.headers,
				},
				...(input.body === undefined ? {} : { body: input.body }),
			}),
		);

	const startUpload = (
		route: string,
		artifacts: DeclaredArtifact[],
		extra: Record<string, unknown> = {},
	) =>
		call("POST", route, {
			body: JSON.stringify({
				sessionId: `session-${crypto.randomUUID()}`,
				title: "Saving a class",
				artifacts,
				...extra,
			}),
		});

	const declareAll = (keys: ArtifactKey[]) =>
		Promise.all(keys.map((key) => declare(key)));

	const uploadFile = async (started: StartedUpload, key: ArtifactKey) => {
		const session = started.uploadSessions.find((item) => item.key === key);
		if (!session) throw new Error(`No upload was opened for ${key}`);
		const { body, mimeType } = contents[key];
		const put = await call("PUT", session.uploadUrl, {
			body,
			contentType: mimeType,
		});
		expect(put.status).toBe(204);
		const completed = await call(
			"POST",
			`/evidences/uploads/${session.uploadId}/complete`,
			{
				body: JSON.stringify({
					bytes: body.length,
					mimeType,
					checksum: `sha256:${await sha256Hex(body)}`,
				}),
			},
		);
		expect(completed.status).toBe(200);
		return session;
	};

	const startWith = async (route: string, keys: ArtifactKey[]) => {
		const response = await startUpload(route, await declareAll(keys));
		expect(response.status).toBe(200);
		return (await response.json()) as StartedUpload;
	};

	const play = async (evidenceId: string) => {
		const response = await call("GET", `/evidences/${evidenceId}/playback`);
		expect(response.status).toBe(200);
		return (await response.json()) as Playback;
	};

	const playedMimeTypes = (playback: Playback) =>
		playback.readUrls.map(
			({ artifactId }) =>
				playback.artifacts.find((artifact) => artifact.id === artifactId)
					?.mimeType,
		);

	beforeAll(async () => {
		const databaseUrl = `file:/tmp/jittle-lamp-voice-${crypto.randomUUID()}.db`;
		await applyMigrations(databaseUrl);
		const opened = createDb(databaseUrl);
		if (!opened) throw new Error("Database was not created");
		db = opened;
		const owner = await ensureUserAndPersonalOrganization(db, {
			clerkUserId: "user_voice",
			source: "clerk-callback",
			rawPayload: {},
		});
		const automation = await createAutomationApiToken(db, {
			userId: owner.userId,
			orgId: owner.organizationId,
			label: "Voice uploads",
			expiresAt: null,
		});
		automationToken = automation.token;
		const { privateKey, jwtKey } = await getAuthFixture();
		userToken = await new SignJWT({ scope: "read write" })
			.setProtectedHeader({ alg: "RS256" })
			.setSubject("user_voice")
			.setAudience("test-audience")
			.setIssuedAt()
			.setExpirationTime("5m")
			.sign(privateKey);
		app = createApp(
			{
				NODE_ENV: "development",
				DATABASE_URL: databaseUrl,
				APP_SECRET: TEST_APP_SECRET,
				CLERK_JWT_KEY: jwtKey,
				CLERK_AUDIENCE: "test-audience",
				LOG_LEVEL: "silent",
			},
			{
				videoNormalizer: async ({ payload }) => {
					normalizedPayloads.push(new TextDecoder().decode(payload));
					return { payload, mimeType: "video/mp4" };
				},
				artifactStorage: {
					mode: "s3",
					putObject: async ({ key, body }) => {
						objects.set(key, Uint8Array.from(body));
					},
					getObject: async ({ key }) => {
						const body = objects.get(key);
						if (!body) throw new Error(`Missing object ${key}`);
						return body;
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
		).app;
	});

	// Each test starts with an empty daily quota.
	beforeEach(async () => {
		normalizedPayloads = [];
		await db.delete(evidences);
	});

	describe.each(startRoutes)("%s", (route) => {
		it("stores the voice untouched and plays it next to the video", async () => {
			const started = await startWith(route, ["recording", "archive", "voice"]);
			expect(started.uploadSessions.map((session) => session.key)).toEqual([
				"recording",
				"archive",
				"voice",
			]);
			await uploadFile(started, "recording");
			await uploadFile(started, "archive");
			const session = await uploadFile(started, "voice");

			expect(objects.get(session.storageKey)).toEqual(
				strToU8(contents.voice.body),
			);
			expect(normalizedPayloads).not.toContain(contents.voice.body);
			const playback = await play(started.evidenceId);
			expect(playback.evidence.status).toBe("ready");
			expect(playback.readUrls).toHaveLength(3);
			expect(playback.readUrls[2]).toMatchObject({
				artifactId: session.uploadId,
				url: `https://storage.test/${session.storageKey}`,
			});
		});

		it("plays the video while the voice is not there yet", async () => {
			const started = await startWith(route, ["recording", "archive", "voice"]);
			await uploadFile(started, "recording");
			await uploadFile(started, "archive");
			const playback = await play(started.evidenceId);
			expect(playback.readUrls).toHaveLength(2);
			expect(playedMimeTypes(playback)).not.toContain(contents.voice.mimeType);
		});

		it.each([
			["another kind", { kind: "recording" }],
			["a video", { mimeType: "video/webm" }],
			["any other sound", { mimeType: "audio/wav" }],
		])("refuses %s as the voice", async (_name, overrides) => {
			const response = await startUpload(route, [
				...(await declareAll(["recording", "archive"])),
				await declare("voice", overrides),
			]);
			expect(response.status).toBe(400);
			await expectApiError(response, {
				code: "VOICE_ARTIFACT_INVALID",
				message: `The voice must be an attachment of type "${voiceArtifactMimeType}"`,
				status: 400,
			});
		});

		it("refuses a voice over 10 MB and accepts one of exactly 10 MB", async () => {
			const startWithBytes = async (bytes: number) =>
				startUpload(route, [
					...(await declareAll(["recording", "archive"])),
					await declare("voice", { bytes }),
				]);
			const tooLarge = await startWithBytes(maxVoiceUploadBytes + 1);
			expect(tooLarge.status).toBe(413);
			await expectApiError(tooLarge, {
				code: "VOICE_UPLOAD_TOO_LARGE",
				message: "Voice files must be 10 MB or smaller",
				status: 413,
			});
			expect((await startWithBytes(maxVoiceUploadBytes)).status).toBe(200);
		});

		it("refuses the same file twice", async () => {
			const response = await startUpload(
				route,
				await declareAll(["recording", "archive", "voice", "voice"]),
			);
			// The manual route's list has no room for a fourth file.
			expect([400, 422]).toContain(response.status);
			const doubled = await startUpload(
				route,
				await declareAll(["recording", "archive", "archive"]),
			);
			expect(doubled.status).toBe(400);
			await expectApiError(doubled, {
				code: "UPLOAD_ARTIFACT_DUPLICATED",
				message: "Send each file only once",
				status: 400,
			});
		});

		it("refuses voice bytes over the limit, whatever was declared", async () => {
			const started = await startWith(route, ["recording", "archive", "voice"]);
			const session = started.uploadSessions.at(-1);
			if (!session) throw new Error("No upload was opened");
			const response = await call("PUT", session.uploadUrl, {
				body: new Uint8Array(maxVoiceUploadBytes + 1),
				contentType: contents.voice.mimeType,
			});
			expect(response.status).toBe(413);
			await expectApiError(response, {
				code: "UPLOAD_TOO_LARGE",
				message: "Voice files must be 10 MB or smaller",
				status: 413,
			});
			expect(objects.has(session.storageKey)).toBe(false);
		});

		it("counts the voice in the daily limit", async () => {
			// A personal workspace has 100 MB a day.
			const nearlyFull = [
				await declare("recording", { bytes: 60 * MB }),
				await declare("archive", { bytes: 35 * MB }),
			];
			const response = await startUpload(route, [
				...nearlyFull,
				await declare("voice", { bytes: 6 * MB }),
			]);
			expect(response.status).toBe(429);
			expect((await startUpload(route, nearlyFull)).status).toBe(200);
		});
	});

	it("removes the old voice when a session is uploaded again without one", async () => {
		const route = "/evidences/desktop-sessions/sync/start";
		const sessionId = "session-recorded-again";
		const first = await startUpload(
			route,
			await declareAll(["recording", "archive", "voice"]),
			{ sessionId },
		);
		const started = (await first.json()) as StartedUpload;
		const oldVoice = await uploadFile(started, "voice");
		const again = await startUpload(
			route,
			await declareAll(["recording", "archive"]),
			{ sessionId, replaceEvidenceId: started.evidenceId },
		);
		expect(again.status).toBe(200);
		expect(objects.has(oldVoice.storageKey)).toBe(false);
		const stored = await db.query.evidenceArtifacts.findMany({
			where: eq(evidenceArtifacts.evidenceId, started.evidenceId),
		});
		expect(stored.map((artifact) => artifact.kind)).toEqual([
			"recording",
			"network-log",
		]);
	});

	it("gives people with a public link the voice too", async () => {
		const started = await startWith("/evidences/manual-uploads/start", [
			"recording",
			"archive",
			"voice",
		]);
		for (const { key } of started.uploadSessions) {
			await uploadFile(started, key);
		}
		const created = await call(
			"POST",
			`/evidences/${started.evidenceId}/share-links`,
			{ body: JSON.stringify({ scope: "public", password: "open sesame" }) },
		);
		const { shareLink } = (await created.json()) as {
			shareLink: { slug: string };
		};
		const opened = await call(
			"POST",
			`/public/share-links/${shareLink.slug}/unlock`,
			{ body: JSON.stringify({ password: "open sesame" }) },
		);
		expect(opened.status).toBe(200);
		expect(playedMimeTypes((await opened.json()) as Playback)).toEqual([
			"video/mp4",
			"application/json",
			contents.voice.mimeType,
		]);
	});

	it("plays the video when the storage that held the voice was removed", async () => {
		const started = await startWith("/evidences/desktop-sessions/sync/start", [
			"recording",
			"archive",
			"voice",
		]);
		for (const { key } of started.uploadSessions) {
			await uploadFile(started, key);
		}
		await db
			.update(evidenceArtifacts)
			.set({ storageId: crypto.randomUUID() })
			.where(eq(evidenceArtifacts.kind, "attachment"));
		expect(playedMimeTypes(await play(started.evidenceId))).toEqual([
			"video/webm",
			"application/json",
		]);
	});

	describe("evidence ZIPs", () => {
		// The files of a normal evidence ZIP, with `voice` in the archive when it is given.
		const zipFiles = (input: { voice?: ArchiveVoice } = {}) => {
			const files = unzipSync(createAutomationEvidenceZip());
			const archive = JSON.parse(
				new TextDecoder().decode(files["session.archive.json"]),
			);
			return {
				...files,
				"session.archive.json": strToU8(
					JSON.stringify({ ...archive, ...input }),
				),
			};
		};
		const uploadZip = (files: Record<string, Uint8Array>) =>
			call("POST", "/automation/evidences/zip", {
				token: automationToken,
				contentType: "application/zip",
				body: bytesBody(zipSync(files, { level: 0 })),
			});

		it("stores voice.webm like the other files", async () => {
			const response = await uploadZip({
				...zipFiles({ voice: spoken }),
				[voiceFileName]: strToU8("the voice"),
			});
			expect(response.status).toBe(200);
			const uploaded = (await response.json()) as {
				evidence: { id: string };
				artifacts: { kind: string; mimeType: string; bytes: number }[];
			};
			expect(uploaded.artifacts).toHaveLength(3);
			expect(uploaded.artifacts[2]).toMatchObject({
				kind: "attachment",
				mimeType: voiceArtifactMimeType,
				bytes: 9,
				checksum: `sha256:${await sha256Hex("the voice")}`,
			});
			const playback = await play(uploaded.evidence.id);
			expect(playedMimeTypes(playback)).toEqual([
				"video/webm",
				"application/json",
				voiceArtifactMimeType,
			]);
			const key = playback.readUrls[2]?.url.replace(
				"https://storage.test/",
				"",
			);
			expect(objects.get(key ?? "")).toEqual(strToU8("the voice"));
		});

		it("accepts the words without the sound", async () => {
			const response = await uploadZip(zipFiles({ voice: spoken }));
			expect(response.status).toBe(200);
			const { artifacts } = (await response.json()) as { artifacts: object[] };
			expect(artifacts).toHaveLength(2);
		});

		it("refuses a voice the archive does not describe", async () => {
			const response = await uploadZip({
				...zipFiles(),
				[voiceFileName]: strToU8("the voice"),
			});
			expect(response.status).toBe(400);
			await expectApiError(response, {
				code: "AUTOMATION_UPLOAD_ZIP_INVALID",
				message: "voice.webm needs a voice field in session.archive.json",
				status: 400,
			});
		});

		it("tells what is wrong with a voice nobody could read", async () => {
			const response = await uploadZip(
				zipFiles({ voice: { ...spoken, durationMs: -1 } }),
			);
			expect(response.status).toBe(400);
			const { error } = (await response.json()) as {
				error: { message: string };
			};
			expect(error.message).toStartWith(
				"Invalid voice in session.archive.json:",
			);
			expect(error.message).toContain("durationMs");
		});

		it("refuses an empty voice, one over 10 MB, and one in a folder", async () => {
			const files = zipFiles({ voice: spoken });
			const empty = await uploadZip({
				...files,
				[voiceFileName]: new Uint8Array(),
			});
			expect(empty.status).toBe(400);
			const tooLarge = await uploadZip({
				...files,
				[voiceFileName]: new Uint8Array(maxVoiceUploadBytes + 1),
			});
			expect(tooLarge.status).toBe(413);
			await expectApiError(tooLarge, {
				code: "AUTOMATION_UPLOAD_TOO_LARGE",
				message: "voice.webm must be 10 MB or smaller",
				status: 413,
			});
			const nested = await uploadZip({
				...files,
				"audio/voice.webm": strToU8("the voice"),
			});
			expect(nested.status).toBe(400);
			const extra = await uploadZip({
				...files,
				[voiceFileName]: strToU8("the voice"),
				"notes.txt": strToU8("not allowed"),
			});
			expect(extra.status).toBe(400);
		});
	});
});
