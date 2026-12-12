import test from 'node:test';
import assert from 'node:assert/strict';
import { scan } from '../scripts/opportunity-scan.mjs';

const fixture = {
  covered:[{id:'existing',ticker:'ABC',names:['OLD-123'], aliases:['OLD-123'], sponsorAliases:['Subsidiary Biologics']}],
  models:[{name:'Example Therapeutics',ticker:'ABC'}], sponsors:{},
  registry:{asOf:'2026-10-01', drugs:[
    {name:'OLD-123',trials:[{nct:'NCT00000001'}]},
    {name:'NEW-567',sponsor:'Subsidiary Biologics',trials:[{nct:'NCT00000002'}]},
    {name:'OTHER-789',sponsor:'OLD-123',trials:[{nct:'NCT00000003'}]}
  ]}
};
const date = '2026-12-11';

test('backlog skips covered drugs and distinguishes sponsor aliases from drug names', async () => {
  const result = await scan({offline:true, until:date}, assert.fail, fixture);
  assert.equal(result.since, '2026-12-05');
  assert.equal(result.registryAsOf, '2026-10-01');
  assert.equal(result.available, 2);
  assert.equal(result.queue.find(r=>r.drug==='NEW-567').possibleTicker,'ABC');
  assert.equal(result.queue.find(r=>r.drug==='OTHER-789').possibleTicker,null);
});

test('flag feed failures and truncation, preserve leads and separate updates', async () => {
  const study = {protocolSection:{
    identificationModule:{nctId:'NCT12345678',briefTitle:'Results for OLD-123'},
    statusModule:{resultsFirstPostDateStruct:{date}},
    armsInterventionsModule:{interventions:[{type:'BIOLOGICAL',name:'OLD-123'}]}
  }};
  const feeds = [{totalCount:2,studies:[study]}, null,
    {hitCount:1,resultList:{result:[{id:'12345',title:'Clinical study',firstIndexDate:date}]}}];
  const get = async () => {
    const item = feeds.shift();
    return item ? {ok:true,json:async()=>item} : {ok:false,status:503};
  };
  const result = await scan({until:date, limit:2}, get, fixture);
  assert.equal(result.warnings.length,2);
  assert.equal(result.feeds[1].failed,true);
  assert.equal(result.covered[0].opportunity,'existing');
  assert.equal(result.covered[0].signal,'Results posted');
  assert.equal(result.queue[0].url,'https://pubmed.ncbi.nlm.nih.gov/12345/');
  assert.equal(result.queue.length,2);
  assert.equal(result.available,3);
});

test('the same paper appearing in two feeds is kept once', async () => {
  const get = async url => ({ok:true, json:async()=>url.includes('clinicaltrials.gov') ?
    {totalCount:0,studies:[]} : {hitCount:1,resultList:{result:[{id:'1000',title:'A paper',firstIndexDate:date}]}}});
  const result = await scan({until:date}, get, fixture);
  assert.deepEqual(result.warnings,[]);
  assert.equal(result.queue.filter(r=>r.url.includes('pubmed')).length,1);
});

test('reject malformed dates and invalid limits before querying', async () => {
  for (const options of [{since:'2026-02-29'}, {until:date,since:'2026-12-12'}, {limit:0}, {limit:501}])
    await assert.rejects(scan(options, assert.fail, fixture), /Expected/);
});
