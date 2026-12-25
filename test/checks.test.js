// Sales pace, trial record changes and owners: the sums, the comparison and the rules their data must keep.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const RNPV = require('../js/rnpv');
const Pace = require('../js/pace');

const root = path.resolve(__dirname, '..');
const sandbox = vm.createContext({ window: {} });
for (const file of ['companies', 'value', 'pace', 'trial-changes', 'owners']) vm.runInContext(fs.readFileSync(path.join(root, 'data', file + '.js'), 'utf8'), sandbox);
const { companies, pace, trialChanges, owners, value } = sandbox.window.BT;
const company = (t) => companies.find((c) => c.ticker === t);
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, (what || '') + ' ' + a + ' vs ' + b);

test('the three data files match their sources', async () => {
  const { buildPace, buildTrialChanges, buildOwners } = await import('../scripts/build-checks.mjs');
  const src = path.join(root, 'data/src');
  assert.equal(buildPace(src), fs.readFileSync(path.join(root, 'data/pace.js'), 'utf8'));
  assert.equal(buildTrialChanges(src), fs.readFileSync(path.join(root, 'data/trial-changes.js'), 'utf8'));
  assert.equal(buildOwners(src), fs.readFileSync(path.join(root, 'data/owners.js'), 'utf8'));
});

test('the page loads and publishes the three views', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), site = fs.readFileSync(path.join(root, 'scripts/build-site.mjs'), 'utf8');
  for (const f of ['css/checks.css', 'data/pace.js', 'data/trial-changes.js', 'data/owners.js', 'js/pace.js', 'js/pace-view.js', 'js/trial-changes-view.js', 'js/owners-view.js']) {
    assert.ok(html.includes('"' + f), 'index.html loads ' + f);
    assert.ok(site.includes("'" + f + "'"), 'build-site publishes ' + f);
  }
  // These views moved from the main tab bar into the Research directory.
  const hub = { window: {} }, links = [];
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js/research-view.js'), 'utf8'), hub);
  hub.window.createResearchView({
    data: { opportunities: { reviews: [], entries: [] } }, companies: [], mount() {},
    h(tag, attrs) { if (tag === 'a') links.push(attrs.href); return {}; }
  })();
  for (const tab of ['pace', 'trial-changes', 'owners']) assert.ok(links.includes('#/' + tab), 'Research links to ' + tab);
  assert.ok(html.indexOf('js/pace.js') > html.indexOf('js/rnpv.js') && html.indexOf('js/app.js') > html.indexOf('js/owners-view.js'), 'script order');
});

// ---------- sales pace ----------
test('trend: yearly rate, growth on a year before and dollars added per quarter', () => {
  const t = Pace.trend([['2025Q3', 10], ['2025Q4', 12], ['2026Q1', 14], ['2026Q2', 16], ['2026Q3', 20]]);
  assert.equal(t.period, '2026Q3');
  assert.equal(t.runRate, 80);
  near(t.yoyPct, 100, 1e-9);
  assert.equal(t.avgAdd, 2.5);
  assert.equal(t.addSpan, 4);
  assert.equal(t.fourQuarters, 62);
  const launch = Pace.trend([['2026Q2', 0], ['2026Q3', 10.3]]);
  assert.equal(launch.avgAdd, null, 'one quarter of sales is not a trend');
  assert.equal(launch.yoyPct, null);
  assert.equal(Pace.trend([]), null);
});

test('reach: the quarter when the trend gets to a yearly level', () => {
  const t = Pace.trend([['2025Q3', 10], ['2025Q4', 12], ['2026Q1', 14], ['2026Q2', 16], ['2026Q3', 20]]);
  assert.deepEqual(Pace.reach(t, 80), { quarters: 0, period: '2026Q3' });
  assert.deepEqual(Pace.reach(t, 100), { quarters: 2, period: '2027Q1' });     // 25 a quarter needed, 2.5 added each quarter
  assert.deepEqual(Pace.reach(t, 1e6), { quarters: null, period: null });       // further off than 20 years
  const falling = Pace.trend([['2025Q3', 30], ['2025Q4', 28], ['2026Q1', 26], ['2026Q2', 24], ['2026Q3', 22]]);
  assert.deepEqual(Pace.reach(falling, 100), { quarters: null, period: null });
  assert.equal(Pace.addQuarters('2026Q3', 5), '2027Q4');
  assert.equal(Pace.addQuarters('2026Q4', 1), '2027Q1');
  assert.equal(Pace.periodYear('2027Q4'), 2028);
});

