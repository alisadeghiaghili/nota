import { MINUTES_JSON_SCHEMA } from '../prompts.js';

export interface OllamaCallOptions {
  baseUrl: string;
  model: string;
  apiStyle: 'ollama' | 'openai';
  systemPrompt: string;
  userPrompt: string;
}

export async function listOllamaModels(
  baseUrl: string,
  apiStyle: 'ollama' | 'openai' = 'ollama'
): Promise<string[]> {
  const clean = baseUrl.replace(/\/$/, '');
  if (apiStyle === 'openai') {
    const res = await fetch(`${clean}/v1/models`);
    if (!res.ok) throw new Error(`Local OpenAI API error: ${res.status}`);
    const data = (await res.json()) as { data?: Array<{ id: string }> };
    return (data.data ?? []).map((m) => m.id);
  }
  const res = await fetch(`${clean}/api/tags`);
  if (!res.ok) throw new Error(`Ollama API error: ${res.status}`);
  const data = (await res.json()) as { models?: Array<{ name: string }> };
  return (data.models ?? []).map((m) => m.name);
}

export async function callOllamaStructured(opts: OllamaCallOptions): Promise<string> {
  const clean = opts.baseUrl.replace(/\/$/, '');

  if (opts.apiStyle === 'openai') {
    const res = await fetch(`${clean}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: opts.model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: opts.systemPrompt },
          { role: 'user', content: opts.userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`OpenAI-compatible local server error (${res.status}): ${txt}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '{}';
  }

  const res = await fetch(`${clean}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: opts.model,
      stream: false,
      format: MINUTES_JSON_SCHEMA,
      options: { temperature: 0.2 },
      messages: [
        { role: 'system', content: opts.systemPrompt },
        { role: 'user', content: opts.userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Ollama /api/chat failed (${res.status}): ${txt}`);
  }
  const data = (await res.json()) as { message?: { content?: string } };
  return data.message?.content ?? '{}';
}
