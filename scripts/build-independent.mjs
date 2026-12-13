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
    if(!d.sources?.length||d.sources.some(([label,url])=>!label||!url.startsWith('https://')))fail('missing sources');
    for(let i=0;i<3;i++){
      const p=IV.inputs(d,i), err=IV.valid(d,p);
      if(err)fail(err);
      const v=IV.calc(d,p,10);
      if(!Number.isFinite(v.value)||v.rows.length===0)fail('invalid cash flows');
    }
    all[t]=d;
  }
  return '// Generated from data/src/independent by scripts/build-independent.mjs.\nwindow.BT = window.BT || {};\nwindow.BT.independent = '+JSON.stringify(all,null,1)+';\n';
}
if(path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)){
  const data=fileURLToPath(new URL('../data/',import.meta.url));
  fs.writeFileSync(path.join(data,'independent.js'),buildIndependent(path.join(data,'src')));
}
