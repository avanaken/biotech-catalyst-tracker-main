#!/usr/bin/env node
/**
 * Trial record watch. Pulls every company-sponsored Phase 1 to 3 drug trial that is open on ClinicalTrials.gov, compares
 * each record with the copy kept from the last run, and lists what changed: status, phase, patient target, the primary
 * completion date (moved, or reached), the primary endpoint text, sponsor, collaborators, trials that closed or stopped,
 * and trials registered since. Public data, no key. Nothing is judged here: the review that follows a run reads the list
 * and writes what each change means (scripts/registry-watch-weekly.md).
 *
 * Usage: node scripts/registry-watch.mjs [--dry] [--test] [--src <dir>]
 *   --dry   pull and compare, print the counts, write nothing
 *   --test  three trials per query, to check that the registry answers
 *
 * Reads   data/src/registry-watch/snapshot.jsonl   the last run's copy: a header line, then one short line per trial
 *         data/src/companies, data/src/value/firstpass.json, data/src/candidates/quick, data/src/registry-sponsors.json
 *                                                   (which sponsors are companies the tracker covers)
 * Writes  data/src/registry-watch/events.json      what changed since the snapshot
 *         data/src/registry-watch/snapshot.jsonl   today's copy, which the next run compares against
 * Then run the review, and `node scripts/build-data.mjs` to publish it on the Trial record changes tab.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sponsorKey } from './registry-rules.mjs';

const UA = 'biotech-tracker-registry-watch/1.0';
const ACTIVE = 'NOT_YET_RECRUITING|RECRUITING|ENROLLING_BY_INVITATION|ACTIVE_NOT_RECRUITING';
const CLOSED = 'COMPLETED|TERMINATED|SUSPENDED|WITHDRAWN';
const SCOPE = 'AREA[StudyType]INTERVENTIONAL AND AREA[LeadSponsorClass]INDUSTRY AND AREA[InterventionType](DRUG OR BIOLOGICAL OR GENETIC OR COMBINATION_PRODUCT) AND AREA[Phase](EARLY_PHASE1 OR PHASE1 OR PHASE2 OR PHASE3)';
const FIELDS = ['NCTId', 'BriefTitle', 'OverallStatus', 'Phase', 'LeadSponsorName', 'CollaboratorName', 'Condition', 'InterventionType', 'InterventionName',
  'PrimaryCompletionDate', 'PrimaryCompletionDateType', 'StudyFirstPostDate', 'LastUpdatePostDate', 'EnrollmentCount', 'EnrollmentType',
  'WhyStopped', 'ResultsFirstPostDate', 'PrimaryOutcomeMeasure', 'PrimaryOutcomeTimeFrame'].join(',');
export const MIN_DAYS = 60;          // a primary completion date that moves by less is not listed
export const MIN_TARGET_PCT = 0.15;  // nor a patient target that moves by less than this share and by fewer than 20 patients

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(params) {
  const url = 'https://clinicaltrials.gov/api/v2/studies?' + new URLSearchParams(params);
  for (let i = 0; i < 3; i++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
    if (res.ok) return res.json();
    // a refusal is final: the script stops and says so, it does not try another way in
    if (res.status === 400 || res.status === 403 || res.status === 429) throw new Error('the registry answered HTTP ' + res.status + ': ' + (await res.text()).slice(0, 300));
    await wait(3000);
  }
  throw new Error('the registry did not answer');
}

const hashOf = (outcomes) => (outcomes.length ? crypto.createHash('sha1').update(outcomes.join('\n')).digest('hex').slice(0, 10) : null);
/** One registry record, cut down to what the comparison and the list of changes need. */
export function compact(s) {
  const p = s.protocolSection || {}, id = p.identificationModule || {}, st = p.statusModule || {}, d = p.designModule || {}, sp = p.sponsorCollaboratorsModule || {}, ai = p.armsInterventionsModule || {};
  const po = ((p.outcomesModule || {}).primaryOutcomes || []).map((o) => ((o.measure || '') + ' @ ' + (o.timeFrame || '')).replace(/\s+/g, ' ').trim());
  return { n: id.nctId, t: id.briefTitle, s: st.overallStatus, ph: (d.phases || []).join('/'), sp: (sp.leadSponsor || {}).name, co: (sp.collaborators || []).map((c) => c.name),
    cond: ((p.conditionsModule || {}).conditions || []).slice(0, 3),
    dr: [...new Set((ai.interventions || []).filter((x) => /DRUG|BIOLOGICAL|GENETIC|COMBINATION/.test(x.type || '')).map((x) => x.name))].slice(0, 8),
    pcd: (st.primaryCompletionDateStruct || {}).date, pcdT: (st.primaryCompletionDateStruct || {}).type, fp: (st.studyFirstPostDateStruct || {}).date, lu: (st.lastUpdatePostDateStruct || {}).date,
    en: (d.enrollmentInfo || {}).count, enT: (d.enrollmentInfo || {}).type, why: st.whyStopped, res: (st.resultsFirstPostDateStruct || {}).date, po, poh: hashOf(po) };
}
/** The line kept for the next run: only what is compared. */
export const snapLine = (c) => ({ n: c.n, s: c.s, ph: c.ph, sp: c.sp, co: c.co && c.co.length ? c.co : undefined, pcd: c.pcd, pcdT: c.pcdT === 'ACTUAL' ? 'A' : c.pcdT === 'ESTIMATED' ? 'E' : undefined, en: c.en, poh: c.poh || undefined });

