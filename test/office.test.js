import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAi, extractJson } from '../src/ai.js';
import { pickNext, readTeam, runOffice } from '../src/office.js';
import { translateTexts } from '../src/translate.js';
import { startFakeAi } from './fake-ai.js';

async function run(t, { override, onEvent, ...options } = {}) {
  const fake = await startFakeAi({ override });
  t.after(fake.close);
  const stop = new AbortController();
  const events = [];
  await runOffice({
    goal: 'Arrange a wedding for 300 guests',
    config: { apiKey: 'x', baseUrl: fake.url, model: 'm', priceIn: 0.07, priceOut: 0.35, usdToInr: 90 },
    signal: stop.signal,
    emit: (type, data) => {
      events.push({ type, data });
      onEvent?.(type, data, stop);
    },
    aiOptions: { retryDelayMs: 1 },
    ...options,
  });
  assert.equal(events.filter((e) => e.type === 'end').length, 1);
  assert.equal(events.at(-1).type, 'end');
  return { events, requests: fake.requests, of: (type) => events.filter((e) => e.type === type).map((e) => e.data) };
}

test('a full run hires, talks and writes a plan', async (t) => {
  const { of } = await run(t);
  assert.equal(of('hired')[0].team.length, 4);
  assert.deepEqual(of('end')[0], { reason: 'finished' });
  const speakers = new Set(of('message').map((m) => m.from));
  assert.deepEqual([...speakers].sort(), ['Arjun', 'Kavya', 'Manager', 'Meena', 'Ravi']);
  assert.equal(of('plan')[0].costs.length, 2);
  assert.ok(of('cost').at(-1).inr > 0);
});

test('a team of one works', async (t) => {
  const { of } = await run(t, { maxAgents: 1 });
  assert.equal(of('hired')[0].team.length, 1);
  assert.deepEqual(of('end')[0], { reason: 'finished' });
});

test('surprises reopen the work and the person hit by them answers first', async (t) => {
  const { events, of } = await run(t);
  assert.equal(of('surprise').length, 2);
  events.forEach((event, i) => {
    if (event.type !== 'surprise') return;
    const later = events.slice(i + 1);
    assert.equal(later.find((e) => e.type === 'agent').data.done, false);
    assert.equal(later.find((e) => e.type === 'message').data.from, event.data.affects);
  });
  assert.equal(of('plan')[0].surprises.length, 1);
});

test('surprises can be turned off, and a failed one does not stop the work', async (t) => {
  assert.equal((await run(t, { surprises: false })).of('surprise').length, 0);
  const failed = await run(t, { override: ({ kind }) => (kind === 'surprise' ? {} : undefined) });
  assert.equal(failed.of('surprise').length, 0);
  assert.equal(failed.of('end')[0].reason, 'finished');
});

test('a finished person given new work gets to answer before the Manager speaks again', async (t) => {
  let asked = false;
  const { of } = await run(t, {
    surprises: false,
    override: ({ kind, user }) => {
      if (kind !== 'check' || asked || user.includes('still working')) return undefined;
      asked = true;
      return { to: 'Ravi', say: 'Please add a kids menu.', needs_answer: true, finished: false };
    },
  });
  const messages = of('message');
  const i = messages.findIndex((m) => m.text === 'Please add a kids menu.');
  assert.ok(i > 0);
  assert.equal(messages[i + 1].from, 'Ravi');
});

test('the boss gets an answer from the person spoken to, and from the Manager when speaking to everyone', async (t) => {
  for (const [to, answeredBy] of [['Kavya', 'Kavya'], ['Everyone', 'Manager'], ['Nobody', 'Manager']]) {
    const inbox = [];
    const { of } = await run(t, {
      inbox,
      onEvent: (type, data) => type === 'message' && data.from === 'Arjun' && !inbox.sent && (inbox.sent = inbox.push({ to, text: 'Use only yellow flowers.' })),
    });
    const messages = of('message');
    const i = messages.findIndex((m) => m.from === 'Boss');
    assert.equal(messages[i + 1].from, answeredBy);
    assert.equal(messages[i + 1].to, 'Boss');
    assert.equal(of('end')[0].reason, 'finished');
  }
});

test('the boss can still speak after the Manager says the work is finished', async (t) => {
  const inbox = [];
  const { events, of } = await run(t, {
    inbox,
    onEvent: (type, data) => type === 'message' && data.text.startsWith('Great work') && !inbox.sent && (inbox.sent = inbox.push({ to: 'Ravi', text: 'Add ice cream.' })),
  });
  const messages = of('message');
  const i = messages.findIndex((m) => m.from === 'Boss');
  assert.equal(messages[i + 1].from, 'Ravi');
  assert.equal(events.filter((e) => e.type === 'closing').length, 1);
  assert.equal(of('plan').length, 1);
});

