import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { parseEnv } from 'node:util';

const ENV_FILE = new URL('../.env', import.meta.url);

/** The Sarvam key can stay in another project's .env file, so there is no second copy of it. */
function keyFrom(path) {
  if (!path) return '';
  try {
    return parseEnv(readFileSync(path.replace(/^~(?=\/)/, homedir()), 'utf8')).SARVAM_API_KEY ?? '';
  } catch {
    return '';
  }
}

/** Read fresh for every run, so a key added to .env works without a restart. */
export function loadConfig() {
  let file = {};
  try {
    file = parseEnv(readFileSync(ENV_FILE, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const get = (key, fallback) => (process.env[key] || file[key] || fallback).trim();
  const number = (key, fallback) => {
    const value = Number(get(key, String(fallback)));
    if (!Number.isFinite(value) || value < 0) throw new Error(`${key} in .env must be a number`);
    return value;
  };
  return {
    apiKey: get('MUSE_API_KEY', ''),
    baseUrl: get('MUSE_BASE_URL', 'https://api.meta.ai/v1').replace(/\/+$/, ''),
    model: get('MUSE_MODEL', 'muse-ember-1.1'),
    priceIn: number('PRICE_IN_USD', 0.07),
    priceOut: number('PRICE_OUT_USD', 0.35),
    usdToInr: number('USD_TO_INR', 90),
    sarvamKey: (get('SARVAM_API_KEY', '') || keyFrom(get('SARVAM_KEY_FILE', ''))).trim(),
    sarvamUrl: get('SARVAM_BASE_URL', 'https://api.sarvam.ai').replace(/\/+$/, ''),
    sarvamModel: get('SARVAM_MODEL', 'bulbul:v4-flash'),
    sarvamInrPer1000: number('SARVAM_INR_PER_1000', 2.36),
  };
}
