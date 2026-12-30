import type {
  LanguageMode,
  MeetingContextBias,
  RecognizedLang,
  SpeakerProfile,
  TranscriptSegment,
} from '@meeting-ast/shared-types';
import { SpeakerDiarizerAndOverlap } from './diarizer-overlap.js';
import { formatWordsToText, TinyAsrWasmEngine } from './wasm-bridge.js';

export interface FileTranscriptionOptions {
  meetingId: string;
  languageMode: LanguageMode;
  beam?: number;
  context?: MeetingContextBias;
  enableOverlapDetection?: boolean;
  onProgress?: (progress: number, decodedSec: number, totalSec: number) => void;
  onSegment?: (segment: TranscriptSegment) => void;
}

export interface FileTranscriptionResult {
  lang: RecognizedLang;
  durationSec: number;
  elapsedSec: number;
  rtf: number;
  segments: TranscriptSegment[];
  speakers: SpeakerProfile[];
}

/**
 * Full-context, constant-RAM (~2.5 MiB audio window) recorded meeting transcriber
 * using `tinyasr_file_*`, automatic `tinylid` language selection, and speaker/overlap analysis.
 */
export function transcribePcmFile(
  engine: TinyAsrWasmEngine,
  pcm16k: Float32Array,
  options: FileTranscriptionOptions
): FileTranscriptionResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const totalSec = pcm16k.length / 16000;

  let chosenLang: RecognizedLang = 'fa';
  if (options.languageMode === 'en' && engine.hasModel('en')) {
    chosenLang = 'en';
  } else if (options.languageMode === 'fa' && engine.hasModel('fa')) {
    chosenLang = 'fa';
  } else if (options.languageMode === 'auto') {
    // Detect from first 60s of audio using tinylid + Silero VAD
    const sampleWindow = pcm16k.subarray(0, Math.min(pcm16k.length, 60 * 16000));
    const lidRes = engine.detectLanguage(sampleWindow, 'fa,en');
    if (lidRes && engine.hasModel(lidRes.lang)) {
      chosenLang = lidRes.lang;
    } else {
      chosenLang = engine.hasModel('fa') ? 'fa' : 'en';
    }
  }

  const fileHandle = engine.createFileTranscriber(chosenLang, options.beam ?? 4, options.context);
  const diarizer = new SpeakerDiarizerAndOverlap('file');
  const segments: TranscriptSegment[] = [];
  const enableOverlap = options.enableOverlapDetection ?? true;

  const drain = () => {
    const pieces = fileHandle.drainPieces();
    for (const words of pieces) {
      const text = formatWordsToText(words);
      if (!text) continue;

      const startTime = words[0]?.start ?? 0;
      const endTime = words[words.length - 1]?.end ?? startTime;
      const sIdx = Math.max(0, Math.floor(startTime * 16000));
      const eIdx = Math.min(pcm16k.length, Math.max(sIdx + 3200, Math.ceil(endTime * 16000)));
      const slice = pcm16k.subarray(sIdx, eIdx);
      const analysis = diarizer.analyzeTurn(slice);

      const seg: TranscriptSegment = {
        id: `fseg-${segments.length + 1}-${Math.random().toString(36).slice(2, 6)}`,
        meetingId: options.meetingId,
        channel: 'file',
        speakerId: analysis.speaker.id,
        speakerLabel: analysis.speaker.label,
        lang: chosenLang,
        text,
        words,
        startTime,
        endTime,
        isOverlap: enableOverlap && analysis.isOverlap,
        isRefined: true,
      };
      segments.push(seg);
      options.onSegment?.(seg);
    }
    const pos = fileHandle.positionSeconds();
    const prog = totalSec > 0 ? Math.min(1, pos / totalSec) : 1;
    options.onProgress?.(prog, pos, totalSec);
  };

  try {
    const chunkSize = 80000; // 5 seconds per push
    for (let off = 0; off < pcm16k.length; off += chunkSize) {
      const chunk = pcm16k.subarray(off, Math.min(off + chunkSize, pcm16k.length));
      fileHandle.push(chunk);
      drain();
    }
    fileHandle.finish();
    drain();
    options.onProgress?.(1, totalSec, totalSec);
  } finally {
    fileHandle.free();
  }

  const elapsedSec = ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) / 1000;
  return {
    lang: chosenLang,
    durationSec: totalSec,
    elapsedSec,
    rtf: totalSec > 0 ? elapsedSec / totalSec : 0,
    segments,
    speakers: diarizer.getProfiles(),
  };
}
