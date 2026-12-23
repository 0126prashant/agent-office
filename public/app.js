import { createScene } from './scene.js';

const $ = (id) => document.getElementById(id);
const BOSS = 'Boss';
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
  if (name === BOSS) node.textContent = 'Y';
  node.style.setProperty('--person', name === BOSS ? '#3a2f5c' : team.get(name)?.color ?? '#0b6b5b');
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
    ...(person.nature ? [el('p', { textContent: `Nature: ${person.nature}` })] : []),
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
  bubble.querySelector('strong').textContent = name === BOSS ? 'You' : name;
  bubble.speaker = name;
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
  const speaker = from === BOSS ? 'You' : from;
  addLine(el('li', {}, face(from), el('div', {},
    el('p', { className: 'who' }, el('strong', { textContent: speaker }), ` to ${listener}`),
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
    ...(plan.surprises?.length ? [el('h3', { textContent: 'Surprises and how the team dealt with them' }), bullets(plan.surprises.map((s) => `${s.what} ${s.fix}`))] : []),
    ...(plan.open.length ? [el('h3', { textContent: 'Still to decide' }), bullets(plan.open)] : []),
    el('p', { className: 'who', textContent: 'This is a simulation. Prices and bookings are made up.' }),
  ]);
  $('plan').hidden = false;
}

/** Long enough to read the words at an easy pace. */
const readingTime = (text) => 1100 + text.split(/\s+/).length * 230;

