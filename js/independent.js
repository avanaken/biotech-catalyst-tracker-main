/* Independent enterprise cash flows. USD millions and millions of shares.
 * Deliberately separate from the asset rNPV engine and its saved overrides. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Independent = factory();
})(typeof self !== 'undefined' ? self : this, function() {
  'use strict';
  const start = 2027, end = 2050;
  const labels = {
    peak:'Peak sales · $M', margin:'Contribution margin · %', odds:'Launch probability · %',
    erosion:'First erosion year', spend:'2027 fixed spending · $M', fixed:'Mature fixed spending · $M',
    rate:'Discount rate · %', fallback:'Failure costs, present value · $M', other:'Other risked value · $M',
    unit:'Net price per unit · $', pool:'Annual addressable population',
    nikt:'Niktimvo peak · $M', revNew:'New Revuforj uses · $M', nikNew:'New Niktimvo uses · $M',
    share:'Niktimvo profit share as % of sales', chance:'Celiprolol approval · %',
    arm:'Armata value · $M', rest:'Other holdings · $M', bDrop:'Breo annual decline · %',
    aDrop:'Anoro annual decline · %', bEnd:'Breo final year', aEnd:'Anoro final year',
    dawn:'Dawnzera peak · $M', partners:'Mature partner revenue · $M',
    pipeline:'Other mature drug sales · $M',
    mgPeak:'gMG peak if launched · $M',mgOdds:'gMG launch given SPS · %',
    nupPeak:'2028 NUPLAZID sales · $M',patent:'2038 NUPLAZID protection · %',cut:'NUPLAZID price cut from 2029 · %',
    chiPeak:'Congenital HI peak · $M',chiWith:'Congenital launch if tumor launches · %',
    chiAlone:'Congenital launch if tumor fails · %',
    delay:'Delayed share of launches · %',hold:'Annual spending during delay · $M'
  };
  const tails={small:[.45,.22,.12,.06,.03],biologic:[.75,.55,.40,.28,.18,.10,.05]};
  function retain(y, first, factors) {return y < first ? 1 : (factors[y-first] ?? 0);}
  function mix(from,to,frac) {return from+(to-from)*Math.min(1,Math.max(0,frac));}
  function inputs(d,index=1) {
    const p={};
    for(const key of Object.keys(labels)) if(d[key]!=null) p[key]=Array.isArray(d[key])?d[key][index]:d[key];
    return p;
  }
  function valid(d,p) {
    for(const key of Object.keys(inputs(d))) {
      const n=p[key];
      if(!Number.isFinite(n))return labels[key]+' is required.';
      if(['erosion','aEnd','bEnd'].includes(key)){
        const min=key==='erosion' ? ((d.lateLaunch??d.launch)+d.years) : start;
        if(!Number.isInteger(n)||n<min||n>end)return 'Choose a whole year from '+min+' to '+end+'.';
      }else if(['margin','odds','chance','share','bDrop','aDrop','rate','mgOdds','cut','patent','chiWith','chiAlone','delay'].includes(key)){
        if(n<0||n>100)return 'Use a percentage from 0 to 100.';
      }else if(n>1e9||n< (key==='other'?-1e7:0)||(['unit','pool'].includes(key)&&n===0))return 'Check the amount for '+labels[key]+'.';
    }
    return '';
  }

  // Each path returns lead sales, other revenue, gross contribution, fixed cost,
  // reinvestment and any royalty financing already charged in cash flows.
  function franchise(d,p,y,k) {
    const peakYear=d.launch+d.years-1, keep=retain(y,p.erosion,tails[d.tail]);
    const ramp=Math.min(1,Math.max(0,(y-d.launch+1)/d.years));
    const main=y<d.launch ? 0 : mix(d.current,p.peak,ramp**1.35)*keep;
    const cost=(d.pre?.[k] ?? mix(p.spend,p.fixed,k/Math.max(1,peakYear-start)))*keep;
    // Only the launch branch receives a contractual approval payment.
    const milestone=y===d.milestoneYear?d.milestone:0;
    return [main,milestone,main*p.margin/100+milestone,cost,.02*main];
  }
  function zevra(d,p,y,k) {
    const main=mix(136,p.peak,[.35,.63,.86][k]??1)*retain(y,p.erosion,[.55,.33,.2,.12,.07,.04]);
    const early=([6,3][k]??0)+(y<=2031?1:0);
    const cel=180*p.chance/100*mix(0,1,(y-2031)/4)*retain(y,2039,[.45,.22,.10,.05]);
    const cost=mix(98,p.fixed,k/3)*retain(y,p.erosion,[.64,.40,.26,.16,.10,.06]);
    return [main,early+cel,main*p.margin/100+early*.93+cel*.52,cost,.02*(main+early+cel)];
  }
  function innoviva(d,p,y,k) {
    const frac=[.23,.45,.68,.86][k]??1;
    const main=mix(92.4,p.peak*.36,frac)*retain(y,2032,[.60,.32,.18,.10,.05])+
      mix(80.8,p.peak*.64,frac)*retain(y,2036,[.55,.30,.18,.11,.07,.04]);
    const royalties=(y<=p.bEnd ? 183.192*(1-p.bDrop/100)**(k+1):0)+(y<=p.aEnd ? 49.26*(1-p.aDrop/100)**(k+1):0);
    const cost=mix(169,p.fixed,k/4)*retain(y,2032,[.86,.77,.72,.66,.44,.25,.16,.10,.06,.03]);
    return [main,royalties,main*p.margin/100+royalties+(y<=2035?5:0),cost,.02*main];
  }
  function apnimed(d,p,y,k) {
    const main=p.peak*([.05,.16,.32,.51,.70,.85,.95][k]??1)*retain(y,2041,[.43,.2,.1,.05,.025]);
    const royalty=k<10 ? Math.min(200,main)*.02+Math.min(300,Math.max(0,main-200))*.0075:0;
    const cost=([185,205,195][k]??p.fixed)*retain(y,2041,[.55,.3,.15,.08,.04]);
    return [main,0,main*p.margin/100-royalty,cost,.03*main];
  }
  function syndax(d,p,y,k,state) {
    const main=mix(242.8,p.peak,[.34,.58,.77,.91][k]??1);
    const rev=(main+p.revNew*mix(0,1,(y-2030)/5))*retain(y,2039,[.45,.22,.12,.07,.04]);
    const nik=(mix(269.6,p.nikt,[.35,.65,.85][k]??1)+p.nikNew*mix(0,1,(y-2029)/5))*
      retain(y,2037,[.78,.58,.42,.31,.22,.15,.10]);
    const share=nik*p.share/100;
    const royalty=Math.min(state.cap,.138*nik);
    state.cap-=royalty;
    const cost=mix(440,p.fixed,k/5)*retain(y,2039,[.60,.38,.25,.15,.10]);
    return [rev,share,rev*p.margin/100+share,cost,.02*(rev+share),royalty];
  }
  function ionis(d,p,y,k,state) {
    const main=mix(37.316,p.peak,([.05,.17,.34,.55,.75,.90][k]??1))*retain(y,2039,tails.small);
    const dawn=mix(147.092,p.dawn,(k+1)/5)*retain(y,2040,tails.small);
    const newSales=mix(8.776,p.pipeline,(y-2028)/7)*retain(y,2043,tails.small);
    const spin=277.572*.95**(k+1)*retain(y,2031,tails.biologic);
    const partner=mix(425,p.partners,(k+1)/6)*retain(y,2041,tails.small);
    const rp=Math.min(state.cap,Math.min(225,spin)*(y===2027?.25:.45));
    state.cap-=rp;
    const cost=mix(p.spend,p.fixed,k/6)*retain(y,2039,[.92,.78,.61,.45,.33,.22,.14,.08,.04]);
    const other=dawn+newSales+spin+partner;
    return [main,other,main*p.margin/100+(dawn+newSales)*.86+spin+partner,cost,.02*(main+other),rp];
  }
  function rezolute(d,p,y,k) {
    const fade=retain(y,p.erosion,tails.biologic);
    const tumor=d.tumor?p.peak*mix(0,1,(y-d.launch+1)/d.years)**1.35:0;
    const congenital=d.chi?p.chiPeak*mix(0,1,(y-d.launch)/d.years)**1.35:0;
    const main=tumor*fade, extra=(.2*tumor+congenital)*fade;
    const first=d.launch+(d.tumor?0:1);
    const overhead=mix(p.spend,p.fixed+(d.tumor&&d.chi?12:0),k/6)*fade;
    const milestone=y===first?25:0;
    return [main,extra,(main+extra)*p.margin/100,overhead+milestone,.02*(main+extra)];
  }
  function kyverna(d,p,y,k) {
    // One-time treatments draw down the pre-existing pool of eligible patients.
    const keep=retain(y,p.erosion,tails.biologic);
    const sps=p.peak*([.04,.32,.72,1,.85,.66,.5][k]??.38)*keep;
    const mg=p.mgPeak*p.mgOdds/100*([0,0,.08,.28,.53,.76,.91][k]??1)*keep;
    const gross=(sps+mg)*p.margin/100;
    const cost=mix(p.spend,p.fixed,k/6)*keep;
    return [sps,mg,gross,cost,.02*(sps+mg)];
  }
  function acadia(d,p,y,k) {
    const dayKeep=retain(y,p.erosion,tails.small);
    const day=mix(512.5,p.peak,[.28,.52,.72,.88][k]??1)*dayKeep;
    // If the capsule patent falls, assume the first full year of erosion is 2031.
    const nupKeep=mix(retain(y,2031,tails.small),retain(y,2038,tails.small),p.patent/100);
    const nup=mix(767.5,p.nupPeak,(k+1)/2)*(y<2029?1:1-p.cut/100)*nupKeep;
    const cost=mix(p.spend,p.fixed,k/4)*(.56*dayKeep+.44*nupKeep);
    return [day,nup,day*p.margin/100+nup*.93,cost,.02*(day+nup)];
  }
  function geron(d,p,y,k,state) {
    const keep=retain(y,p.erosion,tails.small);
    const main=mix(d.current,p.peak,[.33,.62,.85][k]??1)*keep;
    const us=main*d.usFraction;
    const payment=Math.min(500,us)*.0775+Math.min(500,Math.max(0,us-500))*.03+Math.max(0,us-1000)*.01;
    // Half-year approximation to the June 2031 early repayment test.
    if(y<=2031 && state.cap-43.75<=payment*(y===2031?.5:1))state.cap=Math.max(0,state.cap-43.75);
    const royalty=Math.min(state.cap,payment);
    state.cap-=royalty;
    return [main,0,main*p.margin/100,mix(p.spend,p.fixed,k/3)*keep,.02*main,royalty];
  }
  const paths={kyverna,acadia,zevra,innoviva,apnimed,syndax,ionis,rezolute,geron};
  function calcPath(d,p,quote,detail) {
    const cash=d.cash-d.debt+d.adjustment;
    const other=(p.other??0)+(p.arm??0)+(p.rest??0);
    const prob=(p.odds??100)/100, rows=[],path=paths[d.path]||franchise;
    let losses=0,pv=0,balance=0,trough=0;
    const state={cap:d.cap||0};
    for(let y=start;y<=end;y++) {
      const k=y-start;
      const [main,extra,gross,cost,reserve,royalty=0]=path(d,p,y,k,state);
      const profit=gross-cost;
      const use=d.path==='apnimed'?Math.min(losses,.8*Math.max(0,profit)):0;
      losses+=Math.max(0,-profit)-use;
      const tax=Math.max(0,profit-use)*.21;
      const flow=profit-tax-reserve-royalty;
      const discounted=flow/(1+p.rate/100)**(k+.5);
      balance+=flow;trough=Math.min(trough,balance);pv+=discounted;
      if(detail&&(main||extra||gross||cost))rows.push({y,main,extra,gross,cost,tax,reserve,royalty,flow,discounted});
    }
    const pre=cash+other+pv;
    let added=0,conversion=0,issue=0;
    // Equity issuance is conditional on a viable launch and tied to the same quote
    // in both forward and reverse analyses. Historical reviews retain their conventions.
    const need=d.noRaise?0:Math.max(0,(d.buffer||0)-(d.liquidity??cash)-trough);
    const raise=need>0 && pre>0 ? need : 0;
    if(raise){
      issue=.8*Math.min(quote>0?quote:Infinity,pre/d.shares);
      added=raise/issue;
    }
    for(const [face,count] of d.converts||[]) {
      if((pre+raise+conversion)/(d.shares+added)>face/count){conversion+=face;added+=count;}
    }
    const success=Math.max(0,(pre+raise+conversion)/(d.shares+added));
    const failure=Math.max(0,(cash+other-(p.fallback??0))/d.shares);
    const value=success*prob+failure*(1-prob);
    return {value,success,failure,prob,cash,other,pv,pre,raise,need,issue,conversion,added,rows,
      gap:quote>0?value/quote-1:null};
  }

  // A filing delay consumes cash and shortens the period before competitive
  // erosion. Both launch paths finance their own trough before weighting.
  function timedLaunch(d,p,quote,detail) {
    const prob=p.odds/100,late=p.delay/100;
    function launchAt(launch,share) {
      const pre=[p.spend];
      for(let y=start+1;y<launch;y++)pre.push(p.hold);
      for(let i=0;i<d.years;i++)
        pre.push(mix(p.spend+d.launchPremium,p.fixed,i/(d.years-1))+(i===0?d.milestone:0));
      const v=calcPath({...d,path:'franchise',launch,pre},{...p,odds:100},quote,detail);
      return {...v,name:launch+' launch',weight:prob*share};
    }
    const early=launchAt(d.launch,1-late),delayed=launchAt(d.lateLaunch,late);
    const {cash,other,failure}=early;
    const branches=[early,delayed,{name:'No launch',weight:1-prob,value:failure,raise:0,need:0,rows:[]}];
    const success=mix(early.value,delayed.value,late),value=mix(failure,success,prob);
    const weighted=k=>branches.reduce((total,b)=>total+b.weight*b[k],0);
    return {value,gap:quote>0?value/quote-1:null,prob,success,failure,branches,cash,other,
      rows:early.rows,raise:weighted('raise'),need:weighted('need')};
  }

  // Value each launch combination before weighting. Shared costs and the
  // first approval milestone occur once. Each path raises its own funding.
  function calc(d,p,quote,detail=true) {
    if(d.path==='engene')return timedLaunch(d,p,quote,detail);
    if(d.path!=='rezolute')return calcPath(d,p,quote,detail);
    const prob=p.odds/100, withTumor=p.chiWith/100, without=p.chiAlone/100;
    const launch=(name,tumor,chi,weight)=>{
      const v=calcPath({...d,tumor,chi},{...p,odds:100},quote,detail);
      return {...v,name,weight};
    };
    const both=launch('Both indications',true,true,prob*withTumor);
    const tumor=launch('Tumor HI only',true,false,prob*(1-withTumor));
    const chi=launch('Congenital HI only',false,true,(1-prob)*without);
    const neither={name:'Neither launches',weight:(1-prob)*(1-without),value:both.failure,raise:0,rows:[]};
    const branches=[both,tumor,chi,neither];
    const success=mix(tumor.value,both.value,withTumor),failure=mix(neither.value,chi.value,without);
    const value=mix(failure,success,prob);
    return {value,gap:quote>0?value/quote-1:null,prob,success,failure,branches,
      cash:both.cash,other:0,rows:both.rows,raise:branches.reduce((s,b)=>s+b.weight*b.raise,0)};
  }

  // Minimum single-driver value needed. Null means even the upper limit is insufficient.
  function solve(d,p,quote,key,max) {
    if(!(quote>0))return null;
    const test=n=>calc(d,{...p,[key]:n},quote,false).value>=quote;
    if(test(0))return 0;
    if(!test(max))return null;
    let lo=0,hi=max;
    for(let i=0;i<44;i++){const mid=(lo+hi)/2;if(test(mid))hi=mid;else lo=mid;}
    return hi;
  }
  function required(d,p,quote) {
    const peak=solve(d,p,quote,'peak',1000000), margin=solve(d,p,quote,'margin',100);
    const patients=peak!=null&&p.unit ? peak*1e6/p.unit:null;
    return {peak,margin,patients,penetration:patients!=null&&p.pool?100*patients/(p.pool*(d.paidYears||1)):null};
  }
  // The quote enters the valuation only as a limit on the equity issue price.
  // Compare all three results to the original quote, including for joint paths.
  function financing(d,p,quote) {
    if(!(quote>0)||d.noRaise)return null;
    const value=factor=>calc(d,p,quote*factor,false).value;
    return {lower:value(.5),higher:value(2)};
  }
  // Solve peak receipts for a given number of new patients at steady state.
  function atVolume(d,p,quote,starts,unit) {
    const peak=starts*unit/1e6;
    const v=calc(d,{...p,peak,unit},quote,false);
    return {peak,unit,starts,value:v.value,gap:v.gap};
  }
  return {labels,inputs,valid,calc,required,financing,atVolume};
});
