# Architecture Overview

Nota is structured as an `npm workspaces` monorepo so all platforms share a single ASR engine, AI minutes pipeline, and UI layer. For the complete Persian implementation specification, see [DESIGN.md](../DESIGN.md).

## High-Level Data Flow

```text
Audio Sources (Mic / System Loopback / Tab / Audio File)
        │
        ▼
AudioWorklet Resampler (16kHz Mono Float32 + Crosstalk Gate)
        │
        ├─► Channel 0 (Local Mic) ──────► tinyasr WASM Session ┐
        │                                                       ├─► Timeline + Diarizer / Overlap Detector
        └─► Channel 1 (Remote Audio) ───► tinyasr WASM Session ┘
                                                                │
                                                                ▼
                                                OPFS / IndexedDB Local Store
                                                                │
                                                                ▼
                                        Minutes AI (Map-Reduce: Ollama or Gemini)
                                                                │
                                                                ▼
                                            Markdown (.md) / Printable PDF (.pdf)
```

## Packages

### `@meeting-ast/shared-types`
Defines canonical TypeScript interfaces for meetings, transcript segments, speakers, overlap markers, minutes schemas, and app settings.

### `@meeting-ast/core-asr`
- `wasm-bridge.ts`: Loads the best supported `tinyasr` WebAssembly binary (`mt-relaxed` → `mt` → `relaxed` → base).
- `model-store.ts`: Downloads, caches (OPFS / IndexedDB / FS), and decompresses `.gz` model files.
- `audio-resampler.ts`: `AudioWorklet` converting arbitrary sample rates to 16 kHz mono `Float32Array` with crosstalk gating.
- `language-router.ts`: Uses `tinylid.bin.gz` and `silero_vad.onnx.gz` with hysteresis and pre-roll replay to switch between Persian (`fa`) and English (`en`).
- `diarizer-overlap.ts`: Single-channel speaker clustering and simultaneous-speech (`Overlap`) detection.
- `live-coordinator.ts`: Coordinates dual-channel live recording sessions.
- `file-transcriber.ts`: Constant-memory transcription for uploaded audio/video files using `tinyasr_file_*`.

### `@meeting-ast/minutes-ai`
- `generator.ts` & `prompts.ts`: Chunked Map-Reduce prompting with structured JSON output.
- `providers/ollama.ts`: Local Ollama & OpenAI-compatible endpoint adapter.
- `providers/gemini.ts`: Optional cloud Gemini API adapter.
- `exporters.ts`: RTL/bilingual Markdown and printable HTML/PDF exporters.

### `@meeting-ast/ui`
Shared React + Tailwind CSS interface (`Vazirmatn` + `Inter`), dual waveform meters, context biasing drawer, transcript timeline, speaker manager, minutes panel, and local persistence (`meeting-db.ts`).

## Apps

| App | Runtime | Audio Capture |
|---|---|---|
| `apps/web-pwa` | Browser / PWA (`COOP`/`COEP` Service Worker) | `getUserMedia` + `getDisplayMedia` + file upload |
| `apps/desktop` | Electron (Windows) | Native WASAPI loopback + mic + floating Mini Overlay |
| `apps/android` | Capacitor + Kotlin | `MeetingAudioService` foreground service (`AudioRecord` + `AudioPlaybackCaptureConfiguration`) |
