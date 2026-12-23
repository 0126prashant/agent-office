import { createHash } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { createAi } from './ai.js';
import { genderPrompt, readAloudPrompt } from './prompts.js';
import { deliveryFor, voiceFor } from './voices.js';

/** `stop` means every other line would fail too, so the page turns the voices off. */
export class SpeechError extends Error {
  constructor(message, { stop = false } = {}) {
    super(message);
    this.stop = stop;
  }
}

const TIMEOUT_MS = 30_000;
const MAX_TRIES = 3;

function explain(status) {
  if (status === 401 || status === 403) return 'The Sarvam key was not accepted. Check it in the .env file.';
  if (status === 402) return 'The Sarvam account has no credit left.';
  return `Sarvam refused to make the voice (code ${status}).`;
}

/**
 * Turns lines into sound files with Sarvam. Every file is kept in `dir`, so the
 * same line in the same voice is only ever paid for once.
 */
export function createSpeech({ dir, loadConfig, retryDelayMs = 1000 }) {
  const accounts = new Map();
  const making = new Map();

  function account(id) {
    if (!accounts.has(id)) accounts.set(id, { inr: 0, calls: 0, held: 0 });
    return accounts.get(id);
  }
  const spent = (id) => {
    const { inr, calls } = accounts.get(id) ?? { inr: 0, calls: 0 };
    return { inr, calls };
  };

  async function ask(config, payer, prompt, user) {
    const ai = createAi(config);
    try {
      return await ai.ask({ kind: 'speech', ...prompt, user: JSON.stringify(user), maxTokens: 2500, signal: AbortSignal.timeout(60_000) });
    } finally {
      payer.inr += ai.usage.inr;
    }
  }

  async function callSarvam(config, body) {
    for (let attempt = 1; ; attempt++) {
      let problem = 'Could not reach Sarvam. Check the internet connection.';
      try {
        const response = await fetch(`${config.sarvamUrl}/text-to-speech`, {
          method: 'POST',
          headers: { 'api-subscription-key': config.sarvamKey, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.ok) return Buffer.from((await response.json()).audios[0], 'base64');
        if (response.status !== 429 && response.status < 500) {
          throw new SpeechError(explain(response.status), { stop: [401, 402, 403].includes(response.status) });
        }
        problem = 'Sarvam is too busy right now.';
      } catch (err) {
        if (err instanceof SpeechError) throw err;
      }
      if (attempt >= MAX_TRIES) throw new SpeechError(problem);
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
    }
  }

  async function make(name, line, config, payer) {
    let { text } = line;
    if (line.language === 'hinglish') {
      // Sarvam reads Hindi words badly when they are in English letters.
      const answer = await ask(config, payer, readAloudPrompt(), { text }).catch(() => null);
      if (typeof answer?.text === 'string' && answer.text.trim()) text = answer.text.trim().slice(0, 2500);
    }
    const sound = await callSarvam(config, {
      text,
      model: config.sarvamModel,
      speaker: voiceFor(line),
      language_code: line.language === 'english' ? 'en-IN' : 'hi-IN',
      speech_sample_rate: 24000,
      output_audio_codec: 'mp3',
      ...deliveryFor(line.mood, line.tone),
    });
    payer.calls++;
    payer.inr += ([...text].length / 1000) * config.sarvamInrPer1000;
    await mkdir(dir, { recursive: true });
    await writeFile(new URL(name, dir), sound);
  }

  return {
    spent,

    /** Makes one line, or finds it if it was made before. Gives the name of the sound file. */
    async speak(line, { payer: id, limit }) {
      const config = loadConfig();
      const look = [config.sarvamModel, voiceFor(line), deliveryFor(line.mood, line.tone), line.language, line.text];
      const name = `${createHash('sha256').update(JSON.stringify(look)).digest('hex').slice(0, 40)}.mp3`;
      if (await access(new URL(name, dir)).then(() => true, () => false)) return name;
      if (making.has(name)) return making.get(name);
      if (!config.sarvamKey) throw new SpeechError('No Sarvam key was found. See the README.', { stop: true });

      const payer = account(id);
      // A little more than the line should cost, so lines made together cannot pass the limit.
      const guess = (line.text.length / 1000) * config.sarvamInrPer1000 * 1.1 + 0.05;
      if (payer.inr + payer.held + guess > limit) {
        throw new SpeechError('The audio limit is reached, so the team carries on without voices.', { stop: true });
      }
      payer.held += guess;
      const work = make(name, line, config, payer).then(() => name).finally(() => {
        payer.held -= guess;
        making.delete(name);
      });
      making.set(name, work);
      return work;
    },

    /** Runs saved before voices existed do not say who is a man or a woman. */
    async genders(names, { payer: id }) {
      const answer = await ask(loadConfig(), account(id), genderPrompt(), { names }).catch(() => ({}));
      return names.map((_, i) => (answer.genders?.[i] === 'female' ? 'female' : 'male'));
    },
  };
}
