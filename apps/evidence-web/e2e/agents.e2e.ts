import { writeFileSync } from "node:fs";

import { Agent } from "./support/agent";
import { clock, momentsOf, sampleArchive, zipRecording } from "./support/evidence";
import { expect, readClipboard, test } from "./support/fixtures";
import { RECORDED } from "./support/record-class-app";
import { Viewer } from "./support/viewer";

test("an agent that was only given an evidence link learns to record evidence a person can review", async ({ page, account, stack, addRecording }) => {
  const seen = await addRecording();
  const html = await (await fetch(`${stack.webOrigin}${seen.path}`)).text();
  const guidePath = /<link rel="alternate" type="text\/plain" href="([^"]+)"/.exec(html)?.[1];
  const agent = await Agent.readGuide(new URL(guidePath ?? "", stack.webOrigin).href, await account.createAiToken("mcp"));

  const example = await agent.upload(agent.exampleArchive(), account.orgId);
  expect(example.gaps).toEqual([]);
  const recorded = await agent.upload(sampleArchive({ name: "Recorded by an agent" }), account.orgId);
  expect(recorded.gaps).toEqual([]);

  const context = await agent.ask("GET", `/ai/evidences/${recorded.evidence.id}/debug`);
  const viewer = await Viewer.open(page, context.evidence.url);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Recorded by an agent");
  await expect(page.getByLabel("Show one test step").getByRole("option")).toHaveText(["All steps", /Save a class without a capacity \(failed\)/, /Save the class with a capacity/]);
  await expect(viewer.row("POST /classes")).toContainText("500");
  await page.keyboard.press("Space");
  await expect.poll(() => viewer.time()).toBeGreaterThan(0.5);
});

test("what an agent finds is marked where the next person looks", async ({ page, account, agent, addRecording }) => {
  const recording = await addRecording();
  await addRecording({ name: "Another recording" });
  const [bug, earlier] = [await account.createTag("Bug"), await account.createTag("Classes")];
  await account.call("PATCH", `/evidences/${recording.id}/tags`, { tagIds: [earlier] });

  // Read: the outline names the problem, its event explains it.
  const context = await agent.ask("GET", `/ai/evidences/${recording.id}/debug`);
  expect(context.recording.problems.map((problem: { eventId: string }) => problem.eventId)).toEqual([RECORDED.failedSave, RECORDED.failedSaveLog]);
  const problem = context.recording.problems[1];
  const { event } = await agent.ask("GET", `/ai/evidences/${recording.id}/events/${context.recording.problems[0].eventId}`);
  expect(event.payload.request.body.value).toBe('{"name":"Tulip"}');
  expect(event.payload.response.body.value).toContain("CAPACITY_MISSING");
  // Compare with the request that worked, found by step.
  const worked = await agent.ask("GET", `/ai/evidences/${recording.id}/events?section=network&stepId=${RECORDED.stepWithCapacity}`);
  expect(worked.events).toMatchObject([{ id: RECORDED.savedClass, status: 201 }]);

  // Mark: a marker, a note and a label next to the one that is already there.
  await agent.ask("POST", `/evidences/${recording.id}/comments`, { body: `${problem.time} Save fails: the request has no capacity (event ${problem.eventId}).` });
  await agent.ask("POST", `/evidences/${recording.id}/comments`, { body: "Verdict: the form lets people save without a capacity. Not proven: whether editing has the same problem." });
  const { tags } = await agent.ask("GET", `/evidences/tags?orgId=${context.organization.id}`);
  const label = tags.find((tag: { name: string }) => tag.name === "Bug");
  await agent.ask("PATCH", `/evidences/${recording.id}/tags`, { tagIds: [...context.tags.map((tag: { id: string }) => tag.id), label.id] });
  expect(label.id).toBe(bug);

  // A person finds it by its label, sees the marker on the timeline and lands on the moment.
  await page.goto("/evidence");
  await expect(page.locator("[data-recording]")).toHaveCount(2);
  await page.getByLabel("Search recordings").fill("bug");
  await page.getByRole("button", { name: "Bug", exact: true }).click();
  await expect(page.locator("[data-recording]")).toHaveCount(1);
  await expect(page.getByText("Classes", { exact: true }).first()).toBeVisible();
  await page.locator("[data-recording]").click();
  const viewer = new Viewer(page);
  await viewer.ready();
  await page.getByRole("button", { name: `Go to comment at ${problem.time}` }).click();
  await viewer.expectTime(momentsOf(recording.archive).saving);
  await viewer.expectShows("saving");
  await page.getByRole("tab", { name: /Comments/ }).click();
  await expect(page.locator(".jl-vm-comment")).toHaveCount(2);
  await expect(page.getByText(/^Verdict: the form lets people save/)).toBeVisible();
  await page.keyboard.press("Home");
  await page.getByRole("button", { name: `Go to ${problem.time}`, exact: true }).click();
  await viewer.expectTime(momentsOf(recording.archive).saving);

  // The next agent starts from all of it.
  const next = await agent.ask("GET", `/ai/evidences/${recording.id}/debug`);
  expect(next.comments.map((comment: { offsetMs: number | null }) => comment.offsetMs)).toEqual([momentsOf(recording.archive).saving * 1000, null]);
  expect(next.tags.map((tag: { name: string }) => tag.name)).toEqual(["Bug", "Classes"]);
});

