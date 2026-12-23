import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createAi } from './ai.js';
import { loadConfig } from './config.js';
import { runOffice } from './office.js';
import { LANGUAGES, MOODS, TONES } from './people.js';
import { createSpeech } from './speech.js';
import { translateTexts } from './translate.js';

const FIRST_PORT = Number(process.env.PORT || 4310);
/** The name of the private link, such as agent-office.my-net.ts.net, when the app runs on a server. */
const PRIVATE_HOST = (process.env.PRIVATE_HOST ?? '').trim().toLowerCase();
/** Moves up to the next free one when an older copy of the app is still running. */
let port = FIRST_PORT;
const PAGES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/scene.js': ['scene.js', 'text/javascript'],
  '/sound.js': ['sound.js', 'text/javascript'],
  '/words.js': ['words.js', 'text/javascript'],
  '/layout.js': ['layout.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};
const RUNS_DIR = new URL('../runs/', import.meta.url);
const AUDIO_DIR = new URL('../audio/', import.meta.url);
const AUDIO_NAME = /^[0-9a-f]{40}\.mp3$/;
const practice = process.argv.includes('--practice');

if (practice) {
  const { startFakeAi } = await import('../test/fake-ai.js');
  const fake = await startFakeAi({ delayMs: 900 });
  process.env.MUSE_BASE_URL = fake.url;
  process.env.MUSE_API_KEY = 'practice';
}

const speech = createSpeech({ dir: AUDIO_DIR, loadConfig });
const runs = new Map();
/** A run nobody is watching is stopped after this time, so it cannot spend money unseen. */
const UNWATCHED_MS = 120_000;
const SAVED_NAME = /^\d{4}-\d\d-\d\dT[\d-]+Z\.json$/;

const validLanguage = (value) => (Object.hasOwn(LANGUAGES, value) ? value : null);
const validTone = (value) => (value === 'auto' || Object.hasOwn(TONES, value) ? value : null);

function startRun({ goal, maxAgents, costLimit, surprises, language, tone, blame, config }) {
  const run = {
    id: randomUUID(), goal, events: [], listeners: new Set(), stop: new AbortController(), ended: false,
    settings: { language, tone, blame, toneChanges: [] }, inbox: [], closing: false, lastTalk: -1, seen: -1, skip: false, check: () => {}, unwatched: null,
  };
  runs.set(run.id, run);
  watchForLeaving(run);
  const emit = (type, data) => {
    const event = { id: run.events.length, type, data };
    run.events.push(event);
    if (type === 'end') run.ended = true;
    if (type === 'end' || type === 'closing') run.closing = true;
    if (type === 'message' || type === 'surprise') run.lastTalk = event.id;
    for (const send of run.listeners) send(event);
  };
  // The AI stays at most one message ahead of the viewer. That way pausing also
  // pauses the spending, and the boss can speak before it is too late.
  const waitForViewer = () => new Promise((resolve, reject) => {
    run.check = () => {
      if (run.stop.signal.aborted) reject(run.stop.signal.reason);
      else if (run.skip || run.inbox.length || run.settings.toneChanges.length || run.seen >= run.lastTalk) resolve();
    };
    run.check();
  });
  runOffice({ goal, maxAgents, costLimit, surprises, config, signal: run.stop.signal, emit, inbox: run.inbox, settings: run.settings, waitForViewer }).then(async () => {
    if (practice) return;
    await mkdir(RUNS_DIR, { recursive: true });
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    await writeFile(new URL(name, RUNS_DIR), JSON.stringify({ goal, model: config.model, events: run.events }, null, 2));
  }).catch((err) => console.error('Could not save the run:', err));
  return run;
}

function stopRun(run, why) {
  run.stop.abort(new Error(why));
  run.check();
}

function watchForLeaving(run) {
  clearTimeout(run.unwatched);
  if (run.ended || run.listeners.size) return;
  run.unwatched = setTimeout(() => stopRun(run, 'nobody is watching'), UNWATCHED_MS);
  run.unwatched.unref();
}

async function listSaved() {
  const names = await readdir(RUNS_DIR).catch((err) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  const recent = names.filter((name) => SAVED_NAME.test(name)).sort().reverse().slice(0, 20);
  const saved = await Promise.all(recent.map(async (name) => {
    try {
      const { goal, events } = JSON.parse(await readFile(new URL(name, RUNS_DIR), 'utf8'));
      const find = (type) => events.findLast((event) => event.type === type)?.data;
      return {
        name, goal,
        savedAt: name.slice(0, 11) + name.slice(11, 19).replaceAll('-', ':') + 'Z',
        people: find('hired')?.team.length ?? 0,
        finished: Boolean(find('plan')),
      };
    } catch {
      return null;
    }
  }));
  return saved.filter((run) => run?.people);
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req, limit = 20_000) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error('too large');
  }
  return JSON.parse(body);
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

async function handle(req, res) {
  // Only the app's own page may talk to the server. Other websites could
  // otherwise start runs and spend money on the key.
  const allowed = [`http://localhost:${port}`, `http://127.0.0.1:${port}`, ...(PRIVATE_HOST ? [`https://${PRIVATE_HOST}`] : [])];
  const { host, origin } = req.headers;
  if (!allowed.some((site) => site.endsWith(`//${host}`)) || (origin && !allowed.includes(origin))) {
    return sendJson(res, 403, { error: 'Not allowed.' });
  }

  const { pathname } = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && PAGES[pathname]) {
    const [file, type] = PAGES[pathname];
    const content = await readFile(new URL(`../public/${file}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
    return res.end(content);
  }

  if (req.method === 'GET' && pathname === '/api/status') {
    const config = loadConfig();
    const running = [...runs.values()].find((run) => !run.ended);
    return sendJson(res, 200, {
      ready: Boolean(config.apiKey), model: config.model, practice, voices: !practice && Boolean(config.sarvamKey),
      running: running ? { id: running.id, goal: running.goal, lastEvent: running.events.length - 1, language: running.settings.language, blame: Boolean(running.settings.blame), audio: speech.spent(running.id) } : null,
    });
  }

  if (req.method === 'GET' && pathname === '/api/saved') return sendJson(res, 200, await listSaved());
  const savedName = pathname.startsWith('/api/saved/') && pathname.slice('/api/saved/'.length);
  if (req.method === 'GET' && savedName && SAVED_NAME.test(savedName)) {
    const content = await readFile(new URL(savedName, RUNS_DIR)).catch(() => null);
    if (!content) return sendJson(res, 404, { error: 'That run was not found.' });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(content);
  }

  const soundName = pathname.startsWith('/audio/') && pathname.slice('/audio/'.length);
  if (req.method === 'GET' && soundName && AUDIO_NAME.test(soundName)) {
    const sound = await readFile(new URL(soundName, AUDIO_DIR)).catch(() => null);
    if (!sound) return sendJson(res, 404, { error: 'That sound was not found.' });
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': sound.length });
    return res.end(sound);
  }

  if (req.method === 'POST' && ['/api/speak', '/api/genders'].includes(pathname)) {
    let body;
    try {
      body = await readBody(req);
    } catch {
      return sendJson(res, 400, { error: 'The request could not be read.' });
    }
    const payer = typeof body?.payer === 'string' ? body.payer.slice(0, 60) : '';
    if (practice || !payer) return sendJson(res, 400, { error: 'There are no voices in practice mode.', stop: true });
    if (pathname === '/api/genders') {
      const names = Array.isArray(body.names) ? body.names.slice(0, 10).map((name) => String(name).slice(0, 30)) : [];
      const genders = await speech.genders(names, { payer });
      return sendJson(res, 200, { genders, payer, spent: speech.spent(payer) });
    }
    const language = validLanguage(body.language);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!language || !text || text.length > 2000) return sendJson(res, 400, { error: 'This line cannot be spoken.' });
    const line = {
      text, language,
      mood: MOODS.includes(body.mood) ? body.mood : 'calm',
      tone: Object.hasOwn(TONES, body.tone) ? body.tone : 'normal',
      gender: body.gender === 'female' ? 'female' : 'male',
      slot: body.slot === 'manager' ? 'manager' : Math.round(clamp(body.slot, 0, 9, 0)),
    };
    try {
      const file = await speech.speak(line, { payer, limit: clamp(body.limit, 1, 500, 10) });
      return sendJson(res, 200, { file, payer, spent: speech.spent(payer) });
    } catch (err) {
      return sendJson(res, 502, { error: err.message, stop: Boolean(err.stop), payer, spent: speech.spent(payer) });
    }
  }

  if (req.method === 'POST' && pathname === '/api/translate') {
    let body;
    try {
      body = await readBody(req, 400_000);
    } catch {
      return sendJson(res, 400, { error: 'The request could not be read.' });
    }
    const language = validLanguage(body?.language);
    const texts = body?.texts;
    if (!language || !Array.isArray(texts) || texts.length > 600 || texts.some((t) => typeof t !== 'string' || t.length > 2000)) {
      return sendJson(res, 400, { error: 'These texts cannot be translated.' });
    }
    const ai = createAi(loadConfig());
    const left = new AbortController();
    res.on('close', () => left.abort(new Error('the page was closed')));
    try {
      const translated = await translateTexts(ai, texts, language, left.signal);
      return sendJson(res, 200, { texts: translated, inr: ai.usage.inr });
    } catch (err) {
      if (left.signal.aborted) return;
      return sendJson(res, 502, { error: err.message, inr: ai.usage.inr });
    }
  }

  if (req.method === 'POST' && pathname === '/api/runs') {
    let body;
    try {
      body = await readBody(req);
    } catch {
      return sendJson(res, 400, { error: 'The request could not be read.' });
    }
    const goal = typeof body?.goal === 'string' ? body.goal.trim().slice(0, 2000) : '';
    if (!goal) return sendJson(res, 400, { error: 'Write a goal first.' });
    const config = loadConfig();
    if (!config.apiKey) return sendJson(res, 400, { error: 'Add MUSE_API_KEY to the .env file first.' });
    if ([...runs.values()].some((run) => !run.ended)) {
      return sendJson(res, 409, { error: 'The team is already working on a goal. Stop it first.' });
    }
    const run = startRun({
      goal,
      maxAgents: Math.round(clamp(body.maxAgents, 1, 10, 10)),
      costLimit: clamp(body.costLimit, 1, 500, 20),
      surprises: body.surprises !== false,
      language: validLanguage(body.language) ?? 'english',
      tone: validTone(body.tone) ?? 'auto',
      blame: body.blame === true,
      config,
    });
    return sendJson(res, 201, { id: run.id });
  }

  const match = pathname.match(/^\/api\/runs\/([\w-]+)\/(events|stop|say|seen|skip|settings)$/);
  const run = match && runs.get(match[1]);
  if (run && match[2] === 'stop' && req.method === 'POST') {
    stopRun(run, 'stopped by the boss');
    return sendJson(res, 200, { ok: true });
  }
  if (run && match[2] === 'skip' && req.method === 'POST') {
    run.skip = true;
    run.check();
    return sendJson(res, 200, { ok: true });
  }
  if (run && ['say', 'seen', 'settings'].includes(match[2]) && req.method === 'POST') {
    let body;
    try {
      body = await readBody(req);
    } catch {
      return sendJson(res, 400, { error: 'The request could not be read.' });
    }
    if (match[2] === 'seen') {
      if (Number.isInteger(body?.id)) run.seen = Math.max(run.seen, body.id);
    } else if (match[2] === 'settings') {
      const language = validLanguage(body?.language);
      const tone = validTone(body?.tone);
      const blame = typeof body?.blame === 'boolean' ? body.blame : null;
      if (!language && !tone && blame === null) return sendJson(res, 400, { error: 'That setting is not known.' });
      if (language) run.settings.language = language;
      if (blame !== null) run.settings.blame = blame;
      if (tone) run.settings.toneChanges.push({ who: String(body.who ?? ''), tone });
    } else {
      const said = typeof body?.text === 'string' ? body.text.trim().slice(0, 500) : '';
      if (!said) return sendJson(res, 400, { error: 'Write something first.' });
      if (run.closing) return sendJson(res, 409, { error: 'The team has finished talking, so it is too late to add this.' });
      run.inbox.push({ to: String(body.to ?? ''), text: said });
    }
    run.check();
    return sendJson(res, 200, { ok: true });
  }
  if (run && match[2] === 'events' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const send = (event) => {
      res.write(`id: ${event.id}\nevent: update\ndata: ${JSON.stringify(event)}\n\n`);
      if (event.type === 'end') res.end();
    };
    const seen = Number(req.headers['last-event-id'] ?? -1);
    run.events.filter((event) => event.id > seen).forEach(send);
    if (run.ended) return res.end();
    run.listeners.add(send);
    watchForLeaving(run);
    req.on('close', () => {
      run.listeners.delete(send);
      watchForLeaving(run);
    });
    return;
  }
  sendJson(res, 404, { error: 'Not found.' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: err.message });
    else res.end();
  });
});

server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  if (process.env.PORT || port >= FIRST_PORT + 9) {
    console.error(`Agent Office could not start: port ${port} is already in use.`);
    process.exit(1);
  }
  port++;
  server.listen(port, '127.0.0.1');
});

server.on('listening', () => {
  if (port !== FIRST_PORT) console.log(`Port ${FIRST_PORT} is busy, most likely with an older copy of this app, so this one uses ${port}.`);
  console.log(`Agent Office is open at http://localhost:${port}${practice ? ' (practice mode)' : ''}`);
});

server.listen(port, '127.0.0.1');
