// All ratios here use the same quote and share basis as the detailed company model.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.Coverage=factory();
})(typeof self!=='undefined'?self:this,function(){
  'use strict';
  const finite=Number.isFinite, stages=['Preclinical','Phase 1','Phase 2','Phase 3','Filed','Approved'];
  const growth=r=>r?.prior>0&&finite(r.sales)?100*(r.sales/r.prior-1):r?.reportedGrowth??null;
  function validate(db,companies,entries){
    const records=new Map(companies.map(c=>[c.ticker,c]));
    const lines=new Map(companies.flatMap(c=>c.assets.map(a=>[c.ticker+':'+a.id,a])));
    const unique=(xs,label)=>{ if(new Set(xs).size!==xs.length)throw Error('Duplicate '+label); };
    for(const key of ['first','added']){
      unique(db[key],key);
      for(const t of db[key])if(!records.has(t))throw Error('Missing coverage company '+t);
    }
    unique(db.areas.map(g=>g.id),'technology');
    for(const group of db.areas){
      unique(group.assets,group.id);
      if(group.benchmark&&!group.assets.includes(group.benchmark))throw Error('Invalid evidence benchmark '+group.id);
      for(const id of group.assets)if(!lines.has(id))throw Error('Unmapped technology '+id);
      for(const id of group.watch)if(!entries.some(e=>e.id===id))throw Error('Unmapped watch '+id);
    }
    unique(db.launches.map(o=>o.ticker),'launch anchor');
    for(const e of db.launches){
      if(lines.get(e.ticker+':'+e.assetId)?.stage!=='Approved'||!finite(growth(e))||!finite(e.sales)||!/^https:\/\//.test(e.source))
        throw Error('Invalid commercial comparison '+e.ticker);
    }
  }
  function rows({companies,data,withLive,valuationOf},mode,theme,today){
    const db=data.coverage,entries=data.opportunities.entries,rows=[];
    const group=db.areas.find(g=>g.id===theme);
    const areas=group?[group]:db.areas;
    const themes=new Map();
    for(const g of areas)for(const key of g.assets)themes.set(key,[...(themes.get(key)||[]),g.name]);
    function next(c,id){
      return c.catalysts.filter(k=>(!id||k.assetId===id)&&(k.windowEnd||k.date)>=today).sort((a,b)=>a.date.localeCompare(b.date))[0];
    }
    for(const raw of companies){
      const t=raw.ticker, c=withLive(raw), v=valuationOf(raw), m=c.market;
      const cap=m.price*m.sharesBasicM;
      const common={t,name:c.name,c,price:m.price,priceDate:m.priceDate,before:v.perShare,after:v.afterCosts?.perShare,
        upside:v.afterCosts?.upside==null?null:v.afterCosts.upside*100,stress:v.stress?.perShareAfterCosts,
        cash:cap>0&&finite(m.cashUSDm)&&finite(m.debtUSDm)?100*(m.cashUSDm-m.debtUSDm)/cap:null,
        added:db.added.includes(t),focus:db.first.includes(t),order:db.first.includes(t)?db.first.indexOf(t):100,
        financing:v.spending?.dilution==null?null:v.spending.dilution*100};
      if(mode==='technology'){
        for(const a of c.assets){
          const key=t+':'+a.id,tech=themes.get(key);
          if(!tech)continue;
          const e=entries.find(o=>o.ticker===t&&o.assetId===a.id);
          rows.push({...common,a,subject:a.drug,tech:tech.join(' · '),stage:a.stage,maturity:stages.indexOf(a.stage),
            e,clinical:e?.evidence||a.clinical?.efficacy||a.stageDetail,asset:v.byId[a.id].rNPV,
            test:e?.next||a.competition,ev:next(c,a.id),odds:v.byId[a.id].loa*100});
        }
      }else if(mode==='commercial'){
        const drugs=c.assets.filter(a=>a.stage==='Approved');
        if(!drugs.length)continue;
        const launch=db.launches.find(x=>x.ticker===t);
        const a=drugs.find(a=>a.id===launch?.assetId)||drugs.slice().sort((a,b)=>v.byId[b.id].rNPV-v.byId[a.id].rNPV)[0];
        const f=db.financials[t];
        const same=launch&&(!f||launch.period===f.period)?launch:null;
        rows.push({...common,a,drugs,subject:launch?.product||a.brand||a.drug,launch,f,ev:next(c),
          growth:growth(launch),revenue:launch?.sales,coGrowth:growth(f),sales:f?.sales,
          gross:same?.grossPct??f?.grossPct,grossBasis:same?.grossBasis||f?.grossBasis,
          operating:same?.operating??f?.operating,flow:same?.cashFlow??f?.cashFlow,
          erosion:a.loeYear,launchYear:a.launchYear,asset:v.byId[a.id].rNPV,
          test:launch?.watch||c.thesis.keyDebate,clinical:launch?.signal||a.competition});
      }else if(common.added||common.focus){
        const ev=next(c),a=c.assets.find(a=>a.id===ev?.assetId)||c.assets[0];
        rows.push({...common,ev,a,subject:a.drug,test:c.thesis.keyDebate,clinical:c.oneLiner,stage:a.stage,count:c.assets.length});
      }
    }
    if(mode==='technology'){
      for(const e of entries.filter(e=>areas.some(g=>g.watch.includes(e.id))))rows.push({
        t:e.ticker,name:e.company,e,subject:e.drug,tech:areas.find(g=>g.watch.includes(e.id)).name,
        clinical:e.evidence,stage:e.stage,test:e.next,watch:true,order:101,
        ev:e.until>=today?{date:e.until,dateLabel:e.window,event:e.next,certainty:'estimated'}:null
      });
    }
    return rows.map(r=>({...r,date:r.ev?.date,search:[r.t,r.name,r.subject,r.tech,r.stage,r.a?.target,r.e?.disease,
      ...(mode==='technology'?[r.a?.indication]:(r.drugs||r.c.assets).flatMap(a=>[a.drug,a.brand,a.indication]))].join(' ').toLowerCase()}));
  }
  function filter(rows,field){
    return rows.filter(r=>!field||({
      focus:r.focus,added:r.added,priced:r.upside>0,stress:r.stress!=null&&r.stress>r.price,
      near:!!r.ev,clinical:r.maturity>0&&r.maturity<5,launch:!!r.launch,
      growth:r.growth>25,gross:r.gross>=75,cash:r.cash>=25,profit:r.operating>0,flow:r.flow>0,
      recent:r.launchYear>=2023,all:r.growth>25&&r.gross>=75&&r.cash>=25&&r.operating>0
    })[field]);
  }
  function sorted(rows,key,asc){
    return [...rows].sort((a,b)=>{
      const x=a[key],y=b[key];
      if(x==null||y==null)return (x==null)-(y==null)||a.t.localeCompare(b.t);
      return (asc?1:-1)*(typeof x==='number'?x-y:String(x).localeCompare(y))||a.t.localeCompare(b.t);
    });
  }
  return {rows,sorted,filter,validate,growth};
});