const dayOf = (x) => Date.parse(x.length === 7 ? x + '-15' : x);
const daysBetween = (a, b) => (a && b ? Math.round((dayOf(b) - dayOf(a)) / 864e5) : null);
const isLate = (r) => /PHASE2|PHASE3/.test(r.ph || '');

/**
 * What changed between the kept copy (base: Map of snapshot lines) and today's pull (active, closed: Maps of compact records).
 * tag(record) names the covered company behind a record, or null. baseDay is the kept copy's date.
 */
export function compare(base, active, closed, baseDay, tag) {
  const events = [];
  const push = (kind, r, extra) => events.push({ kind, nct: r.n, phase: r.ph, sponsor: r.sp, drugs: (r.dr || []).slice(0, 4), cond: (r.cond || []).slice(0, 2), title: (r.t || '').slice(0, 140), late: isLate(r), tag: tag ? tag(r) : null, ...extra });
  let unchanged = 0;
  for (const [n, b] of base) {
    const a = active.get(n), c = closed.get(n);
    if (!a) {
      push('left the active list', c || { ...b, n }, c ? { to: c.s, why: c.why || null, enrolled: c.en, pcd: c.pcd, results: c.res || null } : { to: 'not in today\'s pull (out of scope, or removed)' });
      continue;
    }
    const before = events.length;
    if (a.s !== b.s) push('status', a, { from: b.s, to: a.s });
    if (a.ph !== b.ph) push('phase', a, { from: b.ph, to: a.ph });
    if (b.en != null && a.en != null && a.en !== b.en && Math.abs(a.en - b.en) >= Math.max(20, MIN_TARGET_PCT * b.en)) push('patient target', a, { from: b.en, to: a.en, type: a.enT, pct: Math.round((a.en / b.en - 1) * 100) });
    const moved = daysBetween(b.pcd, a.pcd), reached = b.pcdT === 'E' && a.pcdT === 'ACTUAL';
    if (reached) push('primary completion reached', a, { pcd: a.pcd, was: b.pcd, status: a.s, enrolled: a.en });
    else if (moved != null && Math.abs(moved) >= MIN_DAYS) push(moved > 0 ? 'primary completion later' : 'primary completion earlier', a, { from: b.pcd, to: a.pcd, days: moved, type: a.pcdT });
    if (b.poh && a.poh && a.poh !== b.poh) push('primary endpoint', a, { now: a.po.slice(0, 4).map((x) => x.slice(0, 220)) });
    const was = new Set(b.co || []), now = new Set(a.co || []);
    const added = [...now].filter((x) => !was.has(x)), removed = [...was].filter((x) => !now.has(x));
    if (added.length || removed.length) push('collaborators', a, { added, removed });
    if (a.sp !== b.sp) push('lead sponsor', a, { from: b.sp, to: a.sp });
    if (events.length === before) unchanged++;
  }
  for (const [n, a] of active) if (!base.has(n)) push(a.fp && a.fp >= baseDay ? 'new trial' : 'joined the active list', a, { status: a.s, posted: a.fp, enrol: a.en, pcd: a.pcd });
  return { events, unchanged };
}

