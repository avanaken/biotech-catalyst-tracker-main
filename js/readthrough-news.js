/* Evidence from the daily valuation log. Dates refer to the log entry and the
 * direction describes revisions to the source model's odds, never a peer's. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ReadThroughNews = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const oddsFields = new Set(['probability of approval (%)', 'probability of the next catalyst (%)']);
  const modelOnly = /\b(?:no (?:new )?company news|no new (?:clinical )?data|(?:second|independent) review by (?:a|another)|model[- ]only (?:review|revision)|input correction)\b/i;
  const operational = /\b(?:manufacturing[- ]only|facility inspection|vial capping|CRL for CMC|CMC[- ]only|supply shortage|business reasons?|commercial reasons?)\b/i;
  const decision = /\b(?:complete response letter|CRL|clinical hold|refusal to file|cannot be filed|FDA (?:has )?(?:approved|granted|rejected|refused|declined)|(?:received|granted|won) FDA approval)\b/i;
  const evidence = /\b(?:endpoint[s]?|survival|hazard ratio|remission|efficacy|safety|adverse events?|toxicit(?:y|ies)|tolerability|(?:clinical|histologic|objective|tumou?r|complete|partial|F-VASI) response|response rate|ORR|[hrpme]fs|hg-efs|os benefit|cleared (?:the|its) bar|positive[- ]pivotal|trial (?:met|missed|failed|showed)|(?:interim|topline|top-line) (?:data|results)|(?:positive|negative|mixed) (?:trial|phase [1-3]|readout))\b/i;

  function direction(inputs) {
    const moves = new Set();
    for (const i of inputs || []) {
      if (!oddsFields.has(i.field) || !Number.isFinite(i.old) || !Number.isFinite(i.new) || i.new === i.old) continue;
      moves.add(i.new > i.old ? 'positive' : 'negative');
    }
    return moves.size > 1 ? 'mixed' : moves.values().next().value || 'review';
  }

  function safeLink(source) {
    try {
      const u = new URL(source.url);
      return u.protocol === 'https:' && !u.username && !u.password;
    } catch { return false; }
  }

  function events(companies, changes) {
    const present = new Set();
    for (const c of companies || []) for (const a of c.assets || []) {
      if (c.ticker && a.id) present.add(c.ticker + ':' + a.id);
    }

    const out = [], seen = new Set();
    for (const day of changes || []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date) || !Number.isFinite(Date.parse(day.date)) ||
          new Date(day.date).toISOString().slice(0, 10) !== day.date) continue;
      for (const c of day.companies || []) {
        if (modelOnly.test(c.why || '')) continue;
        for (const a of c.assets || []) {
          const key = c.ticker + ':' + a.id;
          const token = day.date + ':' + key;
          if (!a.id || a.removed || !present.has(key) || seen.has(token)) continue;

          // Company notes can discuss several programs. Use only the asset
          // rationale, with company sources as a fallback for a single change.
          const text = (a.why || '').trim();
          if (!text || modelOnly.test(text) || operational.test(text)) continue;
          if (!decision.test(text) && !evidence.test(text)) continue;
          const source = (a.sources || []).find(safeLink) ||
            (c.assets.length === 1 && c.sources?.length === 1 && safeLink(c.sources[0]) && c.sources[0]);

          seen.add(token);
          out.push({ key, date:day.date, text, url:source?.url || null,
            label:source?.title || 'Daily changes', direction:direction(a.inputs) });
        }
      }
    }
    return out.sort((a,b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
  }

  return { events };
});
