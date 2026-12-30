import type { LanguageMode, RecognizedLang } from '@meeting-ast/shared-types';
import type { TinyAsrWasmEngine } from './wasm-bridge.js';

/**
 * Rolling 4-second audio ring buffer at 16 kHz for pre-roll language detection and replay.
 */
export class PreRollRingBuffer {
  private readonly maxSamples: number;
  private chunks: Float32Array[] = [];
  private totalSamples = 0;

  constructor(maxSeconds = 4.0) {
    this.maxSamples = Math.floor(maxSeconds * 16000);
  }

  push(chunk: Float32Array): void {
    this.chunks.push(chunk);
    this.totalSamples += chunk.length;
    while (this.totalSamples > this.maxSamples && this.chunks.length > 1) {
      const dropped = this.chunks.shift()!;
      this.totalSamples -= dropped.length;
    }
  }

  getChunks(): Float32Array[] {
    return this.chunks.slice();
  }

  getConcatenated(): Float32Array {
    const out = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  durationSeconds(): number {
    return this.totalSamples / 16000;
  }

  clear(): void {
    this.chunks = [];
    this.totalSamples = 0;
  }
}

export interface LanguageDecision {
  shouldSwitch: boolean;
  targetLang: RecognizedLang;
  replayChunks: Float32Array[];
  probability?: number;
}

/**
 * Adaptive FA/EN Language Router with hysteresis.
 *
 * Key property of tinyasr's `fa.tzf` (TZF7 Zapformer):
 * Persian speech with inline English technical terms is handled natively by `fa.tzf`.
 * Therefore, switching from `fa` -> `en` requires high sustained confidence (p >= 0.85
 * over >= 2.2s of clean voiced speech) so borrowed English words do not cause flapping.
 */
export class LanguageRouter {
  private currentLang: RecognizedLang;
  private mode: LanguageMode;
  private preRoll = new PreRollRingBuffer(4.0);
  private samplesSinceCheck = 0;
  private committedInTurn = false;

  constructor(mode: LanguageMode) {
    this.mode = mode;
    this.currentLang = mode === 'en' ? 'en' : 'fa';
  }

  getCurrentLang(): RecognizedLang {
    return this.currentLang;
  }

  setMode(mode: LanguageMode): void {
    this.mode = mode;
    if (mode === 'fa' || mode === 'en') {
      this.currentLang = mode;
    }
    this.preRoll.clear();
    this.samplesSinceCheck = 0;
    this.committedInTurn = false;
  }

  markTurnCommitted(): void {
    this.committedInTurn = true;
  }

  markTurnBoundary(): void {
    this.committedInTurn = false;
    this.preRoll.clear();
    this.samplesSinceCheck = 0;
  }

  feed(chunk: Float32Array, engine: TinyAsrWasmEngine): LanguageDecision {
    if (this.mode !== 'auto' || !engine.hasLid() || !engine.hasModel('fa') || !engine.hasModel('en')) {
      return { shouldSwitch: false, targetLang: this.currentLang, replayChunks: [] };
    }

    this.preRoll.push(chunk);
    this.samplesSinceCheck += chunk.length;

    // Run tinylid roughly every 1.6s once we have at least 2.2s of buffered audio
    if (this.samplesSinceCheck < 25600 || this.preRoll.durationSeconds() < 2.2) {
      return { shouldSwitch: false, targetLang: this.currentLang, replayChunks: [] };
    }
    this.samplesSinceCheck = 0;

    const pcm = this.preRoll.getConcatenated();
    const res = engine.detectLanguage(pcm, 'fa,en');
    if (!res || res.speechSeconds < 1.6) {
      return { shouldSwitch: false, targetLang: this.currentLang, replayChunks: [] };
    }

    // Hysteresis thresholds
    if (this.currentLang === 'fa' && res.lang === 'en' && res.probability >= 0.85 && res.speechSeconds >= 2.2) {
      this.currentLang = 'en';
      const replay = this.committedInTurn ? [] : this.preRoll.getChunks();
      this.preRoll.clear();
      return {
        shouldSwitch: true,
        targetLang: 'en',
        replayChunks: replay,
        probability: res.probability,
      };
    }

    if (this.currentLang === 'en' && res.lang === 'fa' && res.probability >= 0.65) {
      this.currentLang = 'fa';
      const replay = this.committedInTurn ? [] : this.preRoll.getChunks();
      this.preRoll.clear();
      return {
        shouldSwitch: true,
        targetLang: 'fa',
        replayChunks: replay,
        probability: res.probability,
      };
    }

    return { shouldSwitch: false, targetLang: this.currentLang, replayChunks: [] };
  }
}
