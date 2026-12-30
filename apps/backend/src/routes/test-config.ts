import {
	agentNotesSchema,
	createModelAccountRequestSchema,
	modelAccountSchema,
	modelCostReportSchema,
	modelPriceRowSchema,
	modelPriceSchema,
	modelSettingsSchema,
	reorderModelAccountsRequestSchema,
	testCredentialSchema,
	testEnvironmentSchema,
	testMacroSchema,
	testQuerySchema,
	testRunSettingsSchema,
	testTagSchema,
	updateModelAccountRequestSchema,
	updateModelSettingsRequestSchema,
	upsertTestCredentialRequestSchema,
	upsertTestEnvironmentRequestSchema,
	upsertTestMacroRequestSchema,
	upsertTestQueryRequestSchema,
	upsertTestTagRequestSchema,
} from "@jittle-lamp/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import { Elysia } from "elysia";
import { z } from "zod/v4";

import {
	organizationAgentNotes,
	organizationTestTags,
	testCredentials,
	testEnvironments,
	testMacros,
} from "../db/schema";
import {
	conflict,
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
	createModelAccount,
	deleteModelAccount,
	listModelAccounts,
	reorderModelAccounts,
	updateModelAccount,
} from "../services/model-accounts";
import {
	getRequestIpAddress,
	recordOrganizationActivity,
} from "../services/organization-activity";
import type { OutboundPolicy } from "../services/outbound-http";
import { createTestSecrets } from "../services/test-config";
import {
	deleteQuery,
	getQueryRow,
	listQueries,
	saveQuery,
	toQuery,
} from "../services/test-queries";
import { releaseBudgetBlockedRuns } from "../services/test-run-budget";
import { getRunSettings } from "../services/test-runs";
import {
	buildCostReport,
	environmentResponse,
	getCredentialRow,
	getEnvironmentRow,
	getMacroRow,
	getModelSettings,
	listCredentials,
	listEnvironments,
	renderEnvironmentFile,
	resolvePriceTable,
	saveCredential,
	saveEnvironment,
	saveMacro,
	saveModelSettings,
	saveOrganizationModelPrices,
	saveRunSettings,
	tagCountsForOrg,
	toCredential,
	toMacro,
	toTag,
} from "../services/test-settings";

const idParams = z.object({ id: z.string().min(1) });

// Organisation agent notes, prepended to every run's agent instructions (phase 2 unit 2.4).
export const AGENT_NOTES_MAX_BYTES = 16_384;

const isUniqueViolation = (error: unknown) =>
	/UNIQUE constraint failed/i.test(
		String((error as { cause?: unknown })?.cause ?? error),
	);

const toModelSettingsResponse = (
	settings: Awaited<ReturnType<typeof getModelSettings>>,
) =>
	respond(modelSettingsSchema, {
		actModel: settings.actModel,
		judgeModel: settings.judgeModel,
		provider: settings.provider,
		...(settings.judgeProvider
			? { judgeProvider: settings.judgeProvider }
			: {}),
		keyConfigured: settings.keyConfigured,
		keyLast4: settings.keyLast4,
		judgeKeyRequired: settings.judgeKeyRequired,
		judgeKeyConfigured: settings.judgeKeyConfigured,
		judgeKeyLast4: settings.judgeKeyLast4,
		baseUrl: settings.baseUrl,
		missing: settings.missing,
	});

const priceRows = (table: Awaited<ReturnType<typeof resolvePriceTable>>) =>
	z.array(modelPriceRowSchema).parse(
		[...table.prices]
			.sort((a, b) => a.modelId.localeCompare(b.modelId))
			.map((price) => ({
				...price,
				source: table.organizationModelIds.has(price.modelId)
					? "organization"
					: "default",
			})),
	);

export type TestConfigRouteOptions = {
	// SSRF guard for the OpenAI-compatible base URL (services/outbound-http.ts).
	outbound?: OutboundPolicy;
};

