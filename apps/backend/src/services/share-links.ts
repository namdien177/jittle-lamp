import { and, eq, gt, isNull, or } from "drizzle-orm";

import { shareLinks } from "../db/schema";
import { PERMANENT_EXPIRY } from "../db/tables/share-links";
import type { BackendDb } from "./user-provisioning";

export const hashShareToken = async (token: string): Promise<string> => {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(token),
	);
	return Array.from(new Uint8Array(digest))
		.map((value) => value.toString(16).padStart(2, "0"))
		.join("");
};

// A share link that still opens: found by slug or raw token, not expired, not revoked, and its
// evidence not deleted. Callers still check the viewer's access to the organisation.
export const findActiveShareLink = async (db: BackendDb, locator: string) => {
	const tokenHash = await hashShareToken(locator);
	const shareLink = await db.query.shareLinks.findFirst({
		where: and(
			or(eq(shareLinks.slug, locator), eq(shareLinks.tokenHash, tokenHash)),
			or(
				eq(shareLinks.expiresAt, PERMANENT_EXPIRY),
				gt(shareLinks.expiresAt, Date.now()),
			),
			isNull(shareLinks.revokedAt),
		),
		columns: {
			id: true,
			slug: true,
			evidenceId: true,
			orgId: true,
			teamId: true,
			scopeType: true,
			expiresAt: true,
			revokedAt: true,
		},
		with: {
			evidence: {
				columns: { deletedAt: true },
			},
		},
	});
	// A link to deleted evidence no longer opens.
	if (!shareLink || shareLink.evidence.deletedAt !== null) return null;
	return shareLink;
};
