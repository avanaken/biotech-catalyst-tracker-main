const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const vm=require('node:vm');
const F=require('../js/forecast');
const R=require('../js/rnpv');
const engine=import('../scripts/build-forecasts.mjs');

function company() {
  return {
    ticker:'TEST',market:{price:8,priceDate:'2026-12-11',sharesDilutedM:45,cashUSDm:200,debtUSDm:4},
    assets:[{id:'test-a',drug:'therapy',indication:'A',stage:'Phase 3',pos:{approvalPct:35,nextCatalystPct:50},
      launchYear:2028,loeYear:2040,peakSalesUSDm:1000,econ:{netMarginPct:45},remainingDevCostUSDm:40}],
    catalysts:[{assetId:'test-a',event:'Results from randomized trial',type:'Phase 3 readout',
      date:'2027-01-15',windowEnd:'2027-01-15',dateLabel:'January 15',certainty:'fixed',
      winLooksLike:'Significant improvement on primary endpoint',sourceUrl:'https://example.org/plan',posPct:60}]
  };
}
const date=d=>new Date(d+'T18:00:00Z');
const empty=()=>({snapshots:[],outcomes:[]});
const report=(key,kind='event',outcome='yes')=>({kind,key,date:'2027-01-16',outcome,source:'https://example.org/report',note:'Published evidence.'});
const asof='2027-02-01';

test('New York captures are immutable, idempotent and deterministic',async t=>{
  const {build}=await engine;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'forecast-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const src=path.join(dir,'src','forecasts');
  fs.mkdirSync(src,{recursive:true});
  fs.writeFileSync(path.join(src,'outcomes.json'),'[]');
  fs.writeFileSync(path.join(dir,'companies.js'),'window.BT={companies:'+JSON.stringify([company()])+'}');
  const when=new Date('2026-12-15T03:00Z');
  const original=build(dir,'--capture',when);
  assert.equal(original.snapshots[0].date,'2026-12-14');
  const output=path.join(dir,'forecasts.js'), content=fs.readFileSync(output,'utf8');
  fs.unlinkSync(path.join(dir,'companies.js'));
  build(dir,'--capture',when); // never overwrite an intraday checkpoint
  build(dir,'--check',when);
  build(dir,'',when);
  assert.equal(fs.readFileSync(output,'utf8'),content);
  assert.throws(()=>build(dir,'--capture',date('2026-12-13')),/date/);
  assert.throws(()=>build(dir,'--date',when));
  fs.writeFileSync(output,'stale');
  assert.throws(()=>build(dir,'--check',when),/Regenerate/);
  const name=path.join(src,'2026-12-14.json');
  const old=JSON.parse(fs.readFileSync(name));
  old.rows[0].approval++;
  fs.writeFileSync(name,JSON.stringify(old));
  assert.throws(()=>build(dir,'',when),/Frozen/);
});

test('next-event odds belong to the named calendar question, independent of approval',async()=>{
  const {capture}=await engine, c=company(), d=empty();
  c.assets.push({...c.assets[0],id:'test-b',stage:'Approved'});
  c.catalysts.unshift({...c.catalysts[0],date:'2026-06-01',windowEnd:'2026-06-30',posPct:99});
  const s=capture([c],d,date('2026-12-14'));
  d.snapshots.push(s);
  assert.equal(s.rows.length,1);
  const [a]=F.rows(d,'approval',[],asof), [e]=F.rows(d,'event',[],asof);
  assert.equal(a.pct,35); assert.equal(e.pct,60); assert.equal(e.modelNext,50);
  assert.equal(e.eligible,true);
  assert.ok(Math.abs(e.rnpv-R.valueCompany(c).byId['test-a'].rNPV)<1e-5);
  assert.equal(F.stats([e]).brier,null);
  assert.equal(F.movement(e,10,'2026-12-14'),null);
  assert.equal(F.movement(e,10,'2026-12-15'),25);
  c.market.priceDate='2026-12-20';
  assert.throws(()=>capture([c],d,date('2026-12-15')),/quote date/);
});

