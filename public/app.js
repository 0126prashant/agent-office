import { createScene } from './scene.js';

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
let picked = null;
let player = null;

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

function drawTeam() {
  $('team').replaceChildren(...[...team.values()].map((person) => {
    const button = el('button', { type: 'button', className: person.done ? 'done' : '', onclick: () => pick(person.name) },
      face(person.name),
      el('span', {}, person.name, el('small', { textContent: person.done ? 'Finished' : person.role })));
    button.dataset.name = person.name;
    button.setAttribute('aria-expanded', String(picked === person.name));
    button.setAttribute('aria-controls', 'person');
    return button;
  }));
  const done = [...team.values()].filter((person) => person.done).length;
  scene.setBoard(`${done} of ${team.size}`, done === 1 ? 'person finished' : 'people finished');

  const person = team.get(picked);
  $('person').hidden = !person;
  if (!person) return;
  $('person').replaceChildren(
    el('p', {}, el('strong', { textContent: person.name }), ` (${person.role})`),
    el('p', { textContent: `Job: ${person.task}` }),
    el('p', { textContent: `Nature: ${person.nature}` }),
    el('p', { textContent: `Cares about: ${person.cares}` }),
    ...(person.doing && !person.done ? [el('p', { textContent: `Now: ${person.doing}` })] : []),
    ...(person.decisions.length ? [el('p', { textContent: 'Decided so far:' }), bullets(person.decisions)] : [el('p', { textContent: 'No decisions yet.' })]));
}

function pick(name) {
  if (!team.has(name)) return;
  picked = picked === name ? null : name;
  const hadFocus = document.activeElement?.closest('#team');
  drawTeam();
  if (hadFocus) $('team').querySelector(`[data-name="${CSS.escape(name)}"]`).focus();
}

const scene = createScene($('scene'), { onPick: pick });

function hideBubble() {
  $('bubble').hidden = true;
  scene.mark('speaking', null);
}

function showBubble(name, text) {
  const bubble = $('bubble');
  bubble.querySelector('strong').textContent = name;
  bubble.querySelector('span').textContent = text;
  bubble.hidden = false;
  scene.mark('speaking', name);
  placeBubble(name);
}

/** Puts the bubble above the head, or beside it when there is no space above. */
function placeBubble(name) {
  const bubble = $('bubble');
  const room = $('room').getBoundingClientRect();
  const head = scene.headOf(name);
  const x = head.x * room.width;
  const above = head.top * room.height - bubble.offsetHeight - 10;
  const side = above < 4;
  const left = side ? x + room.width * 0.035 : Math.min(Math.max(x - bubble.offsetWidth / 2, 6), room.width - bubble.offsetWidth - 6);
  const middle = head.middle * room.height;
  const top = side ? Math.max(4, middle - bubble.offsetHeight / 2) : above;
  bubble.classList.toggle('side', side);
  bubble.style.left = `${left}px`;
  bubble.style.top = `${top}px`;
  bubble.style.setProperty('--tail', `${side ? middle - top : x - left}px`);
}

function addLine(line) {
  const chat = $('chat');
  const atBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
  chat.append(line);
  if (atBottom) chat.scrollTop = chat.scrollHeight;
}

const addNewsToChat = (title, text) => addLine(el('li', { className: 'news' },
  el('p', {}, el('strong', { textContent: `Surprise: ${title}` })), el('p', { textContent: text })));

function addToChat({ from, to, text, why }) {
  const listener = { Everyone: 'everyone', Boss: 'you' }[to] ?? to;
  addLine(el('li', {}, face(from), el('div', {},
    el('p', { className: 'who' }, el('strong', { textContent: from }), ` to ${listener}`),
    el('p', { className: 'said', textContent: text }),
    why ? more('Why?', el('p', { textContent: why })) : null)));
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
    ...(plan.surprises.length ? [el('h3', { textContent: 'Surprises and how the team dealt with them' }), bullets(plan.surprises.map((s) => `${s.what} ${s.fix}`))] : []),
    ...(plan.open.length ? [el('h3', { textContent: 'Still to decide' }), bullets(plan.open)] : []),
    el('p', { className: 'who', textContent: 'This is a simulation. Prices and bookings are made up.' }),
  ]);
  $('plan').hidden = false;
}

/** Long enough to read the words at an easy pace. */
const readingTime = (text) => 1100 + text.split(/\s+/).length * 230;

