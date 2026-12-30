import type {
  ActionItem,
  AppSettings,
  MeetingMinutes,
  MeetingRecord,
  TranscriptSegment,
} from '@meeting-ast/shared-types';
import {
  buildMapChunkPrompt,
  buildReducePrompt,
  buildSinglePassPrompt,
  buildSystemPrompt,
  formatTimestampSec,
} from './prompts.js';
import { callGeminiStructured } from './providers/gemini.js';
import { callOllamaStructured } from './providers/ollama.js';

function formatTranscriptLines(segments: TranscriptSegment[]): string {
  const sorted = [...segments].sort((a, b) => a.startTime - b.startTime);
  return sorted
    .map((s) => {
      const mmss = formatTimestampSec(s.startTime);
      const sec = Math.floor(s.startTime);
      const overlapTag = s.isOverlap ? ' [OVERLAP]' : '';
      return `[${mmss} | SEC=${sec}] [${s.speakerLabel}]${overlapTag}: ${s.text}`;
    })
    .join('\n');
}

function chunkSegments(segments: TranscriptSegment[], maxChars = 11000): TranscriptSegment[][] {
  const sorted = [...segments].sort((a, b) => a.startTime - b.startTime);
  const chunks: TranscriptSegment[][] = [];
  let current: TranscriptSegment[] = [];
  let currentLen = 0;

  for (const seg of sorted) {
    const lineLen = seg.text.length + 45;
    if (current.length > 0 && currentLen + lineLen > maxChars) {
      chunks.push(current);
      // Keep last 2 segments as overlap context
      current = current.slice(-2);
      currentLen = current.reduce((acc, item) => acc + item.text.length + 45, 0);
    }
    current.push(seg);
    currentLen += lineLen;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  const jsonStr = start >= 0 && end > start ? candidate.slice(start, end + 1) : candidate;
  return JSON.parse(jsonStr) as Record<string, unknown>;
}

function normalizeMinutes(
  parsed: Record<string, unknown>,
  provider: 'ollama' | 'gemini',
  modelName: string
): MeetingMinutes {
  const langRaw = String(parsed.language ?? 'fa');
  const language: 'fa' | 'en' | 'bilingual' =
    langRaw === 'en' || langRaw === 'bilingual' ? langRaw : 'fa';

  const rawTopics = Array.isArray(parsed.keyTopics) ? parsed.keyTopics : [];
  const rawDecisions = Array.isArray(parsed.decisions) ? parsed.decisions : [];
  const rawActions = Array.isArray(parsed.actionItems) ? parsed.actionItems : [];
  const rawQuestions = Array.isArray(parsed.openQuestions) ? parsed.openQuestions : [];

  const actionItems: ActionItem[] = rawActions
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map((a, idx) => {
      const pRaw = String(a.priority ?? 'medium').toLowerCase();
      const priority: 'high' | 'medium' | 'low' =
        pRaw === 'high' || pRaw === 'low' ? pRaw : 'medium';
      return {
        id: `act-${Date.now().toString(36)}-${idx}`,
        task: String(a.task ?? '').trim(),
        assignee: String(a.assignee ?? 'نامشخص').trim() || 'نامشخص',
        dueDate: a.dueDate ? String(a.dueDate).trim() : undefined,
        priority,
        sourceTimestamp: Number(a.sourceTimestamp ?? 0) || 0,
        done: false,
      };
    })
    .filter((a) => a.task.length > 0);

  return {
    generatedAt: new Date().toISOString(),
    provider,
    modelName,
    language,
    executiveSummary: String(parsed.executiveSummary ?? '').trim(),
    keyTopics: rawTopics
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t) => ({
        title: String(t.title ?? '').trim(),
        summary: String(t.summary ?? '').trim(),
        timestamp: Number(t.timestamp ?? 0) || 0,
      }))
      .filter((t) => t.title.length > 0 || t.summary.length > 0),
    decisions: rawDecisions
      .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
      .map((d) => ({
        decision: String(d.decision ?? '').trim(),
        timestamp: Number(d.timestamp ?? 0) || 0,
      }))
      .filter((d) => d.decision.length > 0),
    actionItems,
    openQuestions: rawQuestions.map((q) => String(q).trim()).filter(Boolean),
  };
}

async function callProvider(
  settings: AppSettings,
  systemPrompt: string,
  userPrompt: string
): Promise<{ raw: string; modelName: string }> {
  if (settings.llmProvider === 'gemini') {
    const raw = await callGeminiStructured({
      apiKey: settings.geminiApiKey,
      model: settings.geminiModel,
      systemPrompt,
      userPrompt,
    });
    return { raw, modelName: settings.geminiModel };
  }

  const raw = await callOllamaStructured({
    baseUrl: settings.ollamaBaseUrl,
    model: settings.ollamaModel,
    apiStyle: settings.ollamaApiStyle,
    systemPrompt,
    userPrompt,
  });
  return { raw, modelName: settings.ollamaModel };
}

export async function generateMeetingMinutes(
  meeting: MeetingRecord,
  settings: AppSettings,
  onStatus?: (message: string) => void
): Promise<MeetingMinutes> {
  if (!meeting.segments.length) {
    throw new Error('هیچ متن رونویسی‌شده‌ای برای تولید صورت‌جلسه وجود ندارد.');
  }

  const systemPrompt = buildSystemPrompt(settings.minutesOutputLang);
  const fullText = formatTranscriptLines(meeting.segments);

  if (fullText.length <= 12000) {
    onStatus?.('در حال تحلیل متن جلسه و استخراج صورت‌جلسه...');
    const { raw, modelName } = await callProvider(
      settings,
      systemPrompt,
      buildSinglePassPrompt(meeting.title, fullText)
    );
    return normalizeMinutes(extractJsonObject(raw), settings.llmProvider, modelName);
  }

  // Map-Reduce pipeline for long meetings
  const chunks = chunkSegments(meeting.segments, 11000);
  const partials: Record<string, unknown>[] = [];
  let modelName = settings.llmProvider === 'gemini' ? settings.geminiModel : settings.ollamaModel;

  for (let i = 0; i < chunks.length; i++) {
    onStatus?.(`در حال تحلیل بخش ${i + 1} از ${chunks.length}...`);
    const excerpt = formatTranscriptLines(chunks[i]);
    const res = await callProvider(
      settings,
      systemPrompt,
      buildMapChunkPrompt(meeting.title, i, chunks.length, excerpt)
    );
    modelName = res.modelName;
    partials.push(extractJsonObject(res.raw));
  }

  onStatus?.('در حال ادغام نتایج و تدوین صورت‌جلسه نهایی...');
  const finalRes = await callProvider(
    settings,
    systemPrompt,
    buildReducePrompt(meeting.title, JSON.stringify(partials, null, 2))
  );
  return normalizeMinutes(extractJsonObject(finalRes.raw), settings.llmProvider, modelName);
}
