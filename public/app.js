const $ = (id) => document.getElementById(id);
const MANAGER = 'Manager';
const COLORS = ['#a8482b', '#2c6fae', '#7a4fa3', '#8a6410', '#b03a68', '#3f7a34', '#1f7580', '#6a5a4a', '#4d5bb5', '#944d8a'];
const ENDINGS = {
  finished: 'The team finished its work.',
  cost: 'The team stopped talking because the cost limit was close. The plan uses what they had decided by then.',
  turns: 'The team ran out of talking time. The plan uses what they had decided by then.',
  stopped: 'You stopped the team.',
};

let runId = null;
let stream = null;
let team = new Map();

/** Builds an element. Text is always added as plain text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child != null));
  return node;
}

function face(name) {
  const node = el('span', { className: 'face', textContent: name[0].toUpperCase() });
  node.setAttribute('aria-hidden', 'true');
  node.style.setProperty('--person', team.get(name)?.color ?? '#0b6b5b');
  return node;
}

const more = (title, ...children) => el('details', {}, el('summary', { textContent: title }), ...children);
const bullets = (items) => el('ul', {}, ...items.map((item) => el('li', { textContent: item })));
const rupees = (amount) => `₹${Math.round(amount).toLocaleString('en-IN')}`;

/** Follows the chat only if the reader is already at the bottom. */
function keepInView(change) {
  const atBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
  change();
  if (atBottom) window.scrollTo({ top: document.body.scrollHeight });
}

function drawPerson(person) {
  const card = el('li', { className: person.done ? 'done' : '' },
    el('div', { className: 'person' }, face(person.name),
      el('div', {}, el('p', {}, el('strong', { textContent: person.name })), el('p', { textContent: person.role }))),
    el('p', { className: 'doing', textContent: person.done ? 'Finished' : person.doing || 'Just joined' }),
    more('Job and decisions',
      el('p', { textContent: person.task }),
      el('p', { textContent: `Cares about: ${person.cares}` }),
      person.decisions.length ? bullets(person.decisions) : el('p', { textContent: 'No decisions yet.' })));
  if (person.card) {
    card.querySelector('details').open = person.card.querySelector('details').open;
    person.card.replaceWith(card);
  }
  person.card = card;
  return card;
}

function drawPlan(plan) {
  const total = plan.costs.reduce((sum, cost) => sum + cost.amount, 0);
  const row = (kind, item, amount) => el('tr', {}, el(kind, { textContent: item }), el(kind, { textContent: amount }));
  $('plan').replaceChildren(...[
    el('h2', { textContent: plan.title }),
    el('p', { textContent: plan.summary }),
    ...plan.sections.flatMap((s) => [el('h3', { textContent: s.heading }), bullets(s.points)]),
    ...(plan.costs.length ? [el('h3', { textContent: 'Costs' }), el('table', {},
      el('tbody', {}, ...plan.costs.map((c) => row('td', c.item, rupees(c.amount)))),
      el('tfoot', {}, row('th', 'Total', rupees(total))))] : []),
    ...(plan.open.length ? [el('h3', { textContent: 'Still to decide' }), bullets(plan.open)] : []),
    el('p', { className: 'who', textContent: 'This is a simulation. Prices and bookings are made up.' }),
  ]);
  $('plan').hidden = false;
}

function finish(message) {
  stream?.close();
  stream = null;
  runId = null;
  $('thinking').hidden = true;
  $('stop').hidden = true;
  $('again').hidden = false;
  $('ending').textContent = message;
  $('ending').hidden = false;
}

const show = {
  thinking({ who, about }) {
    $('thinking').textContent = `${who} is thinking${about ? ` about ${about}` : ''}`;
    $('thinking').hidden = false;
  },
  message({ from, to, text, why }) {
    $('thinking').hidden = true;
    $('chat').append(el('li', {}, face(from), el('div', {},
      el('p', { className: 'who' }, el('strong', { textContent: from }), ` to ${to === 'Everyone' ? 'everyone' : to}`),
      el('p', { className: 'said', textContent: text }),
      why ? more('Why?', el('p', { textContent: why })) : null)));
  },
  hired(data) {
    team = new Map(data.team.map((p, i) => [p.name, { ...p, color: COLORS[i], decisions: [], done: false }]));
    $('team').replaceChildren(...[...team.values()].map(drawPerson));
  },
  agent({ name, doing, done, decisions }) {
    drawPerson(Object.assign(team.get(name), { doing, done, decisions }));
  },
  cost({ inr, calls }) {
    $('cost').textContent = `Cost so far: ₹${inr.toFixed(2)} (${calls} AI calls)`;
    $('cost').hidden = false;
  },
  plan: drawPlan,
  end({ reason, message }) {
    if (!team.size) $('team').replaceChildren(el('li', { className: 'waiting', textContent: 'Nobody was hired.' }));
    finish(reason === 'error' ? `The work stopped: ${message}` : ENDINGS[reason]);
  },
};

$('start').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter ?? $('start').querySelector('button');
  button.disabled = true;
  $('error').textContent = '';
  try {
    const goal = $('goal').value;
    const response = await fetch('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal, maxAgents: $('max-agents').value, costLimit: $('cost-limit').value }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    runId = data.id;
    $('goal-shown').textContent = goal;
    $('start').hidden = true;
    $('office').hidden = false;
    $('stop').hidden = false;
    $('stop').disabled = false;
    stream = new EventSource(`/api/runs/${runId}/events`);
    stream.addEventListener('update', ({ data: raw }) => {
      const update = JSON.parse(raw);
      keepInView(() => show[update.type](update.data));
    });
    stream.onerror = () => {
      if (stream?.readyState === EventSource.CLOSED) finish('The connection to the app was lost. Check that it is still running.');
    };
  } catch (err) {
    $('error').textContent = err instanceof TypeError ? 'The app is not running. Start it again and retry.' : err.message;
  } finally {
    button.disabled = false;
  }
});

$('stop').addEventListener('click', () => {
  $('stop').disabled = true;
  fetch(`/api/runs/${runId}/stop`, { method: 'POST' }).catch(() => finish('The connection to the app was lost.'));
});

$('again').addEventListener('click', () => {
  team = new Map();
  $('chat').replaceChildren();
  $('team').replaceChildren(el('li', { className: 'waiting', textContent: 'The Manager is hiring.' }));
  for (const id of ['office', 'plan', 'ending', 'cost', 'again']) $(id).hidden = true;
  $('start').hidden = false;
  $('goal').focus();
});

const status = await fetch('/api/status').then((r) => r.json());
if (status.practice) {
  $('notice').textContent = 'Practice mode: these are ready-made wedding replies, not real AI. No money is spent, and the cost shown is only an example.';
  $('notice').hidden = false;
} else if (!status.ready) {
  $('notice').textContent = 'No API key yet. Put your Muse key in the .env file, then press Start work.';
  $('notice').hidden = false;
}
