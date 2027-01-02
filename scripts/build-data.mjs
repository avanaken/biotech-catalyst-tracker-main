#!/usr/bin/env node
/*
 * Builds the app's data files from the research sources.
 *
 *   data/src/companies/<TICKER>.json   one file per company (flat research schema, see README)
 *   data/src/categories/<id>.json      one file per therapeutic category
 *   data/src/config.json               ranking, as-of dates, price snapshot, asset -> category map
 *   data/src/events/<id>.json          one file per meeting with an event brief (optional)
 *   data/src/ai/ai.json                the AI list: scores and evidence (optional); data/src/ai/quick/<TICKER>.json its quick records
 *   data/src/ai/drugs.json             AI-designed drugs owned by companies outside that list, each with a quick model of the drug (optional)
 *   data/src/candidates/candidates.json the Candidates tab: a registry sweep's companies with their research read (optional);
 *                                      data/src/candidates/quick/<TICKER>.json their quick records
 *
 *   -> data/companies.js, data/categories.js, data/meta.js, data/changes.js, data/judgment.js, data/mechanisms.js, data/registry.js,
 *      data/targets.js, data/events.js, data/ai.js, data/candidates.js   (plain scripts, so index.html works when opened straight from disk as well as from the local server)
 *
 * Usage: node scripts/build-data.mjs [--src <dir>] [--strict] [--export <file.json>]
 * --export writes every researched company, bench included, with model values to a JSON file
 * (used by scripts/export_excel.py) and leaves the app's data files untouched.
 * Every record is validated. Problems are printed as errors (wrong or unusable data) or
 * warnings (suspicious data). With --strict any error stops the build before files are written.
 * A missing or empty source folder always stops the build, so good data is never overwritten
 * with nothing.
 */
import { buildOpportunities } from './build-opportunities.mjs';
import { buildIndependent } from './build-independent.mjs';
import { buildPace, buildTrialChanges, buildOwners } from './build-checks.mjs';
import { buildEarly } from './build-early.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { sponsorKey as registrySponsorKey, keyOf as registryKeyOf } from './registry-rules.mjs';

const require = createRequire(import.meta.url);
const RNPV = require('../js/rnpv.js');
const PriceCheck = require('../js/pricecheck.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argOf = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const src = path.resolve(argOf('--src') || path.join(root, 'data', 'src'));
const strict = args.includes('--strict');
const exportPath = argOf('--export'); // write a JSON snapshot of every researched company (bench included) with its valuation, then stop

const errors = [];
const warnings = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);
const warn = (where, msg) => warnings.push(`${where}: ${msg}`);
const stop = (msg) => { console.error(`Build stopped: ${msg}`); process.exit(1); };

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const str = (x) => (x == null ? '' : String(x).trim());
const slug = (s) => str(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const plain = (s) => str(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
const isISO = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]; // rejects 2027-02-31
};
const readJSON = (p) => {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { err(path.relative(root, p), `cannot read JSON (${e.message})`); return null; }
};
const listJSON = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_')).sort().map((f) => path.join(dir, f)) : []);
const cleanSources = (arr) => (Array.isArray(arr) ? arr : []).filter((s) => s && /^https?:\/\//i.test(str(s.url))).map((s) => ({ name: str(s.name) || str(s.url), date: str(s.date), url: str(s.url) }));

// Pick a value from an allowed list, ignoring case; warn when something else was supplied.
function pick(value, allowed, fallback, where, field) {
  const v = str(value);
  if (!v) return fallback;
  const hit = allowed.find((a) => a.toLowerCase() === v.toLowerCase());
  if (hit) return hit;
  warn(where, `${field} "${v}" is not one of ${allowed.join(' | ')}; using "${fallback}"`);
  return fallback;
}
// A percentage on a 0-100 scale. Values strictly between 0 and 1 are almost always fractions entered by mistake.
function pct(value, where, field, { required = true } = {}) {
  if (!isNum(value)) { if (required) err(where, `${field} missing`); return null; }
  if (value < 0 || value > 100) { err(where, `${field} out of range (${value})`); return null; }
  if (value > 0 && value < 1) err(where, `${field} is ${value}: looks like a fraction, expected a 0-100 percentage`);
  return value;
}

const STAGES = RNPV.STAGES;
const ASSET_GRADES = ['Franchise', 'Solid', 'Unproven', 'Short-lived'];
/** The long-term quality of a company's assets, graded as a ten-year holding whatever the share price (README, "Value screen"); null when not graded. */
function assetGradeOf(g, where) {
  if (!g || typeof g !== 'object') return null;
  if (!str(g.grade)) { warn(where, 'longTermAssets has no grade; left out'); return null; }
  return {
    checked: g.checked === true, // a second reviewer confirmed or changed the grade
    grade: pick(g.grade, ASSET_GRADES, 'Unproven', where, 'longTermAssets.grade'), anchorAsset: str(g.anchorAsset), reason: str(g.reason),
    exclusivityThrough: str(g.exclusivityThrough), threats: (Array.isArray(g.threats) ? g.threats : []).map(str).filter(Boolean),
  };
}
const VALUE_VERDICTS = ['Mispriced on the evidence', 'Cheap for a reason', 'Value trap risk', 'Not cheap on closer look'];
/** The value screen's account of why a company is priced where it is (deep dives only); null when the record has none. */
function valueCaseOf(v, where) {
  // (assetGradeOf, below, is the companion read: the quality of the assets whatever the price)
  if (!v || typeof v !== 'object') return null;
  const texts = (x) => (Array.isArray(x) ? x : []).map(str).filter(Boolean);
  return {
    whyCheap: str(v.whyCheap), marketFears: texts(v.marketFears), trapRisks: texts(v.trapRisks), financing: str(v.financing),
    closesGap: (Array.isArray(v.closesGap) ? v.closesGap : []).map((e) => ({ event: str(e && e.event), date: e && isISO(str(e.date)) ? str(e.date) : null })).filter((e) => e.event),
    verdict: pick(v.verdict, VALUE_VERDICTS, 'Cheap for a reason', where, 'valueCase.verdict'), verdictReason: str(v.verdictReason),
  };
}
/** Spending the drug-by-drug model leaves out, estimated per company (README, "Pipeline promise and spending"); null when not estimated. */
function spendingOf(s, where) {
  if (!s || typeof s !== 'object') return null;
  if (!isNum(s.annualUSDm) || s.annualUSDm < 0) { warn(where, 'spending.annualUSDm missing or negative; spending left out'); return null; }
  if (!isNum(s.untilYear) || s.untilYear < 2026 || s.untilYear > 2040) { warn(where, `spending.untilYear ${s.untilYear} out of range; spending left out`); return null; }
  return {
    date: isISO(str(s.date)) ? str(s.date) : null, checked: s.checked === true,
    annualUSDm: s.annualUSDm, annualBasis: str(s.annualBasis), untilYear: s.untilYear, untilBasis: str(s.untilBasis),
    raiseUSDm: isNum(s.raiseUSDm) && s.raiseUSDm > 0 ? s.raiseUSDm : 0, raiseBasis: str(s.raiseBasis),
  };
}
const PROMISE_GRADES = ['Proven in a controlled trial', 'Strong signal', 'Early signal', 'Contested'];
/** How promising a company's lead unapproved drug is, graded on its evidence (README, "Pipeline promise and spending"); null when not graded. */
function promiseOf(p, where, assets) {
  if (!p || typeof p !== 'object') return null;
  if (!str(p.grade)) { warn(where, 'pipelinePromise has no grade; left out'); return null; }
  const a = (assets || []).find((x) => x && x.id === p.assetId);
  if (str(p.assetId) && !a) warn(where, `pipelinePromise.assetId "${p.assetId}" matches no drug in the record`);
  const e = p.provesIt && typeof p.provesIt === 'object' ? p.provesIt : {};
  return {
    date: isISO(str(p.date)) ? str(p.date) : null, checked: p.checked === true,
    grade: pick(p.grade, PROMISE_GRADES, 'Early signal', where, 'pipelinePromise.grade'),
    assetId: str(p.assetId), drug: str(p.drug) || (a ? str(a.drug) : ''), indication: str(p.indication) || (a ? str(a.indication) : ''), stage: a ? str(a.stage) : str(p.stage),
    evidence: str(p.evidence), vsStandard: str(p.vsStandard), mechanism: str(p.mechanism), path: str(p.path), risk: str(p.risk),
    provesIt: { event: str(e.event), date: isISO(str(e.date)) ? str(e.date) : null },
  };
}
const GAP_SETTLES = ['most of it', 'part of it', 'little of it'];
/** What would close the gap, and when: the gap-closing case of a company read as cheap for a reason (README, "Gap-closing cases"); null when the record has none. */
function gapCaseOf(g, where) {
  if (!g || typeof g !== 'object') return null;
  const num = (x) => (isNum(x) ? x : null);
  const odds = (x, field) => {
    if (isNum(x) && x >= 0 && x <= 100) return Math.round(x);
    warn(where, `gapCase.${field} is not a 0-100 percentage; left out`);
    return null;
  };
  const events = (Array.isArray(g.events) ? g.events : []).map((e) => ({
    event: str(e && e.event), date: e && isISO(str(e.date)) ? str(e.date) : null, dateBasis: str(e && e.dateBasis), goodOutcome: str(e && e.goodOutcome),
    probGoodPct: odds(e && e.probGoodPct, 'events.probGoodPct'), valueIfGood: num(e && e.valueIfGood), valueIfBad: num(e && e.valueIfBad),
    settles: pick(e && e.settles, GAP_SETTLES, 'part of it', where, 'gapCase.events.settles'),
  })).filter((e) => e.event);
  if (!events.length) { warn(where, 'gapCase has no events; left out'); return null; }
  const three = (o, f) => (o && typeof o === 'object' ? { payoff: f(o.payoff), timing: f(o.timing), regret: f(o.regret) } : null);
  return {
    date: isISO(str(g.date)) ? str(g.date) : null, rank: num(g.rank), of: num(g.of), ranks: three(g.ranks, num), reasons: three(g.reasons, str),
    singlePass: g.singlePass === true, // written later in one pass: no skeptic challenge and no place in the ranking
    // the same case can also be placed in the pipeline ranking (companies whose lead unapproved drug is promising and that are priced below the value after spending)
    pipeline: g.pipeline && typeof g.pipeline === 'object' ? { rank: num(g.pipeline.rank), of: num(g.pipeline.of), ranks: three(g.pipeline.ranks, num), reasons: three(g.pipeline.reasons, str) } : null,
    cause: str(g.cause), causeType: str(g.causeType), structuralPart: str(g.structuralPart),
    valueAfterCosts: num(g.valueAfterCosts), valueAfterCostsBasis: str(g.valueAfterCostsBasis),
    events, decisiveEvent: isNum(g.decisiveEvent) && events[g.decisiveEvent] ? g.decisiveEvent : 0,
    financingBefore: str(g.financingBefore), dilutionPct: num(g.dilutionPct),
    resolved12Pct: odds(g.resolved12Pct, 'resolved12Pct'), resolved24Pct: odds(g.resolved24Pct, 'resolved24Pct'),
    newsSince: str(g.newsSince), objection: str(g.objection), sources: cleanSources(g.sources),
  };
}
const VERDICTS = ['Best-in-class potential', 'Differentiated', 'Comparable', 'Behind', 'Too early to call'];
const DRUG_STATUS = ['Approved', 'Filed', 'Phase 3', 'Phase 2', 'Phase 1', 'Preclinical', 'Discontinued'];

// ---------- inputs ----------
if (!fs.existsSync(src)) stop(`source folder not found: ${src}`);
const companyFiles = listJSON(path.join(src, 'companies'));
if (!companyFiles.length) stop(`no company files in ${path.join(src, 'companies')}`);

const cfgPath = path.join(src, 'config.json');
const config = fs.existsSync(cfgPath) ? (readJSON(cfgPath) || {}) : {};
if (!fs.existsSync(cfgPath)) warn('config.json', 'missing: no ranking, dates, prices or category map');
const ranking = (Array.isArray(config.ranking) ? config.ranking : []).map((t) => str(t).toUpperCase()).filter(Boolean); // best first
// Researched in depth by the value screen and published without a place on the catalyst list (no rank; no class comparison needed).
const valueRanking = (Array.isArray(config.valueRanking) ? config.valueRanking : []).map((t) => str(t).toUpperCase()).filter((t) => t && !ranking.includes(t));
const published = new Set([...ranking, ...valueRanking]);
const prices = config.prices || {};            // { TICKER: { price, date, week52High, week52Low } }
const categoryMap = config.categoryMap || {};  // { "TICKER:asset-id": "category-id" }
const discountOverrides = config.discountRatePct || {}; // { TICKER: 11 }
const hasMap = Object.keys(categoryMap).length > 0;
const localToday = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
if (!isISO(config.asOf)) warn('config.json', `asOf "${str(config.asOf)}" is not a YYYY-MM-DD date; using today`);
if (!isISO(config.windowEnd)) err('config.json', `windowEnd "${str(config.windowEnd)}" is not a YYYY-MM-DD date`);
[...new Set(ranking.filter((t, i) => ranking.indexOf(t) !== i))].forEach((t) => err('config.json', `ticker ${t} appears twice in ranking`));

// ---------- companies ----------
const companies = [];
const seenTickers = new Set();
for (const file of companyFiles) {
  const raw = readJSON(file);
  if (!raw) continue;
  const c = raw.company || raw;
  const T = str(c.ticker).toUpperCase();
  const where = T || path.basename(file);
  if (!T) { err(where, 'missing ticker'); continue; }
  if (ranking.length && !published.has(T) && !exportPath) continue; // researched but not in the published list
  if (seenTickers.has(T)) { err(where, `duplicate company file for ${T} (${path.basename(file)})`); continue; }
  seenTickers.add(T);

  const m = c.market || {};
  const px = prices[T] || {};
  const price = isNum(px.price) ? px.price : m.price;
  const sharesBasic = m.sharesBasicM;
  const sharesDiluted = isNum(m.sharesDilutedM) && m.sharesDilutedM > 0 ? m.sharesDilutedM : sharesBasic;
  if (!isNum(price) || price <= 0) err(where, 'no share price');
  if (!isNum(sharesBasic) || sharesBasic <= 0) err(where, 'no basic share count');
  if (isNum(sharesDiluted) && isNum(sharesBasic) && sharesDiluted < sharesBasic * 0.98) warn(where, `diluted shares (${sharesDiluted}) below basic (${sharesBasic})`);
  if (isNum(sharesDiluted) && isNum(sharesBasic) && sharesDiluted > sharesBasic * 1.6) warn(where, `diluted shares (${sharesDiluted}) more than 60% above basic (${sharesBasic})`);
  if (!isNum(m.cashUSDm)) err(where, 'no cash figure');
  if (isNum(m.marketCapUSDm) && isNum(price) && isNum(sharesBasic) && Math.abs(m.marketCapUSDm / (price * sharesBasic) - 1) > 0.15) warn(where, `stated market cap $${Math.round(m.marketCapUSDm)}M differs from price x basic shares $${Math.round(price * sharesBasic)}M: check the share count`);
  const profile = pick(c.profile, ['profitable_commercial', 'commercial_stage', 'clinical_stage'], 'clinical_stage', where, 'profile');
  if (!str(c.profile)) err(where, 'profile missing');
  let rate = isNum(discountOverrides[T]) ? discountOverrides[T] : (RNPV.DISCOUNT_BY_PROFILE[profile] ?? 12);
  if (rate < 4 || rate > 25) { err(where, `discount rate ${rate}% outside 4-25%`); rate = RNPV.DISCOUNT_BY_PROFILE[profile] ?? 12; }

  const assets = [];
  const ids = new Set();
  const rawToId = new Map(); // research id as written -> published id (only for non-empty ids)
  for (const a of c.assets || []) {
    let id = slug(a.id || `${a.drug}-${a.indication}`);
    if (!id) { err(where, 'asset with no id, drug or indication'); continue; }
    if (ids.has(id)) { err(`${where}/${id}`, 'duplicate asset id; renamed, check catalysts and the category map'); while (ids.has(id)) id += '-x'; }
    ids.add(id);
    if (str(a.id) && !rawToId.has(str(a.id))) rawToId.set(str(a.id), id);
    const aw = `${where}/${id}`;
    const stage = STAGES.find((s) => s.toLowerCase() === str(a.stage).toLowerCase());
    if (!stage) err(aw, `bad stage "${a.stage}"`);
    if (!isNum(a.peakSalesUSDm) || a.peakSalesUSDm <= 0) err(aw, 'peak sales missing');
    else if (a.peakSalesUSDm < 10) warn(aw, `peak sales $${a.peakSalesUSDm}M: expected USD millions, not billions`);
    const margin = pct(a.netMarginPct, aw, 'net margin');
    if (isNum(margin) && (margin === 0 || margin > 90)) err(aw, `net margin out of range (${margin})`);
    if (!isNum(a.launchYear) || a.launchYear < 1995 || a.launchYear > 2042) err(aw, `launch year out of range (${a.launchYear})`);
    if (!isNum(a.loeYear) || a.loeYear <= a.launchYear) err(aw, `LOE year (${a.loeYear}) not after launch (${a.launchYear})`);
    else if (a.loeYear > 2065) warn(aw, `LOE year ${a.loeYear} is far out`);
    const approved = stage === 'Approved';
    const approvalPct = approved ? 100 : pct(a.posApprovalPct, aw, 'P(approval)');
    const nextPct = approved ? 100 : pct(a.posNextCatalystPct, aw, 'P(next catalyst)');
    const basePct = pct(a.posBaseRatePct, aw, 'base rate', { required: false });
    if (!approved) {
      if (isNum(approvalPct) && isNum(nextPct) && approvalPct > nextPct + 0.01) warn(aw, `P(approval) ${approvalPct}% exceeds P(next catalyst) ${nextPct}%`);
      if (isNum(a.launchYear) && a.launchYear < 2026.8) warn(aw, `unapproved asset with launch year ${a.launchYear} in the past`);
      if (isNum(a.currentAnnualSalesUSDm) && a.currentAnnualSalesUSDm > 0) warn(aw, 'unapproved asset carries current sales');
    }
    if (approved && isNum(a.launchYear) && a.launchYear > 2027.5) warn(aw, `approved asset with launch year ${a.launchYear}`);
    const categoryId = categoryMap[`${T}:${id}`] || null;
    if (hasMap && !categoryId && !valueRanking.includes(T)) warn(aw, 'no therapeutic category mapped');
    assets.push({
      id,
      drug: str(a.drug), brand: str(a.brand), codes: str(a.codes),
      indication: str(a.indication), modality: str(a.modality), target: str(a.target), mechanism: str(a.mechanism),
      stage: stage || str(a.stage), stageDetail: str(a.stageDetail), designations: str(a.designations), rights: str(a.rights),
      econ: { type: pick(a.econType, ['owned', 'profit_share', 'royalty', 'mixed'], 'owned', aw, 'econType'), netMarginPct: a.netMarginPct, note: str(a.econNote) },
      peakSalesUSDm: a.peakSalesUSDm, peakSalesBasis: str(a.peakSalesBasis),
      currentAnnualSalesUSDm: isNum(a.currentAnnualSalesUSDm) && a.currentAnnualSalesUSDm > 0 ? a.currentAnnualSalesUSDm : null,
      launchYear: a.launchYear, yearsToPeak: isNum(a.yearsToPeak) && a.yearsToPeak > 0 ? a.yearsToPeak : 6,
      loeYear: a.loeYear, loeBasis: str(a.loeBasis),
      remainingDevCostUSDm: isNum(a.remainingDevCostUSDm) ? Math.max(0, a.remainingDevCostUSDm) : 0,
      milestonesUSDm: isNum(a.milestonesUSDm) ? Math.max(0, a.milestonesUSDm) : 0,
      pos: { nextCatalystPct: nextPct, approvalPct, baseRatePct: basePct, rationale: str(a.posRationale) },
      clinical: { keyTrial: str(a.keyTrial), efficacy: str(a.efficacy), safety: str(a.safety), evidenceGaps: str(a.evidenceGaps) },
      nextCatalyst: str(a.nextCatalyst), competition: str(a.competition),
      categoryId, categoryName: str(a.categoryName),
      risks: (a.risks || []).map(str).filter(Boolean),
      sources: cleanSources(a.sources),
    });
  }
  if (!assets.length) err(where, 'no assets');

  const catalysts = [];
  for (const k of c.catalysts || []) {
    const kw = `${where}/catalyst "${str(k.event).slice(0, 40)}"`;
    if (!isISO(k.date)) { err(kw, `bad date "${k.date}"`); continue; }
    // Company-level events carry no assetId; only resolve one that was actually given.
    const rawAsset = str(k.assetId);
    let assetId = null;
    if (rawAsset) {
      assetId = rawToId.get(rawAsset) || (ids.has(slug(rawAsset)) ? slug(rawAsset) : null);
      if (!assetId) warn(kw, `assetId "${rawAsset}" matches no asset`);
    }
    let windowEnd = k.date;
    if (str(k.windowEnd)) {
      if (isISO(k.windowEnd) && k.windowEnd >= k.date) windowEnd = k.windowEnd;
      else warn(kw, `windowEnd "${k.windowEnd}" ignored (not a date on or after ${k.date})`);
    }
    catalysts.push({
      date: k.date, windowEnd,
      dateLabel: str(k.dateLabel), certainty: pick(k.certainty, ['fixed', 'guided', 'estimated'], 'guided', kw, 'certainty'),
      event: str(k.event), assetId, type: str(k.type) || 'Event',
      importance: pick(k.importance, ['high', 'medium', 'low'], 'medium', kw, 'importance'),
      posPct: pct(k.posPct, kw, 'posPct', { required: false }),
      winLooksLike: str(k.winLooksLike), sourceUrl: str(k.sourceUrl),
    });
  }
  catalysts.sort((a, b) => a.date.localeCompare(b.date));

  const company = {
    rank: ranking.length ? (ranking.includes(T) ? ranking.indexOf(T) + 1 : null) : companies.length + 1,
    factChecked: typeof c._verified === 'boolean' ? c._verified : null, // second-analyst check done?
    list: ranking.includes(T) ? 'catalyst' : valueRanking.includes(T) ? 'value' : null, // which list publishes it
    valueCase: valueCaseOf(c.valueCase, where),
    longTermAssets: assetGradeOf(c.longTermAssets, where),
    gapCase: gapCaseOf(c.gapCase, where),
    spending: spendingOf(c.spending, where),
    pipelinePromise: promiseOf(c.pipelinePromise, where, c.assets),
    ticker: T, name: str(c.name), exchange: str(c.exchange), hq: str(c.hq), website: str(c.website),
    status: pick(c.status, ['independent', 'proposal_received', 'pending_acquisition', 'acquired_or_delisted'], 'independent', where, 'status'), statusNote: str(c.statusNote), profile,
    oneLiner: str(c.oneLiner), whyOnList: str(c.whyOnList),
    therapeuticAreas: (c.therapeuticAreas || []).map(str).filter(Boolean),
    market: {
      price, priceDate: str(px.date) || str(m.priceDate),
      marketCapUSDm: isNum(price) && isNum(sharesBasic) ? Math.round(price * sharesBasic) : m.marketCapUSDm,
      sharesBasicM: sharesBasic, sharesDilutedM: sharesDiluted, sharesNote: str(m.sharesNote),
      cashUSDm: m.cashUSDm, cashDate: str(m.cashDate), debtUSDm: isNum(m.debtUSDm) ? m.debtUSDm : 0, debtNote: str(m.debtNote),
      quarterlyOpexUSDm: isNum(m.quarterlyOpexUSDm) ? m.quarterlyOpexUSDm : null, runwayGuidance: str(m.runwayGuidance),
      ltmRevenueUSDm: isNum(m.ltmRevenueUSDm) ? m.ltmRevenueUSDm : null,
      consensusPriceTargetUSD: isNum(m.consensusPriceTargetUSD) && m.consensusPriceTargetUSD > 0 ? m.consensusPriceTargetUSD : null,
      analystRatingSummary: str(m.analystRatingSummary),
      week52High: isNum(px.week52High) ? px.week52High : null, week52Low: isNum(px.week52Low) ? px.week52Low : null,
    },
    valuation: { discountRatePct: rate, otherAssetsUSDm: isNum(c.otherAssetsUSDm) ? c.otherAssetsUSDm : 0, otherAssetsNote: str(c.otherAssetsNote) },
    thesis: { bull: (c.thesis?.bull || []).map(str).filter(Boolean), bear: (c.thesis?.bear || []).map(str).filter(Boolean), keyDebate: str(c.thesis?.keyDebate) },
    catalysts, assets,
    sources: cleanSources(c.sources), researchNotes: str(c.researchNotes),
  };
  // proposal_received: a takeover proposal is public but nothing is signed. The company page shows the status and its note under the one-liner; the model is not changed by it.
  if (company.status !== 'independent') warn(where, `status is ${company.status}`);

  // model sanity check
  try {
    const v = RNPV.valueCompany(company);
    if (isNum(v.upside) && (v.upside > 2.5 || v.upside < -0.75)) warn(where, `rNPV/share $${v.perShare.toFixed(2)} vs price $${price} (${(v.upside * 100).toFixed(0)}%): check inputs`);
    company._summary = { perShare: v.perShare, upside: v.upside, pipeline: v.pipelineRNPV };
  } catch (e) { err(where, `valuation failed: ${e.message}`); }
  companies.push(company);
}
for (const t of ranking) if (!companies.find((c) => c.ticker === t)) err(t, 'in ranking but no company file');
for (const t of valueRanking) if (!companies.find((c) => c.ticker === t)) err(t, 'in valueRanking but no company file');
companies.sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999) || a.ticker.localeCompare(b.ticker));
if (!companies.length) stop('no publishable companies (check config.ranking against the company files)');
const companyOf = (t) => companies.find((c) => c.ticker === t);

