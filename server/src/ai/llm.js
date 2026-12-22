import '../config.js'; // loads .env

/**
 * Small hosted language models, reached through any OpenAI-compatible
 * chat-completions API: Groq (default when GROQ_API_KEY is set), Hugging Face
 * Inference Providers (HF_TOKEN), or a self-hosted Ollama server.
 *
 * Three roles, each its own model (set in .env, defaults per provider below):
 *   AI_GENERATOR_MODEL  writes descriptive questions for a DSA topic
 *   AI_GRADER_A_MODEL   marks a student's answer
 *   AI_GRADER_B_MODEL   marks the same answer independently
 * The two graders should come from different model families, so that one
 * model's blind spot is not repeated by the other; when they disagree by
 * more than a quiz's threshold, a faculty member decides.
 *
 * Everything is read from process.env at call time, so tests can switch to
 * AI_PROVIDER=fake (deterministic, no network) without re-importing.
 */

// Which models a provider serves changes over time: `npm --prefix server run
// ai:check` tells you if one has gone, and .env can name a replacement.
export const PROVIDERS = {
  groq: {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyEnv: ['GROQ_API_KEY'],
    // Offered on Groq's free tier in December 2026. Graders: OpenAI gpt-oss vs Qwen.
    models: { generator: 'openai/gpt-oss-120b', graderA: 'openai/gpt-oss-20b', graderB: 'qwen/qwen3.8-27b' },
  },
  huggingface: {
    label: 'Hugging Face',
    baseUrl: 'https://router.huggingface.co/v1',
    keyEnv: ['HF_TOKEN', 'HUGGINGFACE_API_KEY'],
    models: { generator: 'Qwen/Qwen3.5-9B', graderA: 'google/gemma-3-4b-it', graderB: 'ibm-granite/granite-4.2-8b' },
  },
  ollama: {
    label: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    keyEnv: ['OLLAMA_API_KEY'],
    keyOptional: true,
    models: { generator: 'qwen2.5:3b', graderA: 'llama3.2:3b', graderB: 'gemma3:4b' },
  },
};
const REMOTE = Object.keys(PROVIDERS);

const envKey = (names) => names.map((n) => (process.env[n] || '').trim()).find(Boolean) || '';

export function aiSettings() {
  let provider = (process.env.AI_PROVIDER || '').trim().toLowerCase();
  if (!provider) {
    provider = REMOTE.find((p) => !PROVIDERS[p].keyOptional && envKey(PROVIDERS[p].keyEnv)) || 'none';
  }
  const preset = PROVIDERS[provider];
  const token = (process.env.AI_API_KEY || '').trim() || (preset ? envKey(preset.keyEnv) : '');
  const defaults = preset?.models ?? PROVIDERS.groq.models;
  return {
    provider,
    label: preset?.label ?? provider,
    token,
    keyName: preset ? preset.keyEnv[0] : 'AI_API_KEY',
    keyOptional: !!preset?.keyOptional,
    baseUrl: (process.env.AI_BASE_URL || process.env.HF_BASE_URL || preset?.baseUrl || '').replace(/\/+$/, ''),
    models: {
      generator: process.env.AI_GENERATOR_MODEL?.trim() || defaults.generator,
      graderA: process.env.AI_GRADER_A_MODEL?.trim() || defaults.graderA,
      graderB: process.env.AI_GRADER_B_MODEL?.trim() || defaults.graderB,
    },
    timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 60_000,
    concurrency: Math.max(1, Number(process.env.AI_CONCURRENCY) || 3),
  };
}

export function aiConfigured() {
  const s = aiSettings();
  if (s.provider === 'fake') return true;
  return REMOTE.includes(s.provider) && !!s.baseUrl && (s.keyOptional || !!s.token);
}

/** Why AI is off, for messages shown to faculty. */
export const AI_NOT_CONFIGURED = 'AI models are not configured on this server (set GROQ_API_KEY).';

export class AiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Provider-specific request fields. Reasoning models think less, so the token budget goes to the answer. */
function extraFields(provider, model) {
  if (provider === 'groq' && /gpt-oss/i.test(model)) return { reasoning_effort: 'low' };
  return {};
}

/**
 * One chat completion. Returns the reply text. Retries rate limits and
 * provider hiccups; provider error text is logged, never shown to users.
 */
