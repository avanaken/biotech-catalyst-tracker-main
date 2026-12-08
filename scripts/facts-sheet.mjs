// Writes one facts sheet per company that has a valueCase: the figures the page computes from the record, so the
// numbers quoted in the write-up (valueCase, whyOnList, longTermAssets.reason) can be checked against them.
// Run after build-data.mjs:  node scripts/facts-sheet.mjs <out dir> [TICKER ...]
// It also prints three mechanical checks: a closesGap date already past, and a read that sits oddly with the gap.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [OUT, ...only] = process.argv.slice(2);
if (!OUT) { console.error('usage: node scripts/facts-sheet.mjs <out dir> [TICKER ...]'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const sb = { window: {}, console }; vm.createContext(sb);
for (const f of ['js/rnpv.js', 'data/meta.js', 'data/companies.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sb);
const R = sb.window.RNPV || sb.RNPV;
const BT = sb.window.BT;
const today = new Date().toISOString().slice(0, 10);

const m0 = (x) => x == null || isNaN(x) ? 'n/a' : (Math.abs(x) >= 100 ? Math.round(x).toLocaleString('en-US') : (Math.round(x * 10) / 10).toString());
const d2 = (x) => x == null || isNaN(x) ? 'n/a' : x.toFixed(2);
const pc = (x) => x == null || isNaN(x) ? 'n/a' : (x >= 0 ? '+' : '') + Math.round(x * 100) + '%';
const done = [], notes = [];

for (const c of BT.companies) {
  if (!c.valueCase || (only.length && !only.includes(c.ticker))) continue;
  const v = R.valueCompany(c), m = c.market || {};
  const sh = m.sharesDilutedM || m.sharesBasicM, price = m.price;
  const capBasic = m.marketCapUSDm, capDiluted = price * sh;
  const L = [];
  L.push('# ' + c.name + ' (' + c.ticker + '): facts sheet');
  L.push('The figures the page computes live from the record and shows beside the write-up.');
  L.push('');
  L.push('Price: $' + price + ' (close of ' + (m.priceDate || BT.meta.asOf || 'the snapshot') + ')');
  L.push('Shares: diluted ' + m0(m.sharesDilutedM) + 'M (the model value per share divides by this), basic ' + m0(m.sharesBasicM) + 'M');
  L.push('Market cap: $' + m0(capBasic) + 'M on basic shares. This is the market cap the page shows and uses. On the diluted count it would be $' + m0(capDiluted) + 'M.');
  L.push('Cash $' + m0(m.cashUSDm) + 'M, debt $' + m0(m.debtUSDm) + 'M, cash less debt $' + m0(v.netCash) + 'M = ' + Math.round(v.netCash / capBasic * 100) + '% of the market cap = $' + d2(v.netCash / (m.sharesBasicM || sh)) + ' per basic share ($' + d2(v.netCash / sh) + ' per diluted share)' + (v.otherAssets ? '; other assets $' + m0(v.otherAssets) + 'M' : ''));
  L.push('What the market pays for the pipeline, as the page states it (market cap on basic shares, less cash, plus debt' + (v.otherAssets ? ', less other assets' : '') + '): $' + m0(v.impliedByMarket) + 'M. Enterprise value before other assets: $' + m0(capBasic - v.netCash) + 'M. A write-up may quote either; on the diluted count the first figure would be $' + m0(capDiluted - v.netCash - v.otherAssets) + 'M.');
  if (m.quarterlyOpexUSDm) L.push('Operating expenses: $' + m0(m.quarterlyOpexUSDm) + 'M a quarter = $' + m0(m.quarterlyOpexUSDm * 4) + 'M a year = $' + d2(m.quarterlyOpexUSDm * 4 / sh) + ' per diluted share a year (the model charges none of this except each drug\'s own development cost)');
  L.push('');
  L.push('MODEL VALUE (discount rate ' + (v.discountRate * 100).toFixed(1) + '%): equity $' + m0(v.equityValue) + 'M = $' + d2(v.perShare) + ' per diluted share; gap to the price ' + pc(v.upside) + ' (the model value is ' + (v.upside >= 0 ? 'above' : 'below') + ' the price; equivalently the price is ' + Math.abs(Math.round((price / v.perShare - 1) * 100)) + '% ' + (price >= v.perShare ? 'above' : 'below') + ' the model value)');
  L.push('Sum of the drugs\' risk-adjusted values: $' + m0(v.pipelineRNPV) + 'M = $' + d2(v.pipelineRNPV / sh) + ' per diluted share.');
  L.push('');
  L.push('Drugs (risk-adjusted value | per diluted share | share of the positive drug value | stage | peak sales | chance of approval | launch | loss of exclusivity | share of sales kept | sales now):');
  for (const a of c.assets || []) {
    const x = v.byId[a.id] || {}, pos = a.pos || {}, econ = a.econ || {};
    L.push('- ' + a.drug + (a.brand ? ' (' + a.brand + ')' : '') + ' [' + a.id + '], ' + String(a.indication || '').slice(0, 80) + ': $' + m0(x.rNPV) + 'M | $' + d2(x.perShare) + ' | ' + Math.round((x.shareOfPipeline || 0) * 100) + '% | ' + a.stage + ' | $' + m0(a.peakSalesUSDm) + 'M | ' + (pos.approvalPct != null ? pos.approvalPct + '%' : 'n/a') + ' | ' + (a.launchYear != null ? a.launchYear : 'n/a') + ' | ' + (a.loeYear != null ? a.loeYear : 'n/a') + ' | ' + (econ.netMarginPct != null ? econ.netMarginPct + '%' : 'n/a') + ' | ' + (a.currentAnnualSalesUSDm ? '$' + m0(a.currentAnnualSalesUSDm) + 'M' : 'none'));
  }
  L.push('');
  L.push('Read on the price now: "' + c.valueCase.verdict + '"' + (c.longTermAssets ? '; asset grade "' + c.longTermAssets.grade + '" (exclusivity through ' + (c.longTermAssets.exclusivityThrough || 'not stated') + ')' : ''));
  fs.writeFileSync(path.join(OUT, c.ticker + '.md'), L.join('\n') + '\n');
  done.push(c.ticker);

  (c.valueCase.closesGap || []).forEach((g, i) => { if (g.date && String(g.date) < today) notes.push(c.ticker + ' closesGap[' + i + '] is dated ' + g.date + ', before today: ' + String(g.event).slice(0, 70)); });
  const vd = c.valueCase.verdict, up = v.upside;
  if (vd === 'Not cheap on closer look' && up > 0.10) notes.push(c.ticker + ' reads "Not cheap on closer look" at ' + pc(up) + ': its verdictReason should say, with a number, where the value goes');
  if (vd !== 'Not cheap on closer look' && up < 0.10) notes.push(c.ticker + ' reads "' + vd + '" at ' + pc(up));
}
console.log('Wrote ' + done.length + ' facts sheets to ' + OUT);
if (notes.length) { console.log('To look at (' + notes.length + '):'); notes.forEach((n) => console.log('  ' + n)); }
