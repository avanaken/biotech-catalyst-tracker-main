const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../js/rnpv.js');
const {cases, peer} = require('../js/scenarios.js');

function fixture() {
  const a = {id:'drug', stage:'Phase 2', pos:{approvalPct:20, nextCatalystPct:50},
    launchYear:2031, loeYear:2041, econ:{netMarginPct:50}, peakSalesUSDm:2000, remainingDevCostUSDm:200};
  const c = {
    market:{price:7, sharesDilutedM:35, sharesBasicM:30, cashUSDm:90, debtUSDm:40},
    valuation:{otherAssetsUSDm:15},
    spending:{annualUSDm:45, untilYear:2031, raiseUSDm:125},
    assets:[a, {...a,id:'other',stage:'Approved',peakSalesUSDm:250,remainingDevCostUSDm:0}]
  };
  const opts = {valuationDate:2026.9, discountRate:0.14, taxRate:0.25, overrides:{
    drug:{approvalPct:24, nextCatalystPct:60, peakSalesUSDm:1800},
    other:{peakSalesUSDm:145}
  }};
  return {c,opts};
}

const near = (a,b) => assert.ok(Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<1e-8,a+' vs '+b);

function reprice(c,opts,id,pct,peak) {
  const overrides = {...opts.overrides, [id]:{...opts.overrides[id], approvalPct:pct, peakSalesUSDm:peak}};
  return engine.valueCompany(c,{...opts,overrides});
}

function checkBranch(x,id,expected,base) {
  near(x.value,expected.byId[id].rNPV);
  near(x.delta,expected.pipelineRNPV-base.pipelineRNPV);
  near(x.equity,expected.equityValue);
  near(x.before,expected.perShare);
  near(x.after,expected.spending.perShareAfter);
  near(x.changeBefore,expected.perShare-base.perShare);
  near(x.changeAfter,expected.spending.perShareAfter-base.spending.perShareAfter);
  near(x.newShares,expected.spending.newShares);
  assert.equal(x.issuance,expected.spending.issueBasis);
}

test('default event tree preserves saved edits and reprices financing for each outcome', () => {
  const {c,opts} = fixture();
  const base = engine.valueCompany(c,opts), v = base.byId.drug;
  const x = cases(c,'drug',opts,{},base);
  assert.equal(x.split,true);
  near(x.probability,60);
  near(x.base.pct,24);
  near(x.bull.pct,40);
  near(x.base.peak,1800);
  near(x.bull.value,v.rNPVIfHit);
  near(x.bear.value,v.rNPVIfMiss);
  near(x.bull.value*v.pNext+x.bear.value*(1-v.pNext),v.rNPV);
  near(x.bear.before*(1-v.pNext)+x.bull.before*v.pNext,base.perShare);
  checkBranch(x.base,'drug',base,base);
  assert.equal(x.bear.issuance,'model');
  assert.equal(x.bull.issuance,'price');
  for (const branch of [x.bear,x.bull]) {
    const price = Math.min(branch.before,c.market.price);
    const issued = c.spending.raiseUSDm/price;
    near(branch.newShares,issued);
    near(branch.after,(branch.equity-base.spending.pv+c.spending.raiseUSDm)/(35+issued));
    near(branch.changeAfter,branch.after-base.spending.perShareAfter);
  }
});

test('a failed catalyst retains committed costs even when peak sales are edited', () => {
  const {c,opts} = fixture();
  opts.overrides.drug.approvalPct = 36;
  const base = engine.valueCompany(c,opts);
  const x = cases(c,'drug',opts,{bear:{pct:0,peak:0}});
  near(x.bear.value,base.byId.drug.rNPVIfMiss);
  assert.ok(x.bear.value < reprice(c,opts,'drug',0,0).byId.drug.rNPV);
  near(x.bear.value*0.4+x.bull.value*0.6,base.byId.drug.rNPV);
});

test('editing bear, base and bull reprices one line without changing saved assumptions', () => {
  const {c,opts} = fixture();
  const edits = {bear:{pct:5,peak:425},base:{pct:34,peak:1350},bull:{pct:80,peak:2450}};
  const base = engine.valueCompany(c,opts);
  const original = structuredClone({c,opts,edits,base});
  const x = cases(c,'drug',opts,edits,base);
  for (const [key,{pct,peak}] of Object.entries(edits)) {
    checkBranch(x[key],'drug',reprice(c,opts,'drug',pct,peak),base);
  }
  assert.deepEqual({c,opts,edits,base},original);
  near(cases(c,'drug',opts).base.value,base.byId.drug.rNPV);
});

