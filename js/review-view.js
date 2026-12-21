window.createReviewView=function(ui){
  'use strict';
  const {h,mount,go,fmtM,fmtPrice,fmtDate,withLive,valuationOf,hasEdits,companies,data}=ui;
  const C=window.Conviction,F=window.Forecast, archive=data.forecasts;
  const fmt=(v,d=1)=>Number.isFinite(v)?v.toFixed(d):'–';
  const money=v=>Number.isFinite(v)?fmtPrice(v):'–';
  const pct=v=>Number.isFinite(v)?fmt(v)+'%':'–';
  const signed=v=>(v>0?'+':'')+pct(v);
  const tone=v=>v>0?'iv-up':v<0?'iv-down':'';
  const div=(cls,...xs)=>h('div',{class:cls},xs),sub=(...xs)=>div('iv-small',xs);
  const p=(...xs)=>h('p',null,xs),strong=text=>h('strong',{text});
  const mark=(text,cls='')=>h('span',{text,class:cls});
  const link=(href,text)=>h('a',{href,text});
  const source=(href,text)=>F.link(href)?h('a',{href,target:'_blank',rel:'noopener noreferrer',text:text+' ↗'}):null;
  const details=(title,...xs)=>h('details',{class:'iv-details'},h('summary',{text:title}),xs);
  const btn=(text,onclick,extra={})=>h('button',{type:'button',class:'btn',text,onclick,...extra});
  const stat=(label,value,info,cls='')=>div('iv-metric',sub(label),div('iv-value num '+cls,value),sub(info));
  const title=(name,info)=>div('page-head',h('h1',{text:name}),sub(info));
  const select=(label,values,current,change)=>h('select',{'aria-label':label,onchange:e=>change(e.target.value)},
    values.map(([value,text])=>h('option',{value,text,selected:value===current})));
  const search=(label,q,change)=>h('input',{type:'search',placeholder:label,'aria-label':label,value:q,oninput:e=>change(e.target.value)});
  const cell=(label,cls,...items)=>h('td',{'data-label':label,class:cls},items);
  function csv(file,rows){
    const enc=x=>{
      if(typeof x==='number')return String(Number(x.toFixed(6)));
      const s=String(x??'');
      return '"'+(/^[\s]*[+@=\-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
    };
    const blob=new Blob(['\uFEFF',rows.map(row=>row.map(enc).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    h('a',{href:url,download:file+'.csv'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function sortable(columns,state,render){
    const head=h('tr'),body=h('tbody');
    const update=()=>{
      head.replaceChildren(...columns.map(([k,label],i)=>{
        const active=state.sort===k;
        return h('th',{scope:'col',class:i?'r':'','aria-sort':active?(state.dir===1?'ascending':'descending'):'none'},
          btn(label+(active?(state.dir===1?' ↑':' ↓'):' ↕'),()=>{
            state.dir=active?-state.dir:['t','days','start'].includes(k)?1:-1;state.sort=k;render();
            head.children[i].firstChild.focus({preventScroll:true});
          },{class:'rv-sort'}));
      }));
    };
    return {update,body,el:div('iv-scroll',h('table',{class:'grid rv-table'},h('thead',null,head),body))};
  }
  const ds={sort:'score',dir:-1,scope:'review',q:'',unit:'pct'};
  const nextLabel=r=>!r.event?'–':(r.event.certainty==='fixed'?'':'~')+(r.days?r.days+'d':'Today / open');
  function dashboard(ticker){
    const day=F.day(),cs=companies.map(orig=>{
      const t=orig.ticker;return C.evaluate(withLive(orig),valuationOf(orig),data.independent[t],data.diligence[t],day);
    });
    const focused=cs.find(r=>r.t===ticker);
    const rated=cs.filter(r=>r.review), independent=cs.filter(r=>r.d);
    const root=div('iv rv',title('Conviction dashboard',rated.length+' graded · '+independent.length+' independent valuations · '+cs.length+' companies'));
    const summary=div('mp-stats'),list=div('rv-board');
    const columns=[['t','Company'],['score','Score'],['p','Quote'],['tracker','After costs'],['bear','Bear'],['base','Base'],['bull','Bull'],
      ...Object.entries(C.factors),['days','Next']];
    const panel=div('rv-panel'),counter=sub(),download=btn('Export CSV',exportRows);
    const table=sortable(columns,ds,draw);
    const filters=[['review','Graded companies'],['first','First five'],['added','New companies ('+data.coverage.added.length+')'],['split','Models disagree'],['both','Both above quote'],['independent','Independent coverage'],['all','All companies']];
    const grouped=()=>ds.scope==='first'||ds.scope==='added';
    if(focused&&(!focused.review||ds.q||(!['review','all','independent'].includes(ds.scope)&&!(grouped()&&data.coverage[ds.scope].includes(ticker))))){
      ds.scope=focused.review?'review':focused.d?'independent':'all';ds.q='';
    }
    const unit=select('Show valuations',[['pct','% vs quote'],['value','Value per share']],ds.unit,v=>{ds.unit=v;draw();});
    const filter=select('Review group',filters,ds.scope,v=>{ds.scope=v;draw();});
    const query=search('Ticker or company',ds.q,v=>{ds.q=v;draw();});
    const selectors=div('iv-tools',query,filter,unit,download,counter);
    let shown=[];
    function exportRows(){
      csv('conviction-'+day,[['Ticker','Price date','Price','Tracker before','After costs','Cost basis','Bear','Base','Bull','Bear %','Base %','Bull %','Score / 100',...Object.values(C.factors),'Timing','Source window','Next event','Review date','Key assumption','What to check'],
        ...shown.map(r=>[r.t,r.priceDate,r.p,r.before,r.cost,r.basis,r.low,r.mid,r.high,r.bear,r.base,r.bull,r.score,...Object.keys(C.factors).map(k=>r[k]),r.event?.certainty,r.event?.dateLabel,r.event?.event,r.date,r.driver,r.test])]);
    }
    const group=r=>grouped()?data.coverage[ds.scope].includes(r.t):ds.scope==='all'||(ds.scope==='review'?r.review:ds.scope==='independent'?r.d:ds.scope==='split'?r.split:r.base>0&&r.tracker>0);
    function draw(){
      const by=ds.unit==='value'?({bear:'low',base:'mid',bull:'high',tracker:'cost'}[ds.sort]||ds.sort):ds.sort;
      const q=ds.q.toLowerCase().trim();
      shown=C.sort(cs.filter(r=>group(r)&&[r.t,r.c.name,r.d?.drug].join(' ').toLowerCase().includes(q)),by,ds.dir);
      counter.textContent=shown.length+' companies';download.disabled=!shown.length;
      table.update();
      const both=shown.filter(r=>r.tracker>0&&r.base>0);
      const next=C.sort(shown.filter(r=>r.event?.certainty==='fixed'),'days',1)[0];
      const top=C.sort(shown.filter(r=>r.score!=null),'score',-1)[0];
      summary.replaceChildren(stat('Highest score',top?top.t+' · '+top.score:'–','Research priority out of 100'),
        stat('Both models above quote',String(both.length),both.length<=4&&both.length?both.map(r=>r.t).join(' · '):'After costs and independent base'),
        stat('Models disagree',String(shown.filter(r=>r.split).length),'Opposite sides of the quote'),
        stat('Next fixed date',next?next.t+' · '+nextLabel(next):'–',next?fmtDate(next.event.date)+' · '+next.event.type:'No upcoming fixed date'));
      const rows=shown.map(r=>{
        const picked=r===focused;
        const fields=columns.map(([k,label])=>{
          if(k==='t')return cell(label,'',link('#/conviction/'+r.t,r.t),sub(r.d?.name||r.c.name));
          if(k==='p')return cell(label,'r num',money(r.p),sub(fmtDate(r.priceDate)));
          if(k==='score')return cell(label,'r num',r.score==null?'–':div('rv-score',strong(r.score),h('meter',{min:0,max:100,value:r.score,'aria-label':r.t+' priority'})));
          if(k==='days')return cell(label,'r',mark(nextLabel(r),'num'),sub(r.event?.certainty));
          if(k in C.factors)return cell(label,'r num',r[k]==null?(r.review?'N/A':'–'):mark(r[k]+'/5','rv-grade rv-g'+r[k]));
          const value=r[({tracker:'cost',bear:'low',base:'mid',bull:'high'})[k]];
          return cell(label,'r num '+tone(r[k]),ds.unit==='value'?money(value):signed(r[k]),
            k==='base'&&r.split?sub('Disagree'):k==='tracker'&&r.basis==='gapCase'?sub('Historical'):null);
        });
        const tr=h('tr',{class:'click'+(picked?' rv-selected':''),onclick:e=>{
          if(!e.target.closest('a'))go('#/conviction/'+r.t);
        }},fields);return tr;
      });
      table.body.replaceChildren(...(rows.length?rows:[h('tr',null,h('td',{colspan:columns.length,text:'No matching companies in this group.'}))]));
    }
    root.append(p('Select a company to check its assumptions and upcoming catalyst. Bear, base and bull come from the independent cash-flow model. A higher score indicates a stronger case for further research.'),summary);
    if(focused){panel.append(reviewPanel(focused));root.append(panel);}
    list.append(selectors,table.el,sub('Timing uses New York dates for the next medium or high importance event. ~ marks approximate timing. N/A means the clinical grade does not apply. A dash means missing coverage.'));
    root.append(list,details('Scoring and coverage',
      p('Base upside contributes 0–30 points, scaling linearly from −50% to +50%. Bear value relative to the quote contributes 0–20 points, capped at the quote. The remaining 50 points average applicable research grades from 1 (weak) to 5 (strong).'),
      p('Clinical grades reflect human evidence. Commercial grades reflect demand and reimbursement. Funding measures resilience to dilution, differentiation measures competitive advantage, and confidence measures support for the assumptions. Purely commercial reviews omit the clinical grade. Timing is shown separately.'),
      p('Grades are judgments from the dated reviews. These weights are illustrative and have no backtested predictive claim. The dashboard uses the latest available quotes and published independent presets. Saved edits affect the tracker column only. Research grades do not change approval odds.'),
      link('#/predictions','Check prediction history →')));
    draw();mount(root,'conviction');
  }
  function reviewPanel(r){
    const review=r.review,ev=r.event;
    const fact=(label,...body)=>div('',h('h3',{text:label}),...body);
    const links=review?.sources||r.d?.sources||[];
    return div('rv-detail',
      div('iv-footer',strong(r.t+' · '+r.c.name),sub(review?'Graded '+fmtDate(review.date):'Awaiting grades'),link('#/conviction','Close review ×')),
      div('rv-strip',stat('Quote',money(r.p),fmtDate(r.priceDate)),stat('Tracker after costs',money(r.cost),r.basis==='gapCase'?'Historical estimate':hasEdits(r.t)?'Includes edits':signed(r.tracker)),
        ...['Bear','Base','Bull'].map((s,i)=>stat(s,money([r.low,r.mid,r.high][i]),signed([r.bear,r.base,r.bull][i]),tone([r.bear,r.base,r.bull][i])))),
      div('iv-facts',fact('What drives the difference?',p(r.driver||r.d?.thesis||'No independent review yet.')),
        fact('Evidence and risk',p(r.rationale||r.d?.evidence||'No research grades yet.')),
        fact('What to check',p(r.test||r.d?.watch||'Check the company record for the next milestone.'))),
      ev&&p(strong((ev.dateLabel||fmtDate(ev.date))+' · '+ev.certainty+' · '),ev.event,' ',source(ev.sourceUrl,'Event source')),
      div('iv-footer',r.d&&link('#/independent/'+r.t,'Test cash flows →'),link('#/company/'+r.t,'Company model →'),
        link('#/predictions/'+r.t,'Prediction history →'),details('Review sources',links.map(([title,url])=>p(source(url,title))))));
  }
  const localKey='bt-local-resolutions-v1';
  const localRead=()=>{try{const xs=JSON.parse(localStorage.getItem(localKey)||'[]');return Array.isArray(xs)?xs.filter(x=>x&&typeof x.key==='string'):[];}catch{return [];}};
  const identity=r=>r.kind+'|'+(r.key||r.ticker+'/'+r.assetId);
  function tabs(values,ticker){
    const suffix=ticker?'/'+encodeURIComponent(ticker):'';
    return h('nav',{class:'opp-tabs','aria-label':'Prediction history views'},
      h('a',{href:'#/predictions'+suffix,'aria-current':values?null:'page',text:'Clinical predictions'}),
      h('a',{href:'#/predictions/values'+suffix,'aria-current':values?'page':null,text:'Valuation checks'}));
  }
  function valuations(ticker){
    const snapshots=archive.valuations,active={sort:'t',dir:1,field:'base',horizon:90,date:snapshots.at(-1).date,q:ticker||''};
    const columns=[['t','Ticker'],['price','Start quote'],['before','Before costs'],['after','After costs'],['bear','Bear'],['base','Base'],['bull','Bull'],['close','Later quote'],['error','Gap'],['status','Status']];
    const table=sortable(columns,active,draw),summary=div('mp-stats');
    const root=div('iv rv',title('Valuation checks','Frozen company scenarios'),tabs(true,ticker),
      p('Compare each saved estimate with the first available close on or after a fixed horizon. A positive gap means the estimate exceeded the later price. This tests how valuations compare with market prices, without treating those prices as intrinsic value.'));
    let visible=[];
    const exportBtn=btn('Export CSV',()=>csv('valuation-checks-'+active.date,[
      ['Captured','Company','Start date','Start quote','Tracker','After costs','Bear','Base','Bull','Target date','Close date','Later quote','Series','Gap % of initial price','Status'],
      ...visible.map(x=>[active.date,x.t,x.priceDate,x.price,x.before,x.after,x.bear,x.base,x.bull,x.target,x.end,x.close,active.field,x.error,x.status])]));
    root.append(div('iv-tools',select('Capture date',[...snapshots].reverse().map(s=>[s.date,fmtDate(s.date)]),active.date,v=>{active.date=v;draw();}),
      select('Comparison horizon',[30,90,365].map(v=>[String(v),v+' days']),'90',v=>{active.horizon=+v;draw();}),
      select('Valuation series',[['base','Independent base'],['before','Before costs'],['after','After costs'],['bear','Independent bear'],['bull','Independent bull']],active.field,v=>{active.field=v;draw();}),
      search('Filter tickers',active.q,v=>{active.q=v;draw();}),exportBtn),summary,table.el,
      details('Measurement limits',p('One observation per company at the selected capture. Gap equals the chosen estimate less the later close, divided by the starting quote. Mean absolute gap ignores direction. Historical fixed cost cases are excluded from the after-cost column.'),
        p('If no close is recorded within seven calendar days of the target, the observation remains missing. Mergers, splits, delistings and dividends can distort comparisons. Review corporate actions and missing names before drawing conclusions.')));
    function draw(){
      const pool=F.comparisons(archive,active.date,active.horizon);
      visible=C.sort(pool.filter(r=>r.t.includes(active.q.trim().toUpperCase())).map(r=>{
        const value=r[active.field],error=r.close!=null&&value!=null&&r.price>0?100*(value-r.close)/r.price:null;
        return {...r,status:value==null?'Unmodeled':r.status,error};
      }),active.sort,active.dir);
      const done=visible.filter(r=>r.error!=null);
      const avg=fn=>done.length?done.reduce((sum,x)=>sum+fn(x.error),0)/done.length:null;
      summary.replaceChildren(stat('Comparison date',fmtDate(pool[0]?.target),'Up to seven more days for a quote'),
        stat('Observed',done.length+' / '+visible.filter(r=>r[active.field]!=null).length,'Companies with a matching estimate'),
        stat('Mean gap',signed(avg(x=>x)),'Signed · % of starting quote'),stat('Mean absolute gap',pct(avg(Math.abs)),'Magnitude · % of starting quote'));
      exportBtn.disabled=!visible.length;
      table.update();
      table.body.replaceChildren(...visible.map(r=>h('tr',null,columns.map(([k,label])=>cell(label,k==='t'?'':'r num',
        k==='t'?link('#/conviction/'+r.t,r.t):k==='status'?r.status:k==='error'?signed(r.error):money(r[k]),
        k==='price'?sub(fmtDate(r.priceDate)):k==='close'&&r.end?sub(fmtDate(r.end)):null)))));
      if(!visible.length)table.body.append(h('tr',null,h('td',{colspan:columns.length,text:'No matching ticker.'})));
    }
    draw();mount(root,'predictions');
  }
  const state={sort:'start',dir:1,kind:'event',status:'all',scope:'latest',q:'',opened:'',route:null};
  function history(ticker,kind){
    if(ticker==='values')return valuations(kind);
    const day=F.day(),route=[ticker,kind].join('/');
    if(state.route!==route){
      Object.assign(state,{route,q:ticker||'',status:'all',scope:'latest',opened:'',kind:kind==='approval'?'approval':'event'});
    }
    const cached=localRead(),today=new Map(companies.map(c=>[c.ticker,c]));
    const current=new Map(companies.map(c=>[c.ticker,window.RNPV.valueCompany(c)]));
    const getRows=()=>F.rows(archive,state.kind,cached,day).map(r=>{
      const company=today.get(r.ticker),m=company?.market,v=current.get(r.ticker),a=v?.byId[r.assetId];
      const newer=m?.priceDate>r.date;
      const move=F.movement(r,m?.price,m?.priceDate);
      const status=r.counted?'Scored':r.result?.outcome==='void'?'Excluded':r.result?'Superseded':!r.eligible?'Excluded':
        r.kind==='event'&&r.end<day?'Check result':'Waiting';
      return {...r,status,move,t:r.ticker,liveDate:m?.priceDate,nowPrice:m?.price,nowValue:v?.perShare,nowAfter:v?.afterCosts?.perShare,
        latestOdds:a?.loa==null?null:a.loa*100,latestSales:company?.assets.find(z=>z.id===r.assetId)?.peakSalesUSDm,
        revised:newer?C.pct(v?.perShare,r.value):null};
    });
    const root=div('iv rv',title('Prediction history','Last capture · '+fmtDate(archive.snapshots.at(-1)?.date)));
    const summary=div('mp-stats'),calibration=div(''),counter=sub(),message=div('rv-message');
    message.setAttribute('aria-live','polite');
    const showKind=select('Prediction type',[['event','Next catalyst'],['approval','Eventual approval']],state.kind,v=>{
      state.kind=v;state.opened='';state.status='all';status.value='all';draw();
    });
    const status=select('Forecast status',['all','Eligible','Waiting','Check result','Scored','Excluded'].map(x=>[x,x==='all'?'All statuses':x]),state.status,v=>{state.status=v;draw();});
    const scope=select('Snapshot history',[['latest','One per question'],['all','Every capture']],state.scope,v=>{state.scope=v;draw();});
    let visible=[];
    const download=btn('Export CSV',()=>csv('forecasts-'+state.kind+'-'+day,[
      ['Ticker','Drug','Indication','Captured at','Quote date','Price','Asset rNPV $M','Value before','Value after','Basis','Approval %','Event %','Event','Event ID','Criteria','Start','End','Timing','Forecast kind','Forecast key','Scorable','Counted','Status','Source','Reason','Result','Result date','Evidence','Outcome source','Later quote date','Later quote','Return %','Latest model','Latest after costs','Peak $M','Current peak $M','Current approval %'],
      ...visible.map(r=>[r.t,r.drug,r.indication,r.capturedAt,r.priceDate,r.price,r.rnpv,r.value,r.after,r.basis,r.approval,r.next,r.event,r.eventId,r.criterion,r.start,r.end,r.certainty,r.kind,r.key,r.eligible,r.counted,r.status,r.source,r.note,r.result?.outcome,r.result?.date,r.result?.note,r.result?.source,r.move!=null?r.liveDate:null,r.move!=null?r.nowPrice:null,r.move,r.nowValue,r.nowAfter,r.peak,r.latestSales,r.latestOdds])]));
    const query=search('Ticker, drug or event',state.q,v=>{state.q=v;state.opened='';draw();});
    const columns=[['t','Program'],['date','Captured'],['start','Catalyst'],['pct','Forecast'],['status','Status'],['price','Quote'],['value','Before costs'],['after','After costs'],['move','Quote move']];
    const table=sortable(columns,state,draw);
    function draw(){
      const q=state.q.toLowerCase().trim();
      const xs=getRows().filter(r=>[r.t,r.drug,r.indication,r.event].join(' ').toLowerCase().includes(q));
      const latest=new Map();
      for(const x of xs)if(!latest.has(identity(x))||x.counted)latest.set(identity(x),x);
      const pool=[...latest.values()],stats=F.stats(xs);
      const eligible=pool.filter(r=>r.eligible&&!r.result).length;
      summary.replaceChildren(stat('Open forecasts',String(eligible),pool.length+' saved '+(pool.length===1?'question':'questions')+' incl. exclusions'),
        stat('Scored',String(stats.n),stats.n?'One result per question':'Awaiting verified outcomes'),
        stat('Brier score',fmt(stats.brier,3),'Lower is better · 0 to 1'),
        stat('Average bias',stats.n?(stats.bias>0?'+':'')+fmt(stats.bias)+' pp':'–',stats.n?'Predicted '+pct(stats.mean)+' · observed '+pct(stats.observed):'Predicted minus observed'));
      const groups=stats.bins.map(b=>div('rv-band',strong(b.lo+'–'+b.hi+'%'),sub(b.n+' scored'),
        b.n?mark(pct(b.mean)+' vs '+pct(b.observed)):sub('No results')));
      calibration.replaceChildren(details('Calibration by probability range',p('Mean forecast vs observed success frequency. These statistics use the search and prediction type above across all saved dates, regardless of row filters.'),div('rv-bands',groups)));
      const arr=state.scope==='latest'?pool:xs;
      visible=C.sort(arr.filter(r=>state.status==='all'||(state.status==='Eligible'?r.eligible:r.status===state.status)),state.sort,state.dir);
      table.update();counter.textContent=visible.length+' rows';download.disabled=!visible.length;
      const rows=[];
      for(const r of visible){
        const id=identity(r)+'|'+r.capturedAt,open=state.opened===id;
        const toggle=btn((open?'▾ ':'▸ ')+r.t+' · '+r.drug,()=>{state.opened=open?'':id;draw();table.body.querySelector('[aria-expanded="true"]')?.focus({preventScroll:true});},{class:'rv-toggle','aria-expanded':String(open)});
        const tr=h('tr',{class:'click'+(open?' rv-selected':''),onclick:e=>{if(!e.target.closest('button,a'))toggle.click();}},
          cell('Program','rv-program',toggle,sub(r.indication)),cell('Captured','r',fmtDate(r.date)),
          cell('Catalyst','r',r.type||'–',sub(r.dateLabel||fmtDate(r.start))),
          cell('Forecast','r num',pct(r.pct),sub(state.kind==='approval'?'Approval':'Event')),
          cell('Status','r',mark(r.status,r.counted?'iv-up':''),sub(r.result?({yes:'Yes',no:'No',void:'Excluded'})[r.result.outcome]:'')),
          cell('Quote','r num',money(r.price),sub(fmtDate(r.priceDate))),
          cell('Before costs','r num',money(r.value)),cell('After costs','r num',money(r.after),r.basis==='gapCase'&&sub('Historical')),
          cell('Quote move','r num '+tone(r.move),signed(r.move),r.move!=null&&sub(fmtDate(r.liveDate))));
        rows.push(tr);
        if(open)rows.push(h('tr',{class:'rv-open'},h('td',{colspan:columns.length},detail(r))));
      }
      if(!rows.length)rows.push(h('tr',null,h('td',{colspan:columns.length,text:'No matching forecasts. Try the other prediction type or clear filters.'})));
      table.body.replaceChildren(...rows);
    }
    function detail(r){
      const approval=r.kind==='approval',x=r.result;
      const chart=div('rv-detail',
        h('h3',{text:approval?'Will this drug eventually be approved for this indication?':r.event||'No upcoming catalyst linked'}),
        p(approval?'Count approval or final abandonment of this indication. An interim rejection, filing or positive trial alone cannot resolve this question.':r.criterion),
        r.note&&p(strong('Scoring · '),r.note),r.source&&source(r.source,'Catalyst evidence'),
        div('rv-bands',...[['Approval',pct(r.approval),pct(r.latestOdds)],['Peak sales',fmtM(r.peak),fmtM(r.latestSales)],
          ['Company value',money(r.value),money(r.nowValue)],['After costs',money(r.after),money(r.nowAfter)],['Quote',money(r.price),money(r.nowPrice)]].map(([label,was,now])=>div('rv-band',sub(label+' · saved → latest'),strong(was+' → '+now)))),
        sub('Captured '+new Date(r.capturedAt).toLocaleString('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'})+' ET · '+fmtM(r.rnpv)+' asset rNPV · '+pct(r.margin)+' contribution · '+pct(r.discount)+' discount rate · '+fmtM(r.dev)+' development budget. Model updates and price changes are distinct from clinical outcomes.'),
        div('iv-footer',link('#/company/'+r.t+'/'+r.assetId,'Company model →'),link('#/conviction/'+r.t,'Conviction →')),
        x&&p(strong('Outcome · '+({yes:'Yes',no:'No',void:'Excluded'})[x.outcome]+' · '+fmtDate(x.date)+' '),x.note,' ',source(x.source,'Result source')));
      const local=cached.findIndex(y=>y.key===r.key&&y.kind===r.kind);
      function save(next){
        try{localStorage.setItem(localKey,JSON.stringify(next));}
        catch{message.textContent='This browser could not store the result.';return;}
        message.textContent='Local results updated. The shared archive is unchanged.';
        cached.splice(0,cached.length,...next);draw();
      }
      if(x&&local>=0&&!archive.outcomes.some(y=>y.key===r.key&&y.kind===r.kind)){
        chart.append(btn('Remove local result',()=>save(cached.filter((_,i)=>i!==local))));
      }else if(!x&&r.eligible&&r.date<day){
        const choice=select('Outcome',[['','Choose outcome'],['yes','Yes'],['no','No'],['void','Exclude']], '',()=>{});
        const date=h('input',{type:'date',max:day,'aria-label':'First public disclosure date'});
        const url=h('input',{type:'url',placeholder:'Primary source URL','aria-label':'Result source'});
        const note=h('input',{placeholder:'Evidence for this result','aria-label':'Result evidence'});
        const error=div('iv-down');error.setAttribute('role','alert');
        chart.append(details('Record a result in this browser',p('Use the first public disclosure date and a primary source. Personal entries affect this browser’s statistics only. Verified shared outcomes take precedence.'),
          div('iv-tools',choice,date,url,note,btn('Save local result',()=>{
            const result={kind:r.kind,key:r.key,date:date.value,outcome:choice.value,source:url.value.trim(),note:note.value.trim()};
            const problem=F.validate(archive,result,day);
            if(problem){error.textContent=problem;return;}
            save([...cached,result]);
          })),error));
      }else if(!x&&r.eligible)chart.append(sub('A result can be recorded from the next New York calendar day.'));
      return chart;
    }
    root.append(tabs(false,ticker),p('Event forecasts concern the named milestone. Approval forecasts concern the eventual outcome for one drug and indication. Choose a row to compare the frozen inputs with the latest published model.'),
      div('iv-tools',showKind,query,status,scope,download,counter),summary,calibration,message,table.el,
      details('How predictions are scored',p('Each archived record preserves published assumptions. The tracker saves changes and checkpoints before upcoming events. Dates use New York time. Only the latest eligible forecast from before the first disclosure counts. An unknown outcome remains open. Estimated dates, unclear criteria, prior disclosures and same-day calls cannot earn event credit.'),
        p('The Brier score averages the squared difference between forecast probability on a 0–1 scale and outcome (1 for yes, 0 for no). Positive bias means overconfidence in success. A dash indicates insufficient evidence.'),
        p('Quote move compares the saved quote with the latest available close after capture, without dividend or corporate-action adjustments. It is neither an event-day return nor an accuracy grade. Personal valuation edits are excluded.')));
    draw();mount(root,'predictions');
  }
  return {dashboard,history};
};
