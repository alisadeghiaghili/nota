# Privacy & Models

## Offline-First Privacy Model

Nota is designed so sensitive meeting audio never has to leave your device:

1. **Speech-to-Text (ASR):** Runs entirely locally in WebAssembly inside the browser, Electron, or Android WebView. No audio is uploaded to any cloud transcription server.
2. **Storage:** Transcripts, speaker labels, and audio snippets are persisted locally in **IndexedDB** and **OPFS** (Origin Private File System).
3. **AI Minutes Generation:** Defaults to local **Ollama** / OpenAI-compatible endpoints (`127.0.0.1`). The optional **Gemini API** provider is only used when explicitly configured by the user.

## Required Model Assets

All models are stored gzip-compressed (`.gz`) on disk and in `OPFS`, then decompressed in memory at load time.

| File | Approximate Size | Purpose |
|---|---|---|
| `models/fa.tzf.gz` | ~34 MB | Persian ASR (`TZF7` Zapformer v2) with ZWNJ and inline English code-switching |
| `models/en-ru-uk.tzf.gz` | ~32 MB | English ASR with End-of-Utterance (`eou_head`) detection |
| `models/tinylid.bin.gz` | ~3.7 MB | Spoken language identification (`fa` / `en`) |
| `models/silero_vad.onnx.gz` | ~1.9 MB | Voice Activity Detection (required by `tinyasr_load`) |
| `models/tinypar.tpar.gz` | ~0.7 MB | Automatic paragraphing (`TPAR4`, INT4) |

## Precompiled WebAssembly Binaries

Located in `packages/core-asr/wasm/` (fetched via `npm run fetch:assets`):

- `tinyasr-mt-relaxed.wasm` — Multi-threaded + Relaxed SIMD (fastest, used when `crossOriginIsolated`)
- `tinyasr-mt.wasm` — Multi-threaded + SIMD128
- `tinyasr-relaxed.wasm` — Single-threaded + Relaxed SIMD
- `tinyasr.wasm` — Single-threaded + SIMD128 fallback
