import { eq } from "drizzle-orm";

import type { RuntimeConfig } from "../config/runtime";
import { users } from "../db/schema";
import {
	formatClerkDisplayName,
	resolveClerkUserProfile,
} from "./clerk-user-profile";
import type { BackendDb } from "./user-provisioning";

// Evidence summary values shared by the evidence routes and the Slack previews.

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

// Recorder metadata is free-form JSON; only real numbers count.
const finiteNumberOrNull = (value: unknown): number | null => {
	if (typeof value !== "number") return null;
	if (!Number.isFinite(value)) return null;
	return value;
};

export const parseEvidenceStats = (
	sourceMetadata: string | null,
): {
	durationMs: number | null;
	actionCount: number | null;
	requestCount: number | null;
} => {
	if (!sourceMetadata) {
		return { durationMs: null, actionCount: null, requestCount: null };
	}
	try {
		const metadata = JSON.parse(sourceMetadata) as {
			durationMs?: unknown;
			actionCount?: unknown;
			requestCount?: unknown;
		};
		return {
			durationMs: finiteNumberOrNull(metadata.durationMs),
			actionCount: finiteNumberOrNull(metadata.actionCount),
			requestCount: finiteNumberOrNull(metadata.requestCount),
		};
	} catch {
		return { durationMs: null, actionCount: null, requestCount: null };
	}
};

/**
 * Evidence is "ready" once it has at least one artifact and every artifact has
 * finished uploading; otherwise it is still a draft/in-flight upload. Lets
 * clients distinguish viewable evidence from incomplete upload drafts.
 */
export const deriveEvidenceStatus = (
	artifacts: { uploadStatus: string }[],
): "ready" | "pending" => {
	// Nothing uploaded yet.
	if (artifacts.length === 0) return "pending";
	// At least one artifact is still uploading or failed.
	if (!artifacts.every(isUploadedArtifact)) return "pending";
	return "ready";
};

const isUploadedArtifact = (artifact: { uploadStatus: string }) =>
	artifact.uploadStatus === "uploaded";
