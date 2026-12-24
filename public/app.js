import { createScene } from './scene.js';
import { createSound, createSpeaker } from './sound.js';
import { createWords } from './words.js';

const $ = (id) => document.getElementById(id);
const BOSS = 'Boss';
const COLORS = ['#a8482b', '#2c6fae', '#7a4fa3', '#8a6410', '#b03a68', '#3f7a34', '#1f7580', '#6a5a4a', '#4d5bb5', '#944d8a'];
const TONES = {
  auto: 'The Manager decides', normal: 'Normal', angry: 'Angry', sarcastic: 'Sarcastic', funny: 'Funny',
  polite: 'Polite', dramatic: 'Dramatic', strict: 'Strict',
};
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
/** How everyone talks now, and what the boss chose. Runs saved before this existed have neither. */
let tones = { now: {}, chosen: { everyone: 'auto', own: {} } };
/** The events of a replay, so what comes next can be translated early. */
let replayed = [];
let aiCost = null;
let translating = 0;
let canSpeak = false;
/** How often each person has been blamed so far. */
let blamed = {};
let audioCost = { inr: 0, calls: 0 };
/** The one line being played after a click on its Play button. */
let single = null;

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
const words = createWords({
  onChange() {
    if (!$('bubble').hidden) placeBubble($('bubble').speaker);
  },
  onBusy(busy) {
    if (busy) $('style-note').textContent = 'Translating...';
    else if ($('style-note').textContent === 'Translating...') $('style-note').textContent = '';
  },
  onCost(inr) {
    translating += inr;
    drawCost();
  },
  onError(message) {
    $('style-note').textContent = `Could not translate: ${message}. Choose the language again to retry.`;
  },
});
/** One for the office, and one for the Play buttons, so a line that waits keeps its place. */
const linePlayer = createSpeaker();
const singlePlayer = createSpeaker();
const sound = createSound({
  onSpent(spent) {
    audioCost = spent;
    drawCost();
  },
  onProblem(message, stop) {
    if (stop) setVoices(false);
    $('style-note').textContent = message;
  },
});
const say = words.node;
/** Each item is a text and the language it was written in. */
const bullets = (items, languages) => el('ul', {}, ...items.map((item, i) =>
  el('li', {}, say(item, Array.isArray(languages) ? languages[i] : languages))));

function drawCost() {
  const parts = [];
  if (aiCost) parts.push(`${player.live ? 'AI' : 'AI when recorded'}: ₹${aiCost.inr.toFixed(2)} (${aiCost.calls} calls)`);
  if (translating) parts.push(`Translating: ₹${translating.toFixed(2)}`);
  if (audioCost.inr) parts.push(`Audio: ₹${audioCost.inr.toFixed(2)} (${audioCost.calls} ${audioCost.calls === 1 ? 'call' : 'calls'})`);
  $('cost').textContent = parts.join(' · ');
  $('cost').hidden = !parts.length;
}
const rupees = (amount) => `₹${Math.round(amount).toLocaleString('en-IN')}`;

const choiceFor = (name) => tones.chosen.own[name] ?? tones.chosen.everyone;

function toneTag(name) {
  const tone = tones.now[name];
  return tone && tone !== 'normal' ? ` · ${TONES[tone]}` : '';
}

