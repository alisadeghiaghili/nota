# نُتا | Nota

> **تو گفتگو کن، نُتا می‌نویسه.**
> **Just talk. Nota writes it down.**

An offline-first, bilingual (**Persian + English**) AI meeting assistant that transcribes live conversations, handles inline English code-switching, separates speakers, and generates structured meeting minutes — **100% locally on your device**.

![License: BUSL-1.1](https://img.shields.io/badge/License-BUSL--1.1-blue.svg)
![Version: 1.0.0](https://img.shields.io/badge/Version-1.0.0-emerald.svg)
![Platform: Web | Windows | Android](https://img.shields.io/badge/Platform-Web%20%7C%20Windows%20%7C%20Android-slate.svg)
![Privacy: Offline-First](https://img.shields.io/badge/Privacy-Offline--First-indigo.svg)

---

## Why Nota?

- **True Bilingual Speech Recognition (FA + EN):** Powered by `tinyasr` WebAssembly models, Nota transcribes formal and conversational Persian (preserving half-spaces / ZWNJ) **and** inline English technical terms in the same sentence, plus automatic routing for full-English turns.
- **100% Private & Offline-First:** Audio and transcripts stay on your machine inside `OPFS` / `IndexedDB` or local disk. Pair with **Ollama** (or any OpenAI-compatible local server) for completely air-gapped AI minutes — or optionally enable **Gemini API**.
- **Zero-Collision Dual-Channel Capture:** Online meetings record your microphone and system/tab audio on two independent ASR pipelines (with crosstalk gating), so overlapping speech between you and remote participants is captured cleanly.
- **Speaker Diarization & Overlap Detection:** Identifies speakers on single-channel recordings and flags simultaneous speech with one-click audio snippet replay.
- **Actionable Meeting Minutes:** Map-Reduce AI pipeline extracts an Executive Summary, Decisions with `[MM:SS]` timestamps, Action Items (task, owner, deadline, priority), and Open Questions — exportable to RTL/bilingual **Markdown** and **PDF**.
- **Cross-Platform Monorepo:** Web/PWA, Windows Desktop (Electron with WASAPI loopback + floating mini overlay), and Android (Capacitor + native Kotlin foreground audio service).

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Download tinyasr models & WASM binaries
npm run fetch:assets

# 3. Run the Web / PWA dev server
npm run dev
```

For Windows Desktop:

```bash
npm run build:web
npm run dev:desktop
```

For full setup instructions (including Ollama, Gemini, and Android APK builds), see [docs/getting-started.md](./docs/getting-started.md).

---

## Project Structure

```text
nota/
├── apps/
│   ├── web-pwa/          # Offline-capable React + Vite PWA with COOP/COEP Service Worker
│   ├── desktop/          # Electron desktop app (WASAPI loopback + Mini Overlay)
│   └── android/          # Capacitor + native Kotlin Foreground Audio Service
├── packages/
│   ├── shared-types/     # Shared TypeScript data models & schemas
│   ├── core-asr/         # tinyasr WASM bridge, language router, diarization, file transcriber
│   ├── minutes-ai/       # Map-Reduce LLM pipeline (Ollama / Gemini) & MD/PDF exporters
│   └── ui/               # Shared React + Tailwind RTL/bilingual UI & IndexedDB/OPFS store
├── scripts/
│   └── fetch-tinyasr-assets.mjs
├── docs/
│   ├── architecture.md
│   ├── getting-started.md
│   └── privacy-and-models.md
├── DESIGN.md             # Detailed technical blueprint (Persian)
├── CHANGELOG.md
└── LICENSE               # Business Source License 1.1 (BUSL-1.1)
```

---

## Scripts

| Command | Description |
|---|---|
| `npm run fetch:assets` | Downloads required `tinyasr` `.gz` models and `.wasm` binaries |
| `npm run dev` | Starts the Web/PWA development server |
| `npm run dev:desktop` | Launches the Electron desktop app in dev mode |
| `npm run build` | Builds all packages, Web/PWA, and Desktop |
| `npm run build:web` | Builds shared packages and Web/PWA |
| `npm run build:desktop` | Builds Web/PWA and Electron desktop app |
| `npm run build:android` | Builds Web/PWA and syncs Capacitor Android assets |
| `npm run test:asr` | Runs the `@meeting-ast/core-asr` smoke test |

---

## Documentation

- [Getting Started](./docs/getting-started.md) — Setup, running on each platform, and configuring Ollama/Gemini
- [Architecture Overview](./docs/architecture.md) — Monorepo packages, audio pipelines, and WASM runtime
- [Privacy & Models](./docs/privacy-and-models.md) — Offline guarantees, storage layout, and required model files
- [Technical Blueprint (FA)](./DESIGN.md) — Full implementation design specification in Persian
- [Changelog](./CHANGELOG.md) — Version history

---

## License

Nota is licensed under the **Business Source License 1.1 (BUSL-1.1)**. See [LICENSE](./LICENSE) for full terms, including the Additional Use Grant and Change Date (`2030-12-30` → **Apache License 2.0**).
