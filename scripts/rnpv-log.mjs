#!/usr/bin/env node
/*
 * The daily rNPV change log.
 *
 * Values every company in the built data (data/companies.js) with the tracker's own engine (js/rnpv.js) and compares it with the baseline, the same valuation taken the last time a day was
 * logged. The difference, drug by drug and company by company, is the day's entry in data/src/rnpv-log.json, which build-data.mjs publishes to data/changes.js for the "Daily changes" tab.
 * Nothing here decides a number: the research files are edited by the daily session (scripts/rnpv-daily-prompt.md); this script only measures what moved and records why.
 *
 *   node scripts/rnpv-log.mjs --baseline                      record the current build as the baseline (first run, or after a deliberate re-base); no log entry
 *   node scripts/rnpv-log.mjs --log --notes <notes.json>      diff against the baseline, write today's entry, move the baseline to the current build
 *   node scripts/rnpv-log.mjs --check                         print the diff against the baseline and change nothing (on a date already logged: what
 *                                                             moved since that date's entry was last written)
 *   options: --date YYYY-MM-DD (default: today, local), --strict (exit 1 when a change has no reason), --dry (print the entry, write nothing),
 *            --fresh (on a date already logged, take nothing from that date's earlier entry)
 *
 * Run `node scripts/build-data.mjs` first: this reads the built data/*.js, not the sources.
 * Notes file: {"_meta": {"checked": ["TICKER", ...], "summary": "one sentence"},
 *              "TICKER": {"why": "...", "sources": [{"title": "...", "url": "..."}], "assets": {"<asset id>": {"why": "...", "sources": [...]}}}}
 * Running it again on the same date still measures against the state before that date's first run, and adds to that date's entry: the earlier run's
 * reasons, sources and checked list are kept for whatever the new notes leave out, so a second run need only explain what it changed itself. A reason
 * given again for the same company is added after the earlier one ("Later the same day: ..."). A company the entry already records that has moved
 * again since needs a reason of its own. --fresh replaces the entry outright.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RNPV = require('../js/rnpv.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'data', 'src');
const BASE = path.join(SRC, 'rnpv-baseline.json');
const LOG = path.join(SRC, 'rnpv-log.json');
const args = process.argv.slice(2);
const argOf = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const has = (flag) => args.includes(flag);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const date = argOf('--date') || today();
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { console.error(`--date must be YYYY-MM-DD, got ${date}`); process.exit(1); }

const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

/** The built companies, as the app sees them. */
function loadCompanies() {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['meta', 'companies']) {
    const p = path.join(root, 'data', `${f}.js`);
    if (!fs.existsSync(p)) { console.error(`missing ${p}: run node scripts/build-data.mjs first`); process.exit(1); }
    vm.runInContext(fs.readFileSync(p, 'utf8'), ctx);
  }
  return ctx.BT.companies || [];
}

/** One valuation of everything: per company, the per-share value and the pipeline value, and per drug its rNPV with the inputs that drive it. */
function valueAll() {
  const out = {};
  for (const c of loadCompanies()) {
    let v;
    try { v = RNPV.valueCompany(c); } catch (e) { console.error(`${c.ticker}: could not be valued (${e.message})`); continue; }
    const assets = {};
    for (const a of c.assets || []) {
      const x = (v.assets || []).find((y) => y.id === a.id);
      assets[a.id] = {
        drug: a.drug, indication: a.indication || '', rNPV: x && Number.isFinite(x.rNPV) ? x.rNPV : null,
        inputs: {
          stage: a.stage, peakSalesUSDm: a.peakSalesUSDm, approvalPct: a.pos && a.pos.approvalPct, nextCatalystPct: a.pos && a.pos.nextCatalystPct,
          currentAnnualSalesUSDm: a.currentAnnualSalesUSDm, launchYear: a.launchYear, loeYear: a.loeYear, remainingDevCostUSDm: a.remainingDevCostUSDm,
        },
      };
    }
    const m = c.market || {};
    out[c.ticker] = {
      name: c.name, perShare: v.perShare, pipeline: v.pipelineRNPV, equity: v.equityValue,
      balance: { cashUSDm: m.cashUSDm, debtUSDm: m.debtUSDm, sharesDilutedM: m.sharesDilutedM, otherAssetsUSDm: c.valuation && c.valuation.otherAssetsUSDm },
      assets,
    };
  }
  return out;
}

const sameVal = (a, b) => (a == null && b == null) || (a != null && b != null && Math.abs(Number(a) - Number(b)) < 1e-9) || a === b;
const NAMES = { stage: 'stage', peakSalesUSDm: 'peak sales ($M)', approvalPct: 'probability of approval (%)', nextCatalystPct: 'probability of the next catalyst (%)', currentAnnualSalesUSDm: 'current annual sales ($M)', launchYear: 'launch year', loeYear: 'loss of exclusivity', remainingDevCostUSDm: 'remaining development cost ($M)' };

