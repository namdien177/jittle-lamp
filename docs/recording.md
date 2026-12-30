# Recording, archives and storage

## Extension workflow

1. Run `bun run build` or `bun run --cwd apps/extension build`.
2. Optional: choose the output folder in the desktop app's Settings, or set `JITTLE_LAMP_OUTPUT_DIR`.
3. Start the macOS desktop app (installed, or `bun run --cwd apps/desktop dev` from source) so captured artifacts are handed to its companion server.
4. Load `apps/extension/dist` as an unpacked extension in Chromium.
5. Open an `http://` or `https://` tab and open the extension popup.
6. Press **Start** and grant site access when prompted so capture can survive normal navigations.
7. Interact with the page, then press **Stop**.
8. If the companion server is running, artifacts are handed to the desktop app. Otherwise Chromium prompts you to save the session artifacts:
   - `recording.webm`
   - `session.archive.json`
   - `voice.webm`, when you recorded your voice

### Recorder architecture

- **popup**: start/stop/status UI
- **background**: canonical session controller, storage checkpointing, and debugger bridge
- **offscreen document**: `MediaRecorder`, chunk aggregation, and fallback browser download export
- **voice setup window** and **transcript side panel**: allow the microphone, and show the live transcript (see Voice)
- **desktop companion server**: localhost intake route used by the extension to hand artifacts to the app
- **content script**: content-ready + interaction capture (`click`, `input`, `submit`, `navigation`)

The exported JSON is the shared session archive rather than a bare event array. The recorder intentionally avoids raw typed field values and strips query/hash fragments from captured page URLs. Network request URLs keep their query string, but sensitive parameters are masked, as are credentials and cookies (see below).

### Expanded network capture

When the Chrome debugger is attached, the recorder now exports richer per-request network events built from the existing CDP path:

- request headers and associated cookies
- request post data / body when CDP exposes it
- response headers plus parsed `set-cookie` headers/cookies
- response bodies captured after `Network.loadingFinished`, except static assets (images, fonts, media, CSS, scripts) and binary bodies, which keep only their size
- omission/truncation metadata when bodies are unavailable or too large to store in-session

Requests are captured from both CDP and an in-page probe; duplicates from the two sources are dropped.

### Voice

Press **Voice** in the recorder bar to record what you say. The first time, a window asks for the microphone, lets you choose the language and shows your own words as a test. After that the button is on or off before a recording, and mutes during one. A mute ends with the recording.

- **Its own file.** The microphone goes into `voice.webm` (mono Opus, 32 kbit/s, about 1.2 MB for 5 minutes), never into the video. The viewer plays both together, and the voice can be turned off there. `voice.startOffsetMs` says where the file starts on the video, for a microphone that was turned on midway.
- **Live on-device TinyASR + lazy improvement.** During recording, the extension runs embedded **TinyASR** (`tinyasr-relaxed.wasm`, 861 KB, Apache 2.0) in a dedicated Web Worker with an `AudioWorklet` 16 kHz resampler, Silero VAD, and full-context second-pass refinement when paused or stopped. Language packs (`~35 MB` gzipped, including `vi.tzf.gz` with native Vietnamese + English code-switching and optional `tinylid` EN + VI auto-switching) are downloaded lazily once from Hugging Face and kept in browser Cache Storage — no audio leaves the machine. Two lazy viewer/server paths can also re-transcribe or refine `voice.lines` afterward:
  1. **On-device TinyASR (web viewer):** `apps/evidence-web` serves the standalone lazy worker (`tinyasr-worker.js` + `tinyasr-relaxed.wasm` / `tinyasr.wasm`) right in the Transcript tab, with per-segment EN + VI `tinylid` routing and safe UI-label context biasing from clicked elements. It works on recordings of any length, including offline Quick View ZIPs, and saves the corrected transcript back to S3 when the viewer has edit permission (`PUT /evidences/:id/voice-transcript`).
  2. **Server-side OpenAI BYOK (opt-in per organisation):** Configured under **Settings → AI model → Voice transcription**, reusing the organisation's encrypted OpenAI model accounts and spend limits. Uses reactive model discovery (`GET /voice-transcription/models`, `auto` failover across models and accounts) and `ffmpeg` silence-aware chunking. Auto-transcription triggers lazily after upload **only** when the recording includes voice and its duration is strictly under 5 minutes (`< 300s`). All rewritten lines pass through `maskVoice()`.
- **Live transcript.** It opens in Chrome's side panel, which is not part of a recorded tab, so the words are never burned into the video. "Open when I start recording" in the panel turns that off.
- **In the archive.** `voice` in `session.archive.json` holds the language, loudness ten times a second for the waveform, and the lines, each short enough for a subtitle, with times on the video's clock (pauses do not count). It is an optional field in schema 3 and 5, not an entry in `artifacts`, because released desktop apps refuse an archive with an artifact kind they do not know.
- **Masking.** Compaction hides card numbers and values such as "the password is hunter2" in the lines. The sound itself is not changed.
- **Stored** as an `attachment` artifact of the type `audio/webm; purpose=voice` (`isVoiceArtifact`), at most 10 MB. That type tells it from any other sound somebody attaches. Playback answers include its signed link; agents read the words under `recording.voice` and `section=voice`.

Limits today: the macOS app plays the video without the voice, and drops `voice` from an archive it saves again. Its companion refuses `voice.webm`, so a recording with a voice is downloaded instead of handed over.

### Session archive compaction

Every archive goes through `compactSessionArchive` (`packages/shared/src/archive-compaction.ts`) before it leaves the recorder. The extension, the e2e runner and the backend all use it:

- CORS preflight (`OPTIONS`) and analytics/beacon requests are removed; their count is written to the archive `notes`.
- Static assets keep URL, status, timing and size only; binary bodies are replaced by their byte length.
- Sensitive header values (`Authorization`, `Cookie`, `Set-Cookie`, API keys, CSRF tokens), cookie values, sensitive query parameters and body fields such as `password` or `token` are masked to `<first 4>****<last 4>`. Values shorter than 12 characters are masked entirely.
- Repeated console lines in a row collapse into one with a `(×N)` count; the console section is capped at 3000 lines, dropping the oldest debug/info lines first.
- Archives are written without indentation.

Older archives are compacted lazily: opening an evidence whose archive was compacted with an older `archiveCompactionVersion` (or never) queues a background job on the backend. It rewrites the stored object under the same key, in the schema version it was stored with, and updates `bytes` and `checksum` on every artifact row sharing it. Organisations in the middle of a migration or storage transfer are skipped until it finishes. When the rules change, bump `archiveCompactionVersion` so existing archives are compacted again.

## Evidence storage

- S3 storage gzips JSON artifacts of 1 KB or more and stores them with `Content-Encoding: gzip`. Browsers and `fetch()` decompress signed-URL downloads on their own, and `getObject` returns the original bytes. Checksums in the database are those of the uncompressed file.
- Uploads to the JittleLamp default storage are capped per organisation per UTC day: 100 MB for personal workspaces and 8 GB for organisations (`apps/backend/src/services/daily-upload-quota.ts`). Organisations writing to their own S3 storage are not limited. Over the limit, upload routes return `429 DAILY_UPLOAD_LIMIT_EXCEEDED`.

The popup still shows session status locally, but it now receives a typed active-session summary instead of the full live event draft so larger sessions do not obviously break the popup path.
