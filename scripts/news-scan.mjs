#!/usr/bin/env node
/*
 * The daily news scan: which tracked companies have something to read in a window of days.
 *
 * It uses no model and decides nothing. It lists, company by company, the signs that a trial result, an FDA decision, a
 * quarterly report or a financing may have come out, so that the daily session (scripts/rnpv-daily-prompt.md) reads
 * primary sources only for those companies. Four sources:
 *   1. Catalysts on file (data/src/companies/<TICKER>.json) whose date or window end falls in the window.
 *   2. SEC filings in the window: 8-K with its items, 6-K, 10-Q, 10-K, 20-F, offerings, merger and tender documents.
 *      From the SEC's per-company feed (data.sec.gov/submissions). The SEC company numbers are kept in
 *      data/src/sec-ciks.json; a company new to the tracker is looked up once and added there.
 *   3. A share-price move of 15% or more in one day, or 20% or more over the window (the quote feed fetch-prices.mjs uses).
 *   4. ClinicalTrials.gov: trials of the company that were stopped (terminated, suspended, withdrawn) or had results
 *      posted, with a registry update in the window.
 *
 * Usage: node scripts/news-scan.mjs [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--out file.json] [TICKER ...]
 *   --since       first day of the window. Default: the date of the last entry in data/src/rnpv-log.json (or the baseline's
 *                 date when nothing is logged yet), at most 7 days back.
 *   --until       last day of the window. Default: today (this machine's date).
 *   --out         also write the full result (every signal, with links) as JSON.
 *   --no-sec, --no-prices, --no-registry   leave a source out.
 *   --shared ID   print the other tracked drugs that share a target with a drug (TICKER:asset-id, an asset id or a ticker),
 *                 from data/src/targets.json, and exit. Nothing is fetched.
 *
 * What is sent out: ticker symbols to the quote feed, SEC company numbers and ticker symbols to the SEC, company names to
 * ClinicalTrials.gov. Requests name this program only ("biotech-tracker-news-scan/1.0"): no email address or other contact
 * detail is sent. The SEC asks automated readers for a contact; if it refuses a request the scan says so and carries on
 * with the other three sources. A source that fails never stops the scan: the result says which sources answered.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'data', 'src');
const args = process.argv.slice(2);
const VALUE_FLAGS = new Set(['--since', '--until', '--out', '--shared']);
const argOf = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const has = (f) => args.includes(f);
const only = args.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.has(args[i - 1])).map((t) => t.toUpperCase());
const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return iso(d); };
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

const MAX_BACK = 7;        // days: a longer gap than this is a catch-up, which is asked for with --since
const DAY_MOVE = 15;       // percent in one day
const WINDOW_MOVE = 20;    // percent over the window
const NAME = 'biotech-tracker-news-scan/1.0';

// ---- the companies -------------------------------------------------------------------------------------------------
const compDir = path.join(SRC, 'companies');
const files = fs.readdirSync(compDir).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
const companies = [];
for (const f of files) {
  const raw = fs.readFileSync(path.join(compDir, f), 'utf8');
  let c; try { c = JSON.parse(raw); } catch { console.error(`${f}: not valid JSON, skipped`); continue; }
  if (!c.ticker) continue;
  companies.push({ ticker: String(c.ticker).toUpperCase(), name: c.name || c.ticker, data: c, raw });
}
companies.sort((a, b) => (a.ticker < b.ticker ? -1 : 1));

// ---- --shared: read-through from the Target evidence data ------------------------------------------------------------
if (argOf('--shared')) {
  const want = argOf('--shared');
  const t = readJson(path.join(SRC, 'targets.json'), null);
  if (!t || !Array.isArray(t.drugs)) { console.error('data/src/targets.json is missing or unreadable (run node scripts/target-scan.mjs)'); process.exit(1); }
  const drugName = (id) => {
    const [tk, asset] = id.split(':');
    const c = companies.find((x) => x.ticker === tk);
    const a = c && (c.data.assets || []).find((x) => x.id === asset);
    return a ? `${tk} ${a.drug}${a.indication ? ` (${String(a.indication).slice(0, 60)})` : ''}, ${a.stage || 'stage not given'}` : id;
  };
  const mine = t.drugs.filter((d) => d.id === want || d.asset === want || d.ticker === want.toUpperCase());
  if (!mine.length) { console.log(`No drug in data/src/targets.json matches "${want}".`); process.exit(0); }
  for (const d of mine) {
    const genes = (d.targets || []).map((x) => x.s).filter(Boolean);
    console.log(`${drugName(d.id)}: ${genes.length ? `target ${genes.join(', ')}` : 'no single-gene target on file'}`);
    for (const g of genes) {
      const others = ((t.targets[g] || {}).tracked || []).filter((id) => id !== d.id && id.split(':')[0] !== d.ticker);
      if (!others.length) { console.log(`   ${g}: no other tracked drug on this target`); continue; }
      for (const id of others) console.log(`   ${g}: ${drugName(id)}`);
    }
  }
  console.log(`(Target evidence data as of ${t.asOf || 'unknown'}.)`);
  process.exit(0);
}

// ---- the window ------------------------------------------------------------------------------------------------------
const until = argOf('--until') || iso(new Date());
const log = readJson(path.join(SRC, 'rnpv-log.json'), null);
const lastEntry = log && Array.isArray(log.entries) && log.entries.length ? log.entries[log.entries.length - 1] : null;
let since = argOf('--since');
const notes = [];
if (!since) {
  const base = readJson(path.join(SRC, 'rnpv-baseline.json'), null);
  const from = (lastEntry && lastEntry.date) || (base && base.date) || addDays(until, -1);
  const floor = addDays(until, -MAX_BACK);
  since = from < floor ? floor : from;
  if (from < floor) notes.push(`The last recorded day is ${from}, more than ${MAX_BACK} days before ${until}: only the last ${MAX_BACK} days were scanned. The days before ${since} need a catch-up (--since ${from}).`);
}
if (!isDate(since) || !isDate(until) || since > until) { console.error(`bad window: --since ${since} --until ${until} (use YYYY-MM-DD, since on or before until)`); process.exit(1); }
const inWin = (d) => isDate((d || '').slice(0, 10)) && d.slice(0, 10) >= since && d.slice(0, 10) <= until;
const scope = only.length ? companies.filter((c) => only.includes(c.ticker)) : companies;
if (!scope.length) { console.error('No tracked company matches the tickers given.'); process.exit(1); }

const found = new Map(scope.map((c) => [c.ticker, { ticker: c.ticker, name: c.name, score: 0, catalysts: [], filings: [], move: null, trials: [] }]));
const status = { catalysts: 'ok', sec: 'left out', prices: 'left out', registry: 'left out' };

async function getJson(url, headers, tries = 2) {
  let last = { ok: false, status: 0, body: null };
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
      if (res.ok) return { ok: true, status: res.status, body: await res.json() };
      last = { ok: false, status: res.status, body: null };
      if (res.status === 403 || res.status === 404) return last;       // a refusal or a missing page will not change on a retry
    } catch (e) { last = { ok: false, status: 0, body: null, error: e.message }; }
    await new Promise((r) => setTimeout(r, 800 * (i + 1)));
  }
  return last;
}
async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const x = items[i++]; await fn(x); } }));
}

// ---- 1. catalysts on file --------------------------------------------------------------------------------------------
const IMPORTANCE = { high: 3, medium: 2, low: 1 };
for (const c of scope) {
  for (const k of c.data.catalysts || []) {
    const d = (k.date || '').slice(0, 10), w = (k.windowEnd || '').slice(0, 10);
    const due = inWin(d) ? d : inWin(w) ? w : null;
    if (!due) continue;
    const a = (c.data.assets || []).find((x) => x.id === k.assetId);
    found.get(c.ticker).catalysts.push({
      on: due, date: d || null, windowEnd: w && w !== d ? w : undefined, dateLabel: k.dateLabel || undefined, certainty: k.certainty || undefined,
      windowCloses: !inWin(d) && inWin(w) ? true : undefined,
      event: k.event || '', type: k.type || '', importance: k.importance || '', assetId: k.assetId || undefined,
      drug: a ? a.drug : undefined, stage: a ? a.stage : undefined, approvalPctNow: a ? a.posApprovalPct : undefined,
      posPct: k.posPct ?? undefined, winLooksLike: k.winLooksLike || undefined, sourceUrl: k.sourceUrl || undefined,
    });
  }
}

// ---- 2. SEC filings --------------------------------------------------------------------------------------------------
const FORMS = { '8-K': 3, '8-K/A': 2, '6-K': 2, '10-Q': 2, '10-K': 2, '20-F': 2, '40-F': 2, '424B5': 2, '424B4': 2, 'DEFM14A': 3, 'PREM14A': 3, 'SC TO-T': 3, 'SC 14D9': 3, 'SC TO-I': 2, '25': 3, '15-12B': 3, 'NT 10-Q': 2, 'NT 10-K': 2 };
const ITEMS = { '1.01': 'agreement signed', '1.02': 'agreement ended', '2.01': 'acquisition or sale completed', '2.02': 'financial results', '2.05': 'restructuring', '2.06': 'impairment', '3.01': 'listing notice', '3.02': 'shares sold privately', '3.03': 'change to shareholder rights', '5.01': 'change in control', '5.03': 'bylaws or fiscal year', '5.02': 'officers or directors', '5.07': 'shareholder vote', '7.01': 'release furnished', '8.01': 'other events (often trial or FDA news)', '9.01': 'exhibits' };
const FORM_NOTE = { '6-K': 'report of a foreign company (open it: it may be a results release)', '10-Q': 'quarterly report', '10-K': 'annual report', '20-F': 'annual report (foreign)', '40-F': 'annual report (Canadian)', '424B5': 'offering prospectus', '424B4': 'offering prospectus', 'DEFM14A': 'merger proxy', 'PREM14A': 'merger proxy (preliminary)', 'SC TO-T': 'tender offer by a buyer', 'SC 14D9': 'response to a tender offer', 'SC TO-I': 'tender offer by the company', '25': 'delisting notice', '15-12B': 'deregistration', 'NT 10-Q': 'late quarterly report', 'NT 10-K': 'late annual report' };
const filingScore = (f) => {
  if (!f.form.startsWith('8-K')) return FORMS[f.form] || 0;
  const it = f.items || [];
  if (it.some((x) => ['7.01', '8.01', '1.01', '1.02', '2.01', '2.05', '3.01', '5.01'].includes(x))) return 3;
  if (it.some((x) => ['2.02', '3.02', '2.06'].includes(x))) return 2;
  return 0.5;
};
const TAIL = new Set(['incorporated', 'inc', 'corp', 'corporation', 'co', 'company', 'ltd', 'limited', 'plc', 'llc', 'lp', 'sa', 'se', 'nv', 'ag', 'gmbh', 'ab', 'bv', 'holdings', 'holding', 'group']);
function norm(s) {
  const w = String(s || '').toLowerCase().replace(/\ba\/s\b/g, ' ').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
  if (w[0] === 'the') w.shift();
  while (w.length > 1 && TAIL.has(w[w.length - 1])) w.pop();
  return w.join(' ');
}
const sameName = (a, b) => { const x = norm(a), y = norm(b); return x.length >= 4 && y.length >= 4 && (x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `)); };

if (!has('--no-sec')) {
  const cikPath = path.join(SRC, 'sec-ciks.json');
  const store = readJson(cikPath, null) || {};
  store.about = 'SEC company numbers (CIK) of the tracked companies, read by scripts/news-scan.mjs. Each was checked against the SEC feed, which lists the ticker or the company name under that number. "none" holds companies with no SEC number found (not an SEC registrant, or the lookup failed): delete a ticker from "none" to have it looked up again.';
  store.ciks = store.ciks || {};
  store.none = store.none || {};
  const before = JSON.stringify(store);
  const H = { 'User-Agent': NAME, Accept: 'application/json' };
  // The SEC allows automated readers 10 requests a second and answers 403 above that, so requests go one at a time, about four a second.
  let lastCall = 0, limited = false;
  const sec = async (url) => {
    const wait = lastCall + 250 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const r = await getJson(url, H);
    if (r.status === 429) { limited = true; r.status = 403; }
    return r;
  };
  const feed = (cik) => sec(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, '0')}.json`);
  const belongs = (sub, c) => (sub.tickers || []).map((t) => String(t).toUpperCase()).includes(c.ticker) || sameName(sub.name, c.name) || (sub.formerNames || []).some((f) => sameName(f.name, c.name));
  let refused = false, answered = 0;
  const noNumber = [], mismatch = [];

  /** Finds a company's SEC number: first the numbers its own source links cite, then the SEC's name lookup. */
  async function resolve(c) {
    const count = new Map();
    for (const re of [/edgar\/data\/0*(\d{3,10})\//g, /[?&]CIK=0*(\d{3,10})\b/gi, /CIK0*(\d{3,10})\.json/g]) for (const m of c.raw.matchAll(re)) count.set(m[1], (count.get(m[1]) || 0) + 1);
    const cands = [...count].sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0]);
    for (const cik of cands) {
      const r = await feed(cik);
      if (r.status === 403) { refused = true; return null; }
      if (r.ok && belongs(r.body, c)) return { cik: Number(cik), sub: r.body };
    }
    const look = await sec(`https://efts.sec.gov/LATEST/search-index?keysTyped=${encodeURIComponent(c.ticker)}`);
    if (look.status === 403) { refused = true; return null; }
    const hits = (look.ok && look.body && look.body.hits && look.body.hits.hits) || [];
    for (const h of hits.slice(0, 5)) {
      const tk = String((h._source && h._source.tickers) || '').toUpperCase().split(/[\s,]+/);
      if (!tk.includes(c.ticker)) continue;
      const r = await feed(h._id);
      if (r.ok && belongs(r.body, c)) return { cik: Number(h._id), sub: r.body };
    }
    return null;
  }

  await pool(scope, 1, async (c) => {
    if (refused) return;
    let sub = null;
    if (store.ciks[c.ticker]) {
      const r = await feed(store.ciks[c.ticker]);
      if (r.status === 403) { refused = true; return; }
      if (r.ok && belongs(r.body, c)) sub = r.body;
      else if (r.ok) { mismatch.push(c.ticker); delete store.ciks[c.ticker]; }
      else return;                                                        // the feed did not answer for this company: say nothing found, keep the number
    }
    if (!sub && !store.ciks[c.ticker]) {
      if (store.none[c.ticker]) { noNumber.push(c.ticker); return; }
      const got = await resolve(c);
      if (refused) return;
      if (!got) { store.none[c.ticker] = until; noNumber.push(c.ticker); return; }
      store.ciks[c.ticker] = got.cik; sub = got.sub;
    }
    if (!sub) return;
    answered++;
    const r = (sub.filings && sub.filings.recent) || {};
    const cik = store.ciks[c.ticker];
    for (let i = 0; i < (r.form || []).length; i++) {
      if (FORMS[r.form[i]] == null || !inWin(r.filingDate[i])) continue;
      const items = String((r.items || [])[i] || '').split(',').map((x) => x.trim()).filter(Boolean);
      const acc = String(r.accessionNumber[i] || '');
      found.get(c.ticker).filings.push({
        date: r.filingDate[i], form: r.form[i], items: items.length ? items : undefined,
        what: r.form[i].startsWith('8-K') ? items.filter((x) => x !== '9.01').map((x) => ITEMS[x] || `item ${x}`).join('; ') : FORM_NOTE[r.form[i]] || '',
        url: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, '')}/${(r.primaryDocument || [])[i] || ''}`,
        index: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, '')}/${acc}-index.htm`,
      });
    }
  });
  // keep the store tidy and write it only when it changed
  store.ciks = Object.fromEntries(Object.entries(store.ciks).sort());
  store.none = Object.fromEntries(Object.entries(store.none).sort());
  if (JSON.stringify(store) !== before) fs.writeFileSync(cikPath, `${JSON.stringify(store, null, 1)}\n`);
  status.sec = !refused ? `ok (${answered} of ${scope.length} companies answered)`
    : answered ? `INCOMPLETE: the SEC refused requests after ${answered} of ${scope.length} companies (it limits automated readers); filings are missing for the rest`
      : limited ? 'NOT READ: the SEC is limiting requests from this address for now (too many too fast earlier); it lifts the limit after 10 minutes without a request, so run the scan again later. No filings in this scan'
        : 'refused by the SEC (it asks automated readers for a contact): no filings in this scan';
  if (noNumber.length) notes.push(`No SEC company number for: ${noNumber.sort().join(', ')} (no filings were checked for them).`);
  if (mismatch.length) notes.push(`The stored SEC number no longer matched and was looked up again for: ${mismatch.join(', ')}.`);
}

