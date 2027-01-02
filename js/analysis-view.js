/* All three views use the same program key and live company inputs.
 * Trial scenarios and peer stresses stay local to the analysis session. */
window.createAnalysisView = function (ui) {
  'use strict';
  const {h, mount, go, companies, categories, changes, entries, fmtM, fmtPrice:money, fmtSignedPrice:dollars,
    fmtDate, fmtPct, clip, shortIndication, withLive, valuationOpts, keyCatalysts, hasEdits, sourceList} = ui;
  const names = {implied:'Market-implied odds', scenarios:'Catalyst scenarios', readthrough:'Scientific read-through'};
  const cases = {bear:'Bear',base:'Base',bull:'Bull'};
  const key = (c,a) => c.ticker + ':' + a.id;
  const path = (mode, row) => '#/analysis/'+mode+(row ? '/'+encodeURIComponent(row.c.ticker)+'/'+encodeURIComponent(row.a.id) : '');
  // A quick record lives on the Candidates tab or, for a company reviewed for the opportunities page, on the Value screen.
  const quickHome = r => fromValue.has(r.c.ticker) ? ['#/value','Value screen →'] : ['#/candidates','Candidates →'];
  const companyLink = r => r.quick ? quickHome(r)[0] : '#/company/'+encodeURIComponent(r.c.ticker)+'/'+encodeURIComponent(r.a.id);
  const num = Number.isFinite;
  const pct = n => fmtPct(n,1);
  const signed = (n,unit) => num(n) ? (n>=0.05?'+':n<=-0.05?'−':'')+Math.abs(n).toFixed(1)+unit : '–';
  const pp = n => signed(n,' pp');
  const change = (x,p) => CatalystScenarios.sortMetric(x,p,'percent');
  const tone = x => !num(x)||Math.abs(x)<1e-9 ? '' : x>0?' good':' bad';
  const div = (cls,...children) => h('div',{class:cls},children);
  const sub = (...xs) => div('ax-small',xs);
  const text = (...xs) => h('p',null,xs);
  const jump = (href,label) => h('a',{href,text:label});
  const outside = (url,label) => /^https:\/\//i.test(url||'') && h('a',{href:url,target:'_blank',rel:'noopener noreferrer',text:label+' ↗'});
  const more = (summary,...body) => h('details',{class:'ax-notes'},h('summary',{text:summary}),div('prose',body));
  const button = (label,onclick) => h('button',{type:'button',class:'btn',text:label,onclick});
  const tag = (label,cls='') => h('span',{class:'ax-tag '+cls,text:label});
  const measure = (title,value,info,cls='') => div('ax-stat',sub(title),div('num ax-value'+cls,value),info && sub(info));
  const seen = new Map(entries.map(r=>[r.ticker+':'+(r.assetId||r.quick?.id),r]));
  // A record kept for the opportunities page values one drug and gives no company value, so it stays out of these views.
  const quick = entries.filter(r=>r.quick && r.quick.from!=='review' && !companies.some(c=>c.ticker===r.ticker));
  const fromValue = new Set(quick.filter(r=>r.quick.from==='value').map(r=>r.ticker));
  const universe = companies.concat([...new Map(quick.map(r=>[r.ticker,r.quick.company])).values()]);
  const catalogue = new Map(categories.map(cat=>[cat.id,cat]));
  const drafts = new Map();
  let graph, news, basis='before';
  const screens = {implied:{q:'',filter:'',order:'gap'}, scenarios:{q:'',filter:'',order:'date',metric:'percent'}};
  const stress = {outcome:'positive',points:0,sales:0,filter:''};

  function select(label, value, options, onChange, cls='') {
    return h('select',{'aria-label':label,class:cls,'data-fk':'ax-'+label,onchange:e=>onChange(e.target.value)},
      options.map(([k,t])=>h('option',{value:k,selected:k===value,text:t})));
  }
  function search(label, value, update) {
    return h('input',{type:'search',placeholder:label,'aria-label':label,'data-fk':'ax-'+label,value,
      oninput:e=>update(e.target.value)});
  }
  function segments(label, value, options, update) {
    return div('seg ax-seg',options.map(([k,t])=>h('button',{type:'button','aria-label':label+' · '+t,
      'aria-pressed':String(value===k),text:t,onclick:()=>{if(k!==value)update(k);}})));
  }
  function table(columns, rows, cls='') {
    return div('table-wrap',h('table',{class:'grid ax-table '+cls},
      h('thead',null,h('tr',null,columns.map(([name,align,sort])=>{
        if (!sort) return h('th',{scope:'col',class:align||'',text:name});
        return h('th',{scope:'col',class:'sortable ax-sort '+align,'aria-sort':sort.direction},
          h('button',{type:'button',onclick:sort.toggle,title:sort.title,'data-fk':'ax-sort-'+name},name,
            h('span',{'aria-hidden':'true',class:'arrow',text:sort.direction==='ascending'?'↑':sort.direction?'↓':'↕'})));
      }))),
      h('tbody',null,rows.map(({cells,active})=>h('tr',{class:active?'ax-selected':''},
        cells.map((cell,i)=>h('td',{class:columns[i][1]||'','data-label':columns[i][0]},cell)))))));
  }
  function collect(read) {
    const rows = new Map();
    for (const company of read ? universe : companies) {
      const isQuick = !companies.includes(company);
      const c=isQuick ? company : withLive(company), opts=isQuick ? {} : valuationOpts(c);
      const base=RNPV.valueCompany(c,opts), keys=keyCatalysts(c);
      for (const a of c.assets) {
        if (!read && a.stage==='Approved') continue;
        const id=key(c,a), v=base.byId[a.id], k=keys[a.id];
        const label=c.ticker+' · '+clip(a.drug,48)+' · '+clip(a.indication,80);
        const fields=[label,c.name,a.drug,a.brand,a.codes,a.indication,a.target,a.modality,a.categoryName,k?.event].join(' ').toLowerCase();
        rows.set(id,{id,label,c,a,k,opts,base,v,quick:isQuick,research:seen.get(id),price:c.market.price,fields});
      }
    }
    return rows;
  }
  function sources(row) {
    const links = row.research?.sources || [];
    const items = [...(row.a.sources||[]), ...links.map(s=>({name:s.label,url:s.url}))];
    return items.length ? more('Program sources',sourceList(items)) : jump(companyLink(row),'Review model assumptions →');
  }
  function method() {
    return div('prose',
      text('Implied odds solve for the approval probability that would make the company value per share equal the quote. The calculation holds other indications, net cash, sales, discount rate and other assets fixed. Each row is a separate test. There is no unique market forecast for a single asset.'),
      text('The model reprices development spending as approval odds change. A quote can fall outside the full range of possible valuations, or multiple probabilities can fit. Only one exact solution earns a gap. Positive gaps mean the model assigns higher odds than the price requires. A gap alone says nothing about which view is right.'),
      text('Before costs includes program development costs. After costs also deducts discounted corporate spending and recomputes financing and share issuance. A fixed historical spending estimate cannot support that calculation. The date beside the quote applies to the price only.'),
      text('Catalyst scenarios use the existing event model. A default miss ends the indication and retains committed costs. A default hit divides current approval odds by the model’s chance of clearing the next catalyst. The base remains the current expected value. Editing a case changes only that case. These are independent what-if valuations.'),
      text('The calendar supplies the first upcoming high-importance event for an indication, or its first medium event if none is high. The asset’s probability estimate can cover a different milestone. Check the event description and trial evidence before using it.'),
      text('Read-through matches use shared clinical settings, biological targets, competitive evidence or product rights. Match strength describes specificity. Clinical effects do not automatically transfer between drugs. Only your hypothetical inputs can change the displayed peer cases.'),
      text('See ',outside('https://www.wipo.int/web-publications/intellectual-property-valuation-in-biotechnology-and-pharmaceuticals/en/3-the-income-approach.html','WIPO on risk-adjusted present value'),' and ',outside('https://www.fda.gov/regulatory-information/search-fda-guidance-documents/multiple-endpoints-clinical-trials','FDA on interpreting multiple endpoints'),'.'));
  }
  function eventInfo(r) {
    const k=r.k;
    if (!k) return div('ax-event',tag('No linked upcoming event'),text(r.a.nextCatalyst || 'See the source record for timing.'),sub('Confirm timing before treating this as an upcoming readout.'));
    return div('ax-event',div('ax-inline',tag(k.type),h('strong',{text:k.dateLabel||fmtDate(k.date)}),outside(k.sourceUrl,'Event source')),
      text(k.event), k.winLooksLike && more('What would count as a win?',text(k.winLooksLike)));
  }
  function toolbar(mode,r,rows,rerender) {
    const options=Array.from(rows.values()).sort((a,b)=>a.label.localeCompare(b.label)).map(x=>[x.id,x.label]);
    const readOnly = r.a.stage==='Approved'||r.quick;
    const nav=h('nav',{class:'opp-tabs','aria-label':'Analysis views'},Object.entries(names).map(([k,t])=>
      h('a',{href:path(k,readOnly && k!=='readthrough' ? null : r),
        'aria-current':mode===k?'page':null,text:t})));
    const controls=div('ax-top',
      h('label',null,sub(mode==='readthrough'?'Source program':'Selected program'),
        select('Choose program',r.id,options,id=>go(path(mode,rows.get(id))))),
      div('',sub('Company value per share'),segments('Valuation basis',basis,[['before','Before costs'],['after','After costs']],k=>{basis=k;rerender();})),
      div('',sub('Model inputs'),jump(companyLink(r),r.quick?'Quick model →':'Open company →')));
    return [div('page-head',h('h1',{text:'Catalyst analysis'}),h('span',{class:'sub',text:'One drug and indication at a time'})),nav,controls,
      div('ax-inline ax-caption',h('strong',{text:r.c.name}),r.a.stage,tag(money(r.price)+' · '+(r.c.market.priceDate?fmtDate(r.c.market.priceDate):'Quote date unavailable')),
        r.quick && tag('Quick model'),!r.quick && hasEdits(r.c.ticker) && tag('Includes saved edits'),r.a.target && clip(r.a.target,80)),
      readOnly && sub('The odds and scenario screens cover unapproved indications with full models. They open on the default example for this selection.')];
  }
  function view(which, ticker, id) {
    const mode=Object.hasOwn(names,which)?which:'implied', read=mode==='readthrough';
    const rows=collect(read);
    if (read && !graph) {
      graph=new Map();
      for(const link of ReadThrough.build(universe)) {
        if (!graph.has(link.from)) graph.set(link.from,[]);
        graph.get(link.from).push(link);
      }
      news=ReadThroughNews.events(companies,changes);
    }
    if (!rows.size) return mount(text('No available models.'),'analysis');
    const selected=rows.get(ticker+':'+id) || [...rows.values()].find(x=>x.c.ticker===ticker) ||
      [...rows.values()].find(x=>x.c.ticker==='RNAC' && x.a.id.includes('myasthenia')) || rows.values().next().value;
    const r=selected;
    function render() {
      const root=div('analysis',toolbar(mode,r,rows,render));
      if (ticker && !rows.has(ticker+':'+id)) root.append(div('ax-warning','That model line is unavailable. Showing '+r.label+'.'));
      if (!read && basis==='after' && !r.base.spending)
        root.append(div('ax-warning','This company has no dynamic corporate spending estimate. Choose Before costs to see its per-share results.'));
      if (read) readthrough(root,r,rows,render);
      else {
        for (const x of rows.values()) {
          if (mode==='implied') x.solve=Implied.solve(x.c,x.a.id,x.opts,x.base,basis);
          else x.cases=CatalystScenarios.cases(x.c,x.a.id,x.opts,{},x.base);
        }
        if (mode==='implied') odds(root,r);
        else scenarios(root,r,render);
        screen(root,mode,r,rows);
      }
      const help=more('Method, assumptions and limitations',method());
      if (read) root.append(help);
      else root.insertBefore(help,root.lastElementChild);
      mount(root,'analysis');
    }
    render();
  }
  const labels = {above:'Price above range',below:'Price below range',multiple:'Multiple fits',
    flat:'Range of fits',missing:'Unavailable',approved:'Approved'};
  function fit(x) {
    return x.status==='unique'?pct(x.implied):labels[x.status];
  }
  function fitNote(x) {
    if (x.status==='unique') return 'Holding all other drugs fixed, '+pct(x.implied)+' approval probability prices the company at '+money(x.price)+' per share.';
    if (x.status==='above') return 'Even the highest modeled value falls '+money(x.price-x.max)+' per share short of the quote. This program alone cannot explain the price.';
    if (x.status==='below') return 'The quote sits '+money(x.min-x.price)+' below the lowest modeled value per share. Review other assets, spending and financing assumptions.';
    if (x.status==='multiple'||x.status==='flat') return 'The same price fits '+[...x.roots.map(pct),...x.intervals.map(([a,b])=>pct(a)+' to '+pct(b))].join(' or ')+'. A single gap would be misleading.';
    return x.reason||'No estimate available.';
  }
  function odds(root,r) {
    const x=r.solve, other=Implied.solve(r.c,r.a.id,r.opts,r.base,basis==='after'?'before':'after');
    const bar=(label,value,cls,alt)=>div('ax-bar',div('',label),
      div('ax-track',num(value) && h('span',{class:'ax-fill '+cls,style:'width:'+value+'%'})),div('num',num(value)?pct(value):alt));
    const before=basis==='before'?x:other,after=basis==='after'?x:other;
    root.append(div('ax-panel',
      div('ax-stats',
        measure('Model approval',pct(x.current),fmtM(r.v.rNPV)+' asset rNPV'),
        measure('Price-implied approval',fit(x),basis==='after'?'After corporate costs':'Before corporate costs'),
        measure('Model minus implied',pp(x.gap),'Percentage points',tone(x.gap)),
        measure('Company value / share',money(x.model),'Quote '+money(x.price))),
      div('ax-split',
        div('ax-chart',bar('Model',x.current,'blue'),bar('Implied before costs',before.implied,'jade',fit(before)),
          bar('Implied after costs',after.implied,'jade',fit(after))),
        div('ax-explain',text(fitNote(x)),num(x.min) && sub('Company value over 0–100% approval odds · '+money(x.min)+' to '+money(x.max)),
          x.decreasing && sub('On part of this curve, expected development costs rise faster than expected proceeds.'))),
      div('ax-actions',jump('#/mispricing/'+encodeURIComponent(r.c.ticker)+'/'+encodeURIComponent(r.a.id),'Test mispricing →'),jump(path('scenarios',r),'Test catalyst scenarios →'),jump(path('readthrough',r),'Review related drugs →'),
        more('See assumptions',text('The model holds all other indications fixed at '+fmtM(r.base.pipelineRNPV-r.v.rNPV)+' of rNPV, net cash at '+fmtM(r.base.netCash)+' and other assets at '+fmtM(r.base.otherAssets)+'.'),
          text('Peak sales '+fmtM(r.opts.overrides?.[r.a.id]?.peakSalesUSDm??r.a.peakSalesUSDm)+' · discount rate '+pct(r.base.discountRate*100)+' · '+(r.c.market.sharesDilutedM||r.c.market.sharesBasicM)+'M '+(r.c.market.sharesDilutedM?'diluted':'basic')+' shares.'),
          num(x.atZero)&&text('Company value at zero approval odds is '+money(x.atZero)+' per share. At 100% it is '+money(x.atHundred)+'.'),
          r.base.spending && text('Corporate spending has a present value of '+fmtM(r.base.spending.pv)+'. The financing plan assumes '+fmtM(r.base.spending.raise)+' in equity issuance.'),
          r.a.pos.rationale&&text(r.a.pos.rationale)),sources(r))));
  }

  function scenarios(root,r,render) {
    const edits=drafts.get(r.id)||{};
    const start=CatalystScenarios.cases(r.c,r.a.id,r.opts,edits,r.base);
    const outputs={}, inputs=[], warning=div('ax-warning'), graphBox=div('ax-range');
    const panel=div('ax-panel',eventInfo(r),
      div('ax-inline ax-model',h('strong',{text:'Model chance of catalyst success · '+pct(start.probability)}),
        'Current approval · '+pct(r.v.loa*100),jump(path('implied',r),'Check implied odds →'),jump(path('readthrough',r),'See peers →')),
      !start.split && div('ax-warning','The model odds do not support a binary split. The outer cases use 0% and 100% approval as stress tests.'),
      div('ax-small','Edit approval odds or peak sales to reprice each case. Changes stay here until reset or reload. The table below keeps the original cases.'));
    const controls=div('ax-cases');
    function input(k,field,label,max) {
      const name=cases[k]+' '+label;
      const n=h('input',{type:'number',min:0,max,step:'any',required:true,'aria-label':name,'data-fk':'ax-'+k+field,
        value:+start[k][field].toFixed(4),class:'cell-in'+(edits[k]?.[field]!=null?' edited':'')});
      n.addEventListener('input',()=>{
        if (n.validity.valid && num(n.valueAsNumber)) {
          edits[k]={...edits[k],[field]:n.valueAsNumber};
          drafts.set(r.id,edits);
          n.classList.add('edited');
        }
        draw();
      });
      inputs.push(n);
      return h('label',null,sub(label),n);
    }
    for (const [k,name] of Object.entries(cases)) {
      outputs[k]=div('ax-result');
      controls.append(div('ax-case '+k,h('h3',{text:name}),
        div('ax-inputs',input(k,'pct','Approval %',100),input(k,'peak','Peak sales $M',10000000)),outputs[k]));
    }
    function draw() {
      const invalid=inputs.some(i=>!i.validity.valid || !num(i.valueAsNumber));
      warning.hidden=!invalid;
      warning.textContent=invalid?'Enter approval from 0 to 100 and peak sales from 0 to 10,000,000 in USD millions.':'';
      graphBox.replaceChildren();
      if(invalid){for(const el of Object.values(outputs)) el.replaceChildren();return;}
      const result=CatalystScenarios.cases(r.c,r.a.id,r.opts,edits,r.base);
      const prices=Object.keys(cases).map(k=>result[k][basis]);
      const scale=Math.max(0,r.price||0,...prices.filter(num));
      const messages=[];
      for(const [k,name] of Object.entries(cases)) {
        const z=result[k],value=z[basis],diff=change(value,r.price);
        const delta=basis==='before'?z.changeBefore:z.changeAfter;
        const ratio=scale>0 && num(value)?100*Math.max(0,value)/scale:0;
        outputs[k].replaceChildren(
          div('ax-inline',div('ax-value num',money(value)),div('num'+tone(diff),signed(diff,'%')+' vs. quote')),
          div('ax-track',h('span',{class:'ax-fill '+k,style:'width:'+ratio+'%'}),
            r.price>0 && num(value) && h('i',{class:'ax-price',style:'left:'+100*r.price/scale+'%'})),
          sub('Asset rNPV '+fmtM(z.value)+' · '+dollars(delta)+' / share vs. model'),
          sub('Before costs '+money(z.before)+' · After costs '+money(z.after)));
        if (num(value)&&value<0) messages.push(name+' has an equity deficit. The price comparison floors equity at zero.');
        if (basis==='after'&&z.issuance==='unsold') messages.push(name+' cannot fund the assumed share sale at a positive model value.');
      }
      if (prices.every(num) && (prices[0]>prices[1] || prices[1]>prices[2]))
        messages.push('These assumptions put the values out of order. Check case inputs and remaining development costs.');
      if (messages.length) { warning.hidden=false; warning.textContent=messages.join(' '); }
      graphBox.append(sub('Values in USD per share. The vertical marker is the '+money(r.price)+' quote. Changes compare each case with the current company model.'));
    }
    draw();
    panel.append(controls,graphBox,warning,
      div('ax-actions',button('Reset cases',()=>{drafts.delete(r.id);render();}),
        more('How the cases start',text('Bear assumes the indication fails and committed costs remain. Base keeps the current model. Bull assumes the next catalyst succeeds, with remaining approval risk. These are separate valuations. Do not average the three.'),
          text('When you edit a case, the model recalculates expected development costs for that approval probability. Peak sales are in millions of dollars. Other indications remain unchanged.'),
          text(r.a.nextCatalyst)),sources(r)));
    root.append(panel);
  }

  function screen(root,mode,r,rows) {
    const odds=mode==='implied', s=screens[mode], list=[...rows.values()];
    const count=h('span',{class:'num ax-small','aria-live':'polite'});
    const result=div('');
    const filters=odds?[['','All solutions'],['unique','Single probability'],['positive','Model above implied'],['negative','Model below implied'],
      ['above','Price above range'],['below','Price below range'],['many','Multiple fits'],['missing','Missing inputs']]:
      [['','All programs'],['linked','Linked upcoming events'],['trial','Trial readouts'],['decision','FDA decisions'],['unlinked','No linked event']];
    const orders=odds?[['gap','Largest positive gap'],['low','Most negative gap'],['absolute','Largest absolute gap'],['implied','Highest implied odds']]:
      [['date','Soonest catalyst'],...Object.entries(cases).flatMap(([k,name])=>[
        [k+'-desc',name+' · highest first'],[k+'-asc',name+' · lowest first']
      ]),['spread','Widest spread / share']];
    orders.push(['ticker','Ticker'],['value','Highest asset rNPV']);
    let orderSelect;
    function controls(){
      orderSelect=select('Sort programs',s.order,orders,v=>{s.order=v;draw();});
      return div('opp-toolbar',search('Search ticker, drug, target or disease',s.q,v=>{s.q=v;draw();}),
        select('Filter programs',s.filter,filters,v=>{s.filter=v;draw();}),orderSelect,
        button('Reset filters',()=>{Object.assign(s,{q:'',filter:'',order:orders[0][0]});if(!odds) setMetric('percent');bar.replaceWith(bar=controls());draw();}),count);
    }
    const metric=div('ax-inline ax-case-sort');
    function setMetric(value) {
      s.metric=value;
      metric.replaceChildren('Sort cases by',segments('Sort cases by',value,[['percent','% vs. quote'],['price','$ / share']],v=>{
        setMetric(v);
        draw();
        metric.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
      }));
    }
    if (!odds) setMetric(s.metric);
    let bar=controls();
    const topic=odds?'Approval odds across the pipeline':'Compare catalyst scenarios';
    const summary=odds?list.filter(x=>x.solve.status==='unique').length+' unique fits':
      list.filter(x=>x.k).length+' with a linked event';
    root.append(div('ax-section',div('ax-inline',h('h2',{text:topic}),tag(summary),!odds&&metric),
      sub(odds?'Each row solves for one approval probability with the rest of that company held fixed. Gaps are in percentage points.':
        'Sort Bear, Base or Bull by selecting a column heading or using the menu. The table uses default cases.'),bar,result));
    function matches(x) {
      const z=x.solve;
      switch(s.filter) {
        case '':return true;
        case 'positive':return z.gap>0;
        case 'negative':return z.gap<0;
        case 'many':return ['flat','multiple'].includes(z.status);
        case 'linked':return !!x.k;
        case 'unlinked':return !x.k;
        case 'trial':return x.k && /readout|phase [123]|data|interim/i.test(x.k.type);
        case 'decision':return x.k?.type==='FDA decision';
        default:return z.status===s.filter;
      }
    }
    function caseColumn([k,name]) {
      const direction=s.order===k+'-asc'?'ascending':s.order===k+'-desc'?'descending':null;
      const title='Sort '+name+' by '+(s.metric==='percent'?'change vs. quote':'value per share');
      function toggle() {
        orderSelect.value=s.order=k+(direction==='descending'?'-asc':'-desc');
        draw();
        result.querySelector('th[aria-sort] button').focus({preventScroll:true});
      }
      return [name,'r',{direction,title,toggle}];
    }
    function sortValue(x) {
      const z=x.solve, a=x.cases;
      switch(s.order) {
        case 'ticker':return x.label;
        case 'date':return x.k?.date;
        case 'value':return -x.v.rNPV;
        case 'gap':return num(z.gap)?-z.gap:null;
        case 'low':return z.gap;
        case 'absolute':return num(z.gap)?-Math.abs(z.gap):null;
        case 'implied':return num(z.implied)?-z.implied:null;
        case 'spread':return num(a.bear[basis])?-Math.abs(a.bull[basis]-a.bear[basis]):null;
        default:{
          const [k,dir]=s.order.split('-');
          return CatalystScenarios.sortMetric(a[k][basis],x.price,s.metric,dir);
        }
      }
    }
    function draw() {
      const query=s.q.toLowerCase().trim().split(/\s+/);
      const shown=list.filter(x=>query.every(w=>x.fields.includes(w)) && matches(x));
      shown.sort((a,b)=>{
        const x=sortValue(a), y=sortValue(b);
        if(x==null||y==null)return Number(x==null)-Number(y==null)||a.label.localeCompare(b.label);
        return (typeof x==='string'?x.localeCompare(y):x-y)||a.label.localeCompare(b.label);
      });
      count.textContent=shown.length+' of '+list.length;
      if (!shown.length) {result.replaceChildren(div('empty','No programs match these filters.'));return;}
      const cols=odds?[['Program'],['Stage'],['Quote','r'],['Model / share','r'],['Approval','r'],['Implied','r'],['Gap','r'],['Company range / share','r']]:
        [['Program'],['Catalyst'],['P(hit)','r'],['Quote','r'],...Object.entries(cases).map(caseColumn)];
      const entries=shown.map(x=>{
        const a=x.a, z=x.solve;
        const first=div('',h('a',{class:'ax-ticker',href:path(mode,x),title:a.drug+' · '+a.indication},
          h('span',{class:'tick',text:x.c.ticker}), ' '+clip(a.drug,38)),sub(shortIndication(a.indication)),hasEdits(x.c.ticker)&&tag('Edited'));
        const price=div('num',money(x.price));
        const cells=odds?[first,a.stage,price,div('num',money(z.model)),div('num',pct(z.current)),
          div(z.status==='unique'?'num':'ax-small',fit(z)),div('num'+tone(z.gap),pp(z.gap)),
          num(z.min)?div('num',money(z.min)+' – '+money(z.max)):sub(z.reason)]:
          [first,x.k?div('',x.k.type,sub(clip(x.k.dateLabel||fmtDate(x.k.date),58))):sub('No linked event'),
            x.cases.split?pct(x.cases.probability):sub('Check odds'),price,
            ...Object.keys(cases).map(k=>{
              const p=x.cases[k][basis],rel=change(p,x.price);
              return !num(p)?'–':div('num',money(p),div('ax-small'+tone(rel),signed(rel,'%')));
            })];
        return {cells,active:x.id===r.id};
      });
      result.replaceChildren(table(cols,entries,odds?'ax-odds':'ax-scenarios'));
    }
    draw();
  }
  function readthrough(root,r,rows,render) {
    const rank={High:3,Medium:2,Low:1};
    const peers = graph.get(r.id)||[];
    const updates=news.filter(n=>n.key===r.id);
    const direction={positive:'Source odds rose',negative:'Source odds fell',mixed:'Source odds moved both ways',review:'Review evidence'};
    function logged(n) {
      const row=rows.get(n.key), size=graph.get(n.key)?.length||0;
      return div('ax-story',div('ax-inline',jump(path('readthrough',row),row.label),tag(size+' peer '+(size===1?'line':'lines'))),
        text(n.text),div('ax-inline ax-small','Logged '+fmtDate(n.date)+' · '+direction[n.direction],n.url?outside(n.url,n.label):jump('#/changes','Daily changes →')));
    }
    const loggedKeys=new Set();
    const related=news.filter(n=>{
      if (!graph.has(n.key) || loggedKeys.has(n.key)) return false;
      loggedKeys.add(n.key);
      return true;
    }).slice(0,40);
    const count=graph.size;
    const nav=div('ax-inline',h('strong',{text:'From daily changes'}),
      related.length ? select('Recent updates with related programs','',[['','Select a logged update ('+related.length+')'],
        ...related.map((n,i)=>[String(i),fmtDate(n.date)+' · '+rows.get(n.key).label])],
        i=>{if(i!=='')go(path('readthrough',rows.get(related[+i].key)));},'ax-recent') : sub('No linked updates'),
      more('Review recent evidence ('+Math.min(20,news.length)+')',news.length?news.slice(0,20).map(logged):text('No relevant changes logged.')));
    root.append(div('ax-news',nav,sub('Matches use the tracker’s clinical and regulatory log. Dates refer to when an update was logged. Source odds describe revisions to that company’s model.')));
    const cat=catalogue.get(r.a.categoryId);
    const external=cat?.drugs?.filter(d=>!d.tracked && d.ticker!==r.c.ticker) || [];
    root.append(div('ax-panel',updates.length ? logged(updates[0]) : eventInfo(r),
      updates.length>1 && more('Earlier logged evidence',updates.slice(1).map(logged)),
      div('ax-actions',sources(r),cat && jump('#/category/'+encodeURIComponent(cat.id),'Compare '+clip(cat.name,48)+' →'),
        external.length>0 && more('Other drugs in the category ('+external.length+')',
          text('These are additional benchmarks. Check the indication and population before comparing.'),
          h('ul',{class:'list'},external.map(d=>h('li',null,d.company+' · '+d.drug+' · '+d.status+' ',outside(d.sourceUrl,'Source'))))))));
    const title=div('ax-inline',h('h2',{text:'Potential effects on other companies'}),tag(peers.length+' related program'+(peers.length===1?'':'s')),
      sub(count+' source programs have matches'));
    const linked=[...graph.keys()].map(k=>rows.get(k)).filter(Boolean).sort((a,b)=>a.label.localeCompare(b.label));
    const picker=select('Browse sources with matches','',[['','Browse linked programs'],...linked.map(a=>[a.id,a.label])],
      k=>{if(k)go(path('readthrough',rows.get(k)));},'ax-recent');
    const section=div('ax-section',title,sub('Strength describes how closely the programs match. A shared disease alone is weak evidence for a change in approval odds.'));
    root.append(section);
    if (!peers.length) {
      section.append(div('ax-event',text('No specific peer relationship found in the current company models. This screen can miss links when the records use different terminology.'),picker));
      return;
    }
    const list=div(''), hint=sub(''), loading=h('span',{class:'ax-small','aria-live':'polite'});
    const input=(label,field,min,max)=>{
      const el=h('input',{type:'number',min,max,step:'any',required:true,class:'cell-in','aria-label':label,'data-fk':'ax-'+field,value:stress[field]});
      el.addEventListener('input',()=>{if (el.validity.valid) stress[field]=el.valueAsNumber;draw();});
      return h('label',null,label,' ',el);
    };
    const tests=div('ax-inline ax-model',h('strong',{text:'Test peer assumptions'}),
      input('Approval shift (pp)','points',-100,100),input('Peak sales shift (%)','sales',-100,500),
      button('Clear shifts',()=>{stress.points=0;stress.sales=0;render();}));
    const tools=div('ax-filters',
      segments('Source outcome',stress.outcome,[['positive','If positive'],['negative','If negative']],v=>{stress.outcome=v;render();}),
      select('Match strength',stress.filter,[['','All strengths'],['High','High'],['Medium','Medium'],['Low','Low']],v=>{stress.filter=v;draw();}),
      picker,loading);
    section.append(tools,tests,hint,list);
    function draw(){
      const valid=[...tests.querySelectorAll('input')].every(n=>n.validity.valid);
      hint.textContent=valid?'The outcome changes the interpretation only. Shifts apply independently to each row. Approval stays at 100% for approved drugs. Values below show changes from the peer’s current model.':
        'Enter an approval shift between −100 and 100 points and a peak sales shift between −100% and 500%.';
      if (!valid) {list.replaceChildren();loading.textContent='';return;}
      const filtered=peers.filter(p=>!stress.filter||p.strength===stress.filter).sort((a,b)=>rank[b.strength]-rank[a.strength]||a.to.localeCompare(b.to));
      loading.textContent=filtered.length+' of '+peers.length;
      if (!filtered.length) {list.replaceChildren(div('empty','No peers of this strength. Select All strengths to see every match.'));return;}
      const items=filtered.map(l=>{
        const y=rows.get(l.to), a=y.a;
        const z=CatalystScenarios.peer(y.c,a.id,stress.points,stress.sales,y.opts,y.base);
        const d=basis==='after'?z.changeAfter:z.changeBefore;
        const model=basis==='after'?y.base.spending?.perShareAfter:y.base.perShare;
        return {cells:[
          div('',h('strong',{text:y.c.ticker+' · '+a.drug}),sub(a.indication),sub(a.stage+(y.quick?' · Quick model':'')),
            jump(companyLink(y),y.quick?quickHome(y)[1]:'Company model →'),sources(y)),
          div('',div('ax-inline',tag(l.strength),h('strong',{text:l.kind})),text(l.reason),sub(l.caution)),
          div('',text(l[stress.outcome]), y.k&&sub('Next · '+(y.k.dateLabel||fmtDate(y.k.date))+' · '+y.k.type),
            !y.quick && !z.approved && jump(path('scenarios',y),'Model this catalyst →')),
          div('',div('num ax-em'+tone(d),dollars(d)+' / share'),
            sub(num(model)?money(model)+' → '+money(z[basis]):'After costs unavailable'),
            sub('Asset Δ '+(z.delta>0?'+':'')+fmtM(z.delta)),
            sub(z.approved?'Approved':pct(z.initialPct)+' → '+pct(z.pct)+(z.capped?' · capped':'')),
            sub('Peak '+fmtM(z.initialPeak)+' → '+fmtM(z.peak)))
        ]};
      });
      list.replaceChildren(table([['Related program'],['Why it matters'],[stress.outcome==='positive'?'If the source succeeds':'If the source disappoints'],['Hypothetical change']],items,'ax-peers'));
    }
    draw();
  }
  return {view,method};
};
