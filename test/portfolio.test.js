const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { key, mainSection, createStore, sortRows, recentChanges } = require('../js/portfolio');

function browser() {
  const values = new Map();
  return { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) };
}
const tickers = ['ENGN', 'SNDX'];

test('the four destinations start at Watchlist and include the former sections', () => {
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  assert.deepEqual([...html.matchAll(/data-tab="([^"]+)"/g)].map(m => m[1]),
    ['watchlist', 'companies', 'changes', 'research']);
  assert.match(html, /class="brand" href="#\/watchlist"/);
  for (const tab of ['changes','all-changes','trial-changes']) assert.equal(mainSection(tab), 'changes');
  for (const tab of ['companies','mispricing','independent','conviction']) assert.equal(mainSection(tab), 'companies');
  for (const tab of ['watch','catalyst','opportunities','owners','ask']) assert.equal(mainSection(tab), 'research');
  assert.equal(mainSection('watchlist'), 'watchlist');
});

test('membership and notes survive reload independently from the valuation edits', () => {
  const storage = browser();
  storage.setItem('bt.overrides.v1', 'existing edits');
  const s = createStore(storage, tickers);
  assert.equal(s.size(), 0);
  s.save('ENGN', { status: 'watching', thesis: 'readout', notes: 'note' });
  s.save('ENGN', { status: 'holding' });
  s.save('SNDX', { status: 'watching' });
  assert.equal(s.size(), 2);
  const next = createStore(storage, tickers);
  assert.deepEqual(next.record('ENGN'), { status:'holding', thesis:'readout', notes:'note' });
  next.save('ENGN', { status: '' });
  assert.equal(next.has('ENGN'), false);
  assert.equal(next.record('ENGN').notes, 'note');
  assert.equal(next.size(), 1);
  assert.equal(storage.getItem('bt.overrides.v1'), 'existing edits');
  next.save('ENGN', { notes: '', thesis: '' });
  assert.ok(!storage.getItem(key).includes('ENGN'));
});

test('editing a different company in another tab preserves both changes', () => {
  const storage = browser(), a = createStore(storage, tickers), b = createStore(storage, tickers);
  a.save('ENGN', { status: 'holding' });
  b.save('SNDX', { status: 'watching' });
  a.read();
  assert.equal(a.size(), 2);
  assert.equal(createStore(storage, ['SNDX']).size(), 1);
  assert.throws(() => a.save('UNKNOWN', { status: 'holding' }));
});

test('blocked, malformed or full storage leaves a usable session and exposes the warning state', () => {
  for (const storage of [null, {getItem: () => '{'}, {getItem() {}, setItem() { throw Error('quota'); }}]) {
    const s = createStore(storage, tickers);
    s.save('SNDX', { status: 'watching' });
    assert.equal(s.persistent(), false);
    assert.equal(s.size(), 1);
  }
});

test('costs and independent sorts keep missing results last with stable ticker ties', () => {
  const rows = [null, 4, -1, undefined, 4].map((v,i) => ({ v, c: { ticker: 'ECADB'[i] } }));
  const order = dir => sortRows(rows, r => r.v, dir).map(r => r.c.ticker).join('');
  assert.equal(order(-1), 'BCADE');
  assert.equal(order(1), 'ABCDE');
});

test('recent changes are newest first, filtered and leave the full log untouched', () => {
  const log = [{ date: '2026-12-01', companies: [{ ticker: 'ENGN' }, { ticker:'SNDX' }] },
    { date: '2026-12-12', companies: [] }, { date: '2026-12-10', companies: [{ticker:'ENGN'}] }];
  const out = recentChanges(log, t => t === 'ENGN');
  assert.deepEqual(out.map(r => r.date), ['2026-12-10','2026-12-01']);
  assert.equal(log[0].companies.length, 2);
  assert.equal(log[0].companies[0].date, undefined);
});
