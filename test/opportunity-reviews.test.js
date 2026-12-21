/* Reviewed quick records on the Scientific opportunities page: a drug at a company outside the Candidates
 * list can bring a quick record of its own, with a reason for every input. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const engine = require('../js/rnpv.js');

global.window = {};
require('../data/companies.js');
require('../data/opportunities.js');
require('../data/value.js');
const { companies, opportunities: { entries }, value } = window.BT;
const iso = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x));
const src = path.join(__dirname, '..', 'data', 'src');
const kept = path.join(src, 'opportunities', 'quick');
const byId = (id) => entries.find((r) => r.id === id);
const valued = (r) => {
  const c = r.quick ? r.quick.company : companies.find((x) => x.ticker === r.ticker);
  const id = r.quick ? r.quick.id : r.assetId;
  return { c, id, line: engine.valueCompany(c).byId[id], asset: c.assets.find((a) => a.id === id) };
};

test('the programs reviewed on 14 Dec 2026 have a model line', () => {
  const full = byId('gmab-epcoritamab');
  assert.equal(full.assetId, 'epcoritamab-approved-lymphoma');
  assert.ok(valued(full).line.rNPV > 0);
  // Lakefront has had a full record since 15 Dec 2026, so its program is linked to that record's line, as Genmab's is.
  const lkft = byId('lkft-gamgertamig-itp');
  assert.equal(lkft.assetId, 'gamgertamig-itp');
  assert.ok(!lkft.quickDrug && !lkft.quick, 'Lakefront is not valued from a quick record');
  assert.ok(Number.isFinite(valued(lkft).line.rNPV), 'Lakefront\'s line is valued');
  for (const id of ['hanchorbio-hcb101', 'abbv-2001-myeloma']) {
    const r = byId(id);
    assert.ok(r.quickDrug && r.quick && r.quick.review, id + ' has a reviewed quick record');
    const { line, asset } = valued(r);
    assert.equal(asset.drug, r.quickDrug);
    assert.ok(Number.isFinite(line.rNPV), id + ' is valued');
  }
  assert.equal(byId('hanchorbio-hcb101').quick.from, 'review');
  assert.equal(byId('abbv-2001-myeloma').quick.from, 'review');
});

test('a reviewed quick record gives a dated price, sources and a reason for every input', () => {
  const reviewed = entries.filter((r) => r.quick && r.quick.review);
  assert.ok(reviewed.length >= 2);
  for (const r of reviewed) {
    const v = r.quick.review, { c, asset } = valued(r);
    assert.ok(iso(v.date) && iso(c.market.priceDate), r.id + ' dates');
    assert.ok(c.market.price > 0 && c.market.sharesDilutedM > 0, r.id + ' price and shares');
    for (const k of ['peak', 'odds', 'launch', 'keeps', 'cost']) assert.ok(v.basis[k].length > 40, r.id + ' reason for ' + k);
    if (asset.milestonesUSDm > 0) assert.ok(v.basis.milestones.length > 40, r.id + ' reason for milestones');
    assert.ok(v.summary.length > 40 && v.price.length > 20, r.id + ' summary and price note');
    assert.ok(v.sources.length >= 3 && v.sources.every((s) => /^https:\/\//.test(s.url) && s.label), r.id + ' sources');
    assert.ok(asset.pos.approvalPct > 0 && asset.pos.approvalPct < 100 && asset.peakSalesUSDm > 0, r.id + ' inputs');
    // No personal names or advice wording in what the page prints.
    assert.ok(!/\b(buy|sell|price target)\b/i.test(JSON.stringify(v)), r.id + ' wording');
  }
});

test('every record kept for the page is used, and is the record the page valued', () => {
  const files = fs.existsSync(kept) ? fs.readdirSync(kept).filter((f) => f.endsWith('.json')) : [];
  assert.ok(files.length >= 2);
  for (const f of files) {
    const T = f.replace(/\.json$/, ''), raw = JSON.parse(fs.readFileSync(path.join(kept, f), 'utf8'));
    assert.equal(raw.ticker, T);
    const using = entries.filter((r) => r.ticker === T && r.quickDrug);
    assert.ok(using.length >= 1, T + ' is linked from an entry');
    for (const r of using) {
      const a = raw.assets.find((x) => x.name === r.quickDrug), { asset, c } = valued(r);
      assert.ok(a, T + ' has the drug ' + r.quickDrug);
      assert.equal(asset.peakSalesUSDm, a.peakSalesUSDm);
      assert.equal(asset.pos.approvalPct, a.posApprovalPct);
      assert.equal(asset.launchYear, a.launchYear);
      assert.equal(c.market.price, raw.price);
      assert.equal(c.market.priceDate, raw.priceDate);
      assert.equal(r.quick.review.date, raw.reviewed);
    }
    assert.ok(!companies.some((x) => x.ticker === T), T + ' has no full record (else link the entry with assetId)');
  }
});

test('Lakefront is one record: this page uses the full record and the first-pass row is not shown beside it', () => {
  const r = byId('lkft-gamgertamig-itp'), { c, line, asset } = valued(r);
  assert.equal(c.ticker, 'LKFT');
  assert.ok(asset && Number.isFinite(line.rNPV), 'the full record has the line');
  // The row reviewed on 14 Dec 2026 stays in the first pass. The build marks it as researched in full, and the Value screen
  // leaves such rows out, so the site does not show a second value for the same drug.
  const row = value.firstPass.find((x) => x.ticker === 'LKFT');
  assert.ok(row && row.deep, 'the first-pass row is marked as researched in full');
});

test('the build takes a quick record from outside the Candidates list and checks a reviewed one', async () => {
  const { buildOpportunities } = await import('../scripts/build-opportunities.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opp-'));
  fs.mkdirSync(path.join(dir, 'opportunities'));
  const entry = { reviewed: '2026-12-14', id: 'x-drug', ticker: 'XXXX', company: 'X Co', exchange: 'Nasdaq', drug: 'X-1', disease: 'd',
    area: 'dosing', modality: 'm', stage: 'Phase 1', assetId: null, quickDrug: 'X-1', idea: 'i', evidence: 'e', risk: 'r', next: 'n',
    window: 'w', until: null, impact: 'i', dose: 'd', ai: 0, funding: 'f', scores: { human: 2, advantage: 2, novelty: 2, market: 2, runway: 2 },
    sources: [{ label: 's', url: 'https://example.org/a' }] };
  fs.writeFileSync(path.join(dir, 'opportunities', 'a.json'), JSON.stringify([entry]));
  fs.writeFileSync(path.join(dir, 'opportunity-reviews.json'), '[]');
  const asset = { name: 'X-1', peakSalesBasis: 'p', posReason: 'o', launchBasis: 'l', economics: 'k', devCostBasis: 'c', milestonesUSDm: 0 };
  const record = { ticker: 'XXXX', priceDate: '2026-12-14', assets: [asset] };
  const run = (quickRecord) => {
    const errors = [];
    const out = buildOpportunities({ src: dir, isISO: iso, companyOf: () => null, candidates: { companies: [] }, quickRecord,
      listJSON: (d) => fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)),
      readJSON: (p) => JSON.parse(fs.readFileSync(p, 'utf8')), warn: () => {}, err: (where, m) => errors.push(m),
      quickModel: (raw) => ({ co: { market: {}, assets: raw.assets.map((a, i) => ({ id: 'a' + i, drug: a.name })) }, row: { flags: ['basic shares used'] } }) });
    return { errors, entry: out.entries[0] };
  };
  assert.deepEqual(run(() => null).errors, ['no quick record']);
  const plain = run(() => ({ record, from: 'value', priceDate: '2026-11-25' }));
  assert.deepEqual(plain.errors, []);
  assert.equal(plain.entry.quick.review, undefined);
  assert.equal(plain.entry.quick.from, 'value');
  assert.equal(plain.entry.quick.company.market.priceDate, '2026-11-25');
  assert.deepEqual(plain.entry.quick.flags, ['basic shares used']);
  const bare = run(() => ({ record: { ...record, reviewed: '2026-12-14' }, from: 'review', priceDate: '2026-12-14' }));
  assert.match(bare.errors[0], /needs a date, summary, price note, sources and a reason/);
  const whole = { ...record, reviewed: '2026-12-14', review: { summary: 's', range: 'r' }, priceNote: 'n', unverified: 'u',
    sources: [{ name: 'A filing', url: 'https://example.org/f' }, { name: 'not a link', url: 'x' }] };
  const done = run(() => ({ record: whole, from: 'review', priceDate: '2026-12-14' }));
  assert.deepEqual(done.errors, []);
  assert.deepEqual(done.entry.quick.review, { date: '2026-12-14', summary: 's', range: 'r', how: '', notConfirmed: 'u', price: 'n',
    basis: { peak: 'p', odds: 'o', launch: 'l', keeps: 'k', cost: 'c', milestones: '' }, sources: [{ label: 'A filing', url: 'https://example.org/f' }] });
  const owed = run(() => ({ record: { ...whole, assets: [{ ...asset, milestonesUSDm: 50 }] }, from: 'review', priceDate: '2026-12-14' }));
  assert.match(owed.errors[0], /reason for each input/);
  fs.rmSync(dir, { recursive: true, force: true });
});
