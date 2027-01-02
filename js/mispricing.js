/* All roots reprice the same company. Move only the specified model inputs. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./rnpv'),require('./implied'));
  else root.Mispricing=factory(root.RNPV,root.Implied);
})(typeof self==='undefined'?this:self,function(R,I){
  'use strict';
  const labels=['High-conviction value','Clinical mispricing','Commercial mispricing','Value trap','Speculative breakthrough','Other / inconclusive'];
  const rules=[
    'Independent base and tracker after costs both at least 15% above price, independent bear at or above price, and this line approved or filed.',
    'Late-stage or filed, after-cost company upside at least 15%, and modeled approval at least 15 percentage points above a unique implied fit.',
    'Approved, after-cost upside at least 15% and required sales at least 20% below modeled peak, with a positive sales fit.',
    'Headline company value above price but after-cost value below it.',
    'Early clinical or preclinical, approval odds at most 30%, and company value on full approval at least 50% above price with at least 25% of the quote added by success. Scientific novelty needs separate review.',
    'Insufficient evidence for the other screens. Only the speculative screen can qualify without dynamic cost estimates.'
  ];
  function fit(fn,price,max){
    if(!(price>0))return null;
    if(fn(0)>=price)return 0;
    if(fn(max)<price)return null;
    let lo=0,hi=max;
    for(let i=0;i<40;i++){
      const mid=(lo+hi)/2;
      if(fn(mid)<price)lo=mid;else hi=mid;
    }
    return hi;
  }
  function model(c,opts={},base=R.valueCompany(c,opts)){
    const price=c.market.price,shares=c.market.sharesDilutedM||c.market.sharesBasicM;
    const lines=c.assets.map(a=>{
      const x=opts.overrides?.[a.id];
      return {...a,peakSalesUSDm:x?.peakSalesUSDm??a.peakSalesUSDm,
        prob:base.byId[a.id].loa*100,margin:a.econ.netMarginPct};
    });
    const sp=base.spending;
    const options={...opts,discountRate:base.discountRate};
    function delta(a,peak,prob,margin){
      const v=R.valueAsset({...a,peakSalesUSDm:peak,pos:{...a.pos,approvalPct:prob},econ:{...a.econ,netMarginPct:margin}},options);
      return v.rNPV-base.byId[a.id].rNPV;
    }
    function study(a,sales=a,after=!!sp){
      const costs=!!sp&&after,approved=a.stage==='Approved';
      function value(peak=sales.peakSalesUSDm,prob=a.prob,margin=a.margin){
        let equity=base.equityValue+delta(a,a.id===sales.id?peak:a.peakSalesUSDm,prob,margin);
        if(a.id!==sales.id)equity+=delta(sales,peak,sales.prob,sales.margin);
        return costs?R.spendingForEquity(c,equity,options).perShareAfter:equity/shares;
      }
      const odds=I.solve(c,a.id,opts,base,costs?'after':'before');
      const requiredPeak=()=>fit(x=>value(x),price,1e6);
      const requiredMargin=()=>fit(x=>value(undefined,undefined,x),price,100);
      return {a,sales,approved,costs,odds,value,requiredPeak,requiredMargin};
    }
    // At the quote, cash raised at the quote cancels the new shares. A discounted
    // issue instead consumes part of the PV available for corporate spending.
    function financial(){
      if(!(price>0&&shares>0))return null;
      const capacity=base.equityValue-shares*price;
      if(!sp)return {capacity};
      const headroom=capacity-sp.pv;
      const allowed=(base.equityValue+sp.raised-sp.pv)/price-shares;
      const annuity=sp.annual>0?sp.pv/sp.annual:
        R.spendingForEquity({...c,spending:{...c.spending,annualUSDm:1}},base.equityValue,options).pv;
      return {capacity,annual:annuity>0?capacity/annuity:null,headroom,
        maxDilution:100*allowed/shares,issue:allowed>0&&sp.raise>0?sp.raise/allowed:null};
    }
    return {price,shares,lines,base,study,financial};
  }
  // Every category a program meets, in order of priority. A value trap is a fact about the company and a speculative
  // breakthrough one about the drug, so a program can be both: the first is its main category and the rest are shown beside it.
  function categories(m,s,review){
    const {price:p,base:v}=m,out=[];
    if(!(p>0))return [5];
    const net=v.afterCosts?.perShare;
    if(v.spending&&v.perShare>p&&net!=null&&net<p)out.push(3);
    const late=['Phase 3','Filed'].includes(s.a.stage);
    if(v.spending&&net>=1.15*p){
      if((s.approved||s.a.stage==='Filed')&&review?.base>=1.15*p&&review.bear>=p)out.push(0);
      if(late&&s.odds.status==='unique'&&!s.odds.decreasing&&s.odds.gap>=15)out.push(1);
      if(s.approved){
        const peak=s.requiredPeak();
        if(peak>0&&peak<=.8*s.a.peakSalesUSDm)out.push(2);
      }
    }
    if(!late&&!s.approved&&s.a.prob<=30&&s.odds.atHundred>=1.5*p&&s.odds.atHundred-s.odds.atZero>=.25*p)out.push(4);
    return out.length?out:[5];
  }
  const classify=(m,s,review)=>categories(m,s,review)[0];
  return {model,classify,categories,labels,rules};
});
