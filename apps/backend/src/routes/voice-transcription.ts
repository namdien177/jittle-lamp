import {
	evidenceVoiceTranscriptionStateSchema,
	saveBrowserVoiceTranscriptRequestSchema,
	saveBrowserVoiceTranscriptResponseSchema,
	triggerVoiceTranscriptionRequestSchema,
	updateVoiceTranscriptionSettingsRequestSchema,
	voiceTranscriptionJobSchema,
	voiceTranscriptionModelsResponseSchema,
	voiceTranscriptionSettingsSchema,
} from "@jittle-lamp/shared";
import { and, eq, isNull } from "drizzle-orm";
import { Elysia } from "elysia";
import { z } from "zod/v4";

import { evidences } from "../db/schema";
import {
	forbidden,
	handleTestRoute,
	normalizeQuery,
	notFound,
	parseInput,
	requireAnyTestPermission,
	requireDb,
	requireTestPermission,
	resolveTestActor,
	respond,
} from "../http/test-http";
import type { ClerkAuthPlugin } from "../plugins/clerk-auth";
import {
	evidenceActivityEntity,
	getRequestIpAddress,
	recordOrganizationActivity,
} from "../services/organization-activity";
import {
	getOrganizationMembershipRole,
	getOrganizationRolePermissions,
} from "../services/organization-permissions";
import {
	getVoiceTranscriptionSettings,
	saveBrowserVoiceTranscript,
	saveVoiceTranscriptionSettings,
} from "../services/voice-transcription";

const idParams = z.object({ id: z.string().min(1) });
const orgIdQuery = z.object({ orgId: z.string().min(1).optional() });

const resolveEvidenceForActor = async (input: {
	db: NonNullable<Parameters<typeof getOrganizationMembershipRole>[0]>;
	evidenceId: string;
	requestedOrgId?: string | undefined;
	activeOrgId: string;
	userId: string;
}) => {
	const evidence = await input.db.query.evidences.findFirst({
		where: and(
			eq(evidences.id, input.evidenceId),
			input.requestedOrgId
				? eq(evidences.orgId, input.requestedOrgId)
				: undefined,
			isNull(evidences.deletedAt),
		),
		columns: { id: true, orgId: true, createdBy: true },
	});
	if (!evidence) throw notFound("EVIDENCE_NOT_FOUND", "Evidence not found");

	const role = await getOrganizationMembershipRole(input.db, {
		organizationId: evidence.orgId,
		localUserId: input.userId,
	});
	if (!role) throw notFound("EVIDENCE_NOT_FOUND", "Evidence not found");

	const permissions = await getOrganizationRolePermissions(input.db, {
		organizationId: evidence.orgId,
		role,
	});
	if (!permissions.has("evidence.view")) {
		throw forbidden("FORBIDDEN", "You cannot view this recording.");
	}

	const canEdit =
		permissions.has("evidence.update.any") ||
		(evidence.createdBy === input.userId &&
			permissions.has("evidence.update.own"));
	return { evidence, canEdit };
};