/** The differences between two valuations. A drug counts as moved at 0.5 $M of rNPV; a company at half a cent a share. */
function diff(before, after) {
  const companies = [];
  for (const [tk, now] of Object.entries(after)) {
    const was = before[tk];
    if (!was) continue;                                                        // a company new to the tracker is not a change in value: it starts at its first valuation
    const assets = [];
    for (const [id, a] of Object.entries(now.assets)) {
      const b = was.assets[id];
      const oldV = b ? b.rNPV : null, newV = a.rNPV;
      const inputs = [];
      for (const k of Object.keys(NAMES)) {
        const o = b ? b.inputs[k] : undefined, n = a.inputs[k];
        if (b && !sameVal(o, n)) inputs.push({ field: NAMES[k], old: o ?? null, new: n ?? null });
      }
      const d = (newV ?? 0) - (oldV ?? 0);
      if (!b || Math.abs(d) >= 0.5 || inputs.length) assets.push({ id, drug: a.drug, indication: a.indication, rNPVOldM: r1(oldV), rNPVNewM: r1(newV), deltaM: r1(d), added: !b, inputs });
    }
    for (const [id, b] of Object.entries(was.assets)) if (!now.assets[id]) assets.push({ id, drug: b.drug, indication: b.indication, rNPVOldM: r1(b.rNPV), rNPVNewM: null, deltaM: r1(-(b.rNPV ?? 0)), removed: true, inputs: [] });
    const dShare = (now.perShare ?? 0) - (was.perShare ?? 0);
    const dEquity = (now.equity ?? 0) - (was.equity ?? 0);
    const dPipeline = (now.pipeline ?? 0) - (was.pipeline ?? 0);
    const balanceM = dEquity - dPipeline;                                       // cash, debt, other assets: what moved the equity value beyond the drugs
    const shares = now.balance.sharesDilutedM !== was.balance.sharesDilutedM;
    if (Math.abs(dShare) >= 0.005 || assets.some((a) => Math.abs(a.deltaM) >= 0.5 || a.inputs.length) || Math.abs(balanceM) >= 0.5 || shares) {
      companies.push({
        ticker: tk, name: now.name, perShareOld: r2(was.perShare), perShareNew: r2(now.perShare), deltaPerShare: r2(dShare), deltaPct: was.perShare ? r1((dShare / was.perShare) * 100) : null,
        pipelineOldM: r1(was.pipeline), pipelineNewM: r1(now.pipeline), balanceSheetDeltaM: r1(balanceM), sharesChanged: shares, assets: assets.sort((a, b) => Math.abs(b.deltaM) - Math.abs(a.deltaM)),
      });
    }
  }
  return companies.sort((a, b) => Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0));
}

const usd = (x) => (x == null ? 'n/a' : `$${x.toFixed(2)}`);
const sgn = (x, f) => (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x));
function printDiff(companies) {
  if (!companies.length) { console.log('No rNPV moved.'); return; }
  for (const c of companies) {
    console.log(`${c.ticker} ${c.name}: ${usd(c.perShareOld)} -> ${usd(c.perShareNew)} a share (${sgn(c.deltaPerShare, usd)}, ${c.deltaPct == null ? 'n/a' : sgn(c.deltaPct, (v) => v.toFixed(1) + '%')})`);
    for (const a of c.assets) console.log(`   ${a.drug}${a.indication ? ` (${a.indication.slice(0, 50)})` : ''}: ${a.rNPVOldM ?? '–'} -> ${a.rNPVNewM ?? '–'} $M (${sgn(a.deltaM, (v) => v.toFixed(1))})${a.added ? ' [new]' : ''}${a.removed ? ' [removed]' : ''}${a.inputs.map((i) => `; ${i.field} ${i.old} -> ${i.new}`).join('')}`);
    if (Math.abs(c.balanceSheetDeltaM) >= 0.5) console.log(`   balance sheet and other assets: ${sgn(c.balanceSheetDeltaM, (v) => v.toFixed(1))} $M`);
  }
}

const current = valueAll();
const base = readJson(BASE, null);

if (has('--baseline')) {
  fs.writeFileSync(BASE, JSON.stringify({ date, state: current, previous: null }));
  console.log(`baseline written for ${date}: ${Object.keys(current).length} companies`);
  process.exit(0);
}
if (!base) { console.error('no baseline yet: run node scripts/rnpv-log.mjs --baseline first'); process.exit(1); }