// ---------- categories ----------
/** What the Phase 2 sweep left on a class record (see README, "Best-in-class watch"); null when the class has not been swept. */
function sweepOf(w) {
  if (!w || typeof w !== 'object') return null;
  const rows = (x, keys) => (Array.isArray(x) ? x : []).map((r) => Object.fromEntries(keys.map((k) => [k, str(r && r[k])]))).filter((r) => r.drug);
  // results: each number the sweep added, with the analyst's full account of the trial (the metric value itself carries a short note)
  const results = (Array.isArray(w.valuesAdded) ? w.valuesAdded : []).map((r) => ({
    drug: str(r && r.drug), metric: str(r && r.metric), value: r && isNum(r.value) ? r.value : null, detail: str(r && r.detail),
    sourceUrl: /^https?:\/\//i.test(str(r && r.sourceUrl)) ? str(r.sourceUrl) : '',
  })).filter((r) => r.drug && r.metric);
  return {
    date: isISO(str(w.date)) ? str(w.date) : '', checked: w.checked === true,
    added: (Array.isArray(w.added) ? w.added : []).map(str).filter(Boolean),
    values: results.length, results,
    newMetric: str(w.newMetric), benchmarkOnly: str(w.benchmarkOnly),
    notComparable: rows(w.notComparable, ['drug', 'company', 'stage', 'why']),
    dropped: rows(w.dropped, ['drug', 'why']),
  };
}
const categories = [];
const seenCats = new Set();
const publishedKeys = new Set(companies.flatMap((c) => c.assets.map((a) => `${c.ticker}:${a.id}`)));
for (const file of listJSON(path.join(src, 'categories'))) {
  const raw = readJSON(file);
  if (!raw) continue;
  const k = raw.category || raw;
  const id = slug(k.id || k.name);
  const where = `category/${id || path.basename(file)}`;
  if (!str(k.name) || !id) { err(where, 'missing name or id'); continue; }
  if (seenCats.has(id)) { err(where, `duplicate category id (${path.basename(file)})`); continue; }
  seenCats.add(id);
  // published assets mapped to this category: [{ ticker, assetId, asset }]
  const mapped = Object.entries(categoryMap).filter(([key, v]) => v === id && publishedKeys.has(key)).map(([key]) => {
    const [ticker, assetId] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    return { ticker, assetId, asset: companyOf(ticker).assets.find((a) => a.id === assetId) };
  });
  if (hasMap && !mapped.length) continue; // no published asset points here
  const mappedTickers = new Set(mapped.map((x) => x.ticker));

  const drugs = (k.drugs || []).map((d) => ({
    drug: str(d.drug), brand: str(d.brand), company: str(d.company), ticker: str(d.ticker).toUpperCase(),
    tracked: !!d.tracked, trackedTicker: str(d.trackedTicker || (d.tracked ? d.ticker : '')).toUpperCase(),
    mechanism: str(d.mechanism), modality: str(d.modality),
    status: pick(d.status, DRUG_STATUS, str(d.status) || 'Phase 2', where, `status of ${str(d.drug)}`), statusDetail: str(d.statusDetail), dosing: str(d.dosing),
    keyTrial: str(d.keyTrial), efficacy: str(d.efficacy), safety: str(d.safety), differentiation: str(d.differentiation),
    annualSalesUSDm: isNum(d.annualSalesUSDm) && d.annualSalesUSDm > 0 ? d.annualSalesUSDm : null, salesYear: str(d.salesYear),
    sourceUrl: str(d.sourceUrl),
    ...(d._phase2Sweep === true ? { sweep: true } : {}), // row added by the Phase 2 sweep
  })).filter((d) => d.drug);
  // A drug stays "tracked" only if its company is published and has a drug mapped to this category.
  for (const d of drugs) {
    if (!d.tracked) continue;
    if (!companyOf(d.trackedTicker) || (hasMap && !mappedTickers.has(d.trackedTicker))) {
      if (companyOf(d.trackedTicker)) warn(where, `${d.drug} is marked tracked for ${d.trackedTicker} but no ${d.trackedTicker} drug is mapped to this category`);
      d.tracked = false; d.trackedTicker = '';
    }
  }
  if (drugs.length < 2) warn(where, `only ${drugs.length} drug(s) in comparison`);
  const trackedDrugs = drugs.filter((d) => d.tracked);
  const isTrackedLabel = (label) => {
    const p = plain(label);
    return p.length >= 4 && trackedDrugs.some((d) => { const q = plain(d.drug); return q.length >= 4 && (p === q || p.includes(q) || q.includes(p)); });
  };
  const drugLabels = drugs.flatMap((d) => [plain(d.drug), plain(d.brand)]).filter((x) => x.length >= 4);
  const metrics = (k.metrics || []).map((mm) => {
    const values = (mm.values || []).filter((v) => isNum(v.value)).map((v) => {
      const p = plain(v.drug);
      if (!drugLabels.some((q) => p === q || p.includes(q) || q.includes(p))) warn(where, `metric "${str(mm.name).slice(0, 40)}": "${str(v.drug)}" matches no drug in the table`);
      return { drug: str(v.drug), value: v.value, note: str(v.note), tracked: isTrackedLabel(v.drug), ...(v._phase2Sweep === true ? { sweep: true } : {}) };
    });
    return { name: str(mm.name), unit: str(mm.unit), higherIsBetter: mm.higherIsBetter !== false, caveat: str(mm.caveat), values };
  }).filter((mm) => {
    if (mm.name && mm.values.length >= 2) return true;
    if (mm.name) warn(where, `metric "${mm.name.slice(0, 40)}" dropped (fewer than 2 values)`);
    return false;
  });

  const assessments = [];
  for (const t of k.trackedAssessments || []) {
    const T = str(t.ticker).toUpperCase();
    const comp = companyOf(T);
    if (!comp) continue; // researched company that is not in the published list
    const mine = mapped.filter((x) => x.ticker === T);
    if (hasMap && !mine.length) { warn(where, `assessment for ${T} dropped: no ${T} drug is mapped to this category`); continue; }
    let assetId = slug(t.assetId);
    if (!mine.some((x) => x.assetId === assetId)) {
      const byName = mine.filter((x) => { const a = plain(x.asset.drug), b = plain(t.drug); return a.length >= 4 && (b.includes(a) || a.includes(b)); });
      if (mine.length === 1) assetId = mine[0].assetId;
      else if (byName.length >= 1 && new Set(byName.map((x) => x.asset.drug)).size === 1) assetId = byName[0].assetId; // same drug, several indications
      else { warn(where, `assessment for ${T} "${str(t.drug)}": assetId "${str(t.assetId)}" not resolved`); assetId = ''; }
    }
    assessments.push({
      ticker: T, assetId, drug: str(t.drug), verdict: pick(t.verdict, VERDICTS, 'Too early to call', where, `verdict for ${T}`),
      summary: str(t.summary), efficacyVs: str(t.efficacyVs), safetyVs: str(t.safetyVs), convenienceVs: str(t.convenienceVs),
      timingAndCommercial: str(t.timingAndCommercial), whatWouldChangeView: str(t.whatWouldChangeView),
    });
  }
  for (const T of mappedTickers) {
    if (!trackedDrugs.some((d) => d.trackedTicker === T)) warn(where, `${T} has a drug mapped here but no drug row is marked tracked for it`);
    if (!assessments.some((a) => a.ticker === T)) warn(where, `${T} has a drug mapped here but no assessment`);
  }
  categories.push({
    id, name: str(k.name), area: str(k.area) || 'Other',
    factChecked: typeof k._verified === 'boolean' ? k._verified : null, // second-pass check done?
    definition: str(k.definition), epidemiology: str(k.epidemiology), standardOfCare: str(k.standardOfCare), standardOfCareShort: str(k.standardOfCareShort),
    marketSize: str(k.marketSize), unmetNeed: str(k.unmetNeed),
    drugs, metrics, trackedAssessments: assessments,
    competitorCatalysts: (k.competitorCatalysts || []).filter((x) => str(x.event)).map((x) => ({ date: isISO(x.date) ? x.date : '', dateLabel: str(x.dateLabel), company: str(x.company), drug: str(x.drug), event: str(x.event), whyItMatters: str(x.whyItMatters) })),
    sources: cleanSources(k.sources), researchNotes: str(k.researchNotes),
    phase2Sweep: sweepOf(k._phase2Sweep),
  });
}
// ---------- best-in-class screen (data/src/bic/<class id>.json) ----------
const BIC_STATUS = ['Best in class (proven)', 'Leading candidate', 'Possible candidate', 'Not a candidate', 'Too early to tell'];
const BIC_GRADE = ['Head-to-head trial', 'Indirect comparison', 'Cross-trial comparison', 'Mechanism only', 'No comparative data'];
const score = (x) => (isNum(x) ? Math.max(1, Math.min(5, Math.round(x))) : null);
for (const k of categories) {
  const where = `bic/${k.id}`;
  const mine = Object.entries(categoryMap).filter(([key, v]) => v === k.id && publishedKeys.has(key)).map(([key]) => ({ ticker: key.slice(0, key.indexOf(':')), assetId: key.slice(key.indexOf(':') + 1) }));
  const file = path.join(src, 'bic', `${k.id}.json`);
  const raw = fs.existsSync(file) ? readJSON(file) : null;
  const drugOf = (m) => companyOf(m.ticker).assets.find((a) => a.id === m.assetId);
  const fallback = (m) => ({ ticker: m.ticker, assetId: m.assetId, drug: drugOf(m).drug, status: 'Too early to tell', evidenceGrade: 'No comparative data', edge: '', against: '', proofEvent: '', proofDate: '', proofDateLabel: '', whatWouldDisprove: '' });
  if (!raw) { k.bic = { screened: false, drugToBeat: null, incumbentFlaw: '', scores: [], headToHead: [], candidates: mine.map(fallback), otherContenders: [], sources: [], notes: '', challenged: false }; continue; }
  const trackedNames = k.drugs.filter((d) => d.tracked).map((d) => plain(d.drug));
  const candidates = [];
  for (const t of raw.candidates || []) {
    const T = str(t.ticker).toUpperCase();
    const own = mine.filter((m) => m.ticker === T);
    if (!own.length) continue; // company not published, or no drug of it mapped here
    let hit = own.find((m) => m.assetId === slug(t.assetId));
    if (!hit) { const byName = own.filter((m) => { const a = plain(drugOf(m).drug), b = plain(t.drug); return a.length >= 4 && (a.includes(b) || b.includes(a)); }); hit = own.length === 1 ? own[0] : byName[0]; }
    if (!hit) { warn(where, `candidate ${T} "${str(t.drug)}" not resolved to an asset`); continue; }
    if (candidates.some((c) => c.ticker === T && c.assetId === hit.assetId)) continue;
    candidates.push({ ticker: T, assetId: hit.assetId, drug: str(t.drug) || drugOf(hit).drug, status: pick(t.status, BIC_STATUS, 'Too early to tell', where, `status for ${T}`), evidenceGrade: pick(t.evidenceGrade, BIC_GRADE, 'No comparative data', where, `evidence grade for ${T}`),
      edge: str(t.edge), against: str(t.against), proofEvent: str(t.proofEvent), proofDate: isISO(t.proofDate) ? t.proofDate : '', proofDateLabel: str(t.proofDateLabel), whatWouldDisprove: str(t.whatWouldDisprove) });
  }
  for (const m of mine) if (!candidates.some((c) => c.ticker === m.ticker && c.assetId === m.assetId)) candidates.push(fallback(m)); // every tracked drug gets a line
  // A strong call needs comparative evidence behind it: without any, it is at most a possible candidate.
  for (const c of candidates) {
    if ((c.status === 'Best in class (proven)' || c.status === 'Leading candidate') && (c.evidenceGrade === 'No comparative data' || c.evidenceGrade === 'Mechanism only')) {
      warn(where, `${c.ticker} ${c.drug}: "${c.status}" rests on "${c.evidenceGrade}"; shown as Possible candidate`);
      c.status = 'Possible candidate';
    }
  }
  k.bic = {
    screened: true, challenged: raw._challenged === true,
    drugToBeat: raw.drugToBeat && str(raw.drugToBeat.drug) ? { drug: str(raw.drugToBeat.drug), company: str(raw.drugToBeat.company), why: str(raw.drugToBeat.why) } : null,
    incumbentFlaw: str(raw.incumbentFlaw),
    scores: (raw.scores || []).filter((x) => str(x.drug)).map((x) => ({ drug: str(x.drug), company: str(x.company), tracked: trackedNames.some((n) => n.length >= 4 && (plain(x.drug).includes(n) || n.includes(plain(x.drug)))), efficacy: score(x.efficacy), safety: score(x.safety), convenience: score(x.convenience), evidence: score(x.evidence), note: str(x.note) })),
    headToHead: (raw.headToHead || []).filter((x) => str(x.trial)).map((x) => ({ trial: str(x.trial), comparison: str(x.comparison), status: str(x.status), readout: str(x.readout), result: str(x.result), sourceUrl: /^https?:/i.test(str(x.sourceUrl)) ? str(x.sourceUrl) : '' })),
    candidates, otherContenders: (raw.otherContenders || []).filter((x) => str(x.drug)).map((x) => ({ drug: str(x.drug), company: str(x.company), why: str(x.why) })),
    sources: cleanSources(raw.sources), notes: str(raw.notes),
  };
}

