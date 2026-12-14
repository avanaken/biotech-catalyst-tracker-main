#!/usr/bin/env node
// node scripts/build-forecasts.mjs --capture    Append today's material changes (NY).
// node scripts/build-forecasts.mjs              Rebuild from archived inputs only.
// node scripts/build-forecasts.mjs --check      Verify archive integrity and generated data.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import F from '../js/forecast.js';
import R from '../js/rnpv.js';
import IV from '../js/independent.js';

const root = fileURLToPath(new URL('../data/',import.meta.url));
const program = r=>r.ticker+'/'+r.assetId;
const series = r=>program(r)+'/'+r.type;
const read = file=>JSON.parse(fs.readFileSync(file,'utf8'));
const round = n=>Number.isFinite(n) ? +n.toFixed(6) : null;
const hash = x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const sort = (a,b)=>a.date.localeCompare(b.date) || a.windowEnd.localeCompare(b.windowEnd);
const isDate = F.validDate;

// Guided calendar positions are often estimates inside a much wider window.
// Use the earliest day of a stated quarter or half-year as a conservative cutoff.
// With only a year or imprecise language, do not credit any forecast in that year.
function openDay(e) {
  if (e.certainty!=='guided') return e.date;
  const label=e.dateLabel || '', y=label.match(/20[0-9]{2}/)?.[0];
  if (!y) return e.date.slice(0,4)+'-01-01';
  const q=label.match(/^(?:Q([1-4])|([1-4])Q) /i), h=label.match(/^(?:H([12])|([12])H) /i);
  const m=q ? ((q[1]||q[2])-1)*3 : h ? ((h[1]||h[2])-1)*6 : 0;
  return [e.date,y+'-'+String(m+1).padStart(2,'0')+'-01'].sort()[0];
}

// The asset's generic next-catalyst estimate and the calendar's event-specific
// probability often differ. Never transfer an estimate between questions.
function exclusion(c,a,e,date,prior) {
  if (!e) return 'No dated catalyst linked to this indication.';
  if (c.ticker==='RZLT' && a.id==='ersodetug-tumor-hyperinsulinism' && /uplift/i.test(e.event) && e.date==='2026-12-16')
    return 'Follow-up only. Rezolute disclosed 13 of 16 preliminary responses on Nov 13. The 96% assumption cannot score as a fresh prediction.';
  if (!F.probability(e.posPct)) return 'No event-specific probability.';
  if (!F.link(e.sourceUrl)) return 'No linked event source.';
  if (!['fixed','guided'].includes(e.certainty)) return 'Estimated window. Confirm the timing before forecasting.';
  if (openDay(e)<=date || (prior && prior.firstStart<=date)) return 'The original event window has already opened.';
  if (!e.winLooksLike || !e.event || /competitor|competes for|previously (?:reported|announced)|already (?:reported|disclosed)/i.test(e.event))
    return 'No clear prospective outcome for this program.';
  if (['FDA decision','Regulatory decision'].includes(e.type)) {
    const names = [a.drug,a.codes,a.brand].join(' ').toLowerCase().match(/[a-z0-9-]{5,}/g) || [];
    if (!names.some(n=>e.event.toLowerCase().includes(n))) return 'Decision may concern another program.';
    if (/approv|clearance/i.test(e.winLooksLike)) return '';
  }
  if (/^Phase [123] readout$/.test(e.type) && /\d\s*%|significan|primary (?:end|outcome)|p\s*[<≤]|prespecified/i.test(e.winLooksLike)) return '';
  if (e.type==='Regulatory submission' && /submit|submiss|fil(?:e|ing)/i.test(e.winLooksLike)) return '';
  return 'No clear binary criterion for a decision, submission or clinical readout.';
}

function eventRecord(c,a,e,date,previous,resolved) {
  const type = e?.type || null;
  const last = previous.get(series({ticker:c.ticker,assetId:a.id,type}));
  // Do not mint a new prediction merely because a trial moved dates or was
  // reworded. A subsequent same-type question needs the old one adjudicated.
  const closed = last && resolved.get(last.eventId);
  const prior = last && (!closed || e?.event === last.event || e?.date <= closed.date) ? last : null;
  const note = (prior && closed) ? 'Outcome already recorded.' : exclusion(c,a,e,date,prior);
  return {
    eventId:e ? prior?.eventId || [c.ticker,a.id,type,e.date].join('/') : null,
    event:e?.event || null,type,start:e?.date || null,end:e?.windowEnd || null,
    firstStart:e ? (prior && prior.firstStart < openDay(e) ? prior.firstStart : openDay(e)) : null,
    dateLabel:e?.dateLabel || null,certainty:e?.certainty || null,
    criterion:e?.winLooksLike || null,source:e?.sourceUrl || null,next:e?.posPct ?? null,
    eligible:!note,note
  };
}

