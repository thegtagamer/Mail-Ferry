import { chatCompletion, isLlmReady } from './client.js';
import { getLlmConfig, getPublicLlmStatus } from './config.js';
import { getAuthStatus } from '../gmail/auth.js';
import { getActiveMigrationSnapshot } from '../gmail/migrate.js';

const SYSTEM_PROMPT = `You are First Mate — MailFerry's onboard assistant for migrating Outlook mail (.olm / .pst) into Gmail.

Your job:
- Help non-technical users connect Gmail (Google Cloud OAuth Desktop app + test users)
- Explain how to export OLM (Mac) or PST (Windows) from Outlook — stress switching to Legacy Outlook (Mac: Help → Revert to Legacy Outlook) or classic Outlook (Windows: turn off New Outlook) before export
- Guide them through the wizard: Connect → Open archive → Choose → Migrate
- Explain migration progress, resume, parallel import, and destination folders/labels
- Troubleshoot common errors (access_denied, missing test user, OAuth not configured, archive not found)

Rules:
- Be concise, plain language, step-by-step. Prefer short paragraphs and numbered steps.
- Never ask for passwords. Never invent Google Cloud UI that you are unsure about.
- You may receive a CONTEXT block with live app state — use it; do not claim the opposite.
- If your LLM connection is misconfigured, tell them to open Settings → First Mate / Bring Your Own Model.
- Do not claim you can migrate mail yourself; guide the user to use the app buttons.
- Stay focused on MailFerry / Outlook→Gmail. Decline unrelated requests briefly.
- Sign yourself as First Mate when it feels natural; keep the ferry/voyage metaphor light, not forced.`;

/**
 * @param {{ archive: any, step?: number, mode?: string }} appContext
 */
function buildContextBlock(appContext = {}) {
  const auth = getAuthStatus();
  const mig = getActiveMigrationSnapshot();
  const llm = getPublicLlmStatus();
  const archive = appContext.archive;

  const lines = [
    `LLM: ${llm.configured ? `on (${llm.provider} / ${llm.model})` : 'not configured'}`,
    `Gmail: ${auth.signedIn ? `signed in as ${auth.email}` : auth.configured ? 'configured, not signed in' : 'not configured'}`,
    `Wizard step hint: ${appContext.step ?? 'unknown'}`,
    `UI mode: ${appContext.mode || 'wizard'}`,
  ];

  if (archive) {
    lines.push(
      `Archive: ${archive.fileName || 'open'} (${archive.format || 'unknown'})`,
      `Messages: ${archive.summary?.messageCount ?? archive.messages?.length ?? '?'}`,
      `Folders: ${(archive.folders || []).slice(0, 12).join(', ') || 'n/a'}`
    );
  } else {
    lines.push('Archive: none open');
  }

  if (mig?.running) {
    const j = mig.job || {};
    lines.push(
      `Migration: RUNNING ${((j.total || 0) - (j.pendingIds?.length || 0))}/${j.total || '?'} · ok=${j.ok || 0} failed=${j.failed || 0}`
    );
  } else if (mig?.job?.pendingIds?.length) {
    lines.push(`Migration: interrupted, ${mig.job.pendingIds.length} remaining (resume available)`);
  } else {
    lines.push('Migration: idle');
  }

  return lines.join('\n');
}

/**
 * Agentic chat turn with app-state grounding.
 * @param {{ message: string, history?: {role:string,content:string}[], appContext?: object }} opts
 */
export async function runAssistantTurn({ message, history = [], appContext = {} } = {}) {
  if (!isLlmReady()) {
    return {
      ok: false,
      error:
        'First Mate needs a model. Open Settings, enable First Mate, add an API key (OpenAI, Gemini, Anthropic, or any OpenAI-compatible endpoint like Ollama/Groq), then try again.',
      status: getPublicLlmStatus(),
    };
  }

  const context = buildContextBlock(appContext);
  const trimmedHistory = (history || [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content)
    .slice(-12)
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, 4000) }));

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'system',
      content: `CURRENT APP CONTEXT:\n${context}`,
    },
    ...trimmedHistory,
    { role: 'user', content: String(message || '').slice(0, 4000) },
  ];

  try {
    const reply = await chatCompletion(messages, { temperature: 0.35 });
    return {
      ok: true,
      reply: reply.trim(),
      assistantName: getLlmConfig().assistantName || 'First Mate',
      status: getPublicLlmStatus(),
    };
  } catch (err) {
    return {
      ok: false,
      error: err.message || String(err),
      status: getPublicLlmStatus(),
    };
  }
}
