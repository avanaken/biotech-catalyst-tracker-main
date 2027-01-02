// Owners tab (#/owners): open-market purchases by company insiders, and what twelve specialist funds held, set beside the tracker's values.
window.createOwnersView = function (ui) {
  'use strict';
  const { h, mount, fmtM, fmtPrice, fmtDate, withLive, valuationOf, companies } = ui;
  const d = ui.data || {}, quick = ui.quick || [], cands = ui.candidates || [];
  const ins = d.insiders || { companies: [] }, fu = d.funds || { funds: [], holdings: [] };
  const state = { show: 'bought' };
  const num = (x) => typeof x === 'number' && isFinite(x);
  const th = (text, cls) => h('th', { class: cls || null, text });
  const td = (cls, ...xs) => h('td', { class: cls || null }, xs);
  const table = (head, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, head)), h('tbody', null, rows)));
  const usd = (x) => '$' + Math.round(x).toLocaleString('en-US');
  const MIN_MOVE = 5;   // a holding that moved by less than this many percent counts as unchanged

  // What the tracker has on a ticker: a full record (valued live), a quick record, or nothing.
  const memo = {};
  function tracked(ticker) {
    if (ticker in memo) return memo[ticker];
    let out = null;
    const c = companies.find((x) => x.ticker === ticker);
    if (c) {
      const v = valuationOf(c), ac = v.afterCosts;
      out = { name: c.name, price: withLive(c).market.price, value: ac && num(ac.perShare) ? ac.perShare : v.perShare, label: ac && num(ac.perShare) ? 'after costs' : 'model value', href: '#/company/' + encodeURIComponent(ticker) };
    } else {
      const q = quick.find((x) => x.ticker === ticker), k = q ? null : cands.find((x) => x.ticker === ticker);
      if (q) out = { name: q.name, price: q.price, value: q.perShare, label: 'quick value', href: '#/value' };
      else if (k) out = { name: k.name, price: k.price, value: k.perShare, label: 'quick value', href: '#/candidates' };
    }
    return (memo[ticker] = out);
  }
  const gap = (t) => (t && num(t.value) && t.price > 0 ? (t.value / t.price - 1) * 100 : null);
  const gapText = (g) => (g == null ? '–' : (g >= 0 ? '+' : '−') + Math.abs(Math.round(g)) + '%');
  const nameCell = (ticker, fallback, t) => td(null, h('span', { class: 'tick', text: ticker }), ' ', t ? h('a', { href: t.href, text: t.name }) : fallback);
  const valueCell = (t) => td('num ck-r', t && num(t.value) ? fmtPrice(t.value) : '–', t && num(t.value) ? h('div', { class: 'muted ck-sub', text: t.label }) : null);

  // ----- funds: who bought and who sold, per company -----
  const moveText = (r) => r[0] + ' ' + (r[3] === 'new' ? 'new' : r[3] === 'sold out' ? 'out' : (r[4] > 0 ? '+' : '−') + Math.abs(Math.round(r[4])) + '%');
  const holdings = (fu.holdings || []).map((x) => {
    const bought = x.rows.filter((r) => r[3] === 'new' || (r[3] === 'added' && r[4] >= MIN_MOVE));
    const sold = x.rows.filter((r) => r[3] === 'sold out' || (r[3] === 'cut' && r[4] <= -MIN_MOVE));
    return { ticker: x.ticker, issuer: x.issuer, bought, sold, holders: x.rows.filter((r) => r[2] > 0).length, fresh: x.rows.filter((r) => r[3] === 'new').length,
      value: x.rows.reduce((s, r) => s + r[1], 0) };
  });
  const insiderOf = {};
  (ins.companies || []).forEach((c) => { insiderOf[c.ticker] = c; });
  const total = (c) => c.purchases.reduce((s, p) => s + p.valueUSD, 0);

  function insiderBlock(c) {
    const t = tracked(c.ticker), sum = total(c), g = gap(t);
    return h('div', { class: 'ck-note' },
      h('div', { class: 'ck-note-head' }, h('span', { class: 'tick', text: c.ticker }), ' ', t ? h('a', { href: t.href, text: t.name }) : c.name, ' · ', c.purchases.length + (c.purchases.length === 1 ? ' purchase, ' : ' purchases, ') + usd(sum)),
      t ? h('p', { class: 'ck-facts' }, 'Price ', h('span', { class: 'num', text: fmtPrice(t.price) }), num(t.value) ? [' · the tracker\'s value ', h('span', { class: 'num', text: fmtPrice(t.value) }), ' (' + t.label + ', ' + gapText(g) + ' against the price)'] : null) : null,
      c.note ? h('p', { text: c.note }) : null,
      table([th('Date'), th('Who'), th('Shares', 'ck-r'), th('Price paid', 'ck-r'), th('Value', 'ck-r'), th('Held'), th('Filing')], c.purchases.map((p) => h('tr', null,
        td(null, fmtDate(p.date)), td(null, p.role), td('num ck-r', p.shares.toLocaleString('en-US')), td('num ck-r', fmtPrice(p.priceUSD)), td('num ck-r', usd(p.valueUSD)), td(null, p.held || '–'),
        td(null, p.source ? h('a', { href: p.source, target: '_blank', rel: 'noopener', text: p.read ? 'Form 4' : 'Index of filings' }) : '–', p.read ? null : h('div', { class: 'muted ck-sub', text: 'not read in the filing' }))))));
  }

  function fundRows() {
    const rows = holdings.map((x) => ({ x, t: tracked(x.ticker) })).filter((r) => r.t).filter(({ x, t }) =>
      state.show === 'bought' ? x.bought.length > x.sold.length : state.show === 'sold' ? x.sold.length > x.bought.length : state.show === 'below' ? gap(t) > 0 : true);
    rows.sort((a, b) => (b.x.bought.length - b.x.sold.length) - (a.x.bought.length - a.x.sold.length) || b.x.value - a.x.value);
    if (state.show === 'sold') rows.reverse();
    return rows.map(({ x, t }) => h('tr', null, nameCell(x.ticker, x.issuer, t), td('num ck-r', fmtPrice(t.price)), valueCell(t), td('num ck-r', gapText(gap(t))), td('num ck-r', String(x.holders)),
      td(null, x.bought.length ? x.bought.map(moveText).join(', ') : '–'), td(null, x.sold.length ? x.sold.map(moveText).join(', ') : '–'), td('num ck-r', fmtM(x.value))));
  }

  function view() {
    const inTracker = (ins.companies || []).filter((c) => tracked(c.ticker)), outside = (ins.companies || []).filter((c) => !tracked(c.ticker));
    // Where the two meet: a tracked company priced below the tracker's value that insiders bought, or that more funds bought than sold.
    const meet = [];
    const seen = {};
    inTracker.forEach((c) => { seen[c.ticker] = { ticker: c.ticker, t: tracked(c.ticker), insider: c, fund: null }; });
    holdings.forEach((x) => { const t = tracked(x.ticker); if (!t) return; const s = seen[x.ticker] || (seen[x.ticker] = { ticker: x.ticker, t, insider: null, fund: null }); s.fund = x; });
    Object.keys(seen).forEach((k) => { const s = seen[k], g = gap(s.t); if (g > 0 && (s.insider || (s.fund && s.fund.bought.length > s.fund.sold.length))) meet.push(Object.assign({ g }, s)); });
    const rough = (s) => (s.t.label === 'quick value' ? 1 : 0);   // full records first: a quick value is one analyst pass
    meet.sort((a, b) => rough(a) - rough(b) || b.g - a.g);
    const fresh = holdings.filter((x) => !tracked(x.ticker) && x.fresh >= 3).sort((a, b) => b.fresh - a.fresh || b.value - a.value);
    const body = h('tbody', null, fundRows());
    const pick = h('select', { 'aria-label': 'Which companies to show', onchange: () => { state.show = pick.value; body.replaceChildren.apply(body, fundRows()); } }, [
      ['bought', 'Bought by more funds than sold it'], ['sold', 'Sold by more funds than bought it'], ['below', 'Priced below the tracker\'s value'], ['all', 'Every company the funds hold']
    ].map(([value, text]) => h('option', { value, text })));
    pick.value = state.show;
    const root = h('div', { class: 'ck' },
      h('div', { class: 'page-head' }, h('h1', { text: 'Owners' }),
        h('span', { class: 'sub', text: 'insider purchases ' + fmtDate(ins.from) + ' to ' + fmtDate(ins.to) + ' · ' + fu.funds.length + ' specialist funds at ' + fmtDate(fu.asOf) })),
      h('p', { class: 'lede', text: 'Two public records of what informed owners did with their own money: officers and directors buying their company\'s shares in the open market, and what specialist drug-industry funds held at the end of the last quarter. Both are set beside the tracker\'s price and value.' }),
      h('div', { class: 'section' }, h('h2', { text: 'Where the two meet' }),
        h('p', { class: 'lede', text: 'Companies priced below the tracker\'s value that insiders bought, or that more of the funds bought than sold. Companies with a full record come first, then those with only a quick value, each by how far the price is below the value. A list of where to look next, not a recommendation: the fund data is from ' + fmtDate(fu.asOf) + ' and a quick value is rough.' }),
        meet.length ? table([th('Company'), th('Price', 'ck-r'), th('Tracker\'s value', 'ck-r'), th('Against price', 'ck-r'), th('Insiders'), th('Funds')], meet.map((s) => h('tr', null,
          nameCell(s.ticker, s.ticker, s.t), td('num ck-r', fmtPrice(s.t.price)), valueCell(s.t), td('num ck-r', gapText(s.g)),
          td(null, s.insider ? s.insider.purchases.length + (s.insider.purchases.length === 1 ? ' purchase, ' : ' purchases, ') + usd(total(s.insider)) : '–'),
          td(null, s.fund ? [s.fund.bought.length ? 'Bought: ' + s.fund.bought.map(moveText).join(', ') : '', s.fund.sold.length ? 'Sold: ' + s.fund.sold.map(moveText).join(', ') : ''].filter(Boolean).join('. ') || 'Held, little changed' : '–')))) : h('p', { class: 'note', text: 'None today.' })),
      h('div', { class: 'section' }, h('h2', { text: 'Insiders buying in the open market' }),
        inTracker.map(insiderBlock),
        outside.length ? h('details', { class: 'ck-details' }, h('summary', { text: 'Show ' + outside.length + ' companies the tracker does not cover' }), outside.map(insiderBlock)) : null,
        (ins.leftOut || []).length ? h('p', { class: 'note', text: 'Left out: ' + ins.leftOut.map((x) => x.why).join(' ') }) : null,
        h('ul', { class: 'ck-list' }, (ins.limits || []).map((x) => h('li', { text: x })))),
      h('div', { class: 'section' }, h('h2', { text: 'Specialist funds: ' + fmtDate(fu.asOf) + ' against ' + fmtDate(fu.comparedWith) }),
        h('div', { class: 'ck-filter' }, pick),
        h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, [th('Company'), th('Price', 'ck-r'), th('Tracker\'s value', 'ck-r'), th('Against price', 'ck-r'), th('Funds holding', 'ck-r'), th('Bought'), th('Sold'), th('Held by the funds', 'ck-r')])), body)),
        h('p', { class: 'note', text: 'A fund counts as buying when the position is new or grew by ' + MIN_MOVE + '% or more in shares, and as selling when it was sold out or cut by ' + MIN_MOVE + '% or more.' }),
        fresh.length ? [h('h2', { text: 'Not in the tracker: new at three or more funds' }),
          h('p', { class: 'lede', text: 'Mostly companies that listed during the quarter, where a fund\'s existing private stake first shows up as a new position.' }),
          table([th('Company'), th('Funds new', 'ck-r'), th('Held by the funds', 'ck-r')], fresh.map((x) => h('tr', null, td(null, h('span', { class: 'tick', text: x.ticker }), ' ', x.issuer), td('num ck-r', String(x.fresh)), td('num ck-r', fmtM(x.value)))))] : null,
        h('details', { class: 'ck-details' }, h('summary', { text: 'The ' + fu.funds.length + ' funds and their filings' }),
          table([th('Fund'), th('Positions', 'ck-r'), th('Reported value', 'ck-r'), th('Filed'), th('Filing')], fu.funds.map((f) => h('tr', null, td(null, f.name), td('num ck-r', String(f.positions)), td('num ck-r', fmtM(f.valueUSDm)), td(null, fmtDate(f.filed)),
            td(null, h('a', { href: f.source, target: '_blank', rel: 'noopener', text: 'SEC table' })))))),
        h('ul', { class: 'ck-list' }, (fu.limits || []).concat(fu.notRead || []).map((x) => h('li', { text: x })))));
    mount(root, 'owners');
  }
  return { view };
};
