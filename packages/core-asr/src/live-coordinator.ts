import type {
  AudioChannelSource,
  LanguageMode,
  MeetingContextBias,
  PartialTranscriptState,
  RecognizedLang,
  SpeakerProfile,
  TranscriptSegment,
  TranscriptWord,
} from '@meeting-ast/shared-types';
import { CrosstalkGate } from './audio-resampler.js';
import { SpeakerDiarizerAndOverlap } from './diarizer-overlap.js';
import { LanguageRouter } from './language-router.js';
import {
  formatWordsToText,
  TinyAsrSessionHandle,
  TinyAsrWasmEngine,
  type TinyAsrRawEvent,
} from './wasm-bridge.js';

export interface LiveCoordinatorCallbacks {
  onPartial?: (partial: PartialTranscriptState) => void;
  onSegment?: (segment: TranscriptSegment) => void;
  onReplaceChannel?: (channel: AudioChannelSource, segments: TranscriptSegment[]) => void;
  onLanguageSwitch?: (channel: AudioChannelSource, lang: RecognizedLang, prob?: number) => void;
  onSpeakersChange?: (speakers: SpeakerProfile[]) => void;
}

interface ChannelState {
  channel: AudioChannelSource;
  session: TinyAsrSessionHandle;
  router: LanguageRouter;
  diarizer: SpeakerDiarizerAndOverlap;
  turnAudioChunks: Float32Array[];
  turnStartSec: number;
  elapsedSamples: number;
  committedSegments: TranscriptSegment[];
}

const LOCAL_USER_SPEAKER: SpeakerProfile = {
  id: 'local-user',
  label: 'شما',
  color: '#3b82f6',
  channel: 'mic',
};

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Dual-channel live meeting coordinator.
 * Runs independent tinyasr sessions for Local Mic and Remote/System Audio so simultaneous
 * local + remote speech never collides, while applying single-channel diarization + overlap
 * detection on multi-speaker channels.
 */
export class DualChannelLiveCoordinator {
  private channels = new Map<AudioChannelSource, ChannelState>();
  private crosstalkGate = new CrosstalkGate();
  private beam = 1;
  private context?: MeetingContextBias;
  private languageMode: LanguageMode = 'auto';
  private dualMode = false;
  private overlapDetectionEnabled = true;

  constructor(
    private readonly engine: TinyAsrWasmEngine,
    private readonly meetingId: string,
    private readonly callbacks: LiveCoordinatorCallbacks = {}
  ) {}

  start(options: {
    dualChannel: boolean;
    languageMode: LanguageMode;
    beam?: number;
    context?: MeetingContextBias;
    enableCrosstalkGate?: boolean;
    enableOverlapDetection?: boolean;
  }): void {
    this.stopAndFreeOnly();
    this.dualMode = options.dualChannel;
    this.languageMode = options.languageMode;
    this.beam = options.beam ?? 1;
    this.context = options.context;
    this.crosstalkGate.setEnabled(options.enableCrosstalkGate ?? true);
    this.overlapDetectionEnabled = options.enableOverlapDetection ?? true;

    const initialLang: RecognizedLang =
      options.languageMode === 'en' && this.engine.hasModel('en')
        ? 'en'
        : this.engine.hasModel('fa')
          ? 'fa'
          : 'en';

    this.initChannel('mic', initialLang);
    if (options.dualChannel) {
      this.initChannel('system', initialLang);
    }

    this.emitSpeakers();
  }

  private initChannel(channel: AudioChannelSource, lang: RecognizedLang): void {
    const router = new LanguageRouter(this.languageMode);
    const session = this.engine.createSession(lang, this.beam, this.context);
    const diarizer = new SpeakerDiarizerAndOverlap(channel);
    this.channels.set(channel, {
      channel,
      session,
      router,
      diarizer,
      turnAudioChunks: [],
      turnStartSec: 0,
      elapsedSamples: 0,
      committedSegments: [],
    });
  }

