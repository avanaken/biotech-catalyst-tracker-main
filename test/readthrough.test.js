const test = require('node:test');
const assert = require('node:assert/strict');
const ReadThrough = require('../js/readthrough.js');

global.window = {};
require('../data/companies.js');
require('../data/opportunities.js');
const {companies, opportunities} = window.BT;
const quick = opportunities.entries.flatMap(r => r.quick ? [r.quick.company] : []);
const links = ReadThrough.build([...companies, ...quick]);
const between = (from, to) => links.filter(l => l.from.startsWith(from) && l.to.startsWith(to));

test('all links have a distinct reverse, explain both scenarios and stay across companies', () => {
  const ids = new Set(links.map(l => l.from + '>' + l.to));
  assert.equal(ids.size, links.length);
  for (const l of links) {
    assert.notEqual(l.from.split(':')[0], l.to.split(':')[0]);
    assert.ok(ids.has(l.to + '>' + l.from));
    assert.ok(['High','Medium','Low'].includes(l.strength));
    for (const k of ['kind','reason','caution','positive','negative']) assert.ok(l[k]);
  }
});

test('a shared target, modality or generic indication alone cannot trigger a link', () => {
  const company = (ticker, indication, target) => ({ticker, assets:[
    {id:'asset', drug:'test', modality:'antibody', categoryId:'one', indication, target}
  ]});
  const a = company('AAA','Rett syndrome','MECP2');
  const b = company('BBB','Another disease','MECP2');
  assert.deepEqual(ReadThrough.build([a,b]),[]);
  assert.deepEqual(ReadThrough.build([company('AAA','Solid tumors','CD19'),company('BBB','Solid tumors','CD19')]),[]);
  const c = company('CCC','Rett syndrome','MECP2');
  assert.equal(ReadThrough.build([a,c,c]).length,2);
  assert.equal(ReadThrough.build([a,c])[0].strength,'High');
});

test('immune comparisons distinguish cell therapies, indications and platform limitations', () => {
  const peers = between('RNAC:','KYTX:');
  assert.equal(peers.length,1);
  assert.match(peers[0].reason,/BCMA.*CD19/);
  assert.equal(peers[0].strength,'Medium');
  assert.match(peers[0].to,/myasthenia/);
  assert.match(between('CABA:rese-cel-myositis','NKTX:nkx019-myositis')[0].reason,/myopathies/);
  assert.match(between('CGEM:cln-978','ACET:prula-cel-lupus-nephritis')[0].caution,/kidney/);
  assert.equal(between('CGEM:velinotamig','ACET:').length,0);
  assert.equal(between('CABA:','AUTL:obe-cel-adult').length,0);
});

test('reported results can map to commercial comparisons without implying shared biology', () => {
  const bladder = between('CGON:cretostimogene-intermediate-risk-nmibc','URGN:');
  assert.equal(bladder.length,2);
  for (const link of bladder) {
    assert.match(link.to,/lg-ir-nmibc/);
    assert.equal(link.strength,'Low');
    assert.match(link.caution,/resection/);
  }
  const lung = between('SMMT:ivonescimab-1l-nsclc','EIKN:');
  assert.equal(lung.length,1);
  assert.equal(lung[0].strength,'Low');
  assert.match(lung[0].caution,/squamous/);
  assert.equal(between('SMMT:ivonescimab-egfrm','EIKN:').length,0);
});

test('product rights and combination supply are distinct from competition', () => {
  assert.equal(between('UTHR:tyvaso-pah','MNKD:tyvaso')[0].kind,'Shared product');
  assert.equal(between('UTHR:tyvaso-ipf','MNKD:tyvaso').length,0);
  assert.equal(between('RVMD:daraxonrasib-1l-pancreatic','TNGX:')[0].kind,'Combination partner');
  assert.equal(between('RVMD:daraxonrasib-2l-pancreatic','TNGX:').length,0);
});

test('restrict links to the modeled treatment setting', () => {
  assert.equal(between('GPCR:aleniglipron-type-2-diabetes','KLRA:').length,0);
  assert.equal(between('PHVS:deucrictibant-ir-hae-on-demand','BCRX:').length,0);
  assert.equal(between('KURA:ziftomenib-rr','SNDX:revumenib-frontline').length,0);
  assert.equal(between('KURA:ziftomenib-rr','SNDX:revumenib-rr')[0].strength,'High');
});