test("an agent with the MCP server records, investigates and marks without calling the API itself", async ({ page, account, mcp }, testInfo) => {
  await account.createTag("Bug");
  const zipPath = testInfo.outputPath("recording.zip");
  writeFileSync(zipPath, zipRecording(sampleArchive({ name: "Recorded over MCP" })));
  const uploaded = await mcp.use("upload_evidence_zip", { zipPath, orgId: account.orgId, title: "Recorded over MCP" });
  const evidenceId = uploaded.evidence.id;
  expect(uploaded.gaps).toEqual([]);

  const { recording } = await mcp.use("get_evidence_debug", { evidenceId });
  const [problem] = recording.problems;
  const { events } = await mcp.use("find_evidence_events", { evidenceId, section: "network", q: "capacity_missing" });
  expect(events.map((event: { id: string }) => event.id)).toEqual([problem.eventId]);
  const { event } = await mcp.use("get_evidence_event", { evidenceId, eventId: problem.eventId });
  expect(event.payload.response.body.value).toContain("capacity is required");

  await mcp.use("create_evidence_comment", { evidenceId, body: `${problem.time} The request has no capacity.` });
  const { tags } = await mcp.use("list_evidence_tags", { orgId: account.orgId });
  await mcp.use("set_evidence_tags", { evidenceId, tagIds: [tags[0].id] });

  await Viewer.open(page, `/evidence/${evidenceId}`);
  await expect(page.getByRole("button", { name: `Go to comment at ${problem.time}` })).toBeVisible();
  await page.goto("/evidence");
  await expect(page.locator("[data-recording]").filter({ hasText: "Recorded over MCP" })).toBeVisible();
  await expect(page.getByText("Bug", { exact: true }).first()).toBeVisible();
});

test("a comment that cannot be sent is kept, and can be sent again", async ({ page, addRecording }) => {
  const recording = await addRecording();
  const viewer = await Viewer.open(page, recording.path);
  await page.route("**/comments", (route) => route.abort());
  await page.keyboard.press("c");
  await page.keyboard.type("Typed on a train");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tabpanel").getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Leave a comment")).toHaveValue("Typed on a train");

  await page.unroute("**/comments");
  await page.getByRole("button", { name: "Send comment" }).click();
  await expect(page.locator(".jl-vm-comment")).toHaveCount(1);
  await expect(page.getByLabel("Leave a comment")).toHaveValue("");
  await expect(viewer.rows).toHaveCount(0);
});

test("a comment a person leaves on the video reaches an agent with its moment", async ({ page, agent, addRecording }) => {
  const recording = await addRecording();
  const { failed } = momentsOf(recording.archive);
  const viewer = await Viewer.open(page, `${recording.path}?t=${failed}`);
  await viewer.expectShows("failed");

  await page.keyboard.press("c");
  await page.keyboard.type("Is this the old build?");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: `Go to comment at ${clock(failed)}` })).toBeVisible();
  await page.getByRole("button", { name: `Link the comment to ${clock(failed)}` }).click();
  await page.getByLabel("Leave a comment").fill("Same on staging.");
  await page.getByRole("button", { name: "Send comment" }).click();
  await expect(page.locator(".jl-vm-comment")).toHaveCount(2);

  const { comments } = await agent.ask("GET", `/ai/evidences/${recording.id}/debug`);
  expect(comments).toMatchObject([
    { body: `${clock(failed)} Is this the old build?`, offsetMs: failed * 1000 },
    { body: "Same on staging.", offsetMs: null }
  ]);
});

