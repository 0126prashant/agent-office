import { AiError, createAi } from './ai.js';
import { MOODS, NATURES, SURPRISE_KINDS, shuffle } from './people.js';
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
      cares: text(raw.cares, 200) || 'doing the job well',
      decisions: [],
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
 * up. After the `closing` event it is too late for the boss to speak.
 */
export async function runOffice({
  goal, maxAgents = 10, costLimit = 20, surprises = true, config, signal, emit, aiOptions, random = Math.random,
  inbox = [], waitForViewer = async () => {},
}) {
  const ai = createAi(config, { ...aiOptions, onCost: (cost) => emit('cost', cost) });
  const messages = [];
  const kinds = shuffle(SURPRISE_KINDS, random);
  const news = [];
  let team = [];
  const bossSaid = [];
  /** The name of the person who must speak next, because of news or the boss. */
  let mustReact = null;

  const ask = (kind, prompt, user, options) => ai.ask({ kind, ...prompt, user, signal, ...options });
  const state = (options) => describeState(team, messages, { bossSaid, ...options });
  const resolveName = (name, speaker) => {
    const wanted = text(name, 40);
    const found = [MANAGER, BOSS, ...team.map((a) => a.name)].find((n) => sameName(n, wanted));
    return found && found !== speaker ? found : EVERYONE;
  };
  const say = (from, to, answer) => {
    const said = text(answer.say);
    if (!said) throw new AiError('The AI gave an empty reply.');
    const needsAnswer = answer.needs_answer === true || said.includes('?');
    const mood = MOODS.includes(answer.mood) ? answer.mood : 'calm';
    const message = { from, to, text: said, why: text(answer.why), mood, needsAnswer };
    messages.push(message);
    emit('message', message);
  };

  async function hire() {
    emit('thinking', { who: MANAGER, about: 'who to hire' });
    for (let attempt = 0; attempt < 2; attempt++) {
      const answer = await ask('hire', hirePrompt(maxAgents), `The boss's goal: ${goal}`, { maxTokens: 6000 });
      team = readTeam(answer, maxAgents, random);
      if (!team.length) continue;
      say(MANAGER, BOSS, { say: answer.say || 'I have picked the team. Let us start.', why: answer.why });
      emit('hired', { team: team.map(({ name, role, task, nature, cares }) => ({ name, role, task, nature: nature.label, cares })) });
      return;
    }
    throw new AiError('The Manager could not put a team together. Try writing the goal with more detail.');
  }

  async function agentTurn(agent, turn) {
    emit('thinking', { who: agent.name });
    const answer = await ask(
      'turn',
      turnPrompt(agent, team, goal),
      `${state()}\n\nNow it is your turn, ${agent.name}. What do you say?`,
    );
    say(agent.name, resolveName(answer.to, agent.name), answer);
    agent.lastSpoke = turn;
    if (mustReact === agent.name) mustReact = null;
    agent.done = answer.done === true;
    const decision = text(answer.decision, 300);
    if (decision && !agent.decisions.some((d) => sameName(d, decision))) agent.decisions.push(decision);
    agent.doing = text(answer.doing, 80);
    showAgent(agent);
  }

  const showAgent = ({ name, doing, done, decisions }) => emit('agent', { name, doing, done, decisions: [...decisions] });

  /** Something goes wrong with a thing the team has already decided. */
  async function surprise() {
    const kind = kinds[news.length % kinds.length];
    const answer = await ask(
      'surprise',
      surprisePrompt(goal, kind, news),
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
    emit('surprise', { title, text: what, affects: agent.name });
    showAgent(agent);
  }

  /** Passes on what the boss has said. Returns how many messages there were. */
  function hearBoss() {
    const heard = inbox.splice(0);
    for (const { to, text: said } of heard) {
      const listener = resolveName(to, BOSS);
      const message = { from: BOSS, to: listener, text: text(said, 500), why: '', mood: 'calm', needsAnswer: true };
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
    const hurry = turnsLeft <= team.length ? ' Time is almost over, so close the open points now.' : '';
    const answer = await ask(
      'check',
      checkPrompt(team, goal),
      `${state()}\n\nCheck on the team now.${hurry}`,
    );
    say(MANAGER, resolveName(answer.to, MANAGER), answer);
    const answeredBoss = mustReact === MANAGER;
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

    for (let turn = 0; ; turn++) {
      await waitForViewer();
      const heard = hearBoss();
      if (heard) {
        finished = false;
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
        if (mustReact === MANAGER || (!mustReact && (allDone || next === MANAGER || sinceCheck >= checkEvery))) {
          const saysFinished = await managerTurn(maxTurns - turn);
          sinceCheck = 0;
          // The Manager cannot close before everyone has had a say.
          finished = saysFinished && team.every((a) => a.lastSpoke >= 0);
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
        messages.push({ from: MANAGER, to: EVERYONE, text: 'Let us keep going.', why: '' });
        emit('message', messages.at(-1));
      }
    }
  }

  try {
    await hire();
    const reason = await discuss();
    emit('closing', {});
    emit('thinking', { who: MANAGER, about: 'the final plan' });
    const answer = await ask(
      'final',
      finalPrompt(goal),
      `${state({ recent: 60 })}\n\nWrite the final plan.`,
      { maxTokens: 6000 },
    );
    emit('plan', readPlan(answer));
    emit('end', { reason });
  } catch (err) {
    if (signal.aborted) return emit('end', { reason: 'stopped' });
    if (!(err instanceof AiError)) console.error(err);
    emit('end', { reason: 'error', message: err instanceof AiError ? err.message : 'Something went wrong inside the app.' });
  }
}