// every published asset should resolve to a built category
const builtCats = new Set(categories.map((k) => k.id));
for (const c of companies) for (const a of c.assets) if (a.categoryId && !builtCats.has(a.categoryId)) { warn(`${c.ticker}/${a.id}`, `category "${a.categoryId}" has no file`); a.categoryId = null; }
for (const key of Object.keys(categoryMap)) {
  const T = key.slice(0, key.indexOf(':'));
  if (companyOf(T) && !publishedKeys.has(key)) warn('config.json', `categoryMap key "${key}" matches no asset of ${T}`);
}

// ---------- write ----------
// ---------- value screen: first pass ----------
// data/src/value/firstpass.json holds one quick record per screened company: balance sheet and up to four drugs, from one analyst
// pass with no second check. The same engine values them, so first-pass figures and full records are on one scale.
const value = { asOf: null, priceDate: null, universe: null, notes: [], firstPass: [], excluded: [] };
/** The second round's quick read of a first-pass company: three judges' 1 to 5 scores from the first-pass notes (not research). */
const triageOf = (t) => {
  if (!t || typeof t !== 'object') return null;
  const one = (x) => (x && isNum(x.score) ? { score: x.score, reason: str(x.reason) } : null);
  return { rank: isNum(t.rank) ? t.rank : null, picked: t.picked === true, assets: one(t.assets), discount: one(t.skeptic), staying: one(t.stayingPower), problems: (Array.isArray(t.artifacts) ? t.artifacts : []).map(str).filter(Boolean).slice(0, 4) };
};
/** One drug of a quick record (the first-pass format), in the shape the engine values. quickAssetOk says whether it has what the
 *  engine needs. Shared by the quick records and by the drug list of the AI tab (data/src/ai/drugs.json), so both follow one set of rules. */
const quickAssetOk = (a) => !!a && STAGES.includes(a.stage) && isNum(a.peakSalesUSDm) && a.peakSalesUSDm > 0 && isNum(a.launchYear) && isNum(a.netMarginPct);
const quickAsset = (a, i) => ({
  // An approved drug the analyst still marked down: the engine values Approved at 100%, so the discount is applied to peak sales by the caller.
  cut: a.stage === 'Approved' && isNum(a.posApprovalPct) && a.posApprovalPct > 0 && a.posApprovalPct < 100 ? a.posApprovalPct / 100 : 1,
  id: `${slug(a.name) || 'drug'}-${i + 1}`, drug: str(a.name), indication: str(a.indication), stage: a.stage, modality: str(a.modality), peakSalesBasis: str(a.peakSalesBasis),
  peakSalesUSDm: a.peakSalesUSDm, currentAnnualSalesUSDm: isNum(a.currentAnnualSalesUSDm) && a.currentAnnualSalesUSDm > 0 ? a.currentAnnualSalesUSDm : 0,
  launchYear: a.launchYear, yearsToPeak: isNum(a.yearsToPeak) && a.yearsToPeak > 0 ? a.yearsToPeak : 6, loeYear: isNum(a.loeYear) && a.loeYear > 2020 ? a.loeYear : a.launchYear + 12,
  remainingDevCostUSDm: isNum(a.remainingDevCostUSDm) ? Math.max(0, a.remainingDevCostUSDm) : 0, milestonesUSDm: isNum(a.milestonesUSDm) ? Math.max(0, a.milestonesUSDm) : 0,
  econ: { type: a.netMarginPct <= 25 ? 'royalty' : 'own', netMarginPct: Math.max(0, Math.min(90, a.netMarginPct)) },
  pos: { approvalPct: Math.max(0, Math.min(100, isNum(a.posApprovalPct) ? a.posApprovalPct : 0)), nextCatalystPct: null },
});
/** One quick record (the first-pass format) valued by the engine: { row, co, v } (the row the app shows, the company object the engine
 *  valued and the engine's result), or null, with a warning, when it has no price or cannot be valued. quickRow keeps only the row; the
 *  Candidates tab also needs the company object, to run the spending test and the price check on exactly what was valued. */
