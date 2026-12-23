/** Errors whose message is safe and clear enough to show on screen. */
export class AiError extends Error {
  constructor(message, { fatal = false } = {}) {
    super(message);
    this.fatal = fatal;
  }
}

const TIMEOUT_MS = 90_000;
const MAX_TRIES = 4;

/** Finds the first complete JSON object in a model answer. */
export function extractJson(text) {
  const clean = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  for (let start = clean.indexOf('{'); start !== -1; start = clean.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < clean.length; i++) {
      const char = clean[i];
      if (inString) {
        if (char === '\\') i++;
        else if (char === '"') inString = false;
      } else if (char === '"') inString = true;
      else if (char === '{') depth++;
      else if (char === '}' && --depth === 0) {
        try {
          return JSON.parse(clean.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  return null;
}

function explain(status) {
  if (status === 401 || status === 403) return 'The Muse API key was not accepted. Check MUSE_API_KEY in the .env file.';
  if (status === 402) return 'The Muse account has a billing problem. Check billing on dev.meta.ai.';
  if (status === 404) return 'The AI model was not found. Check MUSE_MODEL in the .env file.';
  return `The AI service refused the request (code ${status}).`;
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * One client per run. It adds up what the run has cost.
 * Cached input is counted at full price, so the shown cost can only be too high.
 */
export function createAi(config, { onCost = () => {}, retryDelayMs = 2000 } = {}) {
  const usage = { calls: 0, inputTokens: 0, outputTokens: 0, inr: 0 };

  async function post(body, signal) {
    for (let attempt = 1; ; attempt++) {
      let problem;
      try {
        const response = await fetch(`${config.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        });
        if (response.ok) return await response.json();
        if (response.status !== 429 && response.status < 500) {
          throw new AiError(explain(response.status), { fatal: true });
        }
        problem = response.status === 429 ? 'The AI service is too busy right now.' : 'The AI service is having trouble.';
      } catch (err) {
        if (signal.aborted) throw signal.reason;
        if (err instanceof AiError) throw err;
        problem = 'Could not get an answer from the AI service. Check the internet connection.';
      }
      if (attempt >= MAX_TRIES) throw new AiError(problem);
      await wait(retryDelayMs * 2 ** (attempt - 1), signal);
    }
  }

  /** Asks for a JSON object. `kind` names the type of call. */
  async function ask({ kind, system, user, maxTokens = 3000, effort = 'low', signal }) {
    // Thinking counts towards max_tokens and can leave no room for the answer,
    // so an empty or cut-off answer is tried again with more room.
    for (const room of [1, 2, 3]) {
      const data = await post(
        {
          model: config.model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          max_tokens: maxTokens * room,
          reasoning_effort: effort,
          prompt_cache_key: `agent-office-${kind}`,
        },
        signal,
      );
      usage.calls++;
      usage.inputTokens += data.usage?.prompt_tokens ?? 0;
      usage.outputTokens += data.usage?.completion_tokens ?? 0;
      usage.inr =
        ((usage.inputTokens * config.priceIn + usage.outputTokens * config.priceOut) / 1e6) * config.usdToInr;
      onCost({ calls: usage.calls, inr: usage.inr });

      const answer = extractJson(data.choices?.[0]?.message?.content ?? '');
      if (answer) return answer;
    }
    throw new AiError('The AI gave an answer that could not be read.');
  }

  return { ask, usage };
}
