(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./independent'));
  else root.Conviction=factory(root.Independent);
})(typeof self==='undefined'?this:self,function(IV){
  'use strict';
  const factors={clinical:'Clinical',commercial:'Commercial',finance:'Funding',competition:'Differentiation',confidence:'Confidence'};
  const pct=(v,p)=>Number.isFinite(v)&&p>0?100*(v/p-1):null;
  const cap=x=>Math.max(0,Math.min(1,x));
  // The score ranks research priorities, never the probability of an outcome.
  function score(r,base,bear){
    if(!r||!Number.isFinite(base)||!Number.isFinite(bear))return null;
    const vals=Object.keys(factors).filter(k=>!(k==='clinical'&&r[k]===null)).map(k=>r[k]);
    if(vals.some(x=>!Number.isInteger(x)||x<1||x>5))return null;
    return Math.round(30*cap(.5+base/100)+20*cap(1+bear/100)+50*vals.reduce((s,x)=>s+(x-1)/4,0)/vals.length);
  }
  function next(c,day){
    const k=(c.catalysts||[]).filter(k=>k.date&&(k.windowEnd||k.date)>=day&&['high','medium'].includes(k.importance))
      .sort((a,b)=>a.date.localeCompare(b.date)||Number(b.importance==='high')-Number(a.importance==='high'))[0];
    if(!k)return {days:null,event:null};
    return {event:k,days:Math.max(0,Math.round((Date.parse(k.date)-Date.parse(day))/86400000))};
  }
  function evaluate(c,v,d,review,day){
    const {price:p,priceDate}=c.market;
    const [low,mid,high]=d?[0,1,2].map(i=>IV.calc(d,IV.inputs(d,i),p,false).value):[];
    const bear=pct(low,p), base=pct(mid,p), bull=pct(high,p),cost=v.afterCosts?.perShare;
    const tracker=pct(cost,p);
    return {...review,c,t:c.ticker,d,review,p,priceDate,low,mid,high,bear,base,bull,cost,tracker,
      before:v.perShare,basis:v.afterCosts?.basis,score:score(review,base,bear),...next(c,day),
      split:tracker!=null&&base!=null&&(tracker>0)!==(base>0)};
  }
  function sort(rows,field,direction){
    return [...rows].sort((a,b)=>{
      const x=a[field],y=b[field];
      if(x==null||y==null)return (x==null)-(y==null)||a.t.localeCompare(b.t);
      return (typeof x==='string'?x.localeCompare(y):x-y)*direction||a.t.localeCompare(b.t);
    });
  }
  return {factors,score,evaluate,sort,pct,next};
});