test('need: every sales pace company solves to its share price', () => {
  assert.ok(pace.companies.length >= 9);
  for (const pc of pace.companies) {
    const c = company(pc.ticker), n = Pace.need(c, {}, pc.fixedCosts);
    assert.ok(n, pc.ticker);
    // The value rises with sales, except where the model has a drug's sales settling below today's (a one-time treatment working
    // through its existing patients, as Precigen's record has had Papzimeos since 22 Dec 2026): then no share is solved.
    if (n.status === 'no-rise') assert.ok(n.lines.some((m) => m.modelPeak < m.now), pc.ticker + ': the value falls along the path only where a modelled peak is below today\'s sales');
    else assert.ok(n.full > n.flat, pc.ticker + ': value rises with sales');
    assert.ok(['covered', 'needs-growth', 'above-model', 'beyond', 'no-rise'].includes(n.status), pc.ticker + ' ' + n.status);
    assert.equal(n.basis, pc.fixedCosts ? 'fixed' : 'spending', pc.ticker + ': costs are counted');
    if (n.status === 'needs-growth') {
      assert.ok(n.share > 0 && n.share <= 1, pc.ticker);
      near(Pace.valueAt(c, {}, n.share, pc.fixedCosts), n.price, 0.005, pc.ticker + ' value at the solved share');
    }
    for (const l of pc.lines) {
      const m = n.lines.find((x) => x.id === l.assetId);
      assert.ok(m, pc.ticker + ' ' + l.assetId + ' is a marketed line of the record');
      if (n.status === 'needs-growth') assert.ok(m.needed >= Math.min(m.now, m.modelPeak) - 1e-9 && m.needed <= Math.max(m.now, m.modelPeak) + 1e-9, pc.ticker + ' ' + l.assetId);
      // "today's sales" in the record is the latest reported quarter times four
      near(Pace.trend(l.quarters).runRate, m.now, Math.max(0.5, 0.01 * m.now), pc.ticker + ' ' + l.assetId + ' run-rate');
    }
    assert.equal(n.lines.length, pc.lines.length, pc.ticker + ': every marketed line has reported sales');
  }
});

test('need: at the model\'s sales the value is the tracker\'s own value after costs', () => {
  for (const pc of pace.companies) {
    const c = company(pc.ticker), n = Pace.need(c, {}, pc.fixedCosts), v = RNPV.valueCompany(c, {});
    near(n.model, v.perShare, 1e-9, pc.ticker + ' model value');
    if (!pc.fixedCosts) { near(n.full, v.afterCosts.perShare, 1e-6, pc.ticker); assert.equal(n.moved, false); continue; }
    const f = pc.fixedCosts;
    // On today's model the fixed figures come off the equity value and the new shares join the count.
    near(n.full, (v.equityValue - f.offUSDm + f.raiseUSDm) / (c.market.sharesDilutedM + f.newSharesM), 1e-6, pc.ticker + ' on today\'s model');
    assert.equal(n.moved, Math.abs(v.perShare - f.modelPerShare) >= Pace.MOVED, pc.ticker + ' moved');
    // A hand-built value after costs cannot be re-priced and keeps its date. The cost figures are the record's own, so on the
    // model value and share count they were worked from they must rebuild its headline. Today's model is left out of this on
    // purpose: the nightly update moves it and the headline stays.
    // Fixed figures are only for a record with no spending estimate of its own (Syndax, Vera and ARS had them until their full
    // reviews of 22 Dec 2026 gave each record one, and Ardelyx until its full review of 25 Dec 2026; no record has them now).
    assert.ok(!c.spending, pc.ticker + ': a record with a spending estimate uses it, not fixed cost figures');
    near(Pace.fixedAt(f), c.gapCase.valueAfterCosts, 0.06, pc.ticker);
  }
});

test('need: a model that has moved since the fixed cost figures were worked out is flagged, and no figure changes', () => {
  // No record has carried fixed cost figures since Ardelyx's full review of 25 Dec 2026, so a set is made up here.
  const c = company('ZVRA'), v = RNPV.valueCompany(c, {}), now = v.perShare;
  const made = { offUSDm: 0.1 * v.equityValue, raiseUSDm: 0, newSharesM: 0, sharesM: c.market.sharesDilutedM, date: '2026-12-25', basis: 'Made up for this test.' };
  const at = (modelPerShare) => Pace.need(c, {}, Object.assign({}, made, { modelPerShare }));
  assert.equal(at(now).moved, false);
  assert.equal(at(now - 0.04).moved, false);   // under five cents a share is rounding
  assert.equal(at(now - 0.2).moved, true);
  assert.equal(at(now + 0.2).moved, true);
  assert.equal(at(now + 0.2).full, at(now).full);
  assert.equal(at(now + 0.2).share, at(now).share);
  assert.equal(Pace.need(company('ZVRA'), {}, null).moved, false);   // costs from the engine have no date to move from
});

