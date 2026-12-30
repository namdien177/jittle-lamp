import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	SessionArchive,
	VoiceSpeechWindow,
	VoiceTranscriptionLanguageMode,
} from "@jittle-lamp/shared";

export type SlicedVoiceChunk = {
	startMs: number;
	endMs: number;
	bytes: Uint8Array;
	mimeType: string;
	fileName: string;
};

export type VoiceAudioSlicer = (input: {
	audio: Uint8Array;
	mimeType: string;
	windows: readonly VoiceSpeechWindow[];
}) => Promise<SlicedVoiceChunk[]>;

const MAX_PROMPT_CHARS = 480;
const MAX_GLOSSARY_TERMS = 14;

const languageInstructions: Record<VoiceTranscriptionLanguageMode, string> = {
	"en-vi":
		"Speaker switches naturally between English and Vietnamese (Viet-lish) while reviewing software. Transcribe verbatim in the original spoken languages with accurate Vietnamese diacritics and English technical terms; do not translate.",
	auto: "Transcribe verbatim in the original spoken language(s), keeping English software and UI terms intact without translating.",
	vi: "Transcribe verbatim in Vietnamese with accurate diacritics, keeping English technical terms intact.",
	en: "Transcribe verbatim in English.",
};

const cleanTerm = (value: string | undefined | null): string | null => {
	if (!value) return null;
	const trimmed = value.replace(/\s+/g, " ").trim();
	if (trimmed.length < 2 || trimmed.length > 42) return null;
	// Skip values that look like secrets, long numbers or emails.
	if (/\d{6,}|@|bearer\s|token|password/i.test(trimmed)) return null;
	return trimmed;
};

/**
 * Builds a compact, safe vocabulary hint from visible page and UI metadata in the archive.
 * Never includes typed input values, headers, cookies or query parameters.
 */
export const buildVoiceGlossaryPrompt = (
	archive: SessionArchive,
	languageMode: VoiceTranscriptionLanguageMode,
): string => {
	const intro = languageInstructions[languageMode];
	const terms: string[] = [];
	const seen = new Set<string>();
	const addTerm = (raw: string | undefined | null) => {
		if (terms.length >= MAX_GLOSSARY_TERMS) return;
		const term = cleanTerm(raw);
		if (!term) return;
		const key = term.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		terms.push(term);
	};

	addTerm(archive.page.title);
	try {
		const url = new URL(archive.page.url);
		for (const segment of url.pathname.split("/")) {
			if (/^[a-zA-Z][a-zA-Z0-9_-]{2,28}$/.test(segment)) addTerm(segment);
		}
	} catch {
		// Non-HTTP page URIs (app://, screen://) have no path segments to add.
	}

	for (const entry of archive.sections.actions) {
		if (terms.length >= MAX_GLOSSARY_TERMS) break;
		if (entry.payload.kind !== "interaction") continue;
		if (entry.payload.type === "click") {
			addTerm(entry.payload.target?.textPreview);
		} else if (entry.payload.type === "navigation") {
			addTerm(entry.payload.title);
		}
	}

	if (terms.length === 0) return intro;
	const combined = `${intro} UI terms: ${terms.join(", ")}.`;
	return combined.length <= MAX_PROMPT_CHARS
		? combined
		: `${combined.slice(0, MAX_PROMPT_CHARS - 1).trimEnd()}.`;
};

const extensionForAudioMime = (mimeType: string): string => {
	const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
	switch (base) {
		case "audio/mp4":
		case "audio/m4a":
			return ".m4a";
		case "audio/mpeg":
		case "audio/mp3":
			return ".mp3";
		case "audio/ogg":
			return ".ogg";
		case "audio/wav":
			return ".wav";
		default:
			return ".webm";
	}
};

/**
 * Slices `voice.webm` into small Opus WebM windows with ffmpeg so chunked transcription
 * models produce accurate subtitle timing while skipping dead silence.
 */
export const sliceVoiceWithFfmpeg: VoiceAudioSlicer = async ({
	audio,
	mimeType,
	windows,
}) => {
	if (windows.length === 0) return [];
	const workDir = await mkdtemp(join(tmpdir(), "jittle-lamp-voice-slice-"));
	const inputPath = join(workDir, `input${extensionForAudioMime(mimeType)}`);
	const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";

	try {
		await Bun.write(inputPath, audio);
		const chunks: SlicedVoiceChunk[] = [];
		for (const [index, window] of windows.entries()) {
			const durationMs = window.endMs - window.startMs;
			if (durationMs < 200) continue;
			const outputPath = join(workDir, `chunk-${index}.webm`);
			const proc = Bun.spawn(
				[
					ffmpeg,
					"-hide_banner",
					"-loglevel",
					"error",
					"-y",
					"-ss",
					(window.startMs / 1_000).toFixed(3),
					"-i",
					inputPath,
					"-t",
					(durationMs / 1_000).toFixed(3),
					"-vn",
					"-ac",
					"1",
					"-ar",
					"16000",
					"-c:a",
					"libopus",
					"-b:a",
					"24k",
					outputPath,
				],
				{ stdout: "ignore", stderr: "pipe" },
			);
			const stderr = await new Response(proc.stderr).text();
			const code = await proc.exited;
			if (code !== 0) {
				throw new Error(
					`Audio slicing failed${stderr.trim() ? `: ${stderr.trim()}` : ""}`,
				);
			}
			const bytes = new Uint8Array(await readFile(outputPath));
			if (bytes.byteLength === 0) continue;
			chunks.push({
				startMs: window.startMs,
				endMs: window.endMs,
				bytes,
				mimeType: "audio/webm",
				fileName: `chunk-${index}.webm`,
			});
		}
		return chunks;
	} finally {
		await rm(workDir, { recursive: true, force: true });
	}
};
