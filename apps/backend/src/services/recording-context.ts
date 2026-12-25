import {
	buildTimeline,
	deriveProblems,
	filterTimelineByStep,
	formatRowTime,
	getStepAnnotations,
	requestSearchText,
	type SessionArchive,
	type TimelineItem,
	type TimelineSection,
	timelineSeverity,
} from "@jittle-lamp/shared";

// What an agent reads from a recording: an outline to start from, then single events. Times use the
// viewer's clock, so "0:26" here is 0:26 on the video and in a comment.

const MAX_LABEL_LENGTH = 300;
const MAX_OUTLINE_ROWS = 200;
// Automation uploads keep bodies of any size; one of them would fill an agent's context.
const MAX_BODY_CHARACTERS = 64 * 1024;
const STEP_TAG_PREFIX = "step:";

export type RecordingGap = { code: string; message: string };

export type EventFilter = {
	section: TimelineSection | null;
	stepId: string | null;
	query: string;
	problemsOnly: boolean;
	fromMs: number | null;
	toMs: number | null;
};

type NetworkEntry = SessionArchive["sections"]["network"][number];
type RequestBody = NetworkEntry["payload"]["request"]["body"];

const isApiCall = (entry: NetworkEntry): boolean =>
	entry.subtype === "xhr" || entry.subtype === "fetch";

// Without a status no answer ever arrived, so there is no body to ask for.
const wasAnswered = ({ payload }: NetworkEntry): boolean =>
	payload.status !== undefined;

const lacksResponseBody = ({ payload }: NetworkEntry): boolean => {
	// These answers have no body to capture.
	if (payload.status === 204 || payload.status === 304) return false;
	if (payload.method === "HEAD" || payload.method === "OPTIONS") return false;
	const body = payload.response?.body;
	return !body?.value && body?.byteLength !== 0;
};

/** What the recording does not say, so a reader does not guess and a recorder can add it. */
export const findRecordingGaps = (archive: SessionArchive): RecordingGap[] => {
	const gaps: RecordingGap[] = [];
	const steps = getStepAnnotations(archive);
	const { actions, console: logs, network } = archive.sections;

	if (steps.length === 0) {
		gaps.push({
			code: "no_steps",
			message:
				"No steps: nothing says what was tried, what was expected or what was seen.",
		});
	}
	const silentFailures = steps.filter(
		(step) =>
			(step.status === "failed" || step.status === "blocked") && !step.detail,
	);
	if (silentFailures.length > 0) {
		gaps.push({
			code: "unexplained_failures",
			message: `${silentFailures.length} failed or blocked steps have no detail saying what was seen.`,
		});
	}
	if (archive.notes.length === 0) {
		gaps.push({
			code: "no_notes",
			message:
				"No notes: the environment, build, role and starting data are not stated.",
		});
	}
	if (!actions.some((entry) => entry.payload.kind === "interaction")) {
		gaps.push({
			code: "no_actions",
			message: "No clicks, typing or page changes were recorded.",
		});
	}
	if (logs.length === 0) {
		gaps.push({
			code: "no_console",
			message:
				"No console output was recorded. That does not prove there were no errors.",
		});
	}
	if (network.length === 0) {
		gaps.push({ code: "no_requests", message: "No requests were recorded." });
	}
	const answeredCalls = network.filter(isApiCall).filter(wasAnswered);
	const bodiless = answeredCalls.filter(lacksResponseBody);
	if (bodiless.length > 0) {
		gaps.push({
			code: "missing_response_bodies",
			message: `${bodiless.length} of ${answeredCalls.length} answered API calls have no response body.`,
		});
	}
	return gaps;
};

const toMoment = (offsetMs: number) => ({
	time: formatRowTime(offsetMs),
	offsetMs,
});

/** Where the recording was made and, for a test run, which run it shows. */
const describeTestRun = ({ recorder }: SessionArchive) => {
	if (recorder.kind !== "e2e-runner" || !recorder.testRun) return null;
	const { environment, testCaseKey, testCaseId, runId } = recorder.testRun;
	return {
		environment: environment ?? null,
		testCaseKey: testCaseKey ?? null,
		testCaseId: testCaseId ?? null,
		runId: runId ?? null,
	};
};

/** What was said while recording, or null when nobody spoke. */
const describeVoice = ({ voice }: SessionArchive) => {
	if (!voice) return null;
	return {
		language: voice.language,
		durationMs: voice.durationMs,
		lines: voice.lines.slice(0, MAX_OUTLINE_ROWS).map((line) => ({
			eventId: line.id,
			...toMoment(line.startMs),
			text: line.text,
		})),
	};
};

