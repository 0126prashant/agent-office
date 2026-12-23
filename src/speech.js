import { createHash } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { createAi } from './ai.js';
import { actPrompt, genderPrompt } from './prompts.js';
import { FEELINGS, SARCASM, voiceFor } from './voices.js';

/** `stop` means every other line would fail too, so the page turns the voices off. */
export class SpeechError extends Error {
  constructor(message, { stop = false } = {}) {
    super(message);
    this.stop = stop;
  }
}

const TIMEOUT_MS = 30_000;
const MAX_TRIES = 3;
/** Change this when lines are acted or spoken differently, so old sounds are not used again. */
const ACTING = 3;
const MOST_LONGER = 1.6;
const numbersIn = (text) => (text.replace(/(\d),(?=\d)/g, '$1').match(/\d+(\.\d+)?/g) ?? []).sort().join(' ');

const ownFeeling = ({ mood, tone }) => [mood, tone].find((name) => name !== 'calm' && Object.hasOwn(FEELINGS, name)) ?? 'calm';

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

  /** Turns a written line into one to act out: one part, or two for sarcasm. */
  async function direct(line, config, payer) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const answer = await ask(config, payer, actPrompt(line), { text: line.text }).catch(() => null);
      const parts = typeof answer?.text === 'string' ? answer.text.split('|').map((part) => part.trim()).filter(Boolean) : [];
      const text = parts.join(' ');
      if (!text || text.length > line.text.length * MOST_LONGER + 20 || numbersIn(text) !== numbersIn(line.text)) continue;
      if (answer.feeling === 'sarcastic' && parts.length === 2) return parts.map((part, i) => ({ text: part, ...SARCASM[i] }));
      const feeling = Object.hasOwn(FEELINGS, answer.feeling) ? answer.feeling : ownFeeling(line);
      return [{ text, ...FEELINGS[feeling] }];
    }
    // Better a plain line than one that says a wrong price.
    return [{ text: line.text, ...FEELINGS[ownFeeling(line)] }];
  }

  async function make(name, line, config, payer) {
    const parts = await direct(line, config, payer);
    const sounds = await Promise.all(parts.map(async ({ text, strong, ...delivery }) => {
      const sound = await callSarvam(config, {
        text,
        model: config.sarvamModel,
        speaker: voiceFor(line, { strong }),
        language_code: line.language === 'english' ? 'en-IN' : 'hi-IN',
        speech_sample_rate: 24000,
        output_audio_codec: 'mp3',
        ...delivery,
      });
      payer.calls++;
      payer.inr += ([...text].length / 1000) * config.sarvamInrPer1000;
      return sound;
    }));
    await mkdir(dir, { recursive: true });
    // MP3 is a row of small pieces, so two sounds can simply follow each other.
    await writeFile(new URL(name, dir), Buffer.concat(sounds));
  }

  return {
    spent,

    /** Makes one line, or finds it if it was made before. Gives the name of the sound file. */
    async speak(line, { payer: id, limit }) {
      const config = loadConfig();
      const look = [ACTING, config.sarvamModel, voiceFor(line), line.mood, line.tone, line.language, line.text];
      const name = `${createHash('sha256').update(JSON.stringify(look)).digest('hex').slice(0, 40)}.mp3`;
      if (await access(new URL(name, dir)).then(() => true, () => false)) return name;
      if (making.has(name)) return making.get(name);
      if (!config.sarvamKey) throw new SpeechError('No Sarvam key was found. See the README.', { stop: true });

      const payer = account(id);
      // A little more than the line should cost, so lines made together cannot pass the limit.
      const guess = (line.text.length / 1000) * config.sarvamInrPer1000 * MOST_LONGER + 0.05;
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
