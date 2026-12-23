function later() {
  const wait = {};
  wait.promise = new Promise((resolve) => { wait.resolve = resolve; });
  return wait;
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