// Quotes can change every day. Save them at each forecast change and at
// fresh pre-event checkpoints, not as 377 duplicate asset records per day.
function changed(r,last,date) {
  if (!last) return true;
  const {price,priceDate,after,...inputs} = r;
  if (Object.keys(inputs).some(k=>inputs[k]!==last.row[k])) return true;
  if (r.eventId && ['guided','fixed'].includes(r.certainty)) {
    const days = d=>(Date.parse(r.start)-Date.parse(d))/86400000;
    if (days(date)>0 && [7,1].some(n=>days(last.date)>n && days(date)<=n)) return true;
  }
  return false;
}

export function capture(companies,archive,now) {
  const date = F.day(now);
  const previous = new Map(), latest = new Map();
  const resolved = new Map(archive.outcomes.filter(x=>x.kind==='event').map(x=>[x.key,x]));
  for (const s of archive.snapshots) {
    if (s.date>=date) throw Error('A snapshot already exists for this date or later.');
    for (const r of s.rows) {
      latest.set(program(r),{row:r,date:s.date});
      if (r.eventId) previous.set(series(r),r);
    }
  }
  const rows=[];
  for (const c of companies) {
    const v=R.valueCompany(c), m=c.market;
    if (!isDate(m.priceDate) || m.priceDate>date) throw Error('Invalid quote date for '+c.ticker);
    const upcoming = c.catalysts.filter(e=>e.assetId && isDate(e.date) && isDate(e.windowEnd) &&
      e.date<=e.windowEnd && e.windowEnd>=date).sort(sort);
    for (const a of c.assets) {
      if (a.stage==='Approved') continue;
      const q=v.byId[a.id], e=upcoming.find(x=>x.assetId===a.id);
      if (!F.probability(a.pos.approvalPct)) throw Error('Invalid approval forecast on '+a.id);
      const r={
        ticker:c.ticker,assetId:a.id,drug:a.drug,indication:a.indication,stage:a.stage,
        price:m.price,priceDate:m.priceDate,value:round(v.perShare),after:round(v.afterCosts?.perShare),
        basis:v.afterCosts?.basis || null,rnpv:round(q.rNPV),peak:a.peakSalesUSDm,
        margin:a.econ.netMarginPct,launch:a.launchYear,loe:a.loeYear,discount:round(v.discountRate*100),
        dev:a.remainingDevCostUSDm,shares:m.sharesDilutedM||m.sharesBasicM,
        approval:a.pos.approvalPct,modelNext:a.pos.nextCatalystPct??null,
        ...eventRecord(c,a,e,date,previous,resolved)
      };
      if (changed(r,latest.get(program(r)),date)) rows.push(r);
    }
  }
  rows.sort((a,b)=>program(a).localeCompare(program(b)));
  const snapshot={date,capturedAt:now.toISOString(),rows};
  return {...snapshot,checksum:hash(snapshot)};
}

function checkSnapshot({checksum,...s},name,today) {
  if (!isDate(s.date) || s.date>today || name!==s.date+'.json' || F.day(new Date(s.capturedAt))!==s.date)
    throw Error('Invalid archive date on '+name);
  if (checksum!==hash(s)) throw Error('Frozen snapshot changed: '+name);
  if (!s.rows.length || new Set(s.rows.map(program)).size!==s.rows.length) throw Error('Invalid program list: '+name);
  for (const r of s.rows) {
    if (!isDate(r.priceDate) || r.priceDate>s.date || !F.probability(r.approval) ||
      !Number.isFinite(r.rnpv) || !Number.isFinite(r.value) ||
      (r.eligible && !(r.eventId && r.firstStart>s.date && F.probability(r.next) && F.link(r.source))))
      throw Error('Invalid forecast: '+program(r)+' in '+name);
  }
}