function quickModel(r, T, where) {
  const price = isNum(r.price) && r.price > 0 ? r.price : null, mcap = isNum(r.marketCapUSDm) && r.marketCapUSDm > 0 ? r.marketCapUSDm : null;
  if (!price || !mcap) { warn(where, 'no price or market cap; left out'); return null; }
  if (r.priceDate != null && !isISO(r.priceDate)) warn(where, 'priceDate is not a date; ignored');
  const implied = mcap / price; // the share count the market cap implies
  const said = isNum(r.sharesDilutedM) && r.sharesDilutedM > 0 ? r.sharesDilutedM : isNum(r.sharesBasicM) && r.sharesBasicM > 0 ? r.sharesBasicM : null;
  const sharesOk = !!said && said / implied > 0.9 && said / implied < 1.35; // diluted can sit above basic; further off is a unit or ADR mix-up
  const shares = sharesOk ? said : implied;
  const cash = isNum(r.cashUSDm) && r.cashUSDm >= 0 ? r.cashUSDm : null, debt = isNum(r.debtUSDm) && r.debtUSDm >= 0 ? r.debtUSDm : 0;
  const flags = [];
  if (!sharesOk) flags.push('share count taken from the market cap');
  else if (Math.abs(said / implied - 1) > 0.1) flags.push(`share count ${Math.round((said / implied - 1) * 100)}% away from the market cap`);
  if (!(isNum(r.sharesDilutedM) && r.sharesDilutedM > 0)) flags.push('basic shares used (no diluted count found)');
  const assets = [].concat(r.assets || []).filter(quickAssetOk).slice(0, 4).map(quickAsset);
  assets.forEach((a) => { if (a.cut < 1) { a.peakSalesUSDm = Math.round(a.peakSalesUSDm * a.cut); flags.push(`${a.drug}: approved, peak sales marked down to ${Math.round(a.cut * 100)}% as the analyst did`); } });
  if (!assets.length) flags.push('no drug could be valued');
  const cashShown = cash === 0 && !assets.length ? null : cash; // a zero beside no drugs is a placeholder, not a balance sheet
  if (cashShown === null) flags.push('cash not found');
  const co = {
    ticker: T, profile: r.profitable === true ? 'profitable_commercial' : /commercial|specialty/i.test(str(r.businessType)) ? 'commercial_stage' : 'clinical_stage',
    market: { price, marketCapUSDm: mcap, sharesBasicM: shares, sharesDilutedM: shares, cashUSDm: cash ?? 0, debtUSDm: debt },
    valuation: { otherAssetsUSDm: isNum(r.otherValueUSDm) ? r.otherValueUSDm : 0 }, assets,
  };
  let v;
  try { v = RNPV.valueCompany(co); } catch (e) { warn(where, `could not be valued: ${e.message}`); return null; }
  const drugs = assets.map((a) => {
    const x = (v.assets || []).find((y) => y.id === a.id) || {};
    return { drug: a.drug, indication: a.indication, stage: a.stage, peakSalesUSDm: a.peakSalesUSDm, approvalPct: a.stage === 'Approved' ? 100 : a.pos.approvalPct, rNPVUSDm: isNum(x.rNPV) ? Math.round(x.rNPV) : null, share: isNum(x.shareOfPipeline) ? x.shareOfPipeline : null, peakSalesBasis: a.peakSalesBasis };
  }).sort((a, b) => (b.rNPVUSDm ?? -1e9) - (a.rNPVUSDm ?? -1e9));
  const row = {
    ticker: T, name: str(r.name), businessType: str(r.businessType), profile: co.profile, price, marketCapUSDm: Math.round(mcap),
    cashUSDm: cashShown, debtUSDm: debt, evUSDm: Math.round(mcap - (cashShown ?? 0) + debt), netCashPct: cashShown === null ? null : (cashShown - debt) / mcap,
    quarterlyBurnUSDm: isNum(r.quarterlyBurnUSDm) ? r.quarterlyBurnUSDm : null, balanceSheetDate: isISO(str(r.balanceSheetDate)) ? str(r.balanceSheetDate) : null,
    // no figure without a drug to value; equity cannot be worth less than nothing to shareholders
    perShare: assets.length && isNum(v.perShare) ? Math.max(0, v.perShare) : null, gap: assets.length && isNum(v.upside) ? Math.max(-1, v.upside) : null, pipelineUSDm: isNum(v.pipelineRNPV) ? Math.round(v.pipelineRNPV) : null, otherUSDm: co.valuation.otherAssetsUSDm,
    drugs, analystTargetUSD: isNum(r.analystTargetUSD) && r.analystTargetUSD > 0 ? r.analystTargetUSD : null,
    thesis: str(r.thesis), whyCheap: str(r.whyCheap), keyRisk: str(r.keyRisk), nextCatalyst: str(r.nextCatalyst), nextCatalystDate: isISO(str(r.nextCatalystDate)) ? str(r.nextCatalystDate) : null,
    confidence: pick(r.confidence, ['high', 'medium', 'low'], 'low', where, 'confidence'), unverified: str(r.unverified), flags,
    sources: cleanSources(r.sources).slice(0, 4), deep: published.has(T), triage: triageOf(r.triage),
    priceDate: isISO(r.priceDate) ? str(r.priceDate) : null, addedOn: isISO(r.addedOn) ? str(r.addedOn) : null, // set on a record added after the screen
  };
  return { row, co, v };
}
/** The row the app shows for one quick record, or null. Used for the first pass and for the quick records of the AI list (data/src/ai/quick). */
function quickRow(r, T, where) {
  const m = quickModel(r, T, where);
  return m ? m.row : null;
}
const firstPassSource = new Map(); // ticker -> the first-pass record as written, for the pages that value one of its drugs
const fpPath = path.join(src, 'value', 'firstpass.json');
if (fs.existsSync(fpPath)) {
  const fp = readJSON(fpPath) || {};
  value.asOf = str(fp.asOf) || null;
  value.priceDate = isISO(fp.priceDate) ? str(fp.priceDate) : null; // the close the first-pass prices were taken at; a record added later carries its own
  value.universe = fp.universe || null;
  value.notes = [].concat(fp.notes || []).map(str).filter(Boolean);
  const seenFp = new Set();
  for (const r of [].concat(fp.companies || [])) {
    const T = str(r && r.ticker).toUpperCase(), where = `value/firstpass ${T}`;
    if (!T) continue;
    if (seenFp.has(T)) { warn(where, 'listed twice; first entry kept'); continue; }
    seenFp.add(T);
    if (r.exclude) { value.excluded.push({ ticker: T, name: str(r.name), reason: str(r.excludeReason) }); continue; }
    const row = quickRow(r, T, where);
    if (row) { value.firstPass.push(row); firstPassSource.set(T, r); }
  }
  value.firstPass.sort((a, b) => (b.gap ?? -9) - (a.gap ?? -9));
}
/** The quick record behind a program on the Scientific opportunities page whose company is not on the Candidates tab: a record kept
 *  for that page (data/src/opportunities/quick/<TICKER>.json, for a company the tracker has no other model for), else the company's
 *  first-pass row above. Both are in the first-pass format. A record that carries `reviewed` shows its reasons on the page. */
function opportunityQuick(T) {
  const file = path.join(src, 'opportunities', 'quick', `${T}.json`);
  const own = fs.existsSync(file) ? readJSON(file) : null;
  const record = own || firstPassSource.get(T);
  if (!record) return null;
  return { record, from: own ? 'review' : 'value', priceDate: isISO(record.priceDate) ? str(record.priceDate) : own ? null : value.priceDate };
}