export const createTestConfigRoutes = (
	auth: ClerkAuthPlugin,
	options: TestConfigRouteOptions = {},
) =>
	new Elysia({ name: "test-config-routes" })
		.use(auth)
		// --- Environments ---------------------------------------------------------------
		.get("/test-environments", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.use",
					"test_config.manage",
					"test_case.view",
				);
				return {
					items: (await listEnvironments(db, who.orgId)).map((item) =>
						respond(testEnvironmentSchema, item),
					),
				};
			}),
		)
		.post("/test-environments", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(upsertTestEnvironmentRequestSchema, ctx.body);
				const row = await saveEnvironment(db, {
					orgId: who.orgId,
					userId: who.userId,
					request: body,
				});
				ctx.set.status = 201;
				return respond(
					testEnvironmentSchema,
					await environmentResponse(db, row),
				);
			}),
		)
		.get("/test-environments/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.use",
					"test_config.manage",
					"test_case.view",
				);
				const { id } = parseInput(idParams, ctx.params);
				return respond(
					testEnvironmentSchema,
					await environmentResponse(
						db,
						await getEnvironmentRow(db, who.orgId, id),
					),
				);
			}),
		)
		.patch("/test-environments/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const existing = await getEnvironmentRow(db, who.orgId, id);
				const body = parseInput(upsertTestEnvironmentRequestSchema, {
					name: existing.name,
					baseUrl: existing.baseUrl,
					runnerPool: existing.runnerPool,
					variables: JSON.parse(existing.variablesJson) as unknown,
					...(ctx.body as Record<string, unknown> | null),
				});
				const row = await saveEnvironment(db, {
					orgId: who.orgId,
					userId: who.userId,
					id: existing.id,
					request: body,
				});
				return respond(
					testEnvironmentSchema,
					await environmentResponse(db, row),
				);
			}),
		)
		.delete("/test-environments/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const existing = await getEnvironmentRow(db, who.orgId, id);
				await db
					.update(testEnvironments)
					.set({ deletedAt: Date.now(), deletedBy: who.userId })
					.where(eq(testEnvironments.id, existing.id));
				return { id: existing.id, deleted: true };
			}),
		)
		// `jl-e2e env pull`; secrets only with test_config.manage, and every decrypt is logged.
		.get("/test-environments/:id/env-file", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				const query = parseInput(
					z.object({ withSecrets: z.boolean().default(false) }),
					normalizeQuery(ctx.request.url, new Set()),
				);
				if (query.withSecrets) {
					await requireTestPermission(db, who, "test_config.manage");
				} else {
					await requireAnyTestPermission(
						db,
						who,
						"test_config.use",
						"test_config.manage",
					);
				}
				const { id } = parseInput(idParams, ctx.params);
				const environment = await getEnvironmentRow(db, who.orgId, id);
				const content = await renderEnvironmentFile(
					db,
					createTestSecrets({ db, keyProvider: ctx.keyProvider }),
					{
						environment,
						withSecrets: query.withSecrets,
						actorUserId: who.userId,
						ipAddress: getRequestIpAddress(ctx.request),
					},
				);
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.env_file_pulled",
					entity: { type: "test_environment", id: environment.id },
					message: `Pulled the env file of ${environment.name}${query.withSecrets ? " with secrets" : ""}`,
					metadata: { withSecrets: query.withSecrets },
					ipAddress: getRequestIpAddress(ctx.request),
				});
				return { content };
			}),
		)
		// --- Credentials (secret fields are write-only) ----------------------------------
		.get("/test-credentials", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.use",
					"test_config.manage",
				);
				return {
					items: (await listCredentials(db, who.orgId)).map((item) =>
						respond(testCredentialSchema, item),
					),
				};
			}),
		)
		.post("/test-credentials", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(upsertTestCredentialRequestSchema, ctx.body);
				const row = await saveCredential(
					db,
					createTestSecrets({ db, keyProvider: ctx.keyProvider }),
					{ orgId: who.orgId, userId: who.userId, request: body },
				);
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.credential_created",
					entity: { type: "test_credential", id: row.id },
					message: `Created credential profile ${row.profile}`,
				});
				ctx.set.status = 201;
				return respond(testCredentialSchema, toCredential(row));
			}),
		)
		.post("/test-credentials/rotate-key", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				return createTestSecrets({
					db,
					keyProvider: ctx.keyProvider,
				}).rotateDataKey(who.orgId, who.userId);
			}),
		)
		.patch("/test-credentials/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const existing = await getCredentialRow(db, who.orgId, id);
				const current = toCredential(existing);
				const body = parseInput(upsertTestCredentialRequestSchema, {
					profile: current.profile,
					kind: current.kind,
					environmentId: current.environmentId,
					fields: current.fields,
					loginField: current.loginField,
					...(ctx.body as Record<string, unknown> | null),
				});
				const row = await saveCredential(
					db,
					createTestSecrets({ db, keyProvider: ctx.keyProvider }),
					{
						orgId: who.orgId,
						userId: who.userId,
						id: existing.id,
						request: body,
					},
				);
				return respond(testCredentialSchema, toCredential(row));
			}),
		)
		// Rotation replaces every secret field with the values given.
		.post("/test-credentials/:id/rotate", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const existing = await getCredentialRow(db, who.orgId, id);
				const current = toCredential(existing);
				const body = parseInput(
					z.object({
						secretFields: z
							.record(z.string().regex(/^[a-z][a-z0-9_]*$/), z.string().min(1))
							.refine((value) => Object.keys(value).length > 0, {
								message: "at least one secret field",
							}),
					}),
					ctx.body,
				);
				const row = await saveCredential(
					db,
					createTestSecrets({ db, keyProvider: ctx.keyProvider }),
					{
						orgId: who.orgId,
						userId: who.userId,
						id: existing.id,
						replaceSecrets: true,
						request: {
							profile: current.profile,
							kind: current.kind,
							environmentId: current.environmentId,
							fields: current.fields,
							loginField: current.loginField,
							secretFields: body.secretFields,
						},
					},
				);
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.credential_rotated",
					entity: { type: "test_credential", id: row.id },
					message: `Rotated credential profile ${row.profile}`,
				});
				return respond(testCredentialSchema, toCredential(row));
			}),
		)
		.delete("/test-credentials/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const existing = await getCredentialRow(db, who.orgId, id);
				await db
					.update(testCredentials)
					.set({
						deletedAt: Date.now(),
						deletedBy: who.userId,
						secretFieldsEnc: null,
						secretFieldNamesJson: "[]",
					})
					.where(eq(testCredentials.id, existing.id));
				return { id: existing.id, deleted: true };
			}),
		)
		// --- Saved queries (roadmap 2026-10-13 §5.2 tier 3) -----------------------------------
		.get("/test-queries", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.use",
					"test_config.manage",
				);
				const query = parseInput(
					z.object({ credentialId: z.string().min(1).optional() }),
					normalizeQuery(ctx.request.url, new Set()),
				);
				return {
					items: (
						await listQueries(db, who.orgId, {
							credentialId: query.credentialId,
						})
					).map((item) => respond(testQuerySchema, item)),
				};
			}),
		)
		.post("/test-queries", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(upsertTestQueryRequestSchema, ctx.body);
				const saved = await saveQuery(db, {
					orgId: who.orgId,
					userId: who.userId,
					request: body,
				});
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.query_created",
					entity: { type: "test_query", id: saved.row.id },
					message: `Saved query ${saved.row.name} for ${saved.profile}`,
				});
				ctx.set.status = 201;
				return respond(testQuerySchema, toQuery(saved.row, saved.profile));
			}),
		)
		.patch("/test-queries/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const existing = await getQueryRow(db, who.orgId, id);
				const current = toQuery(existing, "");
				const body = parseInput(upsertTestQueryRequestSchema, {
					credentialId: current.credentialId,
					name: current.name,
					sqlText: current.sqlText,
					params: current.params,
					...(ctx.body as Record<string, unknown> | null),
				});
				const saved = await saveQuery(db, {
					orgId: who.orgId,
					userId: who.userId,
					id: existing.id,
					request: body,
				});
				return respond(testQuerySchema, toQuery(saved.row, saved.profile));
			}),
		)
		.delete("/test-queries/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				await deleteQuery(db, { orgId: who.orgId, userId: who.userId, id });
				return { id, deleted: true };
			}),
		)
		// --- Macros ------------------------------------------------------------------------
		.get("/test-macros", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_case.view",
					"test_config.use",
				);
				const rows = await db.query.testMacros.findMany({
					where: and(
						eq(testMacros.orgId, who.orgId),
						isNull(testMacros.deletedAt),
					),
					orderBy: asc(testMacros.name),
				});
				return {
					items: rows.map((row) => respond(testMacroSchema, toMacro(row))),
				};
			}),
		)
		.post("/test-macros", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(upsertTestMacroRequestSchema, ctx.body);
				// An agent's macro is a proposal: it stays draft until a person approves it, even when
				// the request asks for active (design.md §13).
				const row = await saveMacro(db, {
					orgId: who.orgId,
					userId: who.userId,
					request: who.kind === "ai" ? { ...body, status: "draft" } : body,
					defaultStatus: who.kind === "ai" ? "draft" : "active",
				});
				ctx.set.status = 201;
				return respond(testMacroSchema, toMacro(row));
			}),
		)
		.patch("/test-macros/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const existing = toMacro(await getMacroRow(db, who.orgId, id));
				const body = parseInput(upsertTestMacroRequestSchema, {
					name: existing.name,
					params: existing.params,
					transcript: existing.transcript,
					...(ctx.body as Record<string, unknown> | null),
				});
				const row = await saveMacro(db, {
					orgId: who.orgId,
					userId: who.userId,
					id,
					request: body,
					defaultStatus: "active",
				});
				return respond(testMacroSchema, toMacro(row));
			}),
		)
		.delete("/test-macros/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const existing = await getMacroRow(db, who.orgId, id);
				await db
					.update(testMacros)
					.set({ deletedAt: Date.now() })
					.where(eq(testMacros.id, existing.id));
				return { id: existing.id, deleted: true };
			}),
		)
		// --- Tags --------------------------------------------------------------------------
		.get("/test-tags", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_case.view");
				const rows = await db.query.organizationTestTags.findMany({
					where: eq(organizationTestTags.orgId, who.orgId),
					orderBy: [
						asc(organizationTestTags.namespace),
						asc(organizationTestTags.name),
					],
				});
				const counts = await tagCountsForOrg(db, who.orgId);
				return {
					items: rows.map((row) => respond(testTagSchema, toTag(row, counts))),
				};
			}),
		)
		.post("/test-tags", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(upsertTestTagRequestSchema, ctx.body);
				try {
					const [row] = await db
						.insert(organizationTestTags)
						.values({
							orgId: who.orgId,
							namespace: body.namespace,
							name: body.name,
							color: body.color,
							description: body.description ?? null,
						})
						.returning();
					if (!row) throw new Error("Failed to create tag");
					ctx.set.status = 201;
					return respond(
						testTagSchema,
						toTag(row, await tagCountsForOrg(db, who.orgId)),
					);
				} catch (error) {
					if (isUniqueViolation(error)) {
						throw conflict("TEST_TAG_EXISTS", "This tag already exists");
					}
					throw error;
				}
			}),
		)
		.patch("/test-tags/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const existing = await db.query.organizationTestTags.findFirst({
					where: and(
						eq(organizationTestTags.id, id),
						eq(organizationTestTags.orgId, who.orgId),
					),
				});
				if (!existing) throw notFound("TEST_TAG_NOT_FOUND", "Tag not found");
				const body = parseInput(upsertTestTagRequestSchema, {
					namespace: existing.namespace,
					name: existing.name,
					color: existing.color,
					description: existing.description,
					...(ctx.body as Record<string, unknown> | null),
				});
				const [row] = await db
					.update(organizationTestTags)
					.set({
						namespace: body.namespace,
						name: body.name,
						color: body.color,
						description: body.description ?? null,
						updatedAt: Date.now(),
					})
					.where(eq(organizationTestTags.id, existing.id))
					.returning();
				return respond(
					testTagSchema,
					toTag(row ?? existing, await tagCountsForOrg(db, who.orgId)),
				);
			}),
		)
		.delete("/test-tags/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const removed = await db
					.delete(organizationTestTags)
					.where(
						and(
							eq(organizationTestTags.id, id),
							eq(organizationTestTags.orgId, who.orgId),
						),
					)
					.returning({ id: organizationTestTags.id });
				if (removed.length === 0) {
					throw notFound("TEST_TAG_NOT_FOUND", "Tag not found");
				}
				return { id, deleted: true };
			}),
		)
		// --- Run settings, model settings, cost report, agent notes -----------------------
		.get("/test-run-settings", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.use",
					"test_config.manage",
				);
				return respond(
					testRunSettingsSchema,
					await getRunSettings(db, who.orgId),
				);
			}),
		)
		.put("/test-run-settings", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(testRunSettingsSchema, ctx.body);
				await saveRunSettings(db, who.orgId, who.userId, body);
				// A raised or removed daily budget frees the runs waiting on it at once.
				await releaseBudgetBlockedRuns(db, { orgId: who.orgId });
				return respond(
					testRunSettingsSchema,
					await getRunSettings(db, who.orgId),
				);
			}),
		)
		.get("/test-model-settings", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.use",
					"test_config.manage",
				);
				return toModelSettingsResponse(await getModelSettings(db, who.orgId));
			}),
		)
		.put("/test-model-settings", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(updateModelSettingsRequestSchema, ctx.body);
				const changed = await saveModelSettings(
					db,
					createTestSecrets({ db, keyProvider: ctx.keyProvider }),
					{
						orgId: who.orgId,
						userId: who.userId,
						request: body,
						...(options.outbound ? { outbound: options.outbound } : {}),
					},
				);
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.model_settings_updated",
					entity: { type: "organization_model_settings", id: who.orgId },
					message: `Set the test models to ${body.actModel} and ${body.judgeModel}`,
					metadata: {
						keyChanged: changed.keyChanged,
						judgeKeyChanged: changed.judgeKeyChanged,
						baseUrlChanged: body.baseUrl !== undefined,
					},
				});
				return toModelSettingsResponse(await getModelSettings(db, who.orgId));
			}),
		)
		.get("/test-model-accounts", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.use",
					"test_config.manage",
				);
				return respond(
					z.array(modelAccountSchema),
					await listModelAccounts(db, who.orgId),
				);
			}),
		)
		.post("/test-model-accounts", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(createModelAccountRequestSchema, ctx.body);
				const account = await createModelAccount(
					db,
					createTestSecrets({ db, keyProvider: ctx.keyProvider }),
					{
						orgId: who.orgId,
						userId: who.userId,
						request: body,
						...(options.outbound ? { outbound: options.outbound } : {}),
					},
				);
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.model_account_created",
					entity: { type: "organization_model_account", id: account.id },
					message: `Added the ${account.provider} model account ${account.label}`,
					metadata: {
						provider: account.provider,
						keyConfigured: account.keyConfigured,
					},
				});
				await releaseBudgetBlockedRuns(db, { orgId: who.orgId });
				if (account.provider === "openai") {
					ctx.voiceTranscriber?.invalidateModelsCache(who.orgId);
				}
				ctx.set.status = 201;
				return respond(modelAccountSchema, account);
			}),
		)
		// Before /:id so "order" is not read as an account id.
		.put("/test-model-accounts/order", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(reorderModelAccountsRequestSchema, ctx.body);
				await reorderModelAccounts(db, {
					orgId: who.orgId,
					userId: who.userId,
					provider: body.provider,
					ids: body.ids,
				});
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.model_accounts_reordered",
					entity: { type: "organization_model_settings", id: who.orgId },
					message: `Reordered the ${body.provider} model accounts`,
					metadata: { provider: body.provider, ids: body.ids },
				});
				if (body.provider === "openai") {
					ctx.voiceTranscriber?.invalidateModelsCache(who.orgId);
				}
				return respond(
					z.array(modelAccountSchema),
					await listModelAccounts(db, who.orgId),
				);
			}),
		)
		.patch("/test-model-accounts/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const body = parseInput(updateModelAccountRequestSchema, ctx.body);
				const { account, keyChanged } = await updateModelAccount(
					db,
					createTestSecrets({ db, keyProvider: ctx.keyProvider }),
					{
						orgId: who.orgId,
						userId: who.userId,
						id,
						request: body,
						...(options.outbound ? { outbound: options.outbound } : {}),
					},
				);
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.model_account_updated",
					entity: { type: "organization_model_account", id: account.id },
					message: `Updated the ${account.provider} model account ${account.label}`,
					metadata: {
						keyChanged,
						fields: Object.keys(body).filter((key) => key !== "apiKey"),
					},
				});
				await releaseBudgetBlockedRuns(db, { orgId: who.orgId });
				if (account.provider === "openai") {
					ctx.voiceTranscriber?.invalidateModelsCache(who.orgId);
				}
				return respond(modelAccountSchema, account);
			}),
		)
		.delete("/test-model-accounts/:id", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const { id } = parseInput(idParams, ctx.params);
				const row = await deleteModelAccount(db, {
					orgId: who.orgId,
					userId: who.userId,
					id,
				});
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.model_account_deleted",
					entity: { type: "organization_model_account", id: row.id },
					message: `Deleted the ${row.provider} model account ${row.label}`,
					metadata: { provider: row.provider },
				});
				// Deleting the only over-budget account can leave the runner to report a missing key.
				await releaseBudgetBlockedRuns(db, { orgId: who.orgId });
				if (row.provider === "openai") {
					ctx.voiceTranscriber?.invalidateModelsCache(who.orgId);
				}
				return { id: row.id, deleted: true };
			}),
		)
		.get("/test-model-costs", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.manage",
					"test_run.view",
				);
				const now = Date.now();
				const query = parseInput(
					z.object({
						from: z
							.number()
							.int()
							.nonnegative()
							.default(now - 30 * 86_400_000),
						to: z.number().int().nonnegative().default(now),
					}),
					normalizeQuery(ctx.request.url, new Set()),
				);
				return respond(
					modelCostReportSchema,
					await buildCostReport(db, who.orgId, query),
				);
			}),
		)
		// Price table used for run cost: global defaults with organisation overrides.
		.get("/model-prices", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireAnyTestPermission(
					db,
					who,
					"test_config.manage",
					"test_config.use",
				);
				return priceRows(await resolvePriceTable(db, who.orgId));
			}),
		)
		.put("/model-prices", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const prices = parseInput(z.array(modelPriceSchema).max(500), ctx.body);
				await saveOrganizationModelPrices(db, who.orgId, prices);
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.model_prices_updated",
					entity: { type: "test_model_prices", id: who.orgId },
					message: `Set ${prices.length} model price override(s)`,
				});
				return priceRows(await resolvePriceTable(db, who.orgId));
			}),
		)
		.get("/test-agent-notes", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_case.view");
				const row = await db.query.organizationAgentNotes.findFirst({
					where: eq(organizationAgentNotes.orgId, who.orgId),
				});
				return respond(agentNotesSchema, {
					notes: row?.notes ?? "",
					updatedBy: row?.updatedBy ?? null,
					updatedAt: row?.updatedAt ?? null,
				});
			}),
		)
		.put("/test-agent-notes", (ctx) =>
			handleTestRoute(ctx, async () => {
				const db = requireDb(ctx.db);
				const who = await resolveTestActor(ctx);
				await requireTestPermission(db, who, "test_config.manage");
				const body = parseInput(
					z.object({
						notes: z
							.string()
							.refine(
								(value) =>
									new TextEncoder().encode(value).byteLength <=
									AGENT_NOTES_MAX_BYTES,
								{ message: "Agent notes must be 16 KB or smaller" },
							),
					}),
					ctx.body,
				);
				const previous = await db.query.organizationAgentNotes.findFirst({
					where: eq(organizationAgentNotes.orgId, who.orgId),
					columns: { notes: true },
				});
				const now = Date.now();
				await db
					.insert(organizationAgentNotes)
					.values({
						orgId: who.orgId,
						notes: body.notes,
						updatedBy: who.userId,
						updatedAt: now,
					})
					.onConflictDoUpdate({
						target: organizationAgentNotes.orgId,
						set: { notes: body.notes, updatedBy: who.userId, updatedAt: now },
					});
				await recordOrganizationActivity(db, {
					organizationId: who.orgId,
					actorUserId: who.userId,
					action: "test_config.agent_notes_updated",
					entity: { type: "organization_agent_notes", id: who.orgId },
					message: "Updated the agent notes",
					metadata: {
						previousLength: previous?.notes.length ?? 0,
						length: body.notes.length,
					},
					ipAddress: getRequestIpAddress(ctx.request),
				});
				return respond(agentNotesSchema, {
					notes: body.notes,
					updatedBy: who.userId,
					updatedAt: now,
				});
			}),
		);