// A single frozen observation per issuer, including the commercial companies.
// Use compact ordered columns so a new daily close doesn't duplicate drug prose.
function companyHistory(folder,src,mode,now) {
  const dates=path.join(src,'values'),day=F.day(now);
  if(!fs.existsSync(dates)){
    if(mode!=='--capture')return [];
    fs.mkdirSync(dates);
  }
  const captures=fs.readdirSync(dates).filter(n=>n.endsWith('.json')).sort().map(name=>{
    const {checksum,...s}=read(path.join(dates,name));
    if(!isDate(s.date)||s.date>day||name!==s.date+'.json'||F.day(new Date(s.capturedAt))!==s.date||
       hash(s)!==checksum||!Object.keys(s.values).length)throw Error('Invalid valuation archive '+name);
    return s;
  });
  if(mode==='--capture'&&captures.at(-1)?.date!==day){
    const box={window:{}};
    for(const name of ['companies.js','independent.js']){
      const pathName=path.join(folder,name);
      if(name==='companies.js'||fs.existsSync(pathName))vm.runInNewContext(fs.readFileSync(pathName,'utf8'),box);
    }
    const {companies,independent={}}=box.window.BT, values={};
    for(const c of companies){
      const v=R.valueCompany(c),{price,priceDate}=c.market,d=independent[c.ticker];
      if(!isDate(priceDate)||priceDate>day)throw Error('Invalid close for '+c.ticker);
      const cases=[0,1,2].map(i=>d?round(IV.calc(d,IV.inputs(d,i),price,false).value):null);
      values[c.ticker]=[priceDate,price,round(v.perShare),round(v.spending?.perShareAfter),...cases];
    }
    if(Object.keys(values).length&&hash(captures.at(-1)?.values||{})!==hash(values)){
      const s={date:day,capturedAt:now.toISOString(),values};
      fs.writeFileSync(path.join(dates,day+'.json'),JSON.stringify({...s,checksum:hash(s)})+'\n',{flag:'wx'});
      captures.push(s);
    }
  }
  return captures;
}

export function build(folder,mode,now=new Date()) {
  if (!['','--capture','--check'].includes(mode)) throw Error('Expected --capture, --check or no argument.');
  const src=path.join(folder,'src','forecasts'), dest=path.join(folder,'forecasts.js');
  const today=F.day(now);
  const snapshots=fs.readdirSync(src).filter(n=>n.endsWith('.json') && n!=='outcomes.json').sort().map(name=>{
    const s=read(path.join(src,name));
    checkSnapshot(s,name,today);
    return s;
  });
  const archive={snapshots,outcomes:read(path.join(src,'outcomes.json'))};
  const seen=new Set();
  for (const r of archive.outcomes) {
    const issue=F.validate(archive,r,today);
    if (issue || seen.has(r.key)) throw Error(issue || 'Duplicate outcome: '+r.key);
    seen.add(r.key);
  }
  if (mode==='--capture' && snapshots.at(-1)?.date!==today) {
    const context={window:{}};
    vm.runInNewContext(fs.readFileSync(path.join(folder,'companies.js'),'utf8'),context);
    const s=capture(context.window.BT.companies,archive,now);
    if (s.rows.length) {
      const name=today+'.json';
      checkSnapshot(s,name,today);
      fs.writeFileSync(path.join(src,name),JSON.stringify(s)+'\n',{flag:'wx'});
      snapshots.push(s);
    }
  }
  archive.valuations=companyHistory(folder,src,mode,now);
  const output='// Generated by scripts/build-forecasts.mjs. Frozen inputs from data/src/forecasts.\n'+
    'window.BT = window.BT || {};\nwindow.BT.forecasts = '+JSON.stringify(archive)+';\n';
  if (mode==='--check') {
    if (fs.readFileSync(dest,'utf8')!==output) throw Error('Regenerate data/forecasts.js from the archive.');
  } else fs.writeFileSync(dest,output);
  return archive;
}
if (path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)) {
  if (process.argv.length>3) throw Error('Dates cannot be supplied.');
  const a=build(root,process.argv[2]||'');
  console.log('Forecast history through',a.snapshots.at(-1)?.date||'no date','·',a.snapshots.reduce((n,s)=>n+s.rows.length,0),'observations ·',a.outcomes.length,'outcomes');
}