// ---------- the agent's judgment overlay (data/src/judgment.json; scripts/judgment-daily-prompt.md) ----------
// The model above is rules and sources only. A second daily session may hold a view of its own on a drug's approval probability or peak sales; that view lives in judgment.json, never in the
// company files. Here it is checked (a bad entry is an error), applied to a copy of the company, and valued with the same engine, so the tab can show the model value and the adjusted value side by side.
const JUDGMENT_FIELDS = { posApprovalPct: { label: 'probability of approval (%)', max: 25 }, peakSalesUSDm: { label: 'peak sales ($M)', factor: 2 } };
const JUDGMENT_MAX_DAYS = 45;                                   // an overlay expires unless a later run renews it
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
function buildJudgment() {
  const raw = (() => { try { return JSON.parse(fs.readFileSync(path.join(src, 'judgment.json'), 'utf8')); } catch { return { overlays: [], runs: [] }; } })();
  const overlays = Array.isArray(raw.overlays) ? raw.overlays : [], runs = Array.isArray(raw.runs) ? raw.runs : [];
  const out = { asof: localToday, overlays: [], companies: [], track: null, runs: runs.slice(-30) };
  const seen = new Set();
  for (const o of overlays) {
    const w = `judgment ${o.id || '?'}`;
    const co = companies.find((c) => c.ticker === o.ticker), asset = co && co.assets.find((a) => a.id === o.assetId);
    if (!o.id || seen.has(o.id)) err(w, 'missing or duplicate id'); seen.add(o.id);
    if (!asset) { err(w, `no asset ${o.ticker}:${o.assetId}`); continue; }
    const f = JUDGMENT_FIELDS[o.field];
    if (!f) { err(w, `field must be one of ${Object.keys(JUDGMENT_FIELDS).join(', ')}`); continue; }
    if (!isISO(o.created) || !isISO(o.expires)) { err(w, 'created and expires must be YYYY-MM-DD'); continue; }
    if (dayDiff(o.expires, o.created) > JUDGMENT_MAX_DAYS || dayDiff(o.expires, o.created) < 1) err(w, `an overlay lasts 1 to ${JUDGMENT_MAX_DAYS} days`);
    if (!isNum(o.adjusted) || !isNum(o.baseAtReview)) { err(w, 'adjusted and baseAtReview must be numbers'); continue; }
    const now = o.field === 'posApprovalPct' ? asset.pos.approvalPct : asset.peakSalesUSDm;
    if (o.field === 'posApprovalPct') { if (o.adjusted < 0 || o.adjusted > 100) err(w, 'adjusted probability must be 0 to 100'); if (Math.abs(o.adjusted - o.baseAtReview) > f.max + 1e-9) err(w, `adjusted is more than ${f.max} points from the base at review`); }
    else if (o.adjusted > o.baseAtReview * f.factor + 1e-9 || o.adjusted < o.baseAtReview / f.factor - 1e-9) err(w, `adjusted peak sales must stay within a factor of ${f.factor} of the base at review`);
    if (!['low', 'medium', 'high'].includes(o.confidence)) err(w, 'confidence must be low, medium or high');
    if (str(o.rationale).length < 60) err(w, 'rationale is missing or too short (60 characters at least: say what evidence moves the number and by how much)');
    if (str(o.counter).length < 30) err(w, 'counterargument is missing or too short');
    if (!Array.isArray(o.evidence) || !o.evidence.some((e) => e && /^https?:\/\//.test(e.url || ''))) err(w, 'at least one evidence link (https) is required');
    if (!o.review || !['keep', 'trim', 'reject'].includes(o.review.verdict) || str(o.review.note).length < 20) err(w, 'review.verdict (keep, trim or reject) and review.note are required: an overlay is not shown until a second agent has argued against it');
    if (o.forecast) {
      const q = o.forecast; if (!(isNum(q.pBase) && isNum(q.pAgent) && q.pBase >= 0 && q.pBase <= 100 && q.pAgent >= 0 && q.pAgent <= 100 && str(q.event) && isISO(q.resolveBy))) err(w, 'forecast needs event, resolveBy, pBase and pAgent (0 to 100)');
      if (o.outcome && typeof o.outcome.happened !== 'boolean') err(w, 'outcome.happened must be true or false');
    }
    const live = !o.withdrawn && o.review && o.review.verdict !== 'reject' && localToday <= o.expires;
    out.overlays.push({
      id: o.id, ticker: o.ticker, assetId: o.assetId, drug: asset.drug, field: o.field, fieldLabel: f.label, created: o.created, expires: o.expires, baseAtReview: o.baseAtReview, baseNow: now, baseMoved: Math.abs(now - o.baseAtReview) > 1e-9,
      adjusted: o.adjusted, confidence: o.confidence, rationale: str(o.rationale), counter: str(o.counter), evidence: (o.evidence || []).filter((e) => e && e.url).map((e) => ({ title: str(e.title), url: e.url })),
      review: o.review ? { verdict: o.review.verdict, note: str(o.review.note) } : null, forecast: o.forecast || null, outcome: o.outcome || null, withdrawn: !!o.withdrawn, active: !!live,
    });
  }
  // value each company with and without its active overlays
  for (const tk of [...new Set(out.overlays.filter((x) => x.active).map((x) => x.ticker))]) {
    const co = companies.find((c) => c.ticker === tk);
    const adj = JSON.parse(JSON.stringify(co));
    for (const x of out.overlays.filter((y) => y.active && y.ticker === tk)) {
      const a = adj.assets.find((y) => y.id === x.assetId);
      if (x.field === 'posApprovalPct') a.pos.approvalPct = x.adjusted; else a.peakSalesUSDm = x.adjusted;
    }
    try {
      const b = RNPV.valueCompany(co), v = RNPV.valueCompany(adj);
      out.companies.push({
        ticker: tk, name: co.name, perShareModel: b.perShare, perShareAdjusted: v.perShare, deltaPct: b.perShare ? (v.perShare / b.perShare - 1) * 100 : null, price: co.market.price,
        assets: out.overlays.filter((y) => y.active && y.ticker === tk).map((x) => ({ id: x.assetId, drug: x.drug, rNPVModelM: b.byId[x.assetId].rNPV, rNPVAdjustedM: v.byId[x.assetId].rNPV })),
      });
    } catch (e) { err(`judgment ${tk}`, `could not value the overlay: ${e.message}`); }
  }
  out.companies.sort((a, b) => Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0));
  // the track record: every resolved forecast, scored by the Brier score (squared error of the stated probability) for the agent and for the rule-based base rate
  const done = out.overlays.filter((x) => x.forecast && x.outcome && typeof x.outcome.happened === 'boolean');
  const rows = done.map((x) => { const o = x.outcome.happened ? 1 : 0; return { id: x.id, ticker: x.ticker, drug: x.drug, event: x.forecast.event, resolved: x.outcome.date || '', pBase: x.forecast.pBase, pAgent: x.forecast.pAgent, happened: x.outcome.happened, brierAgent: (x.forecast.pAgent / 100 - o) ** 2, brierBase: (x.forecast.pBase / 100 - o) ** 2, source: x.outcome.source || '' }; });
  out.track = {
    resolved: rows.length, open: out.overlays.filter((x) => x.forecast && !x.outcome).length,
    brierAgent: rows.length ? rows.reduce((s, r) => s + r.brierAgent, 0) / rows.length : null, brierBase: rows.length ? rows.reduce((s, r) => s + r.brierBase, 0) / rows.length : null,
    agentBetter: rows.filter((r) => r.brierAgent < r.brierBase).length, rows: rows.sort((a, b) => (a.resolved < b.resolved ? 1 : -1)).slice(0, 60),
  };
  return out;
}
const judgment = buildJudgment();

// ---------- new mechanisms (data/src/mechanisms.json) ----------
// One record per tracked drug that works in a way no approved medicine does: its class of newness, how much has been shown in people, and four
// 1-to-5 judgments (biology, novelty, prize, doable). The page works out the score and reads the odds and the rNPV from the company models; nothing
// here feeds a valuation. A drug or company that has since left the tracker is dropped with a warning, not an error, so that this file can never
// stop a daily build; a mistake in the file itself (a label outside the lists below, a score outside 1 to 5) is an error.
const MECH = {
  kind: ['medicine', 'target', 'way', 'use'], proof: ['none', 'engagement', 'signal', 'pivotal'], basis: ['cause', 'genetics', 'class', 'result', 'animal', 'hypothesis'],
  hurdle: ['delivery', 'safety', 'effect', 'durability', 'proof', 'selectivity', 'competition', 'practical'], scores: ['biology', 'novelty', 'prize', 'doable'],
};
function buildMechanisms() {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(src, 'mechanisms.json'), 'utf8')); } catch (e) {
    if (fs.existsSync(path.join(src, 'mechanisms.json'))) err('mechanisms', `could not be read (${e.message})`);
    return { asOf: '', weights: {}, entries: [] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { err('mechanisms', 'must be an object with asOf, weights and entries'); return { asOf: '', weights: {}, entries: [] }; }
  const weights = {};
  MECH.scores.forEach((k) => {
    const v = raw.weights && raw.weights[k];
    if (!Number.isInteger(v) || v < 0 || v > 100) err('mechanisms', `weights.${k} must be a whole number from 0 to 100`);
    weights[k] = Number.isInteger(v) ? v : 0;
  });
  if (MECH.scores.reduce((s, k) => s + weights[k], 0) !== 100) err('mechanisms', 'the four weights must add up to 100');
  const seen = new Set(), used = new Set(), entries = [];
  for (const e of [].concat(raw.entries || [])) {
    const id = str(e && e.id), w = `mechanisms ${id || '?'}`;
    if (!id || seen.has(id)) { err(w, 'missing or repeated id'); continue; }
    seen.add(id);
    let bad = false;
    for (const k of ['kind', 'proof', 'basis', 'hurdle']) if (!MECH[k].includes(e[k])) { err(w, `${k} must be one of ${MECH[k].join(', ')}`); bad = true; }
    const scores = {};
    for (const k of MECH.scores) {
      const v = e.scores && e.scores[k];
      if (!Number.isInteger(v) || v < 1 || v > 5) { err(w, `scores.${k} must be a whole number from 1 to 5`); bad = true; }
      scores[k] = v;
    }
    if (bad) continue;
    const c = companies.find((x) => x.ticker === str(e.ticker).toUpperCase());
    if (!c) { warn(w, `${str(e.ticker) || 'its company'} is not on the tracker: entry left out`); continue; }
    const assets = [].concat(e.assets || []).map(str).filter((a) => {
      if (used.has(a)) { err(w, `drug ${a} is listed twice`); return false; }
      if (!c.assets.some((x) => x.id === a)) { warn(w, `${c.ticker} has no drug ${a}: left out`); return false; }
      used.add(a);
      return true;
    });
    if (!assets.length) { warn(w, 'none of its drugs is on the tracker: entry left out'); continue; }
    entries.push({ id, ticker: c.ticker, assets, kind: e.kind, proof: e.proof, basis: e.basis, hurdle: e.hurdle, scores });
  }
  return { asOf: isISO(raw.asOf) ? raw.asOf : '', weights, entries };
}
const mechanisms = buildMechanisms();

// ---------- registry scan (data/src/registry.json, written by scripts/registry-scan.mjs) ----------
// Drugs in active company trials on ClinicalTrials.gov whose stated target, or kind of medicine, the registry shows has not reached Phase 3 or has
// only just done so. The scan decides what is listed. This step trims each record to what the page shows and marks the sponsors that are companies
// on the tracker or on the first-pass list. Nothing here feeds a valuation and nothing here can stop a build: a missing file gives an empty view,
// an unreadable one an empty view and a warning. data/src/registry-sponsors.json is optional: { "also": { "TICKER": ["a sponsor name the registry uses"] }, "not": ["a sponsor name"] }.
function buildRegistry() {
  const empty = { asOf: '', registryData: '', scope: '', scans: [], counts: {}, kinds: {}, drugs: [], events: [] };
  const file = path.join(src, 'registry.json');
  if (!fs.existsSync(file)) return empty;
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { warn('registry', `could not be read (${e.message}): the registry view is left empty`); return empty; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.drugs)) { warn('registry', 'has no list of drugs: the registry view is left empty'); return empty; }
  let hints = {};
  try { hints = JSON.parse(fs.readFileSync(path.join(src, 'registry-sponsors.json'), 'utf8')) || {}; } catch (e) {
    if (fs.existsSync(path.join(src, 'registry-sponsors.json'))) warn('registry-sponsors', `could not be read (${e.message}): ignored`);
  }
  // a sponsor is matched by its name with the company words taken off ("Kymera Therapeutics, Inc." and "Kymera Therapeutics" are both "kymera").
  // A tracked company wins over a screened one; a name two companies of the same list would share matches neither.
  const known = new Map(), shared = new Set();
  const learn = (name, ticker, list) => {
    const k = registrySponsorKey(name);
    if (!k || shared.has(k)) return;
    const had = known.get(k);
    if (!had) known.set(k, { ticker, list });
    else if (had.ticker !== ticker && had.list === list) { known.delete(k); shared.add(k); }
  };
  companies.forEach((c) => learn(c.name, c.ticker, 'tracked'));
  const tracked = new Set(companies.map((c) => c.ticker));
  value.firstPass.forEach((r) => { if (!tracked.has(r.ticker)) learn(r.name, r.ticker, 'screened'); });
  for (const [ticker, names] of Object.entries(hints.also || {})) {
    const list = tracked.has(ticker) ? 'tracked' : value.firstPass.some((r) => r.ticker === ticker) ? 'screened' : '';
    if (!list) { warn('registry-sponsors', `${ticker} is not on the tracker or the first-pass list: ignored`); continue; }
    [].concat(names).forEach((n) => { const k = registrySponsorKey(n); if (k) { shared.delete(k); known.set(k, { ticker, list }); } });
  }
  const not = new Set([].concat(hints.not || []).map(registrySponsorKey));
  const who = (d) => {
    for (const [names, via] of [[[d.sponsor].concat(d.sponsors || []), 'sponsor'], [d.partners || [], 'partner']]) {
      for (const n of names) { const k = registrySponsorKey(n); if (k && !not.has(k) && known.has(k)) return { ...known.get(k), via }; }
    }
    return null;
  };
  // the drug's own page on the tracker, where one of its names is a name the tracker holds for a drug of that company
  const pieces = (s) => str(s).split(/[()\[\]\/,;]|\s+(?:or|formerly|aka|and)\s+/i).map(registryKeyOf).filter((k) => k.length >= 4);
  const history = (x) => ({ tier: str(x.tier), n: isNum(x.n) ? x.n : 0, first: isISO(str(x.first)) ? str(x.first) : '', late: isNum(x.late) ? x.late : 0, others: isNum(x.others) ? x.others : 0 });
  const drugs = [];
  let skipped = 0;
  for (const d of raw.drugs) {
    try {
      const t = d && d.target && typeof d.target === 'object' ? d.target : null;
      const flaggedTarget = !!(t && ['new', 'own', 'few'].includes(t.tier)), flaggedKind = !!(d && d.kindNew && ['new', 'own', 'few'].includes(d.kindNew.tier));
      if (!d || !str(d.id) || !str(d.name) || !isNum(d.score) || !isNum(d.phase) || !(flaggedTarget || flaggedKind)) { skipped++; continue; }
      const m = who(d);
      let asset = '';
      if (m && m.list === 'tracked') {
        const c = companies.find((x) => x.ticker === m.ticker);
        const names = new Set([d.name].concat(d.aliases || []).flatMap(pieces));
        const hit = c.assets.find((a) => pieces(a.drug).some((k) => names.has(k)));
        if (hit) asset = hit.id;
      }
      const lead = (d.trials || [])[0] || {};
      drugs.push({
        id: str(d.id), name: str(d.name), aliases: [].concat(d.aliases || []).map(str).filter(Boolean).slice(0, 3), sponsor: str(d.sponsor), partners: [].concat(d.partners || []).map(str).filter(Boolean).slice(0, 2),
        kind: str(d.kindLabel),
        target: t ? { text: str(t.text), action: str(t.action), quote: str(t.quote), nct: /^NCT\d{8}$/.test(str(t.nct)) ? str(t.nct) : '',
          ...(flaggedTarget ? { ...history(t), peers: isNum(t.peers) ? t.peers : 0, also: [].concat(t.also || []).map(str).filter(Boolean).slice(0, 3) } : { tier: '', why: ['late', 'unfound'].includes(t.why) ? t.why : '' }) } : null,
        kindNew: flaggedKind ? history(d.kindNew) : null,
        score: Math.round(d.score), phase: d.phase, phaseLabel: str(d.phaseLabel), nTrials: isNum(d.nTrials) ? d.nTrials : 0, conds: [].concat(d.conds || []).map(str).filter(Boolean).slice(0, 3),
        fih: !!d.fih, claim: !!d.claim, firstPosted: isISO(str(d.firstPosted)) ? str(d.firstPosted) : '', record: d.record && isNum(d.record.n) ? { n: d.record.n, first: isISO(str(d.record.first)) ? str(d.record.first) : '' } : null,
        nct: /^NCT\d{8}$/.test(str(lead.nct)) ? str(lead.nct) : '', since: isISO(str(d.since)) ? str(d.since) : '',
        ...(m ? { ticker: m.ticker, list: m.list, via: m.via } : {}), ...(asset ? { asset } : {}),
      });
    } catch (e) { skipped++; }      // a record of a shape the scan does not write
  }
  if (skipped) warn('registry', `${skipped} record${skipped === 1 ? '' : 's'} could not be used and ${skipped === 1 ? 'was' : 'were'} left out`);
  drugs.sort((a, b) => b.score - a.score);   // the scan's own order, kept where scores tie
  const kinds = {};
  for (const [k, v] of Object.entries(raw.kinds || {})) if (v && str(v.label)) kinds[k] = { label: str(v.label), n: isNum(v.n) ? v.n : 0, first: isISO(str(v.first)) ? str(v.first) : '', late: isNum(v.late) ? v.late : 0 };
  const counts = {};
  for (const [k, v] of Object.entries(raw.counts || {})) if (isNum(v)) counts[k] = v;
  counts.listed = drugs.length; counts.tracked = drugs.filter((d) => d.list === 'tracked').length; counts.screened = drugs.filter((d) => d.list === 'screened').length;
  const events = [].concat(raw.events || []).filter((e) => e && isISO(str(e.date)) && str(e.name) && ['added', 'phase', 'known', 'left'].includes(e.kind))
    .slice(0, 200).map((e) => ({ date: str(e.date), id: str(e.id), name: str(e.name), sponsor: str(e.sponsor), kind: e.kind, detail: str(e.detail) }));
  return { asOf: isISO(str(raw.asOf)) ? str(raw.asOf) : '', registryData: isISO(str(raw.registryData)) ? str(raw.registryData) : '', scope: str(raw.scope), scans: [].concat(raw.scans || []).filter((x) => isISO(str(x))), counts, kinds, drugs, events };
}
const registry = buildRegistry();

