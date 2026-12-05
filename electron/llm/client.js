import { getLlmConfigForClient } from './config.js';

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '');
}

async function chatOpenAiCompatible({ baseUrl, apiKey, model, messages, temperature = 0.3 }) {
  const url = `${trimSlash(baseUrl)}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature,
      messages,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`LLM request failed (${res.status}): ${text.slice(0, 240) || res.statusText}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM returned an empty response.');
  return String(content);
}

async function chatGemini({ apiKey, model, messages, temperature = 0.3 }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
  const system = messages.find((m) => m.role === 'system')?.content;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      contents,
      generationConfig: { temperature, maxOutputTokens: 900 },
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Gemini request failed (${res.status}): ${text.slice(0, 240) || res.statusText}`);
  }
  const data = await res.json();
  const content = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  if (!content) throw new Error('Gemini returned an empty response.');
  return content;
}

async function chatAnthropic({ apiKey, model, messages, temperature = 0.3 }) {
  const system = messages.find((m) => m.role === 'system')?.content || '';
  const converted = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role, content: m.content }));
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 900,
      temperature,
      system,
      messages: converted,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Anthropic request failed (${res.status}): ${text.slice(0, 240) || res.statusText}`);
  }
  const data = await res.json();
  const content = data?.content?.map((c) => c.text).filter(Boolean).join('\n') || '';
  if (!content) throw new Error('Anthropic returned an empty response.');
  return content;
}

export function isLlmReady() {
  const config = getLlmConfigForClient();
  return Boolean(config.enabled && config.apiKey && config.model);
}

/**
 * Provider-agnostic chat. Supports OpenAI-compatible BYOM endpoints (Ollama, Groq, etc.).
 */
export async function chatCompletion(messages, opts = {}) {
  const config = getLlmConfigForClient();
  if (!config.enabled) {
    throw new Error('First Mate is turned off. Enable it in Settings.');
  }
  if (!config.apiKey) {
    throw new Error('Add your LLM API key in Settings so First Mate can sail.');
  }
  if (!config.model) {
    throw new Error('Choose a model name in Settings.');
  }

  const temperature = opts.temperature ?? 0.3;
  const provider = config.provider || 'openai-compatible';

  if (provider === 'gemini') {
    return chatGemini({
      apiKey: config.apiKey,
      model: config.model,
      messages,
      temperature,
    });
  }
  if (provider === 'anthropic') {
    return chatAnthropic({
      apiKey: config.apiKey,
      model: config.model,
      messages,
      temperature,
    });
  }

  const baseUrl =
    provider === 'openai'
      ? config.baseUrl || 'https://api.openai.com/v1'
      : config.baseUrl || 'https://api.openai.com/v1';

  return chatOpenAiCompatible({
    baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    messages,
    temperature,
  });
}

export async function testLlmConnection() {
  const reply = await chatCompletion(
    [
      {
        role: 'system',
        content: 'Reply with exactly: OK',
      },
      { role: 'user', content: 'ping' },
    ],
    { temperature: 0 }
  );
  return { ok: true, reply: reply.trim() };
}
