const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const E = require('../js/early'), R = require('../js/rnpv'), M = require('../js/mispricing');
const box = vm.createContext({ window: {} });
for (const f of ['companies', 'targets', 'opportunities', 'owners', 'value', 'mechanisms', 'early']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../data', f + '.js'), 'utf8'), box);
const BT = box.window.BT, rows = E.rows(BT, { live: (c) => c, value: (c) => R.valueCompany(c) });

test('The screen holds every early drug once, with scores in range', () => {
  const full = BT.companies.flatMap((c) => c.assets.filter((a) => E.STAGES.includes(a.stage)));
  assert.equal(rows.filter((r) => r.model === 'full').length, full.length);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  for (const r of rows) {
    assert.ok(r.score.low >= 0 && r.score.high <= 100 && r.score.low <= r.score.high, r.id);
    assert.equal(r.score.complete, r.bio.grade != null && r.hum.grade != null && r.neg.score != null, r.id);
  }
});

test('The score is the stated weights, and a missing grade widens the range without raising the score', () => {
  assert.equal(Object.values(E.WEIGHTS).reduce((a, b) => a + b), 100);
  assert.deepEqual(E.score(5, 5, 1), { low: 100, high: 100, complete: true });
  assert.deepEqual(E.score(1, 1, 0), { low: 0, high: 0, complete: true });
  assert.deepEqual(E.score(5, null, 1), { low: 65, high: 100, complete: false });
});

test('A missing measure is never read as neglect', () => {
  assert.equal(E.neglect({ ev: 50 }).score, null);
  assert.equal(E.neglect({ ev: 50, funds: 0 }).score, 1);
  assert.equal(E.neglect({ ev: 5000, funds: 9, volume: 200, analysts: 20 }).score, 0);
  assert.equal(E.neglect({ ev: 99, funds: 1 }).score, 0.875);
  assert.equal(E.neglect({ ev: 100, funds: 1 }).score, 0.75);
  assert.deepEqual(E.neglect({ ev: 50, funds: 0, volume: null }).missing, ['Median daily trading', 'Analysts']);
});

test('Biology prefers genetics, and a drug that works on the target lifts a low grade', () => {
  assert.equal(E.biology({ genetics: { level: 'strong' } }, 2).grade, 5);
  assert.equal(E.biology({ genetics: { level: 'none' } }, 5).grade, 1);
  assert.equal(E.biology({ genetics: { level: 'na' } }, 3).grade, 3);
  assert.equal(E.biology({ genetics: { level: 'none', somatic: {} } }).level, 'tumour');
  assert.equal(E.biology({ genetics: { level: 'none' }, sd: { X: ['Drug'] } }).grade, 4);
  assert.equal(E.biology(null, null).grade, null);
});

test('A scan entry is matched by drug code and disease, not by code alone', () => {
  const leads = [{ name: 'AB-123', cond: 'Cystic Fibrosis', disease: 'cystic fibrosis' }];
  assert.ok(E.leadFor('AB-123 (inhaled)', 'Cystic fibrosis in adults', leads));
  assert.equal(E.leadFor('AB-123', 'Asthma', leads), null);
  assert.equal(E.leadFor('AB-1234', 'Cystic fibrosis', leads), null);
});

test('The value of the model is a warning and never moves the score', () => {
  const double = E.rows(BT, { live: (c) => c, value: (c) => { const v = R.valueCompany(c); for (const k in v.byId) v.byId[k] = { ...v.byId[k], rNPV: -1 }; return v; } });
  const at = new Map(double.map((r) => [r.id, r]));
  for (const r of rows) assert.equal(at.get(r.id).score.low, r.score.low, r.id);
  assert.ok(double.filter((r) => r.model === 'full').every((r) => r.warnings.includes('The model values this use at zero or less')));
});

test('A program can be both a value trap and a speculative breakthrough', () => {
  let both = 0;
  for (const c of BT.companies) {
    const m = M.model(c);
    for (const a of m.lines) {
      const s = m.study(a), met = M.categories(m, s);
      assert.equal(M.classify(m, s), met[0]);
      assert.equal(new Set(met).size, met.length);
      if (met.includes(5)) assert.equal(met.length, 1);
      if (met.includes(3) && met.includes(4)) { both++; assert.equal(met[0], 3); }
    }
  }
  assert.ok(both > 0);
});

test('The build refuses a bad grade, drops one for a drug that has left, and needs a date on each figure', async () => {
  const { buildEarly } = await import('../scripts/build-early.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'early-'));
  const write = (grades, tickers = {}) => { fs.writeFileSync(path.join(dir, 'early-evidence.json'), JSON.stringify({ grades })); fs.writeFileSync(path.join(dir, 'attention.json'), JSON.stringify({ tickers })); };
  const known = new Set(['A:x']), said = [];
  write({ 'A:x': { grade: 6, why: 'w' } }); assert.throws(() => buildEarly(dir, known), /1 to 5/);
  write({ 'A:x': { grade: 3 } }); assert.throws(() => buildEarly(dir, known), /reason/);
  write({ 'A:x': { grade: 3, why: 'w', onHold: true } }); assert.throws(() => buildEarly(dir, known), /says why/);
  write({}, { A: { dailyUSDm: 2 } }); assert.throws(() => buildEarly(dir, known), /dailyDate/);
  write({ 'A:x': { grade: 3, why: 'w' }, 'B:y': { grade: 3, why: 'w' } });
  const out = buildEarly(dir, known, (w, m) => said.push(m));
  assert.ok(out.includes('A:x') && !out.includes('B:y')); assert.equal(said.length, 1);
  fs.rmSync(dir, { recursive: true });
});

test('Trading is the median of price times volume, and a failed ticker keeps its older figure', async () => {
  const { trading, collect } = await import('../scripts/fetch-attention.mjs');
  const body = (n, currency = 'USD') => ({ chart: { result: [{ meta: { currency }, timestamp: Array.from({ length: n }, (_, i) => 1798700000 + i * 86400), indicators: { quote: [{ close: Array(n).fill(2), volume: Array.from({ length: n }, (_, i) => (i + 1) * 1e6) }] } }] } });
  assert.equal(trading(body(21)).dailyUSDm, 22);
  assert.equal(trading(body(20)).dailyUSDm, 21);
  assert.equal(trading(body(19)), null);
  assert.equal(trading(body(30, 'EUR')), null);
  const got = await collect(['A', 'B'], { A: { analysts: 4 }, B: { dailyUSDm: 9 } }, async (url) => url.includes('/A?') ? { ok: true, json: async () => body(21) } : { ok: false });
  assert.equal(got.tickers.A.analysts, 4); assert.equal(got.tickers.A.dailyUSDm, 22); assert.equal(got.tickers.B.dailyUSDm, 9); assert.deepEqual(got.missing, ['B']);
});
