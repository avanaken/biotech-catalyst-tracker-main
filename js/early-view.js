// Early-stage screen (#/early): drugs before Phase 3, by biology, evidence in people and how little attention the company gets (js/early.js).
window.createEarlyView = function (ui) {
  'use strict';
  const { h, mount, fmtM, fmtPrice, fmtDate, fmtPct, withLive, valuationOf, data } = ui;
  const E = window.Early, LIMIT = 50;
  const fresh = () => ({ find: '', show: 'ready', stage: '', biology: '', target: '', order: 'score', all: false, open: new Set() });
  let s = fresh();
  const sub = (text) => text && h('div', { class: 'l2', text });
  const values = { ev: fmtM, funds: String, volume: (x) => '$' + x.toFixed(1) + 'M a day', analysts: String };
  const tone = (g) => g == null ? 'v-early' : ['v-early', 'v-early', 'v-comp', 'v-diff', 'v-best'][g - 1];
  const SHOW = {
    ready: ['Biology and human evidence graded', (r) => !r.onHold && r.bio.grade != null && r.hum.grade != null],
    grade: ['Good biology, human evidence not graded', (r) => !r.onHold && r.bio.grade >= 4 && r.hum.grade == null],
    check: ['Biology not checked', (r) => r.bio.grade == null],
    hold: ['Paused, or the company is not funding it', (r) => r.onHold],
    all: ['Every early program', () => true]
  };
  const ORDER = { score: (r) => -r.score.low, neglect: (r) => -(r.neg.score ?? -1), ev: (r) => r.ev ?? Infinity, human: (r) => -(r.hum.grade ?? 0), ticker: (r) => r.ticker };

  function detail(r) {
    const block = (title, ...xs) => h('div', { class: 'opp-block' }, h('h3', { text: title }), xs);
    const p = (text) => h('p', { text });
    return h('div', { class: 'opp-detail' }, h('div', { class: 'opp-facts' },
      block('Biology · ' + E.WEIGHTS.biology + '%', p(r.bio.label + (r.gene ? ' · ' + r.gene : '') + (r.bio.grade != null ? ' · ' + r.bio.grade + '/5' : '')),
        r.fromLead && p('Matched by drug name to the target scan, which has no entry of its own for this model line.'),
        r.approved === 0 && p('No approved drug on the target, as far as the scan shows.'),
        r.peers.length ? p('Other early programs on ' + r.gene + ': ' + r.peers.join(', ') + '. Their data and FDA feedback can change the odds here.') : null),
      block('Human evidence · ' + E.WEIGHTS.human + '%', p(r.hum.grade == null ? 'Not graded. It counts as the lowest grade until someone reads the record.' : E.HUMAN[r.hum.grade - 1] + ' · ' + r.hum.grade + '/5'), r.hum.why && p(r.hum.why), sub(r.hum.from),
        r.lastData && sub('Last data ' + fmtDate(r.lastData))),
      block('Neglect · ' + E.WEIGHTS.neglect + '%', h('ul', { class: 'ck-list' }, r.neg.known.map((k) => h('li', { text: k.label + ': ' + values[k.key](k.value) + ' · ' + Math.round(k.grade * 100) + '/100' }))),
        r.neg.missing.length ? sub('Not collected: ' + r.neg.missing.join(', ').toLowerCase()) : null),
      block('Warnings · not scored', r.warnings.length ? h('ul', { class: 'ck-list' }, r.warnings.map((text) => h('li', { text }))) : p('None of the checks here. Read the record before relying on that.')),
      block('Model', p(fmtPct(r.odds, 0) + ' approval odds · ' + fmtM(r.rnpv) + ' rNPV · ' + fmtPrice(r.price) + (r.priceDate ? ' at ' + fmtDate(r.priceDate) : '')), r.next && p('Next: ' + r.next),
        r.model === 'full' ? h('a', { href: '#/company/' + encodeURIComponent(r.ticker) + '/' + encodeURIComponent(r.assetId), text: 'Open company model →' }) : h('a', { href: '#/value', text: 'Quick model · Value screen →' })),
      r.sources.length ? block('Sources', h('div', { class: 'opp-sources' }, r.sources.map((x) => h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer', text: x.name + ' ↗' })))) : null));
  }

  function view() {
    const rows = E.rows(data, { live: withLive, value: valuationOf });
    const box = h('div'), count = h('span', { class: 'muted num', 'aria-live': 'polite' });
    const select = (label, key, options) => h('select', { 'aria-label': label, 'data-fk': 'early-' + key, onchange: (e) => { s[key] = e.target.value; s.all = false; draw(); } },
      options.map(([value, text]) => h('option', { value, text, selected: value === s[key] })));
    const volume = rows.some((r) => r.neg.known.some((k) => k.key === 'volume')), analysts = rows.some((r) => r.neg.known.some((k) => k.key === 'analysts'));
    const root = h('div', { class: 'opps early' },
      h('div', { class: 'page-head' }, h('h1', { text: 'Early-stage screen' }), h('span', { class: 'sub', text: rows.length + ' programs before Phase 3' })),
      h('div', { class: 'opp-intro' }, h('p', { text: 'Which early drugs have good biology and some evidence in people, at a company few investors seem to follow? A list of where to look next, not a recommendation. A low price can also mean cash about to be spent, dilution or a safety problem.' })),
      h('details', { class: 'opp-help' }, h('summary', { text: 'How the score works' }), method()),
      (!volume || !analysts) && h('p', { class: 'note', text: 'Neglect rests on enterprise value and twelve funds\' filings' + (volume ? ' and trading' : analysts ? ' and analyst counts' : '') + '. ' +
        [!volume && 'Trading volume has not been collected (run node scripts/fetch-attention.mjs).', !analysts && 'Analyst counts are entered by hand and none is on file.'].filter(Boolean).join(' ') }),
      h('div', { class: 'opp-toolbar' },
        h('input', { type: 'search', 'aria-label': 'Search programs', 'data-fk': 'early-find', placeholder: 'Ticker, drug, disease or gene', value: s.find, oninput: (e) => { s.find = e.target.value; draw(); } }),
        select('Which programs', 'show', Object.entries(SHOW).map(([k, [text, test]]) => [k, text + ' (' + rows.filter(test).length + ')'])),
        select('Stage', 'stage', [['', 'All early stages'], ...E.STAGES.map((x) => [x, x])]),
        select('Genetics', 'biology', [['', 'Any biology'], ['genetics', 'Strong or supported genetics']]),
        select('Target', 'target', [['', 'Any target'], ['new', 'No approved drug on the target']]),
        select('Sort programs', 'order', [['score', 'Sort by score'], ['neglect', 'Sort by neglect'], ['ev', 'Sort by lowest enterprise value'], ['human', 'Sort by human evidence'], ['ticker', 'Sort by ticker']]),
        h('button', { type: 'button', class: 'btn', text: 'Reset', onclick: () => { s = fresh(); view(); } }), count), box);

    function draw() {
      const want = s.find.toLowerCase().trim().split(/\s+/), key = ORDER[s.order];
      const shown = rows.filter((r) => SHOW[s.show][1](r) && (!s.stage || r.stage === s.stage) && (!s.biology || ['strong', 'supported'].includes(r.bio.level)) && (!s.target || r.approved === 0) &&
        want.every((w) => [r.ticker, r.company, r.drug, r.codes, r.disease, r.gene, r.modality].join(' ').toLowerCase().includes(w)));
      shown.sort((a, b) => { const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : b.score.low - a.score.low; });
      count.textContent = shown.length + ' of ' + rows.length;
      if (!shown.length) { box.replaceChildren(h('p', { class: 'empty', text: 'No programs match these filters.' })); return; }
      const cols = ['Program', 'Biology', 'Human evidence', 'Warnings', 'Enterprise value', 'Neglect', 'Score'], body = h('tbody');
      for (const r of s.all ? shown : shown.slice(0, LIMIT)) {
        const open = s.open.has(r.id), fk = 'early-' + r.id;
        const cell = (i, ...xs) => h('td', { class: i > 3 ? 'r opp-val' : '', 'data-label': cols[i] }, xs);
        const tr = h('tr', { class: 'click' + (open ? ' open' : '') },
          cell(0, h('button', { type: 'button', class: 'opp-toggle', 'aria-expanded': String(open), 'aria-label': (open ? 'Close ' : 'Open ') + r.ticker + ' ' + r.drug, 'data-fk': fk },
            h('span', { class: 'chev', 'aria-hidden': 'true', text: open ? '▾' : '▸' }), h('span', { class: 'tick', text: r.ticker }), ' ' + r.drug), sub(r.disease), sub(r.stage + (r.model === 'quick' ? ' · quick model' : ''))),
          cell(1, h('span', { class: 'tag ' + tone(r.bio.grade), text: r.bio.label }), sub(r.gene)),
          cell(2, h('span', { class: 'tag ' + tone(r.hum.grade), text: r.hum.grade == null ? 'Not graded' : E.HUMAN[r.hum.grade - 1] })),
          cell(3, r.warnings.length ? [r.warnings[0], r.warnings.length > 1 && sub('+' + (r.warnings.length - 1) + ' more')] : '–'),
          cell(4, h('span', { class: 'num', text: fmtM(r.ev) })),
          cell(5, h('span', { class: 'num', text: r.neg.score == null ? '–' : Math.round(r.neg.score * 100) }), sub(r.neg.known.length + ' of ' + E.MEASURES.length + ' measures')),
          cell(6, h('span', { class: 'num opp-score', text: r.score.low }), r.score.complete ? null : sub('up to ' + r.score.high)));
        tr.addEventListener('click', () => { if (open) s.open.delete(r.id); else s.open.add(r.id); draw(); [...box.querySelectorAll('.opp-toggle')].find((b) => b.getAttribute('data-fk') === fk).focus({ preventScroll: true }); });
        body.append(tr);
        if (open) body.append(h('tr', { class: 'opp-more' }, h('td', { colspan: String(cols.length) }, detail(r))));
      }
      box.replaceChildren(h('div', { class: 'table-wrap' }, h('table', { class: 'grid opp-table' }, h('thead', null, h('tr', null, cols.map((text, i) => h('th', { scope: 'col', class: i > 3 ? 'r' : null, text })))), body)));
      if (!s.all && shown.length > LIMIT) box.append(h('button', { type: 'button', class: 'btn', text: 'Show all ' + shown.length, onclick: () => { s.all = true; draw(); } }));
    }
    draw();
    mount(root, 'early');
  }

  function method() {
    const p = (...xs) => h('p', null, xs);
    return h('div', { class: 'prose opp-method' },
      p('The score is biology ' + E.WEIGHTS.biology + '%, human evidence ' + E.WEIGHTS.human + '% and neglect ' + E.WEIGHTS.neglect + '%, from 0 to 100. The lowest grade earns nothing and the highest earns the full weight. A missing grade counts as the lowest, and "up to" shows the score if it turned out to be the highest. The weights are a judgment and have not been tested against outcomes.'),
      p('Biology uses the human genetics level of the Target evidence view: strong 5, supported or tumour genetics 4, broader disease only 3, weak 2, none found 1. Where genetics does not apply or was not checked it uses the biology grade of the New mechanisms tab. An approved drug on the same target in the same disease lifts a lower grade to 4.'),
      p('Human evidence uses the five steps of Scientific opportunities: ' + E.HUMAN.map((x, i) => (i + 1) + ' ' + x.toLowerCase()).join(', ') + '. Grades come from this screen\'s own file, then Scientific opportunities, then the pipeline promise of the lead drug.'),
      p('Neglect is the average of up to four measures: enterprise value (under $100M scores highest, $2B and over nothing), how many of twelve specialist funds were seen holding the shares (none to five or more), median daily trading (under $1M to $75M) and analysts (fewer than three to fifteen or more). Two are needed. A missing measure is left out. The funds\' list shows only their largest and newest positions, so "none seen" is not proof that none holds.'),
      p('A program its company has paused, or will not take further with its own money, is kept off the main list and has a list of its own.'),
      p('Warnings never move the score. Neglect is a guess about attention, not evidence that the price is wrong.'));
  }
  return { view };
};
