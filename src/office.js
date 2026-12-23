import { AiError, createAi } from './ai.js';
import { checkPrompt, describeState, finalPrompt, hirePrompt, turnPrompt } from './prompts.js';

export const MANAGER = 'Manager';
const EVERYONE = 'Everyone';
const BOSS = 'Boss';
const MAX_BACK_AND_FORTH = 4;
/** Part of the cost limit kept aside so the final plan can still be written. */
const TALK_SHARE = 0.85;

const text = (value, max = 600) =>
  typeof value === 'string' ? value.replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const list = (value) => (Array.isArray(value) ? value : []);
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

export function readTeam(answer, maxAgents) {
  const team = [];
  for (const raw of list(answer.team)) {
    const name = text(raw?.name, 30);
    const task = text(raw?.task);
    if (!name || !task) continue;
    if ([MANAGER, EVERYONE, BOSS, ...team.map((a) => a.name)].some((used) => sameName(used, name))) continue;
    team.push({
      name,
      role: text(raw.role, 40) || 'Helper',
      task,
      personality: text(raw.personality, 200) || 'calm and practical',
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
 */
export async function runOffice({ goal, maxAgents = 10, costLimit = 20, config, signal, emit, aiOptions }) {
  const ai = createAi(config, { ...aiOptions, onCost: (cost) => emit('cost', cost) });
  const messages = [];
  let team = [];

  const ask = (kind, prompt, user, options) => ai.ask({ kind, ...prompt, user, signal, ...options });
  const resolveName = (name, speaker) => {
    const wanted = text(name, 40);
    const found = [MANAGER, ...team.map((a) => a.name)].find((n) => sameName(n, wanted));
    return found && found !== speaker ? found : EVERYONE;
  };
  const say = (from, to, answer) => {
    const said = text(answer.say);
    if (!said) throw new AiError('The AI gave an empty reply.');
    const needsAnswer = answer.needs_answer === true || said.includes('?');
    const message = { from, to, text: said, why: text(answer.why), needsAnswer };
    messages.push(message);
    emit('message', message);
  };

  async function hire() {
    emit('thinking', { who: MANAGER, about: 'who to hire' });
    for (let attempt = 0; attempt < 2; attempt++) {
      const answer = await ask('hire', hirePrompt(maxAgents), `The boss's goal: ${goal}`, { maxTokens: 6000 });
      team = readTeam(answer, maxAgents);
      if (!team.length) continue;
      say(MANAGER, BOSS, { say: answer.say || 'I have picked the team. Let us start.', why: answer.why });
      emit('hired', { team: team.map(({ name, role, task, personality, cares }) => ({ name, role, task, personality, cares })) });
      return;
    }
    throw new AiError('The Manager could not put a team together. Try writing the goal with more detail.');
  }

  async function agentTurn(agent, turn) {
    emit('thinking', { who: agent.name });
    const answer = await ask(
      'turn',
      turnPrompt(agent, team, goal),
      `${describeState(team, messages)}\n\nNow it is your turn, ${agent.name}. What do you say?`,
    );
    say(agent.name, resolveName(answer.to, agent.name), answer);
    agent.lastSpoke = turn;
    agent.done = answer.done === true;
    const decision = text(answer.decision, 300);
    if (decision && !agent.decisions.some((d) => sameName(d, decision))) agent.decisions.push(decision);
    emit('agent', { name: agent.name, doing: text(answer.doing, 80), done: agent.done, decisions: agent.decisions });
  }

  async function managerTurn(turnsLeft) {
    emit('thinking', { who: MANAGER, about: 'how the team is doing' });
    const hurry = turnsLeft <= team.length ? ' Time is almost over, so close the open points now.' : '';
    const answer = await ask(
      'check',
      checkPrompt(team, goal),
      `${describeState(team, messages)}\n\nCheck on the team now.${hurry}`,
    );
    say(MANAGER, resolveName(answer.to, MANAGER), answer);
    return answer.finished === true;
  }

  async function discuss() {
    const maxTurns = Math.min(60, 10 + team.length * 5);
    const checkEvery = Math.max(4, team.length + 1);
    let sinceCheck = 0;
    let failures = 0;

    for (let turn = 0; turn < maxTurns; turn++) {
      if (ai.usage.inr >= costLimit * TALK_SHARE) return 'cost';
      const allDone = team.every((a) => a.done);
      const next = pickNext(team, messages);
      try {
        if (allDone || next === MANAGER || sinceCheck >= checkEvery) {
          const finished = await managerTurn(maxTurns - turn);
          sinceCheck = 0;
          // The Manager cannot close before everyone has had a say.
          if (finished && team.every((a) => a.lastSpoke >= 0)) return 'finished';
        } else {
          await agentTurn(team.find((a) => a.name === next), turn);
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
    return 'turns';
  }

  try {
    await hire();
    const reason = await discuss();
    emit('thinking', { who: MANAGER, about: 'the final plan' });
    const answer = await ask(
      'final',
      finalPrompt(goal),
      `${describeState(team, messages, { recent: 60 })}\n\nWrite the final plan.`,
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