test('the team waits for the viewer before every turn', async (t) => {
  let waiting = 0;
  const { of } = await run(t, { waitForViewer: async () => { waiting++; } });
  assert.ok(waiting >= of('message').length - 1);
});

test('the language can change in the middle of a run', async (t) => {
  const settings = { language: 'hinglish' };
  const { of, requests } = await run(t, {
    settings, surprises: false,
    onEvent: (type, data) => type === 'message' && data.from === 'Arjun' && (settings.language = 'hindi'),
  });
  const languages = of('message').map((m) => m.language);
  assert.equal(languages[0], 'hinglish');
  assert.equal(languages.at(-1), 'hindi');
  assert.deepEqual([...new Set(languages)], ['hinglish', 'hindi']);
  assert.equal(of('plan')[0].language, 'hindi');
  assert.match(requests.at(-1).messages[0].content, /Devanagari letters/);
});

test('the boss can set tones, and the Manager cannot undo them', async (t) => {
  const settings = {};
  const { of, requests } = await run(t, {
    settings, surprises: false,
    onEvent: (type) => type === 'hired' && (settings.toneChanges.push({ who: 'Ravi', tone: 'angry' })),
    override: ({ kind }) => (kind === 'check' ? {
      to: 'Everyone', say: 'Be nice.', finished: true, tones: [{ name: 'Ravi', tone: 'polite' }, { name: 'Kavya', tone: 'funny' }, { name: 'Meena', tone: 'rude' }],
    } : undefined),
  });
  assert.equal(of('tones')[0].now.Ravi, 'angry');
  const last = of('tones').at(-1).now;
  assert.deepEqual([last.Ravi, last.Kavya, last.Meena], ['angry', 'funny', 'normal']);
  const ravi = requests.find((r) => r.messages[0].content.startsWith('You are Ravi'));
  assert.match(ravi.messages[0].content, /lost your temper\. Use short/);
});

test('one tone for everyone includes the Manager, and auto hands it back', async (t) => {
  const settings = { tone: 'sarcastic' };
  const { of } = await run(t, {
    settings, surprises: false,
    onEvent: (type) => type === 'hired' && settings.toneChanges.push({ who: 'Everyone', tone: 'auto' }),
  });
  assert.ok(Object.values(of('hired')[0].now).every((tone) => tone === 'sarcastic'));
  assert.ok(Object.values(of('tones')[0].now).every((tone) => tone === 'normal'));
});

test('in blame mode people accuse each other, the accused answers, and there is a verdict', async (t) => {
  const plain = await run(t, { surprises: false });
  assert.ok(plain.of('message').every((m) => !m.blames));
  assert.ok(plain.requests.every((r) => !/Blame mode is on/.test(r.messages[0].content)));

  let first = true;
  const { of, requests } = await run(t, {
    surprises: false, settings: { blame: true },
    override: ({ kind, system }) => {
      if (kind === 'final') return { title: 'Plan', summary: 'Done.', verdict: { name: 'ravi', reason: 'He forgot the spoons.', punishment: 'Tea for all' } };
      if (kind === 'check') return { to: 'Everyone', say: 'All good.', finished: true, blame_mode: 'off' };
      if (kind !== 'turn' || !first || !system.startsWith('You are Meena')) return undefined;
      first = false;
      return { to: 'Everyone', say: 'Kavya made it late.', blames: 'Kavya' };
    },
  });
  assert.deepEqual(of('blame'), [{ on: true }]);
  const talk = of('message');
  const at = talk.findIndex((m) => m.blames === 'Kavya');
  assert.equal(talk[at].to, 'Kavya');
  assert.equal(talk[at + 1].from, 'Kavya');
  assert.ok(requests.some((r) => /Blame mode is on/.test(r.messages[0].content)));
  assert.deepEqual(talk.slice(-2).map((m) => m.from), ['Kavya', 'Manager']);
  assert.match(requests.at(-3).messages[0].content, /time to make up/);
  assert.deepEqual(of('plan')[0].verdict, { name: 'Ravi', reason: 'He forgot the spoons.', punishment: 'Tea for all' });
  assert.equal(of('end')[0].reason, 'finished');
});

