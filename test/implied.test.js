const test = require('node:test');
const assert = require('node:assert/strict');
const RNPV = require('../js/rnpv.js');
const {solve} = require('../js/implied.js');

function fixture(stage='Phase 1') {
  return {
    market:{price:160, sharesDilutedM:1, sharesBasicM:0.8, cashUSDm:200},
    assets:[{id:'a', stage, pos:{approvalPct:30}, launchYear:2027, yearsToPeak:0,
      milestonesUSDm:120, remainingDevCostUSDm:100}]
  };
}
const opts = {valuationDate:2027, discountRate:0.1, taxRate:0};
const approx = (a,b) => assert.ok(Number.isFinite(a) && Math.abs(a-b) < 1e-8, a+' vs '+b);

function reprice(company, id, approvalPct, options) {
  const overrides = {...options.overrides, [id]:{...options.overrides?.[id], approvalPct}};
  return RNPV.valueCompany(company, {...options, overrides});
}

test('each development cost breakpoint permits two solutions and one shared endpoint', () => {
  for (const [stage,kink] of [['Phase 1',40],['Preclinical',40],['Phase 2',50]]) {
    const c = fixture(stage);
    const atKink = reprice(c,'a',kink,opts).perShare;
    c.market.price = (atKink + reprice(c,'a',0,opts).perShare) / 2;
    const x = solve(c,'a',opts);
    assert.equal(x.status,'multiple');
    assert.equal(x.implied,null);
    assert.equal(x.gap,null);
    assert.equal(x.decreasing,true);
    assert.equal(x.roots.length,2);
    approx(x.roots[0],kink/2);
    assert.ok(x.roots[1]>kink);
    for (const p of x.roots) approx(reprice(c,'a',p,opts).perShare,c.market.price);
    c.market.price = atKink;
    assert.deepEqual(solve(c,'a',opts).roots,[kink]);
  }
});

test('out-of-range quotes stay unmatched while exact 0% and 100% fits are valid', () => {
  const c = fixture('Phase 3');
  for (const p of [0,100]) {
    c.market.price = reprice(c,'a',p,opts).perShare;
    const x = solve(c,'a',opts);
    assert.equal(x.status,'unique');
    assert.equal(x.implied,p);
    approx(x.gap,30-p);
    c.market.price += p ? 1 : -1;
    const outside = solve(c,'a',opts);
    assert.equal(outside.status,p ? 'above' : 'below');
    assert.deepEqual(outside.roots,[]);
    assert.equal(outside.implied,null);
  }
});

test('flat segments have no identifiable single approval probability', () => {
  const c = fixture();
  c.assets[0].milestonesUSDm = 0;
  c.market.price = reprice(c,'a',100,opts).perShare;
  const x = solve(c,'a',opts);
  assert.equal(x.status,'flat');
  assert.deepEqual(x.intervals,[[40,100]]);
  assert.deepEqual(x.roots,[]);
  assert.equal(x.implied,null);
  c.assets[0].stage = 'Phase 3';
  assert.deepEqual(solve(c,'a',opts).intervals,[[0,100]]);
});

test('saved edits across the whole pipeline and financing reprice at the solved odds', () => {
  const c = fixture('Phase 3');
  c.assets[0].econ = {netMarginPct:35};
  c.assets.push({...c.assets[0], id:'b'});
  c.market.debtUSDm = 20;
  c.valuation = {otherAssetsUSDm:10};
  c.spending = {annualUSDm:20, untilYear:2031, raiseUSDm:300};
  const options = {...opts, taxRate:0.22, discountRate:0.14,
    overrides:{a:{approvalPct:21, peakSalesUSDm:340},b:{approvalPct:55, peakSalesUSDm:22}}};
  const target = reprice(c,'a',61,options);
  c.market.price = (target.equityValue-target.spending.pv)/c.market.sharesDilutedM;
  const original = structuredClone({c,options});
  const base = RNPV.valueCompany(c,options);
  assert.equal(base.spending.issueBasis,'model');
  const after = solve(c,'a',options,base,'after');
  const before = solve(c,'a',options,base);
  approx(after.current,21);
  approx(after.implied,61);
  approx(after.gap,-40);
  assert.ok(before.implied < after.implied);
  approx(reprice(c,'a',before.implied,options).perShare,c.market.price);
  const fit = reprice(c,'a',after.implied,options);
  assert.equal(fit.spending.issueBasis,'price');
  approx(fit.spending.perShareAfter,c.market.price);
  assert.deepEqual({c,options},original);
});

test('after-cost range includes the interior minimum when new shares sell below the quote', () => {
  const c = fixture('Phase 3');
  Object.assign(c.market,{price:5,cashUSDm:1});
  Object.assign(c.assets[0],{milestonesUSDm:2,remainingDevCostUSDm:0});
  c.spending = {annualUSDm:9*Math.log(1.1)/(1-1/1.1),untilYear:2028,raiseUSDm:1};
  const x = solve(c,'a',opts,undefined,'after');
  approx(x.min,-4);
  approx(x.max,-3.5);
  assert.equal(x.status,'above');
});

test('missing inputs, static cost snapshots and approved indications stay distinct', () => {
  const c = fixture();
  c.gapCase = {valueAfterCosts:150};
  assert.equal(solve(c,'a',opts,undefined,'after').status,'missing');
  assert.equal(solve(c,'unknown',opts).status,'missing');
  c.assets[0].stage = 'Approved';
  assert.equal(solve(c,'a',opts).status,'approved');
  c.assets[0].stage = 'Phase 3';
  c.market.price = null;
  assert.equal(solve(c,'a',opts).status,'missing');
  c.market.price = 160;
  delete c.market.sharesDilutedM;
  assert.equal(solve(c,'a',opts).status,'unique');
  delete c.market.sharesBasicM;
  assert.equal(solve(c,'a',opts).status,'missing');
});

test('all solutions from the published companies reproduce the quote in the engine', () => {
  global.window = {};
  require('../data/companies.js');
  for (const c of window.BT.companies) {
    const base = RNPV.valueCompany(c);
    for (const a of c.assets) {
      for (const basis of ['before','after']) {
        const x = solve(c,a.id,{},base,basis);
        for (const p of x.roots) {
          assert.ok(p>=0 && p<=100);
          const fit = reprice(c,a.id,p,{});
          approx(basis==='before' ? fit.perShare : fit.spending.perShareAfter,c.market.price);
        }
        if (x.status==='above') assert.ok(x.max < x.price);
        if (x.status==='below') assert.ok(x.min > x.price);
      }
    }
  }
});
