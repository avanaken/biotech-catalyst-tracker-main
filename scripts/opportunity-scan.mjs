#!/usr/bin/env node
// Read-only weekly research intake. Run with --offline for the saved registry backlog.
// --since YYYY-MM-DD --until YYYY-MM-DD (default last 7 days inclusive) --limit 30
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { agentsOf, aliasRe, clean, codesIn, keyOf, sponsorKey } from './registry-rules.mjs';

const src = new URL('../data/src/', import.meta.url);
const read = name => JSON.parse(fs.readFileSync(new URL(name, src), 'utf8'));
const files = dir => fs.readdirSync(new URL(dir, src)).filter(f => f.endsWith('.json') && !f.startsWith('_')).sort().map(f => read(dir + '/' + f));
const studyUrl = nct => 'https://clinicaltrials.gov/study/' + nct;
const calendarDay = d => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d);

function localData() {
  const models = [...files('companies'), ...files('candidates/quick')];
  const sponsors = read('registry-sponsors.json').also;
  const candidates = read('candidates/candidates.json').companies;
  const covered = files('opportunities').flat().map(row => {
    const model = models.find(c => c.ticker === row.ticker);
    const asset = model?.assets.find(a => a.id && a.id === row.assetId);
    const quick = candidates.find(c => c.ticker === row.ticker);
    const names = [row.drug, ...(row.aliases || []), ...codesIn(asset?.codes), ...codesIn(row.quickDrug && quick?.drug)];
    return { ...row, names };
  });
  return { registry: read('registry.json'), covered, models, sponsors };
}

function feeds(since, until) {
  const range = 'RANGE[' + since + ',' + until + ']';
  const filter = 'AREA[StudyType]INTERVENTIONAL AND AREA[LeadSponsorClass]INDUSTRY AND AREA[InterventionType](DRUG OR BIOLOGICAL OR GENETIC OR COMBINATION_PRODUCT)';
  const trials = 'https://clinicaltrials.gov/api/v2/studies?' + new URLSearchParams({
    'filter.advanced': filter + ' AND (AREA[StudyFirstPostDate]' + range + ' OR AREA[ResultsFirstPostDate]' + range + ')',
    fields: 'NCTId,BriefTitle,LeadSponsorName,StudyFirstPostDate,ResultsFirstPostDate,InterventionType,InterventionName,InterventionOtherName,ArmGroupType,ArmGroupInterventionName',
    countTotal: 'true', pageSize: '1000'
  });
  const papers = terms => 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?' + new URLSearchParams({
    query: 'SRC:MED AND FIRST_IDATE:[' + since + ' TO ' + until + '] AND (TITLE_ABS:patients OR TITLE_ABS:participants) AND NOT PUB_TYPE:review AND (' + terms + ')',
    format: 'json', pageSize: '250'
  });
  return [
    ['ClinicalTrials.gov', trials],
    ['Clinical papers', papers('(TITLE_ABS:"clinical trial" OR TITLE_ABS:"phase 1" OR TITLE_ABS:"phase 2" OR TITLE_ABS:randomized) AND (TITLE_ABS:"CAR T" OR TITLE_ABS:bispecific OR TITLE_ABS:trispecific OR TITLE_ABS:"RNA editing" OR TITLE_ABS:radioligand OR TITLE_ABS:"protein degrader" OR TITLE_ABS:"drug delivery")')],
    ['Dosing papers', papers('(TITLE_ABS:dosing OR TITLE_ABS:"dose selection" OR TITLE_ABS:"dose optimization") AND (TITLE_ABS:"artificial intelligence" OR TITLE_ABS:"machine learning" OR TITLE_ABS:"model informed" OR TITLE_ABS:"exposure response" OR TITLE_ABS:pharmacometrics)')]
  ];
}

function trialRow(study, since, until) {
  const { identificationModule: id, statusModule: dates, sponsorCollaboratorsModule: org } = study.protocolSection;
  const names = agentsOf(study).filter(a => a.experimental);
  const results = dates.resultsFirstPostDateStruct?.date;
  const posted = results >= since && results <= until;
  if (!/^NCT\d{8}$/.test(id.nctId)) throw Error('Invalid study identifier');
  return { signal: posted ? 'Results posted' : 'New trial', date: posted ? results : dates.studyFirstPostDateStruct?.date,
    drug: names[0]?.name, aliases: names[0]?.others, sponsor: org?.leadSponsor?.name, title: id.briefTitle, url: studyUrl(id.nctId) };
}

function paperRow(paper, signal) {
  if (!/^\d+$/.test(paper.id) || !paper.title) throw Error('Invalid PubMed record');
  return { signal, date: paper.firstIndexDate, title: clean(paper.title), url: 'https://pubmed.ncbi.nlm.nih.gov/' + paper.id + '/' };
}

