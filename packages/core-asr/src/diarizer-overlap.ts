import type { AudioChannelSource, SpeakerProfile } from '@meeting-ast/shared-types';
import { computeRms } from './audio-resampler.js';

const SPEAKER_COLORS = [
  '#10b981', // emerald
  '#8b5cf6', // violet
  '#f59e0b', // amber
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#f97316', // orange
];

interface AcousticEmbedding {
  vector: Float32Array;
  pitchHz: number;
  spectralFlatness: number;
  voicedRatio: number;
}

/**
 * Lightweight 12-dim acoustic voiceprint (energy-weighted spectral bands + ZCR + pitch + flatness).
 * Runs in <0.5ms per 1s segment in JS/WebWorker with zero external model dependencies.
 */
function extractAcousticEmbedding(pcm: Float32Array, sampleRate = 16000): AcousticEmbedding | null {
  if (pcm.length < 3200) return null; // need >= 200ms

  const frameSize = 512;
  const hop = 256;
  const numFrames = Math.floor((pcm.length - frameSize) / hop);
  if (numFrames <= 0) return null;

  const bandEdges = [80, 180, 320, 550, 900, 1400, 2200, 3400, 5200, 7600];
  const numBands = bandEdges.length - 1; // 9 bands
  const bandAccum = new Float64Array(numBands);

  let voicedFrames = 0;
  let zcrSum = 0;
  let pitchSum = 0;
  let pitchCount = 0;
  let flatnessSum = 0;

  // Precompute DFT bin frequencies for 512-point frame -> 256 bins (31.25 Hz / bin)
  const binHz = sampleRate / frameSize;

  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    const frame = pcm.subarray(start, start + frameSize);
    const rms = computeRms(frame);
    if (rms < 0.008) continue; // skip unvoiced/silence
    voicedFrames++;

    // ZCR
    let zc = 0;
    for (let i = 1; i < frameSize; i++) {
      if ((frame[i] >= 0 && frame[i - 1] < 0) || (frame[i] < 0 && frame[i - 1] >= 0)) zc++;
    }
    zcrSum += zc / frameSize;

    // Fast autocorrelation pitch estimate (80Hz..360Hz -> lag 44..200)
    let bestLag = 0;
    let bestCorr = 0;
    let energy0 = 0;
    for (let i = 0; i < frameSize; i++) energy0 += frame[i] * frame[i];
    if (energy0 > 1e-6) {
      for (let lag = 44; lag <= 200; lag += 2) {
        let dot = 0;
        for (let i = 0; i < frameSize - lag; i += 2) {
          dot += frame[i] * frame[i + lag];
        }
        const norm = (dot * 2) / energy0;
        if (norm > bestCorr) {
          bestCorr = norm;
          bestLag = lag;
        }
      }
      if (bestCorr > 0.35 && bestLag > 0) {
        pitchSum += sampleRate / bestLag;
        pitchCount++;
      }
    }

    // Coarse 9-band spectral energy via Goertzel-like center frequencies
    let logGeo = 0;
    let arith = 0;
    for (let b = 0; b < numBands; b++) {
      const centerHz = (bandEdges[b] + bandEdges[b + 1]) * 0.5;
      const k = Math.max(1, Math.round(centerHz / binHz));
      const w = (2 * Math.PI * k) / frameSize;
      const coeff = 2 * Math.cos(w);
      let s0 = 0,
        s1 = 0,
        s2 = 0;
      for (let i = 0; i < frameSize; i++) {
        s0 = frame[i] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const magSq = Math.max(1e-9, s1 * s1 + s2 * s2 - coeff * s1 * s2);
      const logE = Math.log10(magSq + 1e-9);
      bandAccum[b] += logE;
      logGeo += Math.log(magSq);
      arith += magSq;
    }
    const geoMean = Math.exp(logGeo / numBands);
    const arithMean = arith / numBands;
    flatnessSum += geoMean / (arithMean + 1e-9);
  }

  if (voicedFrames < 2) return null;

  const avgPitch = pitchCount > 0 ? pitchSum / pitchCount : 150;
  const avgZcr = zcrSum / voicedFrames;
  const avgFlatness = flatnessSum / voicedFrames;

  const vec = new Float32Array(numBands + 3);
  for (let b = 0; b < numBands; b++) {
    vec[b] = bandAccum[b] / voicedFrames;
  }
  vec[numBands] = (avgPitch - 160) / 80;
  vec[numBands + 1] = avgZcr * 10;
  vec[numBands + 2] = avgFlatness * 5;

  // L2 normalize
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < vec.length; i++) vec[i] /= norm;

  return {
    vector: vec,
    pitchHz: avgPitch,
    spectralFlatness: avgFlatness,
    voicedRatio: voicedFrames / numFrames,
  };
}

