import { MINUTES_JSON_SCHEMA } from '../prompts.js';

export interface GeminiCallOptions {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
}

export async function callGeminiStructured(opts: GeminiCallOptions): Promise<string> {
  if (!opts.apiKey.trim()) {
    throw new Error('کلید Gemini API تنظیم نشده است. لطفاً در بخش تنظیمات آن را وارد کنید یا ارائه‌دهنده را روی Ollama (آفلاین) قرار دهید.');
  }

  const model = opts.model || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(opts.apiKey.trim())}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: opts.systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: opts.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: MINUTES_JSON_SCHEMA,
      },
    }),
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${txt}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
}
