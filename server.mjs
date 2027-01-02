#!/usr/bin/env node
/*
 * Local server for the biotech catalyst tracker. No dependencies.
 *
 *   node server.mjs            -> http://localhost:4173
 *   PORT=5000 node server.mjs
 *
 * Serves the static app and one API route, /api/quotes?symbols=VRTX,ALNY, which
 * fetches delayed quotes from Yahoo Finance's public chart feed so the app can show
 * live prices. Only ticker symbols leave this machine. If the feed is unreachable the
 * app keeps using the snapshot prices in the data files; quotes older than 15 minutes
 * are never passed off as live.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 4173;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.md': 'text/plain; charset=utf-8' };

const cache = new Map();   // symbol -> { at, quote }
const missing = new Map(); // symbol -> time the feed last returned nothing for it
const FRESH_MS = 60 * 1000;        // reuse a quote for a minute
const MAX_AGE_MS = 15 * 60 * 1000; // never serve a quote older than this
const MISSING_MS = 5 * 60 * 1000;  // do not re-ask for an unknown symbol more often than this
const FEED_TIMEOUT_MS = 6000;      // under the app's 9 s limit

async function fetchChunk(symbols) {
  const url = 'https://query1.finance.yahoo.com/v7/finance/spark?symbols=' + encodeURIComponent(symbols.join(',')) + '&range=1d&interval=1d';
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(FEED_TIMEOUT_MS) });
  if (!res.ok) throw new Error('quote feed returned ' + res.status);
  const body = await res.json();
  const out = {};
  for (const row of body?.spark?.result || []) {
    const meta = row?.response?.[0]?.meta;
    if (!meta || typeof meta.regularMarketPrice !== 'number') continue;
    const t = meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000) : null;
    out[row.symbol] = {
      price: meta.regularMarketPrice,
      previousClose: typeof meta.chartPreviousClose === 'number' ? meta.chartPreviousClose : (typeof meta.previousClose === 'number' ? meta.previousClose : null),
      week52High: meta.fiftyTwoWeekHigh ?? null,
      week52Low: meta.fiftyTwoWeekLow ?? null,
      date: t ? t.toISOString().slice(0, 10) : null,
      currency: meta.currency || 'USD',
    };
  }
  return out;
}

async function quotes(symbols) {
  const now = Date.now();
  const need = symbols.filter((s) => (!cache.has(s) || now - cache.get(s).at > FRESH_MS) && !(missing.has(s) && now - missing.get(s) < MISSING_MS));
  const chunks = [];
  for (let i = 0; i < need.length; i += 10) chunks.push(need.slice(i, i + 10));
  // Chunks run side by side, so one slow request cannot hold up the rest.
  const results = await Promise.allSettled(chunks.map((part) => fetchChunk(part)));
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') { console.error('[quotes]', chunks[i].join(','), r.reason?.message || r.reason); return; }
    for (const s of chunks[i]) {
      if (r.value[s]) { cache.set(s, { at: now, quote: r.value[s] }); missing.delete(s); }
      else missing.set(s, now);
    }
  });
  const out = {};
  let oldest = null;
  for (const s of symbols) {
    const hit = cache.get(s);
    if (!hit || now - hit.at > MAX_AGE_MS) continue; // too old to call live
    out[s] = { ...hit.quote, fetchedAt: new Date(hit.at).toISOString() };
    if (oldest === null || hit.at < oldest) oldest = hit.at;
  }
  return { quotes: out, oldestFetchedAt: oldest === null ? null : new Date(oldest).toISOString() };
}

function send(res, status, type, body, extra) {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...(extra || {}) });
  res.end(body);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/quotes') {
    const symbols = [...new Set((url.searchParams.get('symbols') || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)))].slice(0, 80);
    const q = symbols.length ? await quotes(symbols) : { quotes: {}, oldestFetchedAt: null };
    send(res, 200, TYPES['.json'], JSON.stringify({ fetchedAt: new Date().toISOString(), source: 'Yahoo Finance (delayed)', ...q }), { 'Cache-Control': 'no-store' });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, 'text/plain', 'Method not allowed'); return; }
  // static files, confined to the app folder
  let rel = decodeURIComponent(url.pathname);
  if (rel.includes('\0')) { send(res, 400, 'text/plain', 'Bad request'); return; }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(root, rel));
  const hidden = path.relative(root, file).split(path.sep).some((seg) => seg.startsWith('.'));
  if (!file.startsWith(root + path.sep) || hidden) { send(res, 403, 'text/plain', 'Forbidden'); return; }
  fs.readFile(file, (e, buf) => {
    if (e) { send(res, 404, 'text/plain', 'Not found'); return; }
    send(res, 200, TYPES[path.extname(file)] || 'application/octet-stream', req.method === 'HEAD' ? '' : buf, { 'Cache-Control': 'no-cache' });
  });
}

const server = http.createServer((req, res) => {
  // A malformed URL (bad escape, bad host) must not take the server down.
  handle(req, res).catch((e) => {
    const bad = e instanceof URIError || e?.code === 'ERR_INVALID_URL';
    if (!res.headersSent) send(res, bad ? 400 : 500, 'text/plain', bad ? 'Bad request' : 'Server error');
    else res.end();
    if (!bad) console.error('[server]', e);
  });
});

server.listen(port, '127.0.0.1', () => console.log(`Biotech catalyst tracker running at http://localhost:${port}`));