function cosineSim(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

interface ClusterState {
  profile: SpeakerProfile;
  centroid: Float32Array;
  count: number;
}

/**
 * Online single-channel speaker clustering + simultaneous overlap detector.
 */
export class SpeakerDiarizerAndOverlap {
  private clusters: ClusterState[] = [];
  private nextSpeakerNum = 1;
  private readonly similarityThreshold = 0.86;
  private readonly maxSpeakers = 8;

  constructor(private readonly channel: AudioChannelSource) {}

  getProfiles(): SpeakerProfile[] {
    return this.clusters.map((c) => c.profile);
  }

  renameSpeaker(speakerId: string, newLabel: string): void {
    const found = this.clusters.find((c) => c.profile.id === speakerId);
    if (found) {
      found.profile = { ...found.profile, label: newLabel };
    }
  }

  analyzeTurn(pcm16k: Float32Array): {
    speaker: SpeakerProfile;
    isOverlap: boolean;
    overlapScore: number;
  } {
    const emb = extractAcousticEmbedding(pcm16k);
    const overlap = this.detectOverlap(pcm16k);

    // If audio is too short to cluster reliably, assign to last active speaker or Speaker 1
    if (!emb) {
      if (this.clusters.length > 0) {
        return {
          speaker: this.clusters[this.clusters.length - 1].profile,
          isOverlap: overlap.isOverlap,
          overlapScore: overlap.score,
        };
      }
      const created = this.createSpeaker(new Float32Array(12));
      return { speaker: created.profile, isOverlap: overlap.isOverlap, overlapScore: overlap.score };
    }

    let bestCluster: ClusterState | null = null;
    let bestSim = -1;
    for (const c of this.clusters) {
      const sim = cosineSim(emb.vector, c.centroid);
      if (sim > bestSim) {
        bestSim = sim;
        bestCluster = c;
      }
    }

    if (bestCluster && (bestSim >= this.similarityThreshold || this.clusters.length >= this.maxSpeakers)) {
      // Exponential moving average update of centroid (only when not heavily overlapped)
      if (!overlap.isOverlap) {
        const alpha = Math.max(0.1, 1 / (bestCluster.count + 1));
        let normSq = 0;
        for (let i = 0; i < bestCluster.centroid.length; i++) {
          bestCluster.centroid[i] = bestCluster.centroid[i] * (1 - alpha) + emb.vector[i] * alpha;
          normSq += bestCluster.centroid[i] * bestCluster.centroid[i];
        }
        const norm = Math.sqrt(normSq) || 1;
        for (let i = 0; i < bestCluster.centroid.length; i++) bestCluster.centroid[i] /= norm;
        bestCluster.count++;
      }
      return {
        speaker: bestCluster.profile,
        isOverlap: overlap.isOverlap,
        overlapScore: overlap.score,
      };
    }

    const created = this.createSpeaker(emb.vector);
    return {
      speaker: created.profile,
      isOverlap: overlap.isOverlap,
      overlapScore: overlap.score,
    };
  }

  private createSpeaker(centroid: Float32Array): ClusterState {
    const num = this.nextSpeakerNum++;
    const color = SPEAKER_COLORS[(num - 1) % SPEAKER_COLORS.length];
    const prefix = this.channel === 'system' ? 'remote' : 'spk';
    const profile: SpeakerProfile = {
      id: `${prefix}-${num}`,
      label: `گوینده ${num}`,
      color,
      channel: this.channel,
    };
    const state: ClusterState = {
      profile,
      centroid: centroid.slice(),
      count: 1,
    };
    this.clusters.push(state);
    return state;
  }

  /**
   * Detects simultaneous multi-speaker overlap on a single audio channel using:
   *  1. Frame-level Double-Talk / Competing Dual-Pitch autocorrelation detector
   *     (catches two people speaking simultaneously for the entire turn)
   *  2. High-energy low-periodicity voiced disruption (harmonic interference)
   *  3. 300ms sub-window voiceprint divergence (catches mid-sentence interruptions)
   */
  private detectOverlap(pcm16k: Float32Array): { isOverlap: boolean; score: number } {
    if (pcm16k.length < 4800) {
      return { isOverlap: false, score: 0 };
    }

    // 1. Frame-level double-talk & competing pitch analysis (512-sample frames, 256 hop)
    const frameSize = 512;
    const hop = 256;
    let activeFrames = 0;
    let overlapFrames = 0;

    for (let start = 0; start + frameSize <= pcm16k.length; start += hop) {
      const frame = pcm16k.subarray(start, start + frameSize);
      const rms = computeRms(frame);
      if (rms < 0.015) continue; // ignore silence / faint background
      activeFrames++;

      let energy0 = 0;
      for (let i = 0; i < frameSize; i++) energy0 += frame[i] * frame[i];
      if (energy0 < 1e-6) continue;

      // Compute normalized autocorrelation for lags 44..200 (80 Hz .. 363 Hz)
      let bestLag = 0;
      let bestCorr = 0;
      const corrs = new Float32Array(201);
      for (let lag = 44; lag <= 200; lag += 2) {
        let dot = 0;
        for (let i = 0; i < frameSize - lag; i += 2) {
          dot += frame[i] * frame[i + lag];
        }
        const norm = (dot * 2) / energy0;
        corrs[lag] = norm;
        if (norm > bestCorr) {
          bestCorr = norm;
          bestLag = lag;
        }
      }

      // Look for a strong NON-HARMONIC secondary pitch peak (two competing voices)
      let secondCorr = 0;
      if (bestLag > 0) {
        for (let lag = 44; lag <= 200; lag += 2) {
          // Exclude fundamental neighborhood, half-lag, and integer multiples (harmonics)
          const nearFund = Math.abs(lag - bestLag) <= 12;
          const nearHalf = Math.abs(lag - bestLag * 0.5) <= 10;
          const nearDouble = Math.abs(lag - bestLag * 2) <= 14;
          const nearTriple = Math.abs(lag - bestLag * 3) <= 16;
          if (nearFund || nearHalf || nearDouble || nearTriple) continue;

          // Local peak check
          const prevC = corrs[lag - 2] ?? 0;
          const nextC = corrs[lag + 2] ?? 0;
          if (corrs[lag] >= prevC && corrs[lag] >= nextC && corrs[lag] > secondCorr) {
            secondCorr = corrs[lag];
          }
        }
      }

      // ZCR check to distinguish voiced overlap from pure unvoiced fricatives (s/sh/f)
      let zc = 0;
      for (let i = 1; i < frameSize; i++) {
        if ((frame[i] >= 0 && frame[i - 1] < 0) || (frame[i] < 0 && frame[i - 1] >= 0)) zc++;
      }
      const zcr = zc / frameSize;

      const hasCompetingPitch =
        bestCorr > 0.28 && secondCorr > 0.22 && secondCorr / (bestCorr + 1e-6) > 0.62 && zcr < 0.28;
      const hasVoicedDisruption =
        rms > 0.03 && bestCorr > 0.18 && bestCorr < 0.46 && secondCorr > 0.16 && zcr < 0.22;

      if (hasCompetingPitch || hasVoicedDisruption) {
        overlapFrames++;
      }
    }

    const frameOverlapRatio = activeFrames >= 6 ? overlapFrames / activeFrames : 0;

    // 2. Sub-window voiceprint divergence (300ms windows = 4800 samples) for mid-turn interruptions
    const subWin = 4800;
    const subEmbeddings: AcousticEmbedding[] = [];
    for (let off = 0; off + subWin <= pcm16k.length; off += subWin) {
      const slice = pcm16k.subarray(off, off + subWin);
      const e = extractAcousticEmbedding(slice);
      if (e && e.voicedRatio > 0.4) {
        subEmbeddings.push(e);
      }
    }

    let maxDivergence = 0;
    for (let i = 1; i < subEmbeddings.length; i++) {
      const prev = subEmbeddings[i - 1];
      const curr = subEmbeddings[i];
      const sim = cosineSim(prev.vector, curr.vector);
      const pitchJump =
        Math.abs(curr.pitchHz - prev.pitchHz) / Math.max(80, Math.min(prev.pitchHz, curr.pitchHz));
      const div = (1 - Math.max(0, sim)) * 1.6 + (pitchJump > 0.28 ? 0.35 : 0);
      if (div > maxDivergence) maxDivergence = div;
    }

    const combinedScore = Math.max(frameOverlapRatio * 2.2, maxDivergence);
    const isOverlap = frameOverlapRatio >= 0.24 || maxDivergence >= 0.58;

    return {
      isOverlap,
      score: Math.min(1, combinedScore),
    };
  }
}