test('blame mode can be turned on by asking the Manager', async (t) => {
  const inbox = [];
  const settings = {};
  const { of } = await run(t, {
    inbox, settings, surprises: false,
    onEvent: (type) => type === 'hired' && inbox.push({ to: 'Manager', text: 'Let them blame each other' }),
    override: ({ kind, user }) => (kind === 'check' && !settings.blame && /blame each other/.test(user) ? { to: 'Boss', say: 'Okay.', blame_mode: 'on' } : undefined),
  });
  assert.equal(of('blame')[0].on, true);
});

test('translating keeps the order, and a wrong count is tried again in smaller parts', async (t) => {
  let first = true;
  const fake = await startFakeAi({ override: ({ kind }) => {
    if (kind !== 'translate' || !first) return undefined;
    first = false;
    return { texts: ['only one'] };
  } });
  t.after(fake.close);
  const ai = createAi({ apiKey: 'x', baseUrl: fake.url, model: 'm', priceIn: 1, priceOut: 1, usdToInr: 90 });
  const texts = Array.from({ length: 45 }, (_, i) => `text ${i}`);
  const done = await translateTexts(ai, texts, 'hinglish', new AbortController().signal);
  assert.deepEqual(done, texts.map((text) => `[Hinglish] ${text}`));
});

test('everyone in a team has a different nature', () => {
  const team = readTeam({ team: Array.from({ length: 10 }, (_, i) => ({ name: `P${i}`, task: 'y' })) }, 10);
  assert.equal(new Set(team.map((a) => a.nature.label)).size, 10);
});

test('the team never goes above the limit and names stay unique', () => {
  const person = (name) => ({ name, role: 'x', task: 'y' });
  const many = Array.from({ length: 15 }, (_, i) => person(`P${i}`));
  assert.equal(readTeam({ team: many }, 10).length, 10);
  assert.deepEqual(readTeam({ team: [person('Asha'), person('asha'), person('Manager'), {}] }, 10).map((a) => a.name), ['Asha']);
});

test('endless talking is stopped and still gives a plan', async (t) => {
  const { of } = await run(t, {
    override: ({ kind }) =>
      kind === 'turn' ? { to: 'Ravi', say: 'What do you think?', done: false }
      : kind === 'check' ? { to: 'Everyone', say: 'Keep going.', finished: false }
      : undefined,
  });
  assert.equal(of('end')[0].reason, 'turns');
  assert.equal(of('plan').length, 1);
});

test('the cost limit stops the talking', async (t) => {
  const { of } = await run(t, { costLimit: 0.1 });
  assert.equal(of('end')[0].reason, 'cost');
  assert.equal(of('plan').length, 1);
});

test('stopping ends the run without a plan', async (t) => {
  const { of } = await run(t, { onEvent: (type, _data, stop) => type === 'hired' && stop.abort(new Error('stop')) });
  assert.equal(of('end')[0].reason, 'stopped');
  assert.equal(of('plan').length, 0);
});

test('a wrong key gives a clear message at once', async (t) => {
  const { of, requests } = await run(t, { override: () => ({ status: 401 }) });
  assert.match(of('end')[0].message, /key was not accepted/);
  assert.equal(requests.length, 1);
});

test('busy service and empty answers are tried again', async (t) => {
  const { of, requests } = await run(t, {
    override: ({ count }) => (count === 1 ? { status: 429 } : count === 2 ? '' : undefined),
  });
  assert.equal(of('end')[0].reason, 'finished');
  assert.ok(requests[2].max_tokens > requests[1].max_tokens);
});

test('two people cannot talk only to each other forever', () => {
  const team = ['A', 'B', 'C'].map((name) => ({ name, done: false, lastSpoke: name === 'C' ? -1 : 5 }));
  const messages = [['A', 'B'], ['B', 'A'], ['A', 'B'], ['B', 'A']].map(([from, to]) => ({ from, to }));
  assert.equal(pickNext(team, messages.slice(0, 2)), 'A');
  assert.equal(pickNext(team, messages), 'C');
});

test('a finished person is only called back for a real question', () => {
  const team = [{ name: 'A', done: true, lastSpoke: 1 }, { name: 'B', done: false, lastSpoke: 2 }, { name: 'C', done: false, lastSpoke: 0 }];
  assert.equal(pickNext(team, [{ from: 'B', to: 'A', needsAnswer: false }]), 'C');
  assert.equal(pickNext(team, [{ from: 'B', to: 'A', needsAnswer: true }]), 'A');
});

test('JSON is found inside extra text', () => {
  assert.deepEqual(extractJson('Sure! ```json\n{"say": "a } b"}\n```'), { say: 'a } b' });
  assert.equal(extractJson('no json'), null);
});
