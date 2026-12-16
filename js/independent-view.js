/* Company-level comparison. User experiments are held only while this tab is open. */
window.createIndependentView = function(ui) {
  'use strict';
  const {h,mount,clickable,fmtM,fmtPrice:money,fmtDate,companies,data,withLive,valuationOf,hasEdits}=ui;
  const IV=window.Independent, names=['Bear','Base','Bull'], keys=['bear','base','bull'];
  const route='#/independent', modes=['comparison','expectations'];
  const state={query:'',lane:'',unit:'gap',sort:{comparison:['base',-1],expectations:['multiple',-1]}};
  const edits=new Map();
  const num=Number.isFinite;
  const pct=x=>num(x)?x.toFixed(1)+'%':'–';
  const count=x=>num(x)?Math.round(x).toLocaleString('en-US'):'–';
  const decimals=x=>num(x)?x.toLocaleString('en-US',{maximumFractionDigits:1,minimumFractionDigits:1}):'–';
  const ratio=x=>num(x)?x.toFixed(2)+'×':'–';
  const signed=x=>num(x)?(x>0?'+':'')+pct(100*x):'–';
  const tone=x=>num(x)?(x>0?'iv-up':x<0?'iv-down':''):'';
  const div=(cls,...items)=>h('div',{class:cls},items);
  const a=(href,text)=>h('a',{href,text});
  const line=(...xs)=>h('p',null,xs);
  const small=(...xs)=>div('iv-small',xs);
  const mark=(text,cls='')=>h('span',{class:cls,text});
  const cell=(content,cls='')=>h('td',{class:cls},content);
  const metric=(label,value,info,cls='')=>div('iv-metric',small(label),div('num iv-value '+cls,value),small(info));
  const verdict=x=>!num(x)?'No quote':x>=.15?'Below value':x<=-.15?'Above value':'Near value';
  const header=(title,sub)=>div('page-head',h('h1',{text:title}),mark(sub,'sub'));
  const quoteGap=(v,price)=>num(v)&&price>0?v/price-1:null;
  const expectedMargin=(x,price)=>num(x)?pct(x):price>0?'Over 100%¹':'–';
  const expectedPeak=(x,price)=>num(x)?fmtM(x):price>0?'No solution¹':'–';
  const options=(items,current)=>items.map(([value,label])=>h('option',{value,text:label,selected:value===current}));
  const groups={first:ui.coverage.first,added:ui.coverage.added};
  let group='';
  const home=(mode,g=group)=>route+(g?'/'+g:'')+(mode==='expectations'?'/expectations':'');
  const link=(t,mode)=>route+'/'+t+(group?'/'+mode+'/'+group:mode==='expectations'?'/expectations':'');
  function getRow(c) {
    const t=c.ticker,d=data[t],m=withLive(c).market,p=m.price,v=valuationOf(c);
    const cases=keys.map((_,i)=>IV.calc(d,IV.inputs(d,i),p,false));
    const base=cases[1],inputs=IV.inputs(d),need=IV.required(d,inputs,p);
    return {t,d,p,c,m,model:v.perShare,cost:v.afterCosts?.perShare,cases,base,inputs,need,funding:IV.financing(d,inputs,p),
      multiple:num(need.peak)&&inputs.peak>0?need.peak/inputs.peak:null};
  }
  function method(){
    return h('details',{class:'iv-details'},h('summary',{text:'Method, assumptions and limitations'}),
      line('Each review values annual company cash flows from year-end 2026, with midyear discounting through 2050 at most. There is no terminal premium. These are dated research scenarios, not price targets. The quote and original rNPV follow the site’s prices and saved company edits. Independent assumptions stay separate.'),
      line('For the single-franchise models, sales move from the current pace to peak using elapsed launch time raised to 1.35. Contribution deducts direct costs, variable selling expenses and partner claims. Fixed costs cover research, administration and the sales infrastructure. Positive operating earnings incur 21% tax. Reinvestment is 2% of sales unless specified. Small molecules retain 45%, 22%, 12%, 6% and 3% after erosion starts. Biologics retain 75%, 55%, 40%, 28%, 18%, 10% and 5%. Fixed spending winds down with the franchise. Multi-product schedules have individual assumptions.'),
      line('Net cash plus other risked assets and discounted operating flows gives pre-financing equity. Unless specified, peak cumulative shortfalls above available liquidity are funded on launch success. The issue price is 80% of the lower of the quote and positive pre-financing value per share. Convertibles are added back when conversion is dilutive. Failure value is adjusted net assets less remaining failure spending. A zero is a modeled residual with no rescue value.'),
      line('Each reverse valuation changes only one driver at a time. Required sales and required contribution margin independently solve for today’s price. Sales are translated into patient-years or courses at the assumed net price. Changing the price per course or eligible pool changes that translation only. A share above 100% calls for broader use, improved economics or a different assumption.'),
      line('¹ No solution means the selected case cannot reach the quote within $1 trillion of annual sales. Over 100% means even a 100% contribution margin cannot support the quote at the selected peak. If cash flows already support the quote, the minimum shown is zero. Missing inputs display a dash.'));
  }
  function download(rows){
    const csv=rows.map(row=>row.map(x=>typeof x==='number'?Number(x.toFixed(6)):'"'+String(x??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
    const el=h('a',{href:url,download:'independent-valuations.csv'});
    el.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function list(mode,notice=''){
    const exp=mode==='expectations',rows=companies.filter(c=>data[c.ticker]&&(!group||groups[group].includes(c.ticker))).map(getRow);
    const root=div('iv',header('Independent valuation',rows.length+' of '+(group?groups[group].length:companies.length)+' companies reviewed'));
    const cohort=h('select',{'aria-label':'Review group',onchange:e=>{state.query='';state.lane='';location.hash=home(mode,e.target.value);}},
      options([['','All reviews'],['first','First five'],['added','New companies ('+groups.added.length+')']],group));
    const nav=h('nav',{class:'opp-tabs','aria-label':'Independent analysis'},modes.map((m,i)=>
      h('a',{href:home(m),'aria-current':m===mode?'page':null,text:['Valuation comparison','Market expectations'][i]})));
    const intro=exp?'What would justify the quote? Solve for peak sales or margin separately, then translate sales into a share of the modeled market.':
      'Compare the tracker’s asset values with company cash flows after launch costs, financing and dilution. Select a company to test assumptions and read the evidence.';
    const find=h('input',{type:'search',placeholder:'Find a ticker, company or drug','aria-label':'Find a ticker, company or drug',value:state.query});
    const lane=h('select',{'aria-label':'Development stage'},options([['','All stages'],['Commercial','Commercial'],['Filed','Filed'],['Clinical','Clinical']],state.lane));
    const unit=h('select',{'aria-label':'Sort valuation columns by'},options([['gap','Sort by % vs quote'],['value','Sort by $ per share']],state.unit));
    const total=small();
    const area=div('iv-scroll');
    const body=h('tbody'),thead=h('tr');
    const valuation=(r,key)=>key==='model'?r.model:key==='cost'?r.cost:r.cases[keys.indexOf(key)].value;
    const cols=exp?[['t','Company'],['p','Quote'],['peak','Base peak'],['need','Required peak'],['multiple','Vs base'],['patients','Patients / courses'],['share','Penetration'],['margin','Required margin']]:
      [['t','Company'],['p','Quote'],['model','Tracker rNPV'],['cost','After costs'],['bear','Bear'],['base','Base'],['bull','Bull'],['funding','Equity need'],['verdict','Assessment']];
    const sortControl=h('select',{'aria-label':'Sort companies'},options(cols,state.sort[mode][0]));
    const dirControl=h('button',{type:'button',class:'btn'});
    const downloadButton=h('button',{class:'btn',type:'button',text:'Export CSV'});
    const flags=div('iv-footer');
    let visible=[];
    function selectSort(key,force){
      const [prev,dir]=state.sort[mode];
      state.sort[mode]=[key,prev===key&&!force?-dir:key==='t'?1:-1];draw();
    }
    const headers=cols.map(([key,label],index)=>{
      const btn=h('button',{type:'button',onclick:()=>selectSort(key)},label,mark('','iv-arrow'));
      const th=h('th',{class:index?'r':'',scope:'col'},btn);thead.append(th);return th;
    });
    const sortKey=(r,k)=>{
      if(k==='t'||k==='p'||k==='multiple')return r[k];
      if(k==='verdict')return r.base.gap;
      if(k==='funding')return r.d.noRaise?null:r.base.need??r.base.raise;
      if(exp)return {peak:r.inputs.peak,need:r.need.peak,patients:r.need.patients,share:r.need.penetration,margin:r.need.margin??(r.p>0?101:null)}[k];
      const v=valuation(r,k);return state.unit==='value'?v:quoteGap(v,r.p);
    };
    function row(r){
      const dest=link(r.t,mode), n=r.need;
      const company=cell([a(dest,r.t),small(r.d.name)],'iv-name');
      const price=cell([money(r.p),small(fmtDate(r.m.priceDate)||'Live')],'num r');
      const mcell=(value,caption,cls='')=>cell([value,small(caption)],'r num '+cls);
      const values=exp?[
        mcell(fmtM(r.inputs.peak),r.d.drug,'iv-drug'),
        mcell(expectedPeak(n.peak,r.p),'At quote','iv-highlight'),
        cell(ratio(r.multiple),'num r'),
        mcell(count(n.patients),r.d.basis||'Mixed products','iv-drug'),
        mcell(pct(n.penetration),r.d.paidYears?r.d.paidYears+' years per start':r.inputs.pool?'of '+count(r.inputs.pool):r.inputs.unit?'No pool estimate':'Mixed products',n.penetration>100?'iv-down':''),
        mcell(expectedMargin(n.margin,r.p),'Base '+pct(r.inputs.margin),n.margin==null&&r.p>0?'iv-down':'')
      ]:['model','cost',...keys].map(k=>{
        const v=valuation(r,k),gap=quoteGap(v,r.p);
        return mcell(money(v),mark(signed(gap),tone(gap)),k==='base'?'iv-highlight':'');
      });
      const need=sortKey(r,'funding');
      const funding=mcell(need==null?'–':fmtM(need),r.d.noRaise?'Excluded':r.base.branches?'Weighted':need>0&&r.base.pre<=0?'Unfunded':'Base case');
      const tr=h('tr',null,company,price,values,!exp&&funding,!exp&&cell([mark(verdict(r.base.gap),Math.abs(r.base.gap)>=.15?tone(r.base.gap):''),small(r.d.lane)],'r'));
      cols.forEach((col,i)=>tr.cells[i].dataset.label=col[1]);
      return clickable(tr,dest);
    }
    function draw(){
      const [sort,dir]=state.sort[mode];
      headers.forEach((th,i)=>{
        const active=cols[i][0]===sort;
        th.setAttribute('aria-sort',active?(dir>0?'ascending':'descending'):'none');
        th.querySelector('.iv-arrow').textContent=active?(dir>0?' ↑':' ↓'):' ↕';
      });
      sortControl.value=sort;dirControl.textContent=dir>0?'Ascending ↑':'Descending ↓';
      const q=state.query.toLowerCase().trim();
      visible=rows.filter(r=>(!state.lane||r.d.lane===state.lane)&&[r.t,r.d.name,r.c.name,r.d.drug].join(' ').toLowerCase().includes(q));
      visible.sort((a,b)=>{
        const x=sortKey(a,sort),y=sortKey(b,sort);
        if(x==null||y==null)return x==null?(y==null?0:1):-1;
        return (typeof x==='string'?x.localeCompare(y):x-y)*dir||a.t.localeCompare(b.t);
      });
      body.replaceChildren(...visible.map(row));
      if(!visible.length)body.append(h('tr',null,h('td',{colspan:cols.length,text:'No matches. Clear the search or change the stage.'})));
      total.textContent=visible.length+' of '+rows.length+' reviews';
      downloadButton.disabled=!visible.length;
      const cheap=visible.filter(r=>r.base.gap>=.15).length,rich=visible.filter(r=>r.base.gap<=-.15).length;
      flags.replaceChildren(...(exp?[mark('Sales in USD · margins before fixed spending'),mark('Patient counts use modeled net prices')]:
        [mark(cheap+' below value','iv-up'),mark(visible.filter(r=>num(r.base.gap)&&Math.abs(r.base.gap)<.15).length+' near value'),mark(rich+' above value','iv-down'),small('Near value means a base gap under 15% in either direction.')]));
    }
    find.oninput=()=>{state.query=find.value;draw();};
    lane.onchange=()=>{state.lane=lane.value;draw();};
    unit.onchange=()=>{state.unit=unit.value;draw();};
    sortControl.onchange=()=>selectSort(sortControl.value,true);
    dirControl.onclick=()=>selectSort(state.sort[mode][0]);
    downloadButton.onclick=()=>download([
      ['Ticker','Quote date','Review date','Quote USD','Tracker rNPV USD','After costs USD','Bear USD','Base USD','Bull USD','Base gap %','Lead sales','Peak USDm','Required USDm','Net USD per unit','Addressable units','Basis','Required units','Penetration %','Base margin %','Required margin %','Margin above 100%','Success funding USDm','Equity need USDm','Base USD if quote halves before issuance','Base USD if quote doubles before issuance','Key test','Review'],
      ...visible.map(r=>[r.t,r.m.priceDate,r.d.asOf,r.p,r.model,r.cost,...r.cases.map(v=>v.value),num(r.base.gap)?100*r.base.gap:null,
        r.d.drug,r.inputs.peak,r.need.peak,r.inputs.unit,r.inputs.pool,r.d.basis,r.need.patients,r.need.penetration,r.inputs.margin,r.need.margin,
        r.p>0&&r.need.margin==null?'Yes':'',r.base.raise,sortKey(r,'funding'),r.funding?.lower,r.funding?.higher,r.d.watch,location.href.split('#')[0]+link(r.t,mode)])
    ]);
    area.append(h('table',{class:'grid iv-list'+(exp?' iv-market':''),'aria-label':exp?'Market expectations':'Valuation comparison'},h('thead',null,thead),body));
    if(notice)root.append(small(notice));
    root.append(nav,line(intro),div('iv-tools',find,cohort,lane,!exp&&unit,div('iv-mobile-sort',sortControl,dirControl),total,downloadButton),flags,area,
      !exp&&small('Equity need estimates the peak funding shortfall on the base launch path in USD. It assumes discounted share issuance. A weighted figure averages multiple launch outcomes. Actual financing terms could change these values materially.'),
      small(exp?'¹ Over 100% means no feasible margin at the base peak. A dash indicates unavailable or non-comparable data.':
        'Tracker rNPV and After costs use the original model. Bear, Base and Bull use independent assumptions. Percentages compare each value with the quote. Zero means no residual equity under those assumptions.'),
      method());
    draw();mount(root,'independent');
  }


  function detail(r,mode){
    const {t,d,p,m,inputs}=r;
    const root=div('iv',h('a',{href:home(mode),class:'crumb',text:'← '+(mode==='expectations'?'Market expectations':'Valuation comparison')}),
      header(t+' · '+d.name,d.lane+' · Reviewed '+fmtDate(d.asOf)),
      div('iv-footer',mark(d.drug),a('#/company/'+t,'Original company model →'),a('#/conviction/'+t,'Conviction review →'),a('#/predictions/'+t,'Prediction history →')));
    const cards=div('iv-cards',
      metric('Share price',money(p),fmtDate(m.priceDate)||'Live quote'),
      metric('Tracker rNPV',money(r.model),hasEdits(t)?'Includes your edits':'Asset model'),
      metric('After costs',money(r.cost),'Tracker estimate'),
      r.cases.map((v,i)=>metric(names[i],money(v.value),signed(v.gap)+' vs quote',i===1?'iv-highlight':'')));
    root.append(cards,line(d.thesis),div('iv-facts',
      div('',h('h3',{text:'Evidence'}),line(d.evidence)),
      div('',h('h3',{text:'Market size and pricing'}),line(d.economics)),
      div('',h('h3',{text:'What to watch'}),line(d.watch))));
    const current=edits.get(t)||{preset:1,x:inputs};
    const exposure=h('input',{type:'number',min:0.01,max:30,step:'any',value:current.duration??d.paidYears});
    const starts=h('input',{type:'number',min:0,max:100,step:'any',value:25});
    const estimate=small();
    const fields={},results=div('iv-results'),series=h('details',{class:'iv-details'}),flow=div('iv-scroll');
    const joint=d.path==='rezolute';
    const summary=h('summary',{text:'Annual cash flows · USD millions'});
    const branchSelect=h('select',{'aria-label':'Cash flow scenario',onchange:()=>refresh(edits.get(t)?.preset??1)},
      options([[0,'Both indications'],[1,'Tumor HI only'],[2,'Congenital HI only']],0));
    series.append(summary,small('Operating path conditional on launch. Net flow deducts taxes, reinvestment and financing royalties. PV discounts each flow to year-end 2026.'),flow);
    if(joint)series.insertBefore(div('iv-tools',branchSelect,small('Lead sales are US tumor HI. Other revenue includes overseas tumor HI and congenital HI.')),flow);
    const presets=names.map((name,i)=>h('button',{type:'button',class:'btn',text:name,onclick:()=>{
      edits.delete(t);
      if(joint)exposure.value=d.paidYears;
      const x=IV.inputs(d,i);
      for(const k in fields)fields[k].value=x[k];
      refresh(i);
    }}));
    const custom=small();
    const form=div('iv-fields');
    for(const [k,value] of Object.entries(current.x)){
      const field=h('input',{type:'number',value,step:'any',inputmode:'decimal',oninput:()=>refresh(-1)});
      fields[k]=field;
      const customLabels={rezolute:{peak:'US tumor HI peak · $M',odds:'Tumor HI launch · %'},acadia:{peak:'DAYBUE peak · $M',margin:'DAYBUE contribution · %'},kyverna:{peak:'Stiff person syndrome peak · $M',odds:'Stiff person syndrome launch · %'}};
      form.append(h('label',null,mark(customLabels[d.path]?.[k]||IV.labels[k]),field));
    }
    const row=(term,result)=>div('iv-pair',mark(term),mark(result,'num'));
    const status=div('iv-live');status.setAttribute('aria-live','polite');
    function refresh(index){
      const x=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.valueAsNumber]));
      const invalid=IV.valid(d,x);
      presets.forEach((b,i)=>b.setAttribute('aria-pressed',String(index===i)));
      custom.textContent=index<0?'Custom case':'';
      if(invalid){
        results.replaceChildren();flow.replaceChildren();status.replaceChildren(mark(invalid,'iv-down'));return;
      }
      const v=IV.calc(d,x,p),n=IV.required(d,x,p);
      edits.set(t,{preset:index,x,duration:exposure.valueAsNumber});
      if(joint){
        const duration=exposure.valueAsNumber;
        n.penetration=duration>0&&n.patients!=null?100*n.patients/(duration*x.pool):null;
        const share=x.peak*1e8/(x.unit*x.pool*duration);
        if(document.activeElement!==starts)starts.value=duration>0?Number(share.toFixed(2)):'';
        estimate.textContent=duration>0?'Peak implies '+pct(share)+' of annual US patients starting therapy. '+(share>100?'That exceeds the selected patient pool.':'Changing either field updates US peak sales.'):'Enter a positive duration.';
      }
      const chosen=joint?v.branches[+branchSelect.value]:v;
      const enabled=joint||v.prob>0;
      status.replaceChildren(metric('Selected value per share',money(v.value),signed(v.gap)+' vs quote',tone(v.gap)));
      const volume=num(n.patients)&&d.basis?
        row('Required '+d.basis,count(n.patients)+(joint||!num(n.penetration)?'':' · '+pct(n.penetration))):null;
      const funding=!enabled||d.noRaise?'Excluded':v.pre<=0&&v.need?'Unfunded':fmtM(v.raise);
      results.replaceChildren(
        div('iv-block',h('h3',{text:'Market expectations'}),
          row('Required peak sales',expectedPeak(n.peak,p)),
          row('Required peak / selected peak',n.peak!=null&&x.peak?ratio(n.peak/x.peak):'–'),
          volume||small(d.basis?'No volume solution at this quote.':'Mixed products have no common patient denominator.'),
          joint&&volume&&row('Required share of annual starts',pct(n.penetration)),
          joint&&volume&&starts.valueAsNumber>0&&row('Required paid years at selected uptake',decimals(n.patients/(x.pool*starts.valueAsNumber/100))),
          row('Required contribution margin',expectedMargin(n.margin,p)),
          small('Sales and margin are separate tests. Each holds all other inputs fixed.'),
          n.penetration>100&&line('The required sales exceed the modeled pool at this price per unit.'),
          n.margin==null&&p>0&&line('Even a 100% margin falls short at the selected peak.')),
        joint?div('iv-block',h('h3',{text:'Four launch outcomes'}),
          small('Each row shows probability, value per share and equity raised.'),
          v.branches.map(b=>row(b.name,pct(b.weight*100)+' · '+money(b.value)+' · '+(b.need>0&&b.pre<=0?'Unfunded':fmtM(b.raise)))),
          row('Net cash at year end',fmtM(v.cash)),row('Starting shares',decimals(d.shares)+'M'),
          small('Each path funds its own cash shortfall. The $25M milestone is paid once on first approval. Review individual operating paths below.')):
        div('iv-block',h('h3',{text:'Equity calculation'}),
          row('Adjusted net cash',fmtM(v.cash)),row('Other asset value',fmtM(v.other)),
          row('Starting diluted shares',decimals(d.shares)+'M'),
          enabled&&row('Operating cash flow PV',fmtM(v.pv)),
          enabled&&row('Equity funding on success',funding),
          v.raise>0&&enabled&&row('Issue price',money(v.issue)),
          v.conversion>0&&enabled&&row('Converted principal',fmtM(v.conversion)),
          enabled&&v.added>0&&row('Diluted shares on success',decimals(d.shares+v.added)+'M'),
          'odds' in x&&x.odds<100&&div('',enabled&&row('Value if launched',money(v.success)),row('Value on failure',money(v.failure))),
          enabled&&v.pre<=0&&small('The operating path exhausts equity before any rescue funding.')));
      const stress=enabled&&v.raise>0&&IV.financing(d,x,p);
      if(stress)results.append(div('iv-block',h('h3',{text:'Financing sensitivity'}),
        row('Stock halves before issuance',money(stress.lower)),
        row('At the current quote',money(v.value)),
        row('Stock doubles before issuance',money(stress.higher)),
        small('Each figure is the estimated value per share today. Only the financing price changes. Shares are issued at a 20% discount to the lower of the assumed stock price and pre-financing value per share.')));
      const lines=chosen.rows.map(z=>h('tr',null,cell(z.y,'num'),['main','extra','gross','cost','tax','reserve','royalty','flow','discounted'].map(k=>cell(decimals(z[k]),'r num'))));
      flow.replaceChildren(...(joint?[line('Operating PV ',fmtM(chosen.pv),' · Financing need ',fmtM(chosen.need),' · Issue price ',chosen.issue?money(chosen.issue):'–',' · Shares after issue ',decimals(d.shares+chosen.added),'M')]:[]),enabled?h('table',{class:'grid iv-years'},h('thead',null,h('tr',null,
        ['Year','Lead sales','Other revenue','Contribution','Fixed costs','Tax','Reinvestment','Royalty financing','Net flow','PV'].map((label,i)=>h('th',{class:i?'r':'',scope:'col',text:label})))),
        h('tbody',null,lines)):line('The failure case uses remaining net assets less wind-down costs. There is no launch schedule.'));
    }
    const updateExposure=()=>{
      if(!exposure.checkValidity()||!starts.checkValidity()||!exposure.value||!starts.value){
        estimate.textContent='Enter a positive treatment duration and a share between 0 and 100%. The valuation still uses the previous sales.';return;
      }
      fields.peak.value=Number((fields.unit.valueAsNumber*fields.pool.valueAsNumber*starts.valueAsNumber*exposure.valueAsNumber/1e8).toFixed(4));
      refresh(-1);
    };
    starts.oninput=exposure.oninput=updateExposure;
    root.append(h('h2',{text:'Test the valuation'}),small('The estimates above stay fixed. Changes below last until reload and do not change the tracker. Choose a preset to restore its assumptions.'),
      div('iv-editor',div('',div('iv-tools',presets,custom),form,
        joint?div('iv-block',h('h3',{text:'US tumor HI treatment duration'}),
          div('iv-fields',h('label',null,'Patients starting · %',starts),h('label',null,'Paid years per start',exposure)),estimate,
          small('US peak equals annual starters × paid years × net price. Editing the price or pool alone recalculates the implied share of starters.')):
          d.basis&&small('Volume basis · '+d.basis+'. Net price and population translate sales to penetration only.')),
        div('iv-panel',status,results)),series,
      div('iv-facts iv-two',div('',h('h3',{text:'Cash, debt and dilution'}),line(d.bridge),
        small('Starting cash '+fmtM(d.cash)+' · Debt and claims '+fmtM(d.debt)+' · Adjustments '+fmtM(d.adjustment))),
        div('',h('h3',{text:'Model assumptions'}),line(d.method))),
      div('iv-footer',mark('Sources'),d.sources.map(([title,url])=>h('a',{href:url,target:'_blank',rel:'noopener noreferrer',text:title}))),
      method());
    refresh(current.preset);mount(root,'independent');
  }
  function view(part,source,origin){
    const isGroup=k=>k==='first'||k==='added';
    group=isGroup(part)?part:isGroup(origin)?origin:'';
    if(isGroup(part))return list(source==='expectations'?source:'comparison');
    if(!part||part==='expectations')return list(part||'comparison');
    const c=companies.find(c=>c.ticker===part.toUpperCase());
    if(c&&data[c.ticker])return detail(getRow(c),source==='expectations'?source:'comparison');
    list('comparison','No independent review for this ticker. Select a reviewed company below.');
  }
  return {view};
};
