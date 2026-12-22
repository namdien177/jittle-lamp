import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { SignJWT } from "jose";

import { createApp } from "../src/app";
import { createDb } from "../src/db";
import {
	evidenceArtifacts,
	evidences,
	evidenceTagAssignments,
	organizationEvidenceTags,
	shareLinks,
} from "../src/db/schema";
import {
	PUBLIC_SHARE_UNLOCK_LIMIT,
	PUBLIC_SHARE_UNLOCK_LINK_FAILURE_LIMIT,
} from "../src/routes/share-links";
import { ensureUserAndPersonalOrganization } from "../src/services/user-provisioning";
import { applyMigrations, getAuthFixture, TEST_APP_SECRET } from "./test-utils";

const setup = async () => {
	const databaseUrl = `file:/tmp/jittle-lamp-${crypto.randomUUID()}.db`;
	await applyMigrations(databaseUrl);
	const db = createDb(databaseUrl);
	if (!db) throw new Error("Database was not created");
	const owner = await ensureUserAndPersonalOrganization(db, {
		clerkUserId: "user_public_share_owner",
		source: "clerk-callback",
		rawPayload: { userId: "user_public_share_owner" },
	});
	const [evidence] = await db
		.insert(evidences)
		.values({
			orgId: owner.organizationId,
			createdBy: owner.userId,
			title: "Checkout bug",
			sourceType: "browser",
		})
		.returning({ id: evidences.id });
	if (!evidence) throw new Error("Evidence was not created");
	const uploadedArtifact = {
		evidenceId: evidence.id,
		uploadStatus: "uploaded" as const,
		bytes: 42,
		checksum: "checksum",
	};
	await db.insert(evidenceArtifacts).values([
		{
			...uploadedArtifact,
			id: "video",
			kind: "recording",
			mimeType: "video/mp4",
			s3Key: "private/video",
		},
		{
			...uploadedArtifact,
			id: "archive",
			kind: "network-log",
			mimeType: "application/json",
			s3Key: "private/archive",
		},
	]);
	const [tag] = await db
		.insert(organizationEvidenceTags)
		.values({
			orgId: owner.organizationId,
			name: "Internal only",
			color: "red",
		})
		.returning({ id: organizationEvidenceTags.id });
	if (!tag) throw new Error("Tag was not created");
	await db
		.insert(evidenceTagAssignments)
		.values({ evidenceId: evidence.id, tagId: tag.id });
	const { privateKey, jwtKey } = await getAuthFixture();
	const ownerToken = await new SignJWT({ scope: "read write" })
		.setProtectedHeader({ alg: "RS256" })
		.setSubject("user_public_share_owner")
		.setAudience("test-audience")
		.setIssuedAt()
		.setExpirationTime("5m")
		.sign(privateKey);
	const { app } = createApp(
		{
			NODE_ENV: "development",
			DATABASE_URL: databaseUrl,
			APP_SECRET: TEST_APP_SECRET,
			CLERK_JWT_KEY: jwtKey,
			CLERK_AUDIENCE: "test-audience",
		},
		{
			artifactStorage: {
				mode: "s3",
				putObject: async () => {},
				getObject: async () => new Uint8Array(),
				deleteObject: async () => {},
				createReadUrl: async ({ key }) => ({
					url: `https://storage.test/${key}`,
					expiresAt: Date.now() + 900_000,
					ttlSeconds: 900,
				}),
			},
		},
	);
	const createShareLink = (body: Record<string, unknown>) =>
		app.handle(
			new Request(`http://localhost/evidences/${evidence.id}/share-links`, {
				method: "POST",
				headers: {
					authorization: `Bearer ${ownerToken}`,
					"content-type": "application/json",
				},
				body: JSON.stringify(body),
			}),
		);
	const lookup = (slug: string) =>
		app.handle(new Request(`http://localhost/public/share-links/${slug}`));
	const unlock = (slug: string, password: string, ip = "203.0.113.7") =>
		app.handle(
			new Request(`http://localhost/public/share-links/${slug}/unlock`, {
				method: "POST",
				headers: { "content-type": "application/json", "x-real-ip": ip },
				body: JSON.stringify({ password }),
			}),
		);
	return { app, db, evidence, ownerToken, createShareLink, lookup, unlock };
};

