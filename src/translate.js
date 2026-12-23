import { translatePrompt } from './prompts.js';

const TEXTS_PER_CALL = 20;

/**
 * Translates a list of texts and keeps their order. A text that could not be
 * translated comes back as null, so the page can keep showing the original.
 */
export async function translateTexts(ai, texts, language, signal) {
  const parts = [];
  for (let i = 0; i < texts.length; i += TEXTS_PER_CALL) parts.push(texts.slice(i, i + TEXTS_PER_CALL));

  const translate = async (part) => {
    try {
      const answer = await ai.ask({
        kind: 'translate', ...translatePrompt(language), user: JSON.stringify({ texts: part }), maxTokens: 6000, signal,
      });
      const done = answer.texts;
      if (Array.isArray(done) && done.length === part.length) {
        return done.map((text) => (typeof text === 'string' && text.trim() ? text.trim() : null));
      }
    } catch (err) {
      if (signal.aborted || err.fatal) throw err;
    }
    // Usually one text was split or joined. Smaller parts put that right.
    if (part.length === 1) return [null];
    const half = Math.ceil(part.length / 2);
    return (await Promise.all([translate(part.slice(0, half)), translate(part.slice(half))])).flat();
  };
  return (await Promise.all(parts.map(translate))).flat();
}
