#!/usr/bin/env node
/*
 * Registry scan: finds drugs in company-sponsored trials on ClinicalTrials.gov whose stated target, or whose kind of
 * medicine, the registry itself shows has not yet reached a Phase 3 trial, or has only just done so.
 *
 *   node scripts/registry-scan.mjs                 pull the registry, classify, look up histories, write data/src/registry.json
 *   node scripts/registry-scan.mjs --raw <dir>     classify saved registry pages instead of pulling (page-*.json, as --save-raw writes them)
 *   node scripts/registry-scan.mjs --offline       no network: needs --raw, and uses only the answers already in the cache. It works the
 *                                                  last scan out again under that scan's date, and lists nothing it cannot check
 *   --prune                                        also drop every cached answer this run did not use
 *   Then run: node scripts/build-data.mjs
 *
 * How it decides (all of it from the registry's own records; nothing is judged):
 *   1. Pull every active, company-sponsored Phase 1 to 3 trial of a drug, biological or genetic intervention.
 *   2. In each trial, the drug under test is an intervention given in an experimental arm that is not a placebo and not a
 *      background drug: one that four or more different sponsors give, or that two or more give and the registry lists
 *      among its indexed substances. Trials of the same drug are grouped by sponsor and name; the same code under two
 *      sponsors is one drug with partners.
 *   3. Read what the records say the drug acts on ("NAME, a KRAS G12D inhibitor"; "anti-CD19 CAR-T") and what kind of
 *      medicine it is, with the pattern rules in registry-rules.mjs.
 *   4. For each target read, ask the registry how many interventional trials of any sponsor name that target, when the
 *      first was posted, and how many are Phase 3 or 4. Where records give a name with its symbol ("monoacylglycerol
 *      lipase (MAGL)") the two are counted as one target. The same is asked for each kind of medicine.
 *   5. A drug is flagged when no Phase 3 or 4 trial names its target (or its kind of medicine), or the only ones that do
 *      are its own sponsor's, or there are at most two by anyone else.
 *   6. Each flagged drug is then looked up by name. One the registry shows is already marketed (a Phase 4 trial of it,
 *      or an expanded-access record marked approved for marketing) is dropped.
 *
 * Histories are kept in data/src/registry-cache.json and asked again after four weeks. Readings checked by hand and
 * found wrong are listed in data/src/registry-notes.json and left out. Only public registry data is requested; nothing
 * about this project is sent. Exits non-zero, writing nothing, if the registry cannot be read.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clean, keyOf, sponsorKey, codesIn, KINDS, partsOfTarget, variantsOf, familyOf, isSymbol, isGenericName } from './registry-rules.mjs';
import { buildPrograms, phaseLabel } from './registry-programs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const flag = (name) => args.includes(name);
const outPath = opt('--out') || path.join(root, 'data', 'src', 'registry.json');
const cachePath = opt('--cache') || path.join(root, 'data', 'src', 'registry-cache.json');
const notesPath = opt('--notes') || path.join(root, 'data', 'src', 'registry-notes.json');
const rawDir = opt('--raw'), saveRaw = opt('--save-raw'), offline = flag('--offline');
const prune = flag('--prune');
function readOr(file, what) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('Registry scan failed: ' + what + ' cannot be read (' + e.message + ')'); process.exit(1); }
}
/** The last result, if there is one: what the change log is measured against. */
const prev = fs.existsSync(outPath) ? readOr(outPath, 'the last result, ' + outPath + ',') : null;
// An offline run asks the registry nothing, so it is the last scan worked out again, under that scan's date unless a date is given.
const today = opt('--date') || (offline && prev && prev.asOf) || new Date().toISOString().slice(0, 10);
const RECHECK_DAYS = 28;
if (offline && !rawDir) { console.error('--offline needs --raw <dir>'); process.exit(1); }

