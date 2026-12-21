window.createCoverageView=function(ui){
  'use strict';
  const {h,mount,fmtM,fmtPrice,fmtDate,hasEdits,data}=ui,db=data.coverage,C=window.Coverage;
  const modes={companies:'Coverage additions',technology:'Next-generation medicines',commercial:'Commercial stage'};
  const filters={focus:'First five',added:'New models',priced:'Above price after costs',stress:'Above price under stress after costs',near:'Upcoming catalyst',clinical:'Clinical to filing',launch:'Product sales available',growth:'Product growth >25%',gross:'Gross margin ≥75%',cash:'Net cash ≥25% of market cap',profit:'Operating profit',flow:'Positive YTD operating cash flow',recent:'Launch since 2023',all:'All four financial tests'};
  const states={},div=(cls,...xs)=>h('div',{class:cls},...xs),sub=(...x)=>div('cv-note',...x);
  const usd=v=>Number.isFinite(v)?fmtPrice(v):'–',pct=v=>Number.isFinite(v)?v.toFixed(1)+'%':'–';
  const a=(href,text,ext=false)=>h('a',{href,text,...(ext?{target:'_blank',rel:'noopener noreferrer'}:{})});
  function select(label,options,value,fn){
    const input=h('select',{'aria-label':label,onchange:ev=>fn(ev.target.value)},options.map(([key,name])=>h('option',{value:key,text:name})));
    input.value=value;
    return h('label',{},label,input);
  }
  function view(mode,area){
    if(!Object.hasOwn(modes,mode)) mode='companies';
    const tech=mode==='technology',commercial=mode==='commercial',group=tech&&db.areas.find(g=>g.id===area);
    const state=states[mode]??={sort:commercial?'growth':'order',asc:!commercial,q:'',filters:[]};
    const date=new Date(),today=[date.getFullYear(),...([date.getMonth()+1,date.getDate()]).map(s=>String(s).padStart(2,'0'))].join('-');
    const all=C.rows(ui,mode,group?.id,today);
    const root=div('cv-root'),body=div('cv-results');
    root.append(div('page-head',h('h1',{text:modes[mode]}),h('span',{class:'sub',text:'Research coverage · '+fmtDate(db.asOf)})),
      h('nav',{class:'cv-nav','aria-label':'Coverage views'},Object.entries(modes).map(([id,label])=>h('a',{href:'#/coverage/'+id,'aria-current':mode===id?'page':null,text:label}))));
    const intro=tech?(group?.question||'Choose a technology to compare development stage, human evidence, retained value and the next test. Each line represents one indication.'):
      commercial?'Compare product sales separately from consolidated financials. Companies with approved products or partner interests appear once. Open a row for demand, reimbursement and cash flow.':
      'Start with the five priority names or compare the entire expansion. Each company links to its assumptions, spending and pipeline.';
    root.append(h('p',{class:'cv-intro',text:intro}));
    if(!tech&&!commercial)root.append(div('cv-nav',a('#/independent/first','Independent reviews of the first five'),a('#/independent/added','Compare all '+db.added.length+' additions')));
    if(group?.benchmark){
      const ref=all.find(r=>r.a&&r.t+':'+r.a.id===group.benchmark);
      if(ref)root.append(div('cv-reference',h('strong',{text:'Evidence benchmark · '}),program(ref),' · '+ref.subject+' · '+ref.stage,div('',group.note)));
    }
    const controls=div('cv-controls');
    const search=h('input',{type:'search',placeholder:'Ticker, drug or disease',value:state.q,oninput:ev=>{state.q=ev.target.value;draw()}});
    if(tech)controls.append(select('Technology',[['','All technologies'],...db.areas.map(g=>[g.id,g.name+' ('+(g.assets.length+g.watch.length)+')'])],group?.id||'',v=>{state.filters=[];state.q='';location.hash='#/coverage/technology'+(v?'/'+v:'')}));
    controls.append(h('label',{},'Search',search));
    const choices=commercial?['launch','growth','gross','cash','profit','flow','recent','all','priced','stress']:tech?['clinical','near','priced','stress']:['focus','added','near','priced','stress'];
    const picker=select('Add a filter',[['','Choose…'],...choices.map(k=>[k,filters[k]])],'',v=>{if(v&&!state.filters.includes(v))state.filters.push(v);picker.querySelector('select').value='';draw()});controls.append(picker);
    const reset=h('button',{class:'cv-reset',type:'button',text:'Clear',onclick:()=>{search.value=state.q='';state.filters=[];draw()}});
    controls.append(reset);
    root.append(controls,body);
    function program(r){
      return r.a?a('#/company/'+r.t+'/'+r.a.id,r.t):h('strong',{text:r.t});
    }
    function details(r){
      const item=(label,content)=>content?div('cv-detail',h('strong',{text:label}),div('',content)):null;
      const sources=new Map();
      for(const [label,url] of [['Product disclosure',r.launch?.source],['Additional data',r.launch?.extraSource],['Financials',r.launch?.financialSource],['SEC filing',r.f?.source],['Event source',r.ev?.sourceUrl]])if(url)sources.set(url,label);
      for(const s of (r.e?.sources||r.a?.sources||[]).slice(0,3))if(!sources.has(s.url))sources.set(s.url,s.name||s.label||'Study');
      const more=r.a?[program(r),a('#/analysis/scenarios/'+r.t+'/'+r.a.id,'Catalyst scenarios'),data.independent[r.t]?a('#/independent/'+r.t,'Independent valuation'):null]:[];
      return div('cv-details',
        item('Evidence',r.clinical),item('What to check',r.test),item('Key risk',r.e?.risk||r.c?.thesis.bear[0]),
        item('Next event',r.ev?.event),item('Valuation scope',r.e?.impact||r.a?.econ.note),
        item('Financing',r.c?.spending?.raiseBasis),
        r.launch?item('Product comparison',r.launch.period+' · '+r.launch.scope+' · '+fmtM(r.revenue)+(r.launch.prior>0?' vs '+fmtM(r.launch.prior)+' a year earlier':' · company-reported growth')):null,
        commercial?item('Consolidated results',(r.f?.period||r.launch?.period||'No matching quarter')+' · Sales '+fmtM(r.sales)+' · Operating income '+fmtM(r.operating)+' · YTD operating cash flow '+fmtM(r.flow)):null,
        item('Gross margin basis',r.grossBasis),commercial?item('Competition and erosion',r.a.loeBasis||'Modeled first sales erosion in '+r.erosion):null,
        item('Research status',r.c?.factChecked===false?(data.independent[r.t]?'Independent valuation available. Asset inputs await a second fact check.':'Asset inputs await a second fact check.'):r.watch?'Evidence only. No linked valuation.':null),
        div('cv-links',more,...[...sources].filter(([u])=>/^https?:/.test(u)).map(([u,l])=>a(u,l,true))));
    }
    function draw(){
      const filtered=state.filters.reduce(C.filter,all.filter(r=>r.search.includes(state.q.trim().toLowerCase())));
      const rows=C.sorted(filtered,state.sort,state.asc);
      const stat=(title,r,number)=>div('cv-stat',sub(title),div('cv-statval',r?program(r):'–',r?number(r):''),r?sub(r.subject):sub('No eligible result'));
      const priced=C.sorted(rows.filter(r=>r.upside>0&&r.price>0&&(tech?r.asset>0:true)),'upside',false)[0];
      const event=C.sorted(rows.filter(r=>r.date),'date',true)[0];
      const high=C.sorted(rows.filter(r=>commercial?r.growth!=null:tech?r.maturity!=null:r.financing!=null),commercial?'growth':tech?'maturity':'financing',false)[0];
      body.replaceChildren(div('cv-chips',state.filters.map(k=>h('button',{type:'button',text:filters[k]+' ×',onclick:()=>{state.filters=state.filters.filter(x=>x!==k);draw()}}))),
        div('cv-stats',stat(commercial?'Fastest product growth':tech?'Most advanced stage':'Largest modeled share increase',high,r=>commercial?pct(r.growth):tech?r.stage:pct(r.financing)),
          stat('Highest after-cost upside',priced,r=>'+'+pct(r.upside)),stat('Next listed event',event,r=>r.ev.dateLabel||fmtDate(r.date))));
      const columns=[
        ['t','Company',r=>[program(r),sub(r.name),r.c&&hasEdits(r.t)?sub('Edited'):null]],
        ['subject',commercial?'Anchor product':'Program',r=>[r.subject,sub(tech?r.a?.indication||r.e?.disease:commercial?r.launch?.scope||'Model only':r.stage+' · '+r.count+' lines')]],
        ...(tech?[['maturity','Stage',r=>[r.stage,sub(r.tech)]],['asset','Asset rNPV',r=>fmtM(r.asset)],['odds','Model approval',r=>pct(r.odds)]]:[]),
        ...(commercial?[['revenue','Product sales',r=>fmtM(r.revenue)],['growth','Product YoY',r=>pct(r.growth)],['coGrowth','Company YoY',r=>pct(r.coGrowth)],['gross','Gross margin',r=>pct(r.gross)],['operating','Operating income',r=>fmtM(r.operating)],['flow','YTD operating CF',r=>fmtM(r.flow)]]:[]),
        ['price','Price',r=>[usd(r.price),sub(fmtDate(r.priceDate))]],
        ['after','After costs',r=>usd(r.after)],['upside','Upside',r=>pct(r.upside)],['stress','Stress after costs',r=>usd(r.stress)],
        ['before','Before costs',r=>usd(r.before)],['cash','Net cash / cap',r=>pct(r.cash)],...(commercial?[['erosion','Erosion year',r=>r.erosion]]:[['financing','New shares',r=>pct(r.financing)]]),
        ['date','Next catalyst',r=>r.ev?[r.ev.dateLabel||fmtDate(r.date),sub(r.ev.event)]:r.watch?'Evidence only':'–']
      ];
      const count=new Set(rows.filter(r=>r.c).map(r=>r.t)).size;
      const info=rows.length+' rows · '+count+' companies with valuations'+(commercial?' · '+rows.filter(r=>r.launch).length+' product comparisons':'');
      body.append(div('cv-count',h('strong',{'aria-live':'polite',text:info}),sub('USD · Select a column to sort · Open Details for evidence and sources')));
      if(!rows.length){body.append(div('cv-empty','No matches. Clear a filter or try a different search.'));return;}
      const table=h('table',{class:'cv-table','aria-label':modes[mode]});
      table.append(h('thead',{},h('tr',{},h('th',{scope:'col',text:'Review'}),columns.map(([key,label])=>h('th',{scope:'col','aria-sort':state.sort===key?state.asc?'ascending':'descending':'none'},
        h('button',{type:'button',text:label+(state.sort===key?state.asc?' ↑':' ↓':''),onclick:()=>{state.asc=state.sort===key?!state.asc:['t','subject','date'].includes(key);state.sort=key;draw()}}))))));
      const tb=h('tbody');
      for(const r of rows){
        const pane=h('tr',{hidden:true}),btn=h('button',{class:'cv-toggle',type:'button','aria-expanded':'false','aria-label':'Details for '+r.t+' '+r.subject,text:'Details',onclick:()=>{
          if(!pane.firstChild)pane.append(h('td',{colspan:columns.length+1},details(r)));
          pane.hidden=!pane.hidden;btn.setAttribute('aria-expanded',!pane.hidden);btn.textContent=pane.hidden?'Details':'Close';
        }});
        tb.append(h('tr',{},h('td',{},btn),columns.map(([key,,fn])=>h('td',{class:['subject','t','date','maturity'].includes(key)?'cv-'+key:'cv-num'+(['upside','growth','operating'].includes(key)&&r[key]!=null?(r[key]>0?' cv-pos':r[key]<0?' cv-neg':''):'')},fn(r)))),pane);
      }
      table.append(tb);body.append(div('cv-scroll',table));
    }
    draw();
    root.append(h('details',{class:'cv-method'},h('summary',{text:'How the screen works and where the data stops'}),
      h('p',{text:'Per-share upside compares the company value after spending and estimated share issuance with the quote. Stress includes lower sales, lower approval probabilities and failure of early projects. Missing fields display a dash and cannot pass a numeric filter. Net cash uses the reported balance sheet and basic market cap. New shares are a percentage of current diluted shares.'}),
      h('p',{text:tech?'Evidence benchmarks are research choices based on human data and maturity. Technology coverage is curated from the tracked universe. The advanced-stage comparison uses development stage with alphabetical ties. It measures maturity only. The valuation comparison requires positive asset rNPV, but reflects the whole company, including unrelated drugs. Evidence-only studies are excluded. There is no head-to-head inference.':commercial?'Q3 2026 product comparisons use one named franchise per company. Consolidated growth uses the same US GAAP concept in both calendar quarters. Gross margin uses the disclosure listed under Details. YTD cash flow covers nine months. The combined filter requires product growth above 25%, gross margin at least 75%, net cash at least 25% of market cap and positive quarterly operating income. Erosion is an assumption. A partnered product may generate royalties rather than direct sales.':'The original five include Geron, which was already modeled when the other four were added. The expansion combines sourced research and single-pass model estimates. Financing can materially change the result. Review company-specific assumptions before comparing firms.'})));
    mount(root,'coverage');
  }
  return {view};
};
