// Independent dossiers have a separate review date from the daily price refresh.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import IV from '../js/independent.js';

export function buildIndependent(src) {
  const dir=path.join(src,'independent');
  const all={};
  if(fs.existsSync(dir)) for(const name of fs.readdirSync(dir).sort().filter(n=>n.endsWith('.json'))) {
    const t=path.basename(name,'.json');
    const d=JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
    const fail=message=>{throw new Error(name+' — '+message);};
    if(!/^[A-Z0-9.-]+$/.test(t)||!fs.existsSync(path.join(src,'companies',name)))fail('missing company');
    for(const key of ['asOf','name','drug','lane','thesis','watch','method','bridge','economics','evidence'])if(!d[key])fail(key);
    if(!['Clinical','Filed','Commercial'].includes(d.lane))fail('unrecognized development stage');
    if(!d.sources?.length||d.sources.some(([label,url])=>!label||!url.startsWith('https://')))fail('missing sources');
    for(let i=0;i<3;i++){
      const p=IV.inputs(d,i), err=IV.valid(d,p);
      if(err)fail(err);
      const v=IV.calc(d,p,10);
      if(!Number.isFinite(v.value)||v.rows.length===0)fail('invalid cash flows');
    }
    all[t]=d;
  }
  const reviewFile=path.join(src,'conviction.json');
  const reviews=fs.existsSync(reviewFile)?JSON.parse(fs.readFileSync(reviewFile,'utf8')):{};
  for(const [t,r] of Object.entries(reviews)){
    if(!all[t]||!/^\d{4}-\d\d-\d\d$/.test(r.date)||!r.driver||!r.test||!r.rationale||
      !r.sources?.length||r.sources.some(([label,url])=>!label||!url.startsWith('https://')))throw Error('Invalid review for '+t);
    for(const k of ['clinical','commercial','competition','confidence','finance']){
      if(k==='clinical'&&r[k]===null)continue;
      if(!Number.isInteger(r[k])||r[k]<1||r[k]>5)throw Error('Bad '+k+' grade for '+t);
    }
  }
  return '// Generated from data/src/independent and conviction.json by scripts/build-independent.mjs.\nwindow.BT = window.BT || {};\nwindow.BT.independent = '+JSON.stringify(all,null,1)+';\nwindow.BT.diligence = '+JSON.stringify(reviews,null,1)+';\n';
}
if(path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)){
  const data=fileURLToPath(new URL('../data/',import.meta.url));
  fs.writeFileSync(path.join(data,'independent.js'),buildIndependent(path.join(data,'src')));
}