const API = 'https://clinicaltrials.gov/api/v2';
const HEADERS = { 'User-Agent': 'registry-reader/1.0', Accept: 'application/json' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(pathname, params) {
  const url = API + pathname + (params ? '?' + new URLSearchParams(params) : '');
  let last = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(120000) });
      if (res.ok) return await res.json();
      last = 'the registry answered ' + res.status;
      if (res.status === 400 || res.status === 414) break;         // a malformed or over-long question will not improve by asking again
    } catch (e) { last = e.message; }
    await wait(2500 * (attempt + 1));
  }
  throw new Error(last);
}
/** Run a job for every item, three at a time: quick enough, and light on a public service. */
async function each(items, job, label) {
  let next = 0, done = 0;
  const worker = async () => {
    while (next < items.length) {
      await job(items[next++]);
      if (++done % 50 === 0) console.log('  ' + label + ': ' + done + ' of ' + items.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

// ---------- 1. the trials ----------
const ACTIVE = 'NOT_YET_RECRUITING|RECRUITING|ENROLLING_BY_INVITATION|ACTIVE_NOT_RECRUITING';
const SCOPE = 'AREA[StudyType]INTERVENTIONAL AND AREA[LeadSponsorClass]INDUSTRY AND AREA[InterventionType](DRUG OR BIOLOGICAL OR GENETIC OR COMBINATION_PRODUCT) AND AREA[Phase](EARLY_PHASE1 OR PHASE1 OR PHASE2 OR PHASE3)';
const FIELDS = ['NCTId', 'BriefTitle', 'OfficialTitle', 'OverallStatus', 'Phase', 'LeadSponsorName', 'LeadSponsorClass', 'CollaboratorName', 'CollaboratorClass', 'Condition', 'Keyword', 'BriefSummary', 'DetailedDescription',
  'InterventionType', 'InterventionName', 'InterventionDescription', 'InterventionOtherName', 'ArmGroupType', 'ArmGroupLabel', 'ArmGroupDescription', 'ArmGroupInterventionName', 'StartDate', 'PrimaryCompletionDate',
  'StudyFirstPostDate', 'LastUpdatePostDate', 'EnrollmentCount', 'InterventionMeshTerm', 'LocationCountry'].join(',');

async function pull() {
  const studies = [];
  let token = null, page = 0, total = null;
  for (;;) {
    const params = { 'filter.overallStatus': ACTIVE, 'filter.advanced': SCOPE, countTotal: 'true', pageSize: '1000', sort: 'StudyFirstPostDate:asc', fields: FIELDS };
    if (token) params.pageToken = token;
    const body = await get('/studies', params);
    if (total == null && typeof body.totalCount === 'number') total = body.totalCount;
    page += 1;
    studies.push(...(body.studies || []));
    if (saveRaw) { fs.mkdirSync(saveRaw, { recursive: true }); fs.writeFileSync(path.join(saveRaw, 'page-' + String(page).padStart(2, '0') + '.json'), JSON.stringify(body.studies || [])); }
    console.log('  trials read: ' + studies.length + ' of ' + total);
    token = body.nextPageToken;
    if (!token) break;
    await wait(600);
  }
  if (total != null && studies.length < total * 0.995) throw new Error('only ' + studies.length + ' of ' + total + ' trials arrived');
  if (total != null && studies.length !== total) console.log('  note: ' + studies.length + ' trials arrived; ' + total + ' were counted when the pull began (the registry changed meanwhile)');
  return studies;
}

// ---------- 4. histories ----------
const AREAS = ['BriefTitle', 'OfficialTitle', 'BriefSummary', 'DetailedDescription', 'InterventionName', 'InterventionDescription', 'InterventionOtherName', 'Keyword', 'ArmGroupDescription'];
const NAMED = ['InterventionName', 'InterventionOtherName'];
const ANY_TRIAL = 'AREA[StudyType]INTERVENTIONAL';
const LATE = 'AREA[StudyType]INTERVENTIONAL AND AREA[Phase](PHASE3 OR PHASE4)';
const MARKETED = 'AREA[Phase]PHASE4 OR (AREA[StudyType]EXPANDED_ACCESS AND AREA[OverallStatus]APPROVED_FOR_MARKETING)';
const LATE_LISTED = 25;         // how many Phase 3 or 4 trials are read in full for one target
const LATE_ENOUGH = LATE_LISTED + 2;   // with more than this, more than two are by others whoever the listed ones belong to: the list is not needed
/**
 * The registry's own search over the parts of a record that describe the trial and its drugs (not the entry criteria).
 * A symbol such as CDH17 is matched as written: left to itself the search widens a symbol to its whole family. A
 * spelled-out name such as "aurora kinase" is left to the search's own matching.
 */
const ask = (phrases, areas, asWritten) => phrases.map((x) => areas.map((a) => 'AREA[' + a + ']' + ((asWritten == null ? isSymbol(x) : asWritten) ? 'EXPANSION[Term]' : '') + '"' + x.replace(/"/g, '') + '"').join(' OR ')).join(' OR ');
const postedOf = (s) => (((s.protocolSection || {}).statusModule || {}).studyFirstPostDateStruct || {}).date || '';

async function count(term, filter) {
  const all = await get('/studies', { 'query.term': term, 'filter.advanced': filter, countTotal: 'true', pageSize: '1', sort: 'StudyFirstPostDate:asc', fields: 'NCTId,StudyFirstPostDate' });
  await wait(220);
  if (typeof all.totalCount !== 'number') throw new Error('the registry gave no count');       // not to be taken for a count of nought
  return { n: all.totalCount, first: all.studies && all.studies[0] ? postedOf(all.studies[0]) : '' };
}
/** How many trials name it, when the first was posted, and which Phase 3 or 4 trials do (the first 25, with sponsor and drugs). */
async function history(phrases, asWritten) {
  const term = ask(phrases, AREAS, asWritten);
  const out = { ...(await count(term, ANY_TRIAL)), late: 0, lateTrials: [] };
  if (!out.n) return out;
  const late = await get('/studies', { 'query.term': term, 'filter.advanced': LATE, countTotal: 'true', pageSize: String(LATE_LISTED), sort: 'StudyFirstPostDate:asc', fields: 'NCTId,LeadSponsorName,StudyFirstPostDate,InterventionName,InterventionOtherName' });
  await wait(220);
  if (typeof late.totalCount !== 'number') throw new Error('the registry gave no count');
  out.late = late.totalCount;
  out.lateTrials = out.late > LATE_ENOUGH ? [] : (late.studies || []).map((s) => {
    const p = s.protocolSection || {};
    const iv = ((p.armsInterventionsModule || {}).interventions || []).flatMap((i) => [i.name, ...(i.otherNames || [])]).map(keyOf).filter((k) => k.length >= 4);
    return { nct: (p.identificationModule || {}).nctId, sponsor: clean(((p.sponsorCollaboratorsModule || {}).leadSponsor || {}).name), posted: postedOf(s), drugs: [...new Set(iv)].slice(0, 12) };
  });
  return out;
}
/** The drug itself: how many trials give it under these names, since when, and whether the registry shows it marketed. */
async function drugHistory(names) {
  const term = ask(names, NAMED, true);
  const out = { ...(await count(term, ANY_TRIAL)), marketed: 0 };
  if (out.n) out.marketed = (await count(term, MARKETED)).n;
  return out;
}

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const J = JSON.stringify;
const lines = (o) => '{\n' + Object.keys(o).sort().map((k) => ' ' + J(k) + ': ' + J(o[k])).join(',\n') + '\n}';
/** One history per line, in a fixed order, so a later scan changes only the lines that moved. */
function saveCache(cache) {
  for (const part of [cache.targets, cache.kinds]) for (const e of Object.values(part)) if (e.late > LATE_ENOUGH) e.lateTrials = [];
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, '{"targets": ' + lines(cache.targets) + ',\n"kinds": ' + lines(cache.kinds) + ',\n"drugs": ' + lines(cache.drugs) + '}\n');
}

// ---------- 5. the test ----------
/** new: no Phase 3 or 4 trial names it. own: only this drug's sponsors have one. few: at most two by anyone else. */
function standing(h, program) {
  if (!h || !h.n) return { tier: '', others: 0 };
  const mine = new Set([...program.sponsors, ...program.partners].map(sponsorKey));
  const names = new Set(program.aliases.map(keyOf));
  const others = h.lateTrials.filter((t) => !mine.has(sponsorKey(t.sponsor)) && !t.drugs.some((d) => names.has(d))).length + Math.max(0, h.late - h.lateTrials.length);
  let tier = h.late === 0 ? 'new' : others === 0 ? 'own' : others <= 2 ? 'few' : '';
  if (tier === 'new' && program.phase >= 2.5) tier = 'own';              // its own Phase 3 record does not name the target, but it is there
  return { tier, others };
}
/**
 * How new: 50 where no Phase 3 trial names it, 45 where only its own sponsor has one, 30 where at most two others do; plus up to 20 for a
 * first trial in the last three years (10 for six) and up to 10 where few trials name it. The two additions are for names the registry can
 * count reliably: a symbol such as KIF18A. A name known only spelled out ("matrix metalloproteinase-12") is worded too many ways for its
 * count or its first date to mean much, so it gets neither.
 */
function points(h, tier) {
  if (!tier) return 0;
  const base = tier === 'new' ? 50 : tier === 'own' ? 45 : 30;
  if (h.phrases && !h.phrases.some((x) => !/\s/.test(x) && isSymbol(x))) return base;
  const days = h.first ? daysBetween(h.first, today) : NaN;         // from the day the first trial naming it was posted to the day of the scan
  const years = Number.isFinite(days) ? days / 365.25 : 99;
  return base + (years <= 3 ? 20 : years <= 6 ? 10 : 0) + (h.n <= 5 ? 10 : h.n <= 15 ? 5 : 0);
}
/** A name specific enough to look a drug up by: a company code, or a one- or two-word drug name. */
const specific = (x) => { const t = clean(x); return t.length >= 4 && !isGenericName(t) && ((codesIn(t).length > 0 && t.split(/\s+/).length <= 3) || /^[A-Za-z][a-z]{5,}(?: [a-z]{5,})?$/.test(t)); };

// ---------- run ----------
async function main() {
  let dataTimestamp = '';
  let studies;
  if (rawDir) {
    studies = fs.readdirSync(rawDir).filter((f) => /^page-\d+\.json$/.test(f)).sort().flatMap((f) => JSON.parse(fs.readFileSync(path.join(rawDir, f), 'utf8')));
    console.log('Read ' + studies.length + ' saved trials from ' + rawDir);
  } else {
    console.log('Pulling active company-sponsored Phase 1 to 3 drug trials from ClinicalTrials.gov');
    studies = await pull();
  }
  if (!offline) { try { dataTimestamp = (await get('/version')).dataTimestamp || ''; } catch (e) { /* the date of the registry's data is a nicety */ } }
  if (studies.length < 1000) throw new Error('only ' + studies.length + ' trials: the pull looks incomplete');

  const notes = fs.existsSync(notesPath) ? JSON.parse(fs.readFileSync(notesPath, 'utf8')) : {};
  const namesIn = (x) => (Array.isArray(x) ? x : Object.keys(x || {}));          // a list of names, or names with the reason for each
  const notTarget = new Set(namesIn(notes.notTargets).map(keyOf)), notDrug = new Set(namesIn(notes.notDrugs).map(keyOf));

  const { programs: allPrograms, stats, pairs } = buildPrograms(studies);
  const programs = allPrograms.filter((g) => !notDrug.has(keyOf(g.name)) && !g.codes.some((c) => notDrug.has(keyOf(c))) && !g.aliases.some((a) => notDrug.has(keyOf(a))));
  for (const g of programs) {
    if (!g.target) continue;
    g.parts = partsOfTarget(g.target.text);
    if (!g.parts.length || notTarget.has(keyOf(g.target.text)) || g.parts.some((x) => notTarget.has(keyOf(x)))) { g.target = null; g.parts = []; }
  }
  console.log('Drugs under test: ' + programs.length + ' (' + programs.filter((g) => g.target).length + ' with a stated target)');

  // every target named, by its parts ("PD-1/VEGF" is two), each with the family it is a form of
  const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};
  cache.targets = cache.targets || {}; cache.kinds = cache.kinds || {}; cache.drugs = cache.drugs || {};
  const spellings = new Map();        // key -> Set of ways it is written
  const want = (text) => { const k = keyOf(text); if (!spellings.has(k)) spellings.set(k, new Set()); variantsOf(text).forEach((v) => spellings.get(k).add(v)); return k; };
  for (const g of programs) for (const part of g.parts || []) { want(part); familyOf(part).forEach(want); }

  // names the records themselves give for one target are counted together: "monoacylglycerol lipase (MAGL)"
  const parent = new Map();
  const find = (k) => { while (parent.has(k)) k = parent.get(k); return k; };
  const join = (a, b) => {
    const x = find(a), y = find(b);
    if (x === y) return;
    const [root, child] = y.length < x.length || (y.length === x.length && y < x) ? [y, x] : [x, y];      // the shorter name, usually the symbol, stands for the group
    parent.set(child, root);
  };
  let joined = 0;
  for (const pair of pairs) {
    const a = keyOf(pair.symbol), b = keyOf(pair.long);
    if (a === b || notTarget.has(a) || notTarget.has(b)) continue;
    const known = spellings.has(a) + spellings.has(b);
    if (!known || (known === 1 && pair.trials < 2)) continue;         // one record's aside is not enough to tie a name to a target nobody else spells out
    want(pair.symbol); want(pair.long); join(a, b); joined++;
  }
  for (const same of notes.sameTarget || []) { same.forEach(want); for (let i = 1; i < same.length; i++) join(keyOf(same[0]), keyOf(same[i])); }
  const members = new Map();
  for (const k of spellings.keys()) { const r = find(k); if (!members.has(r)) members.set(r, []); members.get(r).push(k); }
  // symbols first: they are what most records use, and a question to the registry has room for only so many
  const phrasesOf = (r) => [...new Set(members.get(r).flatMap((k) => [...spellings.get(k)]))].sort((a, b) => isSymbol(b) - isSymbol(a) || a.length - b.length || (a < b ? -1 : 1)).slice(0, 6);
  const H = (text) => cache.targets[find(keyOf(text))];

  const same = (a, b) => [...a].sort().join('|') === [...b].sort().join('|');
  const stale = (e, phrases) => !e || !e.checked || daysBetween(e.checked, today) > RECHECK_DAYS || (phrases != null && !same(e.phrases || [], phrases));
  const todo = [...members.keys()].filter((r) => stale(cache.targets[r], phrasesOf(r)));
  const kindsTodo = KINDS.filter((k) => k[3].length && stale(cache.kinds[k[0]], k[3]));
  console.log('Targets named: ' + members.size + ' (' + joined + ' names tied to a symbol by the records themselves)');
  if (offline) console.log('Offline: using the histories in the cache as they are; ' + todo.filter((r) => !cache.targets[r]).length + ' targets have none and will not be flagged');
  else {
    console.log('Asking the registry for the history of ' + todo.length + ' targets and ' + kindsTodo.length + ' kinds of medicine');
    let n = 0, shortened = 0;
    await each(todo, async (r) => {
      let phrases = phrasesOf(r), h;
      try { h = await history(phrases, null); } catch (e) {
        if (phrases.length <= 3) throw e;
        phrases = phrases.slice(0, 3);       // a question too long for the registry: ask with fewer names. The names asked are the ones recorded, so the next scan tries the full question again
        h = await history(phrases, null);
        shortened++;
      }
      cache.targets[r] = { phrases, ...h, checked: today };
      if (++n % 50 === 0) saveCache(cache);
    }, 'targets');
    if (shortened) console.log('  ' + shortened + ' targets were asked about under fewer names than the records use, because the full question failed');
    for (const k of kindsTodo) cache.kinds[k[0]] = { phrases: k[3], ...(await history(k[3], false)), checked: today };
    saveCache(cache);
  }

  // how many drugs in active trials name each target
  const peers = new Map();
  for (const g of programs) for (const part of g.parts || []) { const r = find(keyOf(part)); peers.set(r, (peers.get(r) || 0) + 1); }

  const kindLabel = Object.fromEntries(KINDS.map((k) => [k[0], k[1]]));
  const idOf = (g) => sponsorKey(g.sponsor).replace(/\s+/g, '-') + ':' + keyOf(g.codes[0] || g.name);
  let flagged = [];
  const counts = { trials: studies.length, drugs: programs.length, withTarget: 0, targets: members.size, flagged: 0, newTarget: 0, newKind: 0, noHistory: 0, marketed: 0 };
  const taken = new Set();
  for (const g of programs) {
    let t = null;
    if (g.target) {
      counts.withTarget++;
      // the newest part decides: a two-target drug with one new target is a new-target drug
      for (const part of g.parts) {
        const h = H(part);
        if (!h) { counts.noHistory++; continue; }
        const s = standing(h, g);
        for (const family of familyOf(part)) { const fh = H(family); if (fh && fh.n && !standing(fh, g).tier) s.tier = ''; }   // one form of a target whose family is already in Phase 3 with others
        const p = points(h, s.tier);
        if (!t || p > t.points) t = { part, h, ...s, points: p };
      }
      if (t && g.parts.some((part) => { const h = H(part); return h && h.n === 0; })) t = null;   // a part the registry cannot find at all: the reading is not to be trusted
    }
    const kh = g.kind ? cache.kinds[g.kind] : null;
    const ks = kh ? standing(kh, g) : { tier: '', others: 0 };
    const kp = kh ? points(kh, ks.tier) : 0;
    const tp = t && t.points > 0 ? t.points - (g.target.strength <= 2 ? 5 : 0) : 0;      // a target that is not listed takes nothing off the points for the kind of medicine
    // why a target that was read does not count: the registry's search does not find a part of it, or Phase 3 trials by others name it or its family
    const why = g.target && !(tp > 0) ? (g.parts.some((part) => { const h = H(part); return !h || h.n === 0; }) ? 'unfound' : 'late') : '';
    if (!(tp > 0) && !(kp > 0)) continue;
    const score = Math.min(100, Math.max(tp, kp) + Math.round(Math.min(tp, kp) / 4));
    const lead = g.trials[0];
    const conds = [...new Set(g.trials.flatMap((x) => x.conds))].slice(0, 3);
    const countries = new Set(g.trials.flatMap((x) => x.countries));
    let id = idOf(g);
    while (taken.has(id)) id += '-2';
    taken.add(id);
    const shown = (text) => [...(spellings.get(keyOf(text)) || [])].filter((x) => keyOf(x) === keyOf(text)).sort((a, b) => (b.match(/[A-Z]/g) || []).length - (a.match(/[A-Z]/g) || []).length)[0] || text;
    const said = g.target ? { text: g.parts.length === 1 && !/[A-Z]/.test(g.target.text) ? shown(g.target.text) : g.target.text, action: g.target.action, strength: g.target.strength, quote: g.target.quote.slice(0, 300), nct: g.target.nct } : null;
    flagged.push({
      id, name: g.name, aliases: g.aliases.filter((a) => keyOf(a) !== keyOf(g.name)).slice(0, 4), sponsor: g.sponsor, sponsors: g.sponsors.slice(1, 4), partners: g.partners.slice(0, 4),
      kind: g.kind, kindLabel: kindLabel[g.kind] || '',
      target: said && tp > 0 ? { ...said, part: t.part, also: t.h.phrases.filter((x) => keyOf(x) !== keyOf(t.part)).slice(0, 3), tier: t.tier, n: t.h.n, first: t.h.first, late: t.h.late, others: t.others, peers: (peers.get(find(keyOf(t.part))) || 1) - 1 }
        : (said ? { ...said, tier: '', why } : null),
      kindNew: kp > 0 ? { tier: ks.tier, n: kh.n, first: kh.first, late: kh.late, others: ks.others } : null,
      fih: g.fih, claim: g.claim, score,
      phase: g.phase, phaseLabel: phaseLabel(g.phase), nTrials: g.trials.length, conds, countries: countries.size, us: countries.has('United States'),
      firstPosted: g.firstPosted, updated: g.trials.map((x) => x.updated).filter(Boolean).sort().pop() || '',
      trials: g.trials.slice(0, 5).map((x) => ({ nct: x.nct, phase: phaseLabel(x.phase), status: x.status, posted: x.posted, pcd: x.pcd, enroll: x.enroll })), title: lead.title.slice(0, 200),
      lookup: [...new Set([g.name, ...g.codes, ...g.aliases.flatMap((a) => [a, ...a.split(/[()\[\]\/,;]/)])].map(clean).filter(specific))].slice(0, 4),
    });
  }

  // 6. the drug itself: one the registry shows is already marketed is not a new mechanism under test
  const drugTodo = flagged.filter((d) => d.lookup.length && stale(cache.drugs[d.id], d.lookup));
  if (!offline && drugTodo.length) {
    console.log('Looking up ' + drugTodo.length + ' flagged drugs by name');
    let n = 0;
    await each(drugTodo, async (d) => {
      cache.drugs[d.id] = { phrases: d.lookup, ...(await drugHistory(d.lookup)), checked: today };
      if (++n % 50 === 0) saveCache(cache);
    }, 'drugs');
    saveCache(cache);
  }
  const usedDrugs = new Set(flagged.filter((d) => d.lookup.length).map((d) => d.id));
  let unasked = 0;
  flagged = flagged.filter((d) => {
    const e = d.lookup.length ? cache.drugs[d.id] : null;
    const missing = d.lookup.length > 0 && !e;        // only an offline run leaves a drug unasked about: it is not listed until the registry has been asked
    delete d.lookup;
    d.record = e && e.n ? { n: e.n, first: e.first } : null;
    if (missing) { unasked++; return false; }
    if (e && e.marketed > 0) { counts.marketed++; return false; }
    return true;
  });
  if (unasked) console.log('Offline: ' + unasked + (unasked === 1 ? ' drug has' : ' drugs have') + ' no answer in the cache on whether ' + (unasked === 1 ? 'it is' : 'they are') + ' marketed, and ' + (unasked === 1 ? 'is' : 'are') + ' not listed');
  // the cache keeps what a scan can still use: an answer this run did not need goes once it is stale, or at once with --prune
  if (!offline) {
    const drop = (part, used) => { let n = 0; for (const k of Object.keys(part)) if (!used.has(k) && (prune || stale(part[k]))) { delete part[k]; n++; } return n; };
    const dropped = drop(cache.targets, new Set(members.keys())) + drop(cache.kinds, new Set(KINDS.map((k) => k[0]))) + drop(cache.drugs, usedDrugs);
    if (dropped) console.log('Dropped ' + dropped + ' cached answers no longer used');
    saveCache(cache);
  }
  for (const d of flagged) { if (d.target && d.target.tier) counts.newTarget++; if (d.kindNew) counts.newKind++; }
  flagged.sort((a, b) => b.score - a.score || b.phase - a.phase || (a.firstPosted < b.firstPosted ? 1 : -1) || (a.id < b.id ? -1 : 1));
  counts.flagged = flagged.length;

  // what changed since the last scan
  let events = prev && Array.isArray(prev.events) ? prev.events : [];
  const scans = prev && Array.isArray(prev.scans) ? prev.scans.filter((d) => d !== today) : [];
  const since = new Map((prev && Array.isArray(prev.drugs) ? prev.drugs : []).map((d) => [d.id, d.since]));
  if (prev && Array.isArray(prev.drugs) && prev.asOf !== today) {
    const before = new Map(prev.drugs.map((d) => [d.id, d]));
    const now = new Set(flagged.map((d) => d.id));
    const gone = new Map(prev.drugs.filter((d) => !now.has(d.id)).map((d) => [d.id, d]));
    // A drug can come back under another id (a new lead sponsor, a newly registered name). It is the same drug if it shares a trial with
    // one that has gone and the scan reads the same target for both, or, where neither is listed for a target, the same kind of medicine.
    const goneByTrial = new Map();
    for (const d of gone.values()) for (const t of d.trials || []) { if (!goneByTrial.has(t.nct)) goneByTrial.set(t.nct, []); goneByTrial.get(t.nct).push(d); }
    const reading = (d) => (d.target && d.target.tier ? 't:' + find(keyOf(d.target.part || d.target.text)) : 'k:' + (d.kind || ''));
    const fresh = [];
    for (const d of flagged) {
      let o = before.get(d.id);
      if (!o) {
        o = d.trials.flatMap((t) => goneByTrial.get(t.nct) || []).find((x) => gone.has(x.id) && reading(x) === reading(d));
        if (o) { gone.delete(o.id); since.set(d.id, o.since); }
      }
      if (!o) fresh.push({ date: today, id: d.id, name: d.name, sponsor: d.sponsor, kind: 'added', detail: d.phaseLabel });
      else if (d.phase > o.phase) fresh.push({ date: today, id: d.id, name: d.name, sponsor: d.sponsor, kind: 'phase', detail: o.phaseLabel + ' to ' + d.phaseLabel });
    }
    // A drug that has gone from the list is either still in the trials read, so something else changed, or its trials are no longer among them.
    const nctOf = (s) => ((s.protocolSection || {}).identificationModule || {}).nctId;
    const pulled = new Set(studies.map(nctOf));
    const away = new Set([...gone.values()].filter((d) => !(d.trials || []).some((t) => pulled.has(t.nct))));
    const statusOf = new Map();
    if (!offline) {
      const ids = [...new Set([...away].flatMap((d) => (d.trials || []).map((t) => t.nct)))].filter((x) => /^NCT\d{8}$/.test(x));
      for (let i = 0; i < ids.length; i += 100) {
        const body = await get('/studies', { 'filter.ids': ids.slice(i, i + 100).join('|'), pageSize: '100', fields: 'NCTId,OverallStatus' });
        for (const s of body.studies || []) statusOf.set(nctOf(s), ((s.protocolSection || {}).statusModule || {}).overallStatus || '');
        await wait(300);
      }
    }
    const activeNow = new Set(ACTIVE.split('|'));
    for (const d of gone.values()) {
      if (!away.has(d)) fresh.push({ date: today, id: d.id, name: d.name, sponsor: d.sponsor, kind: 'known', detail: 'still in active trials; its target or kind of medicine now has Phase 3 trials by others, the drug is now marketed, or its reading was corrected' });
      else {
        const st = [...new Set((d.trials || []).map((t) => statusOf.get(t.nct)).filter(Boolean))];
        const words = st.map((x) => x.toLowerCase().replace(/_/g, ' ')).join(', ');
        fresh.push({ date: today, id: d.id, name: d.name, sponsor: d.sponsor, kind: 'left',
          detail: !st.length ? 'its trials are no longer among those read' : st.some((x) => activeNow.has(x)) ? 'its trials no longer match the scan (phase, sponsor or type changed); status now ' + words : 'trials now ' + words });
      }
    }
    events = [...fresh, ...events].slice(0, 600);
    console.log('Since ' + prev.asOf + ': ' + fresh.filter((e) => e.kind === 'added').length + ' added, ' + fresh.filter((e) => e.kind === 'phase').length + ' moved up a phase, ' + fresh.filter((e) => e.kind === 'left' || e.kind === 'known').length + ' left');
  }
  for (const d of flagged) d.since = since.get(d.id) || today;

  const kinds = {};
  for (const k of KINDS) if (cache.kinds[k[0]]) kinds[k[0]] = { label: k[1], n: cache.kinds[k[0]].n, first: cache.kinds[k[0]].first, late: cache.kinds[k[0]].late };
  const head = {
    asOf: today, registryData: dataTimestamp ? dataTimestamp.slice(0, 10) : (prev && prev.registryData) || '', scans: [...scans, today].slice(-60),
    scope: 'Active, company-sponsored Phase 1 to 3 trials of a drug, biological or genetic intervention', counts: { ...counts, ...stats }, kinds,
  };
  // one drug and one event per line, so the difference between two scans reads as the drugs that changed
  const list = (rows) => (rows.length ? '[\n' + rows.map((x) => ' ' + J(x)).join(',\n') + '\n]' : '[]');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, '{\n' + Object.keys(head).map((k) => J(k) + ': ' + J(head[k])).join(',\n') + ',\n"drugs": ' + list(flagged) + ',\n"events": ' + list(events) + '\n}\n');
  console.log('Listed ' + flagged.length + ' drugs (' + counts.newTarget + ' for their target, ' + counts.newKind + ' for their kind of medicine; ' + counts.marketed + ' already-marketed drugs left out). Wrote ' + path.relative(process.cwd(), outPath));
}

main().catch((e) => { console.error('Registry scan failed: ' + e.message); process.exit(1); });