  setContext(ctx: MeetingContextBias): void {
    this.context = ctx;
    for (const ch of this.channels.values()) {
      ch.session.setContext(ctx);
    }
  }

  setLanguageMode(mode: LanguageMode): void {
    this.languageMode = mode;
    for (const ch of this.channels.values()) {
      ch.router.setMode(mode);
      if ((mode === 'fa' || mode === 'en') && ch.session.lang !== mode && this.engine.hasModel(mode)) {
        const finalEvs = ch.session.finish();
        this.handleEvents(ch, finalEvs);
        ch.session.free();
        ch.session = this.engine.createSession(mode, this.beam, this.context);
        this.callbacks.onLanguageSwitch?.(ch.channel, mode);
      }
    }
  }

  renameSpeaker(speakerId: string, newLabel: string): void {
    for (const ch of this.channels.values()) {
      ch.diarizer.renameSpeaker(speakerId, newLabel);
    }
    this.emitSpeakers();
  }

  getSpeakers(): SpeakerProfile[] {
    const profiles: SpeakerProfile[] = [];
    if (this.dualMode) {
      profiles.push(LOCAL_USER_SPEAKER);
      const sys = this.channels.get('system');
      if (sys) profiles.push(...sys.diarizer.getProfiles());
    } else {
      const mic = this.channels.get('mic');
      if (mic) profiles.push(...mic.diarizer.getProfiles());
    }
    return profiles;
  }

  private emitSpeakers(): void {
    this.callbacks.onSpeakersChange?.(this.getSpeakers());
  }

  pushAudio(channel: AudioChannelSource, pcm16k: Float32Array): void {
    const ch = this.channels.get(channel);
    if (!ch || pcm16k.length === 0) return;

    let effectivePcm = pcm16k;
    if (this.dualMode) {
      if (channel === 'system') {
        this.crosstalkGate.feedSystem(pcm16k);
      } else if (channel === 'mic') {
        const gated = this.crosstalkGate.processMic(pcm16k);
        effectivePcm = gated.pcm;
      }
    }

    // Track turn audio (capped to 15s for speaker embedding + overlap analysis)
    ch.turnAudioChunks.push(effectivePcm);
    if (ch.turnAudioChunks.length > 150) {
      ch.turnAudioChunks.shift();
    }
    ch.elapsedSamples += effectivePcm.length;

    // Adaptive language routing (FA/EN)
    const decision = ch.router.feed(effectivePcm, this.engine);
    if (decision.shouldSwitch && this.engine.hasModel(decision.targetLang)) {
      ch.session.free();
      ch.session = this.engine.createSession(decision.targetLang, this.beam, this.context);
      this.callbacks.onLanguageSwitch?.(channel, decision.targetLang, decision.probability);
      for (const replayChunk of decision.replayChunks) {
        const evs = ch.session.push(replayChunk);
        this.handleEvents(ch, evs);
      }
      return;
    }

    const events = ch.session.push(effectivePcm);
    this.handleEvents(ch, events);
  }

  finish(): void {
    for (const ch of this.channels.values()) {
      const finalEvents = ch.session.finish();
      this.handleEvents(ch, finalEvents);
      ch.session.free();
    }
    this.channels.clear();
  }

  private stopAndFreeOnly(): void {
    for (const ch of this.channels.values()) {
      ch.session.free();
    }
    this.channels.clear();
  }

  private concatTurnAudio(chunks: Float32Array[]): Float32Array {
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Float32Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }

