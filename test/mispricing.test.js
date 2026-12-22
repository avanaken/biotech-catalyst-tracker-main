const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../js/mispricing');
const R = require('../js/rnpv');
const sandbox = { window: {} };
require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../data/companies.js'), 'utf8'), sandbox);
const companies = sandbox.window.BT.companies;
// Celcuity as built on 21 Dec 2026, before its full review of 22 Dec 2026. The answers below were worked from that record,
// so it is fixed here: these two tests check the method, and the first test still runs on every live record.
const celc = require('./fixtures/celc-2026-12-21.json');
const company = { ...celc, market: { ...celc.market, price: 64.3 } };
const mutant = 'gedatolisib-2l-pik3ca-mutant', wt = 'gedatolisib-2l-pik3ca-wt';

function near(actual, expected, tol = 1e-5) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < tol, actual + ' vs ' + expected);
}

test('Every program reconciles to the core model, and each unique approval fit reproduces the quote', () => {
  for (const c of companies) {
    const m = M.model(c), v = R.valueCompany(c);
    for (const line of m.lines) {
      for (const after of [false, true]) {
        const s = m.study(line, line, after);
        assert.equal(s.costs, !!v.spending && after);
        near(s.value(), s.costs ? v.spending.perShareAfter : v.perShare);
        if (s.odds.status === 'unique') near(s.value(undefined, s.odds.implied), m.price);
        if (s.approved) assert.equal(s.odds.status, 'approved');
      }
      const s = m.study(line);
      for (const [root, fn] of [[s.requiredPeak(), x => s.value(x)], [s.requiredMargin(), x => s.value(undefined, undefined, x)]]) {
        if (root > 0) near(fn(root), m.price, 0.001);
        if (root === 0) assert.ok(fn(0) >= m.price);
      }
      if (!v.spending) assert.ok([4, 5].includes(M.classify(m, s, {base: 1e6, bear: 1e6})));
    }
  }
});

test('CELC quote fits either lower pending approval odds or lower approved sales', () => {
  const m = M.model(company);
  const a = m.lines.find(x => x.id === mutant), sales = m.lines.find(x => x.id === wt);
  const s = m.study(a, sales, false);
  near(s.odds.implied, 17.573654);
  near(m.study(a).odds.implied, 30.848262);
  near(s.requiredPeak(), 1034.555889);
  near(s.value(s.requiredPeak(), 92), 64.3);
  assert.equal(sales.peakSalesUSDm, 1600);
  assert.equal(a.prob, 92);
});

test('Cross-program heatmap respects saved edits, discount rate and issuance', () => {
  const opts = {discountRate: 0.14, overrides: {[mutant]: {approvalPct: 80}, [wt]: {peakSalesUSDm: 1200}}};
  const m = M.model(company, opts);
  const a = m.lines.find(x => x.id === mutant), sales = m.lines.find(x => x.id === wt);
  const s = m.study(a, sales);
  near(s.value(), R.valueCompany(company, opts).spending.perShareAfter);
  const changed = R.valueCompany(company, {...opts, overrides: {[mutant]: {approvalPct: 40}, [wt]: {peakSalesUSDm: 900}}});
  near(s.value(900, 40), changed.spending.perShareAfter);
  const f = m.financial(), v = m.base;
  near(f.headroom, v.equityValue - v.spending.pv - m.price * m.shares);
  near((v.equityValue - v.spending.pv + v.spending.raised) / (m.shares * (1 + f.maxDilution / 100)), m.price);
});
