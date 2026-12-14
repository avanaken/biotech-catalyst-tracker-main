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
const {companies,independent:records}=sandbox.window.BT;
const near=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol,String(a)+' vs '+b);
const price=t=>companies.find(c=>c.ticker===t).market.price;
const run=(t,i=1,q=price(t))=>iv.calc(records[t],iv.inputs(records[t],i),q);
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
      for(const state of v.branches?.slice(0,3)??[v]){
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
        near(v.branches[3].value,Math.max(0,(v.cash-p.fallback)/d.shares));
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
