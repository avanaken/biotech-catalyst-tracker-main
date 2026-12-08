/*
 * Turns registry studies into one record per drug under test: its trials, what the records say it acts on, and what
 * kind of medicine it is.
 */
import { clean, keyOf, sentences, sponsorKey, agentsOf, codesIn, looksLikeCode, KINDS, kindsOfName, kindsInText, targetsIn, partsOfTarget, namedSymbols, FIH, CLAIM, aliasRe, OTHER_DRUG, IMAGING } from './registry-rules.mjs';

const PHASE_RANK = { EARLY_PHASE1: 0.5, PHASE1: 1, PHASE2: 2, PHASE3: 3 };
export const phaseRank = (phases) => { const r = (phases || []).map((p) => PHASE_RANK[p] || 0); return r.length ? (r.length > 1 ? (Math.min(...r) + Math.max(...r)) / 2 : r[0]) : 0; };
export const phaseLabel = (rank) => ({ 0.5: 'Early Phase 1', 1: 'Phase 1', 1.5: 'Phase 1/2', 2: 'Phase 2', 2.5: 'Phase 2/3', 3: 'Phase 3' }[rank] || '');
const COPY = /\bbiosimilar\b|\bbioequivalen(?:ce|t)\b|\bgeneric\b|\breference (?:product|listed|drug)\b/i;
const CLASS_NAME = /\b(?:inhibitors?|antagonists?|agonists?|antibod(?:y|ies)|therapy|therapies|chemotherapy|TKIs?|blockers?|agents?|drugs?|regimens?|analogu?es?)\s*$/i;
const KIND_INDEX = new Map(KINDS.map((k, i) => [k[0], i]));
const NO_PRODUCT = /\bno (?:investigational|study|experimental) (?:medicinal )?(?:products?|drugs?|medications?|treatments?|interventions?|therap(?:y|ies)) (?:will be|is|are|was|were) (?:administered|given|provided|dispensed)/i;
/** A name other sponsors would also use for the same thing: a company code, or a one-word drug name. */
const sharedKey = (text) => { const t = clean(text); return /^[A-Za-z]{8,}$/.test(t) || (/\d/.test(t) && /^[A-Za-z0-9][A-Za-z0-9 -]{3,}$/.test(t) && t.split(/[ -]/).length <= 3); };

