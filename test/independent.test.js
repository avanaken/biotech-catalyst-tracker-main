const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const iv=require('../js/independent');
const root=path.resolve(__dirname,'..');
const sandbox=vm.createContext({window:{}});
for(const file of ['companies','independent']){
  vm.runInContext(fs.readFileSync(path.join(root,'data',file+'.js'),'utf8'),sandbox);
}
const {companies,independent:records,diligence}=sandbox.window.BT;
const near=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol,String(a)+' vs '+b);
const price=t=>companies.find(c=>c.ticker===t).market.price;
const run=(t,i=1,q=price(t))=>iv.calc(records[t],iv.inputs(records[t],i),q);
const coverage=require('../data/src/coverage.json');
const expansion=new Set([...coverage.first,...coverage.added]);
test('the 47 additions and original five have sourced independent valuations and reviews',()=>{
  assert.equal(coverage.added.length,47);
  assert.equal(expansion.size,48);
  assert.deepEqual(coverage.first.filter(t=>!coverage.added.includes(t)),['GERN']);
  for(const t of expansion){
    const d=records[t],r=diligence[t];
    assert.ok(d&&r,t);
    assert.ok(['Commercial','Filed','Clinical'].includes(d.lane),t);
    assert.ok(new Set(d.sources.map(pair=>pair[1])).size>=3,t);
    assert.ok(r.sources.length>=2&&r.test&&r.driver,t);
    const [lo,mid,hi]=[0,1,2].map(i=>run(t,i).value);
    assert.ok(lo<=mid&&mid<=hi,t);
  }
});
test('financing sensitivity changes issuance without repricing the operating plan',()=>{
  for(const t of expansion){
    const d=records[t],p=iv.inputs(d),q=price(t),b=run(t);
    const stress=iv.financing(d,p,q);
    if(d.noRaise){assert.equal(stress,null);continue;}
    assert.ok(stress.lower<=b.value+1e-8&&b.value<=stress.higher+1e-8,t);
    const h=run(t,1,2*q);
    if(b.branches){
      for(const [i,path] of b.branches.slice(0,-1).entries()){
        near(h.branches[i].pv,path.pv);near(h.branches[i].need,path.need);
      }
    }else near(h.pv,b.pv);
    near(h.need,b.need);near(h.value,stress.higher);
    if(!b.raise){near(stress.lower,b.value);near(stress.higher,b.value);}
  }
  const d=records.ACET,p=iv.inputs(d),z=iv.financing(d,p,2);
  assert.ok(z.higher>z.lower);
  assert.equal(iv.financing(d,p,null),null);
});
test('Geron charges US royalties once and stops at the applicable repayment cap',()=>{
  const d=records.GERN,p=iv.inputs(d);
  const total=peak=>iv.calc(d,{...p,peak,erosion:2045},.8916).rows.reduce((s,r)=>s+r.royalty,0);
  near(run('GERN').rows[0].royalty,run('GERN').rows[0].main*.93*.0775);
  near(total(500),218);
  near(total(5000),174.25);
  near(run('GERN').cash,337.5-125-6);
});
test('Atara approval milestone appears once and only benefits the launch branch',()=>{
  const d=records.ATRA,p=iv.inputs(d),v=run('ATRA');
  assert.deepEqual(v.rows.filter(r=>r.extra>0).map(r=>[r.y,r.extra]),[[2027,31]]);
  near(iv.calc(d,{...p,odds:0},10).value,v.failure);
  near(iv.calc({...d,milestone:0},p,10).failure,v.failure);
});
test('enGene weights launch timing after funding each separate path',()=>{
  const d=records.ENGN,p=iv.inputs(d),q=1.88,v=iv.calc(d,p,q);
  const [onTime,delayed,noLaunch]=v.branches;
  near(onTime.weight,.385);near(delayed.weight,.165);near(noLaunch.weight,.45);
  near(v.cash,204.075);near(v.value,1.33272,.00001);
  near(onTime.need,63.74,.01);near(delayed.need-onTime.need,140);
  near(onTime.issue,1.504);near(delayed.issue,.8*delayed.pre/d.shares);
  near(v.need,onTime.need*.385+delayed.need*.165);
  near(v.raise,v.need);
  for(const branch of [onTime,delayed]){
    const first=branch.rows.find(r=>r.main>0);
    near(first.cost,p.spend+d.launchPremium+.45);
    near(branch.rows.find(r=>r.y===first.y+4).cost,p.fixed);
    near(branch.rows.find(r=>r.y===p.erosion).main,p.peak*.75);
    near(branch.value,(branch.pre+branch.raise)/(d.shares+branch.added));
  }
  near(iv.calc(d,{...p,delay:0,odds:100},q).value,onTime.value);
  near(iv.calc(d,{...p,delay:100,odds:100},q).value,delayed.value);
  near(iv.calc(d,{...p,odds:0},q).value,noLaunch.value);
  near(iv.calc(d,{...p,odds:0},q).need,0);
  assert.ok(iv.valid(d,{...p,delay:101}));
  assert.ok(iv.valid(d,{...p,erosion:2034}));
  assert.ok(iv.valid(d,{...p,hold:-1}));
});
test('enGene receipts per start reconcile to peak sales and the quoted price',()=>{
  const d=records.ENGN,p=iv.inputs(d),q=1.88,r=iv.required(d,p,q);
  const base=iv.atVolume(d,p,q,1500,168000);
  near(base.peak,252);near(base.value,iv.calc(d,p,q).value);
  near(r.peak,292.703,.001);near(r.patients,1742.28,.01);
  near(iv.atVolume(d,p,q,r.patients,p.unit).value,q);
  near(iv.atVolume(d,p,q,1500,r.peak*1e6/1500).value,q);
  assert.ok(iv.atVolume(d,p,q,1200,p.unit).value<q);
  assert.ok(iv.atVolume(d,p,q,2000,p.unit).value>q);
});
test('compiled independent records match their separate research sources',async()=>{
  const {buildIndependent}=await import('../scripts/build-independent.mjs');
  assert.equal(buildIndependent(path.join(root,'data/src')),fs.readFileSync(path.join(root,'data/independent.js'),'utf8'));
  for(const t of 'ZVRA SNDX APMD INVA CELC URGN VERA IONS MLYS RNAC LRMR SYRE ORKA RLAY'.split(' ')){
    const d=records[t];assert.ok(d?.sources.length>=3,t);
    assert.ok(price(t)>0);
  }
});
test('previous company-wide valuations reconcile at their original quotes',()=>{
  for(const [t,q,bear,base,bull] of [
    ['ZVRA',9.21,6.21,10.71,17.60],['INVA',18.68,11.24,19.28,27.50],
    ['SNDX',9.08,1.98,8.12,17.24],['APMD',16.59,2.18,10.39,39.88]
  ]){
    [bear,base,bull].forEach((target,i)=>near(run(t,i,q).value,target,.005));
  }
});
test('all paths balance, including financing, taxes and failure residuals',()=>{
  for(const [t,d] of Object.entries(records)){
    for(let i=0;i<3;i++){
      const p=iv.inputs(d,i),v=run(t,i);
      assert.equal(iv.valid(d,p),'');
      for(const state of v.branches?.slice(0,-1)??[v]){
        const pv=state.rows.reduce((sum,r)=>{
          near(r.flow,r.gross-r.cost-r.tax-r.royalty-r.reserve);
          return sum+r.flow/(1+p.rate/100)**(r.y-2026.5);
        },0);
        near(state.pv,pv);
        near(state.success,Math.max(0,(pv+d.cash-d.debt+d.adjustment+state.other+state.raise+state.conversion)/(d.shares+state.added)));
      }
      if(v.branches){
        near(v.branches.reduce((n,b)=>n+b.weight,0),1);
        near(v.value,v.branches.reduce((n,b)=>n+b.value*b.weight,0));
        near(v.branches.at(-1).value,Math.max(0,(v.cash-p.fallback)/d.shares));
      }
      near(v.value,v.success*v.prob+v.failure*(1-v.prob));
      assert.ok(Number.isFinite(v.value)&&v.value>=0,t);
    }
  }
});
test('reverse sales and margin independently reproduce the quote or flag an infeasible margin',()=>{
  for(const [t,d] of Object.entries(records)){
    const p=iv.inputs(d),q=price(t),n=iv.required(d,p,q);
    assert.ok(n.peak!=null,t);
    if(n.peak>0)near(iv.calc(d,{...p,peak:n.peak},q).value,q);
    if(n.margin==null)assert.ok(iv.calc(d,{...p,margin:100},q).value<q);
    else if(n.margin>0)near(iv.calc(d,{...p,margin:n.margin},q).value,q);
    if(d.pool)near(n.penetration,100*n.peak*1e6/(p.pool*p.unit*(d.paidYears||1)));
    else assert.equal(n.penetration,null);
  }
});
test('population, failure, missing inputs and zero-rate cases are explicit',()=>{
  const d=records.APMD,p=iv.inputs(d),q=16.59;
  const base=iv.required(d,p,q);
  near(base.patients,171284,1);
  near(iv.required(d,{...p,unit:p.unit*2},q).patients,base.patients/2);
  assert.equal(iv.required(d,{...p,odds:0},q).peak,null);
  assert.equal(iv.required(d,p,null).margin,null);
  assert.equal(iv.required(d,p,1).peak,0);
  assert.ok(iv.valid(d,{...p,peak:NaN}));
  assert.ok(iv.valid(d,{...p,unit:0}));
  assert.ok(iv.valid(d,{...p,odds:101}));
  assert.equal(iv.valid(d,{...p,odds:0}),'');
  const flat=iv.calc(d,{...p,rate:0},q);
  near(flat.pv,flat.rows.reduce((s,v)=>s+v.flow,0));
});
test('funding has dilution and proceeds, and convertibles enter only above strike',()=>{
  const v=run('APMD',1,16.59);
  near(v.raise,124.62);
  near(v.added*v.issue,v.raise);
  assert.equal(run('INVA',1).conversion,0);
  assert.equal(run('INVA',2).conversion,261);
  assert.equal(run('CELC',1,64.30).raise,0);
  assert.ok(run('RNAC',1,5.55).raise>300);
});
test('edits stay local and preserve independent presets and original inputs',()=>{
  const d=records.RNAC,before=JSON.stringify(d),p=iv.inputs(d);
  p.peak*=2;
  assert.ok(iv.calc(d,p,5.55).value>run('RNAC',1,5.55).value);
  assert.equal(JSON.stringify(d),before);
});