test('the build refuses fixed cost figures that do not say what they were worked from', async () => {
  const { buildPace } = await import('../scripts/build-checks.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-'));
  fs.mkdirSync(path.join(dir, 'pace'));
  fs.symlinkSync(path.join(root, 'data/src/companies'), path.join(dir, 'companies'));
  const d = JSON.parse(fs.readFileSync(path.join(root, 'data/src/pace/pace.json'), 'utf8'));
  const write = () => fs.writeFileSync(path.join(dir, 'pace/pace.json'), JSON.stringify(d));
  write();
  assert.doesNotThrow(() => buildPace(dir));
  // No record carries fixed cost figures now, so the first company is given a made-up set: whole, and then without what it was worked from.
  const first = d.companies[0], made = { offUSDm: 100, raiseUSDm: 0, newSharesM: 0, modelPerShare: 10, sharesM: 50, date: '2026-12-25', basis: 'Made up for this test.' };
  first.fixedCosts = made;
  write();
  assert.doesNotThrow(() => buildPace(dir));
  delete made.modelPerShare;
  write();
  assert.throws(() => buildPace(dir), new RegExp(first.ticker + ': fixedCosts needs modelPerShare and sharesM'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('need: covered, above the model, and a reader\'s own peak', () => {
  const c = company('ZVRA');
  const cheap = Pace.need(Object.assign({}, c, { market: Object.assign({}, c.market, { price: 0.5 }) }), {}, null);
  assert.equal(cheap.status, 'covered');
  assert.equal(cheap.share, 0);
  const dear = Pace.need(Object.assign({}, c, { market: Object.assign({}, c.market, { price: c.market.price * 1.6 }) }), {}, null);
  assert.ok(['above-model', 'beyond'].includes(dear.status), dear.status);
  if (dear.status === 'above-model') assert.ok(dear.share > 1);
  const id = Pace.marketed(c)[0].id, base = Pace.need(c, {}, null);
  const edited = Pace.need(c, { overrides: { [id]: { peakSalesUSDm: base.lines[0].modelPeak * 2 } } }, null);
  assert.equal(edited.lines[0].modelPeak, base.lines[0].modelPeak * 2);
  assert.ok(edited.full > base.full && edited.share < base.share, 'a higher modelled peak needs a smaller share of it');
  near(edited.flat, base.flat, 1e-9, 'today\'s sales do not depend on the peak');
  assert.equal(Pace.need({ assets: [], market: { price: 5 } }, {}, null), null);
});

test('sales pace: a second set of costs is the same sum on other costs', () => {
  // Ardelyx carried a second cost case until its full review of 25 Dec 2026 and no company carries one now, so two sets are
  // made up here, at a share price half way between the value at today's sales and the value at the model's sales.
  const c0 = company('ZVRA'), v = RNPV.valueCompany(c0, {});
  const made = (part) => ({ offUSDm: part * v.equityValue, raiseUSDm: 0, newSharesM: 0, modelPerShare: v.perShare, sharesM: c0.market.sharesDilutedM, date: '2026-12-25', basis: 'Made up for this test.' });
  const span = Pace.need(c0, {}, made(0.1));
  const c = Object.assign({}, c0, { market: Object.assign({}, c0.market, { price: (span.flat + span.full) / 2 }) });
  const main = Pace.need(c, {}, made(0.1)), alt = Pace.need(c, {}, made(0.05));
  assert.equal(main.status, 'needs-growth');
  assert.ok(alt.full > main.full && alt.share < main.share);
  // A company that does carry a second case in the data is held to the same.
  for (const pc of pace.companies.filter((x) => x.alt)) {
    const k = company(pc.ticker), m = Pace.need(k, {}, pc.fixedCosts), a = Pace.need(k, {}, pc.alt.fixedCosts);
    assert.ok(pc.alt.fixedCosts.offUSDm < pc.fixedCosts.offUSDm && a.full > m.full && a.share < m.share, pc.ticker);
  }
});

// ---------- trial record watch ----------
test('registry watch: what counts as a change', async () => {
  const W = await import('../scripts/registry-watch.mjs');
  const rec = (n, over) => Object.assign({ n, t: 'Trial ' + n, s: 'RECRUITING', ph: 'PHASE2', sp: 'Acme Bio', co: [], cond: ['x'], dr: ['drug'], pcd: '2027-06-30', pcdT: 'ESTIMATED', fp: '2025-01-01', en: 200, enT: 'ESTIMATED', po: ['A @ week 24'], poh: 'aaaaaaaaaa' }, over);
  const before = [rec('NCT00000001'), rec('NCT00000002'), rec('NCT00000003'), rec('NCT00000004'), rec('NCT00000005'), rec('NCT00000006'), rec('NCT00000007'), rec('NCT00000008')];
  const base = new Map(before.map((r) => [r.n, W.snapLine(r)]));
  const active = new Map([
    rec('NCT00000001'),                                                              // nothing changed
    rec('NCT00000002', { s: 'ACTIVE_NOT_RECRUITING', en: 210 }),                      // status; a 5% move in the target is not listed
    rec('NCT00000003', { en: 120, enT: 'ACTUAL' }),                                   // target down 40%
    rec('NCT00000004', { pcd: '2028-01-31' }),                                        // 215 days later
    rec('NCT00000005', { pcd: '2027-07-31' }),                                        // 31 days later: not listed
    rec('NCT00000006', { pcd: '2027-05-10', pcdT: 'ACTUAL' }),                        // reached
    rec('NCT00000007', { po: ['B @ week 52'], poh: 'bbbbbbbbbb', co: ['Big Pharma'] }),   // endpoint and collaborator
    rec('NCT00000009', { fp: '2026-12-10' }),                                         // registered since the last copy
    rec('NCT00000010', { fp: '2020-01-01' })                                          // older trial that came into scope
  ].map((r) => [r.n, r]));
  const closed = new Map([[ 'NCT00000008', rec('NCT00000008', { s: 'TERMINATED', why: 'Sponsor decision' }) ]]);
  const { events, unchanged } = W.compare(base, active, closed, '2026-12-09', (r) => (r.sp === 'Acme Bio' ? { ticker: 'ACME', coverage: 'full record', as: 'sponsor' } : null));
  const kinds = (n) => events.filter((e) => e.nct === n).map((e) => e.kind);
  assert.equal(unchanged, 2, 'the untouched trial and the one whose date moved a month');
  assert.deepEqual(kinds('NCT00000001'), []);
  assert.deepEqual(kinds('NCT00000002'), ['status']);
  assert.deepEqual(kinds('NCT00000003'), ['patient target']);
  assert.equal(events.find((e) => e.nct === 'NCT00000003').pct, -40);
  assert.deepEqual(kinds('NCT00000004'), ['primary completion later']);
  assert.equal(events.find((e) => e.nct === 'NCT00000004').days, 215);
  assert.deepEqual(kinds('NCT00000005'), []);
  assert.deepEqual(kinds('NCT00000006'), ['primary completion reached']);
  assert.deepEqual(kinds('NCT00000007'), ['primary endpoint', 'collaborators']);
  assert.deepEqual(kinds('NCT00000008'), ['left the active list']);
  assert.equal(events.find((e) => e.nct === 'NCT00000008').why, 'Sponsor decision');
  assert.deepEqual(kinds('NCT00000009'), ['new trial']);
  assert.deepEqual(kinds('NCT00000010'), ['joined the active list']);
  assert.ok(events.every((e) => e.tag && e.tag.ticker === 'ACME' && e.late === true));

  // the kept copy survives a round trip through its file
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'watch-')), 'snapshot.jsonl');
  fs.writeFileSync(file, W.snapshotText('2026-12-13', [...active.values()]));
  const back = W.readSnapshot(file);
  assert.equal(back.day, '2026-12-13');
  assert.equal(back.trials.size, active.size);
  assert.deepEqual(W.compare(back.trials, active, new Map(), '2026-12-13', null).events, [], 'a copy compared with itself shows nothing');

  const c = W.compact({ protocolSection: { identificationModule: { nctId: 'NCT00000011', briefTitle: 'T' }, statusModule: { overallStatus: 'RECRUITING', primaryCompletionDateStruct: { date: '2027-01', type: 'ESTIMATED' } },
    designModule: { phases: ['PHASE2', 'PHASE3'], enrollmentInfo: { count: 50, type: 'ESTIMATED' } }, sponsorCollaboratorsModule: { leadSponsor: { name: 'Acme Bio' } },
    outcomesModule: { primaryOutcomes: [{ measure: ' Response  rate ', timeFrame: 'Week 24' }] } } });
  assert.equal(c.ph, 'PHASE2/PHASE3');
  assert.deepEqual(c.po, ['Response rate @ Week 24']);
  assert.match(c.poh, /^[0-9a-f]{10}$/);
});

