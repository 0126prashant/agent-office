import { AiError, createAi } from './ai.js';
import { MOODS, NATURES, SURPRISE_KINDS, TONES, shuffle } from './people.js';
import { checkPrompt, describeState, finalPrompt, hirePrompt, surprisePrompt, turnPrompt } from './prompts.js';

export const MANAGER = 'Manager';
const EVERYONE = 'Everyone';
const BOSS = 'Boss';
const NEWS = 'News';
/** Extra turns the team gets each time the boss says something. */
const TURNS_FOR_BOSS = 5;
const MAX_BACK_AND_FORTH = 4;
/** Turns the team gets to deal with one surprise before the next can come. */
const TURNS_TO_RECOVER = 5;
/** Part of the cost limit kept aside so the final plan can still be written. */
const TALK_SHARE = 0.85;
/** Extra turns for each person when the team also fights about whose fault things are. */
const TURNS_FOR_BLAME = 2;

const text = (value, max = 600) =>
  typeof value === 'string' ? value.replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const list = (value) => (Array.isArray(value) ? value : []);
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

export function readTeam(answer, maxAgents, random = Math.random) {
  const natures = shuffle(NATURES, random);
  const team = [];
  for (const raw of list(answer.team)) {
    const name = text(raw?.name, 30);
    const task = text(raw?.task);
    if (!name || !task) continue;
    if ([MANAGER, EVERYONE, BOSS, NEWS, ...team.map((a) => a.name)].some((used) => sameName(used, name))) continue;
    team.push({
      name,
      role: text(raw.role, 40) || 'Helper',
      task,
      nature: natures[team.length],
      tone: raw.tone in TONES ? raw.tone : 'normal',
      gender: ['male', 'female'].includes(raw.gender) ? raw.gender : null,
      cares: text(raw.cares, 200) || 'doing the job well',
      decisions: [],
      decisionLanguages: [],
      done: false,
      lastSpoke: -1,
    });
    if (team.length === maxAgents) break;
  }
  return team;
}

export function readPlan(answer) {
  return {
    title: text(answer.title, 120) || 'Final plan',
    summary: text(answer.summary, 1200),
    sections: list(answer.sections)
      .map((s) => ({ heading: text(s?.heading, 120), points: list(s?.points).map((p) => text(p)).filter(Boolean) }))
      .filter((s) => s.heading && s.points.length),
    costs: list(answer.costs)
      .map((c) => ({ item: text(c?.item, 160), amount: Number(c?.amount) }))
      .filter((c) => c.item && Number.isFinite(c.amount) && c.amount > 0),
    surprises: list(answer.surprises)
      .map((s) => ({ what: text(s?.what), fix: text(s?.fix) }))
      .filter((s) => s.what && s.fix),
    open: list(answer.open).map((o) => text(o)).filter(Boolean),
  };
}

/** Picks who talks next: the person spoken to, or else whoever has been quiet longest. */
export function pickNext(team, messages) {
  const last = messages.at(-1);
  const quietFirst = [...team].sort((a, b) => a.done - b.done || a.lastSpoke - b.lastSpoke);
  const quietest = quietFirst.find((a) => a.name !== last.from) ?? quietFirst[0];
  if (last.to === EVERYONE || last.to === BOSS) return quietest.name;
  // Someone who has finished only speaks again if a reply is really needed.
  if (!last.needsAnswer && team.find((a) => a.name === last.to)?.done) return quietest.name;

  const pair = new Set([last.from, last.to]);
  let backAndForth = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!pair.has(messages[i].from) || !pair.has(messages[i].to)) break;
    backAndForth++;
  }
  // With one agent, the agent and the Manager are the only two people here.
  if (backAndForth >= MAX_BACK_AND_FORTH && team.length > 1) {
    return (quietFirst.find((a) => !pair.has(a.name)) ?? quietest).name;
  }
  return last.to;
}

/**
 * Runs one goal from start to finish and reports everything through `emit`.
 * It always finishes with exactly one `end` event.
 *
 * `inbox` is a list the caller can add boss messages to ({ to, text }) while the
 * run is going. `waitForViewer` holds the next turn until the viewer has caught
 * up. `settings` can be changed while the run is going: `language` is read before
 * every AI call, and `toneChanges` is a list of { who, tone } the boss has asked
 * for, where the tone `auto` leaves it to the Manager. With `blame` on, people
 * fight about whose fault things are. After the `closing` event it is too late for the boss to speak.
 */
