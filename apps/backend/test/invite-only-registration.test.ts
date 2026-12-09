import { describe, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { SignJWT } from "jose";

import { createApp } from "../src/app";
import { createDb } from "../src/db";
import {
	organizationInvitations,
	organizationMembers,
	users,
} from "../src/db/schema";
import { readVerifiedEmail } from "../src/services/clerk-user-profile";
import {
	createOrganizationInvitation,
	createOrganizationInvitationCode,
	hasPendingEmailInvitation,
	registerEmailInvitedClerkUser,
	revokeOrganizationInvitation,
} from "../src/services/organization-management";
import { ensureUserAndPersonalOrganization } from "../src/services/user-provisioning";
import { applyMigrations, getAuthFixture, TEST_APP_SECRET } from "./test-utils";

const setup = async () => {
	const databaseUrl = `file:/tmp/jittle-lamp-${crypto.randomUUID()}.db`;
	await applyMigrations(databaseUrl);
	const db = createDb(databaseUrl);
	if (!db) throw new Error("Database was not created");
	const owner = await ensureUserAndPersonalOrganization(db, {
		clerkUserId: "user_invite_owner",
		source: "clerk-callback",
		rawPayload: { userId: "user_invite_owner" },
	});
	const { privateKey, jwtKey } = await getAuthFixture();
	const signToken = (subject: string) =>
		new SignJWT({ scope: "read write" })
			.setProtectedHeader({ alg: "RS256" })
			.setSubject(subject)
			.setAudience("test-audience")
			.setIssuedAt()
			.setExpirationTime("5m")
			.sign(privateKey);
	const { app } = createApp({
		NODE_ENV: "development",
		DATABASE_URL: databaseUrl,
		APP_SECRET: TEST_APP_SECRET,
		CLERK_JWT_KEY: jwtKey,
		CLERK_AUDIENCE: "test-audience",
	});
	const request = async (
		subject: string,
		path: string,
		init: { method?: string; body?: unknown } = {},
	) => {
		let body: string | null = null;
		if (init.body !== undefined) body = JSON.stringify(init.body);
		return app.handle(
			new Request(`http://localhost${path}`, {
				method: init.method ?? "GET",
				headers: {
					authorization: `Bearer ${await signToken(subject)}`,
					"content-type": "application/json",
				},
				body,
			}),
		);
	};
	const findLocalUser = (clerkUserId: string) =>
		db.query.users.findFirst({
			where: eq(users.clerkUserId, clerkUserId),
			columns: { id: true },
		});
	return { db, owner, request, findLocalUser };
};

describe("invite-only registration", () => {
	it("refuses a new account without an invitation and creates nothing", async () => {
		const { request, findLocalUser } = await setup();

		const response = await request("user_uninvited", "/orgs");

		expect(response.status).toBe(403);
		expect((await response.json()).error.code).toBe("AUTH_INVITE_REQUIRED");
		expect(await findLocalUser("user_uninvited")).toBeUndefined();
	});

	it("keeps existing accounts working", async () => {
		const { request } = await setup();

		const response = await request("user_invite_owner", "/orgs");

		expect(response.status).toBe(200);
	});

	it("registers a new account through a join link and its password", async () => {
		const { db, owner, request, findLocalUser } = await setup();
		const code = await createOrganizationInvitationCode(db, {
			organizationId: owner.organizationId,
			label: "Contractors",
			role: "qa_engineer",
			createdBy: owner.userId,
			password: "join-secret",
		});

		const lookup = await request("user_join_link", "/orgs/invitations/lookup", {
			method: "POST",
			body: { token: code.code },
		});
		expect(lookup.status).toBe(200);
		expect((await lookup.json()).code.requiresPassword).toBe(true);

		const wrongPassword = await request(
			"user_join_link",
			"/orgs/invitations/accept",
			{ method: "POST", body: { token: code.code, password: "wrong" } },
		);
		expect(wrongPassword.status).toBe(400);
		expect(await findLocalUser("user_join_link")).toBeUndefined();

		const accepted = await request(
			"user_join_link",
			"/orgs/invitations/accept",
			{ method: "POST", body: { token: code.code, password: "join-secret" } },
		);
		expect(accepted.status).toBe(200);
		expect((await accepted.json()).organizationId).toBe(owner.organizationId);

		const localUser = await findLocalUser("user_join_link");
		expect(localUser).toBeDefined();
		const membership = await db.query.organizationMembers.findFirst({
			where: and(
				eq(organizationMembers.userId, localUser?.id ?? ""),
				eq(organizationMembers.organizationId, owner.organizationId),
			),
			columns: { role: true },
		});
		expect(membership?.role).toBe("qa_engineer");

		const afterJoining = await request("user_join_link", "/orgs");
		expect(afterJoining.status).toBe(200);
	});

	it("refuses a locked or unknown join link to a new account", async () => {
		const { request, findLocalUser } = await setup();

		const response = await request(
			"user_bad_link",
			"/orgs/invitations/accept",
			{ method: "POST", body: { token: "join_does_not_exist" } },
		);

		expect(response.status).toBe(400);
		expect(await findLocalUser("user_bad_link")).toBeUndefined();
	});

	it("counts only pending, unexpired email invitations, whatever the email case", async () => {
		const { db, owner } = await setup();
		const pending = await createOrganizationInvitation(db, {
			organizationId: owner.organizationId,
			email: "New.Person@Example.com",
			role: "developer",
			invitedBy: owner.userId,
		});
		await createOrganizationInvitation(db, {
			organizationId: owner.organizationId,
			email: "expired@example.com",
			role: "developer",
			invitedBy: owner.userId,
			ttlMs: -1,
		});

		expect(await hasPendingEmailInvitation(db, "new.person@example.com")).toBe(
			true,
		);
		expect(await hasPendingEmailInvitation(db, "expired@example.com")).toBe(
			false,
		);
		expect(await hasPendingEmailInvitation(db, "stranger@example.com")).toBe(
			false,
		);
		expect(await hasPendingEmailInvitation(db, null)).toBe(false);

		await revokeOrganizationInvitation(db, {
			organizationId: owner.organizationId,
			invitationId: pending.id,
		});
		expect(await hasPendingEmailInvitation(db, "new.person@example.com")).toBe(
			false,
		);
	});

	it("joins every inviting organisation when an invited email registers", async () => {
		const { db, owner, request, findLocalUser } = await setup();
		const otherOwner = await ensureUserAndPersonalOrganization(db, {
			clerkUserId: "user_other_owner",
			source: "clerk-callback",
			rawPayload: { userId: "user_other_owner" },
		});
		const older = await createOrganizationInvitation(db, {
			organizationId: otherOwner.organizationId,
			email: "invitee@example.com",
			role: "developer",
			invitedBy: otherOwner.userId,
		});
		await Bun.sleep(5);
		const newer = await createOrganizationInvitation(db, {
			organizationId: owner.organizationId,
			email: "Invitee@Example.com",
			role: "qa_engineer",
			invitedBy: owner.userId,
		});

		await registerEmailInvitedClerkUser(db, {
			clerkUserId: "user_invitee",
			verifiedEmail: "invitee@example.com",
			userProfile: {
				id: "user_invitee",
				firstName: "Ivy",
				lastName: null,
				username: null,
				email: "invitee@example.com",
				emailVerified: true,
				imageUrl: null,
			},
			rawPayload: { userId: "user_invitee" },
		});

		const localUser = await findLocalUser("user_invitee");
		expect(localUser).toBeDefined();
		const memberships = await db.query.organizationMembers.findMany({
			where: eq(organizationMembers.userId, localUser?.id ?? ""),
			columns: { organizationId: true, role: true },
		});
		expect(memberships).toContainEqual({
			organizationId: owner.organizationId,
			role: "qa_engineer",
		});
		expect(memberships).toContainEqual({
			organizationId: otherOwner.organizationId,
			role: "developer",
		});
		const invitations = await db.query.organizationInvitations.findMany({
			where: eq(organizationInvitations.acceptedBy, localUser?.id ?? ""),
			columns: { id: true, status: true },
		});
		expect(invitations.map((invitation) => invitation.id).sort()).toEqual(
			[older.id, newer.id].sort(),
		);
		expect(invitations.every((row) => row.status === "accepted")).toBe(true);

		const me = await request("user_invitee", "/protected/me");
		expect(me.status).toBe(200);
		expect((await me.json()).activeOrgId).toBe(owner.organizationId);
	});

	it("does not let an unverified email claim an invitation", () => {
		const profile = {
			id: "user_unverified",
			firstName: null,
			lastName: null,
			username: null,
			email: "invitee@example.com",
			imageUrl: null,
		};

		expect(readVerifiedEmail({ ...profile, emailVerified: false })).toBeNull();
		expect(readVerifiedEmail(null)).toBeNull();
		expect(readVerifiedEmail({ ...profile, emailVerified: true })).toBe(
			"invitee@example.com",
		);
	});
});