/** Sponsor name -> the covered company behind it, from the tracker's own records. */
export function coverage(src) {
  const uni = [];
  const seen = new Set();
  const add = (ticker, name, cov) => { if (ticker && name && !seen.has(ticker)) { seen.add(ticker); uni.push({ ticker, name, coverage: cov }); } };
  const dir = path.join(src, 'companies');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) { const c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); add(c.ticker, c.name, 'full record'); }
  const fp = path.join(src, 'value', 'firstpass.json');
  if (fs.existsSync(fp)) for (const r of JSON.parse(fs.readFileSync(fp, 'utf8')).companies || []) add(r.ticker, r.name, 'first pass only');
  const quick = path.join(src, 'candidates', 'quick');
  if (fs.existsSync(quick)) for (const f of fs.readdirSync(quick).filter((x) => x.endsWith('.json')).sort()) { const r = JSON.parse(fs.readFileSync(path.join(quick, f), 'utf8')); add(r.ticker, r.name, 'candidate'); }
  const hintFile = path.join(src, 'registry-sponsors.json');
  const hints = fs.existsSync(hintFile) ? JSON.parse(fs.readFileSync(hintFile, 'utf8')) : {};
  const byKey = new Map();
  for (const u of uni) { const k = sponsorKey(u.name); if (k && !byKey.has(k)) byKey.set(k, u); }
  for (const [t, names] of Object.entries(hints.also || {})) { const u = uni.find((x) => x.ticker === t); if (u) for (const n of names) byKey.set(sponsorKey(n), u); }
  const not = new Set((hints.not || []).map((n) => sponsorKey(n)));
  const who = (name) => { const k = sponsorKey(name || ''); return k && !not.has(k) ? byKey.get(k) || null : null; };
  return (r) => {
    const lead = who(r.sp);
    if (lead) return { ticker: lead.ticker, coverage: lead.coverage, as: 'sponsor' };
    for (const c of r.co || []) { const u = who(c); if (u) return { ticker: u.ticker, coverage: u.coverage, as: 'collaborator of ' + r.sp }; }
    return null;
  };
}

export function readSnapshot(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const head = lines.shift();
  if (!head || !head.snapshot) throw new Error(file + ': the first line must be the header {"snapshot":"YYYY-MM-DD",...}');
  return { day: head.snapshot, trials: new Map(lines.map((r) => [r.n, r])) };
}
export const snapshotText = (day, records) => [JSON.stringify({ snapshot: day, trials: records.length })].concat(records.slice().sort((a, b) => (a.n < b.n ? -1 : 1)).map((r) => JSON.stringify(snapLine(r)))).join('\n') + '\n';

async function pull(statuses, advanced, label, test) {
  const rows = []; let token = null, total = null;
  for (;;) {
    const params = { 'filter.overallStatus': statuses, 'filter.advanced': advanced, countTotal: 'true', pageSize: test ? '3' : '1000', sort: 'StudyFirstPostDate:asc', fields: FIELDS };
    if (token) params.pageToken = token;
    const body = await get(params);
    if (total == null) total = body.totalCount;
    rows.push(...(body.studies || []).map(compact));
    console.log('  ' + label + ': ' + rows.length + ' of ' + total);
    token = body.nextPageToken;
    if (!token || test) break;
    await wait(700);
  }
  if (!test && total != null && rows.length < total * 0.995) throw new Error('only ' + rows.length + ' of ' + total + ' trials arrived');
  return rows;
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; };
  const dry = process.argv.includes('--dry'), test = process.argv.includes('--test');
  const src = path.resolve(arg('--src') || fileURLToPath(new URL('../data/src', import.meta.url)));
  const dir = path.join(src, 'registry-watch');
  const snapFile = path.join(dir, 'snapshot.jsonl');
  const base = readSnapshot(snapFile);
  const today = new Date().toISOString().slice(0, 10);
  console.log('registry-watch: comparing with the copy of ' + base.day + ' (' + base.trials.size + ' trials)');
  const active = await pull(ACTIVE, SCOPE, 'open trials', test);
  const closed = await pull(CLOSED, SCOPE + ' AND AREA[LastUpdatePostDate]RANGE[' + base.day + ',MAX]', 'closed or stopped, record changed since ' + base.day, test);
  if (test) { console.log(JSON.stringify(active[0]).slice(0, 600)); process.exit(0); }
  const { events, unchanged } = compare(base.trials, new Map(active.map((r) => [r.n, r])), new Map(closed.map((r) => [r.n, r])), base.day, coverage(src));
  const counts = {};
  for (const e of events) { const c = counts[e.kind] || (counts[e.kind] = { all: 0, covered: 0 }); c.all++; if (e.tag) c.covered++; }
  for (const [k, c] of Object.entries(counts)) console.log('  ' + k.padEnd(34) + String(c.all).padStart(5) + '   at covered companies ' + c.covered);
  console.log('  unchanged ' + unchanged + ' of ' + base.trials.size);
  for (const e of events.filter((x) => x.tag)) console.log('  ' + e.tag.ticker.padEnd(6) + e.nct + '  ' + e.kind + (e.to ? ': ' + (e.from ? e.from + ' -> ' : '') + e.to : '') + '  | ' + (e.title || '').slice(0, 70));
  if (dry) { console.log('registry-watch: --dry, nothing written'); process.exit(0); }
  fs.writeFileSync(path.join(dir, 'events.json'), JSON.stringify({ baseline: base.day, today, baselineTrials: base.trials.size, activeToday: active.length, unchanged, counts, events }, null, 1) + '\n');
  fs.writeFileSync(snapFile, snapshotText(today, active));
  console.log('registry-watch: wrote ' + events.length + ' changes and the copy of ' + today + '. Next: the review (scripts/registry-watch-weekly.md), then node scripts/build-data.mjs');
}