// ---------- target evidence (data/src/targets.json, written by scripts/target-scan.mjs) ----------
// For each tracked drug that is not yet approved: the gene whose product it acts on, what human genetics says about that gene in the drug's own
// disease, the approved medicines on the same gene and the other drugs on it; trial results due at other companies on those genes; and a list of
// drugs at other companies whose gene has genetic support. Nothing here feeds a valuation. A missing result gives an empty view; an unreadable one an empty view and a warning; a drug that has
// left the tracker or has since been approved is left out without a word. None of these is an error, so the scan can never stop a daily build.
function buildTargets() {
  const empty = { asOf: '', openTargets: '', registry: '', sources: {}, counts: {}, drugs: [], targets: {}, due: [], leads: [] };
  const file = path.join(src, 'targets.json');
  if (!fs.existsSync(file)) return empty;
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { warn('targets', `could not be read (${e.message}): the target evidence view is left empty`); return empty; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.drugs)) { warn('targets', 'has no list of drugs: the target evidence view is left empty'); return empty; }
  const live = new Map();
  for (const c of companies) for (const a of c.assets) live.set(c.ticker + ':' + a.id, a);
  const LEVELS = ['strong', 'supported', 'broader', 'weak', 'none', 'na'];
  const open = (id) => live.has(id) && live.get(id).stage !== 'Approved';       // still on the tracker and not yet approved
  const drugs = raw.drugs.filter((d) => d && live.has(d.id) && live.get(d.id).stage !== 'Approved' && d.genetics && LEVELS.includes(d.genetics.level) && Array.isArray(d.targets));
  const targets = {};
  for (const [s, t] of Object.entries(raw.targets || {})) {
    if (!t || typeof t !== 'object') continue;
    const tracked = [].concat(t.tracked || []).filter((id) => live.has(id) && live.get(id).stage !== 'Approved');
    if (tracked.length) targets[s] = { ...t, tracked, outside: [].concat(t.outside || []), known: [].concat(t.known || []), genetic: [].concat(t.genetic || []) };
  }
  return { asOf: isISO(str(raw.asOf)) ? str(raw.asOf) : '', openTargets: str(raw.openTargets), registry: isISO(str(raw.registry)) ? str(raw.registry) : '', sources: raw.sources && typeof raw.sources === 'object' ? raw.sources : {},
    counts: raw.counts && typeof raw.counts === 'object' ? raw.counts : {}, drugs, targets,
    due: [].concat(raw.due || []).filter((e) => e && isISO(str(e.pcd).length === 7 ? str(e.pcd) + '-01' : str(e.pcd)) && str(e.name))
      .map((e) => ({ ...e, genes: [].concat(e.genes || []).filter((g) => targets[g]), to: [].concat(e.to || []).filter(open), same: [].concat(e.same || []).filter(open), unp: [].concat(e.unp || []).filter(open), few: [].concat(e.few || []).filter(open) }))
      .filter((e) => e.genes.length && e.to.length),
    leads: [].concat(raw.leads || []).filter((l) => l && str(l.name) && str(l.gene)) };
}
const targetEvidence = buildTargets();

// ---------- early-stage screen (data/src/early-evidence.json and attention.json; scripts/build-early.mjs) ----------
const earlyStages = ['Preclinical', 'Phase 1', 'Phase 2'];
const earlyFile = buildEarly(src, new Set([
  ...companies.flatMap((c) => c.assets.filter((a) => earlyStages.includes(a.stage)).map((a) => c.ticker + ':' + a.id)),
  ...value.firstPass.filter((r) => !r.deep).flatMap((r) => r.drugs.filter((d) => earlyStages.includes(d.stage)).map((d) => r.ticker + ':' + d.drug)),
]), warn);

