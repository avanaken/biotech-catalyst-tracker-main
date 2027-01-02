/*
 * Sales pace. For a company with drugs on the market: how much of the sales growth the model assumes does the share
 * price need, and how do the reported quarterly sales compare with that.
 *
 *   need(company, opts, fixed)  scales every marketed line's peak sales together, from today's sales (share 0) to the
 *                               modelled peak (share 1), and finds by bisection the share at which the value per share
 *                               after costs equals the share price. Timing, margins, odds and costs are left as modelled.
 *                               Costs come from the engine when the record has a spending estimate. When the record only
 *                               has a hand-built value after costs, `fixed` carries that record's own cost arithmetic
 *                               ({ offUSDm, raiseUSDm, newSharesM }) and holds it unchanged. With neither, the value is
 *                               before costs and the result says so. The result also gives today's model value per share
 *                               (`model`) and whether it has moved since the fixed figures were worked out (`moved`).
 *   fixedAt(fixed)              the value after costs the fixed figures give on the model value and share count they were
 *                               worked from (`modelPerShare`, `sharesM`): the record's own value after costs.
 *   trend(quarters)             the latest quarter, its yearly rate (times four), growth on the same quarter a year before,
 *                               and the average dollars added per quarter over the past year (over the quarters there are,
 *                               when there are fewer than five).
 *   reach(trend, annual)        the quarter in which sales reach a yearly level if each quarter adds the same dollars.
 *
 * Loaded by the browser app (window.Pace, after js/rnpv.js) and by Node (require). Pure functions, no I/O. The engine is
 * called and not changed. Model output set beside reported sales: not a forecast or a target.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rnpv.js'));
  else root.Pace = factory(root.RNPV);
})(typeof self !== 'undefined' ? self : this, function (RNPV) {
  'use strict';

  var STEPS = 60;        // bisection steps: far finer than a cent a share
  var MAX_SHARE = 5;     // the search stops at five times the modelled growth
  var MAX_QUARTERS = 80; // a level further off than 20 years is "not at this pace"
  var MOVED = 0.05;      // dollars a share: a model value this far from the one the fixed figures used has moved

  function isNum(x) { return typeof x === 'number' && isFinite(x); }

  // The lines the check scales: approved, selling today, with a modelled peak.
  function marketed(company) {
    return (company.assets || []).filter(function (a) { return a.stage === 'Approved' && a.currentAnnualSalesUSDm > 0 && isNum(a.peakSalesUSDm); });
  }
  // The peak the page is using for a line: the reader's edit if there is one, else the record's.
  function modelPeak(a, opts) {
    var ov = opts && opts.overrides && opts.overrides[a.id];
    return ov && isNum(ov.peakSalesUSDm) ? ov.peakSalesUSDm : a.peakSalesUSDm;
  }
  function peakYear(a) { return isNum(a.launchYear) && isNum(a.yearsToPeak) ? Math.max(a.launchYear + a.yearsToPeak, 2027) : null; }
  function peakAt(a, opts, share) { return a.currentAnnualSalesUSDm + share * (modelPeak(a, opts) - a.currentAnnualSalesUSDm); }

  function basisOf(company, opts, fixed) {
    if (fixed) return 'fixed';
    var v = RNPV.valueCompany(company, opts || {});
    return v.afterCosts && v.afterCosts.basis === 'spending' ? 'spending' : 'before';
  }
  // A record's hand-built value after costs keeps its date, and so do the cost figures taken from it: both were worked
  // from one model value on one share count. On those, the figures give the record's value after costs (a test holds
  // them to it). The tab values today's model, so once the nightly update has changed an input the two differ.
  function fixedAt(fixed) {
    return (fixed.modelPerShare * fixed.sharesM - fixed.offUSDm + (fixed.raiseUSDm || 0)) / (fixed.sharesM + (fixed.newSharesM || 0));
  }
  function movedSince(fixed, model) {
    return !!fixed && isNum(fixed.modelPerShare) && isNum(model) && Math.abs(model - fixed.modelPerShare) >= MOVED;
  }
  // Value per share with every marketed line's peak at today's sales plus `share` of the modelled growth.
  function valueAt(company, opts, share, fixed) {
    var o = { discountRate: opts && opts.discountRate, overrides: Object.assign({}, opts && opts.overrides) };
    marketed(company).forEach(function (a) {
      o.overrides[a.id] = Object.assign({}, o.overrides[a.id], { peakSalesUSDm: peakAt(a, opts, share) });
    });
    var v = RNPV.valueCompany(company, o);
    if (fixed) return (v.equityValue - fixed.offUSDm + (fixed.raiseUSDm || 0)) / (company.market.sharesDilutedM + (fixed.newSharesM || 0));
    return v.afterCosts && v.afterCosts.basis === 'spending' ? v.afterCosts.perShare : v.perShare;
  }

  function need(company, opts, fixed) {
    var price = company.market && company.market.price;
    var lines = marketed(company);
    if (!(price > 0) || !lines.length) return null;
    var f = function (g) { return valueAt(company, opts, g, fixed); };
    var flat = f(0), full = f(1);
    var model = RNPV.valueCompany(company, opts || {}).perShare;   // before costs, at the model's sales
    var out = { price: price, basis: basisOf(company, opts, fixed), flat: flat, full: full, model: model, moved: movedSince(fixed, model),
      share: null, status: null, lines: null };
    if (!isNum(flat) || !isNum(full) || !(full > flat)) out.status = 'no-rise';        // the value does not rise with sales
    else if (flat >= price) { out.status = 'covered'; out.share = 0; }                 // today's sales already cover the price
    else {
      var hi = 1;
      while (f(hi) < price && hi < MAX_SHARE) hi = Math.min(MAX_SHARE, hi * 2);
      if (f(hi) < price) out.status = 'beyond';                                        // more than five times the modelled growth
      else {
        var lo = 0;
        for (var i = 0; i < STEPS; i++) { var mid = (lo + hi) / 2; if (f(mid) < price) lo = mid; else hi = mid; }
        out.share = (lo + hi) / 2;
        out.status = out.share > 1 ? 'above-model' : 'needs-growth';
      }
    }
    out.lines = lines.map(function (a) {
      return { id: a.id, now: a.currentAnnualSalesUSDm, modelPeak: modelPeak(a, opts), peakYear: peakYear(a),
        needed: out.share == null ? null : peakAt(a, opts, out.share) };
    });
    return out;
  }

  function parsePeriod(p) { var m = /^(\d{4})Q([1-4])$/.exec(String(p)); return m ? { y: +m[1], q: +m[2] } : null; }
  function addQuarters(period, k) {
    var p = parsePeriod(period); if (!p) return null;
    var n = p.y * 4 + (p.q - 1) + k;
    return Math.floor(n / 4) + 'Q' + (n % 4 + 1);
  }
  // quarters: [[period, usdM, derived?], ...] in time order
  function trend(quarters) {
    var qs = (quarters || []).filter(function (q) { return isNum(q[1]); });
    if (!qs.length) return null;
    var n = qs.length, last = qs[n - 1];
    var yearAgo = n >= 5 ? qs[n - 5] : null, twoAgo = n >= 9 ? qs[n - 9] : null;
    var selling = qs.filter(function (q) { return q[1] > 0; }).length;
    var span = Math.min(n - 1, 4);
    return {
      period: last[0], quarter: last[1], runRate: last[1] * 4, quartersOfSales: selling,
      yoyPct: yearAgo && yearAgo[1] > 0 ? 100 * (last[1] / yearAgo[1] - 1) : null,
      avgAdd: selling >= 3 && span >= 2 ? (last[1] - qs[n - 1 - span][1]) / span : null,
      addSpan: span,
      priorAvgAdd: twoAgo ? (yearAgo[1] - twoAgo[1]) / 4 : null,
      fourQuarters: n >= 4 ? qs.slice(n - 4).reduce(function (s, q) { return s + q[1]; }, 0) : null
    };
  }
  // The quarter in which the yearly rate reaches `annual` if each quarter adds avgAdd dollars.
  function reach(t, annual) {
    if (!t || !isNum(annual)) return null;
    if (t.runRate >= annual) return { quarters: 0, period: t.period };
    if (!(t.avgAdd > 0)) return { quarters: null, period: null };
    var k = Math.ceil((annual / 4 - t.quarter) / t.avgAdd - 1e-9);
    return k > MAX_QUARTERS ? { quarters: null, period: null } : { quarters: k, period: addQuarters(t.period, k) };
  }
  // A quarter as a decimal year at its end: 2027Q4 -> 2028.0, to set beside the engine's peak year.
  function periodYear(period) { var p = parsePeriod(period); return p ? p.y + p.q / 4 : null; }

  return { STEPS: STEPS, MAX_SHARE: MAX_SHARE, MOVED: MOVED, marketed: marketed, modelPeak: modelPeak, peakYear: peakYear, valueAt: valueAt,
    fixedAt: fixedAt, need: need, trend: trend, reach: reach, addQuarters: addQuarters, periodYear: periodYear };
});
