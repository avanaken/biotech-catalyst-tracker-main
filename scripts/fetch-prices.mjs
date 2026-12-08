#!/usr/bin/env node
/*
 * Refreshes the price snapshot in data/src/config.json from Yahoo Finance's public
 * chart feed (delayed quotes; only ticker symbols are sent).
 *
 * Usage: node scripts/fetch-prices.mjs [TICKER ...]
 *   With no arguments it prices every ticker in config.ranking plus every company file.
 *   Then run: node scripts/build-data.mjs
 *
 * config.priceDate is set to the OLDEST quote date among the ranked tickers, so the app
 * never labels a partly refreshed snapshot as current. Exits non-zero if any requested
 * ticker could not be priced, and leaves config.json untouched if nothing was fetched.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfgPath = path.join(root, 'data', 'src', 'config.json');
const config = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
const compDir = path.join(root, 'data', 'src', 'companies');
const fromFiles = fs.existsSync(compDir) ? fs.readdirSync(compDir).filter((f) => f.endsWith('.json') && !f.startsWith('_')).map((f) => f.replace(/\.json$/, '')) : [];
const ranked = [...(config.ranking || []), ...(config.valueRanking || [])].map((t) => String(t).toUpperCase()); // every published company: the catalyst list and the value screen's deep dives
const tickers = [...new Set((process.argv.slice(2).length ? process.argv.slice(2) : [...ranked, ...fromFiles]).map((t) => t.toUpperCase()))];
if (!tickers.length) { console.error('No tickers to price.'); process.exit(1); }

async function chunk(symbols) {
  const url = 'https://query1.finance.yahoo.com/v7/finance/spark?symbols=' + encodeURIComponent(symbols.join(',')) + '&range=1d&interval=1d';
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('quote feed returned ' + res.status);
  const body = await res.json();
  const out = {};
  for (const row of body?.spark?.result || []) {
    const m = row?.response?.[0]?.meta;
    if (!m || typeof m.regularMarketPrice !== 'number') continue;
    out[row.symbol] = {
      price: m.regularMarketPrice,
      date: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString().slice(0, 10) : null,
      week52High: m.fiftyTwoWeekHigh ?? null,
      week52Low: m.fiftyTwoWeekLow ?? null,
      name: m.longName || m.shortName || null,
      exchange: m.fullExchangeName || null,
    };
  }
  return out;
}

const prices = { ...(config.prices || {}) };
const missing = [];
let fetched = 0;
for (let i = 0; i < tickers.length; i += 10) {
  const part = tickers.slice(i, i + 10);
  try {
    const got = await chunk(part);
    for (const t of part) { if (got[t]) { prices[t] = got[t]; fetched++; } else missing.push(t); }
  } catch (e) {
    console.error('Chunk failed:', part.join(','), e.message);
    missing.push(...part);
  }
}
console.table(tickers.map((t) => ({ ticker: t, price: prices[t]?.price ?? null, date: prices[t]?.date ?? null, name: prices[t]?.name ?? null })));
if (!fetched) { console.error('No quotes fetched; config.json left unchanged.'); process.exit(1); }

// The snapshot date is the oldest quote among the tickers the app publishes.
const scope = ranked.length ? ranked : Object.keys(prices);
const dates = scope.map((t) => prices[t]?.date).filter(Boolean).sort();
const unpriced = scope.filter((t) => !prices[t]?.date);
config.prices = prices;
if (dates.length) config.priceDate = dates[0];
fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
fs.writeFileSync(cfgPath, JSON.stringify(config, null, 1) + '\n');
const newest = dates[dates.length - 1];
const older = scope.filter((t) => prices[t]?.date && prices[t].date < newest);
console.log(`Snapshot date set to ${config.priceDate}.` + (older.length ? ` Older than ${newest}: ${older.join(', ')}.` : ''));
if (unpriced.length) console.log('Ranked tickers with no price at all: ' + unpriced.join(', '));
if (missing.length) { console.error('No quote for: ' + missing.join(', ')); process.exit(1); }
