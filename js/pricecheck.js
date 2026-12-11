/*
 * Price check. Two figures per company, worked out with the rNPV engine (js/rnpv.js), which is called and not changed:
 *   certain  = the model value per share if every modelled approval were certain: a deep copy of the company with
 *              P(approval) and P(next catalyst) at 100% on every drug line, valued by the same engine call as the
 *              model value (the engine then charges the remaining development cost in full, as it should)
 *   needed   = the peak sales of the lead line at which the model value per share equals the share price, every other
 *              input unchanged; found by bisection between 0 and 200 times the modelled peak
 * and a reading: the price is at or below the model value, within reach of the modelled drugs (between the model value
 * and the value with every approval certain, so the odds matter), or beyond them (above both, so the gap rests on what
 * the model does not count and no change to the odds can close it). Model output, not a forecast or a target.
 *
 * Loaded by the browser app (window.PriceCheck, after js/rnpv.js) and by Node (require). Pure functions, no I/O.
 * compute(company, opts) takes the company as the page values it (at the price the page shows) and the same opts the page
 * passes to RNPV.valueCompany ({ discountRate, overrides }), so its figures never disagree with the rest of the page.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rnpv.js'));
  else root.PriceCheck = factory(root.RNPV);
})(typeof self !== 'undefined' ? self : this, function (RNPV) {
  'use strict';

  var MAX_MULTIPLE = 200;   // upper bound of the search, as a multiple of the modelled peak
  var TOLERANCE = 0.005;    // dollars a share
  var MAX_STEPS = 200;

  var READINGS = {
    at: 'At or below the model value',
    within: 'Within reach of the modelled drugs',
    beyond: 'Beyond the modelled drugs'
  };

  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function num(x) { var n = Number(x); return x != null && x !== '' && isFinite(n) ? n : null; }

  // The engine's opts with the asset overrides copied, so the caller's object is never changed.
  function withOverrides(opts, fn) {
    var o = Object.assign({}, opts || {}), ov = {};
    var src = (opts && opts.overrides) || {};
    Object.keys(src).forEach(function (id) { ov[id] = Object.assign({}, src[id]); });
    fn(ov);
    o.overrides = ov;
    return o;
  }

  // Peak sales the engine uses for a line: an edit on the page, else the record.
  function peakOf(a, opts) {
    var x = opts && opts.overrides && opts.overrides[a.id];
    return num(x && x.peakSalesUSDm != null ? x.peakSalesUSDm : a.peakSalesUSDm);
  }

  // The line whose id is company.pipelinePromise.assetId; if none, the line with the largest peak sales.
  function leadLine(company, opts) {
    var assets = company.assets || [];
    var id = company.pipelinePromise && company.pipelinePromise.assetId;
    var hit = id != null ? assets.filter(function (a) { return a.id === id; })[0] : null;
    if (hit) return { asset: hit, basis: 'promise' };
    var best = null, bp = -Infinity;
    assets.forEach(function (a) { var p = peakOf(a, opts); if (p != null && p > bp) { bp = p; best = a; } });
    return best ? { asset: best, basis: 'largest' } : null;
  }

  function certainValue(company, opts) {
    var copy = JSON.parse(JSON.stringify(company));
    (copy.assets || []).forEach(function (a) {
      a.pos = Object.assign({}, a.pos || {});
      a.pos.approvalPct = 100;
      a.pos.nextCatalystPct = 100;
    });
    // An edit to the odds on the page would override the copy's 100%: drop those, keep edits to anything else.
    var o = withOverrides(opts, function (ov) {
      Object.keys(ov).forEach(function (id) { delete ov[id].approvalPct; delete ov[id].nextCatalystPct; });
    });
    return RNPV.valueCompany(copy, o).perShare;
  }

  // status: 'found' (peak = N), 'covered' (the value at peak 0 already reaches the price), 'above' (more than 200 times the
  // modelled figure), 'none' (not computed: no price, no peak figure, or a value that does not rise with the peak)
  function peakNeeded(company, opts, lead, price) {
    var out = { status: 'none', peak: null, multiple: null, steps: 0 };
    if (!lead || !isNum(price) || price <= 0) return out;
    var a = lead.asset, base = peakOf(a, opts);
    if (!isNum(base) || base <= 0) return out;
    var at = function (x) {
      out.steps++;
      return RNPV.valueCompany(company, withOverrides(opts, function (ov) { ov[a.id] = Object.assign(ov[a.id] || {}, { peakSalesUSDm: x }); })).perShare;
    };
    var v1 = at(base), v2 = at(2 * base);
    if (!isNum(v1) || !isNum(v2) || !(v2 > v1)) return out;
    var lo = 0, hi = MAX_MULTIPLE * base;
    var vLo = at(lo);
    if (!isNum(vLo)) return out;
    if (vLo >= price) { out.status = 'covered'; return out; }
    var vHi = at(hi);
    if (!isNum(vHi)) return out;
    if (vHi < price) { out.status = 'above'; return out; }
    var mid = lo, vMid = vLo;
    for (var i = 0; i < MAX_STEPS; i++) {
      mid = (lo + hi) / 2;
      vMid = at(mid);
      if (Math.abs(vMid - price) <= TOLERANCE) break;
      if (vMid < price) lo = mid; else hi = mid;
    }
    out.status = 'found';
    out.peak = mid;
    out.multiple = mid / base;
    out.valueAtPeak = vMid;
    return out;
  }

  function readingOf(price, value, certain) {
    if (!isNum(price) || price <= 0 || !isNum(value)) return null;
    var ceiling = isNum(certain) ? Math.max(value, certain) : value;
    if (price <= value) return 'at';
    if (price <= ceiling) return 'within';
    return 'beyond';
  }

  function compute(company, opts) {
    var val = RNPV.valueCompany(company, opts);
    var m = company.market || {};
    var price = num(m.price);
    var value = val.perShare;
    var certain = isNum(value) ? certainValue(company, opts) : null;
    var lead = leadLine(company, opts);
    var needed = peakNeeded(company, opts, lead, price);
    var reading = readingOf(price, value, certain);
    return {
      ticker: company.ticker,
      price: price,
      value: value,
      certain: certain,
      ceiling: isNum(value) ? Math.max(value, isNum(certain) ? certain : value) : null,
      reading: reading,
      readingLabel: reading ? READINGS[reading] : null,
      lead: lead ? { id: lead.asset.id, drug: lead.asset.drug, indication: lead.asset.indication, basis: lead.basis, peak: peakOf(lead.asset, opts) } : null,
      needed: needed
    };
  }

  return {
    READINGS: READINGS,
    MAX_MULTIPLE: MAX_MULTIPLE,
    TOLERANCE: TOLERANCE,
    leadLine: leadLine,
    certainValue: certainValue,
    peakNeeded: peakNeeded,
    readingOf: readingOf,
    compute: compute
  };
});