// Compare interventions, never exclude a new drug just because its sponsor already has another program.
function prioritize(rows, { covered, models, sponsors }, limit) {
  const known = covered.flatMap(r => r.names.filter(Boolean).map(n => [new RegExp(aliasRe(n).source, 'i'), r]));
  const companies = new Map();
  for (const c of [...models, ...covered]) {
    for (const name of [c.name, c.company, ...(sponsors[c.ticker] || []), ...(c.sponsorAliases || [])]) {
      if (name) companies.set(sponsorKey(name), c.ticker);
    }
  }
  const rank = { 'Dosing papers': 4, 'Results posted': 3, 'Clinical papers': 2, 'New trial': 1, 'Registry backlog': 0 };
  const queue = [], updates = [], seen = new Set();
  rows.sort((a, b) => rank[b.signal] - rank[a.signal] || (b.score || 0) - (a.score || 0) ||
    (b.date || '').localeCompare(a.date || '') || a.url.localeCompare(b.url));
  for (const row of rows) {
    const names = [row.drug, ...(row.aliases || [])].filter(Boolean);
    const match = known.find(([re]) => re.test(names.length ? names.join(' / ') : row.title))?.[1];
    const keys = [row.url, ...names.map(keyOf).filter(k => k.length >= 4)];
    if (seen.has(row.url)) continue;
    seen.add(row.url);
    if (match) {
      if (row.signal !== 'Registry backlog') updates.push({ ...row, ticker: match.ticker, opportunity: match.id });
      continue;
    }
    if (keys.slice(1).some(k => seen.has(k))) continue;
    keys.forEach(k => seen.add(k));
    queue.push({ ...row, possibleTicker: companies.get(sponsorKey(row.sponsor)) || null });
  }
  // Interleave searches so a busy week for one source cannot crowd out the others.
  const counts = {};
  const order = new Map(queue.map(r => [r, counts[r.signal] = (counts[r.signal] || 0) + 1]));
  queue.sort((a, b) => order.get(a) - order.get(b));
  return { queue: queue.slice(0, limit), available: queue.length, covered: updates };
}

export async function scan({ offline = false, since, until, limit = 30 } = {}, get = fetch, data = localData()) {
  until ??= new Date().toLocaleDateString('sv-SE', { timeZone: 'America/New_York' });
  if (!calendarDay(until)) throw Error('Expected --until YYYY-MM-DD');
  since ??= new Date(Date.parse(until) - 6 * 86400000).toISOString().slice(0, 10);
  if (!calendarDay(since) || since > until) throw Error('Expected --since YYYY-MM-DD on or before --until');
  if (!Number.isInteger(+limit) || +limit < 1 || +limit > 500) throw Error('Expected --limit between 1 and 500');
  const warnings = [], coverage = [], rows = [];
  for (const [name, url] of offline ? [] : feeds(since, until)) {
    try {
      const response = await get(url, { signal: AbortSignal.timeout(20000), headers: { Accept: 'application/json' } });
      if (!response.ok) throw Error('HTTP ' + response.status);
      const body = await response.json();
      const registry = name === 'ClinicalTrials.gov';
      const records = registry ? body.studies : body.resultList?.result;
      const total = registry ? body.totalCount : body.hitCount;
      if (!Array.isArray(records) || !Number.isInteger(total)) throw Error('Unexpected response format');
      const batch = records.map(r => registry ? trialRow(r, since, until) : paperRow(r, name));
      if (total > batch.length) warnings.push(name + ': reviewed only ' + batch.length + ' of ' + total + ' matches');
      coverage.push({ name, url, total, read: batch.length });
      rows.push(...batch);
    } catch (e) {
      coverage.push({ name, url, failed: true });
      warnings.push(name + ' unavailable: ' + (e.cause?.code || e.message));
    }
  }
  for (const d of data.registry.drugs) {
    const trial = d.trials.find(t => /^NCT\d{8}$/.test(t.nct));
    if (trial) rows.push({ signal: 'Registry backlog', date: d.firstPosted, sponsor: d.sponsor, drug: d.name,
      aliases: d.aliases, title: d.title, score: d.score, url: studyUrl(trial.nct) });
  }
  return { offline, since, until, registryAsOf: data.registry.asOf, warnings, feeds: coverage,
    note: 'Research leads only. Check human evidence, sponsor rights, trial status and any claimed use of AI. Backlog entries can predate the search window.',
    ...prioritize(rows, data, +limit) };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values } = parseArgs({ options: { offline: { type: 'boolean' }, since: { type: 'string' }, until: { type: 'string' }, limit: { type: 'string' } } });
  const result = await scan(values);
  for (const warning of result.warnings) console.error('Warning:', warning);
  console.log(JSON.stringify(result, null, 2));
}
