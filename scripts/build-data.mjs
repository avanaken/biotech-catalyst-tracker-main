#!/usr/bin/env node
/*
 * Builds the app's data files from the research sources.
 *
 *   data/src/companies/<TICKER>.json   one file per company (flat research schema, see README)
 *   data/src/categories/<id>.json      one file per therapeutic category
 *   data/src/config.json               ranking, as-of dates, price snapshot, asset -> category map
 *
 *   -> data/companies.js, data/categories.js, data/meta.js, data/changes.js, data/judgment.js, data/mechanisms.js, data/registry.js   (plain
 *      scripts, so index.html works when opened straight from disk as well as from the local server)
 *
 * Usage: node scripts/build-data.mjs [--src <dir>] [--strict] [--export <file.json>]
 * --export writes every researched company, bench included, with model values to a JSON file
 * (used by scripts/export_excel.py) and leaves the app's data files untouched.
 * Every record is validated. Problems are printed as errors (wrong or unusable data) or
 * warnings (suspicious data). With --strict any error stops the build before files are written.
 * A missing or empty source folder always stops the build, so good data is never overwritten
 * with nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { sponsorKey as registrySponsorKey, keyOf as registryKeyOf } from './registry-rules.mjs';

const require = createRequire(import.meta.url);
const RNPV = require('../js/rnpv.js');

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
    status: pick(c.status, ['independent', 'pending_acquisition', 'acquired_or_delisted'], 'independent', where, 'status'), statusNote: str(c.statusNote), profile,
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
const value = { asOf: null, universe: null, notes: [], firstPass: [], excluded: [] };
/** The second round's quick read of a first-pass company: three judges' 1 to 5 scores from the first-pass notes (not research). */
const triageOf = (t) => {
  if (!t || typeof t !== 'object') return null;
  const one = (x) => (x && isNum(x.score) ? { score: x.score, reason: str(x.reason) } : null);
  return { rank: isNum(t.rank) ? t.rank : null, picked: t.picked === true, assets: one(t.assets), discount: one(t.skeptic), staying: one(t.stayingPower), problems: (Array.isArray(t.artifacts) ? t.artifacts : []).map(str).filter(Boolean).slice(0, 4) };
};
const fpPath = path.join(src, 'value', 'firstpass.json');
if (fs.existsSync(fpPath)) {
  const fp = readJSON(fpPath) || {};
  value.asOf = str(fp.asOf) || null;
  value.universe = fp.universe || null;
  value.notes = [].concat(fp.notes || []).map(str).filter(Boolean);
  const seenFp = new Set();
  for (const r of [].concat(fp.companies || [])) {
    const T = str(r && r.ticker).toUpperCase(), where = `value/firstpass ${T}`;
    if (!T) continue;
    if (seenFp.has(T)) { warn(where, 'listed twice; first entry kept'); continue; }
    seenFp.add(T);
    if (r.exclude) { value.excluded.push({ ticker: T, name: str(r.name), reason: str(r.excludeReason) }); continue; }
    const price = isNum(r.price) && r.price > 0 ? r.price : null, mcap = isNum(r.marketCapUSDm) && r.marketCapUSDm > 0 ? r.marketCapUSDm : null;
    if (!price || !mcap) { warn(where, 'no price or market cap; left out'); continue; }
    const implied = mcap / price; // the share count the market cap implies
    const said = isNum(r.sharesDilutedM) && r.sharesDilutedM > 0 ? r.sharesDilutedM : isNum(r.sharesBasicM) && r.sharesBasicM > 0 ? r.sharesBasicM : null;
    const sharesOk = !!said && said / implied > 0.9 && said / implied < 1.35; // diluted can sit above basic; further off is a unit or ADR mix-up
    const shares = sharesOk ? said : implied;
    const cash = isNum(r.cashUSDm) && r.cashUSDm >= 0 ? r.cashUSDm : null, debt = isNum(r.debtUSDm) && r.debtUSDm >= 0 ? r.debtUSDm : 0;
    const flags = [];
    if (!sharesOk) flags.push('share count taken from the market cap');
    else if (Math.abs(said / implied - 1) > 0.1) flags.push(`share count ${Math.round((said / implied - 1) * 100)}% away from the market cap`);
    if (!(isNum(r.sharesDilutedM) && r.sharesDilutedM > 0)) flags.push('basic shares used (no diluted count found)');
    const assets = [].concat(r.assets || []).filter((a) => a && STAGES.includes(a.stage) && isNum(a.peakSalesUSDm) && a.peakSalesUSDm > 0 && isNum(a.launchYear) && isNum(a.netMarginPct)).slice(0, 4).map((a, i) => ({
      // An approved drug the analyst still marked down: the engine values Approved at 100%, so the discount is applied to peak sales below.
      cut: a.stage === 'Approved' && isNum(a.posApprovalPct) && a.posApprovalPct > 0 && a.posApprovalPct < 100 ? a.posApprovalPct / 100 : 1,
      id: `${slug(a.name) || 'drug'}-${i + 1}`, drug: str(a.name), indication: str(a.indication), stage: a.stage, modality: str(a.modality), peakSalesBasis: str(a.peakSalesBasis),
      peakSalesUSDm: a.peakSalesUSDm, currentAnnualSalesUSDm: isNum(a.currentAnnualSalesUSDm) && a.currentAnnualSalesUSDm > 0 ? a.currentAnnualSalesUSDm : 0,
      launchYear: a.launchYear, yearsToPeak: isNum(a.yearsToPeak) && a.yearsToPeak > 0 ? a.yearsToPeak : 6, loeYear: isNum(a.loeYear) && a.loeYear > 2020 ? a.loeYear : a.launchYear + 12,
      remainingDevCostUSDm: isNum(a.remainingDevCostUSDm) ? Math.max(0, a.remainingDevCostUSDm) : 0, milestonesUSDm: isNum(a.milestonesUSDm) ? Math.max(0, a.milestonesUSDm) : 0,
      econ: { type: a.netMarginPct <= 25 ? 'royalty' : 'own', netMarginPct: Math.max(0, Math.min(90, a.netMarginPct)) },
      pos: { approvalPct: Math.max(0, Math.min(100, isNum(a.posApprovalPct) ? a.posApprovalPct : 0)), nextCatalystPct: null },
    }));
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
    try { v = RNPV.valueCompany(co); } catch (e) { warn(where, `could not be valued: ${e.message}`); continue; }
    const drugs = assets.map((a) => {
      const x = (v.assets || []).find((y) => y.id === a.id) || {};
      return { drug: a.drug, indication: a.indication, stage: a.stage, peakSalesUSDm: a.peakSalesUSDm, approvalPct: a.stage === 'Approved' ? 100 : a.pos.approvalPct, rNPVUSDm: isNum(x.rNPV) ? Math.round(x.rNPV) : null, share: isNum(x.shareOfPipeline) ? x.shareOfPipeline : null, peakSalesBasis: a.peakSalesBasis };
    }).sort((a, b) => (b.rNPVUSDm ?? -1e9) - (a.rNPVUSDm ?? -1e9));
    value.firstPass.push({
      ticker: T, name: str(r.name), businessType: str(r.businessType), profile: co.profile, price, marketCapUSDm: Math.round(mcap),
      cashUSDm: cashShown, debtUSDm: debt, evUSDm: Math.round(mcap - (cashShown ?? 0) + debt), netCashPct: cashShown === null ? null : (cashShown - debt) / mcap,
      quarterlyBurnUSDm: isNum(r.quarterlyBurnUSDm) ? r.quarterlyBurnUSDm : null, balanceSheetDate: isISO(str(r.balanceSheetDate)) ? str(r.balanceSheetDate) : null,
      // no figure without a drug to value; equity cannot be worth less than nothing to shareholders
      perShare: assets.length && isNum(v.perShare) ? Math.max(0, v.perShare) : null, gap: assets.length && isNum(v.upside) ? Math.max(-1, v.upside) : null, pipelineUSDm: isNum(v.pipelineRNPV) ? Math.round(v.pipelineRNPV) : null, otherUSDm: co.valuation.otherAssetsUSDm,
      drugs, analystTargetUSD: isNum(r.analystTargetUSD) && r.analystTargetUSD > 0 ? r.analystTargetUSD : null,
      thesis: str(r.thesis), whyCheap: str(r.whyCheap), keyRisk: str(r.keyRisk), nextCatalyst: str(r.nextCatalyst), nextCatalystDate: isISO(str(r.nextCatalystDate)) ? str(r.nextCatalystDate) : null,
      confidence: pick(r.confidence, ['high', 'medium', 'low'], 'low', where, 'confidence'), unverified: str(r.unverified), flags,
      sources: cleanSources(r.sources).slice(0, 4), deep: published.has(T), triage: triageOf(r.triage),
    });
  }
  value.firstPass.sort((a, b) => (b.gap ?? -9) - (a.gap ?? -9));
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
const banner = '// Generated by scripts/build-data.mjs from data/src. Do not edit by hand.\n';
fs.writeFileSync(path.join(out, 'meta.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.meta = ${JSON.stringify(meta, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'value.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.value = ${JSON.stringify(value, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'companies.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.companies = ${JSON.stringify(companies, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'categories.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.categories = ${JSON.stringify(categories, null, 1)};\n`);
// The daily rNPV change log (scripts/rnpv-log.mjs writes data/src/rnpv-log.json): the last 120 days, for the Daily changes tab.
let changes = [];
try { changes = (JSON.parse(fs.readFileSync(path.join(src, 'rnpv-log.json'), 'utf8')).entries || []).slice(-120); } catch { /* no log yet: the tab says so */ }
fs.writeFileSync(path.join(out, 'judgment.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.judgment = ${JSON.stringify(judgment, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'changes.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.changes = ${JSON.stringify(changes, null, 1)};\n`);
fs.writeFileSync(path.join(out, 'mechanisms.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.mechanisms = ${JSON.stringify(mechanisms, null, 1)};\n`);
// one drug to a line, so a new scan changes only the lines of the drugs that changed
const { drugs: registryDrugs, ...registryHead } = registry;
fs.writeFileSync(path.join(out, 'registry.js'), `${banner}window.BT = window.BT || {};\nwindow.BT.registry = ${JSON.stringify(registryHead, null, 1).replace(/\n}$/, '')},\n "drugs": [${registryDrugs.length ? '\n' + registryDrugs.map((d) => '  ' + JSON.stringify(d)).join(',\n') + '\n ' : ''}]\n};\n`);
console.log(`\nBuilt ${meta.counts.companies} companies, ${meta.counts.assets} assets, ${meta.counts.categories} categories from ${src}${errors.length ? ' (with errors: see above)' : ''}`);