/** One study's view of one drug: where its name appears and what is said there. */
function readAgent(study, agent, alone, mono, codeKeys, prefixes) {
  const p = study.protocolSection || {};
  const id = p.identificationModule || {}, d = p.descriptionModule || {};
  const aliases = [...new Set([agent.name, ...agent.others, ...agent.codes].map(clean).filter((a) => a.length >= 3))];
  // the drug's own names, and the pieces of them that are a code or a one-word name ("Voclosporin(QL1074)" is both)
  const pieces = aliases.flatMap((a) => a.split(/[()\[\]\/,;]|\s[-–]\s/)).map((x) => x.trim()).filter((x) => looksLikeCode(x) || /^[A-Za-z][a-z]{5,}$/.test(x));
  const own = new Set([...aliases, ...pieces].map(keyOf));
  // a "target" written like one of this sponsor's own product codes ("TQB2223" for a TQB drug, "BMS" for a BMS one) is another product
  const ownCode = (t) => { const up = t.toUpperCase(); return (up.length >= 3 && prefixes.has(up)) || (looksLikeCode(t) && [...prefixes].some((x) => up.startsWith(x) && /^[- ]?\d/.test(up.slice(x.length)))); };
  const res = aliases.map(aliasRe);
  const spans = (text) => res.flatMap((r) => [...text.matchAll(r)].map((m) => [m.index, m.index + m[0].length]));
  const titles = [id.briefTitle, id.officialTitle].map(clean).filter(Boolean);
  const elsewhere = ((p.armsInterventionsModule || {}).interventions || []).filter((i) => clean(i.description) !== agent.description).flatMap((i) => sentences(i.description));
  const armText = ((p.armsInterventionsModule || {}).armGroups || []).flatMap((a) => sentences(a.description));
  const body = [...titles, ...sentences(d.briefSummary), ...sentences(d.detailedDescription), ...elsewhere, ...armText];
  const near = body.filter((s) => spans(s).length);
  const votes = [];   // {target, action, w, quote}
  const after = [];   // the words that follow the drug's name: "NAME, a ..."
  for (const s of near) for (const [, e] of spans(s)) after.push(s.slice(e, e + 140).split(/\b(?:combination|combined|plus|together|and|with|versus|compared)\b/i)[0]);
  const add = (text, base, opts) => {
    const found = targetsIn(text, opts);
    for (const f of found) {
      const k = keyOf(f.target);
      if (own.has(k) || codeKeys.has(k) || f.target.split(/[\s\/:×+]+/).some((t) => codeKeys.has(keyOf(t)) || own.has(keyOf(t)) || ownCode(t))) continue;   // the "target" is a drug's own name or code
      const sp = spans(f.text);
      const before = sp.filter(([, e]) => e <= f.at).sort((a, b) => b[1] - a[1])[0];
      const from = before ? before[1] : 0;
      const gap = f.text.slice(Math.max(from, f.at - 150), f.at);
      if (OTHER_DRUG.test(gap)) continue;                                            // said of an earlier or partner medicine
      // "a THRβ agonist (ECC4703), an SSAO inhibitor (ECC0509)": a mechanism followed at once by another product's name is that product's
      const next = f.text.slice(f.end, f.end + 40).match(/^\s*[(,:]?\s*([A-Za-z0-9][A-Za-z0-9-]{2,}(?: \d{2,})?)/);
      if (next && !own.has(keyOf(next[1])) && (looksLikeCode(next[1]) || codeKeys.has(keyOf(next[1])))) continue;
      // and where this drug's name already follows its own mechanism ("a THRβ agonist (ECC4703)"), a later one in the sentence is not about it
      const told = before && found.some((g) => g !== f && g.end <= before[0] && before[0] - g.end <= 25);
      let w = base;
      if (told) w = Math.min(w, 1);
      else if (before && f.at - from <= 110 && !/\b(?:in|with|who|patients|participants|subjects|adults|after|following)\b/i.test(f.text.slice(from, f.at))) w = Math.max(w, 5);   // "NAME, a ... X inhibitor"
      else if (sp.some(([b]) => b >= f.end && b - f.end <= 25)) w = Math.max(w, 4);                                                                                    // "the X inhibitor NAME"
      votes.push({ target: f.target, action: f.action, w, loose: f.loose, quote: f.text.length > 260 ? f.text.slice(Math.max(0, f.index - 110), f.end + 110).trim() : f.text });
    }
  };
  add(agent.name + (agent.others.length ? ' (' + agent.others.join('; ') + ')' : ''), 4);
  for (const s of sentences(agent.description)) add(s, 3);
  for (const s of near) add(s, 1);
  if (alone) for (const t of titles) add(t, 2);
  if (mono) for (const k of (p.conditionsModule || {}).keywords || []) add(clean(k), 2, { noAnti: true });
  const kinds = new Map();
  const vote = (list, w) => list.forEach((k) => kinds.set(k, (kinds.get(k) || 0) + w));
  const ownText = agent.name + ' ; ' + agent.others.join(' ; ') + ' ; ' + agent.description;
  vote(kindsInText(ownText), 3);
  vote(kindsOfName([agent.name, ...agent.others]), 3);
  vote(kindsInText(after.join(' ; ')), 2);
  if (mono) vote(kindsInText(titles.join(' ; ')), 1);
  if (!kinds.size && agent.type === 'GENETIC') kinds.set('gene-therapy', 1);
  return {
    aliases, votes, kinds, fih: FIH.test(titles.join(' ') + ' ' + (d.briefSummary || '') + ' ' + (d.detailedDescription || '')), claim: CLAIM.test(ownText + ' ' + near.join(' ')),
    copy: COPY.test(ownText) || (alone && COPY.test(titles.join(' '))), imaging: IMAGING.test(agent.name + ' ' + agent.others.join(' ')) || (mono && /\b(?:PET|SPECT|imaging|diagnostic)\b/.test(titles[0] || '') && IMAGING.test(ownText)),
  };
}

export function buildPrograms(studies) {
  const stats = { studies: studies.length, noNewDrug: 0, copies: 0, imaging: 0 };
  // which sponsors use which names: a drug that many different sponsors give is a background drug, not the one under test
  const use = new Map(), indexed = new Set(), parsed = [], codeKeys = new Set(), prefixOf = new Map(), pairs = new Map();
  for (const study of studies) {
    const ps = study.protocolSection || {};
    const sKey = sponsorKey(((ps.sponsorCollaboratorsModule || {}).leadSponsor || {}).name);
    const agents = agentsOf(study);
    parsed.push(agents);
    if (!prefixOf.has(sKey)) prefixOf.set(sKey, new Set());
    for (const a of agents) for (const c of a.codes) { const m = c.match(/^[A-Za-z]{2,6}(?=[- ]?\d)/); if (m) prefixOf.get(sKey).add(m[0].toUpperCase()); }
    // spelled-out names the records give with their symbol: "monoacylglycerol lipase (MAGL)"
    const said = [(ps.identificationModule || {}).briefTitle, (ps.identificationModule || {}).officialTitle, (ps.descriptionModule || {}).briefSummary, (ps.descriptionModule || {}).detailedDescription,
      ...((ps.armsInterventionsModule || {}).interventions || []).map((i) => i.description)].filter(Boolean).join(' . ');
    for (const [long, symbol] of namedSymbols(said)) {
      const k = keyOf(symbol) + '|' + keyOf(long);
      if (!pairs.has(k)) pairs.set(k, { symbol, long, trials: new Set() });
      pairs.get(k).trials.add((ps.identificationModule || {}).nctId);
    }
    for (const a of agents) {
      const ks = [a.key, ...a.codes.map(keyOf), ...a.others.filter(sharedKey).map(keyOf)];
      a.bgKeys = [...new Set(ks)];
      for (const k of a.bgKeys) { if (!use.has(k)) use.set(k, new Set()); use.get(k).add(sKey); }
      if (a.indexed) indexed.add(a.key);
      a.codes.forEach((c) => codeKeys.add(keyOf(c)));
      a.keys.filter((k) => k.length >= 6 && /\d/.test(k) && /[a-z]{2}/.test(k)).forEach((k) => codeKeys.add(k));      // a full registered name with a number in it is a product, not a target
    }
  }
  const background = (a) => a.bgKeys.some((k) => { const n = use.get(k).size; return n >= 4 || (n >= 2 && indexed.has(k)); });

  const programs = new Map();    // id -> program
  const byAlias = new Map();     // sponsorKey|aliasKey -> id
  let seq = 0;
  studies.forEach((study, si) => {
    const p = study.protocolSection || {};
    const sc = p.sponsorCollaboratorsModule || {}, st = p.statusModule || {}, des = p.designModule || {};
    const sponsor = clean((sc.leadSponsor || {}).name);
    const sKey = sponsorKey(sponsor);
    if (NO_PRODUCT.test([(p.descriptionModule || {}).briefSummary, ...((p.armsInterventionsModule || {}).interventions || []).map((i) => i.description), ...((p.armsInterventionsModule || {}).armGroups || []).map((a) => a.description)].filter(Boolean).join(' . '))) { stats.noNewDrug++; return; }   // a follow-up study that gives nothing
    const given = parsed[si].filter((a) => a.experimental);
    let mine = given.filter((a) => !background(a));
    const seen = new Set();
    mine = mine.filter((a) => { if (seen.has(a.key)) return false; seen.add(a.key); return true; });
    if (mine.some((a) => a.codes.length)) mine = mine.filter((a) => a.codes.length || !CLASS_NAME.test(a.name));
    if (!mine.length) { stats.noNewDrug++; return; }
    const mono = mine.length === 1 && new Set(given.map((a) => a.key)).size === 1;
    const trial = {
      nct: (p.identificationModule || {}).nctId, title: clean((p.identificationModule || {}).briefTitle), phase: phaseRank(des.phases), status: st.overallStatus || '',
      posted: (st.studyFirstPostDateStruct || {}).date || '', start: (st.startDateStruct || {}).date || '', pcd: (st.primaryCompletionDateStruct || {}).date || '', updated: (st.lastUpdatePostDateStruct || {}).date || '',
      enroll: (des.enrollmentInfo || {}).count ?? null, conds: ((p.conditionsModule || {}).conditions || []).map(clean).slice(0, 4),
      countries: [...new Set(((p.contactsLocationsModule || {}).locations || []).map((l) => l.country).filter(Boolean))],
    };
    const partners = (sc.collaborators || []).filter((c) => c.class === 'INDUSTRY').map((c) => clean(c.name));
    for (const agent of mine) {
      const r = readAgent(study, agent, mine.length === 1, mono, codeKeys, prefixOf.get(sKey) || new Set());
      if (r.copy) { stats.copies++; continue; }
      if (r.imaging) { stats.imaging++; continue; }
      const keys = agent.keys;
      let id = null;
      for (const k of keys) { const hit = byAlias.get(sKey + '|' + k); if (hit != null) { id = hit; break; } }
      if (id == null) {
        id = ++seq;
        programs.set(id, { id, names: new Map(), aliases: new Set(), codes: new Set(), shared: new Set(), sponsors: new Map(), partners: new Set(), trials: [], votes: [], kinds: new Map(), fih: false, claim: false });
      }
      const g = programs.get(id);
      for (const k of keys) if (!byAlias.has(sKey + '|' + k)) byAlias.set(sKey + '|' + k, id);
      g.names.set(agent.name, (g.names.get(agent.name) || 0) + 1);
      r.aliases.forEach((a) => g.aliases.add(a));
      agent.codes.forEach((c) => g.codes.add(c));
      [agent.name, ...agent.others, ...agent.codes].filter(sharedKey).forEach((x) => g.shared.add(keyOf(x)));
      g.sponsors.set(sponsor, (g.sponsors.get(sponsor) || 0) + 1);
      partners.forEach((x) => g.partners.add(x));
      if (!g.trials.some((t) => t.nct === trial.nct)) g.trials.push(trial);
      r.votes.forEach((v) => g.votes.push({ ...v, nct: trial.nct }));
      r.kinds.forEach((w, k) => g.kinds.set(k, (g.kinds.get(k) || 0) + w));
      if (r.fih) g.fih = true;
      if (r.claim) g.claim = true;
    }
  });

  // the same code or one-word name under two sponsors is one drug with partners
  const owner = new Map(), parent = new Map();
  const find = (x) => { while (parent.has(x)) x = parent.get(x); return x; };
  for (const g of programs.values()) for (const k of g.shared) {
    if (k.length < 5) continue;
    const o = owner.get(k);
    if (o == null) owner.set(k, g.id);
    else { const a = find(o), b = find(g.id); if (a !== b) parent.set(b, a); }
  }
  const merged = new Map();
  for (const g of programs.values()) {
    const root = find(g.id);
    if (!merged.has(root)) { merged.set(root, g.id === root ? g : { ...programs.get(root) }); if (g.id === root) continue; }
    const m = merged.get(root);
    if (m === g) continue;
    g.names.forEach((n, k) => m.names.set(k, (m.names.get(k) || 0) + n));
    g.aliases.forEach((a) => m.aliases.add(a)); g.codes.forEach((c) => m.codes.add(c));
    g.sponsors.forEach((n, k) => m.sponsors.set(k, (m.sponsors.get(k) || 0) + n));
    g.partners.forEach((x) => m.partners.add(x));
    g.trials.forEach((t) => { if (!m.trials.some((x) => x.nct === t.nct)) m.trials.push(t); });
    m.votes.push(...g.votes);
    g.kinds.forEach((w, k) => m.kinds.set(k, (m.kinds.get(k) || 0) + w));
    m.fih = m.fih || g.fih; m.claim = m.claim || g.claim;
  }

  // "X CAR-T" and "X ADC" name a target or the product itself; such a reading counts only where X is read as a target some other way too
  const known = new Set();
  for (const g of merged.values()) for (const v of g.votes) if (!v.loose) { known.add(keyOf(v.target)); partsOfTarget(v.target).forEach((x) => known.add(keyOf(x))); }
  const out = [];
  for (const g of merged.values()) {
    // the target with the most support across the drug's trials
    const tally = new Map();
    for (const v of g.votes) {
      if (v.loose && !known.has(keyOf(v.target)) && !partsOfTarget(v.target).every((x) => known.has(keyOf(x)))) continue;
      const k = keyOf(v.target);
      const t = tally.get(k) || { w: 0, best: 0, forms: new Map(), actions: new Map(), quote: '', nct: '' };
      t.w += v.w; t.forms.set(v.target, (t.forms.get(v.target) || 0) + v.w); t.actions.set(v.action, (t.actions.get(v.action) || 0) + v.w);
      if (v.w > t.best) { t.best = v.w; t.quote = v.quote; t.nct = v.nct; }
      tally.set(k, t);
    }
    const ranked = [...tally.entries()].sort((a, b) => b[1].best - a[1].best || b[1].w - a[1].w);
    const top = ranked[0];
    const pickMax = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
    let target = null;
    if (top && top[1].best >= 2) target = { key: top[0], text: pickMax(top[1].forms), action: pickMax(top[1].actions), strength: top[1].best, quote: top[1].quote, nct: top[1].nct, also: ranked.slice(1, 3).filter((r) => r[1].best >= top[1].best && r[1].best >= 3).map((r) => pickMax(r[1].forms)) };
    const kinds = [...g.kinds.entries()].sort((a, b) => b[1] - a[1] || KIND_INDEX.get(a[0]) - KIND_INDEX.get(b[0]));
    const kind = kinds.length ? kinds[0][0] : '';
    g.trials.sort((a, b) => b.phase - a.phase || (a.posted < b.posted ? -1 : 1));
    const sponsors = [...g.sponsors.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    out.push({
      name: pickMax(g.names), aliases: [...g.aliases], codes: [...g.codes], sponsor: sponsors[0], sponsors, partners: [...g.partners].filter((x) => !sponsors.includes(x)),
      trials: g.trials, phase: Math.max(...g.trials.map((t) => t.phase)), firstPosted: g.trials.map((t) => t.posted).filter(Boolean).sort()[0] || '',
      target, kind, fih: g.fih, claim: g.claim,
    });
  }
  return { programs: out, stats, pairs: [...pairs.values()].map((x) => ({ symbol: x.symbol, long: x.long, trials: x.trials.size })) };
}
