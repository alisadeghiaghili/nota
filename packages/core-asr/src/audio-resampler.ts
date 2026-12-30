export const TARGET_SAMPLE_RATE = 16000;

/**
 * Linearly resamples mono float32 PCM from `srcRate` to `TARGET_SAMPLE_RATE` (16 kHz).
 */
export function resampleTo16k(input: Float32Array, srcRate: number): Float32Array {
  if (srcRate === TARGET_SAMPLE_RATE) return input;
  const ratio = srcRate / TARGET_SAMPLE_RATE;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[idx + 1] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

export function computeRms(pcm: Float32Array): number {
  if (pcm.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i];
    sum += v * v;
  }
  return Math.sqrt(sum / pcm.length);
}

/**
 * Crosstalk / Echo Gate for dual-channel capture (Local Mic + System Loopback).
 * Suppresses loudspeaker bleed into the local mic when system audio is active and
 * the mic signal is strongly correlated / much quieter than the system channel,
 * while letting genuine simultaneous local speech pass through untouched.
 */
export class CrosstalkGate {
  private sysHistory = new Float32Array(3200); // 200ms history at 16kHz
  private sysHistFilled = 0;
  private enabled = true;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  feedSystem(sysChunk: Float32Array): void {
    const len = this.sysHistory.length;
    if (sysChunk.length >= len) {
      this.sysHistory.set(sysChunk.subarray(sysChunk.length - len));
      this.sysHistFilled = len;
      return;
    }
    this.sysHistory.copyWithin(0, sysChunk.length);
    this.sysHistory.set(sysChunk, len - sysChunk.length);
    this.sysHistFilled = Math.min(len, this.sysHistFilled + sysChunk.length);
  }

  processMic(micChunk: Float32Array): { pcm: Float32Array; gated: boolean } {
    if (!this.enabled || this.sysHistFilled < 1600) {
      return { pcm: micChunk, gated: false };
    }

    const micRms = computeRms(micChunk);
    if (micRms < 0.002) {
      return { pcm: micChunk, gated: false };
    }

    const recentSys = this.sysHistory.subarray(this.sysHistory.length - Math.min(micChunk.length, this.sysHistory.length));
    const sysRms = computeRms(recentSys);

    // If system audio is silent, never gate mic
    if (sysRms < 0.015) {
      return { pcm: micChunk, gated: false };
    }

    // Check normalized cross-correlation over delays 15ms..95ms (steps of 5ms = 80 samples)
    const maxCorr = this.estimateMaxCorrelation(micChunk);
    const ratioDb = 20 * Math.log10((micRms + 1e-7) / (sysRms + 1e-7));

    // Conservative bleed heuristic: only mute mic when it is much quieter than loud system audio
    // AND strongly echo-correlated, so genuine simultaneous local speech is never suppressed.
    if ((ratioDb < -15 && maxCorr > 0.55) || (ratioDb < -10 && maxCorr > 0.72)) {
      return { pcm: new Float32Array(micChunk.length), gated: true };
    }

    return { pcm: micChunk, gated: false };
  }

  private estimateMaxCorrelation(mic: Float32Array): number {
    const compareLen = Math.min(mic.length, 640); // 40ms window
    const histLen = this.sysHistory.length;
    let micEnergy = 0;
    for (let i = 0; i < compareLen; i++) {
      micEnergy += mic[i] * mic[i];
    }
    if (micEnergy < 1e-6) return 0;

    let best = 0;
    // Search lag from 160 samples (10ms) to 1600 samples (100ms)
    for (let lag = 160; lag <= 1600 && lag + compareLen <= histLen; lag += 80) {
      const start = histLen - compareLen - lag;
      let dot = 0;
      let sysEnergy = 0;
      for (let i = 0; i < compareLen; i++) {
        const s = this.sysHistory[start + i];
        dot += mic[i] * s;
        sysEnergy += s * s;
      }
      if (sysEnergy > 1e-6) {
        const corr = Math.abs(dot) / Math.sqrt(micEnergy * sysEnergy);
        if (corr > best) best = corr;
      }
    }
    return best;
  }
}

/**
 * Decodes any browser-supported audio/video file (.wav, .mp3, .m4a, .ogg, .webm, .mp4)
 * into 16 kHz mono Float32Array PCM.
 */
export async function decodeAudioFileTo16kMono(input: File | ArrayBuffer): Promise<{
  pcm: Float32Array;
  durationSec: number;
}> {
  const arrayBuffer = input instanceof ArrayBuffer ? input : await input.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const numChannels = decoded.numberOfChannels;
    const len = decoded.length;
    const mono = new Float32Array(len);
    for (let ch = 0; ch < numChannels; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        mono[i] += data[i] / numChannels;
      }
    }
    const pcm16k = resampleTo16k(mono, decoded.sampleRate);
    return {
      pcm: pcm16k,
      durationSec: pcm16k.length / TARGET_SAMPLE_RATE,
    };
  } finally {
    await ctx.close();
  }
}

/**
 * Inline AudioWorklet processor that downsamples incoming browser audio to 16 kHz mono
 * and emits 1600-sample (100ms) Float32Array chunks along with RMS metering.
 */
export const PCM16K_WORKLET_SOURCE = `
class Pcm16kCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.phase = 0;
    this.outBuf = new Float32Array(1600);
    this.outPos = 0;
    this.sumSq = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;

    const chCount = input.length;
    const frameLen = input[0].length;
    const mono = new Float32Array(frameLen);
    if (chCount === 1) {
      mono.set(input[0]);
    } else {
      for (let c = 0; c < chCount; c++) {
        const d = input[c];
        for (let i = 0; i < frameLen; i++) mono[i] += d[i] / chCount;
      }
    }

    let pos = this.phase;
    while (pos < frameLen) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = mono[idx];
      const s1 = idx + 1 < frameLen ? mono[idx + 1] : s0;
      const sample = s0 + (s1 - s0) * frac;
      this.outBuf[this.outPos++] = sample;
      this.sumSq += sample * sample;

      if (this.outPos >= this.outBuf.length) {
        const rms = Math.sqrt(this.sumSq / this.outBuf.length);
        const chunk = this.outBuf.slice();
        this.port.postMessage({ pcm: chunk, rms }, [chunk.buffer]);
        this.outPos = 0;
        this.sumSq = 0;
      }
      pos += this.ratio;
    }
    this.phase = pos - frameLen;
    return true;
  }
}
registerProcessor('pcm16k-capture-processor', Pcm16kCaptureProcessor);
`;

export function createPcm16kWorkletBlobUrl(): string {
  const blob = new Blob([PCM16K_WORKLET_SOURCE], { type: 'application/javascript' });
  return URL.createObjectURL(blob);
}
