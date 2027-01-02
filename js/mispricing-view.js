window.createMispricingView=function(ui){
  'use strict';
  const {h,mount,go,companies,withLive,valuationOpts,fmtDate,fmtM,fmtPrice:money,hasEdits,clickable}=ui;
  const M=window.Mispricing,IV=window.Independent,route='#/mispricing';
  const div=(cls,...xs)=>h('div',{class:cls},xs),small=(...xs)=>div('iv-small',xs);
  const note=(title,...xs)=>h('details',{class:'iv-details'},h('summary',{text:title}),xs);
  const para=(...xs)=>h('p',null,xs),a=(href,text)=>h('a',{href,text});
  const pct=n=>Number.isFinite(n)?n.toFixed(1)+'%':'–';
  const gap=(x,p)=>p>0?(x>p?'+':'')+pct(100*(x/p-1)):'–';
  const stat=(title,x,caption)=>div('iv-metric',small(title),div('num iv-value',x),small(caption));
  const button=(text,onclick)=>h('button',{type:'button',class:'btn',text,onclick});
  const label=(title,field)=>h('label',null,title,field);
  const select=(title,pairs,current,change)=>h('select',{'aria-label':title,onchange:e=>change(e.target.value)},
    pairs.map(([v,text])=>h('option',{value:v,text,selected:String(v)===String(current)})));
  const href=(t,id)=>route+'/'+encodeURIComponent(t)+'/'+encodeURIComponent(id);
  const lineName=x=>x.drug+' · '+x.indication;
  const colors=(v,p)=>!(p>0)?'':v>=p*1.15?'mp-low':v<=p*.85?'mp-high':'mp-mid';
  const oddText=o=>({approved:'Approved',unique:pct(o.implied),below:'Quote below range',above:'Quote above range',
    flat:'No unique fit',multiple:'Multiple fits',missing:'Unavailable'})[o.status];
  let filter='',query='',order='category',requested=null;
  function view(ticker,id){
    const rows=[];
    for(const orig of companies){
      const c=withLive(orig),m=M.model(c,valuationOpts(c)),t=c.ticker,d=ui.data[t];
      const review=d&&{base:IV.calc(d,IV.inputs(d),m.price,false).value,bear:IV.calc(d,IV.inputs(d,0),m.price,false).value};
      for(const x of m.lines){
        const s=m.study(x),met=M.categories(m,s,review);
        rows.push({c,m,t,x,s,met,category:met[0],review});
      }
    }
    const choices=rows.slice().sort((x,y)=>x.t.localeCompare(y.t));
    const chosen=rows.find(r=>r.t===ticker&&r.x.id===id)||rows.find(r=>r.t===ticker)||
      rows.find(r=>r.t==='CELC'&&r.x.id==='gedatolisib-2l-pik3ca-mutant')||rows[0];
    if(!chosen)return mount(para('No programs available.'),'mispricing');
    const {c,m,t,x,met,review}=chosen,p=m.price,sp=m.base.spending;
    const selectRow=select('Program',choices.map(r=>[href(r.t,r.x.id),r.t+' · '+lineName(r.x)]),href(t,x.id),go);
    const root=div('iv mp',div('page-head',h('h1',{text:'Mispricing analysis'}),small(companies.length+' companies · '+rows.length+' indications')),
      para('A quote can reflect many combinations of sales, approval odds and costs. These are model conditions that match the price, not measured investor beliefs.'),
      label('Program',selectRow),div('iv-footer',h('strong',{text:c.name}),h('span',{text:x.stage}),h('span',{text:money(p)+' · '+(fmtDate(c.market.priceDate)||'Live')}),
      hasEdits(t)&&'Includes saved edits',a('#/company/'+t+'/'+x.id,'Company inputs →'),review&&a('#/independent/'+t,'Independent review →'),a('#/conviction/'+t,'Conviction →')));
    const basis=div('iv-tools'),analysis=div('mp-analysis');
    const before=button('Before costs',()=>{requested=false;render();});
    const after=button('After costs',()=>{requested=true;render();});
    after.disabled=!sp;
    basis.append(before,after,small(sp?'After costs includes unallocated spending and financing.':
      m.base.afterCosts?'Only a historical after-cost estimate exists. The tests use the pre-cost model.':'No spending estimate. The tests use the pre-cost model.'));
    const clinical=m.study(x,x,false);
    const legend=div('iv-footer',h('strong',{text:'Screen · '+met.map(i=>M.labels[i]).join(' · also ')}),small(sp?'Screen uses the after-cost model. Heatmap changes do not affect the category.':'Screen uses the pre-cost model. Cost-dependent categories are unavailable.'));
    root.append(basis,analysis,legend);
    let sales=t==='CELC'&&x.id==='gedatolisib-2l-pik3ca-mutant'?
      m.lines.find(z=>z.id==='gedatolisib-2l-pik3ca-wt')||x:x;
    let range=null,percent=false;
    function render(){
      const useCosts=!!sp&&(requested??false);
      const s=useCosts?chosen.s:clinical, cross=sales.id!==x.id, grid=cross?m.study(x,sales,useCosts):s;
      before.setAttribute('aria-pressed',String(!useCosts));after.setAttribute('aria-pressed',String(useCosts));
      const peak=s.requiredPeak(),margin=s.requiredMargin(),base=s.value();
      const stats=div('mp-stats',
        stat('Company value / share',money(base),gap(base,p)+' vs '+money(p)),
        stat('Approval needed',oddText(s.odds),s.approved?'Approval fixed at 100%':'Tracker '+pct(x.prob)),
        stat('Peak sales needed',peak==null?'No fit':fmtM(peak),'Tracker '+fmtM(x.peakSalesUSDm)),
        stat('Margin needed',margin==null?(p>0?'No fit':'–'):pct(margin),'Tracker '+pct(x.margin)));
      const explanation=div('mp-explain',small('Each test changes one input on the selected indication. All other inputs stay fixed. The margin is the company’s pre-tax share of end-market sales.'),
        !s.approved&&sp&&para('Approval fit at ',money(p),' · ',oddText(clinical.odds),' before costs · ',oddText(chosen.s.odds),' after costs.'),
        !s.approved&&para('At zero approval the company model gives ',money(s.odds.atZero),'. At full approval it gives ',money(s.odds.atHundred),'.'),
        review&&para('Separate company cash-flow base · ',a('#/independent/'+t,money(review.base)),' (',gap(review.base,p),' vs quote). The tests here use the original asset model.'));
      const axisName=z=>t==='CELC'&&z.id==='gedatolisib-2l-pik3ca-wt'?'gedatolisib (PIK3CA wild-type, '+z.stage.toLowerCase()+')':
        t==='CELC'&&z.id==='gedatolisib-2l-pik3ca-mutant'?'gedatolisib (PIK3CA-mutant, '+z.stage.toLowerCase()+')':lineName(z);
      const salesChoice=select('Sales axis',m.lines.map(z=>[z.id,axisName(z)]),sales.id,v=>{
        sales=m.lines.find(z=>z.id===v);range=null;render();
      });
      if(!range){
        const anchor=Math.max(1,sales.peakSalesUSDm);
        range=t==='CELC'&&sales.id==='gedatolisib-2l-pik3ca-wt'?[500,2500]:[Math.round(anchor*.25),Math.ceil(anchor*2)];
      }
      const controls=div('mp-controls',label('Sales axis · peak annual sales',salesChoice));
      const limits=range.map((n,i)=>{
        const field=h('input',{type:'number',value:n,min:0,max:1000000,step:'any',oninput:draw});
        controls.append(label(i?'Max · $M':'Min · $M',field));return field;
      });
      controls.append(label('Show',select('Cell metric',[['usd','Value / share'],['pct','% vs quote']],percent?'pct':'usd',v=>{percent=v==='pct';draw();})));
      const matrix=div('iv-scroll'),readout=div('mp-readout');
      readout.setAttribute('aria-live','polite');
      const driver=s.approved?'margin':'approval';
      let selected;
      function draw(){
        const [lo,hi]=limits.map(f=>f.valueAsNumber);
        readout.replaceChildren();
        if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo<0||hi<=lo||hi>1e6){
          matrix.replaceChildren(para('Enter a minimum of zero or more and a larger maximum up to 1,000,000 in $M.'));return;
        }
        range=[lo,hi];
        const xs=Array.from({length:5},(_,i)=>lo+(hi-lo)*i/4);
        const header=h('tr',null,h('th',{scope:'col',text:s.approved?'Margin':'Approval'}),xs.map(xx=>h('th',{scope:'col',text:fmtM(xx)})));
        const body=h('tbody'),table=h('table',{class:'mp-map','aria-label':'Company value by '+driver+' and peak sales'},h('thead',null,header),body);
        const rows=Array.from({length:11},(_,i)=>100-i*10);
        for(const y of rows){
          const tr=h('tr',null,h('th',{scope:'row',text:y+'%'}));
          for(const xx of xs){
            const v=s.approved?grid.value(xx,100,y):grid.value(xx,y);
            const desc=y+'% '+driver+' · '+fmtM(xx)+' peak sales → '+money(v)+' per share ('+gap(v,p)+' vs quote)';
            const btn=h('button',{type:'button',class:'num '+colors(v,p),text:percent?gap(v,p):money(v),
              'aria-label':desc,title:desc,'aria-pressed':'false',onclick:()=>{
                if(selected)selected.setAttribute('aria-pressed','false');
                selected=btn;btn.setAttribute('aria-pressed','true');
                readout.textContent=desc;
              }});
            tr.append(h('td',null,btn));
          }
          body.append(tr);
        }
        matrix.replaceChildren(table);
        selected=null;
        readout.textContent='Tracker · '+pct(s.approved?x.margin:x.prob)+' '+driver+' · '+fmtM(sales.peakSalesUSDm)+' peak sales → '+money(base)+' per share. Select a cell to test a scenario.';
      }
      const fit=grid.requiredPeak();
      const alt=para('Holding ',driver,' at ',pct(s.approved?x.margin:x.prob),', ',
        fit==null?'the sales range tested cannot support the quote.':fit===0?'the quote is covered even at zero peak sales.':
        fmtM(fit)+' in peak sales on '+(cross?'the sales-axis indication':'this indication')+' supports '+money(p)+' per share.');
      const finance=m.financial();
      const fin=finance?div('mp-finance',h('h2',{text:'What spending and dilution would fit?'}),
        para('At the original sales and approval assumptions, ',finance.capacity>=0?
          'the quote allows '+fmtM(finance.capacity)+' in present-value corporate spending before any financing discount.':
          'the company falls short by '+fmtM(-finance.capacity)+' even before corporate spending.'),
        sp&&div('mp-stats',
          stat('Annual spending limit',finance.annual!=null&&finance.annual>=0?fmtM(finance.annual):'No fit',fmtM(sp.annual)+' modeled through '+sp.untilYear),
          stat('Spending PV',fmtM(sp.pv),fmtM(finance.headroom)+' remaining vs quote'),
          stat('Planned equity raise',fmtM(sp.raise),pct(100*sp.dilution)+' modeled share increase'),
          stat('Share increase at quote',finance.maxDilution>=0?pct(finance.maxDilution):'No fit',finance.issue?'Required issue price '+money(finance.issue):'With planned proceeds')),
        small(sp?'Dilution here means extra shares divided by existing shares. Holding the planned proceeds fixed, the last figure shows how many additional shares would bring value to the quote. With no planned raise it assumes shares issued for no cash. No fit means spending or dilution alone cannot close the gap.':
          'Annual cost and share issuance tests require dynamic spending inputs.')):null;
      analysis.replaceChildren(stats,explanation,h('h2',{text:'Sensitivity heatmap'}),controls,
        cross?para('Rows change '+driver+' for ',axisName(x),'. Columns change peak sales for ',axisName(sales),'.'):small('Rows change '+driver+' and columns change peak sales for the same indication.'),
        div('mp-key',...['Quote below value','Within 15%','Quote above value'].map((s,i)=>div(['mp-low','mp-mid','mp-high'][i],s))),
        matrix,readout,alt,...(fin?[fin]:[]),
        note('Read the assumptions',para(x.pos?.rationale),para(x.peakSalesBasis),cross&&para(sales.peakSalesBasis),para(x.econ?.note),
          para('No fit means the quote cannot be reached up to 100% margin or $1 trillion peak sales. Zero is the minimum needed when other value already covers the quote. A negative company value indicates a funding deficit, not a predicted trading price.')));
      draw();
    }
    render();
    root.append(h('h2',{text:'Opportunity screen'}),small('One row per indication. Company costs can flag multiple rows. Categories are research prompts, not investment recommendations.'),
      note('How categories are assigned',para('A program can meet more than one category. Value trap is listed first, followed by the others in the order shown. The filter finds every program that meets a category, so the counts can add up to more than the total. Margin of safety is tested against the independent cases only where available.'),
        M.rules.map((r,i)=>para(h('strong',{text:M.labels[i]+' · '}),r))));
    const counts=M.labels.map((_,i)=>rows.filter(r=>r.met.includes(i)).length);
    const search=h('input',{type:'search','aria-label':'Search opportunities',placeholder:'Ticker, drug or indication',value:query,oninput:e=>{query=e.target.value;list();}});
    const toolbar=div('iv-tools',search,select('Category',[['','All categories'],...M.labels.map((v,i)=>[i,v+' ('+counts[i]+')'])],filter,v=>{filter=v;list();}),
      select('Order',[['category','Category'],['ticker','Ticker'],['gap','Highest upside'],['odds','Largest odds gap']],order,v=>{order=v;list();}));
    const table=div('iv-scroll'),counter=small();
    function list(){
      const show=rows.filter(r=>(filter===''||r.met.includes(+filter))&&[r.t,r.c.name,lineName(r.x)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
      const score=r=>order==='gap'?r.s.odds.model/r.m.price:order==='odds'?r.s.odds.gap??-Infinity:order==='category'?-r.category:0;
      show.sort((u,v)=>score(v)-score(u)||u.t.localeCompare(v.t));
      const head=['Program','Category','Quote','Value / share','vs quote','Model approval','Implied approval'];
      const trs=show.map(r=>{
        const url=href(r.t,r.x.id),v=r.s.odds.model,q=r.m.price;
        return clickable(h('tr',null,h('td',null,a(url,r.t+' · '+r.x.drug),small(r.x.indication)),
          h('td',null,M.labels[r.category],r.met.slice(1).map(i=>small('Also '+M.labels[i].toLowerCase())),small(r.x.stage)),
          h('td',{class:'num r'},money(q)),h('td',{class:'num r'},money(v),small(r.s.costs?'After costs':'Before costs')),
          ...[gap(v,q),pct(r.x.prob),oddText(r.s.odds)].map(z=>h('td',{class:'r num',text:z}))),url);
      });
      counter.textContent=show.length+' indications · '+new Set(show.map(r=>r.t)).size+' companies';
      table.replaceChildren(show.length?h('table',{class:'grid mp-results'},h('thead',null,h('tr',null,head.map((x,i)=>h('th',{class:i>=2?'r':'',scope:'col',text:x})))),h('tbody',null,trs)):para('No matching indications.'));
    }
    root.append(toolbar,counter,table);list();mount(root,'mispricing');
  }
  return {view};
};