function drawTeam() {
  $('team').replaceChildren(...[...team.values()].map((person) => {
    const button = el('button', { type: 'button', className: person.done ? 'done' : '', onclick: () => pick(person.name) },
      face(person.name),
      el('span', {}, person.name, el('small', {}, ...(person.done ? ['Finished'] : [say(person.role, person.language)]), toneTag(person.name)),
      blamed[person.name] ? el('small', { className: 'blamed', textContent: `Blamed ${blamed[person.name]}×` }) : null));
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
    el('p', {}, el('strong', { textContent: person.name }), ' (', say(person.role, person.language), ')'),
    el('p', {}, 'Job: ', say(person.task, person.language)),
    ...(person.nature ? [el('p', { textContent: `Nature: ${person.nature}` })] : []),
    ...(tones.now[person.name] ? [el('p', { textContent: `Talks: ${TONES[tones.now[person.name]]}${choiceFor(person.name) === 'auto' ? '' : ' (your choice)'}` })] : []),
    el('p', {}, 'Cares about: ', say(person.cares, person.language)),
    ...(person.doing && !person.done ? [el('p', {}, 'Now: ', say(person.doing, person.doingLanguage))] : []),
    ...(person.decisions.length ? [el('p', { textContent: 'Decided so far:' }), bullets(person.decisions, person.decisionLanguages)] : [el('p', { textContent: 'No decisions yet.' })]));
}

function pick(name) {
  if (!team.has(name)) return;
  picked = picked === name ? null : name;
  $('tone-who').value = picked ?? 'Everyone';
  drawTone();
  const hadFocus = document.activeElement?.closest('#team');
  drawTeam();
  if (hadFocus) $('team').querySelector(`[data-name="${CSS.escape(name)}"]`).focus();
}

const scene = createScene($('scene'), { onPick: pick });

function hideBubble() {
  $('bubble').hidden = true;
  scene.mark('speaking', null);
}

function showBubble({ from: name, text, mood, language }) {
  const bubble = $('bubble');
  bubble.querySelector('strong').textContent = name === BOSS ? 'You' : name;
  bubble.speaker = name;
  bubble.querySelector('span').replaceChildren(say(text, language));
  bubble.classList.toggle('angry', mood === 'angry');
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

const addNewsToChat = (title, text, language) => addLine(el('li', { className: 'news' },
  el('p', {}, el('strong', {}, 'Surprise: ', say(title, language))), el('p', {}, say(text, language))));

/** The sound of a message, in the language now on the page. */
async function soundFor(message) {
  await words.ready([message.text], message.language);
  return sound.get({ ...message, ...words.shown(message.text, message.language) }, Number($('audio-limit').value) || 10);
}

function setVoices(on) {
  for (const id of ['voices', 'start-voices']) $(id).checked = on;
  $('audio-limit-label').hidden = !on;
}

function stopSingle() {
  if (!single) return;
  const { button } = single;
  single = null;
  singlePlayer.free();
  button.textContent = 'Play';
  player.hold('listening', false);
}

/** Plays one message. The office waits meanwhile. */
async function playSingle(message, button) {
  const again = single?.button === button;
  stopSingle();
  if (again) return;
  const mine = { button };
  single = mine;
  button.textContent = 'Loading';
  $('style-note').textContent = '';
  player.hold('listening', true);
  const url = await soundFor(message);
  if (single !== mine) return;
  if (!url) return stopSingle();
  button.textContent = 'Stop';
  const { audio } = singlePlayer;
  singlePlayer.load(url);
  audio.onended = audio.onerror = () => single === mine && stopSingle();
  audio.play().catch(() => single === mine && stopSingle());
}

function playButton(message) {
  const button = el('button', { type: 'button', className: 'play', textContent: 'Play' });
  button.setAttribute('aria-label', `Play what ${message.from} said`);
  button.onclick = () => playSingle(message, button);
  return button;
}

function addToChat(message) {
  const { from, to, text, why, mood, language, blames } = message;
  const listener = { Everyone: 'everyone', Boss: 'you' }[to] ?? to;
  const speaker = from === BOSS ? 'You' : from;
  addLine(el('li', { className: mood === 'angry' ? 'angry' : '' }, face(from), el('div', {},
    el('p', { className: 'who' }, el('strong', { textContent: speaker }), ` to ${listener}`, blames ? el('span', { className: 'accuses', textContent: ` · blames ${blames === 'Manager' ? 'the Manager' : blames}` }) : null),
    el('p', { className: 'said' }, say(text, language)),
    from === BOSS ? null : el('div', { className: 'extras' },
      why ? more('Why?', el('p', {}, say(why, language))) : null,
      canSpeak ? playButton(message) : null))));
}

function drawPlan(plan) {
  const total = plan.costs.reduce((sum, cost) => sum + cost.amount, 0);
  const { language } = plan;
  const row = (kind, item, amount) => el('tr', {}, el(kind, {}, item), el(kind, { textContent: amount }));
  $('plan').replaceChildren(...[
    el('h2', {}, say(plan.title, language)),
    el('p', {}, say(plan.summary, language)),
    ...plan.sections.flatMap((s) => [el('h3', {}, say(s.heading, language)), bullets(s.points, language)]),
    ...(plan.costs.length ? [el('h3', { textContent: 'Costs' }), el('table', {},
      el('tbody', {}, ...plan.costs.map((c) => row('td', say(c.item, language), rupees(c.amount)))),
      el('tfoot', {}, row('th', 'Total', rupees(total))))] : []),
    ...(plan.surprises?.length ? [el('h3', { textContent: 'Surprises and how the team dealt with them' }), bullets(plan.surprises.map((s) => `${s.what} ${s.fix}`), language)] : []),
    ...(plan.open.length ? [el('h3', { textContent: 'Still to decide' }), bullets(plan.open, language)] : []),
    ...(plan.verdict ? [el('section', { className: 'verdict' },
      el('h3', { textContent: `Most to blame: ${plan.verdict.name === 'Manager' ? 'the Manager' : plan.verdict.name}` }),
      el('p', {}, say(plan.verdict.reason, language)),
      plan.verdict.punishment ? el('p', {}, 'Punishment: ', say(plan.verdict.punishment, language)) : null)] : []),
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
    if (!player.fast) await words.ready([message.text, message.why], message.language);
    const spoken = $('voices').checked && message.from !== BOSS && !player.fast ? soundFor(message) : null;
    await scene.meet(message.from, message.to);
    const url = spoken && await player.wait(spoken, 12_000);
    scene.mark('alarmed', null);
    scene.setMood(message.from, message.mood);
    addToChat(message);
    if (message.blames) {
      blamed[message.blames] = (blamed[message.blames] ?? 0) + 1;
      if (team.size) drawTeam();
    }
    if (player.fast) return;
    if (message.blames) scene.mark('alarmed', message.blames);
    showBubble(message);
    const heard = url && await player.listen(url, () => $('voices').checked);
    await player.pause(heard ? 350 : readingTime(message.text));
  },
  async hired(data) {
    hideBubble();
    team = new Map(data.team.map((p, i) => [p.name, { ...p, language: data.language, color: COLORS[i], decisions: [], done: false }]));
    sound.setTeam(data.team);
    if (data.now) tones = { now: data.now, chosen: data.chosen };
    drawTeam();
    drawListeners();
    drawTone();
    await scene.enter([...team.values()], player.pause);
  },
  tones({ by, who, tone, now, chosen }) {
    tones = { now, chosen };
    drawTeam();
    drawTone();
    const whom = who === 'Everyone' ? 'everyone' : who === 'Manager' ? 'the Manager' : who;
    const line = tone === 'auto' ? `You let the Manager decide how ${who === 'Manager' ? 'to talk' : `${whom} talks`}.`
      : `${by === BOSS ? 'You' : 'The Manager'} changed how ${whom} talks: ${TONES[tone].toLowerCase()}.`;
    addLine(el('li', { className: 'change', textContent: line }));
  },
  blame({ on }) {
    $('blame').checked = on;
    addLine(el('li', { className: 'change', textContent: on ? 'Blame mode is on.' : 'Blame mode is off.' }));
  },
  async surprise({ title, text, affects, language }) {
    player.saw();
    scene.mark('thinks', null);
    $('thinking').textContent = '';
    hideBubble();
    if (!player.fast) await words.ready([title, text], language);
    await scene.alarm(affects);
    addNewsToChat(title, text, language);
    if (player.fast) return;
    $('news').querySelector('strong').replaceChildren(say(title, language));
    $('news').querySelector('span').replaceChildren(say(text, language));
    $('news').hidden = false;
    await player.pause(readingTime(`${title} ${text}`));
    $('news').hidden = true;
  },
  agent({ name, doing, done, decisions, decisionLanguages, language }) {
    Object.assign(team.get(name), { doing, done, decisions, decisionLanguages, doingLanguage: language });
    scene.setDone(name, done);
    const focused = document.activeElement?.closest('#team button')?.dataset.name;
    drawTeam();
    if (focused) $('team').querySelector(`[data-name="${CSS.escape(focused)}"]`)?.focus();
  },
  cost(cost) {
    aiCost = cost;
    drawCost();
  },
  closing() {
    $('tones').hidden = true;
    $('blame-label').hidden = true;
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
    /** Waits for something, but not for ever and not after Skip. */
    async wait(promise, ms) {
      let result;
      let ready = false;
      promise.then((value) => {
        result = value;
        ready = true;
        wake();
      });
      const until = performance.now() + ms;
      while (!ready && !self.fast && !cancelled && performance.now() < until) await sleep(until - performance.now());
      return result;
    },
    /** Plays a spoken line to its end. Says whether that worked. */
    async listen(url, wanted) {
      const { audio } = linePlayer;
      linePlayer.load(url);
      let over = false;
      let failed = false;
      audio.onended = () => { over = true; wake(); };
      const fail = (err) => {
        if (err?.name === 'AbortError') return;
        if (err?.name === 'NotAllowedError') $('style-note').textContent = 'The browser blocked the sound. Tap or click anywhere on the page to hear the voices.';
        failed = true;
        wake();
      };
      audio.onerror = fail;
      while (!over && !failed && !self.fast && !cancelled && !bossWaiting && wanted()) {
        if (isHeld()) audio.pause();
        else {
          // Faster than this, nobody can follow the words.
          audio.playbackRate = Math.min(1.75, Math.max(0.8, speed));
          if (audio.paused) audio.play().catch(fail);
        }
        await sleep(Infinity);
      }
      linePlayer.free();
      return !failed;
    },
    /** Makes a waiting line look again at whether it should go on. */
    check: () => wake(),
    /** Gets the next spoken line early, so there is no gap before it. */
    prepare() {
      if (self.fast || cancelled || !$('voices').checked) return;
      const next = queue.find(({ type }) => type === 'message');
      if (next && next.data.from !== BOSS) soundFor(next.data);
    },
    add(event) {
      queue.push(event);
      if (event.type === 'message' && busy) self.prepare();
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
      if (type === 'message') self.prepare();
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

/** Shows the way of talking for whoever is chosen in the list beside it. */
function drawTone() {
  $('tone').value = $('tone-who').value === 'Everyone' ? tones.chosen.everyone : choiceFor($('tone-who').value);
}

/** Everything a replay will say, with the language it was written in. */
const upcomingWords = () => replayed.flatMap(({ type, data }) => {
  const texts = {
    hired: () => data.team.map((p) => p.role),
    message: () => [data.text, data.why],
    surprise: () => [data.title, data.text],
    plan: () => [data.title, data.summary, ...data.sections.flatMap((s) => [s.heading, ...s.points]),
      ...data.costs.map((c) => c.item), ...(data.surprises ?? []).map((s) => `${s.what} ${s.fix}`), ...data.open,
      ...(data.verdict ? [data.verdict.reason, data.verdict.punishment] : [])],
  }[type]?.() ?? [];
  return texts.filter(Boolean).map((text) => ({ text, from: data.language ?? 'english' }));
});

function chooseLanguage(value) {
  $('language').value = value;
  $('style-note').textContent = '';
  words.setLanguage(value === 'original' ? null : value, upcomingWords());
}

function drawListeners() {
  for (const list of [$('boss-to'), $('tone-who')]) {
    const chosen = list.value;
    list.replaceChildren(...['Everyone', 'Manager', ...team.keys()].map((name) => {
      const role = list === $('boss-to') && team.has(name) ? [' (', say(team.get(name).role, team.get(name).language), ')'] : [];
      return el('option', { value: name }, name, ...role);
    }));
    list.value = chosen || 'Everyone';
    if (!list.value) list.value = 'Everyone';
  }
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
  $('tones').hidden = true;
  $('voices-label').hidden = true;
  $('blame-label').hidden = true;
  scene.mark('thinks', null);
  $('thinking').textContent = '';
  $('stop').hidden = true;
  $('again').hidden = false;
  $('ending').textContent = message;
  $('ending').hidden = false;
}

function openOffice(goal, { live, language, blame = false, events = [], payer = crypto.randomUUID() }) {
  clearOffice({ live });
  sound.open(payer);
  $('voices-label').hidden = !canSpeak;
  replayed = events;
  $('language').querySelector('[value="original"]').hidden = live;
  $('language').querySelector('[value="original"]').disabled = live;
  $('tones').hidden = !live;
  $('blame-label').hidden = !live;
  $('blame').checked = blame;
  chooseLanguage(language);
  $('goal-shown').textContent = live ? goal : `Replay: ${goal}`;
  for (const id of ['start', 'keys', 'saved']) $(id).hidden = true;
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
  if (player) stopSingle();
  player?.cancel();
  player = createPlayer({ live });
  team = new Map();
  picked = null;
  replayed = [];
  aiCost = null;
  translating = 0;
  audioCost = { inr: 0, calls: 0 };
  blamed = {};
  tones = { now: {}, chosen: { everyone: 'auto', own: {} } };
  scene.reset();
  scene.setBoard('Hiring', 'the team');
  player.setSpeed(Number($('speed').value));
  $('pause').textContent = 'Pause';
  $('boss').reset();
  $('boss-note').textContent = '';
  for (const field of $('boss').querySelectorAll('input, select, button')) field.disabled = false;
  drawListeners();
  drawTone();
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
    const language = $('start-language').value;
    const tone = $('start-tone').value;
    const blame = $('start-blame').checked;
    const response = await fetch('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal, maxAgents: $('max-agents').value, costLimit: $('cost-limit').value, surprises: $('surprises').checked, language, tone, blame }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    openOffice(goal, { live: true, language, blame, payer: data.id });
    tones.chosen.everyone = tone;
    drawTone();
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

$('language').addEventListener('change', async () => {
  const language = $('language').value;
  chooseLanguage(language);
  if (!player.live || !runId) return;
  await send('settings', { language }).catch(() => {
    $('style-note').textContent = 'The app did not answer, so the team will keep its old language.';
  });
});

for (const id of ['voices', 'start-voices']) {
  $(id).addEventListener('change', () => {
    setVoices($(id).checked);
    localStorage.setItem('voices', $(id).checked ? 'on' : 'off');
    $('style-note').textContent = '';
    player?.check();
    player?.prepare();
  });
}
$('blame').addEventListener('change', async () => {
  $('style-note').textContent = '';
  try {
    await send('settings', { blame: $('blame').checked });
  } catch {
    $('blame').checked = !$('blame').checked;
    $('style-note').textContent = 'The app did not answer, so this was not changed.';
  }
});
$('audio-limit').addEventListener('change', () => localStorage.setItem('audio-limit', $('audio-limit').value));

$('tone-who').addEventListener('change', drawTone);

$('tone').addEventListener('change', async () => {
  $('style-note').textContent = '';
  try {
    await send('settings', { who: $('tone-who').value, tone: $('tone').value });
  } catch {
    drawTone();
    $('style-note').textContent = 'The app did not answer, so this was not changed.';
  }
});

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
  $('keys').hidden = status.keysFixed;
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
  openOffice(goal, { live: false, language: 'original', events });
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

for (const list of [$('start-tone'), $('tone')]) {
  list.append(...Object.entries(TONES).map(([value, textContent]) => el('option', { value, textContent })));
}

/** Services that take the same kind of request. The user fills in the model and prices, because those change often. */
const SERVICES = {
  'https://api.meta.ai/v1': { name: 'Meta Muse', link: 'https://dev.meta.ai', model: 'muse-ember-1.1', priceIn: 0.07, priceOut: 0.35 },
  'https://api.openai.com/v1': { name: 'OpenAI', link: 'https://platform.openai.com/docs/pricing' },
  'https://generativelanguage.googleapis.com/v1beta/openai': { name: 'Google Gemini', link: 'https://ai.google.dev/gemini-api/docs/pricing' },
  'https://openrouter.ai/api/v1': { name: 'OpenRouter', link: 'https://openrouter.ai/models' },
  '': { name: 'Another service' },
};
$('service').append(...Object.entries(SERVICES).map(([value, { name }]) => el('option', { value, textContent: name })));

let status;
function drawService() {
  const address = $('service').value;
  const { link, model = '', priceIn = '', priceOut = '' } = SERVICES[address];
  const saved = status.ready && (address ? address === status.address : !(status.address in SERVICES));
  $('address-label').hidden = Boolean(address);
  $('address').value = saved ? status.address : address;
  $('model').value = saved ? status.model : model;
  $('price-in').value = saved ? status.priceIn : priceIn;
  $('price-out').value = saved ? status.priceOut : priceOut;
  $('key').value = '';
  $('key').required = !saved;
  $('key').placeholder = saved ? 'Saved. Write here to change it' : '';
  $('service-link').hidden = !link;
  if (link) $('service-link').href = link;
}

async function readStatus() {
  status = await fetch('/api/status').then((r) => r.json());
  canSpeak = status.voices;
  setVoices(canSpeak && localStorage.getItem('voices') === 'on');
  $('start-voices').disabled = !canSpeak;
  $('voices-note').textContent = canSpeak ? '' : status.practice ? 'There are no voices in practice mode.' : 'To hear voices, add a Sarvam key under Your API keys.';
  $('notice').textContent = status.practice
    ? 'Practice mode: these are ready-made wedding replies, not real AI. No money is spent, and the cost shown is only an example.'
    : 'Add your own API key below, then give the team a goal.';
  $('notice').hidden = status.ready && !status.practice;
  $('keys').hidden = status.keysFixed;
  $('sarvam-key').value = '';
  $('sarvam-key').placeholder = canSpeak ? 'Saved. Write here to change it' : '';
  $('service').value = status.address in SERVICES ? status.address : '';
  drawService();
}

$('service').addEventListener('change', drawService);

$('keys-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('keys-form').querySelector('button');
  button.disabled = true;
  $('keys-note').className = 'hint';
  $('keys-note').textContent = 'Checking the key with one tiny AI call.';
  try {
    const response = await fetch('/api/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        address: $('address').value, model: $('model').value, key: $('key').value,
        priceIn: $('price-in').value, priceOut: $('price-out').value, sarvamKey: $('sarvam-key').value,
      }),
    });
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.error);
    await readStatus();
    $('keys-note').textContent = 'Saved. You can start now.';
  } catch (err) {
    $('keys-note').className = 'error';
    $('keys-note').textContent = err instanceof TypeError ? 'The app is not running. Start it again and retry.' : err.message;
  } finally {
    button.disabled = false;
  }
});

$('audio-limit').value = localStorage.getItem('audio-limit') || 10;
await readStatus();
$('keys').open = !status.ready;
if (status.running) {
  openOffice(status.running.goal, { live: true, language: status.running.language, blame: status.running.blame, payer: status.running.id });
  if (status.running.audio.inr) audioCost = status.running.audio;
  player.catchUp(status.running.lastEvent);
  watch(status.running.id);
} else {
  drawSaved();
}