test("the copied prompt is all an agent needs to read a recording, and lets it change nothing", async ({ page, addRecording }) => {
  const recording = await addRecording();
  const viewer = await Viewer.open(page, recording.path);
  await viewer.copy("Prompt for an AI assistant");
  await expect(page.getByText("LLM prompt copied")).toBeVisible();

  const prompt = await readClipboard(page);
  const guideUrl = /https?:\/\/\S+\/llms\.txt/.exec(prompt)?.[0] ?? "";
  const token = /Authorization: Bearer (\S+)/.exec(prompt)?.[1] ?? "";
  const startUrl = /Start with: GET (\S+)/.exec(prompt)?.[1] ?? "";
  const agent = await Agent.readGuide(guideUrl, token);
  const response = await fetch(startUrl, { headers: { authorization: `Bearer ${token}` } });
  const context = (await response.json()) as { evidence: { id: string }; access: { canAnnotate: boolean }; recording: { problems: unknown[] } };
  expect(context.evidence.id).toBe(recording.id);
  expect(context.recording.problems).toHaveLength(2);
  expect(prompt).toContain(new URL(recording.path, page.url()).href);

  expect(context.access.canAnnotate).toBe(false);
  expect((await agent.request("POST", `/evidences/${recording.id}/comments`, { body: "0:01 Should not land" })).status).toBe(403);
  expect((await agent.request("PATCH", `/evidences/${recording.id}/tags`, { tagIds: [] })).status).toBe(403);
});

test("an AI token made in settings works until it is revoked there", async ({ page, stack, addRecording }) => {
  const recording = await addRecording();
  await page.goto("/settings/ai-tokens");
  await page.getByLabel("AI token access").click();
  await page.getByRole("option", { name: "MCP, act as your account" }).click();
  await page.getByLabel("Label", { exact: true }).fill("Triage agent");
  await page.getByRole("button", { name: "Create token" }).click();
  await page.getByRole("button", { name: "Copy token" }).first().click();
  const agent = await Agent.readGuide(`${stack.webOrigin}/llms.txt`, await readClipboard(page));

  const context = await agent.ask("GET", `/ai/evidences/${recording.id}/debug`);
  expect(context.access).toMatchObject({ canAnnotate: true });
  await agent.ask("POST", `/evidences/${recording.id}/comments`, { body: "Seen." });

  await page.getByRole("button", { name: "Revoke" }).first().click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: /Revoke/ }).click();
  await expect(page.getByText("AI token revoked")).toBeVisible();
  expect((await agent.request("GET", `/ai/evidences/${recording.id}/debug`)).status).toBe(401);
  expect((await agent.request("POST", `/evidences/${recording.id}/comments`, { body: "Too late." })).status).toBe(401);
});

test("a request that never got an answer is a problem in the recording, not a gap", async ({ account, agent }) => {
  const complete = sampleArchive({ name: "Lost connection" });
  const [load] = complete.sections.network;
  const { status, response, ...sent } = load!.payload;
  const lost = { ...load!, id: "lost-request", payload: { ...sent, failureText: "net::ERR_CONNECTION_RESET" } };
  const uploaded = await agent.upload({ ...complete, sections: { ...complete.sections, network: [...complete.sections.network, lost] } }, account.orgId);
  expect(uploaded.gaps).toEqual([]);

  const { recording } = await agent.ask("GET", `/ai/evidences/${uploaded.evidence.id}/debug`);
  expect(recording.problems).toContainEqual(expect.objectContaining({ eventId: "lost-request", title: expect.stringContaining("ERR_CONNECTION_RESET") }));
});

test("an incomplete recording says what is missing, to its recorder and to the next reader", async ({ page, account, agent }) => {
  const complete = sampleArchive({ name: "Only a video and one request", annotations: [], notes: [] });
  const [load] = complete.sections.network;
  const bodiless = { ...load!, payload: { ...load!.payload, response: { headers: [] } } };
  const uploaded = await agent.upload({ ...complete, sections: { actions: [], console: [], network: [bodiless] } }, account.orgId);

  const codes = uploaded.gaps.map((gap: { code: string }) => gap.code);
  expect(codes).toEqual(["no_steps", "no_notes", "no_actions", "no_console", "missing_response_bodies"]);
  const context = await agent.ask("GET", `/ai/evidences/${uploaded.evidence.id}/debug`);
  expect(context.recording.gaps).toEqual(uploaded.gaps);
  // It is still kept, and a person can still watch it.
  const viewer = await Viewer.open(page, `/evidence/${uploaded.evidence.id}`);
  await expect(viewer.rows).toHaveCount(1);
});
