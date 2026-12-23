import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createSpeech } from '../src/speech.js';
import { VOICES, voiceFor } from '../src/voices.js';
import { startFakeAi } from './fake-ai.js';

async function setUp(t, { statuses = [], key = 'k', act = (text) => ({ text }) } = {}) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push(JSON.parse(raw));
    res.writeHead(statuses.shift() ?? 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ audios: [Buffer.from('sound').toString('base64')] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const fake = await startFakeAi({ override: ({ kind, user }) => (kind === 'speech' ? { genders: ['female', 'male'], ...act(JSON.parse(user).text) } : undefined) });
  const path = await mkdtemp(join(tmpdir(), 'agent-office-'));
  t.after(async () => {
    server.close();
    fake.close();
    await rm(path, { recursive: true });
  });
  const dir = pathToFileURL(`${path}/`);
  const config = {
    apiKey: 'x', baseUrl: fake.url, model: 'm', priceIn: 0, priceOut: 0, usdToInr: 90,
    sarvamKey: key, sarvamUrl: `http://127.0.0.1:${server.address().port}`, sarvamModel: 'v', sarvamInrPer1000: 1000,
  };
  return { calls, dir, speech: createSpeech({ dir, loadConfig: () => config, retryDelayMs: 1 }) };
}
const line = { text: 'Haan', language: 'hindi', mood: 'calm', tone: 'normal', gender: 'male', slot: 0 };

test('a line is made once, saved and paid for once', async (t) => {
  const { speech, calls, dir } = await setUp(t);
  const pay = { payer: 'run', limit: 500 };
  const [a, b] = await Promise.all([speech.speak(line, pay), speech.speak(line, pay)]);
  assert.equal(a, b);
  assert.equal(await speech.speak(line, pay), a);
  assert.equal(calls.length, 1);
  assert.equal(await readFile(new URL(a, dir), 'utf8'), 'sound');
  assert.deepEqual(speech.spent('run'), { inr: 4, calls: 1 });
  assert.deepEqual(speech.spent('other'), { inr: 0, calls: 0 });
});

test('a line is acted out, with the voice and delivery for its feeling', async (t) => {
  const { speech, calls } = await setUp(t, { act: () => ({ text: 'अरे! 5 लाख?!', feeling: 'angry' }) });
  await speech.speak({ ...line, text: 'Kya, 5 lakh?', language: 'hinglish' }, { payer: 'run', limit: 500 });
  assert.equal(calls[0].text, 'अरे! 5 लाख?!');
  assert.equal(calls[0].language_code, 'hi-IN');
  assert.equal(calls[0].speaker, VOICES.hinglish.male[0][1]);
  assert.ok(calls[0].pace > 1.1 && calls[0].loudness > 1.4);
});

test('sarcasm is spoken in two parts, sweet and then dry', async (t) => {
  const { speech, calls, dir } = await setUp(t, { act: () => ({ text: 'वाआआह! | 5 लाख, है ना?', feeling: 'sarcastic' }) });
  const file = await speech.speak({ ...line, text: 'Wah, 5 lakh', tone: 'sarcastic' }, { payer: 'run', limit: 500 });
  const [sweet, dry] = calls.sort((a, b) => b.loudness - a.loudness);
  assert.deepEqual([sweet.text, dry.text], ['वाआआह!', '5 लाख, है ना?']);
  assert.deepEqual([sweet.speaker, dry.speaker], [VOICES.hindi.male[0][1], VOICES.hindi.male[0][0]]);
  assert.equal(await readFile(new URL(file, dir), 'utf8'), 'soundsound');
  assert.equal(speech.spent('run').calls, 2);
});

test('a line acted with a wrong number is spoken as it was written', async (t) => {
  const { speech, calls } = await setUp(t, { act: () => ({ text: 'अरे! 6 लाख?!', feeling: 'happy' }) });
  await speech.speak({ ...line, text: '5 lakh', mood: 'annoyed' }, { payer: 'run', limit: 500 });
  assert.equal(calls[0].text, '5 lakh');
  assert.ok(calls[0].loudness > 1.2);
});

test('the audio limit holds, even for lines made together', async (t) => {
  const { speech, calls } = await setUp(t);
  const results = await Promise.allSettled(['one', 'two', 'six', 'ten'].map((text) => speech.speak({ ...line, text }, { payer: 'run', limit: 10 })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.stop));
  assert.equal(calls.length, 2);
  assert.ok(speech.spent('run').inr <= 10);
});

test('a busy service is tried again, and a refused key is explained', async (t) => {
  const busy = await setUp(t, { statuses: [429, 503] });
  await busy.speech.speak(line, { payer: 'run', limit: 500 });
  assert.equal(busy.calls.length, 3);
  const refused = await setUp(t, { statuses: [403] });
  await assert.rejects(refused.speech.speak(line, { payer: 'run', limit: 500 }), (err) => err.stop && /not accepted/.test(err.message));
  assert.equal(refused.speech.spent('run').inr, 0);
  const none = await setUp(t, { key: '' });
  await assert.rejects(none.speech.speak(line, { payer: 'run', limit: 500 }), /No Sarvam key/);
});

test('ten people of one gender all get different voices', () => {
  for (const [language, { manager }] of Object.entries(VOICES)) {
    for (const gender of ['male', 'female']) {
      const voices = Array.from({ length: 10 }, (_, slot) => voiceFor({ language, gender, slot }));
      assert.equal(new Set([...voices, manager[0]]).size, 11, `${language} ${gender}`);
    }
  }
});

test('genders come back for old runs', async (t) => {
  const { speech } = await setUp(t);
  assert.deepEqual(await speech.genders(['Priya', 'Ravi', 'Sam'], { payer: 'run' }), ['female', 'male', 'male']);
});
