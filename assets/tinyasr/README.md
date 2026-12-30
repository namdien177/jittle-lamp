# TinyASR WebAssembly Binaries

Vendored from [dkaraush/tinyasr](https://github.com/dkaraush/tinyasr) commit `c2e03f26` (Apache License 2.0, see [LICENSE](./LICENSE)).

- `tinyasr-relaxed.wasm` — WebAssembly SIMD128 + Relaxed SIMD (Chrome 114+, Edge, Brave, Arc, Firefox 145+). Used by both `apps/extension` (`minimum_chrome_version: 123`) and `apps/evidence-web`.
- `tinyasr.wasm` — WebAssembly SIMD128 fallback (Safari and older Firefox). Used by `apps/evidence-web` when Relaxed SIMD is not available.

Language model packs (`*.tzf.gz`), Silero VAD (`silero_vad.onnx.gz`, MIT), and `tinylid` (`tinylid.bin.gz`, Apache 2.0) are downloaded lazily on demand from [TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) and cached in browser Cache Storage (`jittle-lamp-tinyasr-v1`).
