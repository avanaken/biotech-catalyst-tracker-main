// Refresh consolidated financials for the commercial screen. Keep product-specific evidence separate.
// Run from the repository root with node scripts/coverage-financials.mjs 2026-Q3
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
const load=f=>JSON.parse(fs.readFileSync('data/src/'+f+'.json','utf8'));
const save=(f,o)=>fs.writeFileSync('data/src/'+f+'.json',JSON.stringify(o,null,1)+'\n');
const tags=['RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','SalesRevenueNet','RevenueFromContractWithCustomerIncludingAssessedTax'];
const periodOf=(year,q)=>[year+'-'+String(q*3-2).padStart(2,'0')+'-01',new Date(Date.UTC(year,q*3,0)).toISOString().slice(0,10)];
export function selectFacts(doc,period) {
 const [year,q]=period.split('-Q').map(Number),[start,end]=periodOf(year,q),[prevStart,prevEnd]=periodOf(year-1,q);
 const records=doc.facts['us-gaap']||{};
 // Require both quarters from the same filing, exact calendar durations, and matching revenue concept.
 const pick=(tag,s=start,e=end,unit='USD',set=null)=>(records[tag]?.units?.[unit]||[]).filter(f=>f.end===e&&(s===null?f.start==null:f.start===s)&&/^10-Q(\/A)?$/.test(f.form)&&(!set||f.accn===set)).sort((a,b)=>b.filed.localeCompare(a.filed))[0];
 const rev=tags.map(k=>[k,pick(k)]).find(t=>t[1]);
 const filing=rev?.[1]||pick('OperatingIncomeLoss')||pick('NetCashProvidedByUsedInOperatingActivities',year+'-01-01');
 if(!filing)return;
 const get=(tag,s=start,e=end)=>pick(tag,s,e,'USD',filing.accn)?.val;
 const sales=rev?.[1].val,prior=rev&&get(rev[0],prevStart,prevEnd);
 const gross=get('GrossProfit'),cost=get('CostOfRevenue')??get('CostOfGoodsAndServicesSold');
 const gp=gross??(sales!=null&&cost!=null?sales-cost:null);
 const m=n=>n==null?null:n/1e6;
 const acc=filing.accn;
 return {period,entity:doc.entityName,source:'https://www.sec.gov/Archives/edgar/data/'+Number(doc.cik)+'/'+acc.replaceAll('-','')+'/'+acc+'-index.htm',filed:filing.filed,revenueTag:rev?.[0]||null,sales:m(sales),prior:m(prior),grossPct:gp!=null&&sales>0&&gp<=sales?Math.round(gp/sales*1000)/10:null,grossBasis:gross!=null?'Reported consolidated gross profit / revenue':cost!=null?'Consolidated revenue less reported cost of revenue or goods and services':null,operating:m(get('OperatingIncomeLoss')),cashFlow:m(get('NetCashProvidedByUsedInOperatingActivities',year+'-01-01')),ga:m(get('GeneralAndAdministrativeExpense')),cash:m(pick('CashAndCashEquivalentsAtCarryingValue',null,end)?.val),investments:m(pick('MarketableSecuritiesCurrent',null,end)?.val)};
}
async function request(url){
 await wait(190);
 return JSON.parse(execFileSync('curl',['--silent','--show-error','--fail','--max-time','12','-A','Research Coverage tracker',url],{encoding:'utf8',maxBuffer:40000000}));
}
async function main(){
 const period=process.argv[2];
 if(!/^20\d\d-Q[123]$/.test(period))throw Error('Select a calendar 10-Q period, e.g. 2026-Q3');
 const conf=load('config'),index=load('sec-ciks');
 const ts=[...new Set([...conf.ranking,...conf.valueRanking])].sort();
 const prior=fs.existsSync('data/src/financials.json')?load('financials'):{};
 const results={}; let failed=false;
 for(const t of ts){
   const cik=index.ciks[t]||load('companies/'+t).sources.map(x=>x.url?.match(/edgar\/data\/(\d+)\//i)?.[1]).find(Boolean);
   if(!cik) continue;
   try {
     const doc=await request('https://data.sec.gov/api/xbrl/companyfacts/CIK'+String(cik).padStart(10,'0')+'.json');
     if(Number(doc.cik)!==Number(cik)) throw Error('SEC identifier mismatch');
     if(!index.ciks[t] && !doc.entityName?.toLowerCase().includes(load('companies/'+t).name.split(' ')[0].toLowerCase()))continue;
     index.ciks[t]=Number(cik);
     const row=selectFacts(doc,period);
     if(row)results[t]=row;
   }catch(e){console.warn(t,e.message);failed=true;if(e.stderr?.includes('403')) throw e;}
   if(!results[t]&&prior[t]?.period===period)results[t]=prior[t];
 }
 if(!Object.keys(results).length)throw Error('No matching filings');
 if(failed&&Object.keys(results).length<Object.keys(prior).length)throw Error('Retaining previous snapshot after failed requests');
 save('financials',results);
 index.ciks=Object.fromEntries(Object.entries(index.ciks).sort());
 save('sec-ciks',index);
 console.log(Object.keys(results).length+' matched of '+ts.length);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
