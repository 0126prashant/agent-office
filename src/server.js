import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { loadConfig } from './config.js';
import { runOffice } from './office.js';

const PORT = Number(process.env.PORT || 4310);
const PAGES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/scene.js': ['scene.js', 'text/javascript'],
  '/layout.js': ['layout.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};
const RUNS_DIR = new URL('../runs/', import.meta.url);
const practice = process.argv.includes('--practice');

if (practice) {
  const { startFakeAi } = await import('../test/fake-ai.js');
  const fake = await startFakeAi({ delayMs: 900 });
  process.env.MUSE_BASE_URL = fake.url;
  process.env.MUSE_API_KEY = 'practice';
}

const runs = new Map();

function startRun({ goal, maxAgents, costLimit, surprises, config }) {
  const run = { id: randomUUID(), goal, events: [], listeners: new Set(), stop: new AbortController(), ended: false };
  runs.set(run.id, run);
  const emit = (type, data) => {
    const event = { id: run.events.length, type, data };
    run.events.push(event);
    if (type === 'end') run.ended = true;
    for (const send of run.listeners) send(event);
  };
  runOffice({ goal, maxAgents, costLimit, surprises, config, signal: run.stop.signal, emit }).then(async () => {
    if (practice) return;
    await mkdir(RUNS_DIR, { recursive: true });
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    await writeFile(new URL(name, RUNS_DIR), JSON.stringify({ goal, model: config.model, events: run.events }, null, 2));
  }).catch((err) => console.error('Could not save the run:', err));
  return run;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 20_000) throw new Error('too large');
  }
  return JSON.parse(body);
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

async function handle(req, res) {
  // Only this computer's own page may talk to the server. Other websites could
  // otherwise start runs and spend money on the key.
  const allowed = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
  const origin = req.headers.origin;
  if (!allowed.includes(req.headers.host) || (origin && !allowed.some((host) => origin === `http://${host}`))) {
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
    return sendJson(res, 200, { ready: Boolean(config.apiKey), model: config.model, practice });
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
      config,
    });
    return sendJson(res, 201, { id: run.id });
  }

  const match = pathname.match(/^\/api\/runs\/([\w-]+)\/(events|stop)$/);
  const run = match && runs.get(match[1]);
  if (run && match[2] === 'stop' && req.method === 'POST') {
    run.stop.abort(new Error('stopped by the boss'));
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
    req.on('close', () => run.listeners.delete(send));
    return;
  }
  sendJson(res, 404, { error: 'Not found.' });
}

http
  .createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: err.message });
      else res.end();
    });
  })
  .on('error', (err) => {
    if (err.code !== 'EADDRINUSE') throw err;
    console.error(`Agent Office could not start: port ${PORT} is already in use, most likely by an older copy of this app.`);
    console.error(`Stop the older copy with Ctrl + C in its terminal, or run: kill $(lsof -tiTCP:${PORT} -sTCP:LISTEN)`);
    process.exit(1);
  })
  .listen(PORT, '127.0.0.1', () => {
    console.log(`Agent Office is open at http://localhost:${PORT}${practice ? ' (practice mode)' : ''}`);
  });
