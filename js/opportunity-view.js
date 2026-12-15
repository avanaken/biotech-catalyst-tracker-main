/* A reviewed research list and an independent screen across the full models.
 * Use the app's existing quote, input, navigation and currency helpers. */
window.createOpportunityView = function (ui) {
  'use strict';
  const { h, mount, fmtM, fmtPrice, fmtSignedPrice, fmtDate, fmtPct, parseISO, today,
    withLive, valuationOpts, hasEdits, companies, data } = ui;
  const O = window.Opportunities;
  const latest = data.reviews.at(-1);
  const names = { research:'Research list', weekly:'Weekly picks', immune:'Immune reset',
    dosing:'Dosing evidence', sensitivity:'All model sensitivities' };
  const descriptions = {
    research:'Which advances could change patient outcomes? Open a program for the evidence, what could disprove it and the effect on value.',
    weekly:'New to the weekly list, including programs outside the company models. A selection for further research.',
    immune:'Compare durability, repeat treatment and access within each disease. Different patient groups and follow-up periods limit comparisons.',
    dosing:'Which dosing decisions used AI? Discovery, exposure modeling and dose comparisons alone earn no AI credit.',
    sensitivity:'One indication at a time, using the current company inputs. A higher chance of approval can also raise expected development costs.'
  };
  const signedPct = x => Number.isFinite(x) ? (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(1) + '%' : '–';
  const signedM = x => (x > 0 ? '+' : '') + fmtM(x);
  const sub = text => text && h('div', {class:'l2', text});
  const main = text => h('div', {class:'l1', text});
  const route = mode => '#/opportunities' + (mode === 'research' ? '' : '/' + mode);
  const link = (ticker, id) => '#/company/' + encodeURIComponent(ticker) + '/' + encodeURIComponent(id);
  const states = {};
  function initial(mode) {
    return {q:'', area:'', model:'', week:latest?.date, filter:'', open:new Set(),
      order:({weekly:'picks', immune:'disease', dosing:'ai', sensitivity:'percent'})[mode] || 'rank'};
  }
  function models() {
    const out = [];
    for (const original of companies) {
      const c = withLive(original), opts = valuationOpts(c);
      const base = RNPV.valueCompany(c, opts);
      for (const a of c.assets) {
        if (a.stage === 'Approved') continue;
        const change = O.scenario(c, a.id, opts, base);
        out.push({id:c.ticker + ':' + a.id, drug:a.drug, company:c.name, ticker:c.ticker, stage:a.stage,
          modality:a.modality, disease:a.indication, assetId:a.id, change, model:'full',
          base:base.byId[a.id], aliases:[a.codes, a.target, a.brand], next:a.nextCatalyst});
      }
    }
    return out;
  }
  function research(r) {
    const original = r.assetId && companies.find(c => c.ticker === r.ticker);
    const c = original ? withLive(original) : r.quick?.company;
    const id = r.assetId || r.quick?.id;
    const a = c?.assets.find(asset => asset.id === id);
    const model = !a ? 'none' : original ? 'full' : 'quick';
    const opts = original ? valuationOpts(original) : {};
    const valuation = a && RNPV.valueCompany(c, opts);
    const change = a && O.scenario(c, id, opts, valuation);
    return {...r, change, model, base:valuation?.byId[id], asset:a, rating:O.rating(r.scores,change),
      edited:original && hasEdits(r.ticker), passed:r.until && parseISO(r.until) < today()};
  }
  function method() {
    return h('div', {class:'prose opp-method'},
      h('p', null, 'The research score uses six grades from 1 to 5. ', O.factors.map(([, label, weight]) => label + ' ' + weight + '%').join(' · '), '. Each grade contributes its fraction of the weight. A missing grade leaves the total blank.'),
      h('p', null, 'Human evidence progresses from no human result through a biomarker, an early signal, controlled benefit and replication. Potential improvement, novelty and commercial potential are research judgments. Funding grades rise at 2, 4, 6 and 8 quarters of estimated runway. A going-concern warning earns 1.'),
      h('p', null, 'The sensitivity grade rises at 1%, 3%, 7% and 15% of the share price. We increase FDA approval probability by ten percentage points for one model line, holding other inputs fixed. Above 90% the test stops at 100% and receives no grade. Expected development costs move with the odds.'),
      h('p', null, 'The percentage divides the change in rNPV per share by the quoted share price before new financing. When the model has spending and issuance inputs, a second figure includes them. Quick records use the Candidates snapshot and may use basic shares. A reviewed quick record belongs to a company outside the Candidates list: a row of the Value screen, or a record kept for this page that values one drug. It gives its own price date and the reason for each input, and a foreign share price is converted to dollars. An unmodeled asset has no dollar estimate.'),
      h('p', null, 'AI dosing evidence has four levels. ', O.ai.slice(1).map((s,i) => (i+1) + ' · ' + s).join(' / '), '. The level describes the evidence for dosing only. Neither the score nor the AI level changes any model input.'),
      h('p', null, 'Weekly lists preserve the original selections and show current research and model values. Sorting by milestone uses the end of a window or an approximate cutoff for broad guidance. Check for updated results once the window passes. Scores prioritize further research. A sensitivity estimate is a scenario, not a price target.'));
  }
  function detail(r) {
    const x = r.change;
    const block = (title, ...content) => h('div', {class:'opp-block'}, h('h3',{text:title}), ...content);
    const p = text => h('p',{text});
    const evidence = h('div', {class:'opp-facts'},
      block('What becomes possible?', p(r.idea)),
      block('What has been shown?', p(r.evidence)),
      block('What would weaken the case?', p(r.risk)),
      block('What comes next?', p(r.next)),
      block('What could change the economics?', p(r.impact)),
      block('How long can the company fund it?', p(r.funding)),
      block('Dosing evidence', p(r.dose), sub((r.ai ? 'Level ' + r.ai + ' · ' : '') + O.ai[r.ai])),
      block('Sources · reviewed ' + fmtDate(r.reviewed), h('div', {class:'opp-sources'}, r.sources.map(s =>
        h('a', {href:s.url, target:'_blank', rel:'noopener noreferrer', text:s.label + ' ↗'})))));
    // A reviewed quick record sits outside the company pages, so its reasons are shown here.
    const rv = r.quick?.review, q = r.asset;
    const built = rv && h('div', {class:'opp-built'},
      h('h3', {text:'How the value was built · reviewed ' + fmtDate(rv.date)}), p(rv.summary),
      h('dl', null, [
        ['Peak sales', fmtM(q.peakSalesUSDm) + ' a year', rv.basis.peak],
        ['Approval odds', fmtPct(q.pos.approvalPct), rv.basis.odds],
        ['Launch', Math.floor(q.launchYear) + ' · peak after ' + q.yearsToPeak + ' years · protected to ' + q.loeYear, rv.basis.launch],
        [q.econ.type === 'royalty' ? 'Royalty kept' : 'Share of sales kept', fmtPct(q.econ.netMarginPct), rv.basis.keeps],
        ['Cost still to come', fmtM(q.remainingDevCostUSDm), rv.basis.cost],
        q.milestonesUSDm > 0 && ['Milestones to receive', fmtM(q.milestonesUSDm), rv.basis.milestones]
      ].filter(Boolean).flatMap(([name, value, why]) =>
        [h('dt', null, h('span', {text:name}), h('span', {class:'num', text:value})), h('dd', {text:why})])),
      rv.range && p('Range. ' + rv.range), rv.notConfirmed && p('Not confirmed. ' + rv.notConfirmed), p(rv.price),
      rv.how && p(rv.how),
      h('div', {class:'opp-sources'}, rv.sources.map(s =>
        h('a', {href:s.url, target:'_blank', rel:'noopener noreferrer', text:s.label + ' ↗'}))));
    const metrics = [];
    const stat = (name,value) => metrics.push(h('div',null,h('small',{text:name}),h('div',{class:'num',text:value})));
    if (x) {
      stat('Approval odds', fmtPct(x.from,1) + ' → ' + fmtPct(x.to,1));
      stat('Asset rNPV',fmtM(x.current) + ' → ' + fmtM(x.current + x.delta));
      stat('Change',signedM(x.delta));
      stat('Per share',fmtSignedPrice(x.perShare));
      stat('Share price' + (x.date ? ' · ' + fmtDate(x.date) : ''),fmtPrice(x.price));
      stat('Change vs. price',signedPct(x.percent));
      if (x.after != null) stat('Per share after costs',fmtSignedPrice(x.after));
    }
    return h('div', {class:'opp-detail'},
      h('div',{class:'opp-scale'}, O.factors.map(([key,label,weight]) =>
        h('div',null,h('small',{text:label+' · '+weight+'%'}),h('span', {class:'opp-dots','aria-hidden':'true'},
          Array.from({length:5},(_,i)=>h('i',{class:i < r.rating.values[key] ? 'filled' : ''}))),
          h('span',{class:'num',text:r.rating.values[key] == null ? '–' : r.rating.values[key] + '/5'})))),
      evidence, x ? h('div',{class:'opp-metrics'},metrics) :
        p(r.base ? 'The model already assigns 100% approval probability.' : 'No matching asset valuation. The financial sensitivity and total score remain open.'),
      r.asset && p('The valuation uses ' + r.asset.stage + ' assumptions for ' + r.asset.drug + ' · ' + r.asset.indication + '.'),
      r.scope && p(r.scope), built,
      h('div',{class:'opp-links'},
        r.model === 'full' && h('a',{href:link(r.ticker,r.assetId),text:'Open company model →'}),
        r.model === 'full' && r.asset.stage !== 'Approved' && h('a',{href:'#/analysis/implied/'+encodeURIComponent(r.ticker)+'/'+encodeURIComponent(r.assetId),text:'Check implied odds →'}),
        r.model === 'full' && r.asset.stage !== 'Approved' && h('a',{href:'#/analysis/scenarios/'+encodeURIComponent(r.ticker)+'/'+encodeURIComponent(r.assetId),text:'Test scenarios →'}),
        r.model !== 'none' && r.quick?.from !== 'review' && h('a',{href:'#/analysis/readthrough/'+encodeURIComponent(r.ticker)+'/'+encodeURIComponent(r.asset.id),text:'Scientific read-through →'}),
        r.model === 'quick' && !r.quick.from && h('a',{href:'#/candidates',text:'Quick model · Candidates →'}),
        r.model === 'quick' && r.quick.from === 'value' && h('a',{href:'#/value',text:'Quick model · Value screen →'}),
        r.quick?.flags?.length ? sub(r.quick.flags.join(' · ')) : null,
        r.edited && sub('Includes your model edits')));
  }
  function view(requested) {
    const mode = Object.hasOwn(names,requested) ? requested : 'research';
    const s = states[mode] ||= initial(mode);
    const all = mode === 'sensitivity', dosing = mode === 'dosing', immune = mode === 'immune', weekly = mode === 'weekly';
    const programs = all ? models() : data.entries.filter(r => !immune || r.area === 'immune').map(research);
    const root = h('div',{class:'opps'});
    const nav = h('nav',{class:'opp-tabs', 'aria-label':'Scientific opportunity views'}, Object.entries(names).map(([key,label]) =>
      h('a', {href:route(key),text:label,'aria-current':key === mode ? 'page' : null})));
    root.append(h('div',{class:'page-head'},h('h1',{text:'Scientific opportunities'}),
      h('span',{class:'sub',text:all ? 'Full company models' : 'Latest review · ' + fmtDate(latest?.date)})), nav);
    root.append(h('div',{class:'opp-intro'}, h('p',{text:descriptions[mode]})),
      h('details',{class:'opp-help'},h('summary',{text:'How scoring and sensitivity work'}),method()));
    const controls = h('div',{class:'opp-toolbar'});
    const find = h('input',{type:'search', 'aria-label':'Search programs', 'data-fk':'opp-find', placeholder:'Search drug, ticker, disease or target', value:s.q,
      oninput:e => {s.q=e.target.value; draw();}});
    controls.append(find);
    function select(label,key,options) {
      const element = h('select',{'aria-label':label, 'data-fk':'opp-'+key, onchange:e => {s[key]=e.target.value; draw();}},
        options.map(([value,text])=>h('option',{value,text,selected:value===s[key]})));
      controls.append(element);
    }
    if (weekly) select('Weekly review','week',data.reviews.slice().reverse().map(w => [w.date,fmtDate(w.date)]));
    if (!all && !immune) select('Research area','area',[['','All research areas'],...Object.entries(O.areas)]);
    if (dosing) select('Dosing evidence','filter',[['','All dosing evidence'],['ai','AI dosing claims or results'],['validated','Validated AI only'],['other','Other approaches']]);
    else if (!all) select('Model coverage','model',[['','All models'],['full','Full model'],['quick','Quick model'],['none','No asset model']]);
    else select('Trial phase','filter',[['','All phases'], ...RNPV.STAGES.filter(x=>x!=='Approved').map(x=>[x,x])]);
    const options = [['percent','Change vs. price'],['delta','Change in rNPV'],['value','Asset rNPV'],['ticker','Ticker']];
    if (!all) options.unshift(['rank','Research score'],['date','Next milestone'],['human','Human evidence'],['disease','Disease'],['ai','AI dosing evidence']);
    if (weekly) options.unshift(['picks','Weekly order']);
    select('Sort programs','order',options.map(([k,t])=>[k,'Sort by '+(k === 'ai' ? t : t[0].toLowerCase()+t.slice(1))]));
    const count = h('span',{class:'muted num','aria-live':'polite'});
    controls.append(h('button',{type:'button', class:'btn',text:'Reset',onclick:()=>{states[mode]=initial(mode); view(mode);}}),count);
    root.append(controls);
    const levels = dosing && h('div',{class:'opp-scale opp-ai'});
    if (levels) root.append(levels);
    const container = h('div');
    root.append(h('p',{class:'note opp-caption',text:'Δ measures the effect of adding 10 percentage points to approval probability, capped at 100%. Change vs. price uses the current share count before new financing. A dash means the calculation is unavailable.'}));
    root.append(container);
    function draw() {
      const picks = data.reviews.find(w => w.date === s.week)?.picks || [];
      const rows = weekly ? programs.filter(r => picks.includes(r.id)) : programs;
      const words = s.q.toLowerCase().trim().split(/\s+/);
      const shown = rows.filter(r => {
        if (s.area && r.area !== s.area || s.model && r.model !== s.model) return false;
        if (s.filter && (all ? r.stage !== s.filter : s.filter === 'ai' ? !r.ai : s.filter === 'validated' ? r.ai !== 4 : r.ai > 0)) return false;
        const fields = [r.ticker,r.company,r.sponsorAliases,r.drug,r.modality,r.disease,r.aliases,r.asset?.drug,r.asset?.codes,r.asset?.target,
          r.stage,O.areas[r.area],r.idea,r.registry,dosing ? r.dose : ''].join(' ').toLowerCase();
        return words.every(w=>fields.includes(w));
      });
      if (levels) levels.replaceChildren(...O.ai.slice(1).map((title,i) =>
        h('div',null,h('small',{text:'Level '+(i+1)+' · '+title}),h('span',{class:'num',text:String(shown.filter(r=>r.ai===i+1).length)}))));
      function key(r) {
        switch (s.order) {
          case 'picks':return picks.indexOf(r.id);
          case 'rank':return r.rating.total;
          case 'date':return r.until;
          case 'human':return r.scores.human;
          case 'ai':return r.ai;
          case 'value':return r.base?.rNPV;
          case 'percent':case 'delta':return r.change?.[s.order];
          default:return r[s.order];
        }
      }
      shown.sort((a,b)=>{
        const x=key(a), y=key(b);
        if (x==null || y==null) return Number(x==null)-Number(y==null);
        return (typeof x==='string' ? x.localeCompare(y) : s.order==='picks' ? x-y : y-x) ||
          (dosing ? Number(b.area==='dosing')-Number(a.area==='dosing') : 0) || a.ticker.localeCompare(b.ticker);
      });
      count.textContent=shown.length+' of '+rows.length;
      if (!shown.length) {
        container.replaceChildren(h('p',{class:'empty',text:'No programs match these filters.'}));
        return;
      }
      const cols = all ? ['Company','Drug and indication','Stage','P(approval)','Asset rNPV','Δ rNPV','Δ / share','Δ vs. price','Δ after costs / share'] :
        ['Program',dosing ? 'AI dosing level' : immune ? 'Treatment approach' : 'What could change',
          dosing ? 'Dose selection and limitations' : immune ? 'Evidence and follow-up' : 'Human evidence',
          'Next milestone','Score','Asset rNPV','Δ rNPV','Δ vs. price'];
      const body=h('tbody');
      const grid=h('table',{class:'grid opp-table'+(all?' opp-all':'')},
        h('thead',null,h('tr',null,cols.map((label,i)=>h('th',{scope:'col',class:i>=(all?3:4)?'r':null,text:label})))),body);
      for (const r of shown) {
        const expanded = s.open.has(r.id), x=r.change;
        const tr=h('tr',{class:all?'':'click'+(expanded?' open':'')});
        let col=0;
        function cell(...children) {
          const i=col++;
          tr.append(h('td',{class:i>=(all?3:4)?'r opp-val':'','data-label':cols[i]},children));
        }
        const modelName = ({full:'Full',quick:'Quick',none:'Unmodeled'})[r.model] + (r.quick?.review ? ' · reviewed' : '');
        if (all) {
          cell(h('a',{class:'tick',href:link(r.ticker,r.assetId),text:r.ticker}),sub(r.company));
          cell(main(r.drug),sub(r.disease)); cell(r.stage,sub(r.modality));
          cell(fmtPct(r.base.loa*100,1), x && sub('→ '+fmtPct(x.to,1)));
        } else {
          const toggle = h('button',{type:'button',class:'opp-toggle','aria-expanded':String(expanded),
            'aria-label':(expanded?'Close ':'Open ')+r.ticker+' '+r.drug, 'data-fk':'opp-'+r.id},
            h('span',{class:'chev','aria-hidden':'true',text:expanded?'▾':'▸'}),h('span',{class:'tick',text:r.ticker}), ' '+r.drug);
          tr.addEventListener('click',()=> {
            if (expanded) s.open.delete(r.id); else s.open.add(r.id);
            draw();
            container.querySelector('[data-fk="opp-'+r.id+'"]').focus({preventScroll:true});
          });
          cell(toggle,sub(r.company+(r.exchange && !r.assetId && (!r.quick || r.quick.from === 'review') ? ' · '+r.exchange : '')),sub(r.disease));
          cell(dosing ? main((r.ai ? r.ai+' · ' : '')+O.ai[r.ai]) : immune ? main(r.modality) : r.idea,
            !immune && sub(r.modality), immune && sub(r.dose));
          cell(dosing ? r.dose : immune ? r.evidence : h('span',{class:'tag '+['','v-early','v-comp','v-diff','v-best','v-best'][r.scores.human],text:O.evidence[r.scores.human-1]}),
            sub(r.stage));
          cell(main(r.window),r.passed && h('div',{class:'opp-warn',text:'Check outcome'}),sub(r.next));
          cell(h('span',{class:'num opp-score',text:r.rating.total ?? '–'}),
            r.rating.total!=null ? h('span',{class:'opp-line'},h('i',{style:'width:'+r.rating.total+'%'})) : sub('Partial'),
            r.scores.runway===1 && h('div',{class:'opp-warn',text:'Funding risk'}));
        }
        cell(h('span',{class:'num',text:fmtM(r.base?.rNPV)}),!all && sub(modelName+(r.edited?' · edited':'')));
        cell(h('span',{class:'num',text:x?signedM(x.delta):'–'}),x && x.from>90 && sub('Capped'));
        if (all) cell(h('span',{class:'num',text:fmtSignedPrice(x?.perShare)}));
        cell(h('span',{class:'num'+(x?.percent<0?' opp-warn':''),text:signedPct(x?.percent)}),
          !all && x && sub(fmtSignedPrice(x.perShare)+'/sh'));
        if (all) cell(h('span',{class:'num',text:fmtSignedPrice(x?.after)}));
        body.append(tr);
        if (!all && expanded) body.append(h('tr',{class:'opp-more'},h('td',{colspan:String(cols.length)},detail(r))));
      }
      container.replaceChildren(h('div',{class:'table-wrap'},grid));
    }
    draw();
    mount(root,'opportunities');
  }
  return {view, method};
};
