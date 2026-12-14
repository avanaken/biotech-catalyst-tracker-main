// Calendar dates are New York days. The same day's disclosure could precede a capture.
// An approval forecast concerns the eventual fate of the drug in this indication.
// An event forecast concerns just the named catalyst, against the written criterion.
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Forecast = factory();
})(typeof self === 'undefined' ? this : self, function() {
  'use strict';
  const day = date => new Intl.DateTimeFormat('sv-SE', {timeZone:'America/New_York'}).format(date || new Date());
  const validDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
  const probability = n => Number.isFinite(n) && n >= 0 && n <= 100;
  const text = v => typeof v === 'string' && v.trim().length > 0;
  function link(v) {
    try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password; }
    catch { return false; }
  }
  function forecasts(data, kind, today) {
    if (!['approval','event'].includes(kind)) throw Error('Choose approval or event.');
    const result = [];
    for (const {date,capturedAt,rows} of data.snapshots) {
      if (date > today) continue;
      for (const r of rows) {
        const approval = kind === 'approval';
        const key = approval ? r.ticker + '/' + r.assetId : r.eventId;
        const pct = approval ? r.approval : r.next;
        const eligible = !!key && probability(pct) && (approval || (r.eligible && date < r.start));
        const note = approval ? (eligible ? '' : 'Missing approval estimate.') : r.note;
        result.push({...r,date,capturedAt,key,kind,pct,eligible,note});
      }
    }
    return result.sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt));
  }
  function validate(data, r, today = day(), byKey) {
    if (!r || !['event','approval'].includes(r.kind) || !text(r.key)) return 'Choose a saved forecast.';
    if (!['yes','no','void'].includes(r.outcome)) return 'Choose a result or exclude the forecast.';
    if (!validDate(r.date) || r.date > today) return 'Enter a valid disclosure date no later than today in New York.';
    if (!link(r.source)) return 'Provide the primary source as an HTTPS link.';
    if (!text(r.note)) return 'Explain the evidence for this result.';
    const candidates = byKey ? byKey.get(r.key) || [] : forecasts(data,r.kind,today);
    const prior = candidates.filter(x=>x.key===r.key && x.date<r.date);
    if (!prior.length) return 'The disclosure must follow a saved forecast by at least one calendar day.';
    if (r.outcome !== 'void' && !prior.some(x=>x.eligible)) return 'No eligible forecast preceded this result.';
    return '';
  }

  // Sourced public outcomes are authoritative. A local annotation cannot replace one.
  // The latest eligible observation strictly before disclosure is the only one scored.
  function rows(data, kind, local = [], today = day()) {
    const all = forecasts(data,kind,today), results = new Map(), used = new Set();
    const byKey = new Map();
    for (const r of all) {
      if (!byKey.has(r.key)) byKey.set(r.key,[]);
      byKey.get(r.key).push(r);
    }
    for (const x of [...(data.outcomes || []), ...local]) {
      if (x?.kind === kind && !results.has(x.key) && !validate(data,x,today,byKey)) results.set(x.key,x);
    }
    return all.map(r=>{
      const result = results.get(r.key) || null;
      const before = !result || r.date < result.date;
      const counted = !!(result && result.outcome !== 'void' && r.eligible && before && !used.has(r.key));
      if (counted) used.add(r.key);
      return {...r,eligible:r.eligible && before,
        note:before ? r.note : 'Recorded on or after disclosure. Excluded from accuracy.',
        result,counted};
    });
  }
  function summarize(xs) {
    const n = xs.length;
    if (!n) return {n,brier:null,mean:null,observed:null,bias:null};
    let total = 0, yes = 0, loss = 0;
    for (const x of xs) {
      const y = x.result.outcome === 'yes' ? 1 : 0;
      total += x.pct;
      yes += y;
      loss += (x.pct / 100 - y) ** 2;
    }
    return {n,brier:loss/n,mean:total/n,observed:yes*100/n,bias:(total-yes*100)/n};
  }
  function stats(rows) {
    const unique = new Map();
    for (const x of rows) if (x.counted && x.eligible && probability(x.pct) &&
        ['yes','no'].includes(x.result?.outcome) && x.date < x.result.date) {
      if (!unique.has(x.key) || unique.get(x.key).capturedAt < x.capturedAt) unique.set(x.key,x);
    }
    const xs = [...unique.values()];
    if (new Set(xs.map(x=>x.kind)).size > 1) throw Error('Score each forecast horizon separately.');
    const bins = [0,20,40,60,80].map(lo=>({lo,hi:lo+20,
      ...summarize(xs.filter(x=>x.pct>=lo && (lo===80 || x.pct<lo+20)))}));
    return {...summarize(xs),bins};
  }
  // Quoted return is not an event outcome or a measure of probability accuracy.
  function movement(row, price, priceDate) {
    return Number.isFinite(price) && price>=0 && row.price>0 && validDate(priceDate) &&
      priceDate > row.date && priceDate > row.priceDate ? 100*(price/row.price-1) : null;
  }
  // Use a fixed cohort. No forward fill from before the comparison window,
  // no indefinite substitution of a later quote for a missing security.
  function comparisons(data,date,horizon=90,today=day()){
    const history=data.valuations||[],start=history.find(s=>s.date===date);
    if(!start||![30,90,365].includes(horizon))return [];
    const plus=n=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
    const target=plus(horizon),last=plus(horizon+7);
    const later=history.filter(s=>s.date>=target&&s.date<=today);
    return Object.entries(start.values).map(([t,[priceDate,price,before,after,bear,base,bull]])=>{
      let close=null,end=null;
      for(const s of later){
        const pair=s.values[t];
        if(pair&&pair[0]>=target&&pair[0]<=last&&pair[1]>0&&(!end||pair[0]<end)){
          end=pair[0];close=pair[1];
        }
      }
      return {t,priceDate,price,before,after,bear,base,bull,target,close,end,
        status:end?'Observed':today>last?'Missing':'Pending'};
    });
  }
  return {day,validDate,probability,link,rows,validate,stats,movement,comparisons};
});
