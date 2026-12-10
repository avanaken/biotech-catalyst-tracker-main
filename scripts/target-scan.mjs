#!/usr/bin/env node
/**
 * Target evidence: for every tracked drug that is not yet approved, what human genetics says about its target in its
 * disease, whether a medicine on the same target is already approved, and which other drugs act on the same target.
 * It also lists drugs at other companies whose target has genetic support in the disease they are being tried in.
 *
 *   node scripts/target-scan.mjs                   look everything up and write data/src/targets.json
 *   node scripts/target-scan.mjs --raw <dir>       use registry pages saved earlier (page-*.json, as --save-raw writes them) instead of pulling
 *   node scripts/target-scan.mjs --save-raw <dir>  keep the registry pages that were pulled
 *   node scripts/target-scan.mjs --no-registry     leave the registry out: other drugs then come from Open Targets and the tracker only
 *   node scripts/target-scan.mjs --refresh         ask Open Targets again for everything (answers are otherwise reused for four weeks)
 *   node scripts/target-scan.mjs --names           also list the target names in trial records that could not be matched to one gene,
 *                                                  and every drug tied to a gene through its description, with the words it was read from
 *
 * Sources, both public and without a key: the Open Targets Platform (genetic evidence, drugs by target) and ClinicalTrials.gov
 * (active company trials, read with the same rules as registry-scan.mjs). It sends gene symbols, disease names and drug names,
 * and nothing about this project.
 *
 * Kept by hand: data/src/targets-map.json. `drugs` says for each tracked drug which gene's product it acts on, in what way, and
 * for which disease; a drug without an entry is left out. `names` says which gene a target name in a trial record stands for where
 * the gene database is silent or offers several ("CD20", "PD-1", "GLP-1"); null there means "not one gene".
 * `ties` ties a well-known drug in company trials to its gene where its records say nothing a rule can read, and takes off a reading
 * known to be wrong; `alsoApproved` adds approved medicines that Open Targets does not tie to the gene.
 * data/src/targets-cache.json holds the answers so that a later run asks only what is stale; it is not kept in git.
 *
 * How the genetics level is worked out is in README.md under "Target evidence". In short: Open Targets' direct evidence for the
 * gene and the disease (or one of its forms), from population studies and rare-disease genetics; 0.6 or more is strong,
 * 0.3 or more is supported, and evidence only on the next broader disease is shown apart.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrograms, phaseLabel } from './registry-programs.mjs';
import { agentName, clean, keyOf, partsOfTarget, sponsorKey } from './registry-rules.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const src = path.join(root, 'data', 'src');
const mapPath = opt('--map') || path.join(src, 'targets-map.json'), outPath = opt('--out') || path.join(src, 'targets.json'), cachePath = opt('--cache') || path.join(src, 'targets-cache.json');
const rawDir = opt('--raw'), saveRaw = opt('--save-raw'), noRegistry = flag('--no-registry'), refresh = flag('--refresh'), listNames = flag('--names');
const today = new Date().toISOString().slice(0, 10);
const RECHECK_DAYS = 28;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const readJSON = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (fallback !== undefined) return fallback; throw new Error(path.basename(f) + ' could not be read: ' + e.message); } };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- the two services ----------
const OT = 'https://api.platform.opentargets.org/api/v4/graphql';
async function ot(query, variables) {
  let last = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(OT, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'target-reader/1.0' }, body: JSON.stringify({ query, variables: variables || {} }), signal: AbortSignal.timeout(120000) });
      const text = await res.text();
      if (res.ok) {
        const body = JSON.parse(text);
        if (!body.errors) return body.data;
        last = 'Open Targets: ' + JSON.stringify(body.errors).slice(0, 300);
      } else {
        last = 'Open Targets answered ' + res.status + ' ' + text.slice(0, 200);
        if (res.status === 400) break;                  // a malformed question will not improve by asking again
      }
    } catch (e) { last = e.message; }
    await wait(1500 * (attempt + 1));
  }
  throw new Error(last);
}
const CT = 'https://clinicaltrials.gov/api/v2';
async function ct(pathname, params) {
  const url = CT + pathname + (params ? '?' + new URLSearchParams(params) : '');
  let last = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'registry-reader/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(120000) });
      if (res.ok) return await res.json();
      last = 'the registry answered ' + res.status;
      if (res.status === 400 || res.status === 414) break;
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
      if (++done % 100 === 0 && label) console.log('  ' + label + ': ' + done + ' of ' + items.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}
const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

// ---------- the registry: the same pull as registry-scan.mjs (kept in step with it by hand) ----------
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
    const body = await ct('/studies', params);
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
  return studies;
}

// ---------- what counts as evidence ----------
const GERM = { gwas_credible_sets: 'population studies (GWAS)', gene_burden: 'rare-variant burden studies', eva: 'ClinVar', genomics_england: 'Genomics England PanelApp', gene2phenotype: 'Gene2Phenotype',
  orphanet: 'Orphanet', clingen: 'ClinGen', uniprot_literature: 'UniProt (literature)', uniprot_variants: 'UniProt (variants)' };
const RARE = ['eva', 'genomics_england', 'gene2phenotype', 'orphanet', 'clingen', 'uniprot_literature', 'uniprot_variants'];   // rare-disease genetics: the gene causes or strongly alters the disease
const SOM = { cancer_gene_census: 'Cancer Gene Census', intogen: 'IntOGen', eva_somatic: 'ClinVar (somatic)' };
const CANCER_SRC = ['cancer_gene_census', 'intogen'];      // the sources that say a gene is a known cancer gene in a tumour
const STRONG = 0.6, SUPPORTED = 0.3, WEAK = 0.05;
const CROWDED = 6;          // with this many approved medicines on a target, one more result on it says little (the page uses the same figure)
const BROAD = 400;            // a disease term with more forms than this is too wide for a gene-by-disease check ("cancer", "neoplasm")
const STAGE = [[/APPROV/, 5], [/PHASE_?4|PHASE IV/, 4.5], [/PHASE_?2_?3/, 2.5], [/PHASE_?3/, 3], [/PHASE_?1_?2/, 1.5], [/PHASE_?2/, 2], [/EARLY/, 0.5], [/PHASE_?1/, 1], [/PRECLIN/, 0.2]];
const stageRank = (s) => { const t = String(s || '').toUpperCase(); for (const [re, r] of STAGE) if (re.test(t)) return r; return 0; };
const stageLabel = (r) => (r >= 4.5 ? 'Approved' : r >= 3 ? 'Phase 3' : r >= 2.5 ? 'Phase 2/3' : r >= 2 ? 'Phase 2' : r >= 1.5 ? 'Phase 1/2' : r >= 0.5 ? 'Phase 1' : r > 0 ? 'Preclinical' : 'Stage not given');
const DOWN = /INHIBITOR|ANTAGONIST|BLOCKER|NEGATIVE|INVERSE AGONIST|DEGRADER|DISRUPTING|PROTEOLYTIC|SEQUESTERING/, UP = /AGONIST|ACTIVATOR|POSITIVE|OPENER|STABILISER|EXOGENOUS|SUBSTITUTE/;
const dirOfAction = (a) => { const t = String(a || '').toUpperCase(); return DOWN.test(t) ? 'down' : UP.test(t) ? 'up' : '?'; };
const dirOfAct = (a) => (a === 'block' || a === 'lower' ? 'down' : a === 'activate' || a === 'replace' ? 'up' : '?');
// The kind of medicine Open Targets gives a drug, as a short key in `known` (t): the page's Newness ranking asks whether a medicine of the same broad
// kind is already approved on the target. Open Targets does not tell a bispecific from another antibody, nor a peptide from a protein; "Unknown" is left out.
const DRUG_TYPE = { 'Small molecule': 'sm', Antibody: 'ab', 'Antibody drug conjugate': 'adc', Protein: 'pr', Enzyme: 'pr', Oligonucleotide: 'ol', Gene: 'ge', Cell: 'ce', Oligosaccharide: 'os', 'Vaccine component': 'va' };
const title = (s) => String(s || '').toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (m, a, b) => a + b.toUpperCase());
// Kinds of medicine (registry-rules.mjs) that use their target as an address on the cell: genetics of the target says nothing about them.
// a drug's name can say it is a conjugate or a cell therapy where the registry's reading of its kind does not
const ADDRESS_NAME = /dxd\b|\s[a-z]*(?:tecan|dotin|tansine|tesirine|ozogamicin)\b|autoleucel|\bcar[- ]?(?:t|nk)\b|\btcr\b|\btil\b|\b(?:177lu|225ac|lutetium|actinium)/i;
const isAddress = (p) => ADDRESS.has(p.kind) || ADDRESS_NAME.test(p.name || '');
const ADDRESS = new Set(['invivo-car', 'car-nk', 'tcr-t', 'til', 'car-t', 'alpha-rlt', 'rlt', 'adc', 'bs-adc', 'dual-adc', 'pdc', 'dac', 'isac', 'tce', 'tce-tri', 'neo-vaccine', 'vaccine', 'oncolytic', 'masked']);
// A gene's name beside one of these words, in a drug's own description, is taken as what the drug acts on.
const CUE_BEFORE = /(?:anti-|against|binds?|binding to|targets?|targeting|targeted|inhibit\w*|block\w*|antagoni\w*|agonist (?:of|for)|activat\w*|directed (?:at|to|against|toward)|specific (?:for|to)|neutrali[sz]\w*|degrad\w*|silenc\w*|encod\w*|knock\w*)[^.;]{0,70}$/i;
const CUE_AFTER = /^[^.;,]{0,22}(?:inhibitor|antagonist|agonist|antibod|mAb\b|blocker|degrader|targeting|targeted|directed|specific|siRNA|antisense|modulator|CAR\b|activator|binder)/i;
const GREEK = { α: 'A', β: 'B', γ: 'G', δ: 'D', ε: 'E', ζ: 'Z', θ: 'T', κ: 'K', λ: 'L', μ: 'M' };

async function main() {
  const map = readJSON(mapPath);
  const cache = refresh ? {} : readJSON(cachePath, {});
  for (const k of ['names', 'dzNames', 'dzSyn', 'dz', 'targets', 'drugTerms', 'drugInfo', 'drugInd']) cache[k] = cache[k] || {};
  delete cache.symbols; delete cache.drugNames;       // from an earlier form of this cache
  const saveCache = () => fs.writeFileSync(cachePath, JSON.stringify(cache));
  const stale = (e) => !e || !e.asked || daysBetween(e.asked, today) > RECHECK_DAYS;

  // ---------- 1. the tracker's drugs ----------
  const companies = fs.readdirSync(path.join(src, 'companies')).filter((f) => f.endsWith('.json')).sort().map((f) => readJSON(path.join(src, 'companies', f)));
  const assets = [];
  for (const c of companies) for (const a of c.assets || []) assets.push({ id: c.ticker + ':' + a.id, ticker: c.ticker, company: c.name, asset: a.id, drug: a.drug, brand: a.brand, codes: a.codes, stage: a.stage, approved: a.stage === 'Approved' });
  const namesOf = (a) => [a.drug, a.brand, ...String(a.codes || '').split(/[;,/]|\bformerly\b|\band\b/)].map((x) => keyOf(String(x || '').replace(/\(.*?\)/g, ' '))).filter((k) => k.length >= 4 && !/^none/.test(k));
  const mapped = map.drugs || {};
  const unknown = Object.keys(mapped).filter((id) => !assets.some((a) => a.id === id));
  if (unknown.length) console.log('  note: ' + unknown.length + ' entries in targets-map.json name a drug that is no longer on the tracker and are ignored (' + unknown.slice(0, 3).join(', ') + (unknown.length > 3 ? ', ...' : '') + ')');
  const todo = assets.filter((a) => !a.approved);
  const wanted = todo.filter((a) => mapped[a.id]);
  console.log('Tracked drugs not yet approved: ' + todo.length + ' (' + wanted.length + ' with an entry in targets-map.json)');

  // ---------- 2. names into genes, names into diseases ----------
  /** Every human gene that goes by each name, as Open Targets lists them. */
  async function askNames(terms) {
    const need = [...new Set(terms.map((t) => String(t || '').trim()).filter((t) => t.length >= 2))].filter((t) => !(t.toUpperCase() in cache.names));
    for (const part of chunks(need, 40)) {
      const d = await ot('query($q: [String!]!) { mapIds(queryTerms: $q, entityNames: ["target"]) { mappings { term hits { id name } } } }', { q: part });
      const got = {};
      for (const m of d.mapIds.mappings) got[String(m.term).toUpperCase()] = [...new Map((m.hits || []).map((h) => [h.id, { ens: h.id, s: h.name }])).values()].slice(0, 8);   // the service can list one gene twice
      for (const t of part) cache.names[t.toUpperCase()] = got[t.toUpperCase()] || [];
    }
    if (need.length) saveCache();
  }
  const hitsOf = (t) => [...new Map((cache.names[String(t || '').trim().toUpperCase()] || []).map((h) => [h.ens, h])).values()];
  /** A gene by its approved symbol, and nothing looser: for the hand-kept file. */
  const bySymbol = (s) => hitsOf(s).find((h) => h.s.toUpperCase() === String(s).trim().toUpperCase()) || null;
  // the forms a target name takes in a trial record: as written, with Greek letters spelled, without hyphens and spaces, and without a named mutation
  const variantsOf = (text) => {
    const t = clean(text), g = t.replace(/[α-ω]/g, (c) => GREEK[c] || c);
    const mut = g.match(/^([A-Za-z][A-Za-z0-9-]{1,9}?)[ -]?[A-Z]\d{2,4}[A-Z*]?(?:\(ON\))?$/);
    return [...new Set([t, g, g.replace(/[\s-]+/g, ''), mut ? mut[1] : ''].filter((x) => x && x.length >= 2))];
  };
  const hand = new Map(Object.entries(map.names || {}).map(([k, v]) => [keyOf(k), v]));
  /** The one gene a target name in a trial record stands for, or null. The hand-kept names come first; then a name that is itself an approved
   *  symbol; then a name only one gene goes by. A name several genes go by is left unmatched until the hand-kept list settles it. */
  function geneOf(text) {
    const k = keyOf(text);
    if (hand.has(k)) return hand.get(k) ? bySymbol(hand.get(k)) : null;
    const forms = variantsOf(text);
    for (const v of forms) { const exact = bySymbol(v); if (exact) return exact; }
    for (const v of forms) { const h = hitsOf(v); if (h.length === 1) return h[0]; }
    return null;
  }
  /** A disease by name. `loose` is for a condition as a trial record words it: stage and severity words are dropped first, and the closest name is
   *  accepted when no disease has exactly this one and most of the words agree. */
  const QUALIFIERS = /\b(?:relapsed|refractory|recurrent|advanced|metastatic|unresectable|locally|moderate|severe|moderately|severely|mild|active|chronic|acute|adults?|pediatric|paediatric|children|patients?|participants?|subjects?|with|in|or|and|to|newly diagnosed|previously (?:un)?treated|treatment[- ]resistant|treatment[- ]naive|early|late|stage [ivx0-9]+[abc]?|high[- ]risk|low[- ]risk|r\/r)\b/gi;
  async function disease(name, loose) {
    const k = loose ? norm(String(name).replace(/\(.*?\)/g, ' ').replace(/,\s*[A-Z]{2,6}\b/g, ' ').replace(QUALIFIERS, ' ')) : norm(name);
    if (!k || k.length < 4) return null;
    const exactIn = (list) => (list || []).find((h) => norm(h.name) === k);
    // The search can rank a disease's own name below longer names that contain it ("multiple sclerosis"), so a full page is read;
    // an answer kept from when only six were read is asked again unless it already holds the exact name.
    if (!(k in cache.dzNames) || (cache.dzNames[k].length === 6 && !exactIn(cache.dzNames[k]))) {
      const d = await ot('query($q: String!) { search(queryString: $q, entityNames: ["disease"], page: {index: 0, size: 25}) { hits { id name } } }', { q: loose ? k : name });
      cache.dzNames[k] = (d.search.hits || []).map((h) => ({ id: h.id, name: h.name }));
    }
    const hits = cache.dzNames[k] || [];
    const exact = exactIn(hits);
    if (exact) return { id: exact.id, name: exact.name };
    if (!loose) return null;
    // a condition worded as one of the disease's other names ("thyroid eye disease" for Graves ophthalmopathy); a name for something wider does not count
    if (!(k in cache.dzSyn)) {
      const d = await ot('query($q: String!) { search(queryString: $q, entityNames: ["disease"], page: {index: 0, size: 10}) { hits { id name object { ... on Disease { synonyms { relation terms } } } } } }', { q: k });
      const hit = (d.search.hits || []).find((h) => (((h.object || {}).synonyms) || []).some((s) => s.relation !== 'hasBroadSynonym' && (s.terms || []).some((x) => norm(x) === k)));
      cache.dzSyn[k] = hit ? { id: hit.id, name: hit.name } : 0;
    }
    if (cache.dzSyn[k]) return { id: cache.dzSyn[k].id, name: cache.dzSyn[k].name };
    if (!hits.length) return null;
    const a = new Set(k.split(' ')), b = new Set(norm(hits[0].name).split(' '));
    const both = [...a].filter((x) => b.has(x)).length;
    return both / Math.max(a.size, b.size) >= 0.6 ? { id: hits[0].id, name: hits[0].name, approx: true } : null;
  }
  async function diseaseDetails(ids) {
    const need = [...new Set(ids)].filter((id) => id && !cache.dz[id]);
    for (const part of chunks(need, 20)) {
      const d = await ot('query($ids: [String!]!) { diseases(efoIds: $ids) { id name isTherapeuticArea descendants parents { id name isTherapeuticArea descendants } therapeuticAreas { name } } }', { ids: part });
      for (const x of d.diseases || []) {
        cache.dz[x.id] = { name: x.name, ta: !!x.isTherapeuticArea, n: (x.descendants || []).length, desc: (x.descendants || []).length <= 3000 ? x.descendants : null,
          parents: (x.parents || []).filter((p) => !p.isTherapeuticArea && (p.descendants || []).length <= BROAD).map((p) => ({ id: p.id, name: p.name })), areas: (x.therapeuticAreas || []).map((t) => t.name) };
      }
      saveCache();
    }
  }

  // ---------- 3. one gene: its direct evidence by disease, the names it goes by, and the drugs known to act on it ----------
  const ROW = 'fragment R on AssociatedDisease { disease { id name } datatypeScores { id score } datasourceScores { id score } }';
  const TQ = 'query($id: String!, $pg: Pagination!) { target(ensemblId: $id) { id approvedSymbol approvedName symbolSynonyms { label } ' +
    'g: associatedDiseases(enableIndirect: false, orderByScore: "genetic_association desc", page: $pg) { rows { ...R } } ' +
    'l: associatedDiseases(enableIndirect: false, orderByScore: "genetic_literature desc", page: {index: 0, size: 150}) { rows { ...R } } ' +
    's: associatedDiseases(enableIndirect: false, orderByScore: "somatic_mutation desc", page: {index: 0, size: 200}) { rows { ...R } } ' +
    'drugAndClinicalCandidates { count rows { maxClinicalStage drug { id name drugType maximumClinicalStage parentMolecule { id name } mechanismsOfAction { rows { actionType targets { approvedSymbol } } } } diseases { disease { name } } } } } } ' + ROW;
  const GQ = 'query($id: String!, $pg: Pagination!) { target(ensemblId: $id) { g: associatedDiseases(enableIndirect: false, orderByScore: "genetic_association desc", page: $pg) { rows { ...R } } } } ' + ROW;
  const rowOf = (r) => {
    const dt = Object.fromEntries((r.datatypeScores || []).map((x) => [x.id, x.score])), ds = (r.datasourceScores || []).filter((x) => x.score >= WEAK && (GERM[x.id] || SOM[x.id])).map((x) => x.id);
    const two = (v) => Math.round((v || 0) * 100) / 100;
    return { id: r.disease.id, name: r.disease.name, g: two(Math.max(dt.genetic_association || 0, dt.genetic_literature || 0)), s: two(dt.somatic_mutation), src: ds };
  };
  async function target(ens) {
    if (!stale(cache.targets[ens]) && cache.targets[ens].v === 2) return;
    const d = await ot(TQ, { id: ens, pg: { index: 0, size: 400 } });
    const t = d.target;
    if (!t) { cache.targets[ens] = { asked: today, v: 2, missing: true, syn: [], rows: [], drugs: [] }; return; }
    const rows = new Map();
    const add = (list) => { for (const r of list || []) { const x = rowOf(r); if (x.g >= WEAK || x.s >= WEAK) rows.set(x.id, x); } };
    add(t.g.rows); add(t.l.rows); add(t.s.rows);
    let page = t.g.rows || [];
    for (let i = 1; page.length === 400 && rowOf(page[page.length - 1]).g >= WEAK && i < 6; i++) {        // a gene with more than 400 genetic associations
      page = (await ot(GQ, { id: ens, pg: { index: i, size: 400 } })).target.g.rows || [];
      add(page);
    }
    // the drugs: one entry per substance (salts and forms are folded into their parent), with the furthest stage on this gene
    const drugs = new Map();
    for (const r of (t.drugAndClinicalCandidates || {}).rows || []) {
      if (!r.drug) continue;
      const parent = r.drug.parentMolecule || r.drug, key = parent.id;
      const mech = ((r.drug.mechanismsOfAction || {}).rows || []);
      const mine = mech.filter((m) => (m.targets || []).some((x) => x.approvedSymbol === t.approvedSymbol));
      const dirs = [...new Set(mine.map((m) => dirOfAction(m.actionType)))];
      const e = drugs.get(key) || { id: key, name: title(parent.name), names: [], type: r.drug.drugType, stage: 0, nT: 0, dir: '?', dz: [] };
      e.names.push(keyOf(r.drug.name)); if (parent !== r.drug) e.names.push(keyOf(parent.name));
      e.stage = Math.max(e.stage, stageRank(r.maxClinicalStage), stageRank(r.drug.maximumClinicalStage));
      e.nT = Math.max(e.nT, new Set(mech.flatMap((m) => (m.targets || []).map((x) => x.approvedSymbol))).size);
      if (dirs.length === 1 && dirs[0] !== '?') e.dir = dirs[0];
      for (const z of r.diseases || []) if (z.disease && e.dz.length < 3 && !e.dz.includes(z.disease.name)) e.dz.push(z.disease.name);
      drugs.set(key, e);
    }
    cache.targets[ens] = { asked: today, v: 2, s: t.approvedSymbol, name: t.approvedName, syn: [...new Set((t.symbolSynonyms || []).map((x) => x.label))].slice(0, 30), rows: [...rows.values()], drugs: [...drugs.values()].map((e) => ({ ...e, names: [...new Set(e.names)] })) };
  }

  /** What genetics says about one gene in one disease: the disease itself and its forms first, then the next broader disease. */
  function evidence(ens, D, wide) {
    const t = cache.targets[ens];
    if (!t || t.missing) return { level: 'na', why: 'gene' };
    const info = cache.dz[D.id];
    if (!info) return { level: 'na', why: 'disease' };
    if (info.ta || info.n > BROAD) return { level: 'na', why: 'broad' };
    const same = new Set([D.id, ...(info.desc || [])]);
    const wider = new Map(info.parents.map((p) => [p.id, p.name]));
    for (const w of wide || []) if (w.id !== D.id && cache.dz[w.id] && !cache.dz[w.id].ta && cache.dz[w.id].n <= BROAD) wider.set(w.id, w.name);
    let best = null, up = null, som = null;
    for (const r of t.rows) {
      if (same.has(r.id)) {
        if (r.g >= WEAK && (!best || r.g > best.g)) best = r;
        if (r.s >= SUPPORTED && r.src.some((x) => CANCER_SRC.includes(x)) && (!som || r.s > som.s)) som = r;      // ClinVar's somatic entries alone do not make a cancer gene: they cover mosaic forms of inherited diseases too
      } else if (wider.has(r.id) && r.g >= WEAK && (!up || r.g > up.g)) up = r;
    }
    const srcOf = (r) => r.src.filter((x) => GERM[x]);
    const out = { level: 'none' };
    if (best && best.g >= SUPPORTED) Object.assign(out, { level: best.g >= STRONG ? 'strong' : 'supported', score: best.g, on: best.name, where: best.id === D.id ? 'same' : 'subtype', src: srcOf(best) });
    else if (up && up.g >= SUPPORTED) Object.assign(out, { level: 'broader', score: up.g, on: up.name, where: 'broader', src: srcOf(up) });
    else if (best || up) { const r = best && up ? (best.g >= up.g ? best : up) : best || up; Object.assign(out, { level: 'weak', score: r.g, on: r.name, where: r === best ? (r.id === D.id ? 'same' : 'subtype') : 'broader', src: srcOf(r) }); }
    if (out.src) out.rare = out.src.some((x) => RARE.includes(x));
    if (som) out.somatic = { score: som.s, on: som.name, src: som.src.filter((x) => SOM[x]) };
    return out;
  }
  const RANK = { strong: 5, supported: 4, broader: 3, weak: 2, none: 1, na: 0 };

  // ---------- run: the tracker's own drugs ----------
  await askNames([...wanted.flatMap((a) => (mapped[a.id].targets || []).map((t) => t.s)), ...[].concat(map.alsoApproved || [], map.ties || []).map((x) => x && x.gene).filter(Boolean)]);
  for (const a of wanted) {
    const m = mapped[a.id];
    a.dz = m.disease ? await disease(m.disease) : null;
    a.wide = [];
    for (const w of [].concat(m.broader || [])) { const d = await disease(w); if (d) a.wide.push(d); }
    a.targets = [];
    for (const t of m.targets || []) { const r = bySymbol(t.s); if (r) a.targets.push({ s: r.s, ens: r.ens, role: t.role, act: t.act, dir: dirOfAct(t.act) }); else console.log('  note: ' + a.id + ' names ' + t.s + ', which is not an approved gene symbol: left out'); }
  }
  saveCache();
  await diseaseDetails(wanted.flatMap((a) => [a.dz && a.dz.id, ...a.wide.map((w) => w.id)]));
  const lead = (t) => t.role === 'driver' || t.role === 'antigen';
  const mine = new Map();                 // genes a tracked drug that is not yet approved acts on
  for (const a of wanted) for (const t of a.targets) if (lead(t)) mine.set(t.ens, t.s);

  // (d) by hand: a well-known drug whose records say nothing a rule can read is tied to its gene, and a reading known to be wrong is taken off
  function applyHand() {
    const byProg = new Map();
    for (const p of programs) for (const k of p.keys) if (!byProg.has(k)) byProg.set(k, p);
    for (const x of [].concat(map.ties || [])) {
      const r = x && bySymbol(x.gene);
      if (!r) continue;
      for (const n of [].concat(x.names || [])) {
        const p = byProg.get(keyOf(n));
        if (!p) continue;
        if (x.not) p.genes.delete(r.ens);
        else p.genes.set(r.ens, { s: r.s, how: 'hand', dir: x.dir === 'up' || x.dir === 'down' ? x.dir : '?' });
      }
    }
  }

  // ---------- the registry: one record per drug, with every gene it can be tied to ----------
  let programs = [], registryDate = '', studies = [];
  const unmatched = new Map();
  if (!noRegistry) {
    if (rawDir) { studies = fs.readdirSync(rawDir).filter((f) => /^page-\d+\.json$/.test(f)).sort().flatMap((f) => readJSON(path.join(rawDir, f))); console.log('Read ' + studies.length + ' saved trials from ' + rawDir); }
    else { console.log('Pulling active company-sponsored Phase 1 to 3 drug trials from ClinicalTrials.gov'); studies = await pull(); }
    if (studies.length < 1000) throw new Error('only ' + studies.length + ' trials: the pull looks incomplete');
    registryDate = today;
    const sinceMonth = new Date(Date.parse(today) - 183 * 86400000).toISOString().slice(0, 7);
    const notes = readJSON(path.join(src, 'registry-notes.json'), {});
    const reasons = notes.notTargets && !Array.isArray(notes.notTargets) ? notes.notTargets : {};
    // registry-notes.json sets readings aside for two reasons. One set aside because a medicine on the target is already marketed is still a true target, and stays;
    // one set aside because the words are not the drug's target (a payload, an allergen, one ingredient of a mix) is left out here too.
    const wrong = new Set(Object.keys(reasons).filter((k) => /not (a|its) target|ingredient/i.test(String(reasons[k]))).map(keyOf));
    const marketed = new Set((Array.isArray(notes.notDrugs) ? notes.notDrugs : Object.keys(notes.notDrugs || {})).map(keyOf));   // drugs the notes say are approved by now
    for (const g of buildPrograms(studies).programs) {
      const upcoming = g.trials.filter((t) => t.phase >= 2 && t.pcd && t.pcd.slice(0, 7) >= sinceMonth).sort((x, y) => (x.pcd < y.pcd ? -1 : 1));      // still listed as active: a date in the last six months means the result is awaited
      const ahead = upcoming.find((t) => t.pcd.slice(0, 7) >= today.slice(0, 7)) || null;
      const stated = g.target && !wrong.has(keyOf(g.target.text)) ? { text: g.target.text, parts: partsOfTarget(g.target.text).filter((p) => !wrong.has(keyOf(p))), dir: g.target.action === 'block' || g.target.action === 'remove' ? 'down' : g.target.action === 'activate' ? 'up' : '?' } : null;
      programs.push({ name: g.name, terms: [...new Set([g.name, ...g.codes].map((x) => clean(x)).filter((x) => x.length >= 4))].slice(0, 3), keys: [...new Set([g.name, ...g.aliases, ...g.codes].map(keyOf).filter((k) => k.length >= 4))],
        sponsor: g.sponsor, partners: g.partners || [], phase: g.phase, kind: g.kind || '', marketed: marketed.has(keyOf(g.name)), stated, genes: new Map(), desc: [],
        conds: [...new Set(g.trials.flatMap((t) => t.conds || []))].slice(0, 4), nTrials: g.trials.length, next: ahead ? { nct: ahead.nct, pcd: ahead.pcd, phase: ahead.phase } : null, ups: upcoming.slice(0, 12).map((x) => ({ nct: x.nct, pcd: x.pcd, phase: x.phase, conds: (x.conds || []).slice(0, 3) })), nct: (g.trials.slice().sort((x, y) => y.phase - x.phase)[0] || {}).nct || '' });
    }
    console.log('Registry drugs: ' + programs.length + ' (' + programs.filter((p) => p.stated).length + ' with a stated target)');

    // (a) the target the record states, matched to a gene
    await askNames([...Object.values(map.names || {}).filter(Boolean), ...programs.flatMap((p) => (p.stated ? p.stated.parts.flatMap(variantsOf) : []))]);
    for (const p of programs) {
      if (!p.stated) continue;
      for (const part of p.stated.parts) {
        const r = geneOf(part);
        if (r) p.genes.set(r.ens, { s: r.s, how: 'stated', dir: p.stated.dir });
        else if (!hand.has(keyOf(part))) unmatched.set(part, (unmatched.get(part) || 0) + 1);
      }
    }
    console.log('  stated target matched to a gene: ' + programs.filter((p) => p.genes.size).length);

    // (b) Open Targets' own record of the drug, where it has one under the same name and gives a mechanism
    const terms = [...new Set(programs.flatMap((p) => p.terms))].filter((t) => !(t.toUpperCase() in cache.drugTerms));
    console.log('  drug names to look up at Open Targets: ' + terms.length);
    await each(chunks(terms, 40), async (part) => {
      const d = await ot('query($q: [String!]!) { mapIds(queryTerms: $q, entityNames: ["drug"]) { mappings { term hits { id } } } }', { q: part });
      const got = {};
      for (const m of d.mapIds.mappings) got[String(m.term).toUpperCase()] = (m.hits || []).slice(0, 3).map((h) => h.id);
      for (const t of part) cache.drugTerms[t.toUpperCase()] = got[t.toUpperCase()] || [];
    }, '');
    saveCache();
    const ids = [...new Set(programs.flatMap((p) => p.terms.flatMap((t) => cache.drugTerms[t.toUpperCase()] || [])))].filter((id) => !cache.drugInfo[id]);
    console.log('  drug records to read: ' + ids.length);
    await each(chunks(ids, 40), async (part) => {
      const d = await ot('query($ids: [String!]!) { drugs(chemblIds: $ids) { id name maximumClinicalStage synonyms { label } tradeNames { label } mechanismsOfAction { rows { actionType targets { id approvedSymbol } } } } }', { ids: part });
      for (const x of d.drugs || []) {
        const targets = new Map();
        for (const m of (x.mechanismsOfAction || {}).rows || []) for (const t of m.targets || []) targets.set(t.id, { ens: t.id, s: t.approvedSymbol, dir: dirOfAction(m.actionType) });
        cache.drugInfo[x.id] = { name: x.name, keys: [...new Set([x.name, ...(x.synonyms || []).map((s) => s.label), ...(x.tradeNames || []).map((s) => s.label)].map(keyOf).filter((k) => k.length >= 4))].slice(0, 40), stage: stageRank(x.maximumClinicalStage), targets: [...targets.values()] };
      }
      for (const id of part) if (!cache.drugInfo[id]) cache.drugInfo[id] = { name: '', keys: [], stage: 0, targets: [] };
    }, '');
    saveCache();
    for (const p of programs) {
      const mineKeys = new Set(p.keys);
      const rec = p.terms.flatMap((t) => cache.drugTerms[t.toUpperCase()] || []).map((id) => cache.drugInfo[id]).find((r) => r && r.keys.some((k) => mineKeys.has(k)));   // the same name, not a near one
      if (!rec) continue;
      p.otStage = rec.stage;
      if (rec.targets.length && rec.targets.length <= 4) for (const t of rec.targets) if (!p.genes.has(t.ens)) p.genes.set(t.ens, { s: t.s, how: 'ot', dir: t.dir });
    }
    applyHand();
    console.log('  tied or untied by hand (targets-map.json): ' + programs.filter((p) => [...p.genes.values()].some((g) => g.how === 'hand')).length + ' drugs tied');
    console.log('  drugs Open Targets knows by name: ' + programs.filter((p) => p.otStage != null).length + ' (' + programs.filter((p) => p.otStage >= 4.5).length + ' of them approved somewhere)');
  }

  // which registry drug is a tracked drug under another name, and which sponsor is a tracked company
  const byKey = new Map();
  for (const a of assets) for (const k of namesOf(a)) if (!byKey.has(k)) byKey.set(k, a);
  const hints = readJSON(path.join(src, 'registry-sponsors.json'), {});
  const sponsorOf = new Map();
  for (const c of companies) { const k = sponsorKey(c.name); if (k) sponsorOf.set(k, c.ticker); }
  for (const [ticker, names] of Object.entries(hints.also || {})) [].concat(names).forEach((n) => { const k = sponsorKey(n); if (k) sponsorOf.set(k, ticker); });
  for (const p of programs) {
    const a = p.keys.map((k) => byKey.get(k)).find(Boolean);
    p.tracked = a ? a.id : null;
    p.ticker = sponsorOf.get(sponsorKey(p.sponsor)) || null;      // the lead sponsor only: a collaborator on one combination trial does not make the drug theirs
  }

  // ---------- every gene that is needed, asked once ----------
  const genes = new Map(mine);
  for (const p of programs) if (!p.tracked) for (const [ens, g] of p.genes) genes.set(ens, g.s);
  const need = [...genes.keys()].filter((e) => stale(cache.targets[e]) || cache.targets[e].v !== 2);
  console.log('Genes: ' + genes.size + ' (' + mine.size + ' acted on by a tracked drug not yet approved); asking Open Targets about ' + need.length);
  let failed = 0, asked = 0;
  await each(need, async (ens) => { try { await target(ens); } catch (e) { failed++; if (failed <= 5) console.log('  ' + genes.get(ens) + ': ' + e.message.slice(0, 120)); } if (++asked % 60 === 0) saveCache(); }, 'genes');
  saveCache();
  if (failed > need.length * 0.1 && failed > 5) throw new Error(failed + ' genes could not be read: nothing written');

  // the diseases each approved medicine on a tracked drug's gene is approved in (Open Targets' indications at approval or Phase 4): the Newness
  // ranking's same-disease test. Trials in other diseases are not counted.
  const apprIds = [...new Set([...mine.keys()].flatMap((ens) => ((cache.targets[ens] || {}).drugs || []).filter((d) => d.stage >= 4.5).map((d) => d.id)))].filter((id) => stale(cache.drugInd[id]));
  console.log('Approved medicines whose approved diseases to read: ' + apprIds.length);
  await each(chunks(apprIds, 40), async (part) => {
    const d = await ot('query($ids: [String!]!) { drugs(chemblIds: $ids) { id indications { rows { maxClinicalStage disease { id name } } } } }', { ids: part });
    for (const x of d.drugs || []) cache.drugInd[x.id] = { asked: today, appr: [...new Map((((x.indications || {}).rows) || []).filter((r) => r.disease && stageRank(r.maxClinicalStage) >= 4.5).map((r) => [r.disease.id, [r.disease.id, r.disease.name]])).values()] };
    for (const id of part) if (!cache.drugInd[id]) cache.drugInd[id] = { asked: today, appr: [] };
  }, '');
  saveCache();
  const apprDz = (d) => (cache.drugInd[d.id] || {}).appr || [];

  // (c) for the genes of tracked drugs: a registry drug whose own description names the gene beside a word such as "inhibitor" or "targeting"
  if (programs.length) {
    const names = new Map();        // gene -> the names it may be recognised by
    for (const [ens, s] of mine) names.set(ens, [...new Set([s, ...((cache.targets[ens] || {}).syn || [])])].filter((x) => /^[A-Za-z0-9α-ω.\- ]+$/.test(x) && (x.length >= 3 || /^[A-Z][A-Z0-9]$/.test(x)) && /[A-Z0-9]/.test(x)));
    await askNames([...names.values()].flat().flatMap(variantsOf));
    const matchers = [];
    for (const [ens, list] of names) {
      const ok = list.filter((x) => { const r = geneOf(x); return r && r.ens === ens; });        // a name another gene also goes by is not used
      const pat = (x) => x.split(/[- ]|(?<=[A-Za-z])(?=\d)/).filter(Boolean).map(esc).join('[- ]?');
      const firm = ok.filter((x) => !/\d/.test(x)).map(pat), loose = ok.filter((x) => /\d/.test(x)).map(pat);   // a name with a digit in it may be written in any case
      matchers.push({ ens, s: mine.get(ens), firm: firm.length ? new RegExp('(?<![A-Za-z0-9])(?:' + firm.join('|') + ')(?![A-Za-z0-9])') : null, loose: loose.length ? new RegExp('(?<![A-Za-z0-9])(?:' + loose.join('|') + ')(?![A-Za-z0-9])', 'i') : null });
    }
    const progOf = new Map();
    for (const p of programs) for (const k of p.keys) if (!progOf.has(k)) progOf.set(k, p);
    for (const s of studies) {
      for (const iv of (((s.protocolSection || {}).armsInterventionsModule || {}).interventions) || []) {
        const p = progOf.get(keyOf(agentName(iv.name)));
        const text = clean(iv.description);
        if (!p || text.length < 12 || p.desc.length >= 6 || p.desc.includes(text)) continue;
        p.desc.push(text);
      }
    }
    // Only the opening sentence is read, and not at all when it speaks of a combination, an earlier treatment or another named medicine:
    // the rest of a description is often about the other drugs of the regimen.
    const opening = (full) => { const cut = full.slice(0, 260), m = /\.\s|;\s|\s\*\s/.exec(cut.slice(25)); return m ? cut.slice(0, 25 + m.index) : cut; };
    const ELSE = /combin|\bplus\b|followed by|sequential|\bprior\b|previous|after (?:treatment|progression|failure)|comparator|background|\bSOC\b|approved|marketed|commercial/i;
    const INN = /\b[A-Za-z]{4,}(?:mab|nib|limus|parib|ciclib|lisib|rasib|zomib|glutide|patide|mig)\b/g;
    let added = 0;
    for (const p of programs) {
      for (const full of p.desc) {
        const text = opening(full);
        if (ELSE.test(text)) continue;
        if ((text.match(INN) || []).some((w) => { const k = keyOf(w); return !p.keys.some((own) => own.includes(k) || k.includes(own)); })) continue;
        for (const m of matchers) {
          if (p.genes.has(m.ens)) continue;
          const hit = (m.firm && m.firm.exec(text)) || (m.loose && m.loose.exec(text));
          if (!hit) continue;
          const before = text.slice(Math.max(0, hit.index - 90), hit.index), after = text.slice(hit.index + hit[0].length, hit.index + hit[0].length + 60);
          if (/^-[A-Za-z0-9]{1,2}(?![A-Za-z0-9])/.test(after)) continue;          // "BAFF-R", "VEGF-C": the name of something else
          if (!CUE_BEFORE.test(before) && !CUE_AFTER.test(after)) continue;
          const cue = (before.slice(-48) + ' | ' + after.slice(0, 34)).toLowerCase();
          const up = /(?<!ant)agonist|activat|stimulat/.test(cue), down = /antagoni|inhibit|block|neutrali|degrad|sirna|antisense|silenc|knock/.test(cue);
          p.genes.set(m.ens, { s: m.s, how: 'described', dir: up && !down ? 'up' : down && !up ? 'down' : !up && /anti-|against/.test(cue) ? 'down' : '?', quote: text.slice(Math.max(0, hit.index - 70), hit.index + hit[0].length + 50) });
          added++;
        }
      }
    }
    applyHand();
    console.log('  drugs tied to a tracked drug\'s gene by their own description: ' + added);
    if (listNames) for (const p of programs) for (const g of p.genes.values()) if (g.how === 'described') console.log('    ~ ' + g.s + ' ' + g.dir + ' | ' + p.name.slice(0, 30) + ' (' + p.sponsor.slice(0, 22) + ') | ' + g.quote);
  }

  // ---------- 4. put it together ----------
  // approved medicines that Open Targets does not tie to the gene (an enzyme replacement has no gene in its record; a new approval is not yet in it)
  const extra = new Map();
  for (const x of [].concat(map.alsoApproved || [])) { const r = x && bySymbol(x.gene); if (r) extra.set(r.ens, (extra.get(r.ens) || []).concat([].concat(x.names || []).map((n) => ({ id: 'hand:' + n, name: n, stage: 5, nT: 1, dir: x.dir === 'up' || x.dir === 'down' ? x.dir : '?' })))); }
  const approvedOn = (ens, dir, antigen) => {
    const t = cache.targets[ens];
    if (!t || t.missing) return [];
    return [...t.drugs, ...(extra.get(ens) || [])].filter((d) => d.stage >= 4.5 && (antigen || dir === '?' || d.dir === '?' || d.dir === dir)).sort((x, y) => x.nT - y.nT || (x.name < y.name ? -1 : 1));
  };
  // The facts the page's Newness ranking needs, in full (`known` below is cut to eight drugs and two diseases each, for display).
  // Per gene: ap, the approved medicines by the way they act (d blocks or lowers, u activates or replaces, q not known), each with its type and
  // the diseases it is approved in; p3, other molecules at Phase 3 or Phase 2/3, by the same keys. Per tracked drug: sd, the approved
  // medicines acting on its gene its way that are tied to its own disease, one of its forms or the next broader disease, by the disease tree.
  const dirKey = (d) => (d === 'down' ? 'd' : d === 'up' ? 'u' : 'q');
  const familyOf = (a) => {
    const ids = new Set();
    for (const D of [a.dz, ...a.wide].filter(Boolean)) {
      ids.add(D.id);
      const i = cache.dz[D.id];
      if (i && !i.ta && i.n <= BROAD) { for (const x of i.desc || []) ids.add(x); for (const q of i.parents || []) ids.add(q.id); }
    }
    return ids;
  };
  function newnessOf(ens, trackedNames) {
    const t = cache.targets[ens], ap = {}, p3 = {};
    const all = [...t.drugs, ...(extra.get(ens) || [])].sort((x, y) => x.nT - y.nT || (x.name < y.name ? -1 : 1));
    for (const d of all) {
      const k = dirKey(d.dir);
      if (d.stage >= 4.5) (ap[k] = ap[k] || []).push({ n: d.name, t: DRUG_TYPE[d.type] || undefined, dz: apprDz(d).map((x) => x[1]) });
      else if (d.stage >= 2.5 && !(d.names || []).some((x) => trackedNames.has(x))) (p3[k] = p3[k] || []).push(d.name);
    }
    return { ap, p3 };
  }
  const drugsOut = [];
  for (const a of wanted) {
    const m = mapped[a.id];
    const drivers = a.targets.filter((t) => t.role === 'driver');
    const row = { id: a.id, ticker: a.ticker, asset: a.asset, targets: a.targets.map((t) => ({ s: t.s, role: t.role, act: t.act })), disease: a.dz ? a.dz.name : m.disease, diseaseId: a.dz ? a.dz.id : '', conf: m.conf || '', note: m.note || '' };
    if (m.nonhuman) row.genetics = { level: 'na', why: 'nonhuman' };
    else if (!a.targets.length) row.genetics = { level: 'na', why: 'unknown' };
    else if (!drivers.length) row.genetics = { level: 'na', why: 'antigen' };
    else if (!a.dz && !a.wide.length) row.genetics = { level: 'na', why: 'disease' };
    else {
      // a use the database has no name for is checked against the broader disease given for it, and can then be no better than "broader"
      const all = drivers.map((t) => {
        const e = a.dz ? evidence(t.ens, a.dz, a.wide) : evidence(t.ens, a.wide[0], a.wide.slice(1));
        if (!a.dz && e.level !== 'na' && e.level !== 'none') { if (e.level === 'strong' || e.level === 'supported') e.level = 'broader'; e.where = 'broader'; }
        return { gene: t.s, ...e };
      }).sort((x, y) => RANK[y.level] - RANK[x.level] || (y.score || 0) - (x.score || 0));
      row.genetics = all[0];
      if (all.length > 1) row.geneticsAlso = all.slice(1).map((x) => ({ gene: x.gene, level: x.level, score: x.score, on: x.on }));
    }
    const proof = a.targets.filter(lead).flatMap((t) => approvedOn(t.ens, t.dir, t.role === 'antigen'));
    row.approved = { n: new Set(proof.map((d) => d.id)).size, names: [...new Set(proof.map((d) => d.name))].slice(0, 3) };
    const fam = familyOf(a), sd = {};
    for (const t of a.targets.filter(lead)) {
      const hit = approvedOn(t.ens, t.dir, t.role === 'antigen').filter((d) => apprDz(d).some((x) => fam.has(x[0]))).map((d) => d.name);
      if (hit.length) sd[t.s] = [...new Set(hit)];
    }
    if (Object.keys(sd).length) row.sd = sd;
    drugsOut.push(row);
  }

  // the genes of tracked drugs: who else is on them
  const others = programs.filter((p) => !p.tracked && !(p.otStage >= 4.5) && !p.marketed);      // a drug already approved somewhere is listed from Open Targets' record, not as a trial drug
  const targetsOut = {};
  for (const [ens, s] of mine) {
    const t = cache.targets[ens];
    if (!t || t.missing) continue;
    const tracked = wanted.filter((a) => a.targets.some((x) => x.ens === ens && lead(x))).map((a) => a.id);
    const outside = others.filter((p) => p.genes.has(ens)).sort((x, y) => y.phase - x.phase || (x.name < y.name ? -1 : 1));
    const seen = new Set([...assets.filter((a) => tracked.includes(a.id)).flatMap(namesOf), ...programs.filter((p) => p.genes.has(ens)).flatMap((p) => p.keys)]);
    const known = t.drugs.filter((d) => d.stage >= 2 && !d.names.some((k) => seen.has(k))).sort((x, y) => y.stage - x.stage || x.nT - y.nT || (x.name < y.name ? -1 : 1));
    const top = t.rows.filter((r) => r.g >= SUPPORTED).sort((x, y) => y.g - x.g).slice(0, 4).map((r) => ({ name: r.name, score: r.g }));
    // k: how the other drug stands to the gene. a: it uses the protein as an address; d: it blocks or lowers it; u: it activates or replaces it; q: not known
    const klass = (p) => (isAddress(p) ? 'a' : p.genes.get(ens).dir === 'down' ? 'd' : p.genes.get(ens).dir === 'up' ? 'u' : 'q');
    targetsOut[s] = { name: t.name, tracked, genetic: top,
      outside: outside.slice(0, 15).map((p) => ({ name: p.name, sponsor: p.sponsor, ticker: p.ticker || undefined, phaseLabel: phaseLabel(p.phase), how: p.genes.get(ens).how, k: klass(p), conds: p.conds.slice(0, 2), next: p.next ? p.next.pcd : undefined, nct: p.nct })), nOutside: outside.length,
      known: known.slice(0, 8).map((d) => ({ name: d.name, stage: stageLabel(d.stage), t: DRUG_TYPE[d.type] || undefined, k:d.dir === 'down' ? 'd' : d.dir === 'up' ? 'u' : undefined, dz: d.dz.slice(0, 2), many: d.nT > 3 || undefined })), nKnown: known.length,
      ...newnessOf(ens, new Set(assets.filter((a) => tracked.includes(a.id)).flatMap(namesOf))) };
  }

  // results due elsewhere: a Phase 2 or later trial of another company's drug on a tracked drug's gene, by its primary completion date.
  // A result reads through to a tracked drug only when the two push the gene the same way (as far as is known), and a drug that merely uses the
  // protein as an address says nothing about one that works by changing what it does.
  const onGene = new Map();
  for (const a of wanted) for (const t of a.targets) if (lead(t)) { if (!onGene.has(t.ens)) onGene.set(t.ens, []); onGene.get(t.ens).push({ a, t }); }
  const agree = (x, y) => x === '?' || y === '?' || x === y;
  const horizon = new Date(Date.parse(today) + 730 * 86400000).toISOString().slice(0, 10);
  const dueRaw = [];
  for (const p of others) {
    const ups = p.ups.filter((x) => x.pcd <= horizon);
    if (!ups.length) continue;
    const pairs = [];
    for (const [ens, g] of p.genes) {
      if (!mine.has(ens) || !targetsOut[mine.get(ens)]) continue;
      for (const { a, t } of onGene.get(ens) || []) {
        if (p.ticker && p.ticker === a.ticker) continue;                  // the same company's drug, perhaps this one under another name: not a result elsewhere
        if (t.role === 'driver' && (isAddress(p) || !agree(g.dir, t.dir))) continue;
        pairs.push({ a, t, ens, g });
      }
    }
    if (pairs.length) dueRaw.push({ p, pairs, ups });
  }
  const resolved = new Map();             // a trial's condition, as worded -> the disease it was matched to

  // drugs at other companies: a gene with genetic support in the disease the drug is being tried in
  const leads = [];
  if (programs.length) {
    const rest = others.filter((p) => p.genes.size && !isAddress(p));
    const conds = [...new Set([...rest.flatMap((p) => p.conds), ...dueRaw.flatMap((x) => x.ups.flatMap((u) => u.conds))])];
    console.log('Conditions to match to a disease: ' + conds.length);
    await each(conds, async (c) => { try { await disease(c, true); } catch (e) { /* a condition the search cannot read is left out */ } }, 'conditions');
    saveCache();
    for (const c of conds) { const d = await disease(c, true).catch(() => null); if (d) resolved.set(c, d); }
    await diseaseDetails([...resolved.values()].map((d) => d.id));
    for (const p of rest) {
      let best = null;
      for (const c of p.conds) {
        const D = resolved.get(c);
        if (!D) continue;
        for (const [ens, g] of p.genes) {
          if (g.how === 'described') continue;
          const e = evidence(ens, D, null);
          if ((e.level === 'strong' || e.level === 'supported') && (!best || e.score > best.e.score)) best = { e, ens, g, D, c };
        }
      }
      if (!best) continue;
      const proven = approvedOn(best.ens, best.g.dir, false);
      const nx = (p.ups || []).find((u) => u.pcd.slice(0, 7) >= today.slice(0, 7) && (u.conds || []).includes(best.c)) || p.next;      // the next main result in that condition, else the drug's next
      leads.push({ name: p.name, sponsor: p.sponsor, ticker: p.ticker || undefined, said: best.g.how === 'stated' ? p.stated.text : undefined, how: best.g.how === 'hand' ? 'hand' : undefined, gene: best.g.s, cond: best.c, disease: best.D.name, approx: best.D.approx || undefined,
        level: best.e.level, score: best.e.score, on: best.e.on, src: best.e.src, rare: best.e.rare || undefined, phase: p.phase, phaseLabel: phaseLabel(p.phase), next: nx ? nx.pcd : undefined, nct: nx ? nx.nct : p.nct,
        approved: proven.length, approvedNames: proven.slice(0, 2).map((d) => d.name), tracked: (targetsOut[best.g.s] || { tracked: [] }).tracked.length || undefined });
    }
    leads.sort((x, y) => (x.approved ? 1 : 0) - (y.approved ? 1 : 0) || y.phase - x.phase || y.score - x.score || (x.name < y.name ? -1 : 1));
  }
  // a result is "in the same disease" when the trial's condition is the tracked drug's disease, a form of it, or the disease it is a form of
  const famOf = (id) => { const i = cache.dz[id]; return new Set(i && !i.ta && i.n <= BROAD ? [id, ...(i.desc || [])] : [id]); };
  const akin = (a, D) => (a.dz ? [a.dz] : a.wide).some((x) => x.id === D.id || famOf(x.id).has(D.id) || famOf(D.id).has(x.id));
  // One row for a drug's nearest trial, and one more for each later trial that is the first in the disease of some tracked drug.
  const due = [];
  const seenTrial = new Set();            // one row per trial and gene set: the registry can carry one drug under two names
  for (const { p, pairs, ups } of dueRaw) {
    const unp = [...new Set(pairs.filter((x) => !approvedOn(x.ens, x.t.dir, x.t.role === 'antigen').length).map((x) => x.a.id))];      // tracked drugs for which the shared gene has no approved medicine
    const apprBy = new Map();             // tracked drug -> approved medicines on the least crowded gene it shares with this drug
    for (const x of pairs) apprBy.set(x.a.id, Math.min(apprBy.has(x.a.id) ? apprBy.get(x.a.id) : Infinity, approvedOn(x.ens, x.t.dir, x.t.role === 'antigen').length));
    const few = [...apprBy].filter(([, n]) => n < CROWDED).map(([id]) => id);
    const covered = new Set();
    let rows = 0;
    const geneKey = [...new Set(pairs.map((x) => x.t.s))].sort().join(',');
    ups.forEach((u, i) => {
      if (seenTrial.has(u.nct + '|' + geneKey)) return;
      const Ds = u.conds.map((c) => resolved.get(c)).filter(Boolean);
      const same = [...new Set(pairs.filter((x) => Ds.some((D) => akin(x.a, D))).map((x) => x.a.id))];
      if (i > 0 && (rows >= 4 || !same.some((id) => !covered.has(id)))) return;
      same.forEach((id) => covered.add(id));
      seenTrial.add(u.nct + '|' + geneKey);
      rows++;
      due.push({ pcd: u.pcd, past: u.pcd.slice(0, 7) < today.slice(0, 7) || undefined, name: p.name, sponsor: p.sponsor, ticker: p.ticker || undefined, phaseLabel: phaseLabel(u.phase), late: u.phase >= 2.5 || undefined, genes: [...new Set(pairs.map((x) => x.t.s))],
        how: pairs.every((x) => x.g.how === 'described') ? 'described' : undefined, conds: (u.conds.length ? u.conds : p.conds).slice(0, 2), nct: u.nct,
        to: [...new Set(pairs.map((x) => x.a.id))], same: same.length ? same : undefined, unp: unp.length ? unp : undefined, few: few.length ? few : undefined });
    });
  }
  due.sort((x, y) => (x.pcd < y.pcd ? -1 : x.pcd > y.pcd ? 1 : x.name < y.name ? -1 : 1));
  if (listNames && unmatched.size) console.log('Target names in trial records not matched to one gene (' + unmatched.size + '):\n' + [...unmatched.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => '  ' + n + '  ' + k + '   [' + [...new Set(variantsOf(k).flatMap((v) => hitsOf(v).map((h) => h.s)))].join(', ') + ']').join('\n'));

  // ---------- 5. write ----------
  const meta = await ot('{ meta { dataVersion { year month } } }').then((d) => d.meta.dataVersion.year + '.' + d.meta.dataVersion.month).catch(() => '');
  const count = (lvl) => drugsOut.filter((d) => d.genetics.level === lvl).length;
  const tumour = drugsOut.filter((d) => d.genetics.somatic && d.genetics.level !== 'strong' && d.genetics.level !== 'supported').length;   // a known cancer gene in the drug's tumour, without inherited support
  const head = { asOf: today, openTargets: meta, registry: registryDate, sources: { ...GERM, ...SOM },
    counts: { drugs: drugsOut.length, strong: count('strong'), supported: count('supported'), broader: count('broader'), weak: count('weak'), none: count('none'), na: count('na'), tumour, genes: Object.keys(targetsOut).length,
      registryDrugs: programs.length, withGene: programs.filter((p) => p.genes.size).length, due: due.length, dueSame: due.filter((e) => e.same).length, dueTelling: due.filter((e) => e.unp || (e.same && e.same.some((id) => (e.few || []).includes(id)))).length, dueUnproven: due.filter((e) => e.unp).length, leads: leads.length, unproven: leads.filter((l) => !l.approved).length } };
  const J = JSON.stringify, list = (arr) => '[\n' + arr.map((x) => ' ' + J(x)).join(',\n') + '\n]';
  fs.writeFileSync(outPath, '{\n' + Object.keys(head).map((k) => J(k) + ': ' + J(head[k])).join(',\n') + ',\n"drugs": ' + list(drugsOut) + ',\n"targets": {\n' + Object.keys(targetsOut).sort().map((k) => ' ' + J(k) + ': ' + J(targetsOut[k])).join(',\n') + '\n},\n"due": ' + list(due) + ',\n"leads": ' + list(leads) + '\n}\n');
  console.log('Wrote ' + path.relative(root, outPath) + ': ' + J(head.counts));
}

main().catch((e) => { console.error('target-scan: ' + e.message); process.exit(1); });
