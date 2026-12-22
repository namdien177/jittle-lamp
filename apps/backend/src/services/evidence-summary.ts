import { eq } from "drizzle-orm";

import type { RuntimeConfig } from "../config/runtime";
import { users } from "../db/schema";
import {
	formatClerkDisplayName,
	resolveClerkUserProfile,
} from "./clerk-user-profile";
import type { BackendDb } from "./user-provisioning";

/**
 * Resolves the human identity behind an evidence's `createdBy` local user so
 * viewers can see who recorded it. Falls back to a short user-id label when
 * the Clerk profile is unavailable (deleted user, missing secret key, outage).
 */
export const resolveEvidenceCreatorProfile = async (
	db: BackendDb,
	runtime: RuntimeConfig,
	createdBy: string,
): Promise<{ displayName: string; email: string | null } | null> => {
	const creator = await db.query.users.findFirst({
		where: eq(users.id, createdBy),
		columns: { clerkUserId: true },
	});
	if (!creator) return null;
	try {
		const profile = await resolveClerkUserProfile(runtime, creator.clerkUserId);
		return {
			displayName: formatClerkDisplayName({
				clerkUserId: creator.clerkUserId,
				firstName: profile.firstName,
				lastName: profile.lastName,
				username: profile.username,
				email: profile.email,
			}),
			email: profile.email,
		};
	} catch {
		return { displayName: `User ${createdBy.slice(0, 8)}`, email: null };
	}
};