  private handleEvents(ch: ChannelState, events: TinyAsrRawEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'partial') {
        this.callbacks.onPartial?.({
          channel: ch.channel,
          lang: ch.session.lang,
          open: ev.open ?? [],
          tail: ev.tail ?? [],
          updatedAt: Date.now(),
        });
      } else if (ev.type === 'commit' && ev.words && ev.words.length > 0) {
        const text = formatWordsToText(ev.words);
        if (!text) continue;
        ch.router.markTurnCommitted();

        const turnPcm = this.concatTurnAudio(ch.turnAudioChunks);
        ch.turnAudioChunks = [];

        let speaker: SpeakerProfile;
        let isOverlap = false;

        if (this.dualMode && ch.channel === 'mic') {
          speaker = LOCAL_USER_SPEAKER;
        } else {
          const analysis = ch.diarizer.analyzeTurn(turnPcm);
          speaker = analysis.speaker;
          isOverlap = this.overlapDetectionEnabled && analysis.isOverlap;
          this.emitSpeakers();
        }

        const startTime = ev.words[0]?.start ?? ch.turnStartSec;
        const endTime = ev.words[ev.words.length - 1]?.end ?? ch.elapsedSamples / 16000;
        ch.turnStartSec = endTime;

        // Cross-channel simultaneous speech detection (Mic + System talking at the same time)
        if (this.dualMode && this.overlapDetectionEnabled) {
          const otherChannel: AudioChannelSource = ch.channel === 'mic' ? 'system' : 'mic';
          const otherState = this.channels.get(otherChannel);
          if (otherState) {
            const hasTimeOverlap = otherState.committedSegments.some((otherSeg) => {
              const overlapDur = Math.min(endTime, otherSeg.endTime) - Math.max(startTime, otherSeg.startTime);
              return overlapDur >= 0.25;
            });
            if (hasTimeOverlap) {
              isOverlap = true;
            }
          }
        }

        const segment: TranscriptSegment = {
          id: makeId('seg'),
          meetingId: this.meetingId,
          channel: ch.channel,
          speakerId: speaker.id,
          speakerLabel: speaker.label,
          lang: ch.session.lang,
          text,
          words: ev.words,
          startTime,
          endTime,
          isOverlap,
        };
        ch.committedSegments.push(segment);
        this.callbacks.onSegment?.(segment);
      } else if (ev.type === 'eou') {
        if ((ev.p ?? 0) > 0.5) {
          ch.router.markTurnBoundary();
        }
      } else if (ev.type === 'replace' && ev.words && ev.words.length > 0) {
        // Full-context paragraphing replace emitted at session finish when tinypar is loaded
        const paragraphs = splitWordsByParagraph(ev.words);
        const speaker = this.dualMode && ch.channel === 'mic'
          ? LOCAL_USER_SPEAKER
          : ch.diarizer.getProfiles()[0] ?? {
              id: `${ch.channel}-1`,
              label: 'گوینده ۱',
              color: '#10b981',
              channel: ch.channel,
            };

        const replaced: TranscriptSegment[] = paragraphs
          .map((pWords) => {
            const text = formatWordsToText(pWords);
            if (!text) return null;
            return {
              id: makeId('seg'),
              meetingId: this.meetingId,
              channel: ch.channel,
              speakerId: speaker.id,
              speakerLabel: speaker.label,
              lang: ch.session.lang,
              text,
              words: pWords,
              startTime: pWords[0]?.start ?? 0,
              endTime: pWords[pWords.length - 1]?.end ?? 0,
              isOverlap: false,
              isRefined: true,
            } satisfies TranscriptSegment;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        if (replaced.length > 0) {
          ch.committedSegments = replaced;
          this.callbacks.onReplaceChannel?.(ch.channel, replaced);
        }
      }
    }
  }
}

function splitWordsByParagraph(words: TranscriptWord[]): TranscriptWord[][] {
  const result: TranscriptWord[][] = [];
  let current: TranscriptWord[] = [];
  for (const w of words) {
    if (w.text === '\n\n') {
      if (current.length > 0) {
        result.push(current);
        current = [];
      }
    } else {
      current.push(w);
    }
  }
  if (current.length > 0) result.push(current);
  return result;
}
