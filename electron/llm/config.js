import fs from 'node:fs';
import path from 'node:path';
import { getUserDataPath } from '../paths.js';

const DEFAULTS = {
  enabled: false,
  provider: 'openai-compatible', // openai-compatible | openai | gemini | anthropic
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  assistantName: 'First Mate',
};

function configPath() {
  return path.join(getUserDataPath(), 'llm-config.json');
}

export function getLlmConfig() {
  const file = configPath();
  if (!fs.existsSync(file)) return { ...DEFAULTS };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...DEFAULTS, ...raw };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveLlmConfig(partial) {
  const next = {
    ...getLlmConfig(),
    ...partial,
  };
  // Normalize OpenAI provider preset
  if (next.provider === 'openai') {
    next.baseUrl = next.baseUrl || 'https://api.openai.com/v1';
  }
  if (next.provider === 'gemini' && !next.model) {
    next.model = 'gemini-2.0-flash';
  }
  if (next.provider === 'anthropic' && !next.model) {
    next.model = 'claude-3-5-haiku-latest';
  }
  fs.mkdirSync(getUserDataPath(), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
  return getPublicLlmStatus(next);
}

export function getPublicLlmStatus(config = getLlmConfig()) {
  return {
    enabled: Boolean(config.enabled),
    configured: Boolean(config.enabled && config.apiKey && config.model),
    provider: config.provider,
    baseUrl: config.baseUrl || '',
    model: config.model || '',
    assistantName: config.assistantName || DEFAULTS.assistantName,
    hasApiKey: Boolean(config.apiKey),
  };
}

export function getLlmConfigForClient() {
  const config = getLlmConfig();
  // Env fallbacks when UI config empty
  if (!config.apiKey && process.env.OPENAI_API_KEY) {
    return {
      ...config,
      enabled: true,
      provider: config.provider || 'openai',
      apiKey: process.env.OPENAI_API_KEY,
      baseUrl: config.baseUrl || 'https://api.openai.com/v1',
      model: config.model || 'gpt-4o-mini',
    };
  }
  if (!config.apiKey && (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)) {
    return {
      ...config,
      enabled: true,
      provider: 'gemini',
      apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY,
      model: config.model || 'gemini-2.0-flash',
    };
  }
  return config;
}