describe("public share links", () => {
	it("needs a password for public links and refuses one on internal links", async () => {
		const { createShareLink } = await setup();

		const withoutPassword = await createShareLink({ scope: "public" });
		expect(withoutPassword.status).toBe(400);
		expect((await withoutPassword.json()).error.code).toBe(
			"SHARE_LINK_PASSWORD_REQUIRED",
		);

		const shortPassword = await createShareLink({
			scope: "public",
			password: "short",
		});
		expect(shortPassword.status).toBe(422);

		const internalWithPassword = await createShareLink({
			password: "long-enough-password",
		});
		expect(internalWithPassword.status).toBe(400);
		expect((await internalWithPassword.json()).error.code).toBe(
			"SHARE_LINK_PASSWORD_NOT_ALLOWED",
		);
	});

	it("opens a public link for anyone with the password, watch-only", async () => {
		const { app, db, evidence, ownerToken, createShareLink, lookup, unlock } =
			await setup();
		const created = await createShareLink({
			scope: "public",
			password: "open sesame",
		});
		expect(created.status).toBe(200);
		const { shareLink } = (await created.json()) as {
			shareLink: { id: string; slug: string; scope: string };
		};
		expect(shareLink.scope).toBe("public");

		const stored = await db.query.shareLinks.findFirst({
			where: eq(shareLinks.id, shareLink.id),
			columns: { passwordHash: true, scopeType: true, scopeId: true },
		});
		expect(stored?.scopeType).toBe("public");
		expect(stored?.scopeId).toBeNull();
		expect(stored?.passwordHash).toStartWith("$argon2");

		const listed = await app.handle(
			new Request(`http://localhost/evidences/${evidence.id}/share-links`, {
				headers: { authorization: `Bearer ${ownerToken}` },
			}),
		);
		expect((await listed.json()).shareLinks[0].scope).toBe("public");

		const found = await lookup(shareLink.slug);
		expect(found.status).toBe(200);
		expect((await found.json()).shareLink.scope).toBe("public");

		const wrong = await unlock(shareLink.slug, "wrong password");
		expect(wrong.status).toBe(403);
		expect((await wrong.json()).error.code).toBe(
			"SHARE_LINK_PASSWORD_INCORRECT",
		);

		const opened = await unlock(shareLink.slug, "open sesame");
		expect(opened.status).toBe(200);
		expect(opened.headers.get("cache-control")).toBe("private, no-store");
		const playback = await opened.json();
		expect(playback.evidence.id).toBe(evidence.id);
		expect(playback.evidence.tags).toEqual([]);
		expect(
			playback.readUrls.map((url: { artifactId: string }) => url.artifactId),
		).toEqual(["video", "archive"]);
		expect(
			playback.artifacts.every((artifact: object) => !("s3Key" in artifact)),
		).toBe(true);
	});

	it("does not expose internal links publicly", async () => {
		const { createShareLink, lookup, unlock } = await setup();
		const created = await createShareLink({});
		const { shareLink } = (await created.json()) as {
			shareLink: { slug: string; scope: string };
		};
		expect(shareLink.scope).toBe("internal");

		expect((await lookup(shareLink.slug)).status).toBe(404);
		expect((await unlock(shareLink.slug, "anything")).status).toBe(404);
	});

	it("stops working once revoked, expired, or the evidence is deleted", async () => {
		const { app, db, evidence, ownerToken, createShareLink, lookup, unlock } =
			await setup();
		const create = async () => {
			const response = await createShareLink({
				scope: "public",
				password: "open sesame",
			});
			return (
				(await response.json()) as { shareLink: { id: string; slug: string } }
			).shareLink;
		};

		const revoked = await create();
		await app.handle(
			new Request(`http://localhost/share-links/${revoked.id}/revoke`, {
				method: "POST",
				headers: { authorization: `Bearer ${ownerToken}` },
			}),
		);
		expect((await lookup(revoked.slug)).status).toBe(404);
		expect((await unlock(revoked.slug, "open sesame")).status).toBe(404);

		const expired = await create();
		await db
			.update(shareLinks)
			.set({ expiresAt: Date.now() - 1 })
			.where(eq(shareLinks.id, expired.id));
		expect((await lookup(expired.slug)).status).toBe(404);

		const live = await create();
		await db
			.update(evidences)
			.set({ deletedAt: Date.now() })
			.where(eq(evidences.id, evidence.id));
		expect((await lookup(live.slug)).status).toBe(404);
		expect((await unlock(live.slug, "open sesame")).status).toBe(404);
	});

	it("limits password attempts per address and link", async () => {
		const { createShareLink, unlock } = await setup();
		const created = await createShareLink({
			scope: "public",
			password: "open sesame",
		});
		const { shareLink } = (await created.json()) as {
			shareLink: { slug: string };
		};

		for (let attempt = 0; attempt < PUBLIC_SHARE_UNLOCK_LIMIT; attempt += 1) {
			expect((await unlock(shareLink.slug, "guess")).status).toBe(403);
		}
		const limited = await unlock(shareLink.slug, "open sesame");
		expect(limited.status).toBe(429);

		const otherAddress = await unlock(
			shareLink.slug,
			"open sesame",
			"198.51.100.4",
		);
		expect(otherAddress.status).toBe(200);
	});

	it("caps wrong passwords per link whatever address the caller claims, even in parallel", async () => {
		const { createShareLink, unlock } = await setup();
		const created = await createShareLink({
			scope: "public",
			password: "open sesame",
		});
		const { shareLink } = (await created.json()) as {
			shareLink: { slug: string };
		};

		const opened = await unlock(shareLink.slug, "open sesame", "10.0.2.1");
		expect(opened.status).toBe(200);
		const guesses = await Promise.all(
			Array.from(
				{ length: PUBLIC_SHARE_UNLOCK_LINK_FAILURE_LIMIT + 5 },
				(_, attempt) => unlock(shareLink.slug, "guess", `10.0.0.${attempt}`),
			),
		);
		const statuses = guesses.map((guess) => guess.status);
		expect(statuses.filter((status) => status === 403)).toHaveLength(
			PUBLIC_SHARE_UNLOCK_LINK_FAILURE_LIMIT,
		);
		expect(statuses.filter((status) => status === 429)).toHaveLength(5);
		const limited = await unlock(shareLink.slug, "open sesame", "10.0.1.1");
		expect(limited.status).toBe(429);
	}, 30_000);
});
