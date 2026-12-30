# Changelog

All notable changes to **Nota** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-30

> Initial development release under **SemVer 2.0.0** (`0.y.z`). Public APIs and internal package contracts may change before `1.0.0`.

### Added
- **Brand & Identity**: Rebranded the application from `meeting-ast` (`Meeting AST`) to **نُتا | Nota** across Web PWA, Desktop (Electron), and Android (Capacitor).
- **Offline Bilingual ASR Engine (`@meeting-ast/core-asr`)**:
  - Local WebAssembly execution of `tinyasr` with automatic selection of Relaxed SIMD / Multi-threaded (`SharedArrayBuffer`) / Single-threaded builds.
  - Native Persian (`fa.tzf.gz`) recognition with ZWNJ preservation and inline English code-switching.
  - Dedicated English (`en-ru-uk.tzf.gz`) model with End-of-Utterance (`eou_head`) detection.
  - Automatic language routing via `tinylid.bin.gz` + `silero_vad.onnx.gz` with pre-roll replay and hysteresis.
  - Automatic paragraphing via `tinypar.tpar.gz`.
  - Context biasing for meeting titles, participant names, and domain vocabulary.
- **Dual-Channel Capture & Speaker Diarization**:
  - Separate non-mixed `Local Mic` and `Remote System/Tab` ASR streams for zero-collision online meetings.
  - Single-channel speaker diarization and real-time overlapping speech (`Overlap`) detection with audio snippet replay.
  - Streaming file transcription studio (`.wav`, `.mp3`, `.m4a`, `.ogg`, `.webm`, `.mp4`) using constant-memory `tinyasr_file_*` APIs.
- **Hybrid Minutes AI (`@meeting-ast/minutes-ai`)**:
  - Map-Reduce pipeline generating executive summaries, key decisions with `[MM:SS]` timestamps, structured action items, and open questions.
  - Local-first `Ollama` / OpenAI-compatible provider alongside optional `Gemini API` cloud provider.
  - RTL/bilingual **Markdown (`.md`)** and printable **PDF (`.pdf`)** exporters.
- **Cross-Platform Apps**:
  - **Web / PWA (`apps/web-pwa`)**: Offline-capable shell with `COOP`/`COEP` Service Worker and `OPFS`/`IndexedDB` storage.
  - **Desktop (`apps/desktop`)**: Electron app with Windows WASAPI system audio loopback, direct local model loading, and always-on-top mini overlay.
  - **Android (`apps/android`)**: Capacitor project with native Kotlin `MeetingAudioService` foreground service for background mic & playback capture.
- **Licensing & Documentation**:
  - Added **BUSL 1.1** (`LICENSE`) with Apache 2.0 change license.
  - Added `README.md`, `CHANGELOG.md`, and guides under `docs/`.
