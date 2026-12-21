const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../js/coverage'),model=require('../js/rnpv');
const fs=require('node:fs'),vm=require('node:vm'),ctx={window:{}};
for(const file of ['companies','coverage','opportunities'])vm.runInNewContext(fs.readFileSync(require.resolve('../data/'+file+'.js'),'utf8'),ctx);
const data=ctx.window.BT,db=data.coverage;
const ui={companies:data.companies,data,withLive:c=>c,valuationOf:c=>model.valueCompany(c)};
const rows=(mode,g,u=ui)=>C.rows(u,mode,g,'2026-12-15');
test('expanded coverage links unique real programs and keeps existing Geron separate',()=>{
 C.validate(db,ui.companies,data.opportunities.entries);
 assert.ok(ui.companies.length>=200);
 const all=rows('companies');
 assert.equal(C.filter(all,'added').length,47);
 assert.deepEqual(C.sorted(C.filter(all,'focus'),'order',true).map(x=>x.t),['PRQR','ACET','NKTX','LKFT','GERN']);
 assert.ok(all.every(x=>Number.isFinite(x.after)&&x.c.sources.length&&x.c.catalysts.length));
 for(const t of ['PRQR','ACET','NKTX','LKFT'])assert.ok(data.opportunities.entries.some(x=>x.ticker===t&&x.assetId&&!x.quickDrug));
});
test('comparison uses the complete company valuation and an edited asset',()=>{
 const a=rows('technology','rna').find(r=>r.t==='PRQR');
 const changed=rows('technology','rna',{...ui,valuationOf:c=>model.valueCompany(c,{overrides:{[a.a.id]:{approvalPct:85}}})}).find(r=>r.t===a.t&&r.a.id===a.a.id);
 assert.equal(changed.odds,85);assert.notEqual(a.after,changed.after);
 assert.ok(db.areas.length>=10);
 for(const g of db.areas)assert.ok(rows('technology',g.id).length);
 assert.ok(rows('technology','dose').every(x=>x.watch&&x.upside==null));
});
test('launch comparisons exclude missing product data and separate consolidated sales',()=>{
 const all=rows('commercial'),geron=all.find(r=>r.t==='GERN');
 assert.equal(all.length,new Set(all.map(r=>r.t)).size);
 assert.equal(geron.revenue,60.1);assert.equal(geron.growth,C.growth(geron.launch));
 assert.equal(C.growth({sales:10,prior:0}),null);
 assert.equal(C.filter([{growth:25},{growth:26},{coGrowth:70}],'growth').length,1);
 assert.ok(C.filter(all,'growth').every(x=>x.launch&&x.growth>25));
 for(const order of [true,false])assert.equal(C.sorted([{growth:null},{growth:5}],'growth',order)[1].growth,null);
});
test('XBRL rejects nine-month sales, mismatched quarters and alternative comparators',async()=>{
 const {selectFacts}=await import('../scripts/coverage-financials.mjs');
 const fact=(start,end,val,accn='one')=>({start,end,val,accn,form:'10-Q',filed:'2026-11-01'});
 const q=(v)=>fact('2026-07-01','2026-09-30',v*1e6);
 const usd=(...USD)=>({units:{USD}});
 const doc={cik:1,facts:{'us-gaap':{Revenues:usd(q(12),fact('2026-01-01','2026-09-30',90e6),fact('2025-07-01','2025-09-30',42e6,'other')),CostOfRevenue:usd(q(3)),NetCashProvidedByUsedInOperatingActivities:usd(fact('2026-01-01','2026-09-30',-1e6))}}};
 const d=selectFacts(doc,'2026-Q3');
 assert.equal(d.sales,12);assert.equal(d.prior,null);assert.equal(d.grossPct,75);assert.equal(d.cashFlow,-1);
});
