import type { MinutesOutputLang } from '@meeting-ast/shared-types';

export const MINUTES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    language: { type: 'string', enum: ['fa', 'en', 'bilingual'] },
    executiveSummary: { type: 'string' },
    keyTopics: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          summary: { type: 'string' },
          timestamp: { type: 'number' },
        },
        required: ['title', 'summary', 'timestamp'],
      },
    },
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          decision: { type: 'string' },
          timestamp: { type: 'number' },
        },
        required: ['decision', 'timestamp'],
      },
    },
    actionItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          task: { type: 'string' },
          assignee: { type: 'string' },
          dueDate: { type: 'string' },
          priority: { type: 'string', enum: ['high', 'medium', 'low'] },
          sourceTimestamp: { type: 'number' },
        },
        required: ['task', 'assignee', 'priority', 'sourceTimestamp'],
      },
    },
    openQuestions: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['language', 'executiveSummary', 'keyTopics', 'decisions', 'actionItems', 'openQuestions'],
} as const;

export function formatTimestampSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function buildSystemPrompt(outputLang: MinutesOutputLang): string {
  const langInstruction =
    outputLang === 'fa'
      ? 'Write the entire output in natural, professional Persian (فارسی) while keeping English technical terms, product names, and acronyms intact.'
      : outputLang === 'en'
        ? 'Write the entire output in concise, professional English.'
        : 'Match the dominant language of the meeting transcript (Persian or English) while preserving technical terms in their original script.';

  return [
    'You are an expert executive meeting assistant specializing in bilingual Persian/English meetings.',
    langInstruction,
    'Return ONLY valid JSON matching the requested schema. Do NOT invent decisions or action items not supported by the transcript.',
    'Every timestamp and sourceTimestamp must be a number in seconds taken from the [SEC=...] markers in the transcript.',
    'If a segment is marked [OVERLAP], treat ambiguous phrases carefully without hallucinating.',
    'If no assignee is mentioned for an action item, use "نامشخص" (for Persian) or "Unassigned" (for English).',
  ].join('\n');
}

export function buildSinglePassPrompt(title: string, transcriptBlock: string): string {
  return `Meeting Title: ${title || 'Untitled Meeting'}

Transcript:
${transcriptBlock}

Extract the structured meeting minutes JSON with:
- language ("fa" | "en" | "bilingual")
- executiveSummary (3-5 concise sentences)
- keyTopics (array of {title, summary, timestamp})
- decisions (array of {decision, timestamp})
- actionItems (array of {task, assignee, dueDate, priority, sourceTimestamp})
- openQuestions (array of strings)`;
}

export function buildMapChunkPrompt(title: string, chunkIndex: number, totalChunks: number, chunkText: string): string {
  return `Meeting Title: ${title || 'Untitled Meeting'} (Part ${chunkIndex + 1} of ${totalChunks})

Transcript excerpt:
${chunkText}

Summarize this excerpt into JSON with the exact schema (keyTopics, decisions, actionItems, openQuestions, executiveSummary, language). Preserve exact numeric timestamps in seconds from [SEC=...].`;
}

export function buildReducePrompt(title: string, partialsJson: string): string {
  return `Meeting Title: ${title || 'Untitled Meeting'}

Below are partial structured minutes extracted sequentially from chunks of a long meeting:
${partialsJson}

Merge and deduplicate them into ONE cohesive, executive-ready MeetingMinutes JSON matching the exact schema. Preserve chronological order and exact numeric timestamps in seconds.`;
}