// ---- 3. price moves --------------------------------------------------------------------------------------------------
if (!has('--no-prices')) {
  const span = Math.round((Date.parse(until) - Date.parse(since)) / 86400000);
  const range = span <= 20 ? '1mo' : span <= 75 ? '3mo' : '1y';
  let ok = 0; const failed = [];
  const list = scope.map((c) => c.ticker);
  for (let i = 0; i < list.length; i += 10) {
    const part = list.slice(i, i + 10);
    const r = await getJson(`https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(part.join(','))}&range=${range}&interval=1d`, { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' });
    const rows = (r.ok && r.body && r.body.spark && r.body.spark.result) || [];
    const seen = new Set();
    for (const row of rows) {
      const x = row && row.response && row.response[0];
      const ts = (x && x.timestamp) || [], cl = (x && x.indicators && x.indicators.quote && x.indicators.quote[0] && x.indicators.quote[0].close) || [];
      const bars = ts.map((t, j) => ({ d: new Date(t * 1000).toISOString().slice(0, 10), c: cl[j] })).filter((b) => typeof b.c === 'number' && b.c > 0);
      if (bars.length < 2 || !found.has(row.symbol)) continue;
      seen.add(row.symbol); ok++;
      let worst = null, first = null;
      for (let j = 1; j < bars.length; j++) {
        if (!inWin(bars[j].d)) continue;
        if (first == null) first = j;
        const pct = (bars[j].c / bars[j - 1].c - 1) * 100;
        if (!worst || Math.abs(pct) > Math.abs(worst.pct)) worst = { date: bars[j].d, pct };
      }
      if (first == null) continue;
      const last = bars.filter((b) => inWin(b.d)).pop();
      const windowPct = (last.c / bars[first - 1].c - 1) * 100;
      if (Math.abs(worst.pct) >= DAY_MOVE || Math.abs(windowPct) >= WINDOW_MOVE) {
        found.get(row.symbol).move = { day: worst.date, dayPct: Math.round(worst.pct * 10) / 10, windowPct: Math.round(windowPct * 10) / 10, close: Math.round(last.c * 100) / 100, closeDate: last.d };
      }
    }
    for (const t of part) if (!seen.has(t)) failed.push(t);
  }
  status.prices = ok ? `ok (${ok} of ${list.length} companies priced)` : 'the quote feed did not answer: no price moves in this scan';
  if (ok && failed.length) notes.push(`No price history for: ${failed.join(', ')}.`);
}

// ---- 4. ClinicalTrials.gov: stopped trials and posted results -------------------------------------------------------
if (!has('--no-registry')) {
  const also = (readJson(path.join(SRC, 'registry-sponsors.json'), {}) || {}).also || {};
  const names = [];                                                        // [normalised name, ticker]
  for (const c of scope) { names.push([norm(c.name), c.ticker]); for (const n of also[c.ticker] || []) names.push([norm(n), c.ticker]); }
  const usable = names.filter(([n]) => n.length >= 4);
  const owner = (sponsor) => { const s = norm(sponsor); const hit = usable.find(([n]) => s === n || s.startsWith(`${n} `) || n.startsWith(`${s} `)); return hit ? hit[1] : null; };
  const filter = `AREA[LastUpdatePostDate]RANGE[${since},MAX] AND (AREA[OverallStatus](TERMINATED OR SUSPENDED OR WITHDRAWN) OR AREA[ResultsFirstPostDate]RANGE[${since},MAX])`;
  const fields = 'NCTId,BriefTitle,OverallStatus,Phase,LeadSponsorName,CollaboratorName,WhyStopped,LastUpdatePostDate,ResultsFirstPostDate';
  let ok = true, n = 0;
  for (let i = 0; i < usable.length && ok; i += 15) {
    const spons = usable.slice(i, i + 15).map(([x]) => `"${x}"`).join(' OR ');
    let token = '';
    for (let page = 0; page < 5; page++) {
      const q = new URLSearchParams({ 'query.spons': spons, 'filter.advanced': filter, fields, pageSize: '200' });
      if (token) q.set('pageToken', token);
      const r = await getJson(`https://clinicaltrials.gov/api/v2/studies?${q}`, { 'User-Agent': NAME, Accept: 'application/json' });
      if (!r.ok) { ok = false; break; }
      for (const s of r.body.studies || []) {
        const p = s.protocolSection || {}, st = p.statusModule || {}, sp = p.sponsorCollaboratorsModule || {};
        const lead = (sp.leadSponsor || {}).name || '';
        const tk = owner(lead) || (sp.collaborators || []).map((x) => owner(x.name)).find(Boolean);
        const upd = (st.lastUpdatePostDateStruct || {}).date || '';
        if (!tk || !found.has(tk) || upd > until) continue;
        const res = (st.resultsFirstPostDateStruct || {}).date || '';
        const stopped = ['TERMINATED', 'SUSPENDED', 'WITHDRAWN'].includes(st.overallStatus);
        if (!stopped && !inWin(res)) continue;
        const id = (p.identificationModule || {}).nctId;
        if (found.get(tk).trials.some((x) => x.nct === id)) continue;
        n++;
        found.get(tk).trials.push({
          nct: id, title: ((p.identificationModule || {}).briefTitle || '').slice(0, 140), sponsor: lead, phase: ((p.designModule || {}).phases || []).join('/') || undefined,
          status: st.overallStatus, whyStopped: st.whyStopped || undefined, resultsPosted: inWin(res) ? res : undefined, updated: upd,
          url: `https://clinicaltrials.gov/study/${id}`,
        });
      }
      token = r.body.nextPageToken || '';
      if (!token) break;
    }
  }
  status.registry = ok ? `ok (${n} trial${n === 1 ? '' : 's'} flagged)` : 'ClinicalTrials.gov did not answer: no registry signals in this scan';
}

// ---- score, split off what the last run already looked at, print ------------------------------------------------------
const seenBefore = [];
const toRead = [];
const lastChecked = new Set(lastEntry && lastEntry.date >= since ? (lastEntry.checked || []).map((t) => String(t).toUpperCase()) : []);
for (const f of found.values()) {
  f.catalysts.sort((a, b) => (a.on < b.on ? -1 : 1));
  f.filings.sort((a, b) => (a.date < b.date ? 1 : -1));
  f.score = f.catalysts.reduce((s, k) => s + (IMPORTANCE[k.importance] || 1), 0) + f.filings.reduce((s, x) => s + filingScore(x), 0)
    + (f.move ? (Math.abs(f.move.dayPct) >= 30 ? 4 : 3) : 0) + f.trials.reduce((s, t) => s + (t.status === 'TERMINATED' || t.resultsPosted ? 2 : 1), 0);
  f.score = Math.round(f.score * 10) / 10;
  if (!f.score) continue;
  const dates = [...f.catalysts.map((k) => k.on), ...f.filings.map((x) => x.date), ...(f.move ? [f.move.day] : []), ...f.trials.map((t) => t.updated)];
  if (lastChecked.has(f.ticker) && dates.every((d) => d <= lastEntry.date)) seenBefore.push(f.ticker); else toRead.push(f);
}
toRead.sort((a, b) => b.score - a.score || (a.ticker < b.ticker ? -1 : 1));
const quiet = [...found.values()].filter((f) => !f.score).map((f) => f.ticker);

const sgn = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(1)}%`;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
console.log(`News scan, ${since} to ${until}${lastEntry ? ` (last logged day: ${lastEntry.date})` : ' (nothing logged yet)'}: ${toRead.length} of ${scope.length} companies have something to read${seenBefore.length ? `, ${seenBefore.length} more were looked at in the last run` : ''}.`);
console.log(`Sources: catalysts on file ${status.catalysts}; SEC filings ${status.sec}; prices ${status.prices}; trial registry ${status.registry}.`);
for (const x of notes) console.log(`Note: ${x}`);
let rank = 0;
for (const f of toRead) {
  console.log(`\n${String(++rank).padStart(2)}. ${f.ticker} ${f.name} (score ${f.score})`);
  if (f.move) console.log(`     price ${sgn(f.move.dayPct)} on ${f.move.day}${Math.abs(f.move.windowPct - f.move.dayPct) >= 1 ? `, ${sgn(f.move.windowPct)} over the window` : ''} (close ${f.move.close})`);
  for (const x of f.filings) console.log(`     ${x.date} ${x.form}${x.items ? ` [${x.items.join(', ')}]` : ''}${x.what ? `: ${x.what}` : ''}`);
  for (const k of f.catalysts) console.log(`     catalyst ${k.on}${k.windowCloses ? ' (window closes)' : ''} [${k.importance || 'n/a'}; ${k.type}${k.posPct != null ? `; odds on file ${k.posPct}%` : ''}]: ${clip(k.event, 150)}`);
  for (const t of f.trials) console.log(`     trial ${t.nct} ${t.status}${t.phase ? ` ${t.phase}` : ''}${t.resultsPosted ? `, results posted ${t.resultsPosted}` : ''}${t.whyStopped ? `, why stopped: ${clip(t.whyStopped, 90)}` : ''}: ${clip(t.title, 80)}`);
}
if (seenBefore.length) console.log(`\nLooked at in the last run, nothing newer: ${seenBefore.sort().join(', ')}`);
console.log(`\nNothing found for ${quiet.length} companies.`);

const out = argOf('--out');
if (out) {
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(path.resolve(out), JSON.stringify({ since, until, made: new Date().toISOString(), lastLoggedDay: lastEntry ? lastEntry.date : null, sources: status, notes, companies: toRead, seenBefore, quiet }, null, 1));
  console.log(`Full result with links: ${path.resolve(out)}`);
}
