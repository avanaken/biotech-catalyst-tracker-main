/* Shared by the data checks, the opportunity screen and the company pipeline. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rnpv.js'));
  else root.Opportunities = factory(root.RNPV);
})(typeof self !== 'undefined' ? self : this, function (engine) {
  'use strict';
  const areas = {
    immune: 'Autoimmune cell therapy and antibodies', invivo: 'In vivo CAR-T',
    multispecific: 'Multispecific antibodies', editing: 'RNA and DNA editing',
    degradation: 'Protein degradation', radiopharma: 'Radiopharmaceuticals',
    delivery: 'Drug delivery', dosing: 'Dose optimization'
  };
  const evidence = ['No result in people', 'Human biomarker', 'Early clinical signal', 'Controlled benefit', 'Replicated benefit'];
  const ai = ['No documented AI dose choice', 'AI feasibility or claim', 'Published AI model with human data',
    'Prospective AI dose choice', 'Validated in new patients'];
  const factors = [
    ['human', 'Human evidence', 25], ['advantage', 'Potential improvement', 20], ['novelty', 'Novelty', 15],
    ['market', 'Commercial potential', 15], ['sensitivity', 'Value sensitivity', 15], ['runway', 'Funding runway', 10]
  ];

  // Reprice one indication with the same edits and quote. Development expense can
  // increase with approval probability. Preserve negative changes and missing prices.
  function scenario(company, id, options = {}, base = engine.valueCompany(company, options)) {
    const current = base.byId[id];
    if (!current || current.loa >= 1) return null;
    const from = current.loa * 100, to = Math.min(100, from + 10);
    const overrides = { ...options.overrides, [id]: { ...options.overrides?.[id], approvalPct: to } };
    const result = engine.valueCompany(company, { ...options, overrides });
    const price = company.market?.price;
    const delta = result.byId[id].rNPV - current.rNPV;
    const perShare = Number.isFinite(current.perShare) ? result.byId[id].perShare - current.perShare : null;
    return { from, to, delta, perShare, current: current.rNPV, price, date: company.market?.priceDate,
      percent: price > 0 && perShare != null ? perShare / price * 100 : null,
      // A static gap-case deduction is not a live financing scenario.
      after: base.spending ? result.spending.perShareAfter - base.spending.perShareAfter : null };
  }

  function rating(scores, change) {
    const pct = change?.percent;
    const sensitivity = !Number.isFinite(pct) || change.to - change.from < 9.999999 ? null
      : pct >= 15 ? 5 : pct >= 7 ? 4 : pct >= 3 ? 3 : pct >= 1 ? 2 : 1;
    const values = { ...scores, sensitivity };
    const total = factors.reduce((n, [key, , weight]) => n + values[key] * weight / 5, 0);
    return { values, total: factors.every(([key]) => Number.isFinite(values[key])) ? total : null };
  }

  function validate(r) {
    const required = ['id', 'ticker', 'drug', 'disease', 'modality', 'stage', 'idea', 'evidence', 'risk', 'next',
      'window', 'impact', 'dose', 'funding'];
    const text = x => typeof x === 'string' && !!x.trim();
    if (!r || !required.every(k => text(r[k]))) throw Error('missing research text');
    if (!/^[a-z0-9-]+$/.test(r.id) || !Object.hasOwn(areas, r.area)) throw Error('invalid opportunity id or area');
    if (r.assetId && r.quickDrug) throw Error('only one model may be linked');
    if (!Number.isInteger(r.ai) || !ai[r.ai]) throw Error('invalid AI evidence level');
    for (const [key] of factors) {
      const v = r.scores?.[key];
      if (key === 'sensitivity' || (key === 'runway' && v === null)) continue;
      if (!Number.isInteger(v) || v < 1 || v > 5) throw Error('invalid score for ' + key);
    }
    for (const list of [r.aliases, r.sponsorAliases]) {
      if (list && (!Array.isArray(list) || !list.every(text))) throw Error('invalid aliases');
    }
    if (!Array.isArray(r.sources) || !r.sources.length || r.sources.some(s => !text(s?.label) || new URL(s.url).protocol !== 'https:'))
      throw Error('each record needs labelled HTTPS sources');
  }
  return { areas, evidence, ai, factors, scenario, rating, validate };
});