export async function chat({ model, messages, maxTokens = 600, temperature = 0.2 }) {
  const s = aiSettings();
  if (s.provider === 'fake') return fakeChat({ model, messages });
  if (!aiConfigured()) throw new AiError(AI_NOT_CONFIGURED, 503);

  const attempts = 5;
  for (let i = 0; i < attempts; i += 1) {
    let res;
    try {
      res = await fetch(`${s.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { ...(s.token ? { authorization: `Bearer ${s.token}` } : {}), 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature, stream: false, ...extraFields(s.provider, model) }),
        signal: AbortSignal.timeout(s.timeoutMs),
      });
    } catch (err) {
      console.error(`[ai] ${model}: request failed (${err.name}), attempt ${i + 1}/${attempts}`);
      if (i < attempts - 1) { await sleep(1000 * 2 ** i); continue; }
      throw new AiError(`The model ${model} did not respond.`);
    }
    if (res.ok) {
      const json = await res.json();
      const text = json?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new AiError(`The model ${model} returned an empty reply.`);
      return text;
    }
    const body = await res.text().catch(() => '');
    console.error(`[ai] ${model}: HTTP ${res.status} ${body.slice(0, 300)}`);
    if ((res.status === 429 || res.status >= 500) && i < attempts - 1) {
      // Free tiers limit tokens per minute: wait as long as the provider asks (capped).
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 20) * 1000 : 2000 * 2 ** i);
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new AiError(`The ${s.label} API key was refused. Check ${s.keyName}.`, 503);
    if (res.status === 402) throw new AiError(`The ${s.label} account has run out of credits.`, 503);
    if (res.status === 429) throw new AiError(`${s.label} rate limit reached for ${model}; marking will retry later.`, 503);
    if (res.status === 404 || res.status === 400) throw new AiError(`The model ${model} is not available on ${s.label} right now. Choose another model in .env.`, 503);
    throw new AiError(`The model ${model} failed (HTTP ${res.status}).`);
  }
  throw new AiError(`The model ${model} failed.`);
}

/** Pull the first JSON object or array out of a model reply (models often wrap it in prose or ``` fences). */
export function extractJson(text) {
  // Reasoning models (e.g. Qwen3) may "think" first; that text can contain braces.
  const cleaned = String(text).replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '');
  for (const [open, close] of [['{', '}'], ['[', ']']]) {
    const start = cleaned.indexOf(open);
    if (start === -1) continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth += 1;
      else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          try { return JSON.parse(cleaned.slice(start, i + 1)); } catch { break; }
        }
      }
    }
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Fake provider: deterministic replies for tests and offline demos.
 *   generation -> numbered questions about the topic in the prompt
 *   grading    -> marks from the answer's word count; an answer containing
 *                 DISAGREE gets full marks from grader A and 0 from grader B
 * ------------------------------------------------------------------ */

function fakeChat({ model, messages }) {
  const prompt = messages.map((m) => m.content).join('\n');
  if (prompt.includes('<<GENERATE>>')) {
    const topic = /TOPIC: (.+)/.exec(prompt)?.[1]?.trim() ?? 'the topic';
    const n = Number(/COUNT: (\d+)/.exec(prompt)?.[1] ?? 5);
    return JSON.stringify({
      questions: Array.from({ length: n }, (_, i) => ({
        question: `Explain concept ${i + 1} of ${topic} with an example.`,
        modelAnswer: `A good answer about ${topic} concept ${i + 1} defines it, gives its complexity and an example.`,
        keyPoints: ['definition', 'time complexity', 'example'],
      })),
    });
  }
  const answer = /<student_answer>\n?([\s\S]*?)\n?<\/student_answer>/.exec(prompt)?.[1] ?? '';
  const max = Number(/MAX_MARKS: ([\d.]+)/.exec(prompt)?.[1] ?? 10);
  const isA = model === aiSettings().models.graderA;
  let score;
  if (answer.includes('DISAGREE')) score = isA ? max : 0;
  else score = Math.min(max, answer.trim().split(/\s+/).filter(Boolean).length / 2);
  return `Here is my assessment:\n\`\`\`json\n${JSON.stringify({ score, feedback: `Fake ${isA ? 'A' : 'B'} feedback.` })}\n\`\`\``;
}