test('the kept registry copy and the published list agree', async () => {
  const W = await import('../scripts/registry-watch.mjs');
  const snap = W.readSnapshot(path.join(root, 'data/src/registry-watch/snapshot.jsonl'));
  assert.equal(snap.day, trialChanges.today, 'the copy is the one the list was made against');
  assert.equal(snap.trials.size, trialChanges.activeToday);
  assert.ok(snap.trials.size > 5000);
  const known = new Set(companies.map((c) => c.ticker).concat(value.firstPass.map((r) => r.ticker)));
  for (const n of trialChanges.notes) {
    assert.ok(known.has(n.ticker), n.nct + ': ' + n.ticker + ' is a company the tracker covers');
    assert.ok(trialChanges.events.some((e) => e.nct === n.nct && e.kind === n.kind && e.ticker === n.ticker), n.nct + ' has its change in the list');
  }
  assert.ok(trialChanges.events.filter((e) => e.ticker).every((e) => trialChanges.notes.some((n) => n.nct === e.nct)), 'every change at a covered company was read');
  assert.ok(trialChanges.events.every((e) => e.what), 'every change says what the record shows');
});

test('trial changes: plain wording of an event', async () => {
  const { describe, phaseText } = await import('../scripts/build-checks.mjs');
  assert.equal(phaseText('PHASE2/PHASE3'), 'Phase 2/3');
  assert.equal(phaseText('EARLY_PHASE1'), 'Early Phase 1');
  assert.equal(describe({ kind: 'status', from: 'RECRUITING', to: 'ACTIVE_NOT_RECRUITING' }), 'Recruiting → Active, not recruiting');
  assert.equal(describe({ kind: 'patient target', from: 248, to: 74, pct: -70, type: 'ACTUAL' }), '248 → 74 patients (-70%), final count');
  assert.equal(describe({ kind: 'primary completion later', from: '2026-12', to: '2029-08', days: 974 }), '2026-12 → 2029-08 (974 days later)');
  assert.equal(describe({ kind: 'left the active list', to: 'TERMINATED', why: 'Business decision' }), 'Terminated: Business decision');
});