test('no repeat on quote-only changes except pre-event checkpoints',async()=>{
  const {capture}=await engine, c=company(), d=empty();
  d.snapshots.push(capture([c],d,date('2026-12-14')));
  c.market.price=9;
  assert.equal(capture([c],d,date('2026-12-18')).rows.length,0);
  d.snapshots.push(capture([c],d,date('2027-01-08')));
  assert.equal(d.snapshots.at(-1).rows[0].price,9);
  assert.equal(capture([c],d,date('2027-01-09')).rows.length,0);
  assert.equal(capture([c],d,date('2027-01-14')).rows.length,1);
});

test('rolling deadlines share one question and only the latest eligible estimate counts',async()=>{
  const {capture}=await engine,d=empty(),c=company();
  d.snapshots.push(capture([c],d,date('2026-12-14')));
  c.catalysts[0].date=c.catalysts[0].windowEnd='2027-01-19';
  c.catalysts[0].posPct=80;
  d.snapshots.push(capture([c],d,date('2027-01-05')));
  c.catalysts[0].posPct=99;
  d.snapshots.push(capture([c],d,date('2027-01-15')));
  const key=d.snapshots[0].rows[0].eventId;
  assert.ok(d.snapshots.every(s=>s.rows[0].eventId===key));
  d.outcomes.push(report(key),report('TEST/test-a','approval','no'));
  const events=F.rows(d,'event',[report(key,'event','no')],asof);
  assert.deepEqual(events.map(x=>x.counted),[false,true,false]);
  const result=F.stats(events.concat(events));
  assert.equal(result.n,1);
  assert.ok(Math.abs(result.brier-.04)<1e-10);
  assert.equal(result.bias,-20);
  assert.equal(result.bins[4].observed,100);
  const approvals=F.rows(d,'approval',[],asof);
  assert.equal(F.stats(approvals).bias,35);
  assert.throws(()=>F.stats(events.concat(approvals)),/separately/);
  assert.equal(F.stats(F.rows(d,'event',[],'2027-01-14')).n,0);
});

test('vague, open, unsourced and retrospective events never automatically earn credit',async()=>{
  const {capture}=await engine;
  for (const edit of [{certainty:'estimated'},{type:'Medical meeting'},{sourceUrl:'javascript:void(0)'},
    {date:'2026-12-14'},{dateLabel:'Q4 2026',certainty:'guided'},{posPct:null},{winLooksLike:'A good update'}]) {
    const c=company(),d=empty();
    Object.assign(c.catalysts[0],edit);
    d.snapshots.push(capture([c],d,date('2026-12-14')));
    const e=F.rows(d,'event',[],asof)[0];
    assert.ok(!e.eligible && e.note);
    assert.ok(F.validate(d,report(e.key),asof));
    assert.equal(F.stats(F.rows(d,'event',[report(e.key,'event','void')],asof)).n,0);
  }
});

test('results require a dated, sourced and previously recorded question',async()=>{
  const {capture}=await engine,d=empty();
  d.snapshots.push(capture([company()],d,date('2026-12-14')));
  const r=report(d.snapshots[0].rows[0].eventId);
  assert.equal(F.validate(d,r,asof),'');
  for (const bad of [{key:'other'},{date:'2026-12-14'},{date:'2027-02-30'},{date:'2027-02-04'},
    {source:'http://example.org'},{note:''},{outcome:'maybe'},{kind:'approval'}]) {
    assert.ok(F.validate(d,{...r,...bad},asof));
  }
});

test('Dec 14 baseline separates the previously disclosed upLIFT signal from eventual approval',()=>{
  const box={window:{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../data/forecasts.js'),'utf8'),box);
  const s=box.window.BT.forecasts.snapshots.find(x=>x.date==='2026-12-14');
  assert.equal(s.rows.length,377);
  const r=s.rows.find(x=>x.ticker==='RZLT'&&x.assetId==='ersodetug-tumor-hyperinsulinism');
  assert.equal(r.start,'2026-12-16');
  assert.equal(r.approval,75);
  assert.equal(r.next,96);
  assert.equal(r.eligible,false);
  assert.match(r.note,/13 of 16/);
});