// ---------- event briefs (data/src/events/<id>.json) ----------
// One file per meeting: the companies with the most riding on it, in the order the brief ranks them, and the drugs most watched there
// whoever owns them. The order and each tier are judgments written into the file with their reasons; the page adds the tracker's own
// figures for a company with a research record (the drug's share of the model's value, the price). Nothing here feeds a valuation.
// A mistake in a file (a label outside the lists below, a date that is not a date, a drug id the company's record does not have) is
// an error. No events folder gives an empty view.
const EVENT = {
  tier: ['High', 'Medium', 'Lower'],
  newData: ['First clinical results', 'Pivotal results', 'New cut or new patients', 'Longer follow-up', 'A rival\'s results', 'Supporting data only'],
  type: ['Plenary', 'Late-breaking', 'Oral', 'Poster', 'Company event', 'Other'],
};
/** "5:00 pm", "10:45 a.m." or "6:00 to 8:00 pm" (the start counts) as minutes after midnight; null when it is not a time. */
const minutesOf = (t) => {
  const s = str(t).toLowerCase().replace(/\./g, '');
  const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/.exec(s);
  if (!m) return null;
  let hr = +m[1];
  const min = m[2] ? +m[2] : 0;
  const half = m[3] || (/(am|pm)/.exec(s.slice(m.index + m[0].length)) || [])[1];   // "6:00 to 8:00 pm" starts in the evening
  if (!half || hr < 1 || hr > 12 || min > 59) return null;
  if (half === 'pm' && hr !== 12) hr += 12;
  if (half === 'am' && hr === 12) hr = 0;
  return hr * 60 + min;
};
function buildEvents() {
  const paras = (x) => [].concat(x || []).map(str).filter(Boolean);
  const oneOf = (v, allowed) => allowed.find((a) => a.toLowerCase() === str(v).toLowerCase()) || null;
  const fpByTicker = new Map(value.firstPass.filter((r) => !r.deep).map((r) => [r.ticker, r]));
  const trackOf = (ticker) => {   // how the tracker knows a company: a full research record, a first-pass row, or not at all
    const T = str(ticker).toUpperCase(), c = T ? companyOf(T) : null, r = T ? fpByTicker.get(T) : null;
    return c ? { ticker: T, tracked: 'researched', name: c.name } : r ? { ticker: T, tracked: 'firstpass', name: r.name } : { ticker: T, tracked: '', name: '' };
  };
  const out = [], seen = new Set();
  for (const f of listJSON(path.join(src, 'events'))) {
    const rel = path.relative(root, f), raw = readJSON(f);
    if (!raw) continue;
    if (typeof raw !== 'object' || Array.isArray(raw)) { err(rel, 'must be an object'); continue; }
    const id = str(raw.id);
    if (!id || id !== slug(id) || seen.has(id)) { err(rel, 'id is missing, repeated, or not lower-case letters, digits and hyphens'); continue; }
    seen.add(id);
    if (path.basename(f, '.json') !== id) warn(rel, `the file name does not match the id "${id}"`);
    if (!str(raw.name)) { err(rel, 'name missing'); continue; }
    if (!isISO(raw.start) || !isISO(raw.end) || str(raw.end) < str(raw.start)) { err(rel, 'start and end must be YYYY-MM-DD dates, with end not before start'); continue; }
    const ev = {
      id, name: str(raw.name), fullName: str(raw.fullName), start: str(raw.start), end: str(raw.end), place: str(raw.place), timeNote: str(raw.timeNote),
      asOf: isISO(raw.asOf) ? str(raw.asOf) : '', summary: paras(raw.summary), howBuilt: paras(raw.howBuilt), stakes: [], watched: [], sources: cleanSources(raw.sources),
    };
    if (!ev.asOf) warn(rel, 'asOf is missing or not a date');
    if (!ev.summary.length) warn(rel, 'summary is empty');
    const presentationsOf = (arr, where) => [].concat(arr || []).map((p, i) => {
      const w = `${where} presentation ${i + 1}`;
      if (!p || typeof p !== 'object') { err(w, 'must be an object'); return null; }
      const date = str(p.date), time = str(p.time), url = str(p.url), mins = minutesOf(time);
      if (!isISO(date)) { err(w, `date "${date}" is not a YYYY-MM-DD date`); return null; }
      if (dayDiff(date, ev.start) < -3 || dayDiff(date, ev.end) > 3) warn(w, `${date} is more than three days outside the meeting`);
      if (time && mins == null) warn(w, `time "${time}" was not understood (write it like 5:00 pm)`);
      if (url && !/^https?:\/\//i.test(url)) err(w, 'url must start with http:// or https://');
      const type = oneOf(p.type, EVENT.type);
      if (!type) err(w, `type must be one of ${EVENT.type.join(', ')}`);
      return { date, time, mins, type: type || 'Other', number: str(p.number), title: str(p.title), url: /^https?:\/\//i.test(url) ? url : '' };
    }).filter(Boolean);
    [].concat(raw.stakes || []).forEach((s, i) => {
      const w = `${rel} stakes[${i}]`;
      if (!s || typeof s !== 'object') { err(w, 'must be an object'); return; }
      const t = trackOf(s.ticker), company = str(s.company) || t.name;
      const tier = oneOf(s.tier, EVENT.tier), newData = oneOf(s.newData, EVENT.newData);
      if (!company || !str(s.drug)) { err(w, 'company (or a tracked ticker) and drug are required'); return; }
      if (!tier) { err(w, `tier must be one of ${EVENT.tier.join(', ')}`); return; }
      if (!newData) { err(w, `newData must be one of ${EVENT.newData.join(' | ')}`); return; }
      const last = ev.stakes[ev.stakes.length - 1];
      if (last && EVENT.tier.indexOf(tier) < EVENT.tier.indexOf(last.tier)) warn(w, `${company} is ${tier} but is listed after a ${last.tier} entry: the list is shown in file order`);
      const c = t.tracked === 'researched' ? companyOf(t.ticker) : null;
      const given = [].concat(s.assetIds || []).map(str).filter(Boolean);
      if (given.length && !c) warn(w, `assetIds are given but ${t.ticker || company} has no research record: ignored`);
      const assetIds = c ? given.filter((a) => { if (c.assets.some((x) => x.id === a)) return true; err(w, `${c.ticker} has no drug "${a}"`); return false; }) : [];
      if (c && !given.length) warn(w, `${c.ticker} has a research record but no assetIds, so the page cannot show the drug's share of its value`);
      for (const k of ['headline', 'why']) if (!str(s[k])) warn(w, `${k} is missing`);
      ev.stakes.push({
        company, ticker: t.ticker, tracked: t.tracked, tier, drug: str(s.drug), setting: str(s.setting), assetIds, place: str(s.place), newData, headline: str(s.headline),
        presentations: presentationsOf(s.presentations, w), investorEvent: str(s.investorEvent), alreadyPublic: str(s.alreadyPublic), newAtMeeting: str(s.newAtMeeting),
        good: str(s.good), poor: str(s.poor), why: str(s.why), readAcross: str(s.readAcross),
        marketCapUSDm: isNum(s.marketCapUSDm) && s.marketCapUSDm > 0 ? s.marketCapUSDm : null, sizeNote: str(s.sizeNote), sources: cleanSources(s.sources),
      });
    });
    [].concat(raw.watched || []).forEach((d, i) => {
      const w = `${rel} watched[${i}]`;
      if (!d || typeof d !== 'object') { err(w, 'must be an object'); return; }
      if (!str(d.drug) || !str(d.owner)) { err(w, 'drug and owner are required'); return; }
      if (!str(d.why)) warn(w, 'why is missing');
      const t = trackOf(d.ticker);
      const affects = [].concat(d.affects || []).filter((a) => a && str(a.ticker)).map((a) => { const x = trackOf(a.ticker); return { ticker: x.ticker, tracked: x.tracked, name: x.name || str(a.name), note: str(a.note) }; });
      ev.watched.push({
        drug: str(d.drug), owner: str(d.owner), ticker: t.ticker, tracked: t.tracked, setting: str(d.setting), presentations: presentationsOf(d.presentations, w),
        why: str(d.why), watchFor: str(d.watchFor), affects, sources: cleanSources(d.sources),
      });
    });
    if (!ev.stakes.length && !ev.watched.length) warn(rel, 'lists no company and no drug');
    out.push(ev);
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}
const events = buildEvents();

// ---------- AI biotechs (data/src/ai/ai.json, data/src/ai/quick/<TICKER>.json) ----------
// The listed drug developers that use AI the most. ai.json holds, for each, a score of 0 to 5 on each criterion with its reason and
// the evidence behind it; the scores are judgments written into the file, and the build only adds them up and ranks. Beside each
// company the page shows the model's value of its pipeline, taken from wherever the tracker already has one: the full research
// record, else the first-pass row, else a quick record in the first-pass format kept under ai/quick (for a company outside the first
// pass's size range), valued by the same quickRow(). Nothing here feeds a valuation. A score that is not a whole number from 0 to 5
// is an error. No ai folder gives an empty view.
const AI_GROUPS = ['Built on AI', 'Material use'];
function buildAI() {
  const empty = { asOf: '', criteria: [], companies: [], leftOut: [], notes: [] };
  const f = path.join(src, 'ai', 'ai.json');
  if (!fs.existsSync(f)) return empty;
  const rel = path.relative(root, f), raw = readJSON(f);
  if (!raw) return empty;
  const criteria = [].concat(raw.criteria || []).map((k) => ({ key: str(k && k.key), name: str(k && k.name), short: str(k && k.short), what: str(k && k.what), levels: [].concat((k && k.levels) || []).map(str).filter(Boolean) })).filter((k) => k.key && k.name);
  if (!criteria.length) { err(rel, 'no criteria'); return empty; }
  const quick = new Map();
  for (const q of listJSON(path.join(src, 'ai', 'quick'))) {
    const r = readJSON(q), T = str(r && r.ticker).toUpperCase();
    if (!T) { err(path.relative(root, q), 'no ticker'); continue; }
    quick.set(T, r);
  }
  const fpByTicker = new Map(value.firstPass.filter((r) => !r.deep).map((r) => [r.ticker, r]));
  const seen = new Set(), list = [];
  for (const c of [].concat(raw.companies || [])) {
    const T = str(c && c.ticker).toUpperCase(), where = `${rel} ${T}`;
    if (!T) { err(rel, 'a company has no ticker'); continue; }
    if (seen.has(T)) { err(where, 'listed twice'); continue; }
    seen.add(T);
    const scores = {}, evidence = {};
    let total = 0, ok = true;
    for (const k of criteria) {
      const sc = c.scores && c.scores[k.key];
      if (!sc || !Number.isInteger(sc.score) || sc.score < 0 || sc.score > 5) { err(where, `score "${k.key}" must be a whole number from 0 to 5`); ok = false; continue; }
      if (!str(sc.why)) warn(where, `score "${k.key}" has no reason`);
      scores[k.key] = { score: sc.score, why: str(sc.why) };
      evidence[k.key] = str(c.evidence && c.evidence[k.key]);
      total += sc.score;
    }
    if (!ok) continue;
    const full = published.has(T) ? companyOf(T) : null, fpRow = fpByTicker.get(T), q = quick.get(T);
    let model = 'none', row = null;
    if (full) model = 'full';
    else if (fpRow) model = 'firstpass';
    else if (q) { row = quickRow(q, T, `ai/quick ${T}`); if (row) model = 'quick'; }
    if (model === 'none') warn(where, 'no model value: no research record, no first-pass row and no usable quick record');
    if (q && (full || fpRow)) warn(`ai/quick ${T}`, 'ignored: the tracker already has a model for this company');
    const lead = (c && c.leadDrug) || {};
    list.push({
      ticker: T, name: str(c.name) || (full ? full.name : fpRow ? fpRow.name : T), group: pick(c.group, AI_GROUPS, AI_GROUPS[1], where, 'group'), kind: str(c.kind),
      oneLine: str(c.oneLine), leadDrug: { name: str(lead.name), what: str(lead.what), stage: str(lead.stage) },
      drugsInHumans: isNum(c.drugsInHumans) ? c.drugsInHumans : null, aiOriginDrugsInHumans: isNum(c.aiOriginDrugsInHumans) ? c.aiOriginDrugsInHumans : null,
      scores, evidence, total, use: criteria.slice(0, 3).reduce((sum, k) => sum + scores[k.key].score, 0),
      against: str(c.against), notEstablished: str(c.gaps), scoreNote: str(c.scoreNote), sources: cleanSources(c.sources).slice(0, 8),
      model, quick: row, quickNote: row ? str(q._notes) : '',
    });
  }
  for (const T of quick.keys()) if (!seen.has(T)) warn(`ai/quick ${T}`, 'not on the AI list; ignored');
  // Ranked by the total. A tie goes to the higher sum of the first three criteria, which measure use (the fourth measures proof); companies
  // level on both share a rank and are listed by name.
  list.sort((a, b) => b.total - a.total || b.use - a.use || a.name.localeCompare(b.name));
  list.forEach((x, i) => { const up = list[i - 1]; x.rank = up && up.total === x.total && up.use === x.use ? up.rank : i + 1; });
  return {
    asOf: isISO(raw.asOf) ? str(raw.asOf) : '', criteria, companies: list,
    leftOut: [].concat(raw.leftOut || []).map((x) => ({ name: str(x && x.name), why: str(x && x.why) })).filter((x) => x.name),
    notes: [].concat(raw.notes || []).map(str).filter(Boolean),
  };
}
const ai = buildAI();

// ---------- AI-designed drugs at other companies (data/src/ai/drugs.json) ----------
// Drugs in human trials, filed or approved for which AI or computational design had a stated role, and whose owner is not on the list
// above. Each carries what the AI did, how well that is evidenced, and a quick model of the drug alone, written in the first-pass asset
// format (quickAsset) and valued by the engine at the discount rate of the kind of company that owns it. The figure is the value of the
// whole drug to everyone with a share in it: it is not split between owner, partner and originator, and it is set against no share
// price. A stopped drug has no model. Nothing here feeds a valuation. No file gives an empty section.
const AI_DRUG_GROUPS = ['AI or machine learning', 'Computation, not clearly machine learning'];
const AI_DRUG_STATUS = ['Approved', 'Filed', 'Phase 3', 'Phase 2', 'Phase 1', 'Stopped'];
const AI_DRUG_EVIDENCE = ['Paper or filing', 'Company statement', 'Not re-checked'];
const AI_DRUG_PROFILES = Object.keys(RNPV.DISCOUNT_BY_PROFILE);
function buildAIDrugs() {
  const empty = { asOf: '', groups: AI_DRUG_GROUPS, rows: [], notes: [], leftOut: [] };
  const f = path.join(src, 'ai', 'drugs.json');
  if (!fs.existsSync(f)) return empty;
  const rel = path.relative(root, f), raw = readJSON(f);
  if (!raw) return empty;
  const seen = new Set(), rows = [];
  for (const d of [].concat(raw.drugs || [])) {
    const name = str(d && d.name), id = slug(d && d.id) || slug(name), where = `${rel} ${id || '?'}`;
    if (!name || !id) { err(rel, 'a drug has no name'); continue; }
    if (seen.has(id)) { err(where, 'listed twice'); continue; }
    seen.add(id);
    const status = AI_DRUG_STATUS.find((s) => s.toLowerCase() === str(d.status).toLowerCase());
    if (!status) { err(where, `status "${str(d.status)}" is not one of ${AI_DRUG_STATUS.join(' | ')}`); continue; }
    if (!str(d.owner)) warn(where, 'no owner');
    if (!str(d.aiRole)) warn(where, 'nothing on what the AI did');
    const sources = cleanSources(d.sources).slice(0, 8);
    if (!sources.length) warn(where, 'no source');
    const m = d.model && typeof d.model === 'object' ? d.model : null;
    let model = null;
    if (status === 'Stopped') { if (m) warn(where, 'stopped: its model is ignored'); }
    else if (m) {
      const stage = str(m.stage) || status, mm = { ...m, name, stage };
      if (stage !== status && !str(m.stageNote)) warn(where, `the model's stage "${stage}" differs from the status "${status}" and no stageNote says why`);
      if (!quickAssetOk(mm)) warn(where, 'model left out: it needs a stage, peak sales, a launch year and a margin');
      else if (stage !== 'Approved' && !(isNum(m.posApprovalPct) && m.posApprovalPct > 0 && m.posApprovalPct <= 100)) err(where, 'model: posApprovalPct must be above 0 and at most 100');
      else {
        const a = quickAsset(mm, 0);
        if (a.cut < 1) a.peakSalesUSDm = Math.round(a.peakSalesUSDm * a.cut);
        if (!str(m.modality)) warn(where, 'model: no modality, so the engine erodes sales after exclusivity as it does for a biologic');
        if (stage !== 'Approved' && a.launchYear < RNPV.DEFAULTS.valuationDate) warn(where, `model: launch year ${a.launchYear} is in the past for a drug not yet approved`);
        if (a.loeYear <= a.launchYear) warn(where, `model: exclusivity ends (${a.loeYear}) before the launch (${a.launchYear})`);
        if (!str(m.peakSalesBasis)) warn(where, 'model: peak sales have no basis');
        if (stage !== 'Approved' && !str(m.posReason)) warn(where, 'model: the odds have no reason');
        const profile = pick(m.ownerProfile, AI_DRUG_PROFILES, 'clinical_stage', where, 'ownerProfile');
        const ratePct = RNPV.DISCOUNT_BY_PROFILE[profile];
        let v = null;
        try { v = RNPV.valueAsset(a, { discountRate: ratePct / 100 }); } catch (e) { warn(where, `could not be valued: ${e.message}`); }
        if (v && isNum(v.rNPV)) {
          model = {
            indication: str(m.indication), stage, stageNote: str(m.stageNote), modality: a.modality, peakSalesUSDm: a.peakSalesUSDm, peakSalesBasis: a.peakSalesBasis, currentAnnualSalesUSDm: a.currentAnnualSalesUSDm,
            approvalPct: stage === 'Approved' ? 100 : a.pos.approvalPct, posReason: str(m.posReason), markedDownTo: a.cut < 1 ? Math.round(a.cut * 100) : null,
            launchYear: a.launchYear, yearsToPeak: a.yearsToPeak, loeYear: a.loeYear, loeBasis: str(m.loeBasis),
            netMarginPct: a.econ.netMarginPct, royalty: a.econ.type === 'royalty', marginBasis: str(m.marginBasis),
            remainingDevCostUSDm: a.remainingDevCostUSDm, devCostBasis: str(m.devCostBasis),
            ownerProfile: profile, discountRatePct: ratePct,
            rNPVUSDm: Math.round(v.rNPV), ifApprovedUSDm: Math.round(v.pvCommercial + v.pvMilestones), devCostPVUSDm: Math.round(v.devRiskWeight * v.pvDevCost),
            whoGetsIt: str(m.whoGetsIt), notConfirmed: str(m.notConfirmed), confidence: pick(m.confidence, ['high', 'medium', 'low'], 'low', where, 'confidence'),
          };
        }
      }
    } else if (!str(d.noModel)) warn(where, 'no model and no reason why');
    // the tracker's own page for the owner or the originator, where it has one
    const links = [].concat(d.trackerTickers || []).map((t) => str(t).toUpperCase()).filter((t) => t && published.has(t));
    rows.push({
      id, name, code: str(d.code), owner: str(d.owner), ownerListing: str(d.ownerListing), originator: str(d.originator),
      group: pick(d.group, AI_DRUG_GROUPS, AI_DRUG_GROUPS[0], where, 'group'), status, what: str(d.what), disease: str(d.disease), latest: str(d.latest),
      aiKind: str(d.aiKind), aiRole: str(d.aiRole), evidence: pick(d.evidence, AI_DRUG_EVIDENCE, 'Company statement', where, 'evidence'), evidenceNote: str(d.evidenceNote),
      caveat: str(d.caveat), sources, links, model, noModel: model ? '' : str(d.noModel) || (status === 'Stopped' ? 'Stopped, so it has no value in the model.' : ''),
    });
  }
  // By stage, the most advanced first and the stopped last; within a stage by the model's value, then by name.
  rows.sort((a, b) => AI_DRUG_STATUS.indexOf(a.status) - AI_DRUG_STATUS.indexOf(b.status) || ((b.model ? b.model.rNPVUSDm : -1e12) - (a.model ? a.model.rNPVUSDm : -1e12)) || a.name.localeCompare(b.name));
  return {
    asOf: isISO(raw.asOf) ? str(raw.asOf) : '', groups: AI_DRUG_GROUPS, rows,
    notes: [].concat(raw.notes || []).map(str).filter(Boolean),
    leftOut: [].concat(raw.leftOut || []).map((x) => ({ name: str(x && x.name), why: str(x && x.why) })).filter((x) => x.name),
  };
}
ai.otherDrugs = buildAIDrugs();

// ---------- Candidates (data/src/candidates/candidates.json, data/src/candidates/quick/<TICKER>.json) ----------
// Listed companies working on newer types of medicine that a sweep of ClinicalTrials.gov found and that the tracker has no full research
// record for. candidates.json holds the sweep and, per company, the research read (what is new, human data, dose, newness, going concern,
// a second reader's check, cash raised since the balance sheet); quick/<TICKER>.json holds a quick record in the first-pass format, valued here by the same quickModel() as
// the first pass. Companies put on the list later, on request and not by the sweep, sit under a group named in "added" (its key is their
// area); the sweep's own counts and areas stay as the sweep left them. Three figures are added to each: a rough spending test (the engine's own spending mechanism, with the quarterly burn
// charged for spendingTest.years and the shortfall raised in new shares), the price check (js/pricecheck.js on the same company object)
// and a group. Nothing here reads today's date or the price snapshot, so two builds give the same file. Nothing here feeds a valuation.
// No candidates folder gives an empty view.
const CANDIDATE_GROUPS = ['holds', 'fails', 'above'];
function buildCandidates() {
  const empty = { asOf: '', priceDate: null, sweep: null, added: [], spendingTest: { years: 2 }, notes: [], companies: [], notScreened: [] };
  const f = path.join(src, 'candidates', 'candidates.json');
  if (!fs.existsSync(f)) return empty;
  const rel = path.relative(root, f), raw = readJSON(f);
  if (!raw) return empty;
  const sw = raw.sweep && typeof raw.sweep === 'object' ? raw.sweep : {};
  const num = (x) => (isNum(x) ? x : null);
  const areas = [].concat(sw.areas || []).map((a) => ({ key: str(a && a.key), label: str(a && a.label), short: str(a && a.short), trials: num(a && a.trials), sponsors: num(a && a.sponsors) })).filter((a) => a.key);
  const areaLabel = new Map(areas.map((a) => [a.key, a.label || a.key])), areaShort = new Map(areas.map((a) => [a.key, a.short || a.label || a.key]));
  // Groups added after the sweep, on request: { key, label, short, date, priceDate, note }. A company belongs to one by its area key.
  const added = [];
  for (const a of [].concat(raw.added || [])) {
    const key = str(a && a.key);
    if (!key) { warn(rel, 'an added group has no key; left out'); continue; }
    if (areaLabel.has(key)) { warn(rel, `added group "${key}" has the key of a sweep area or of another added group; left out`); continue; }
    const g = { key, label: str(a.label) || key, short: str(a.short) || str(a.label) || key, date: isISO(str(a.date)) ? str(a.date) : null, priceDate: isISO(str(a.priceDate)) ? str(a.priceDate) : null, note: str(a.note) };
    added.push(g); areaLabel.set(key, g.label); areaShort.set(key, g.short);
  }
  const areaOf = (key, where) => {
    const k = str(key);
    if (!areaLabel.has(k)) warn(where, `area "${k}" is not one of the sweep's areas or an added group`);
    return { area: k, areaLabel: areaLabel.get(k) || k, areaShort: areaShort.get(k) || k };
  };
  const years = isNum(raw.spendingTest && raw.spendingTest.years) && raw.spendingTest.years > 0 ? raw.spendingTest.years : 2;
  const yearsText = ({ 1: 'one year', 2: 'two years', 3: 'three years' })[years] || `${years} years`;
  const quick = new Map();
  for (const q of listJSON(path.join(src, 'candidates', 'quick'))) {
    const r = readJSON(q), T = str(r && r.ticker).toUpperCase();
    if (!T) { err(path.relative(root, q), 'no ticker'); continue; }
    quick.set(T, r);
  }
  const fpBy = new Map(value.firstPass.map((r) => [r.ticker, r]));
  const seen = new Set(), list = [];
  for (const c of [].concat(raw.companies || [])) {
    const T = str(c && c.ticker).toUpperCase(), where = `${rel} ${T || '?'}`;
    if (!T) { warn(rel, 'a company has no ticker; left out'); continue; }
    if (seen.has(T)) { warn(where, 'listed twice; first entry kept'); continue; }
    seen.add(T);
    const q = quick.get(T);
    if (!q) { warn(where, 'no quick record in candidates/quick; left out'); continue; }
    const m = quickModel(q, T, `candidates/quick ${T}`);
    if (!m) continue;   // quickModel has said why
    const { row, co } = m;
    if (!isNum(row.perShare)) { warn(where, 'no drug in the quick record could be valued; left out'); continue; }
    if (row.deep) warn(where, 'now has a full research record; kept, with a link to its page');
    // Cash runway in quarters, at the record's own burn. Cash raised after the balance-sheet date sits in the record's other value (so the
    // value per share already counts it); candidates.json says how much of that is cash, and the runway and the spending test count it as cash.
    const burn = row.quarterlyBurnUSDm, cashSinceUSDm = isNum(c.cashSinceUSDm) && c.cashSinceUSDm > 0 ? c.cashSinceUSDm : 0;
    if (cashSinceUSDm > (row.otherUSDm ?? 0) + 1e-9) warn(where, 'cashSinceUSDm is more than the quick record holds as other value; the value per share does not count all of it');
    const cash = isNum(row.cashUSDm) ? row.cashUSDm + cashSinceUSDm : cashSinceUSDm > 0 ? cashSinceUSDm : null;
    const runwayQuarters = isNum(cash) && isNum(burn) && burn > 0 ? cash / burn : null;
    // The spending test: the engine's spending mechanism (README, "Pipeline promise and spending") with the burn as the yearly spending.
    let spend = null;
    if (isNum(burn) && burn > 0) {
      const annualUSDm = 4 * burn, raiseUSDm = Math.max(0, annualUSDm * years - (cash ?? 0));
      let sv = null;
      try { sv = RNPV.valueCompany({ ...co, spending: { annualUSDm, untilYear: RNPV.DEFAULTS.valuationDate + years, raiseUSDm } }); } catch (e) { warn(where, `spending test failed: ${e.message}`); }
      const sp = sv && sv.spending;
      if (sp && isNum(sp.perShareAfter)) {
        const perShare = Math.max(0, sp.perShareAfter);
        spend = { years, annualUSDm, cashUSDm: cash ?? 0, raiseUSDm, perShare, gap: perShare / row.price - 1, newSharesM: sp.newShares, issueBasis: sp.issueBasis };
      }
    } else if (!isNum(burn)) warn(where, 'no quarterly burn in the quick record; no spending test');
    // The price check on the very object the engine valued, with no edits (none apply to a quick record).
    let priceCheck = null;
    try {
      const pc = PriceCheck.compute(co, {});
      priceCheck = {
        certain: num(pc.certain), reading: pc.reading || null, readingLabel: pc.readingLabel || null,
        lead: pc.lead ? { drug: str(pc.lead.drug), peakUSDm: num(pc.lead.peak) } : null,
        needed: { status: pc.needed.status, peakUSDm: num(pc.needed.peak), multiple: num(pc.needed.multiple) },
      };
    } catch (e) { warn(where, `price check failed: ${e.message}`); }
    const gcRaw = c.goingConcern && typeof c.goingConcern === 'object' ? c.goingConcern : null;
    const goingConcern = gcRaw ? { stated: gcRaw.stated === true ? true : gcRaw.stated === false ? false : null, basis: str(gcRaw.basis), sources: cleanSources(gcRaw.sources) } : null;
    let group, groupWhy;
    if (row.perShare > row.price) {
      const fails = [];
      if (!spend) fails.push('there is no spending figure to test it with');
      else if (!(spend.perShare > row.price)) fails.push(`it falls below the price after ${yearsText} of spending`);
      if (goingConcern && goingConcern.stated === true) fails.push('the latest filing has a going-concern statement');
      group = fails.length ? 'fails' : 'holds';
      groupWhy = fails.length ? `Priced below the quick value, but ${fails.join(', and ')}.`
        : `Priced below the quick value, and still below it after ${yearsText} of spending${goingConcern && goingConcern.stated === false ? '; no going-concern statement was found' : '; going concern not checked'}.`;
    } else {
      group = 'above';
      groupWhy = 'Priced at or above the quick value.';
    }
    const fp = fpBy.get(T);
    const newness = [].concat(c.newness || []).filter((n) => n && typeof n === 'object').map((n) => ({
      drug: str(n.drug), disease: str(n.disease), type: str(n.type), score: num(n.score), label: str(n.label), reason: str(n.reason), caveat: str(n.caveat), sources: cleanSources(n.sources),
    }));
    const scored = newness.filter((n) => isNum(n.score));
    const newnessTop = scored.length ? scored.reduce((a, b) => (b.score > a.score ? b : a)) : newness[0] || null;   // unscored: the first line, shown as not ranked
    const d = c.dose && typeof c.dose === 'object' ? c.dose : null;
    const ck = c.check && typeof c.check === 'object' ? c.check : null;
    list.push({
      ticker: T, name: row.name, exchange: str(c.exchange), ...areaOf(c.area, where),
      drug: str(c.drug), mechanism: str(c.mechanism), whatIsNew: str(c.whatIsNew), stage: str(c.stage), humanData: str(c.humanData), nextEvent: str(c.nextEvent),
      doseNote: str(c.doseNote), mainRisk: str(c.mainRisk), otherProgrammes: str(c.otherProgrammes),
      trials: [].concat(c.trials || []).filter((t) => t && typeof t === 'object').map((t) => ({ nct: /^NCT\d{8}$/.test(str(t.nct)) ? str(t.nct) : '', phase: str(t.phase), status: str(t.status), note: str(t.note) })),
      newness, newnessTop,
      dose: d ? {
        drug: str(d.drug), question: str(d.question), due: str(d.due), dueDate: isISO(str(d.dueDate)) ? str(d.dueDate) : null, why: str(d.why), material: d.material === true,
        signals: [].concat(d.signals || []).filter((x) => x && typeof x === 'object').map((x) => Object.fromEntries(Object.entries(x).map(([k, val]) => [k, str(val)]))),
        sources: cleanSources(d.sources),
      } : null,
      goingConcern, check: ck ? { date: isISO(str(ck.date)) ? str(ck.date) : null, verdict: str(ck.verdict), note: str(ck.note) } : null,
      sources: cleanSources(c.sources),
      price: row.price, priceDate: row.priceDate, perShare: row.perShare, gap: row.gap, deep: row.deep, belowOneDollar: row.price < 1,
      cashSinceUSDm: cashSinceUSDm || null, cashSinceNote: cashSinceUSDm ? str(c.cashSinceNote) : '', runwayQuarters, spend, priceCheck, group, groupWhy,
      firstPass: fp ? { perShare: fp.perShare, price: fp.price, priceDate: fp.priceDate || value.priceDate || null } : null,
      quick: row,
    });
  }
  for (const T of quick.keys()) if (!seen.has(T)) warn(`candidates/quick ${T}`, 'not in candidates.json; ignored');
  // By group (holds, fails, above), then by the gap after spending, largest first (no spending figure last), then by ticker.
  const sg = (x) => (x.spend ? x.spend.gap : -Infinity);
  list.sort((a, b) => CANDIDATE_GROUPS.indexOf(a.group) - CANDIDATE_GROUPS.indexOf(b.group) || (sg(b) - sg(a) || 0) || a.ticker.localeCompare(b.ticker));
  return {
    asOf: isISO(raw.asOf) ? str(raw.asOf) : '', priceDate: isISO(raw.priceDate) ? str(raw.priceDate) : null,
    sweep: { source: str(sw.source), startedSince: isISO(str(sw.startedSince)) ? str(sw.startedSince) : null, trials: num(sw.trials), found: num(sw.found), screened: num(sw.screened), areas },
    added: added.map((g) => ({ ...g, companies: list.filter((r) => r.area === g.key).map((r) => r.ticker).sort() })),
    spendingTest: { years }, notes: [].concat(raw.notes || []).map(str).filter(Boolean), companies: list,
    notScreened: [].concat(raw.notScreened || []).filter((x) => x && str(x.ticker)).map((x) => {
      const T = str(x.ticker).toUpperCase();
      return { ticker: T, name: str(x.name), exchange: str(x.exchange), ...areaOf(x.area, `${rel} notScreened ${T}`), drug: str(x.drug), why: str(x.why) };
    }),
  };
}
const candidates = buildCandidates();
const opportunities = buildOpportunities({src, listJSON, readJSON, isISO, companyOf, candidates, quickModel, quickRecord: opportunityQuick, warn, err});

const meta = {
  asOf: isISO(config.asOf) ? config.asOf : localToday,
  priceDate: isISO(config.priceDate) ? config.priceDate : (isISO(config.asOf) ? config.asOf : localToday),
  windowEnd: isISO(config.windowEnd) ? config.windowEnd : '',
  builtAt: new Date().toISOString(),
  notes: [].concat(config.notes || []).map(str).filter(Boolean).concat((() => {
    const open1 = companies.filter((c) => c.factChecked === false).map((c) => c.ticker);
    const open2 = categories.filter((k) => k.factChecked === false).length;
    const auto = [];
    if (companies.some((c) => c.factChecked !== null)) auto.push(open1.length ? `Company records still single-pass (no second check yet): ${open1.join(', ')}.` : 'Every company record has had an independent second check.');
    if (categories.some((k) => k.factChecked !== null)) auto.push(open2 ? `${categories.length - open2} of ${categories.length} class comparisons have had a second check; the rest are single-pass and marked on their pages.` : 'Every class comparison has had a second check.');
    return auto;
  })()),
  bench: [].concat(config.bench || []).map((t) => str(t).toUpperCase()).filter((t) => t && !companies.find((c) => c.ticker === t)),
  counts: { companies: companies.length, assets: companies.reduce((s, c) => s + c.assets.length, 0), categories: categories.length },
};
const summary = companies.map((c) => ({ rank: c.rank, ticker: c.ticker, assets: c.assets.length, catalysts: c.catalysts.length, price: c.market.price, perShare: c._summary && isNum(c._summary.perShare) ? +c._summary.perShare.toFixed(2) : null, upsidePct: c._summary && isNum(c._summary.upside) ? Math.round(c._summary.upside * 100) : null }));
companies.forEach((c) => delete c._summary);

console.table(summary);
if (warnings.length) console.log(`\n${warnings.length} warning(s):\n  - ${warnings.join('\n  - ')}`);
const coverage = { ...readJSON(path.join(src,'coverage.json')), launches:readJSON(path.join(src,'launches.json')), financials:readJSON(path.join(src,'financials.json')) };
require('../js/coverage.js').validate(coverage,companies,opportunities.entries);
if (errors.length) console.log(`\n${errors.length} ERROR(S):\n  - ${errors.join('\n  - ')}`);
if (strict && errors.length) stop('errors found and --strict is set; data files were not written');

if (exportPath) {
  const snapshot = {
    meta,
    categories: categories.map((k) => ({ id: k.id, name: k.name, trackedAssessments: k.trackedAssessments, bic: k.bic })),
    companies: companies.map((c) => {
      const v = RNPV.valueCompany(c);
      const model = {
        discountRate: v.discountRate, pipelineRNPV: v.pipelineRNPV, equityValue: v.equityValue, perShare: v.perShare, upside: v.upside,
        assets: Object.fromEntries(v.assets.map((a) => [a.id, { loa: a.loa, pvCommercial: a.pvCommercial, pvMilestones: a.pvMilestones, pvDevCost: a.pvDevCost, devRiskWeight: a.devRiskWeight, unriskedNPV: a.unriskedNPV, rNPV: a.rNPV }])),
      };
      return { ...c, model };
    }),
  };
  fs.writeFileSync(path.resolve(exportPath), JSON.stringify(snapshot));
  console.log(`\nExported ${companies.length} companies to ${path.resolve(exportPath)}; the app's data files were not rewritten.`);
  process.exit(0);
}

const out = path.join(root, 'data');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'independent.js'), buildIndependent(src));
fs.writeFileSync(path.join(out, 'pace.js'), buildPace(src));
fs.writeFileSync(path.join(out, 'trial-changes.js'), buildTrialChanges(src));
fs.writeFileSync(path.join(out, 'owners.js'), buildOwners(src));
fs.writeFileSync(path.join(out, 'early.js'), earlyFile);
const banner = '// Generated by scripts/build-data.mjs from data/src. Do not edit by hand.\n';
fs.writeFileSync(path.join(out, 'meta.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.meta = ${JSON.stringify(meta, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'value.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.value = ${JSON.stringify(value, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'companies.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.companies = ${JSON.stringify(companies, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'categories.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.categories = ${JSON.stringify(categories, null, 1)};\n`);
// The daily rNPV change log (scripts/rnpv-log.mjs writes data/src/rnpv-log.json): the last 400 logged days, for the Daily changes and All changes tabs.
let changes = [];
try { changes = (JSON.parse(fs.readFileSync(path.join(src, 'rnpv-log.json'), 'utf8')).entries || []).slice(-400); } catch { /* no log yet: the tab says so */ }
fs.writeFileSync(path.join(out, 'judgment.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.judgment = ${JSON.stringify(judgment, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'changes.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.changes = ${JSON.stringify(changes, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'mechanisms.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.mechanisms = ${JSON.stringify(mechanisms, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'events.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.events = ${JSON.stringify(events, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'ai.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.ai = ${JSON.stringify(ai, null, 1)};\n`);
fs.writeFileSync(path.join(out,'coverage.js'), banner+'window.BT = window.BT || {};\nwindow.BT.coverage = '+JSON.stringify(coverage,null,1)+';\n');
fs.writeFileSync(path.join(out, 'opportunities.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.opportunities = ${JSON.stringify(opportunities, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'candidates.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.candidates = ${JSON.stringify(candidates, null, 1)};\n`);
// one drug to a line, so a new scan changes only the lines of the drugs that changed
const { drugs: registryDrugs, ...registryHead } = registry;
fs.writeFileSync(path.join(out, 'registry.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.registry = ${JSON.stringify(registryHead, null, 1).replace(/\n}$/, '')},\n "drugs": [${registryDrugs.length ? '\n' + registryDrugs.map((d) => '  ' + JSON.stringify(d)).join(',\n') + '\n ' : ''}]\n};\n`);
// one drug, one gene and one lead to a line, so a new scan changes only the lines that changed
{
  const { drugs: tDrugs, targets: tGenes, due: tDue, leads: tLeads, ...tHead } = targetEvidence;
  const rows = (arr) => '[' + (arr.length ? '\n' + arr.map((x) => '  ' + JSON.stringify(x)).join(',\n') + '\n ' : '') + ']';
  const genes = Object.keys(tGenes).sort();
  fs.writeFileSync(path.join(out, 'targets.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.targets = ${JSON.stringify(tHead, null, 1).replace(/\n}$/, '')},\n "drugs": ${rows(tDrugs)},\n "targets": {${genes.length ? '\n' + genes.map((k) => '  ' + JSON.stringify(k) + ': ' + JSON.stringify(tGenes[k])).join(',\n') + '\n ' : ''}},\n "due": ${rows(tDue)},\n "leads": ${rows(tLeads)}\n};\n`);
}
console.log(`\nBuilt ${meta.counts.companies} companies, ${meta.counts.assets} assets, ${meta.counts.categories} categories from ${src}${errors.length ? ' (with errors: see above)' : ''}`);