// ---------- owners ----------
test('owners: insiders are shown by role, never by name', async () => {
  const { roleOnly } = await import('../scripts/build-checks.mjs');
  for (const ok of ['director', 'chief executive (also director)', 'president and chief operating officer', 'director and 10% holder (a fund, RA Capital)', 'director or 10% holder']) assert.ok(roleOnly(ok), ok);
  for (const bad of ['Jane Doe, director', 'director (Jane Doe)', 'J. Doe']) assert.ok(!roleOnly(bad), bad);
  const text = JSON.stringify(owners.insiders);
  assert.ok(!/reportingOwner|ownerName|"name":\s*"[A-Z][a-z]+ [A-Z]\.? ?[A-Z][a-z]+"\s*,\s*"role"/.test(text));
  for (const c of owners.insiders.companies) for (const p of c.purchases) {
    assert.ok(roleOnly(p.role), c.ticker + ' ' + p.role);
    assert.ok(p.date >= owners.insiders.from && p.date <= owners.insiders.to, c.ticker + ' ' + p.date);
    near(p.shares * p.priceUSD, p.valueUSD, Math.max(600, 0.03 * p.valueUSD), c.ticker + ' ' + p.date + ' shares times price');
  }
});

test('owners: fund rows are share positions at known funds', () => {
  const keys = new Set(owners.funds.funds.map((f) => f.key));
  assert.equal(keys.size, 12);
  let rows = 0;
  for (const h of owners.funds.holdings) for (const r of h.rows) {
    rows++;
    assert.ok(keys.has(r[0]), h.ticker);
    if (r[3] === 'sold out') assert.equal(r[2], 0, h.ticker + ' sold out means no shares left');
    if (r[3] === 'new') assert.ok(r[2] > 0, h.ticker + ' a new position holds shares');
    assert.ok(!/warrant|\bnote\b/i.test(h.issuer), h.issuer);
  }
  assert.ok(rows > 500);
  assert.ok(owners.funds.funds.every((f) => f.source.startsWith('https://www.sec.gov/Archives/edgar/data/')));
});
