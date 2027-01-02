import path from 'node:path';
import fs from 'node:fs';
import O from '../js/opportunities.js';

// The weekly review dates belong to the research, independent of nightly price updates.
// A reviewed quick record explains each input of the line it values. Keep the reasons beside the numbers they explain.
function reviewOf(raw, drug, isISO) {
  if (raw.reviewed == null) return null;
  const text = x => typeof x === 'string' ? x.trim() : '';
  const a = raw.assets.find(x => x.name === drug);
  const basis = {peak:text(a.peakSalesBasis), odds:text(a.posReason), launch:text(a.launchBasis), keeps:text(a.economics),
    cost:text(a.devCostBasis), milestones:text(a.milestonesBasis)};
  const sources = (Array.isArray(raw.sources) ? raw.sources : []).filter(s => /^https?:\/\//i.test(s?.url || ''))
    .map(s => ({label:text(s.name) || s.url, url:s.url}));
  if (!isISO(raw.reviewed) || !text(raw.review?.summary) || !text(raw.priceNote) || !sources.length ||
      ['peak', 'odds', 'launch', 'keeps', 'cost'].some(k => !basis[k]) || (a.milestonesUSDm > 0 && !basis.milestones))
    throw Error('reviewed quick record needs a date, summary, price note, sources and a reason for each input');
  return {date:raw.reviewed, summary:text(raw.review.summary), range:text(raw.review.range), how:text(raw.review.how),
    notConfirmed:text(raw.unverified), price:text(raw.priceNote), basis, sources};
}

export function buildOpportunities({src, listJSON, readJSON, isISO, companyOf, candidates, quickModel, quickRecord, warn, err}) {
  const entries = [], ids = new Set(), lines = new Set();
  const folder = path.join(src, 'opportunities');
  const index = path.join(src, 'opportunity-reviews.json');
  if (!fs.existsSync(folder) && !fs.existsSync(index)) return {entries, reviews:[]};
  const reviews = readJSON(index);
  if (!Array.isArray(reviews)) {
    err('opportunity-reviews', 'expected an array of dated selections');
    return {entries, reviews:[]};
  }
  for (const file of listJSON(folder)) {
    const records = readJSON(file);
    if (!Array.isArray(records)) { err(file, 'expected an array'); continue; }
    for (const r of records) {
      const where = path.basename(file) + ' ' + r?.id;
      try {
        O.validate(r);
        if (ids.has(r.id)) throw Error('duplicate opportunity');
        if (r.until !== null && !isISO(r.until)) throw Error('invalid end of window');
        if (!isISO(r.reviewed)) throw Error('missing or invalid review date');
        const full = companyOf(r.ticker);
        const candidate = candidates.companies.find(c => c.ticker === r.ticker);
        const company = r.company || full?.name || candidate?.name || (r.assetId && r.ticker);
        if (!company) throw Error('unknown company');
        const line = r.ticker + ':' + (r.assetId || r.quickDrug || r.drug + ':' + r.disease);
        if (lines.has(line)) throw Error('duplicate model line');
        let quick = null;
        if (r.quickDrug) {
          // A company outside the Candidates tab can bring a quick record of its own.
          const other = candidate ? null : quickRecord?.(r.ticker);
          if (!candidate && !other) throw Error('no quick record');
          const raw = candidate ? readJSON(path.join(src, 'candidates', 'quick', r.ticker + '.json')) : other.record;
          const model = quickModel(raw, r.ticker, where);
          const co = model?.co;
          const matches = co?.assets.filter(a => a.drug === r.quickDrug);
          if (matches?.length !== 1) throw Error('quick drug must match exactly once');
          co.market.priceDate = candidate ? candidate.priceDate : other.priceDate;
          quick = {company:co, id:matches[0].id, flags:candidate ? candidate.quick.flags : model.row.flags};
          if (other) {
            quick.from = other.from;
            const review = reviewOf(raw, r.quickDrug, isISO);
            if (review) quick.review = review;
          }
          if (full) warn(where, 'now has a full record, review the quick mapping');
        }
        if (r.assetId && !full?.assets.some(a => a.id === r.assetId))
          warn(where, 'asset is no longer in the company model, sensitivity unavailable');
        // One drug can have multiple trials in unrelated indications. Index only reviewed links.
        const registry = r.sources.flatMap(s => s.url.match(/\bNCT\d{8}\b/g) || []);
        entries.push({...r, registry, company, exchange:r.exchange || full?.exchange || candidate?.exchange, quick});
        ids.add(r.id);
        lines.add(line);
      } catch (e) { err(where, e.message); }
    }
  }
  let last = '';
  const featured = new Set();
  for (const review of reviews) {
    const picks = review?.picks;
    if (!isISO(review?.date) || review.date <= last || !Array.isArray(picks) || picks.length > 10 ||
        new Set(picks).size !== picks.length || picks.some(id => !ids.has(id) || featured.has(id))) {
      err('opportunity-reviews', 'expected chronological dates with up to ten distinct new program IDs per review');
      continue;
    }
    picks.forEach(id => featured.add(id));
    last = review.date;
  }
  return {entries, reviews};
}
