const PER_REQUEST = 40;

/**
 * Keeps everything the agents said on the page in the chosen language. Each text
 * remembers the language it was written in, so it is only translated when needed,
 * and only once.
 */
export function createWords({ onChange, onBusy, onCost, onError }) {
  /** The language to show, or null to show every text as it was written. */
  let language = null;
  let due = null;
  const nodes = new Map();
  const done = new Map();
  const waiting = new Map();
  const failed = [];
  const key = (text) => `${language}\n${text}`;
  const needs = ({ text, from }) => language !== null && from !== language && text.trim() !== '' && !done.has(key(text));
  const wordsFor = ({ text, from }) => (language === null || from === language ? text : done.get(key(text)) ?? text);

  function refresh() {
    for (const [node, item] of nodes) {
      if (!node.isConnected) nodes.delete(node);
      else node.data = wordsFor(item);
    }
    onChange();
  }

  async function translate(texts, to) {
    const keys = texts.map((text) => `${to}\n${text}`);
    try {
      const response = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: to, texts }),
      });
      const answer = await response.json();
      onCost(answer.inr ?? 0);
      if (!response.ok) throw new Error(answer.error);
      keys.forEach((k, i) => done.set(k, answer.texts[i] ?? texts[i]));
    } catch (err) {
      // Show the original words. Choosing the language again tries once more.
      keys.forEach((k, i) => done.set(k, texts[i]));
      failed.push(...keys);
      onError(err instanceof TypeError ? 'the app is not running' : err.message);
    }
    keys.forEach((k) => waiting.delete(k));
    onBusy(waiting.size > 0);
    refresh();
  }

  function want(items) {
    const texts = [...new Set(items.filter(needs).map((item) => item.text))].filter((text) => !waiting.has(key(text)));
    for (let i = 0; i < texts.length; i += PER_REQUEST) {
      const part = texts.slice(i, i + PER_REQUEST);
      const work = translate(part, language);
      part.forEach((text) => waiting.set(key(text), work));
    }
    if (waiting.size) onBusy(true);
  }

  return {
    /** A piece of text for the page that changes when the language does. */
    node(text, from = 'english') {
      const item = { text: String(text), from };
      const node = document.createTextNode(wordsFor(item));
      nodes.set(node, item);
      if (needs(item) && due === null) {
        due = setTimeout(() => {
          due = null;
          want([...nodes].filter(([n]) => n.isConnected).map(([, i]) => i));
        });
      }
      return node;
    },
    /** The words now on the page for a text, and their language. */
    shown: (text, from = 'english') => ({ text: wordsFor({ text, from }), language: language ?? from }),
    setLanguage(value, upcoming = []) {
      language = value;
      for (const k of failed.splice(0)) done.delete(k);
      refresh();
      want([...nodes.values(), ...upcoming]);
    },
    /** Waits until these texts are ready to show, but not for ever. */
    async ready(texts, from) {
      const items = texts.filter(Boolean).map((text) => ({ text, from }));
      want(items);
      const work = items.filter(needs).map((item) => waiting.get(key(item.text)));
      if (work.length) await Promise.race([Promise.all(work), new Promise((resolve) => setTimeout(resolve, 12_000))]);
    },
  };
}