export const createVoiceTranscriptionRoutes = (auth: ClerkAuthPlugin) =>
	new Elysia({ name: "voice-transcription-routes" })
		.use(auth)
		.get("/voice-transcription/settings", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.manage",
					"test_config.use",
				);
				return respond(
					voiceTranscriptionSettingsSchema,
					await getVoiceTranscriptionSettings(db, who.orgId),
				);
			}),
		)
		.put("/voice-transcription/settings", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(
					updateVoiceTranscriptionSettingsRequestSchema,
					ctx.body,
				);
				const saved = await saveVoiceTranscriptionSettings(db, {
					orgId: who.orgId,
					userId: who.userId,
					request: body,
				});
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "voice_transcription.settings_updated",
					entity: { type: "organization_voice_settings", id: who.orgId },
					message: saved.enabled
						? `Enabled server voice transcription (${saved.model}, under ${Math.round(saved.maxAutoDurationSeconds / 60)} min)`
						: "Disabled server voice transcription",
					metadata: {
						enabled: saved.enabled,
						autoTranscribe: saved.autoTranscribe,
						model: saved.model,
						languageMode: saved.languageMode,
						maxAutoDurationSeconds: saved.maxAutoDurationSeconds,
					},
					ipAddress: getRequestIpAddress(ctx.request),
				});
				return respond(voiceTranscriptionSettingsSchema, saved);
			}),
		)
		.get("/voice-transcription/models", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.manage",
					"test_config.use",
				);
				const query = parseInput(
					z.object({ refresh: z.boolean().default(false) }),
					normalizeQuery(ctx.request.url, new Set()),
				);
				if (!ctx.voiceTranscriber) {
					throw new Error("Voice transcription service is unavailable");
				}
				return respond(
					voiceTranscriptionModelsResponseSchema,
					await ctx.voiceTranscriber.listModels({
						orgId: who.orgId,
						actorUserId: who.userId,
						forceRefresh: query.refresh,
					}),
				);
			}),
		)
		.get("/evidences/:id/voice-transcription", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				const { id } = parseInput(idParams, ctx.params);
				const query = parseInput(
					orgIdQuery,
					normalizeQuery(ctx.request.url, new Set()),
				);
				const { evidence, canEdit } = await resolveEvidenceForActor({
					db,
					evidenceId: id,
					requestedOrgId: query.orgId,
					activeOrgId: who.orgId,
					userId: who.userId,
				});
				if (!ctx.voiceTranscriber) {
					throw new Error("Voice transcription service is unavailable");
				}
				return respond(
					evidenceVoiceTranscriptionStateSchema,
					await ctx.voiceTranscriber.getEvidenceState({
						orgId: evidence.orgId,
						evidenceId: evidence.id,
						canTrigger: canEdit,
					}),
				);
			}),
		)
		.post("/evidences/:id/voice-transcription", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				const { id } = parseInput(idParams, ctx.params);
				const query = parseInput(
					orgIdQuery,
					normalizeQuery(ctx.request.url, new Set()),
				);
				const { evidence, canEdit } = await resolveEvidenceForActor({
					db,
					evidenceId: id,
					requestedOrgId: query.orgId,
					activeOrgId: who.orgId,
					userId: who.userId,
				});
				if (!canEdit) {
					throw forbidden(
						"FORBIDDEN",
						"You need edit permission on this recording to run server voice transcription.",
					);
				}
				const body = parseInput(
					triggerVoiceTranscriptionRequestSchema,
					ctx.body ?? {},
				);
				if (!ctx.voiceTranscriber) {
					throw new Error("Voice transcription service is unavailable");
				}
				const job = await ctx.voiceTranscriber.triggerManual({
					orgId: evidence.orgId,
					evidenceId: evidence.id,
					requestedBy: who.userId,
					...(body.model !== undefined ? { model: body.model } : {}),
					...(body.languageMode !== undefined
						? { languageMode: body.languageMode }
						: {}),
					...(body.force !== undefined ? { force: body.force } : {}),
				});
				await recordOrganizationActivity(db, {
					organizationId: evidence.orgId,
					actorUserId: who.userId,
					action: "evidence.voice_transcription_triggered",
					entity: evidenceActivityEntity(evidence.id),
					message: `Started server voice transcription (${job.requestedModel})`,
					metadata: { jobId: job.id, requestedModel: job.requestedModel },
					ipAddress: getRequestIpAddress(ctx.request),
				});
				ctx.set.status = 202;
				return respond(voiceTranscriptionJobSchema, job);
			}),
		)
		.put("/evidences/:id/voice-transcript", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				const { id } = parseInput(idParams, ctx.params);
				const query = parseInput(
					orgIdQuery,
					normalizeQuery(ctx.request.url, new Set()),
				);
				const { evidence, canEdit } = await resolveEvidenceForActor({
					db,
					evidenceId: id,
					requestedOrgId: query.orgId,
					activeOrgId: who.orgId,
					userId: who.userId,
				});
				if (!canEdit) {
					throw forbidden(
						"FORBIDDEN",
						"You need edit permission on this recording to save a new transcript.",
					);
				}
				const body = parseInput(
					saveBrowserVoiceTranscriptRequestSchema,
					ctx.body,
				);
				const saved = await saveBrowserVoiceTranscript({
					db,
					storageRegistry: ctx.storageRegistry,
					orgId: evidence.orgId,
					evidenceId: evidence.id,
					request: body,
				});
				await recordOrganizationActivity(db, {
					organizationId: evidence.orgId,
					actorUserId: who.userId,
					action: "evidence.voice_transcript_updated",
					entity: evidenceActivityEntity(evidence.id),
					message: `Saved on-device transcript (${saved.model}, ${saved.lineCount} lines)`,
					metadata: {
						source: saved.source,
						model: saved.model,
						lineCount: saved.lineCount,
					},
					ipAddress: getRequestIpAddress(ctx.request),
				});
				return respond(saveBrowserVoiceTranscriptResponseSchema, saved);
			}),
		);