// A second run on the date already logged measures against the state before that date's first run.
const sameDay = base.date === date && !!base.previous;
const before = sameDay ? base.previous : base.state;
const companies = diff(before, current);
const sinceLast = sameDay ? diff(base.state, current) : companies;             // what moved since a day was last logged

if (has('--check')) {
  // On a date already logged the question is what moved since its entry was last written: what that entry records needs no new reason.
  if (sameDay) console.log(`${date} already has an entry. Since it was last written:`);
  printDiff(sinceLast);
  if (sameDay) console.log(`(Over the whole of ${date}, ${companies.length} ${companies.length === 1 ? 'company has' : 'companies have'} moved so far. A new --log keeps what the entry records and adds to it.)`);
  process.exit(0);
}
if (!has('--log')) { console.error('use --baseline, --log or --check (see the header of this file)'); process.exit(1); }

const notes = argOf('--notes') ? readJson(path.resolve(argOf('--notes')), null) : {};
if (argOf('--notes') && !notes) { console.error(`could not read the notes file ${argOf('--notes')}`); process.exit(1); }
const meta = (notes && notes._meta) || {};
// A date that already has an entry (a second run that day, or records changed by hand earlier in the day): what that entry recorded is kept
// unless these notes say more, because the companies it explained still show as moved and this run's notes do not cover them.
const log = readJson(LOG, { entries: [] });
const earlier = has('--fresh') ? null : (log.entries || []).find((e) => e.date === date) || null;
const earlierCo = new Map(((earlier && earlier.companies) || []).map((c) => [c.ticker, c]));
const cleanSources = (list) => (Array.isArray(list) ? list.filter((s) => s && s.url) : []);
const joinText = (was, now) => {
  const a = String(was || '').trim(), b = String(now || '').trim();
  if (!a || b.includes(a)) return b || a;
  if (!b || a.includes(b)) return a;
  return `${a} Later the same day: ${b}`;
};
const joinSources = (was, now) => {
  const seen = new Set(), out = [];
  for (const s of [...cleanSources(was), ...cleanSources(now)]) if (!seen.has(s.url)) { seen.add(s.url); out.push(s); }
  return out;
};
const movedAgain = new Set(sameDay ? sinceLast.map((c) => c.ticker) : []);
const missing = [];
for (const c of companies) {
  const n = (notes && notes[c.ticker]) || {};
  const e = earlierCo.get(c.ticker) || {};
  c.why = joinText(e.why, n.why);
  c.sources = joinSources(e.sources, n.sources);
  if (!c.why) missing.push(c.ticker);
  else if (earlier && e.why && !n.why && movedAgain.has(c.ticker)) missing.push(`${c.ticker} (moved again since ${date}'s entry was written: no new reason)`);
  for (const a of c.assets) {
    const an = (n.assets && n.assets[a.id]) || {};
    const ea = (e.assets || []).find((x) => x.id === a.id) || {};
    a.why = joinText(ea.why, an.why);
    a.sources = joinSources(ea.sources, an.sources);
    if (Math.abs(a.deltaM) >= 0.5 && !a.why && !c.why) missing.push(`${c.ticker}:${a.id}`);
  }
  if (!c.sources.length && !c.assets.some((a) => a.sources.length)) missing.push(`${c.ticker} (no source link)`);
}
const up = companies.filter((c) => c.deltaPerShare > 0).length, down = companies.filter((c) => c.deltaPerShare < 0).length;
const entry = {
  date, builtAt: new Date().toISOString(),
  checked: [...new Set([...((earlier && earlier.checked) || []), ...(Array.isArray(meta.checked) ? meta.checked : [])])],
  summary: joinText(earlier && earlier.summary, meta.summary),
  totals: { companies: companies.length, assets: companies.reduce((s, c) => s + c.assets.filter((a) => Math.abs(a.deltaM) >= 0.5).length, 0), up, down },
  companies,
};
if (earlier) console.log(`${date} already has an entry: its reasons, sources and checked list are kept where these notes add nothing (--fresh takes nothing from it).`);
if (missing.length) console.log(`WARNING: a reason or a source link is missing for: ${missing.join(', ')}`);
printDiff(companies);
if (has('--dry')) { console.log(JSON.stringify(entry).slice(0, 600) + ' ...'); process.exit(0); }
if (has('--strict') && missing.length) { console.error('--strict: not written'); process.exit(1); }

log.entries = (log.entries || []).filter((e) => e.date !== date).concat(entry).sort((a, b) => (a.date < b.date ? -1 : 1));
fs.writeFileSync(LOG, JSON.stringify(log, null, 1));
fs.writeFileSync(BASE, JSON.stringify({ date, state: current, previous: before }));
console.log(`\nlogged ${date}: ${companies.length} companies, ${entry.totals.assets} drugs moved (${up} up, ${down} down)`);