const show = {
  async message(message) {
    player.saw();
    if (message.from === BOSS) {
      player.bossWaits(false);
      if (!$('boss-text').value) $('boss-note').textContent = '';
    }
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
    drawListeners();
    await scene.enter([...team.values()], player.pause);
  },
  async surprise({ title, text, affects }) {
    player.saw();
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
  cost({ inr, calls }) {
    $('cost').textContent = `Cost so far: ₹${inr.toFixed(2)} (${calls} AI calls)`;
    $('cost').hidden = false;
  },
  closing() {
    closeBossBox('The team has finished talking. The Manager is writing the plan.');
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
 * Plays events one by one, so each message can be read. While a run is live, the
 * server is told what has been seen, and the AI waits if it gets too far ahead.
 */
function createPlayer({ live }) {
  const queue = [];
  let busy = false;
  let cancelled = false;
  let speed = 1;
  let current = -1;
  let fastUntil = -1;
  let wake = () => {};
  let bossWaiting = false;
  const holds = new Set();
  const isHeld = () => holds.size > 0 && !self.fast && !cancelled;
  const sleep = (ms) => new Promise((resolve) => {
    const timer = Number.isFinite(ms) ? setTimeout(resolve, ms) : 0;
    wake = () => { clearTimeout(timer); resolve(); };
  });

  const self = {
    fast: false,
    live,
    async pause(ms) {
      let left = ms;
      while (left > 0 && !self.fast && !cancelled && !bossWaiting) {
        if (isHeld()) {
          await sleep(Infinity);
          continue;
        }
        const started = performance.now();
        const speedNow = speed;
        await sleep(left / speedNow);
        left -= (performance.now() - started) * speedNow + 1;
      }
    },
    add(event) {
      queue.push(event);
      if (!busy) play();
    },
    /** Cuts the reading time short until the boss has been heard. */
    bossWaits(on) {
      bossWaiting = on;
      wake();
    },
    /** Waits for as long as any reason to hold is on. */
    hold(reason, on) {
      if (on) holds.add(reason);
      else holds.delete(reason);
      scene.hold(isHeld());
      wake();
    },
    isPaused: () => holds.has('pause'),
    setSpeed(value) {
      speed = value;
      scene.setSpeed(value);
      wake();
    },
    hurry() {
      fastUntil = Infinity;
      self.fast = true;
      scene.hold(false);
      scene.hurry(true);
      wake();
    },
    /** Shows everything up to this event at once. Used after a page refresh. */
    catchUp(id) {
      self.hurry();
      fastUntil = id;
    },
    saw() {
      if (live) send('seen', { id: current }).catch(() => {});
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
      while (isHeld()) await sleep(Infinity);
      if (cancelled) return;
      const { id, type, data } = queue.shift();
      current = id;
      if (self.fast && id > fastUntil) {
        self.fast = false;
        scene.hurry(false);
      }
      if (type === 'thinking') {
        // Only worth showing when the office has caught up with the AI.
        if (!queue.length) {
          scene.mark('thinks', data.who);
          $('thinking').textContent = `${data.who} is thinking${data.about ? ` about ${data.about}` : ''}`;
        }
        continue;
      }
      await show[type]?.(data);
      if (cancelled) return;
    }
    busy = false;
  }
  return self;
}

async function send(action, body) {
  const response = await fetch(`/api/runs/${runId}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!response.ok) throw new Error((await response.json()).error);
}

function drawListeners() {
  const chosen = $('boss-to').value;
  $('boss-to').replaceChildren(...['Everyone', 'Manager', ...team.keys()].map((name) =>
    el('option', { value: name, textContent: team.has(name) ? `${name} (${team.get(name).role})` : name })));
  if (chosen) $('boss-to').value = chosen;
}

function closeBossBox(note) {
  for (const field of $('boss').querySelectorAll('input, select, button')) field.disabled = true;
  $('boss-note').textContent = note;
  player.hold('typing', false);
}

function receive(event) {
  if (event.type === 'end') {
    stream.close();
    stream = null;
    $('stop').hidden = true;
    if (event.data.reason === 'stopped') player.hurry();
  }
  player.add(event);
}

function finish(message) {
  stream?.close();
  stream = null;
  runId = null;
  hideBubble();
  $('controls').hidden = true;
  $('boss').hidden = true;
  scene.mark('thinks', null);
  $('thinking').textContent = '';
  $('stop').hidden = true;
  $('again').hidden = false;
  $('ending').textContent = message;
  $('ending').hidden = false;
}

function openOffice(goal, { live }) {
  clearOffice({ live });
  $('goal-shown').textContent = live ? goal : `Replay: ${goal}`;
  for (const id of ['start', 'saved']) $(id).hidden = true;
  for (const id of ['office', 'controls']) $(id).hidden = false;
  $('boss').hidden = !live;
  $('stop').hidden = !live;
  $('stop').disabled = false;
  $('again').hidden = live;
  scrollTo(0, 0);
}

function watch(id) {
  runId = id;
  stream = new EventSource(`/api/runs/${id}/events`);
  stream.addEventListener('update', ({ data }) => receive(JSON.parse(data)));
  stream.onerror = () => {
    if (stream?.readyState === EventSource.CLOSED) finish('The connection to the app was lost. Check that it is still running.');
  };
}

function clearOffice({ live = false } = {}) {
  player?.cancel();
  player = createPlayer({ live });
  team = new Map();
  picked = null;
  scene.reset();
  scene.setBoard('Hiring', 'the team');
  player.setSpeed(Number($('speed').value));
  $('pause').textContent = 'Pause';
  $('boss').reset();
  $('boss-note').textContent = '';
  for (const field of $('boss').querySelectorAll('input, select, button')) field.disabled = false;
  drawListeners();
  hideBubble();
  $('chat').replaceChildren();
  $('team').replaceChildren(el('p', { textContent: 'The Manager is choosing people.' }));
  for (const id of ['news', 'plan', 'ending', 'cost', 'again', 'person']) $(id).hidden = true;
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
    openOffice(goal, { live: true });
    watch(data.id);
  } catch (err) {
    $('error').textContent = err instanceof TypeError ? 'The app is not running. Start it again and retry.' : err.message;
  } finally {
    button.disabled = false;
  }
});

$('stop').addEventListener('click', () => {
  $('stop').disabled = true;
  send('stop').catch(() => finish('The connection to the app was lost.'));
});

$('pause').addEventListener('click', () => {
  const pause = !player.isPaused();
  player.hold('pause', pause);
  $('pause').textContent = pause ? 'Continue' : 'Pause';
});

$('speed').addEventListener('change', () => player.setSpeed(Number($('speed').value)));

$('skip').addEventListener('click', () => {
  player.hold('typing', false);
  player.hold('pause', false);
  player.hurry();
  $('pause').textContent = 'Pause';
  if (player.live && runId) send('skip').catch(() => {});
});

// The team waits while the boss is writing.
$('boss-text').addEventListener('input', () => {
  const writing = $('boss-text').value.trim() !== '';
  player.hold('typing', writing);
  $('boss-note').textContent = writing ? 'The team is waiting for you.' : '';
});

$('boss').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('boss-text').value.trim();
  if (!text) return;
  try {
    await send('say', { to: $('boss-to').value, text });
    $('boss-text').value = '';
    $('boss-note').textContent = 'Sent. You are on your way to them.';
    player.bossWaits(true);
    player.hold('typing', false);
    if (player.isPaused()) $('pause').click();
  } catch (err) {
    $('boss-note').textContent = err instanceof TypeError ? 'The app is not running, so this was not sent.' : err.message;
    player.hold('typing', false);
  }
});

$('again').addEventListener('click', () => {
  clearOffice();
  $('office').hidden = true;
  $('start').hidden = false;
  $('goal').focus();
  drawSaved();
});

window.addEventListener('resize', () => {
  if (!$('bubble').hidden) placeBubble($('bubble').speaker);
});

async function replay(name) {
  const response = await fetch(`/api/saved/${name}`);
  if (!response.ok) {
    drawSaved();
    return;
  }
  const { goal, events } = await response.json();
  openOffice(goal, { live: false });
  for (const event of events) player.add(event);
}

async function drawSaved() {
  const saved = await fetch('/api/saved').then((r) => r.json()).catch(() => []);
  $('saved').hidden = !saved.length || !$('office').hidden;
  $('saved').querySelector('ul').replaceChildren(...saved.map((run) => {
    const when = new Date(run.savedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    return el('li', {}, el('button', { type: 'button', onclick: () => replay(run.name) },
      el('span', { textContent: run.goal }),
      el('small', { textContent: `${when}, ${run.people} ${run.people === 1 ? 'person' : 'people'}${run.finished ? '' : ', not finished'}` })));
  }));
}

const status = await fetch('/api/status').then((r) => r.json());
if (status.practice) {
  $('notice').textContent = 'Practice mode: these are ready-made wedding replies, not real AI. No money is spent, and the cost shown is only an example.';
  $('notice').hidden = false;
} else if (!status.ready) {
  $('notice').textContent = 'No API key yet. Put your Muse key in the .env file, then press Start work.';
  $('notice').hidden = false;
}
if (status.running) {
  openOffice(status.running.goal, { live: true });
  player.catchUp(status.running.lastEvent);
  watch(status.running.id);
} else {
  drawSaved();
}