test('inconsistent or degenerate next-event odds use approval endpoints', () => {
  const {c,opts} = fixture();
  for (const next of [15,0,100]) {
    opts.overrides.drug.nextCatalystPct = next;
    const x = cases(c,'drug',opts);
    assert.equal(x.split,false);
    near(x.bear.pct,0);
    near(x.bull.pct,100);
    for (const branch of [x.bear,x.bull]) {
      checkBranch(branch,'drug',reprice(c,opts,'drug',branch.pct,1800),engine.valueCompany(c,opts));
    }
  }
});

test('negative equity and spending remain visible when financing is unavailable', () => {
  const {c,opts} = fixture();
  c.market.debtUSDm = 2000;
  const x = cases(c,'drug',opts);
  assert.ok(x.bear.before<0 && x.bear.after<x.bear.before);
  assert.equal(x.bear.issuance,'unsold');
  assert.equal(x.bear.newShares,0);
  near(x.bear.after,(x.bear.equity-engine.valueCompany(c,opts).spending.pv)/35);
});

test('missing coverage is explicit and static gap estimates never become financing scenarios', () => {
  const {c,opts} = fixture();
  assert.equal(cases(c,'unknown',opts),null);
  assert.equal(cases(c,'other',opts),null);
  assert.equal(peer(c,'unknown',10,0,opts),null);
  delete c.spending;
  c.gapCase = {valueAfterCosts:8};
  delete c.market.sharesDilutedM;
  const x = cases(c,'drug',opts).bull;
  near(x.before,x.equity/30);
  assert.equal(x.after,null);
  assert.equal(x.changeAfter,null);
  assert.equal(x.newShares,null);
  delete c.market.sharesBasicM;
  const y = cases(c,'drug',opts).bull;
  assert.equal(y.before,null);
  assert.equal(y.changeBefore,null);
  assert.ok(Number.isFinite(y.value));
});

test('peer changes are independent of the baseline, cap probabilities, and preserve approved status', () => {
  const {c,opts} = fixture();
  const base = engine.valueCompany(c,opts);
  const original = structuredClone({c,opts,base});
  for (const [id,points,sales,pct,peak,capped] of [
    ['drug',10,-20,34,1440,false],
    ['drug',99,-100,100,0,true],
    ['drug',-45,10,0,1980,true],
    ['other',-25,-25,100,108.75,false]
  ]) {
    const x = peer(c,id,points,sales,opts,base);
    assert.equal(x.approved,id==='other');
    assert.equal(x.capped,capped);
    near(x.pct,pct);
    near(x.peak,peak);
    near(x.initialPct,base.byId[id].loa*100);
    near(x.initialPeak,opts.overrides[id].peakSalesUSDm);
    checkBranch(x,id,reprice(c,opts,id,pct,peak),base);
  }
  near(peer(c,'drug',0,0,opts).delta,0);
  assert.deepEqual({c,opts,base},original);
});

test('invalid approval odds, peak sales and peer changes are rejected', () => {
  const {c,opts} = fixture();
  for (const branch of ['bear','base','bull']) {
    for (const invalid of [{pct:-1},{pct:101},{pct:NaN},{peak:-1},{peak:Infinity},{peak:NaN}])
      assert.throws(()=>cases(c,'drug',opts,{[branch]:invalid}),RangeError);
  }
  for (const [points,sales] of [[NaN,0],[0,Infinity],[0,-101]])
    assert.throws(()=>peer(c,'drug',points,sales,opts),RangeError);
});

test('at a zero discount rate undiscounted corporate spending equals the annual flow times years', () => {
  const {c,opts} = fixture();
  opts.discountRate = 0;
  const sp = engine.spendingForEquity(c,350,opts);
  near(sp.pv,45*(2031-2026.9));
  near(sp.perShareAfter,(350-sp.pv+125)/(35+125/7));
  near(cases(c,'drug',opts).base.after,engine.valueCompany(c,opts).spending.perShareAfter);
});

test('every published default event tree reconciles to the existing model', () => {
  global.window = {};
  require('../data/companies.js');
  for (const c of window.BT.companies) {
    const base = engine.valueCompany(c);
    for (const a of c.assets) {
      const x = cases(c,a.id,{},{},base);
      if (a.stage==='Approved') {
        assert.equal(x,null);
        continue;
      }
      const v = base.byId[a.id];
      near(x.base.value,v.rNPV);
      if (x.split) {
        near(x.bull.value,v.rNPVIfHit);
        near(x.bear.value,v.rNPVIfMiss);
        near(x.bull.value*v.pNext+x.bear.value*(1-v.pNext),v.rNPV);
      }
      for (const branch of [x.bear,x.base,x.bull]) {
        assert.ok(Number.isFinite(branch.value));
        if (base.spending) assert.ok(Number.isFinite(branch.after));
        else assert.equal(branch.after,null);
      }
    }
  }
});