export async function runOffice({
  goal, maxAgents = 10, costLimit = 20, surprises = true, config, signal, emit, aiOptions, random = Math.random,
  inbox = [], waitForViewer = async () => {}, settings = {},
}) {
  const ai = createAi(config, { ...aiOptions, onCost: (cost) => emit('cost', cost) });
  settings.language ??= 'english';
  settings.toneChanges ??= [];
  /** What the boss chose, for everyone and for single people. */
  const chosen = { everyone: settings.tone ?? 'auto', own: {} };
  const messages = [];
  const kinds = shuffle(SURPRISE_KINDS, random);
  const news = [];
  let team = [];
  const bossSaid = [];
  /** How often each person has been blamed. */
  const blamed = {};
  /** True near the end of a fight, when it is time to make up. */
  let cooling = false;
  /** Who still has to speak in the make-up scene that closes a fight, or null before it. */
  let makeUp = null;
  const blameNow = () => (!settings.blame ? null : cooling ? 'cooling' : 'on');
  /** The name of the person who must speak next, because of news or the boss. */
  let mustReact = null;

  const ask = (kind, prompt, user, options) => ai.ask({ kind, ...prompt, user, signal, ...options });
  const state = (options) => describeState(team, messages, { bossSaid, ...options });
  const resolveName = (name, speaker) => {
    const wanted = text(name, 40);
    const found = [MANAGER, BOSS, ...team.map((a) => a.name)].find((n) => sameName(n, wanted));
    return found && found !== speaker ? found : EVERYONE;
  };
  const toneOf = (name) => {
    const own = chosen.own[name] ?? chosen.everyone;
    return own === 'auto' ? team.find((a) => a.name === name)?.tone ?? 'normal' : own;
  };
  const tonesNow = () => Object.fromEntries([MANAGER, ...team.map((a) => a.name)].map((name) => [name, toneOf(name)]));
  const reportTone = (by, who, tone) => emit('tones', { by, who, tone, now: tonesNow(), chosen: structuredClone(chosen) });

  /** Uses the tones the boss has asked for. Says whether there were any. */
  function applyToneChanges() {
    const changes = settings.toneChanges.splice(0);
    for (const { who, tone } of changes) {
      const name = resolveName(who, BOSS);
      if (name === EVERYONE) Object.assign(chosen, { everyone: tone, own: {} });
      else chosen.own[name] = tone;
      reportTone(BOSS, name, tone);
    }
    return changes.length > 0;
  }

  /** The Manager can change tones too, but never one the boss has chosen. */
  function managerTones(wanted) {
    for (const change of list(wanted)) {
      const agent = team.find((a) => sameName(a.name, text(change?.name, 40)));
      if (!agent || !(change.tone in TONES) || toneOf(agent.name) === change.tone) continue;
      if ((chosen.own[agent.name] ?? chosen.everyone) !== 'auto') continue;
      agent.tone = change.tone;
      reportTone(MANAGER, agent.name, change.tone);
    }
  }

  const say = (from, listener, answer, language) => {
    let to = listener;
    const said = text(answer.say);
    if (!said) throw new AiError('The AI gave an empty reply.');
    const accused = blameNow() === 'on' ? resolveName(answer.blames, from) : EVERYONE;
    const blames = accused === EVERYONE || accused === BOSS ? null : accused;
    if (blames) {
      blamed[blames] = (blamed[blames] ?? 0) + 1;
      if (to === EVERYONE) to = blames;
    }
    // Whoever is blamed to their face gets to hit back.
    const needsAnswer = answer.needs_answer === true || said.includes('?') || (blames !== null && blames === to);
    const mood = MOODS.includes(answer.mood) ? answer.mood : 'calm';
    const message = { from, to, text: said, why: text(answer.why), mood, tone: toneOf(from), needsAnswer, language, ...(blames && { blames }) };
    messages.push(message);
    emit('message', message);
  };

  async function hire() {
    emit('thinking', { who: MANAGER, about: 'who to hire' });
    for (let attempt = 0; attempt < 2; attempt++) {
      applyToneChanges();
      const { language } = settings;
      const answer = await ask('hire', hirePrompt(maxAgents, { language, tone: toneOf(MANAGER), blame: settings.blame }), `The boss's goal: ${goal}`, { maxTokens: 6000 });
      team = readTeam(answer, maxAgents, random);
      if (!team.length) continue;
      say(MANAGER, BOSS, { say: answer.say || 'I have picked the team. Let us start.', why: answer.why }, language);
      emit('hired', {
        team: team.map(({ name, role, task, nature, cares, gender }) => ({ name, role, task, nature: nature.label, cares, gender })),
        now: tonesNow(), chosen: structuredClone(chosen), language,
      });
      return;
    }
    throw new AiError('The Manager could not put a team together. Try writing the goal with more detail.');
  }

  async function agentTurn(agent, turn) {
    emit('thinking', { who: agent.name });
    const { language } = settings;
    const answer = await ask(
      'turn',
      turnPrompt(agent, team, goal, { language, tone: toneOf(agent.name), blame: blameNow() }),
      `${state()}\n\nNow it is your turn, ${agent.name}. What do you say?`,
    );
    say(agent.name, resolveName(answer.to, agent.name), answer, language);
    agent.lastSpoke = turn;
    if (mustReact === agent.name) mustReact = null;
    agent.done = answer.done === true;
    const decision = text(answer.decision, 300);
    if (decision && !agent.decisions.some((d) => sameName(d, decision))) {
      agent.decisions.push(decision);
      agent.decisionLanguages.push(language);
    }
    agent.doing = text(answer.doing, 80);
    agent.doingLanguage = language;
    showAgent(agent);
  }

  const showAgent = ({ name, doing, doingLanguage, done, decisions, decisionLanguages }) => emit('agent', {
    name, doing, done, decisions: [...decisions], decisionLanguages: [...decisionLanguages], language: doingLanguage,
  });

  /** Something goes wrong with a thing the team has already decided. */
  async function surprise() {
    const kind = kinds[news.length % kinds.length];
    const { language } = settings;
    const answer = await ask(
      'surprise',
      surprisePrompt(goal, kind, news, language, settings.blame),
      `${state()}\n\nWhat goes wrong now?`,
    );
    const title = text(answer.title, 80);
    const what = text(answer.text, 500);
    if (!title || !what) throw new AiError('The surprise was empty.');
    const decided = team.filter((a) => a.decisions.length);
    const agent = decided.find((a) => sameName(a.name, text(answer.affects, 40))) ?? decided[0];
    news.push(`${title}: ${what}`);
    messages.push({ from: NEWS, to: agent.name, text: what, needsAnswer: true });
    mustReact = agent.name;
    agent.done = false;
    agent.doing = 'Dealing with a surprise';
    agent.doingLanguage = 'english';
    emit('surprise', { title, text: what, affects: agent.name, language });
    showAgent(agent);
  }

  /** Passes on what the boss has said. Returns how many messages there were. */
  function hearBoss() {
    const heard = inbox.splice(0);
    for (const { to, text: said } of heard) {
      const listener = resolveName(to, BOSS);
      const message = { from: BOSS, to: listener, text: text(said, 500), why: '', mood: 'calm', needsAnswer: true, language: settings.language };
      messages.push(message);
      emit('message', message);
      bossSaid.push(`To ${listener}: ${message.text}`);
      // The Manager answers when the boss speaks to everyone.
      mustReact = listener === EVERYONE ? MANAGER : listener;
      const agent = team.find((a) => a.name === listener);
      if (agent) {
        agent.done = false;
        showAgent(agent);
      }
    }
    return heard.length;
  }

  async function managerTurn(turnsLeft) {
    emit('thinking', { who: MANAGER, about: 'how the team is doing' });
    const { language } = settings;
    const teamNow = team.map((a) => ({ ...a, toneNow: toneOf(a.name) }));
    const hurry = turnsLeft <= team.length ? ' Time is almost over, so close the open points now.' : '';
    const answer = await ask(
      'check',
      checkPrompt(teamNow, goal, { language, tone: toneOf(MANAGER), blame: blameNow() }),
      `${state()}\n\nCheck on the team now.${hurry}`,
    );
    say(MANAGER, resolveName(answer.to, MANAGER), answer, language);
    managerTones(answer.tones);
    const answeredBoss = mustReact === MANAGER && makeUp === null;
    if (answeredBoss && ['on', 'off'].includes(answer.blame_mode)) settings.blame = answer.blame_mode === 'on';
    mustReact = null;
    // What the boss just asked for still has to be done.
    return answer.finished === true && !answeredBoss;
  }

  async function discuss() {
    const surpriseCount = !surprises ? 0 : team.length < 4 ? 1 : 2;
    // The first comes when half the team has made choices, the second when nearly all have.
    const decidedShare = () => team.filter((a) => a.decisions.length).length / team.length;
    const surpriseDue = [0.5, 0.9];
    let maxTurns = Math.min(60, 10 + team.length * 5) + surpriseCount * TURNS_TO_RECOVER;
    let surprisesTried = 0;
    let lastSurprise = -TURNS_TO_RECOVER;
    const checkEvery = Math.max(4, team.length + 1);
    let sinceCheck = 0;
    let failures = 0;
    let finished = false;
    let blameWas = false;

    for (let turn = 0; ; turn++) {
      do await waitForViewer(); while (applyToneChanges());
      const heard = hearBoss();
      if (Boolean(settings.blame) !== blameWas) {
        blameWas = !blameWas;
        if (blameWas) maxTurns += team.length * TURNS_FOR_BLAME;
        emit('blame', { on: blameWas });
      }
      const surprisesOver = surprisesTried >= surpriseCount && turn - lastSurprise >= TURNS_TO_RECOVER + team.length;
      cooling = makeUp !== null || turn >= maxTurns - team.length - 2 || (turn >= team.length * 3 && surprisesOver && decidedShare() === 1);
      if (heard) {
        finished = false;
        makeUp = null;
        maxTurns += heard * TURNS_FOR_BOSS;
      }
      if (finished) return 'finished';
      if (turn >= maxTurns) return 'turns';
      if (ai.usage.inr >= costLimit * TALK_SHARE) return 'cost';
      const waited = turn - lastSurprise >= TURNS_TO_RECOVER;
      const timeToRecover = maxTurns - turn >= TURNS_TO_RECOVER;
      if (!mustReact && surprisesTried < surpriseCount && waited && timeToRecover && turn > 0 && decidedShare() >= surpriseDue[surprisesTried]) {
        surprisesTried++;
        lastSurprise = turn;
        try {
          await surprise();
        } catch (err) {
          // The work can go on without a surprise.
          if (signal.aborted || !(err instanceof AiError) || err.fatal) throw err;
        }
      }
      const next = pickNext(team, messages);
      const last = messages.at(-1);
      // Someone asked a question gets to answer it, even if all the work looks done.
      const answering = last.needsAnswer && next === last.to;
      const allDone = team.every((a) => a.done) && !answering;
      try {
        mustReact ??= makeUp?.shift() ?? null;
        const lastWord = makeUp?.length === 0 && mustReact === MANAGER;
        if (mustReact === MANAGER || (!mustReact && (allDone || next === MANAGER || sinceCheck >= checkEvery))) {
          const saysFinished = await managerTurn(maxTurns - turn);
          sinceCheck = 0;
          // The Manager cannot close before everyone has had a say.
          finished = lastWord || (saysFinished && team.every((a) => a.lastSpoke >= 0));
          if (finished && blameNow() === 'on' && Object.keys(blamed).length) {
            // A fight ends with the two who got the most of it making up.
            const hurt = team.filter((a) => blamed[a.name]).sort((a, b) => blamed[b.name] - blamed[a.name]).slice(0, 2);
            makeUp = [...hurt.map((a) => a.name), MANAGER];
            maxTurns += makeUp.length;
            finished = false;
          }
        } else {
          await agentTurn(team.find((a) => a.name === (mustReact ?? next)), turn);
          sinceCheck++;
        }
        failures = 0;
      } catch (err) {
        if (signal.aborted || !(err instanceof AiError) || err.fatal || ++failures >= 3) throw err;
        // Let someone else speak instead of getting stuck on the same person.
        const agent = team.find((a) => a.name === next);
        if (agent) agent.lastSpoke = turn;
        messages.push({ from: MANAGER, to: EVERYONE, text: 'Let us keep going.', why: '', language: 'english' });
        emit('message', messages.at(-1));
      }
    }
  }

  try {
    await hire();
    const reason = await discuss();
    emit('closing', {});
    emit('thinking', { who: MANAGER, about: 'the final plan' });
    const { language } = settings;
    const answer = await ask(
      'final',
      finalPrompt(goal, language, Object.keys(blamed).length > 0),
      `${state({ recent: 60 })}\n\n${Object.keys(blamed).length ? `How often each person was blamed: ${Object.entries(blamed).map(([name, times]) => `${name} ${times}`).join(', ')}.\n\n` : ''}Write the final plan.`,
      { maxTokens: 6000 },
    );
    const guilty = resolveName(answer.verdict?.name, BOSS);
    const verdict = Object.keys(blamed).length && guilty !== EVERYONE && text(answer.verdict.reason)
      ? { name: guilty, reason: text(answer.verdict.reason), punishment: text(answer.verdict.punishment, 200) } : null;
    emit('plan', { ...readPlan(answer), ...(verdict && { verdict }), language });
    emit('end', { reason });
  } catch (err) {
    if (signal.aborted) return emit('end', { reason: 'stopped' });
    if (!(err instanceof AiError)) console.error(err);
    emit('end', { reason: 'error', message: err instanceof AiError ? err.message : 'Something went wrong inside the app.' });
  }
}
