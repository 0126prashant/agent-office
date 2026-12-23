import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';

const PORT = 4391;
const NAME = 'office.example.ts.net';

const ask = (headers) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path: '/api/status', headers }, (res) => {
    res.resume();
    resolve(res.statusCode);
  }).on('error', reject);
});

test('only the app itself and its private link may talk to the server', async (t) => {
  const app = spawn(process.execPath, ['src/server.js', '--practice'], {
    cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(PORT), PRIVATE_HOST: NAME },
  });
  t.after(() => app.kill());
  await once(app.stdout, 'data');

  assert.equal(await ask({}), 200);
  assert.equal(await ask({ host: NAME, origin: `https://${NAME}` }), 200);
  assert.equal(await ask({ host: 'evil.example.com' }), 403);
  assert.equal(await ask({ host: 'example.ts.net' }), 403);
  assert.equal(await ask({ host: NAME, origin: 'https://evil.example.com' }), 403);
  assert.equal(await ask({ host: NAME, origin: `http://${NAME}` }), 403);
});
