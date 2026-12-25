import { describe, expect, it } from "bun:test";
import {
	archiveActionPayloadSchema,
	archiveVoiceSchema,
	networkEventSchema,
	safeParseSessionArchiveJson,
} from "@jittle-lamp/shared";

import { createApp } from "../src/app";
import { buildAgentGuide } from "../src/services/agent-guide";
import { isAiUserRouteAllowed } from "../src/services/ai-user-access";
import { findRecordingGaps } from "../src/services/recording-context";
import { createTestEnv } from "./test-utils";

const guide = buildAgentGuide("https://api.example.test");

// "GET /evidences/{evidenceId}/tags" as written in the guide, without its query string.
const documentedRoutes = [
	...guide.matchAll(/`(GET|POST|PATCH) (\/[^\s`?]+)/g),
].map(([, method = "", path = ""]) => ({ method, path }));

const withoutParamNames = (path: string): string =>
	path.replaceAll(/\{\w+\}|:\w+/g, ":param");

describe("agent guide", () => {
	it("is served as text with the API address filled in", async () => {
		const { app } = createApp(
			createTestEnv({ JITTLE_LAMP_API_ORIGIN: "https://api.example.test" }),
		);
		const response = await app.handle(new Request("http://localhost/llms.txt"));
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/plain");
		expect(await response.text()).toBe(guide);
		expect(guide).toContain("https://api.example.test/ai/evidences/");
		expect(guide).not.toContain("{{");
	});

	it("only documents routes that exist", () => {
		const { app } = createApp(createTestEnv({}));
		const served = new Set(
			app.routes.map(
				(route) => `${route.method} ${withoutParamNames(route.path)}`,
			),
		);
		expect(documentedRoutes.length).toBeGreaterThanOrEqual(7);
		for (const { method, path } of documentedRoutes) {
			expect(served).toContain(`${method} ${withoutParamNames(path)}`);
		}
	});

	it("only documents writes an AI token with MCP access can make", () => {
		const accountRoutes = documentedRoutes.filter(
			(route) => !route.path.startsWith("/ai/"),
		);
		for (const { method, path } of accountRoutes) {
			const example = path.replaceAll(/\{\w+\}/g, "id-1");
			expect(isAiUserRouteAllowed(method, example)).toBe(true);
		}
	});

	it("shows an example recording that is valid and has no gaps", () => {
		const example = /```json\n([\s\S]+?)\n```/.exec(guide)?.[1] ?? "";
		const parsed = safeParseSessionArchiveJson(
			new TextEncoder().encode(example),
		);
		if (!parsed.success) throw parsed.error;
		expect(findRecordingGaps(parsed.data)).toEqual([]);
	});

	it("shows a voice an upload accepts", () => {
		const example = /`"voice": (\{.+\})`/.exec(guide)?.[1] ?? "";
		const parsed = archiveVoiceSchema.strict().safeParse(JSON.parse(example));
		expect(parsed.error).toBeUndefined();
		expect(parsed.data?.lines).toHaveLength(1);
	});

	it("shows event payloads an upload accepts", () => {
		const payloads = [...guide.matchAll(/`(\{"kind".+?\})` \|/g)].map(
			([, payload = ""]) => JSON.parse(payload),
		);
		expect(payloads.map(({ kind, type }) => type ?? kind)).toEqual([
			"input",
			"navigation",
			"submit",
			"keyboard",
			"error",
			"network",
		]);
		for (const payload of payloads) {
			const schema =
				payload.kind === "network"
					? networkEventSchema.strict()
					: archiveActionPayloadSchema;
			expect(schema.safeParse(payload).error).toBeUndefined();
		}
	});
});
