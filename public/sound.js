function later() {
  const wait = {};
  wait.promise = new Promise((resolve) => { wait.resolve = resolve; });
  return wait;
}

/** A moment of silence, as a sound file. */
function silence() {
  const bytes = new Uint8Array(44 + 800).fill(128, 44);
  const view = new DataView(bytes.buffer);
  const word = (at, text) => [...text].forEach((letter, i) => { bytes[at + i] = letter.charCodeAt(0); });
  word(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  word(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  word(36, 'data');
  view.setUint32(40, 800, true);
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
}

/**
 * A player that is kept and used for every line. An iPhone lets a page play
 * sound only through a player that was started by a tap, so the first tap on the
 * page starts this one with a moment of silence. After that it may play any line.
 */
export function createSpeaker() {
  const audio = new Audio();
  const taps = ['click', 'touchend', 'keydown'];
  let used = false;
  const allowed = () => taps.forEach((tap) => removeEventListener(tap, start, true));
  function start() {
    if (used) return;
    audio.src = silence();
    // Being cut off by a real line is fine too: the tap has counted.
    audio.play().then(allowed, (err) => err.name === 'AbortError' && allowed());
  }
  for (const tap of taps) addEventListener(tap, start, true);
  return {
    audio,
    /** Puts a line in the player. */
    load(url) {
      used = true;
      audio.pause();
      audio.src = url;
    },
    /** Stops the line and forgets who was listening. */
    free() {
      used = false;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
    },
  };
}

/** Gets spoken lines from the server. Playing them is up to the page. */
export function createSound({ onSpent, onProblem }) {
  let payer = '';
  /** The team is known only after the hiring, and lines can be asked for before that. */
  let team = later();
  let cast = null;
  const lines = new Map();

  async function post(path, body) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, payer }),
    });
    const answer = await response.json();
    if (answer.spent && answer.payer === payer) onSpent(answer.spent);
    if (!response.ok) throw Object.assign(new Error(answer.error), { stop: answer.stop });
    return answer;
  }

  /** Gives everyone in the team a voice of their own. Done only when a voice is first needed, as it can cost a little. */
  async function giveVoices() {
    const people = await team.promise;
    const genders = people.every((p) => p.gender) ? people.map((p) => p.gender)
      : (await post('/api/genders', { names: people.map((p) => p.name) })).genders;
    const used = { male: 0, female: 0 };
    return Object.fromEntries(people.map(({ name }, i) => [name, { gender: genders[i], slot: used[genders[i]]++ }]));
  }

  return {
    /** Every run has its own audio cost and limit. */
    open(id) {
      payer = id;
      team = later();
      cast = null;
      for (const line of lines.values()) line.then((url) => url && URL.revokeObjectURL(url));
      lines.clear();
    },

    setTeam: (people) => team.resolve(people),

    /** The address of the sound for a line, or null if there is none. */
    get({ from, text, language, mood, tone }, limit) {
      const key = JSON.stringify([from, text, language, mood, tone]);
      if (!lines.has(key)) {
        const work = (async () => {
          const who = from === 'Manager' ? { gender: 'male', slot: 'manager' } : (await (cast ??= giveVoices()))[from];
          if (!who) return null;
          const { file } = await post('/api/speak', { text, language, mood, tone, ...who, limit });
          const response = await fetch(`/audio/${file}`);
          return response.ok ? URL.createObjectURL(await response.blob()) : null;
        })().catch((err) => {
          lines.delete(key);
          cast = null;
          onProblem(err instanceof TypeError ? 'The app is not running, so there is no voice.' : err.message, Boolean(err.stop));
          return null;
        });
        lines.set(key, work);
      }
      return lines.get(key);
    },
  };
}
