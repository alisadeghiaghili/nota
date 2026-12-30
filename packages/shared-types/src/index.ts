export type LanguageMode = 'auto' | 'fa' | 'en';
export type RecognizedLang = 'fa' | 'en';
export type AudioChannelSource = 'mic' | 'system' | 'file';
export type CaptureMode = 'in-person' | 'online-dual' | 'file';

export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
  join?: boolean;
}

export interface PartialTranscriptState {
  channel: AudioChannelSource;
  lang: RecognizedLang;
  open: TranscriptWord[];
  tail: TranscriptWord[];
  updatedAt: number;
}

export interface TranscriptSegment {
  id: string;
  meetingId: string;
  channel: AudioChannelSource;
  speakerId: string;
  speakerLabel: string;
  lang: RecognizedLang;
  text: string;
  words: TranscriptWord[];
  startTime: number;
  endTime: number;
  isOverlap: boolean;
  isRefined?: boolean;
  isBookmarked?: boolean;
}

export interface SpeakerProfile {
  id: string;
  label: string;
  color: string;
  channel: AudioChannelSource;
}

export interface ActionItem {
  id: string;
  task: string;
  assignee: string;
  dueDate?: string;
  priority: 'high' | 'medium' | 'low';
  sourceTimestamp: number;
  done: boolean;
}

export interface MeetingTopic {
  title: string;
  summary: string;
  timestamp: number;
}

export interface MeetingDecision {
  decision: string;
  timestamp: number;
}

export interface MeetingMinutes {
  generatedAt: string;
  provider: 'ollama' | 'gemini';
  modelName: string;
  language: 'fa' | 'en' | 'bilingual';
  executiveSummary: string;
  keyTopics: MeetingTopic[];
  decisions: MeetingDecision[];
  actionItems: ActionItem[];
  openQuestions: string[];
}

export interface MeetingContextBias {
  title: string;
  participants: string;
  vocabulary: string;
  score?: number;
}

export interface MeetingRecord {
  id: string;
  title: string;
  titleLocked?: boolean;
  participantsContext: string;
  vocabularyContext: string;
  createdAt: string;
  updatedAt: string;
  durationSec: number;
  languageMode: LanguageMode;
  captureMode: CaptureMode;
  audioOpfsPath?: string;
  speakers: SpeakerProfile[];
  segments: TranscriptSegment[];
  minutes?: MeetingMinutes;
}

export type LLMProviderType = 'ollama' | 'gemini';
export type MinutesOutputLang = 'auto' | 'fa' | 'en';

export interface AppSettings {
  llmProvider: LLMProviderType;
  ollamaBaseUrl: string;
  ollamaModel: string;
  ollamaApiStyle: 'ollama' | 'openai';
  geminiApiKey: string;
  geminiModel: string;
  minutesOutputLang: MinutesOutputLang;
  defaultLanguageMode: LanguageMode;
  asrBeamWidth: number;
  enableParagraphing: boolean;
  enableCrosstalkGate: boolean;
  enableOverlapDetection: boolean;
  theme: 'dark' | 'light';
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  llmProvider: 'ollama',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen2.5:7b',
  ollamaApiStyle: 'ollama',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  minutesOutputLang: 'fa',
  defaultLanguageMode: 'auto',
  asrBeamWidth: 1,
  enableParagraphing: true,
  enableCrosstalkGate: true,
  enableOverlapDetection: true,
  theme: 'dark',
};

export interface ModelAssetStatus {
  name: string;
  cached: boolean;
  sizeBytes?: number;
  progress?: number; // 0..1
}

export interface AsrEngineStatus {
  ready: boolean;
  loading: boolean;
  stage: string;
  threads: number;
  loadedLangs: RecognizedLang[];
  hasLid: boolean;
  hasPara: boolean;
  error?: string;
}

export interface DesktopBridgeAPI {
  isElectron: true;
  readModelFile: (filename: string) => Promise<Uint8Array>;
  readWasmFile: (filename: string) => Promise<Uint8Array>;
  toggleOverlay: (open?: boolean) => Promise<boolean>;
  sendOverlayState: (payload: {
    recording: boolean;
    durationSec: number;
    lastText: string;
    lang: RecognizedLang;
    micLevel: number;
    sysLevel: number;
  }) => void;
  onOverlayAction: (cb: (action: 'toggle-record' | 'bookmark' | 'focus-main') => void) => () => void;
  exportPdf: (html: string, defaultFileName: string) => Promise<{ saved: boolean; filePath?: string }>;
  saveMarkdown: (content: string, defaultFileName: string) => Promise<{ saved: boolean; filePath?: string }>;
}

declare global {
  interface Window {
    meetingDesktop?: DesktopBridgeAPI;
  }
}
