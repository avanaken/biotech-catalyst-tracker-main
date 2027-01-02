/* Browser-only watchlist. Keep saved research separate from valuation overrides.
 * Removing a star clears membership, never the notes. Reload before each write
 * so edits on a second tab don't replace unrelated records. */
(function (root) {
  'use strict';
  const key = 'bt.portfolio.v1';

  function createStore(storage, tickers) {
    const covered = new Set(tickers);
    let records = new Map(), persistent = !!storage;
    function read() {
      if (!persistent) return;
      try {
        const raw = JSON.parse(storage.getItem(key) || '{}');
        const next = new Map();
        for (const [ticker, row] of Object.entries(raw)) {
          if (!row || typeof row !== 'object') continue;
          next.set(ticker, {
            status: ['holding', 'watching'].includes(row.status) ? row.status : '',
            notes: typeof row.notes === 'string' ? row.notes : '',
            thesis: typeof row.thesis === 'string' ? row.thesis : ''
          });
        }
        records = next;
      } catch (_) { persistent = false; }
    }
    read();
    const record = t => ({ status: '', notes: '', thesis: '', ...records.get(t) });
    const has = t => covered.has(t) && !!records.get(t)?.status;
    function save(t, patch) {
      if (!covered.has(t)) throw new Error('Unknown company');
      read();
      const row = record(t);
      if (['holding', 'watching', ''].includes(patch.status)) row.status = patch.status;
      for (const field of ['notes', 'thesis']) {
        if (typeof patch[field] === 'string') row[field] = patch[field];
      }
      if (row.status || row.notes || row.thesis) records.set(t, row);
      else records.delete(t);
      if (persistent) {
        try { storage.setItem(key, JSON.stringify(Object.fromEntries(records))); }
        catch (_) { persistent = false; }
      }
    }
    return { read, save, record, has, size: () => [...covered].filter(has).length,
      persistent: () => persistent };
  }

  // Nulls are always last, even on descending sorts. Use ticker to break ties.
  function sortRows(rows, get, direction) {
    return rows.sort((a, b) => {
      const x = get(a), y = get(b);
      const cmp = x == null || y == null ? Number(x == null) - Number(y == null)
        : direction * (x < y ? -1 : x > y ? 1 : 0);
      return cmp || a.c.ticker.localeCompare(b.c.ticker);
    });
  }
  function recentChanges(log, include) {
    return [...log].sort((a, b) => b.date.localeCompare(a.date))
      .flatMap(day => (day.companies || []).filter(r => include(r.ticker))
        .map(row => ({ ...row, date: day.date })));
  }
  function mainSection(tab) {
    if (tab === 'watchlist') return 'watchlist';
    if (['changes', 'all-changes', 'trial-changes'].includes(tab)) return 'changes';
    if (['companies','independent','conviction','mispricing','value','price-check','predictions'].includes(tab)) return 'companies';
    return 'research';
  }

  const api = { key, createStore, sortRows, recentChanges, mainSection };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TrackerPortfolio = api;
})(typeof window !== 'undefined' ? window : null);
