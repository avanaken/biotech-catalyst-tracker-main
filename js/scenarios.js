/* Reprice a single indication without writing to the company's saved assumptions.
 * All sales, equity and asset values are USD millions. Approval is a percent. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rnpv.js'));
  else root.CatalystScenarios = factory(root.RNPV);
})(typeof self !== 'undefined' ? self : this, function (engine) {
  'use strict';
  const number = Number.isFinite;
  const clamp = n => Math.max(0, Math.min(100, n));
  function inputs(company, id, options, base) {
    const asset = company.assets.find(a => a.id === id);
    if (!asset) return null;
    return {
      approved: asset.stage === 'Approved',
      pct: base.byId[id].loa * 100,
      peak: options.overrides?.[id]?.peakSalesUSDm ?? asset.peakSalesUSDm
    };
  }

  // Apply the existing event tree to a miss, which retains only the portion
  // of costs already committed. Recompute the issue price for the new equity.
  function result(c, base, id, opts, pct, peak, value) {
    const shares = c.market?.sharesDilutedM || c.market?.sharesBasicM;
    const delta = value - base.byId[id].rNPV;
    const equity = base.equityValue + delta;
    const before = shares > 0 ? equity / shares : null;
    const spending = base.spending && engine.spendingForEquity(c, equity, opts);
    const after = spending?.perShareAfter ?? null;
    return {pct, peak, value, delta, equity, before, after,
      changeBefore: number(before) ? delta / shares : null,
      changeAfter: number(after) ? after - base.spending.perShareAfter : null,
      newShares: spending?.newShares ?? null, issuance: spending?.issueBasis};
  }

  function validate(pct, peak) {
    if (!number(pct) || pct < 0 || pct > 100 || !number(peak) || peak < 0)
      throw RangeError('Check approval probability and peak sales');
  }
  function valueAt(c, id, opts, base, pct, peak) {
    validate(pct, peak);
    const overrides = {...opts.overrides, [id]:{...opts.overrides?.[id], approvalPct:pct, peakSalesUSDm:peak}};
    const value = engine.valueCompany(c, {...opts, overrides}).byId[id].rNPV;
    return result(c, base, id, opts, pct, peak, value);
  }

  // The base is the existing expected value. It is not a third binary outcome.
  function cases(c, id, opts = {}, edits = {}, base = engine.valueCompany(c, opts)) {
    const start = inputs(c, id, opts, base);
    if (!start || start.approved) return null;
    const {pct, peak} = start;
    const v = base.byId[id];
    const split = v.pNext > 0 && v.pNext < 1 && v.loa <= v.pNext;
    // An edited P(approval) above P(hit) is inconsistent with a terminal miss.
    // Show the two approval endpoints instead, without asserting event weights.
    const approvalOnHit = split ? clamp(v.loa / v.pNext * 100) : 100;
    function branch(name, defaultPct, defaultValue) {
      const p = edits[name]?.pct ?? defaultPct, sales = edits[name]?.peak ?? peak;
      validate(p, sales);
      if (p === defaultPct && sales === peak && number(defaultValue))
        return result(c, base, id, opts, p, sales, defaultValue);
      if (name === 'bear' && p === 0 && split)
        return result(c, base, id, opts, p, sales, v.rNPVIfMiss);
      return valueAt(c, id, opts, base, p, sales);
    }
    return {
      split, probability:v.pNext * 100,
      bear: branch('bear', 0, split ? v.rNPVIfMiss : null),
      base: branch('base', pct, v.rNPV),
      bull: branch('bull', approvalOnHit, split ? v.rNPVIfHit : null)
    };
  }

  // A user-defined stress on a peer, independent of how its evidence is classified.
  function peer(c, id, points, salesPct, opts = {}, base = engine.valueCompany(c, opts)) {
    const start = inputs(c, id, opts, base);
    if (!start) return null;
    if (!number(points) || !number(salesPct) || salesPct < -100) throw RangeError('Invalid change');
    const pct = start.approved ? 100 : clamp(start.pct + points);
    const peak = start.peak * (1 + salesPct / 100);
    const x = valueAt(c, id, opts, base, pct, peak);
    return {...x, initialPct:start.pct, initialPeak:start.peak, approved:start.approved,
      capped:!start.approved && (start.pct + points < 0 || start.pct + points > 100)};
  }
  // Use the same zero equity floor as the displayed return. Dollar values
  // retain deficits. Returning null lets the table keep missing data last.
  function sortMetric(value, quote, metric, direction='asc') {
    if (!number(value)) return null;
    let result = value;
    if (metric === 'percent') {
      if (!number(quote) || quote <= 0) return null;
      result = 100 * (Math.max(0,value) / quote - 1);
    }
    return direction === 'desc' && result !== 0 ? -result : result;
  }
  return { cases, peer, sortMetric };
});
