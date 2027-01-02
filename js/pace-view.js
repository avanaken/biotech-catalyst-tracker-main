// Sales pace tab (#/pace): reported quarterly sales beside the sales the share price needs. The sums are in js/pace.js.
window.createPaceView = function (ui) {
  'use strict';
  const { h, mount, clickable, fmtM, fmtPrice, fmtDate, withLive, valuationOpts, hasEdits, companies } = ui;
  const P = window.Pace, data = ui.data || { companies: [] };
  const num = (x) => typeof x === 'number' && isFinite(x);
  const qLabel = (p) => (p ? 'Q' + p.slice(5) + ' ' + p.slice(0, 4) : '–');
  const whenText = (y) => { if (!num(y)) return '–'; const yr = Math.floor(y), f = y - yr; return (f < 0.25 ? 'early ' : f < 0.75 ? 'mid-' : 'late ') + yr; };
  // A drug in its first year on the market has no meaningful comparison with the year before.
  const pct = (x) => (!num(x) ? '–' : x > 300 ? 'Launch year' : (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(Math.round(x)) + '%');
  const added = (x) => (Math.abs(x) < 0.05 ? 'Flat' : (x < 0 ? '−' : '+') + fmtM(Math.abs(x)));
  const th = (text, cls) => h('th', { class: cls || null, text });
  const td = (cls, ...xs) => h('td', { class: cls || null }, xs);
  const table = (head, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, head)), h('tbody', null, rows)));
  const shareText = (n) => n.status === 'covered' ? 'None: today\'s sales cover the price'
    : n.status === 'needs-growth' ? Math.round(n.share * 100) + '% of the modelled growth'
    : n.status === 'above-model' ? Math.round(n.share * 100) + '%: more than the model assumes'
    : n.status === 'beyond' ? 'More than ' + P.MAX_SHARE + ' times the modelled growth'
    : n.status === 'no-rise' ? 'Not solved: the model has sales at or below today\'s' : 'Not computed';
  // Fixed cost figures and the record's own value after costs keep one date. When the model has moved since, the values
  // here are on today's model and no longer match that figure, so the note says so.
  const movedText = (pc, n, c) => {
    if (n.basis !== 'fixed' || !n.moved) return '';
    const own = c.gapCase && c.gapCase.valueAfterCosts;
    return ' The model\'s value has moved since then, from ' + fmtPrice(pc.fixedCosts.modelPerShare) + ' to ' + fmtPrice(n.model) + ' a share. The values here use today\'s model, so the value at the model\'s sales differs from the '
      + (num(own) ? fmtPrice(own) + ' ' : 'value ') + 'after costs on the company page, which keeps that date.';
  };
  const basisText = (pc, n, c) => n.basis === 'fixed' ? 'Costs are held fixed as sales move. ' + pc.fixedCosts.basis + ' (Figures of ' + fmtDate(pc.fixedCosts.date) + '.)' + movedText(pc, n, c)
    : n.basis === 'spending' ? 'Costs: the record\'s spending estimate, as on the company page.'
    : 'This record has no cost estimate, so these values are before costs.';

  // Small bars of the reported quarters. A quarter worked out as the full year less nine months is drawn lighter.
  function bars(quarters) {
    const NS = 'http://www.w3.org/2000/svg', W = 7, G = 2, H = 28;
    const max = Math.max.apply(null, quarters.map((q) => q[1]).concat([0.0001]));
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ck-bars'); svg.setAttribute('width', String(quarters.length * (W + G))); svg.setAttribute('height', String(H));
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', quarters.map((q) => qLabel(q[0]) + ' ' + fmtM(q[1])).join(', '));
    quarters.forEach((q, i) => {
      const r = document.createElementNS(NS, 'rect'), bh = Math.max(1, Math.round((H - 2) * q[1] / max));
      r.setAttribute('x', String(i * (W + G))); r.setAttribute('y', String(H - bh)); r.setAttribute('width', String(W)); r.setAttribute('height', String(bh));
      if (q[2]) r.setAttribute('class', 'ck-derived');
      const t = document.createElementNS(NS, 'title'); t.textContent = qLabel(q[0]) + ': ' + fmtM(q[1]) + (q[2] ? ' (full year less nine months)' : '');
      r.appendChild(t); svg.appendChild(r);
    });
    return svg;
  }
  function reachText(t, r, line) {
    if (!t || t.avgAdd == null) return 'Too few quarters';
    if (!r) return '–';
    if (r.quarters === 0) return 'Already there';
    if (r.period == null) return 'Not at this pace';
    return qLabel(r.period);
  }
  function guidanceText(line, t) {
    const g = line.guidance; if (!g) return null;
    const same = line.quarters.filter((q) => q[0].slice(0, 4) === String(g.year));
    const sum = same.reduce((s, q) => s + q[1], 0);
    const range = g.lowUSDm === g.highUSDm ? 'about ' + fmtM(g.lowUSDm) : fmtM(g.lowUSDm) + ' to ' + fmtM(g.highUSDm);
    const left = same.length === 3 ? (g.lowUSDm === g.highUSDm ? ', which leaves ' + fmtM(g.lowUSDm - sum) : ', which leaves ' + fmtM(g.lowUSDm - sum) + ' to ' + fmtM(g.highUSDm - sum)) + ' for the fourth quarter' : '';
    return line.name + ': the company guides ' + g.year + ' sales of ' + range + ' (given ' + fmtDate(g.given) + ')' + left + '.';
  }

  function study(pc) {
    const orig = companies.find((c) => c.ticker === pc.ticker); if (!orig) return null;
    const c = withLive(orig), opts = valuationOpts(c), n = P.need(c, opts, pc.fixedCosts);
    if (!n) return null;
    const alt = pc.alt ? P.need(c, opts, pc.alt.fixedCosts) : null;   // the same sum on a second set of costs
    const lines = pc.lines.map((line) => {
      const m = n.lines.find((x) => x.id === line.assetId), t = P.trend(line.quarters);
      return { line, m, t, r: m && num(m.needed) ? P.reach(t, m.needed) : null, asset: c.assets.find((a) => a.id === line.assetId) };
    }).filter((x) => x.m && x.t);
    return { pc, c, n, alt, lines };
  }

  function section(s) {
    const { pc, c, n, alt, lines } = s;
    const rows = lines.map(({ line, m, t, r }) => h('tr', null,
      td(null, h('a', { href: '#/company/' + encodeURIComponent(c.ticker) + '/' + encodeURIComponent(line.assetId), text: line.name }), h('div', { class: 'muted ck-sub', text: line.what }),
        h('div', { class: 'ck-sub' }, h('a', { href: '#/mispricing/' + encodeURIComponent(c.ticker) + '/' + encodeURIComponent(line.assetId), text: 'Mispricing analysis' }))),
      td(null, bars(line.quarters)),
      td('num ck-r', fmtM(t.quarter), h('div', { class: 'muted ck-sub', text: qLabel(t.period) })),
      td('num ck-r', fmtM(t.runRate)),
      td('num ck-r', num(m.needed) ? fmtM(m.needed) : '–'),
      td('num ck-r', fmtM(m.modelPeak), h('div', { class: 'muted ck-sub', text: num(m.peakYear) ? 'by ' + whenText(m.peakYear) : '' })),
      td('num ck-r', t.avgAdd == null ? '–' : added(t.avgAdd), h('div', { class: 'muted ck-sub', text: t.avgAdd == null ? '' : 'a quarter, last ' + t.addSpan })),
      td(null, reachText(t, r, line)),
      td('num ck-r', pct(t.yoyPct))));
    const notes = lines.map(({ line, t }) => guidanceText(line, t)).filter(Boolean);
    const off = lines.filter(({ m, t }) => Math.abs(t.runRate - m.now) > 0.03 * m.now)
      .map(({ line, m, t }) => line.name + ': the record counts today\'s sales as ' + fmtM(m.now) + ', and the latest quarter times four is ' + fmtM(t.runRate) + '.');
    const sources = [];
    lines.forEach(({ line }) => line.sources.forEach(([label, url]) => sources.push(h('li', null, line.name + ', ', h('a', { href: url, target: '_blank', rel: 'noopener', text: label })))));
    return h('div', { class: 'section ck-company', id: 'pace-' + c.ticker },
      h('h2', null, h('a', { href: '#/company/' + encodeURIComponent(c.ticker), text: c.name + ' (' + c.ticker + ')' }), ' ', h('span', { class: 'chip ck-' + pc.tone, text: pc.read })),
      h('p', { class: 'lede', text: pc.why }),
      h('p', { class: 'ck-facts' }, 'Price ', h('span', { class: 'num', text: fmtPrice(n.price) }), ' · value at today\'s sales ', h('span', { class: 'num', text: fmtPrice(n.flat) }),
        ' · value at the model\'s sales ', h('span', { class: 'num', text: fmtPrice(n.full) }), ' · the price needs: ', h('strong', { text: shareText(n) }), hasEdits(c.ticker) ? ' · includes saved edits' : ''),
      table([th('Drug'), th('Reported quarters'), th('Latest quarter', 'ck-r'), th('Yearly rate now', 'ck-r'), th('Price needs', 'ck-r'), th('Model\'s peak', 'ck-r'), th('Added', 'ck-r'), th('Reaches what the price needs'), th('On a year before', 'ck-r')], rows),
      alt ? h('p', { class: 'ck-facts' }, h('strong', { text: pc.alt.label + ': ' }), 'value at today\'s sales ', h('span', { class: 'num', text: fmtPrice(alt.flat) }), ' · value at the model\'s sales ', h('span', { class: 'num', text: fmtPrice(alt.full) }),
        ' · the price needs: ', h('strong', { text: shareText(alt) }), alt.share != null ? ' (' + alt.lines.map((m) => { const l = pc.lines.find((x) => x.assetId === m.id); return (l ? l.name : m.id) + ' ' + fmtM(m.needed); }).join(', ') + ')' : '') : null,
      h('ul', { class: 'ck-list' }, pc.watch.concat(notes, off).map((x) => h('li', { text: x }))),
      h('p', { class: 'note', text: basisText(pc, n, c) + (alt ? ' ' + pc.alt.label + '. ' + pc.alt.fixedCosts.basis : '') + ' Read of ' + fmtDate(pc.readDate) + '.' }),
      h('details', { class: 'ck-details' }, h('summary', { text: 'Sources for the quarterly sales' }), h('ul', { class: 'ck-list' }, sources)));
  }

  function view() {
    const all = (data.companies || []).map(study).filter(Boolean);
    const readDates = all.map((s) => s.pc.readDate || data.asOf).sort(), firstRead = readDates[0] || data.asOf, lastRead = readDates[readDates.length - 1] || data.asOf;
    const oneDate = firstRead === lastRead;
    const summary = all.map((s) => clickable(h('tr', null,
      td(null, h('span', { class: 'tick', text: s.c.ticker }), ' ', s.c.name),
      td('num ck-r', fmtPrice(s.n.price)),
      td('num ck-r', fmtPrice(s.n.flat)),
      td('num ck-r', fmtPrice(s.n.full)),
      td(null, h('div', { class: 'ck-meter', title: shareText(s.n) }, h('span', { style: 'width:' + Math.max(0, Math.min(100, Math.round((s.n.share == null ? (s.n.status === 'beyond' ? 1 : 0) : s.n.share) * 100))) + '%' })), shareText(s.n)),
      td(null, s.lines.map(({ line, m, t }) => h('div', { class: 'num', text: line.name + ' ' + fmtM(t.runRate) + ' → ' + (num(m.needed) ? fmtM(m.needed) : '–') }))),
      td(null, h('span', { class: 'chip ck-' + s.pc.tone, text: s.pc.read }))), '#/company/' + encodeURIComponent(s.c.ticker)));
    const root = h('div', { class: 'ck' },
      h('div', { class: 'page-head' }, h('h1', { text: 'Sales pace' }),
        h('span', { class: 'sub', text: all.length + ' companies · sales reported to ' + qLabel(data.latestQuarter) + ' · reads of ' + (oneDate ? fmtDate(firstRead) : fmtDate(firstRead) + ' to ' + fmtDate(lastRead)) })),
      h('p', { class: 'lede', text: 'For companies whose drugs on the market carry most of the value: the yearly sales at which the model\'s value after costs equals the share price, set beside the sales each drug has reported. A price that needs little of the modelled growth rests on sales already made. A price that needs most of it rests on the launch going to plan.' }),
      table([th('Company'), th('Price', 'ck-r'), th('Value at today\'s sales', 'ck-r'), th('Value at the model\'s sales', 'ck-r'), th('Growth the price needs'), th('Yearly sales now → needed'), th('Read')], summary),
      h('p', { class: 'note', text: 'Prices and values follow the rest of the tracker and move with it. ' + (oneDate ? 'The reads are a judgment made on ' + fmtDate(firstRead) : 'The reads are judgments made from ' + fmtDate(firstRead) + ' to ' + fmtDate(lastRead) + ', and each company\'s note gives its date. They') + ' do not move. This is model output beside reported sales, not a forecast.' }),
      all.map(section),
      h('div', { class: 'section' }, h('h2', { text: 'How this is worked out' }), h('ul', { class: 'ck-list' }, [
        'Every drug the company sells is scaled together, from today\'s yearly sales (the latest quarter times four) up to the model\'s peak. "The price needs 40% of the modelled growth" means the value after costs equals the share price when each drug ends up 40% of the way from today\'s sales to its modelled peak. The model\'s timing, margins, odds and exclusivity dates are not changed.',
        'Costs come from the record\'s spending estimate. A record that has only a value after costs built by hand, which the engine cannot re-price, keeps its own cost figures unchanged, and the company\'s note says what they are.',
        'Where the model has a drug\'s sales settling below today\'s, as with a one-time treatment working through the patients who already have the disease, the value does not rise along the path and no share is solved. The company\'s note says what the record\'s own sum gives.',
        '"Added" is the average rise in quarterly sales over the past four quarters, or over the quarters there are for a newer drug. "Reaches what the price needs" assumes each quarter keeps adding that many dollars. New drugs usually slow, so read it as the generous case.',
        'The Mispricing analysis tab asks a related question one program at a time: the peak sales, odds or margin of a single program that match the price. This tab moves all marketed drugs together and sets the answer beside reported sales.',
        'Quarterly sales are from each company\'s own results. Every quarterly total was checked against the SEC\'s data service. A new quarter is added by hand to data/src/pace/pace.json.'
      ].map((x) => h('li', { text: x })))));
    mount(root, 'pace');
  }
  return { view };
};
