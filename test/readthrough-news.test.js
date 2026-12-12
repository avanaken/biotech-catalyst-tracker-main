const test = require('node:test');
const assert = require('node:assert/strict');
const { events } = require('../js/readthrough-news.js');

const companies = [{ticker:'ABC',assets:[{id:'drug-a'},{id:'drug-b'}]}];
const study = {title:'Study results',url:'https://example.org/release'};
const rise = {field:'probability of approval (%)', old:30,new:40};
const fall = {field:'probability of the next catalyst (%)',old:70,new:60};
const change = {id:'drug-a',why:'The trial met its primary endpoint.',inputs:[rise],sources:[study]};
const log = (assets, date='2026-12-09', other={}) => ({date,companies:[{ticker:'ABC',assets,...other}]});

test('daily events use the entry date, precise company and asset, and source', () => {
  const asset = {...change,why:'The trial met its primary endpoint on 30 Nov.'};
  const rows = events(companies,[log([asset, asset, {...change,id:'missing'}]),log([change],'2026-12-11'),
    log([change],'2026-12-10',{ticker:'DEF'}),log([{...change,removed:true}],'2026-12-12')]);
  assert.deepEqual(rows.map(r=>r.date),['2026-12-11','2026-12-09']);
  assert.deepEqual(rows[1],{key:'ABC:drug-a',date:'2026-12-09',text:asset.why,
    label:study.title,url:study.url,direction:'positive'});
});

test('direction uses only explicit changes in approval and catalyst odds', () => {
  const assess = inputs => events(companies,[log([{...change,inputs}])])[0].direction;
  assert.equal(assess([rise,fall]),'mixed');
  assert.equal(assess([fall]),'negative');
  assert.equal(assess([{...rise,old:null}]),'review');
  assert.equal(assess([{field:'peak sales ($M)',old:400,new:900}]),'review');
});

test('exclude valuation reviews, administrative updates and news without an exact drug rationale', () => {
  const cases = ['Cash and issued shares rose after an offering.', 'Loss of exclusivity changed.',
    'NDA submitted, no decision yet.', 'Complete response letter for facility inspection findings only.', '',
    'No new clinical data. Revisited prior efficacy estimates.'];
  assert.deepEqual(events(companies,[
    ...cases.map(why=>log([{...change,why}],undefined,{why:'The trial met its primary endpoint.'})),
    log([change],undefined,{why:'No company news. Re-examined the model.'}),
    log([change],'2026-02-29')
  ]),[]);
});

test('exclude unsafe links and avoid attaching another drug’s sources', () => {
  const unsafe = {...change,sources:[{url:'javascript:alert(1)'}]};
  const day = log([unsafe,{...change,id:'drug-b'}],undefined,{sources:[study]});
  const rows = events(companies,[day]);
  assert.equal(rows[0].url,null);
  assert.equal(rows[1].url,study.url);
  assert.deepEqual(events([],[]),[]);
});