export const outlineRecording = (archive: SessionArchive) => {
	const problems = deriveProblems(buildTimeline(archive));
	const { actions, console: logs, network } = archive.sections;
	return {
		page: { url: archive.page.url, title: archive.page.title },
		recorder: archive.recorder.kind,
		testRun: describeTestRun(archive),
		startedAt: archive.createdAt,
		durationMs: archive.summary.videoDurationMs,
		counts: {
			actions: actions.filter((entry) => entry.payload.kind === "interaction")
				.length,
			requests: network.length,
			console: logs.length,
			problems: problems.length,
		},
		steps: getStepAnnotations(archive)
			.slice(0, MAX_OUTLINE_ROWS)
			.map((step) => ({
				stepId: step.stepId,
				ordinal: step.ordinal,
				label: step.label,
				checkpoint: step.checkpointLabel,
				status: step.status,
				...toMoment(step.videoOffsetMs),
				detail: step.detail,
			})),
		problems: problems.slice(0, MAX_OUTLINE_ROWS).map((problem) => ({
			eventId: problem.id,
			...toMoment(problem.offsetMs),
			severity: problem.severity,
			source: problem.source,
			title: problem.title.slice(0, MAX_LABEL_LENGTH),
			cause: problem.cause,
		})),
		notes: archive.notes,
		voice: describeVoice(archive),
		gaps: findRecordingGaps(archive),
	};
};

const describeEvent = (item: TimelineItem) => {
	const request = item.payload.kind === "network" ? item.payload : null;
	const stepTag = item.tags?.find((tag) => tag.startsWith(STEP_TAG_PREFIX));
	return {
		id: item.id,
		...toMoment(item.offsetMs),
		section: item.section,
		kind: item.kind,
		label: item.label.slice(0, MAX_LABEL_LENGTH),
		severity: timelineSeverity(item),
		stepId: stepTag?.slice(STEP_TAG_PREFIX.length) ?? null,
		status: request?.status ?? null,
		durationMs: request?.durationMs ?? null,
	};
};

const searchTextOf = (item: TimelineItem): string => {
	if (item.payload.kind === "network") return requestSearchText(item.payload);
	// The label is everything that was said.
	if (item.payload.kind === "voice") return item.label;
	return `${item.label}\n${JSON.stringify(item.payload)}`;
};

export const listRecordingEvents = (
	archive: SessionArchive,
	filter: EventFilter,
) => {
	const query = filter.query.trim().toLowerCase();
	const timeline = buildTimeline(archive);
	const problemIds = new Set(
		deriveProblems(timeline).map((problem) => problem.id),
	);
	const scoped =
		filter.stepId === null
			? timeline
			: filterTimelineByStep(
					timeline,
					getStepAnnotations(archive),
					filter.stepId,
				);
	return scoped
		.filter((item) => {
			if (filter.section !== null && item.section !== filter.section)
				return false;
			if (filter.fromMs !== null && item.offsetMs < filter.fromMs) return false;
			if (filter.toMs !== null && item.offsetMs > filter.toMs) return false;
			if (filter.problemsOnly && !problemIds.has(item.id)) return false;
			return !query || searchTextOf(item).toLowerCase().includes(query);
		})
		.map(describeEvent);
};

const shortenBody = (body: RequestBody): RequestBody => {
	if (!body?.value || body.value.length <= MAX_BODY_CHARACTERS) return body;
	return {
		...body,
		disposition: "truncated",
		value: body.value.slice(0, MAX_BODY_CHARACTERS),
		reason:
			"Shortened in this answer. The session_archive artifact has the whole body.",
	};
};

const shortenBodies = (payload: TimelineItem["payload"]) => {
	if (payload.kind !== "network") return payload;
	const { request, response } = payload;
	return {
		...payload,
		request: { ...request, body: shortenBody(request.body) },
		...(response
			? { response: { ...response, body: shortenBody(response.body) } }
			: {}),
	};
};

export const readRecordingEvent = (
	archive: SessionArchive,
	eventId: string,
) => {
	const item = buildTimeline(archive).find(
		(candidate) => candidate.id === eventId,
	);
	if (!item) return null;
	return {
		...describeEvent(item),
		at: item.at,
		tab: item.tab ?? null,
		tags: item.tags ?? [],
		payload: shortenBodies(item.payload),
	};
};