const show = {
  async message(message) {
    scene.mark('thinks', null);
    $('thinking').textContent = '';
    hideBubble();
    await scene.meet(message.from, message.to);
    scene.mark('alarmed', null);
    scene.setMood(message.from, message.mood);
    addToChat(message);
    if (player.fast) return;
    showBubble(message.from, message.text);
    await player.pause(readingTime(message.text));
  },
  async hired(data) {
    hideBubble();
    team = new Map(data.team.map((p, i) => [p.name, { ...p, color: COLORS[i], decisions: [], done: false }]));
    drawTeam();
    await scene.enter([...team.values()], player.pause);
  },
  async surprise({ title, text, affects }) {
    scene.mark('thinks', null);
    $('thinking').textContent = '';
    hideBubble();
    await scene.alarm(affects);
    addNewsToChat(title, text);
    if (player.fast) return;
    $('news').querySelector('strong').textContent = title;
    $('news').querySelector('span').textContent = text;
    $('news').hidden = false;
    await player.pause(readingTime(`${title} ${text}`));
    $('news').hidden = true;
  },
  agent({ name, doing, done, decisions }) {
    Object.assign(team.get(name), { doing, done, decisions });
    scene.setDone(name, done);
    const focused = document.activeElement?.closest('#team button')?.dataset.name;
    drawTeam();
    if (focused) $('team').querySelector(`[data-name="${CSS.escape(focused)}"]`)?.focus();
  },
  async plan(plan) {
    hideBubble();
    await scene.allHome();
    drawPlan(plan);
    $('plan').scrollIntoView({ block: 'nearest' });
  },
  end({ reason, message }) {
    if (!team.size) $('team').replaceChildren(el('p', { textContent: 'Nobody was hired.' }));
    finish(reason === 'error' ? `The work stopped: ${message}` : ENDINGS[reason]);
  },
};

/**
 * Plays events one by one, so each message can be read. The AI is usually
 * faster than a reader, so the office can run a little behind it.
 */
function createPlayer() {
  const queue = [];
  let busy = false;
  let cancelled = false;
  let wake = () => {};
  const self = {
    fast: false,
    pause: (ms) => self.fast || cancelled ? Promise.resolve() : new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => { clearTimeout(timer); resolve(); };
    }),
    add(event) {
      queue.push(event);
      if (!busy) play();
    },
    hurry() {
      self.fast = true;
      scene.hurry();
      wake();
    },
    cancel() {
      cancelled = true;
      queue.length = 0;
      wake();
    },
  };
  async function play() {
    busy = true;
    while (queue.length) {
      const { type, data } = queue.shift();
      if (type === 'thinking') {
        // Only worth showing when the office has caught up with the AI.
        if (!queue.length) {
          scene.mark('thinks', data.who);
          $('thinking').textContent = `${data.who} is thinking${data.about ? ` about ${data.about}` : ''}`;
        }
        continue;
      }
      await show[type](data);
      if (cancelled) return;
    }
    busy = false;
  }
  return self;
}

function receive({ type, data }) {
  if (type === 'cost') {
    $('cost').textContent = `Cost so far: ₹${data.inr.toFixed(2)} (${data.calls} AI calls)`;
    $('cost').hidden = false;
    return;
  }
  if (type === 'end') {
    stream.close();
    stream = null;
    $('stop').hidden = true;
    $('skip').hidden = false;
    $('skip').textContent = data.reason === 'error' ? 'Skip to the end' : 'Skip to the plan';
    if (data.reason === 'stopped') player.hurry();
  }
  player.add({ type, data });
}

function finish(message) {
  stream?.close();
  stream = null;
  runId = null;
  hideBubble();
  scene.mark('thinks', null);
  $('thinking').textContent = '';
  $('stop').hidden = true;
  $('skip').hidden = true;
  $('again').hidden = false;
  $('ending').textContent = message;
  $('ending').hidden = false;
}

function clearOffice() {
  player?.cancel();
  player = createPlayer();
  team = new Map();
  picked = null;
  scene.reset();
  scene.setBoard('Hiring', 'the team');
  hideBubble();
  $('chat').replaceChildren();
  $('team').replaceChildren(el('p', { textContent: 'The Manager is choosing people.' }));
  for (const id of ['news', 'plan', 'ending', 'cost', 'again', 'skip', 'person']) $(id).hidden = true;
}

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
      body: JSON.stringify({ goal, maxAgents: $('max-agents').value, costLimit: $('cost-limit').value, surprises: $('surprises').checked }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    clearOffice();
    runId = data.id;
    $('goal-shown').textContent = goal;
    $('start').hidden = true;
    $('office').hidden = false;
    $('stop').hidden = false;
    $('stop').disabled = false;
    stream = new EventSource(`/api/runs/${runId}/events`);
    stream.addEventListener('update', ({ data: raw }) => {
      receive(JSON.parse(raw));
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

$('skip').addEventListener('click', () => {
  $('skip').hidden = true;
  player.hurry();
});

$('again').addEventListener('click', () => {
  clearOffice();
  $('office').hidden = true;
  $('start').hidden = false;
  $('goal').focus();
});

window.addEventListener('resize', () => {
  const speaker = $('bubble').querySelector('strong').textContent;
  if (!$('bubble').hidden) placeBubble(speaker);
});

const status = await fetch('/api/status').then((r) => r.json());
if (status.practice) {
  $('notice').textContent = 'Practice mode: these are ready-made wedding replies, not real AI. No money is spent, and the cost shown is only an example.';
  $('notice').hidden = false;
} else if (!status.ready) {
  $('notice').textContent = 'No API key yet. Put your Muse key in the .env file, then press Start work.';
  $('notice').hidden = false;
}
