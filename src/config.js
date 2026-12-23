import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const ENV_FILE = new URL('../.env', import.meta.url);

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
  };
}
