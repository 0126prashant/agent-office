import http from 'node:http';

/**
 * A pretend AI service with ready-made wedding replies. It is used by the tests
 * and by practice mode, so the app can be tried without a key or any cost.
 */
const TEAM = [
  { name: 'Meena', role: 'Guests', task: 'Confirm the guest count and their needs.', cares: 'every guest feeling welcome' },
  { name: 'Ravi', role: 'Catering', task: 'Choose the menu and the caterer.', cares: 'tasty food for all' },
  { name: 'Arjun', role: 'Budget', task: 'Keep all costs inside the budget.', cares: 'spending less' },
  { name: 'Kavya', role: 'Tents and decor', task: 'Arrange the tents, stage and flowers.', cares: 'a beautiful look' },
];
const LINES = {
  Meena: [
    { to: 'Ravi', say: 'We have 280 guests confirmed. Around 90 of them are pure veg.', why: 'Ravi needs the count to plan food.', decision: '280 guests, 90 pure veg', doing: 'Calling guests' },
    { to: 'Everyone', say: 'Many older guests are coming, so please keep some chairs near the stage.', why: 'Older guests cannot stand for long.', decision: '40 chairs near the stage for older guests', doing: 'Planning seats', done: true },
  ],
  Ravi: [
    { to: 'Arjun', say: 'I want two food counters, veg and non-veg. It will cost 4 lakh 20 thousand.', why: 'Mixing both would upset the veg guests.', decision: '', doing: 'Comparing caterers' },
    { to: 'Arjun', say: 'Fine, I will drop two starters. That brings it to 3 lakh 80 thousand, but both counters stay.', why: 'I can save money without hurting the main food.', decision: 'Two food counters for 3,80,000 rupees', doing: 'Booking the caterer', done: true },
    { to: 'Everyone', say: 'Oh no, not today! Okay, I called another caterer. Same menu, but it costs 15 thousand more.', why: 'We cannot have a wedding without food.', decision: 'New caterer for 3,95,000 rupees, replaces the old one', doing: 'Booking the new caterer', mood: 'worried', done: true },
  ],
  Arjun: [
    { to: 'Ravi', say: 'That is too high. I can give you 3 lakh 80 thousand and not more.', why: 'The tent still has to be paid for.', mood: 'annoyed', decision: 'Food limit is 3,80,000 rupees', doing: 'Checking costs' },
    { to: 'Kavya', say: 'Kavya, the decor has to stay under 2 lakh 50 thousand.', why: 'We need to keep some money for surprises.', decision: 'Decor limit is 2,50,000 rupees', doing: 'Adding up costs', done: true },
  ],
  Kavya: [
    { to: 'Arjun', say: 'Real flowers alone cost 1 lakh. Can I use real ones only on the stage?', why: 'The stage is in all the photos.', decision: '', doing: 'Pricing flowers' },
    { to: 'Everyone', say: 'Decided. Real flowers on the stage, cloth decor in the tent. The total is 2 lakh 40 thousand.', why: 'It looks good and fits the limit.', mood: 'happy', decision: 'Tent and decor for 2,40,000 rupees', doing: 'Booking the tent', done: true },
  ],
};
const PLAN = {
  title: 'Wedding plan for 280 guests',
  summary: 'The team planned the food, tent and seating. Both food counters stay and the decor is inside its limit.',
  sections: [
    { heading: 'Food', points: ['Two counters, veg and non-veg.', 'Two starters were dropped to save money.'] },
    { heading: 'Tent and decor', points: ['Real flowers on the stage only.', 'Cloth decor inside the tent.'] },
  ],
  surprises: [{ what: 'The caterer cancelled.', fix: 'Ravi found another one for 15,000 rupees more.' }],
  costs: [{ item: 'Food', amount: 395000 }, { item: 'Tent and decor', amount: 240000 }],
  open: ['The wedding date is not fixed yet.'],
};

export function startFakeAi({ delayMs = 0, override } = {}) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push(body);
    const kind = body.prompt_cache_key.replace('agent-office-', '');
    const [{ content: system }, { content: user }] = body.messages;
    await new Promise((resolve) => setTimeout(resolve, delayMs));

    const special = override?.({ kind, system, user, body, count: requests.length });
    if (special?.status) {
      res.writeHead(special.status);
      return res.end('{}');
    }
    let answer = special;
    const language = system.includes('written only in English letters') ? 'Hinglish' : system.includes('written in Devanagari letters') ? 'Hindi' : null;
    if (answer === undefined && kind === 'translate') {
      answer = { texts: JSON.parse(user).texts.map((t) => `[${language ?? 'English'}] ${t.replace(/^\[\w+\] /, '')}`) };
    }
    if (answer === undefined && kind === 'hire') {
      const max = Number(system.match(/between 1 and (\d+)/)[1]);
      answer = { say: 'I picked a small team for this wedding. Let us start with the guest count.', why: 'These are the jobs a wedding needs.', team: TEAM.slice(0, max) };
    }
    const bossLine = user.split('\n').findLast((line) => / to \w+: /.test(line) && !line.startsWith('-'));
    if (answer === undefined && ['turn', 'check'].includes(kind) && bossLine?.startsWith('Boss to ')) {
      answer = { to: 'Boss', say: 'Got it, boss. I will take care of that right away.', why: 'The boss decides.', decision: kind === 'turn' ? 'Do what the boss asked' : '', mood: 'happy', done: true, finished: true };
    }
    if (answer === undefined && kind === 'turn') {
      const name = system.match(/^You are (\w+)/)[1];
      const before = (user.match(new RegExp(`^${name} to `, 'gm')) ?? []).length;
      answer = LINES[name][Math.min(before, LINES[name].length - 1)];
    }
    if (answer === undefined && kind === 'surprise') {
      answer = /^Ravi \(.*\n  - Two/m.test(user)
        ? { title: 'The caterer cancelled', text: 'The caterer just called. Their kitchen has flooded, so they cannot cook for the wedding.', affects: 'Ravi' }
        : { title: 'Twenty more guests', text: 'Twenty more relatives just said they are coming.', affects: 'Meena' };
    }
    if (answer === undefined && kind === 'check') {
      const finished = !user.includes('still working');
      answer = { to: 'Everyone', say: finished ? 'Great work. Everything is settled, I will write the plan.' : 'Good progress. Please close your open points.', why: 'I want us to finish on time.', finished };
    }
    if (answer === undefined) answer = PLAN;
    if (language && answer.say) answer = { ...answer, say: `[${language}] ${answer.say}` };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) } }],
      usage: { prompt_tokens: 1500, completion_tokens: 300 },
    }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() });
    });
  });
}
