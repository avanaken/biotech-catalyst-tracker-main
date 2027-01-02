/* Early-stage screen: which drugs before Phase 3 have good biology and some evidence in people, at a company few investors seem to follow.
 * Pure functions shared by the page, the data build and the tests. Nothing here changes a model input or a model value: the rNPV, the spending
 * estimate and the rivals on the target are shown as warnings and never move the score. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Early = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const STAGES = ['Preclinical', 'Phase 1', 'Phase 2'];
  const WEIGHTS = { biology: 35, human: 35, neglect: 30 };
  const HUMAN = ['No result in people', 'Human biomarker', 'Early clinical signal', 'Controlled benefit', 'Replicated benefit'];
  const GENETICS = { strong: 5, supported: 4, tumour: 4, broader: 3, weak: 2, none: 1 };
  const GENETICS_LABEL = { strong: 'Strong genetics', supported: 'Supported genetics', tumour: 'Tumour genetics', broader: 'Genetics in the broader disease only', weak: 'Weak genetics', none: 'No genetics found' };
  const PROMISE = { 'Proven in a controlled trial': 4, 'Strong signal': 3, 'Early signal': 3, 'Contested': 2 };
  const num = (x) => typeof x === 'number' && isFinite(x);
  const step = (x, limits) => { const i = limits.findIndex((l) => x < l); return (i < 0 ? 0 : limits.length - i) / limits.length; };

  // Each measure of attention, as a fraction from 0 (well followed) to 1 (few are looking). A missing figure is left out, never read as neglect.
  const MEASURES = [
    { key: 'ev', label: 'Enterprise value', grade: (x) => step(x, [100, 300, 750, 2000]) },
    { key: 'funds', label: 'Specialist funds seen holding', grade: (x) => step(x, [1, 2, 3, 5]) },
    { key: 'volume', label: 'Median daily trading', grade: (x) => step(x, [1, 5, 20, 75]) },
    { key: 'analysts', label: 'Analysts', grade: (x) => step(x, [3, 6, 10, 15]) }
  ];
  const MIN_MEASURES = 2;

  function neglect(values) {
    const known = MEASURES.filter((m) => num(values[m.key])).map((m) => ({ key: m.key, label: m.label, value: values[m.key], grade: m.grade(values[m.key]) }));
    const missing = MEASURES.filter((m) => !num(values[m.key])).map((m) => m.label);
    return { score: known.length >= MIN_MEASURES ? known.reduce((s, k) => s + k.grade, 0) / known.length : null, known, missing };
  }

  /** Human genetics first. Where it was not checked, or the target is only an address on the cell, the tracker's own biology judgment from the
   *  New mechanisms tab. An approved drug on the same target in the same disease lifts the grade to 4: the target works, whatever genetics says. */
  function biology(target, judged) {
    const g = target && target.genetics;
    const level = g ? (g.level !== 'strong' && g.level !== 'supported' && g.somatic ? 'tumour' : g.level) : null;
    let out = { grade: null, label: 'Not checked', level };
    if (level && GENETICS[level]) out = { grade: GENETICS[level], label: GENETICS_LABEL[level], level };
    else if (num(judged)) out = { grade: judged, label: 'Tracker judgment ' + judged + '/5', level };
    const same = Object.values((target && target.sd) || {}).flat().filter(Boolean);
    if (same.length && (out.grade == null || out.grade < 4)) out = { grade: 4, label: 'Target proven by ' + same[0], level };
    return out;
  }

  function human(own, opportunity, promise) {
    if (own) return { grade: own.grade, why: own.why, from: 'Graded for this screen' };
    if (opportunity && num(opportunity.scores.human)) return { grade: opportunity.scores.human, why: opportunity.evidence, from: 'Scientific opportunities' };
    if (promise && PROMISE[promise.grade]) return { grade: PROMISE[promise.grade], why: promise.evidence || '', from: 'Pipeline promise: ' + promise.grade };
    return { grade: null, why: '', from: '' };
  }

  /** The score runs from 0 to 100. A missing grade counts as the lowest one; `high` is what the score would be if it turned out to be the highest. */
  function score(bio, hum, neg) {
    const part = { biology: bio == null ? null : (bio - 1) / 4, human: hum == null ? null : (hum - 1) / 4, neglect: neg };
    let low = 0, open = 0;
    for (const k of Object.keys(WEIGHTS)) if (part[k] == null) open += WEIGHTS[k]; else low += WEIGHTS[k] * part[k];
    return { low: Math.round(low), high: Math.round(low + open), complete: open === 0 };
  }

  // The same code in a trial record and in a model ("TN-401", "PGN-EDODM1"), and the same disease by at least one telling word.
  const codes = (s) => (String(s || '').toUpperCase().match(/[A-Z]{1,6}[- ]?[A-Z]*\d[A-Z0-9-]*/g) || []).map((x) => x.replace(/[^A-Z0-9]/g, '')).filter((x) => x.length >= 4);
  const COMMON = new Set('disease syndrome disorder cancer carcinoma type with from adult adults patients acute chronic severe moderate associated related mutation mutated early primary'.split(' '));
  const words = (s) => new Set((String(s || '').toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter((x) => !COMMON.has(x)));
  function leadFor(drug, indication, leads) {
    const mine = new Set(codes(drug)), disease = words(indication);
    return (leads || []).find((l) => codes(l.name).some((c) => mine.has(c)) && [...words(l.cond + ' ' + l.disease)].some((x) => disease.has(x))) || null;
  }

  function warnings(r) {
    const out = [...(r.flags || [])];
    if (num(r.rnpv) && r.rnpv <= 0) out.push('The model values this use at zero or less');
    if (num(r.raise) && r.raise > 0 && r.mcap > 0 && r.raise >= r.mcap / 2) out.push('The model expects share sales worth ' + Math.round(100 * r.raise / r.mcap) + '% of the market value');
    if (num(r.quarters) && r.quarters < 4) out.push('About ' + r.quarters.toFixed(1) + ' quarters of cash at the recent rate');
    if (num(r.ev) && r.ev < 0) out.push('Priced below net cash, which often means investors expect it to be spent');
    if (r.approved > 0) out.push(r.approved + (r.approved === 1 ? ' approved drug acts' : ' approved drugs act') + ' on the same target');
    return out;
  }

  /** One row per drug and use before Phase 3, from the full records and, for a company without one, the quick model of the Value screen.
   *  value(c) returns the engine's valuation; live(c) the company at the price to use. */
  function rows(data, tools) {
    const early = data.early || { grades: {}, attention: {} };
    const targets = new Map(((data.targets || {}).drugs || []).map((d) => [d.id, d])), leads = (data.targets || {}).leads || [];
    const judged = new Map();
    for (const e of (data.mechanisms || {}).entries || []) for (const a of e.assets) judged.set(e.ticker + ':' + a, e.scores.biology);
    const opps = new Map(((data.opportunities || {}).entries || []).filter((e) => e.assetId).map((e) => [e.ticker + ':' + e.assetId, e]));
    const fundsRead = !!((data.owners || {}).funds || {}).holdings;
    const held = new Map((fundsRead ? data.owners.funds.holdings : []).map((h) => [h.ticker, h.rows.filter((r) => r[2] > 0).length]));
    const out = [];
    function add(c, r) {
      const at = early.attention[r.ticker] || {}, own = early.grades[r.id], t = targets.get(r.id);
      const lead = t ? null : leadFor(r.drug + ' ' + (r.codes || ''), r.disease, leads);
      const target = t || (lead && { genetics: { gene: lead.gene, level: lead.level }, approved: { n: lead.approved }, sd: {} });
      const bio = biology(target, judged.get(r.id)), hum = human(own, opps.get(r.id), r.promise);
      const neg = neglect({ ev: r.ev, funds: fundsRead ? held.get(r.ticker) || 0 : null, volume: at.dailyUSDm, analysts: at.analysts });
      const row = { ...r, gene: target && target.genetics ? target.genetics.gene || '' : '', approved: target && target.approved ? target.approved.n : null, fromLead: !!lead, bio, hum, neg, lastData: own ? own.lastData || null : null,
        onHold: !!(own && own.onHold), flags: own ? own.flags || [] : [], sources: own ? own.sources || [] : [], score: score(bio.grade, hum.grade, neg.score) };
      row.warnings = warnings(row);
      out.push(row);
    }
    const full = new Set();
    for (const original of data.companies) {
      full.add(original.ticker);
      const use = original.assets.filter((a) => STAGES.includes(a.stage));
      if (!use.length) continue;
      const c = tools.live(original), v = tools.value(c), m = c.market;
      const ev = num(m.marketCapUSDm) && num(m.cashUSDm) ? m.marketCapUSDm - m.cashUSDm + (m.debtUSDm || 0) : null;
      for (const a of use) add(c, { id: c.ticker + ':' + a.id, ticker: c.ticker, company: c.name, drug: a.drug, codes: a.codes, disease: a.indication, stage: a.stage, modality: a.modality, model: 'full', assetId: a.id,
        ev, mcap: m.marketCapUSDm, price: m.price, priceDate: m.priceDate, rnpv: v.byId[a.id].rNPV, odds: v.byId[a.id].loa * 100, raise: c.spending ? c.spending.raiseUSDm : null, next: typeof a.nextCatalyst === 'string' ? a.nextCatalyst : '',
        promise: c.pipelinePromise && c.pipelinePromise.assetId === a.id ? c.pipelinePromise : null });
    }
    for (const q of (data.value || {}).firstPass || []) {
      if (full.has(q.ticker)) continue;
      const named = new Set();
      for (const d of q.drugs.filter((x) => STAGES.includes(x.stage))) {
        // A quick record can list one drug twice, for two uses: the second carries its disease.
        const id = q.ticker + ':' + d.drug + (named.has(d.drug) ? ' · ' + d.indication : '');
        named.add(d.drug);
        add(q, { id, ticker: q.ticker, company: q.name, drug: d.drug, disease: d.indication, stage: d.stage, modality: '', model: 'quick', assetId: null,
        ev: q.cashUSDm == null ? null : q.evUSDm, mcap: q.marketCapUSDm, price: q.price, priceDate: q.priceDate || data.value.priceDate, rnpv: d.rNPVUSDm, odds: d.approvalPct, raise: null,
        quarters: num(q.cashUSDm) && q.quarterlyBurnUSDm > 0 ? q.cashUSDm / q.quarterlyBurnUSDm : null, next: q.nextCatalyst, promise: null });
      }
    }
    // The other early programmes on the same gene: one company's data or FDA feedback can change the odds for the rest.
    for (const r of out) r.peers = r.gene ? [...new Set(out.filter((x) => x !== r && x.gene === r.gene && x.ticker !== r.ticker).map((x) => x.ticker))] : [];
    return out.sort((a, b) => b.score.low - a.score.low || b.score.high - a.score.high || (a.ev ?? 1e9) - (b.ev ?? 1e9) || a.id.localeCompare(b.id));
  }
  return { STAGES, WEIGHTS, HUMAN, GENETICS, MEASURES, MIN_MEASURES, neglect, biology, human, score, leadFor, warnings, rows };
});
