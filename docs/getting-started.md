# Getting Started

## Prerequisites

- **Node.js** 20+ (tested on Node.js 24)
- **npm** 10+
- **curl** (used by `scripts/fetch-tinyasr-assets.mjs` for reliable asset downloads)
- *(Optional)* **Ollama** running locally on `http://127.0.0.1:11434` for 100% offline meeting minutes
- *(Optional)* **Android Studio** if building the Android APK

## 1. Install Dependencies

```bash
npm install
```

## 2. Fetch `tinyasr` Models & WASM Binaries

```bash
npm run fetch:assets
```

This downloads the required compressed models into `models/` and precompiled WebAssembly binaries into `packages/core-asr/wasm/`. Existing files are automatically skipped.

## 3. Run the Web / PWA App

```bash
npm run dev
```

Open the local URL printed by Vite in a Chromium-based browser for best multi-threaded WebAssembly (`SharedArrayBuffer`) performance.

## 4. Run the Desktop App (Windows)

Build the web bundle first, then start Electron:

```bash
npm run build:web
npm run dev:desktop
```

## 5. Build for Android

See [apps/android/README.md](../apps/android/README.md) for copying the native Kotlin foreground service plugin and building the APK/AAB with Capacitor + Android Studio.

## 6. Configure Meeting Minutes AI

Open **Settings** inside Nota and choose a provider:

- **Ollama (Offline Default):** Start Ollama locally (`ollama serve`), pull a Persian-capable model (e.g., `qwen2.5:7b` or `gemma3:4b`), and select it in Settings.
- **OpenAI-Compatible Local Server:** Point Nota to `LM Studio`, `llama.cpp`, or `vLLM`.
- **Gemini API (Optional Cloud):** Provide your API key in Settings to generate minutes using Gemini with structured JSON output.
