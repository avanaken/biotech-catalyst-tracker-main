import path from 'node:path';
import fs from 'node:fs';
import O from '../js/opportunities.js';

// The weekly review dates belong to the research, independent of nightly price updates.
export function buildOpportunities({src, listJSON, readJSON, isISO, companyOf, candidates, quickModel, warn, err}) {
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
          if (!candidate) throw Error('no candidate record');
          const raw = readJSON(path.join(src, 'candidates', 'quick', r.ticker + '.json'));
          const co = quickModel(raw, r.ticker, where)?.co;
          const matches = co?.assets.filter(a => a.drug === r.quickDrug);
          if (matches?.length !== 1) throw Error('quick drug must match exactly once');
          co.market.priceDate = candidate.priceDate;
          quick = {company:co, id:matches[0].id, flags:candidate.quick.flags};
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
