#!/usr/bin/env node
/*
 * Median daily trading in dollars over the last three months, for every company with a drug before Phase 3 (the early-stage screen's
 * neglect score). From Yahoo Finance's public chart feed; only ticker symbols are sent. Analyst counts in the file are kept as they are.
 *
 * Usage: node scripts/fetch-attention.mjs [TICKER ...]     Then: node scripts/build-data.mjs --strict
 * Exits non-zero if a ticker could not be read, and leaves the file untouched if none could. A ticker that failed keeps its older figure and date.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const file = new URL('../data/src/attention.json', import.meta.url);
const EARLY = ['Preclinical', 'Phase 1', 'Phase 2'];

/** { dailyUSDm, dailyDate } from one chart response, or null when it has fewer than 20 trading days or is not in US dollars. */
export function trading(body) {
  const r = body?.chart?.result?.[0], q = r?.indicators?.quote?.[0];
  if (!r || !q || r.meta?.currency !== 'USD') return null;
  const days = (r.timestamp || []).map((t, i) => ({ t, usd: q.close?.[i] * q.volume?.[i] })).filter((d, i) => q.close?.[i] != null && q.volume?.[i] != null && Number.isFinite(d.usd));
  if (days.length < 20) return null;
  const usd = days.map((d) => d.usd).sort((a, b) => a - b), mid = usd.length >> 1;
  const median = usd.length % 2 ? usd[mid] : (usd[mid - 1] + usd[mid]) / 2;
  return { dailyUSDm: Math.round(median / 1e4) / 100, dailyDate: new Date(days.at(-1).t * 1000).toISOString().slice(0, 10) };
}

export async function collect(tickers, before, get = fetch) {
  const out = { ...before }, missing = [];
  for (const t of tickers) {
    try {
      const res = await get('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(t) + '?range=3mo&interval=1d', { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
      const found = res.ok ? trading(await res.json()) : null;
      if (found) out[t] = { ...out[t], ...found }; else missing.push(t);
    } catch { missing.push(t); }
  }
  return { tickers: out, missing };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const dir = new URL('../data/src/companies/', import.meta.url), read = (u) => JSON.parse(fs.readFileSync(u, 'utf8'));
  const full = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_')).map((f) => read(new URL(f, dir)));
  const quick = read(new URL('../data/src/value/firstpass.json', import.meta.url)).companies.filter((c) => !c.exclude && !full.some((f) => f.ticker === c.ticker));
  const all = [...full, ...quick].filter((c) => (c.assets || []).some((a) => EARLY.includes(a.stage))).map((c) => c.ticker);
  const asked = process.argv.slice(2).map((t) => t.toUpperCase()), old = read(file);
  const want = asked.length ? asked : all, got = await collect(want, old.tickers);
  if (got.missing.length === want.length) { console.error('No trading read; attention.json left unchanged.'); process.exit(1); }
  fs.writeFileSync(file, JSON.stringify({ ...old, tickers: got.tickers }, null, 1) + '\n');
  console.log('Trading read for ' + (want.length - got.missing.length) + ' of ' + want.length + ' companies.');
  if (got.missing.length) { console.error('Not read: ' + got.missing.join(', ')); process.exit(1); }
}
