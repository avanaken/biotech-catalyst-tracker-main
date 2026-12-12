/* Invert one approval probability using the same valuation engine and saved edits
 * as the company view. Prices are dollars per share, probabilities are 0–100. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rnpv.js'));
  else root.Implied = factory(root.RNPV);
})(typeof self !== 'undefined' ? self : this, function (engine) {
  'use strict';

  function solve(company, id, options = {}, base = engine.valueCompany(company, options), basis = 'before') {
    const asset = company.assets?.find(a => a.id === id);
    const value = asset && base.byId[id];
    const market = company.market || {};
    const price = Number(market.price);
    const shares = Number(market.sharesDilutedM) || Number(market.sharesBasicM);
    const after = basis === 'after';
    const model = after ? base.spending?.perShareAfter : base.perShare;
    const result = {
      status:'missing', basis, roots:[], intervals:[], implied:null, gap:null,
      current:Number.isFinite(value?.loa) ? value.loa * 100 : null,
      price:Number.isFinite(price) && price > 0 ? price : null,
      model:Number.isFinite(model) ? model : null,
      min:null, max:null, atZero:null, atHundred:null, decreasing:false
    };
    const missing = reason => ({...result, reason});
    if (!value) return missing('No matching model line');
    if (asset.stage === 'Approved') return {...result, status:'approved'};
    if (result.price == null) return missing('No positive share price');
    if (!Number.isFinite(shares) || shares <= 0) return missing('No share count');
    if (after && !base.spending) return missing('No dynamic spending model');
    if (result.model == null || result.current == null) return missing('No usable valuation');

    // Before corporate spending, equity is linear between the development-cost
    // breakpoints in rnpv.js. Reprice each vertex, retaining every other edit.
    const knots = asset.stage === 'Phase 2' ? [0, 50, 100]
      : ['Phase 1', 'Preclinical'].includes(asset.stage) ? [0, 40, 100] : [0, 100];
    const points = knots.map(p => {
      const overrides = {...options.overrides, [id]:{...options.overrides?.[id], approvalPct:p}};
      const v = engine.valueCompany(company, {...options, overrides});
      return {p, x:v.perShare, y:after ? v.spending.perShareAfter : v.perShare};
    });
    if (points.some(v => !Number.isFinite(v.x) || !Number.isFinite(v.y))) return missing('No usable valuation');
    result.atZero = points[0].y;
    result.atHundred = points.at(-1).y;
    result.min = Math.min(...points.map(v => v.y));
    result.max = Math.max(...points.map(v => v.y));

    // Let x be pre-cost value per existing share, D the spending PV per share,
    // R the planned raise per share and P the quote. A positive after-cost fit
    // requires x >= P. The proceeds and new shares issued at P then cancel:
    // (x - D + R) / (1 + R/P) = P iff x = P + D.
    const D = after ? base.spending.pv / shares : 0;
    const R = after ? base.spending.raise / shares : 0;
    const target = price + D;
    if (R > 0 && D > 0) {
      // For 0 < x < P the engine issues at x. Value x - Dx/(x+R)
      // can attain an interior minimum. At x <= 0, no shares are issued,
      // so zero is a possible upper limit from the positive side.
      const low = Math.min(...points.map(v => v.x));
      const high = Math.max(...points.map(v => v.x));
      const trough = Math.sqrt(D * R) - R;
      if (trough > Math.max(0, low) && trough < Math.min(price, high))
        result.min = Math.min(result.min, -((Math.sqrt(D) - Math.sqrt(R)) ** 2));
      if (low <= 0 && high > 0) result.max = Math.max(result.max, 0);
    }

    const tolerance = 64 * Number.EPSILON * Math.max(1, target, ...points.map(v => Math.abs(v.x)));
    const matches = x => Math.abs(x - target) <= tolerance;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (b.x < a.x - tolerance) result.decreasing = true;
      if (matches(a.x) && matches(b.x)) {
        result.intervals.push([a.p, b.p]);
      } else if (matches(a.x)) {
        result.roots.push(a.p);
      } else if (matches(b.x)) {
        result.roots.push(b.p);
      } else if ((a.x < target) !== (b.x < target)) {
        result.roots.push(a.p + (b.p - a.p) * (target - a.x) / (b.x - a.x));
      }
    }
    // A shared endpoint is one solution. A flat segment contains its endpoints.
    result.roots = [...new Set(result.roots)].filter(p => !result.intervals.some(([l,h]) => p >= l && p <= h));
    if (result.intervals.length) result.status = 'flat';
    else if (result.roots.length > 1) result.status = 'multiple';
    else if (result.roots.length === 1) {
      result.status = 'unique';
      result.implied = result.roots[0];
      result.gap = result.current - result.implied;
    } else result.status = price < result.min ? 'below' : 'above';
    return result;
  }

  return {solve};
});
