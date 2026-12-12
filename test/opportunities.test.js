const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../js/opportunities.js');
const engine = require('../js/rnpv.js');

global.window = {};
require('../data/companies.js');
require('../data/opportunities.js');
const {companies, opportunities:{entries, reviews}} = window.BT;
const grades = {human:3, advantage:4, novelty:2, market:5, runway:1};

function company() {
  const a = {id:'first', stage:'Phase 2', pos:{approvalPct:22}, launchYear:2031, loeYear:2041,
    econ:{netMarginPct:45}, peakSalesUSDm:1400, remainingDevCostUSDm:120};
  return {market:{price:8, priceDate:'2026-12-10', sharesDilutedM:50, cashUSDm:300},
    spending:{annualUSDm:45, untilYear:2031, raiseUSDm:125}, assets:[a, {...a, id:'other'}]};
}
function near(actual, expected) {
  assert.ok(Math.abs(actual-expected) < 1e-8, actual+' differs from '+expected);
}

test('change one indication with saved edits, financing and the selected discount rate', () => {
  const c = company();
  const options = {discountRate:0.14, valuationDate:2026.9,
    overrides:{first:{peakSalesUSDm:1700, approvalPct:25}, other:{approvalPct:70}}};
  const original = structuredClone({c, options});
  const before = engine.valueCompany(c, options);
  const changed = structuredClone(options);
  changed.overrides.first.approvalPct = 35;
  const after = engine.valueCompany(c, changed);
  const x = O.scenario(c, 'first', options, before);
  assert.equal(x.from, 25);
  assert.equal(x.to, 35);
  near(x.delta, after.pipelineRNPV - before.pipelineRNPV);
  near(x.current, before.byId.first.rNPV);
  near(x.perShare, x.delta / 50);
  near(x.percent, 100 * x.perShare / 8);
  near(x.after, after.spending.perShareAfter - before.spending.perShareAfter);
  assert.deepEqual({c, options}, original);
});

test('cap approval probability at 100%, leaving incomplete tests ungraded', () => {
  const c = company();
  const x = O.scenario(c, 'first', {overrides:{first:{approvalPct:95}}});
  assert.equal(x.to, 100);
  assert.equal(O.rating(grades, x).total, null);
  assert.equal(O.scenario(c, 'missing'), null);
  assert.equal(O.scenario(c, 'first', {overrides:{first:{approvalPct:100}}}), null);
  c.assets[0].stage = 'Approved';
  assert.equal(O.scenario(c, 'first'), null);
});

test('retain negative changes and leave missing price, shares and financing blank', () => {
  const c = company();
  c.assets[0].peakSalesUSDm = 0;
  c.market.price = null;
  delete c.spending;
  const x = O.scenario(c, 'first');
  assert.ok(x.delta < 0 && x.perShare < 0);
  assert.equal(x.percent, null);
  assert.equal(x.after, null);
  assert.equal(O.rating(grades, x).total, null);
  delete c.market.sharesDilutedM;
  assert.equal(O.scenario(c, 'first').perShare, null);
});

test('six weighted grades, with explicit thresholds and no inferred funding grade', () => {
  const change = percent => ({percent, from:15, to:25});
  for (const [pct, grade] of [[-3,1],[0,1],[1,2],[3,3],[7,4],[15,5]]) {
    const result = O.rating(grades, change(pct));
    assert.equal(result.values.sensitivity, grade);
    assert.equal(result.total, 15 + 16 + 6 + 15 + 2 + grade*3);
  }
  assert.equal(O.rating({...grades, runway:null}, change(35)).total, null);
  assert.equal(O.rating(Object.fromEntries(O.factors.map(([key])=>[key,5])), change(15)).total, 100);
});

test('research requires attributable sources, one model at most and valid evidence grades', () => {
  const r = entries[0];
  for (const invalid of [{sources:[]}, {sources:[{label:'source',url:'http://example.org'}]},
    {ai:5}, {scores:{...grades,human:6}}, {assetId:'a',quickDrug:'b'}, {risk:''}]) {
    assert.throws(() => O.validate({...r,...invalid}));
  }
});

test('published review IDs are unique and model links resolve to the specified indication', () => {
  const ids = new Set(entries.map(r=>r.id));
  assert.equal(ids.size, entries.length);
  const picked = new Set();
  for (const w of reviews) {
    assert.ok(w.picks.length <= 10);
    for (const id of w.picks) {
      assert.ok(ids.has(id) && !picked.has(id), id);
      picked.add(id);
    }
  }
  for (const r of entries) {
    O.validate(r);
    if (!r.quickDrug && !r.assetId) continue;
    const c = r.quick?.company || companies.find(c=>c.ticker===r.ticker);
    const id = r.quick?.id || r.assetId;
    const a = c?.assets.find(a=>a.id===id);
    assert.ok(a, r.id);
    if (r.quickDrug) assert.equal(a.drug, r.quickDrug);
    const base = engine.valueCompany(c);
    const x = O.scenario(c, id, {}, base);
    if (base.byId[id].loa === 1) assert.equal(x, null);
    else {
      const adjusted = engine.valueCompany(c, {overrides:{[id]:{approvalPct:x.to}}});
      near(x.delta, adjusted.pipelineRNPV - base.pipelineRNPV);
    }
  }
});
