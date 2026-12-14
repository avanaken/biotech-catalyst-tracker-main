const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../js/conviction'),IV=require('../js/independent'),R=require('../js/rnpv'),F=require('../js/forecast');
const fs=require('node:fs'),vm=require('node:vm'),box={window:{}};
for(const name of ['companies','independent','forecasts']) vm.runInNewContext(fs.readFileSync(require.resolve('../data/'+name+'.js'),'utf8'),box);
const {companies,independent:iv,diligence,forecasts}=box.window.BT;
const near=(x,y,tol=1e-5)=>assert.ok(Math.abs(x-y)<tol,x+' vs '+y);

test('Nine independent challenges are supported, with model results and distinct grades',()=>{
  for(const t of ['RZLT','ZVRA','MLYS','CELC','INVA','APMD','ACAD','LRMR','KYTX']){
    const c=companies.find(x=>x.ticker===t),d=iv[t],review=diligence[t];
    assert.ok(review.sources.length>=2&&d.sources.length>=3);
    const v=R.valueCompany(c),row=C.evaluate(c,v,d,review,'2026-12-14');
    assert.ok(row.score>=0&&row.score<=100);
    assert.equal(row.mid,IV.calc(d,IV.inputs(d),c.market.price).value);
    assert.equal(C.evaluate(c,v,d,null,'2026-12-14').score,null);
  }
});
test('Scores cap upside, exclude inapplicable grades and sort ungraded rows last',()=>{
  const r={clinical:null,commercial:5,competition:5,confidence:5,finance:5};
  assert.equal(C.score(r,80,0),100);
  assert.equal(C.score({...r,finance:0},80,0),null);
  assert.equal(C.score(r,null,0),null);
  assert.equal(C.score(r,-60,-100),50);
  for(const dir of [-1,1])assert.equal(C.sort([{t:'X',a:null},{t:'Y',a:-10}],'a',dir)[1].t,'X');
  const event={date:'2026-12-16',windowEnd:'2026-12-17',importance:'medium'};
  const next=day=>C.next({catalysts:[event]},day).days;
  assert.equal(next('2026-12-14'),2);assert.equal(next('2026-12-17'),0);assert.equal(next('2026-12-18'),null);
});
test('RZLT has four mutually exclusive launch paths, conditional odds and one approval payment',()=>{
  const d=iv.RZLT,p=IV.inputs(d),q=4.2,v=IV.calc(d,p,q);
  near(v.value,1.771676);near(IV.required(d,p,q).peak,401.62672,.001);
  const [both,tumor,chi,neither]=v.branches;
  near(both.weight,.68*.35);near(chi.weight,.32*.12);
  near(IV.calc(d,{...p,odds:0,chiAlone:100},q).value,chi.value);
  near(IV.calc(d,{...p,odds:100,chiWith:0},q).value,tumor.value);
  near(IV.calc(d,{...p,odds:0,chiAlone:0},q).value,neither.value);
  near(IV.calc(d,{...p,odds:100},q).value,2.45,.01);
  for(const [i,b] of [both,tumor,chi].entries()){
    near(b.rows.filter(r=>r.y<p.erosion).reduce((s,r,k)=>s+r.cost-(p.spend+(p.fixed+(i===0?12:0)-p.spend)*Math.min(1,k/6)),0),25,1e-6);
    near(b.issue*b.added,b.raise);
  }
  assert(IV.valid(d,{...p,chiWith:102}));
  assert(IV.valid(iv.KYTX,{...IV.inputs(iv.KYTX),mgOdds:-10}));
  assert(IV.valid(iv.ACAD,{...IV.inputs(iv.ACAD),patent:120}));
});
test('Company history includes approved products and the independent cases before the event',()=>{
  const saved=forecasts.valuations.find(s=>s.date==='2026-12-14').values;
  assert.equal(Object.keys(saved).length,147);
  assert.equal(Object.values(saved).filter(v=>v[5]!=null).length,17);
  near(saved.ACAD[5],14.72,.01);near(saved.KYTX[5],1.14,.01);
  near(saved.RZLT[5],1.771676);
});
test('Comparison uses the first nonstale close in the window and preserves missing names',()=>{
  const snap=(date,values)=>({date,values});
  const a={valuations:[snap('2027-01-01',{A:['2026-12-31',12,15],B:['2026-12-31',7,10]}),
    snap('2027-01-31',{A:['2027-01-29',9]}),snap('2027-02-01',{A:['2027-02-01',14]}),
    snap('2027-02-10',{A:['2027-02-10',8],B:['2027-02-10',12]})]};
  assert.equal(F.comparisons(a,'2027-01-01',30,'2027-01-31')[0].status,'Pending');
  const [x,y]=F.comparisons(a,'2027-01-01',30,'2027-02-11');
  assert.equal(x.close,14);assert.equal(x.target,'2027-01-31');
  assert.equal(y.status,'Missing');assert.equal(y.close,null);
});
