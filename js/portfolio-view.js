/* Watchlist and company rNPV share the same rows, sorting and valuation basis. */
window.createPortfolioView = function (ui) {
  'use strict';
  const { h, mount, rerender, route, go, clickable, fmtDate, fmtM, fmtPrice, clip, shortIndication,
    hasEdits, lateNote, upcoming, deepRows, companies, data } = ui;
  const model = window.TrackerPortfolio;
  let storage;
  try { storage = window.localStorage; } catch (_) { /* Disabled in some embedded contexts. */ }
  const store = model.createStore(storage, companies.map(c => c.ticker));
  const { has, size, record } = store;
  const button = (attrs, ...children) => h('button', { type: 'button', ...attrs }, children);
  const link = (href, text, cls) => h('a', { href, text, class: cls });
  const companyPath = t => '#/company/' + encodeURIComponent(t);
  const warning = 'Storage unavailable. Changes will be lost on reload.';
  const redraw = () => rerender(route);
  const labels = { holding: 'Holding', watching: 'Watching', '': 'Off watchlist' };
  let filter = '', homeFind = '', preset = 'valuation', savedOnly = false;
  const sorts = {
    watch: ['next', 1], valuation: ['gap', -1], risk: ['upside', -1], review: ['base', -1]
  };
  window.addEventListener('storage', e => {
    if (e.key !== model.key && e.key !== null) return;
    store.read();
    if (!document.activeElement?.matches('input, textarea, select')) redraw();
  });

  function setStatus(t, status) {
    store.save(t, { status });
    if (!size()) { savedOnly = false; filter = ''; }
    redraw();
  }

  function star(t) {
    const saved = has(t);
    const label = saved ? 'Remove ' + t + ' from watchlist' : 'Add ' + t + ' to watchlist';
    return button({ class: 'pf-star', title: label, 'aria-label': label, 'aria-pressed': String(saved),
      'data-fk': 'star:' + t, onclick: () => setStatus(t, has(t) ? '' : 'watching') },
      h('span', { 'aria-hidden': 'true', text: saved ? '★' : '☆' }));
  }

  function statusPicker(t, allowRemove) {
    return h('select', { class: 'pf-status', 'data-fk': 'status:' + t, 'aria-label': t + ' watchlist status',
      onchange: e => setStatus(t, e.target.value) },
      (allowRemove ? ['', 'watching', 'holding'] : ['watching', 'holding']).map(v =>
        h('option', { value: v, selected: record(t).status === v, text: labels[v] })));
  }

  function editor(t) {
    const r = record(t);
    const message = h('span', { class: 'muted', role: 'status', text: store.persistent() ? 'Saved only in this browser' : warning });
    const field = (key, label) => h('label', null, label, h('textarea', {
      rows: 3, 'data-fk': key + ':' + t, 'aria-label': t + ' ' + label,
      oninput: e => {
        store.save(t, { [key]: e.target.value });
        message.textContent = store.persistent() ? 'Saved in this browser' : warning;
      }
    }, r[key]));
    return h('details', { class: 'pf-editor', 'data-fk': 'editor:' + t },
      h('summary', null, 'Watchlist and notes', h('span', { class: 'pf-badge', text: labels[r.status] })),
      h('div', { class: 'bar' }, statusPicker(t, true), message),
      h('div', { class: 'pf-fields' }, field('thesis', 'Investment thesis'), field('notes', 'Personal notes')));
  }

  const num = text => h('span', { class: 'num', text });
  const small = (text, title) => h('div', { class: 'l2', text, title });
  const badge = value => h('span', { class: 'pf-count', text: value });
  function percent(v) {
    if (!Number.isFinite(v)) return num('–');
    return h('span', { class: 'num pf-gap ' + (v > 0 ? 'positive' : v < 0 ? 'negative' : ''),
      text: (v > 0 ? '+' : '') + (v * 100).toFixed(1) + '%' });
  }
  function heading(title, count, sub, action) {
    return h('div', { class: 'pf-heading' }, h('div', null,
      h('h1', null, title, count != null ? badge(count) : null),
      h('p', { class: 'soft', text: sub })), action);
  }
  function options(label, list, value, select) {
    return h('div', { class: 'seg', role: 'group', 'aria-label': label }, list.map(([key, text]) =>
      button({ 'aria-pressed': String(value === key), 'data-fk': label + key, text, onclick: () => { select(key); redraw(); } })));
  }

  const columns = {
    name: ['Company', r => r.c.ticker],
    price: ['Price', r => r.price, r => num(fmtPrice(r.price))],
    mcap: ['Market cap', r => r.mcap, r => num(fmtM(r.mcap))],
    pipeline: ['Pipeline rNPV', r => r.val.pipelineRNPV, r => num(fmtM(r.val.pipelineRNPV))],
    value: ['rNPV / sh', r => r.val.perShare, r => num(fmtPrice(r.val.perShare)), 'Equity value per diluted share before corporate costs.'],
    costs: ['After costs / sh', r => r.val.afterCosts?.perShare, r => num(fmtPrice(r.val.afterCosts?.perShare))],
    gap: ['Gap vs price', r => r.val.afterCosts?.upside, r => percent(r.val.afterCosts?.upside), 'After-cost value per share compared with price.'],
    upside: ['Before costs', r => r.val.upside, r => percent(r.val.upside), 'Model value versus price before corporate costs.'],
    stress: ['Stress test', r => r.val.stress?.upside, r => percent(r.val.stress?.upside), 'Gap versus price under lower success rates and lower commercial values.'],
    lead: ['Lead asset', r => r.lead?.drug.toLowerCase(), r => r.lead ?
      [clip(r.lead.drug, 32), small(shortIndication(r.lead.indication), r.lead.indication),
       Number.isFinite(r.leadShare) ? small((r.leadShare * 100).toFixed(0) + '% of pipeline') : null] : '–'],
    next: ['Next catalyst', r => r.next?.date, r => r.next ?
      [h('span', { class: 'pf-time', text: r.next.dateLabel || fmtDate(r.next.date) || 'Undated' }),
       small(r.next.event, r.next.event)] : small('None scheduled')],
    status: ['List', r => record(r.c.ticker).status, r => statusPicker(r.c.ticker, false)],
    reviewed: ['Review', r => r.review?.asOf, r => r.review ?
      link('#/independent/' + encodeURIComponent(r.c.ticker), fmtDate(r.review.asOf) + ' →') : '–']
  };
  ['bear', 'base', 'bull'].forEach((key, i) => {
    columns[key] = [['Bear', 'Base', 'Bull'][i], r => r.cases?.[i], r => num(fmtPrice(r.cases?.[i]))];
  });
  const presets = {
    watch: ['name','price','costs','gap','next','status'],
    valuation: ['name','price','pipeline','value','costs','gap','next'],
    risk: ['name','mcap','price','upside','gap','stress','lead','next'],
    review: ['name','price','value','costs','bear','base','bull','reviewed']
  };
  const textCols = ['name','lead','next','reviewed','status'];

  function listing(rows, mode, browse) {
    const keys = presets[mode].filter(k => !(browse && k === 'status'));
    const [sort, dir] = sorts[mode];
    model.sortRows(rows, columns[sort][1], dir);
    const colClass = key => 'pf-col-' + key + (textCols.includes(key) ? '' : ' r');
    function sortBy(key) {
      sorts[mode] = [key, sort === key ? -dir : textCols.includes(key) ? 1 : -1];
      redraw();
    }
    const head = h('tr', null, keys.map(key => {
      const [title,,,tip] = columns[key], active = key === sort;
      return h('th', { scope: 'col', class: colClass(key), 'aria-sort': active ? (dir > 0 ? 'ascending' : 'descending') : 'none' },
        button({ 'data-fk': 'sort:' + key, title: tip, onclick: () => sortBy(key) },
          title, h('span', { 'aria-hidden': 'true', text: active ? dir > 0 ? '↑' : '↓' : '↕' })));
    }));
    const items = [], body = h('tbody');
    rows.forEach(r => {
      const c = r.c, t = c.ticker, areas = c.therapeuticAreas || [];
      const hit = h('div', { class: 'l2 hit', hidden: true });
      const name = h('div', { class: 'pf-id' }, star(t), h('div', null,
        link(companyPath(t), t, 'tick'), hasEdits(t) ? badge('Edited') : null,
        small(c.name + lateNote(c), c.name), hit));
      const tr = clickable(h('tr', null, keys.map(key =>
        h('td', { class: colClass(key), 'data-label': columns[key][0] },
          key === 'name' ? name : columns[key][2](r)))), companyPath(t));
      body.appendChild(tr);
      items.push({ tr, hit, c, shown: (c.name + ' ' + t).toLowerCase(),
        more: (c.assets || []).map(a => ({ label: clip(a.drug, 30) + ' · ' + shortIndication(a.indication),
          hay: [a.drug, a.brand, a.codes, a.indication, a.target].filter(Boolean).join(' ').toLowerCase() }))
          .concat(areas.map(x => ({ label: x, hay: x.toLowerCase() }))) });
    });
    const sortMenu = h('div', { class: 'pf-sort' }, 'Sort by ',
      h('select', { 'aria-label': 'Sort by', 'data-fk': 'sort-choice', onchange: e => sortBy(e.target.value) },
        keys.map(k => h('option', { value: k, text: columns[k][0], selected: k === sort }))),
      button({ class: 'btn', 'data-fk': 'sort-order', onclick: () => sortBy(sort), text: dir > 0 ? '↑ Asc' : '↓ Desc' }));
    const wrap = h('div', { class: 'pf-table' }, sortMenu,
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid pf-grid', 'aria-label': mode === 'watch' ? 'Watchlist companies' : 'Company valuations' },
        h('thead', null, head), body)));
    return { wrap, items };
  }

  function viewCompanies() {
    const VALUE = data.value || {};
    const all = deepRows(true);
    if (!size()) savedOnly = false;
    const rows = savedOnly ? all.filter(r => has(r.c.ticker)) : all;
    rows.forEach(r => {
      r.next = upcoming(r.c)[0];
      if (preset !== 'review') return;
      const d = data.independent?.[r.c.ticker];
      if (!d) return;
      const IV = window.Independent;
      r.review = d;
      r.cases = [0, 1, 2].map(i => IV.calc(d, IV.inputs(d, i), r.price, false).value);
    });
    const { wrap, items } = listing(rows, preset);
    const root = h('div', { class: 'pf-list' });
    var count = h('span', { class: 'muted', 'aria-live': 'polite' }), none = h('p', { class: 'note', hidden: true });
    var find = h('input', { class: 'reg-find', type: 'search', value: homeFind, placeholder: 'Company, ticker, drug or disease', 'aria-label': 'Find a company', 'data-fk': 'home-find' });
    var only = null;   // the one company a search leaves, when it leaves one: Enter opens it
    var applyFind = function () {
      var terms = homeFind.trim().toLowerCase().split(/\s+/).filter(Boolean), n = 0;
      items.forEach(function (it) {
        var why = null;
        var ok = terms.every(function (t) {
          if (it.shown.indexOf(t) >= 0) return true;
          var m = it.more.filter(function (x) { return x.hay.indexOf(t) >= 0; })[0];
          if (m && !why) why = m.label;
          return !!m;
        });
        it.tr.hidden = !ok;
        it.hit.hidden = !(ok && why);
        it.hit.textContent = ok && why ? 'Match: ' + why : '';
        if (ok) { n++; only = it; }
      });
      if (n !== 1 || !terms.length) only = null;
      count.textContent = terms.length ? n + ' of ' + items.length + ' companies' : '';
      wrap.hidden = n === 0;
      none.hidden = n > 0;
      if (n > 0) return;
      if (savedOnly) { none.textContent = 'No saved company matches. Clear Watchlist only to search the full list.'; return; }
      var fp = (VALUE.firstPass || []).filter(function (r) { var s = ((r.name || '') + ' ' + r.ticker).toLowerCase(); return !r.deep && terms.every(function (t) { return s.indexOf(t) >= 0; }); });
      none.textContent = 'No researched company matches “' + homeFind.trim() + '”. ';
      if (fp.length) {
        none.appendChild(document.createTextNode('The first-pass list on the '));
        none.appendChild(h('a', { href: '#/value', text: 'Value screen' }));
        none.appendChild(document.createTextNode(' has ' + fp.slice(0, 3).map(function (r) { return r.name + ' (' + r.ticker + ')'; }).join(', ') + (fp.length > 3 ? ' and ' + (fp.length - 3) + ' more' : '') + ': a quick model value, not full research.'));
      } else {
        // a company the first pass looked at and left out (being acquired, a shell, not a drug business): say why instead of "not covered"
        var left = (VALUE.excluded || []).filter(function (x) { var s = ((x.name || '') + ' ' + x.ticker).toLowerCase(); return terms.every(function (t) { return s.indexOf(t) >= 0; }); });
        if (left.length) none.appendChild(document.createTextNode(left.slice(0, 2).map(function (x) { return x.name + ' (' + x.ticker + ') was looked at for the first-pass list and left out' + (x.reason ? ': ' + String(x.reason).replace(/[\s.]+$/, '') : '') + '.'; }).join(' ')));
        else none.appendChild(document.createTextNode('The first-pass list on the Value screen has no match either, so the tracker does not cover it.'));
      }
    };
    find.addEventListener('input', function () { homeFind = find.value; applyFind(); });
    find.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && only) go('#/company/' + encodeURIComponent(only.c.ticker));
      else if (e.key === 'Escape' && homeFind) { e.preventDefault(); find.value = homeFind = ''; applyFind(); }
    });
    const tools = h('select', { class: 'pf-tools', 'aria-label': 'More valuation tools',
      onchange: e => { if (e.target.value) go('#/' + e.target.value); e.target.value = ''; } },
      [['','More analysis'],['value','Value screen'],['independent','Independent valuation'],
       ['mispricing','Mispricing analysis'],['conviction','Conviction'],['predictions','Prediction history'],
       ['price-check','Price check'],['analysis/scenarios','Catalyst scenarios']].map(([value, text]) => h('option', { value, text })));
    const caption = {
      valuation: 'Gap vs price uses the value after costs. A dash means an estimate is unavailable.',
      risk: 'Before costs, gap after costs and stress test all compare model values with the share price.',
      review: 'Bear, base and bull show the independent company review in dollars per share. A dash means no review is available.'
    };
    root.append(heading('Company rNPV', rows.length, caption[preset], tools),
      h('div', { class: 'bar pf-controls' }, find,
        options('Columns', [['valuation','Valuation'],['risk','Risk'],['review','Independent']], preset, v => { preset = v; }),
        size() ? h('label', { class: 'pf-saved-only' },
          h('input', { type: 'checkbox', checked: savedOnly, 'data-fk': 'saved-only',
            onchange: e => { savedOnly = e.target.checked; redraw(); } }), 'Watchlist only') : null, count),
      none, wrap,
      h('div', { class: 'note' }, 'Pipeline rNPV sums the risk-adjusted drug values. Equity value per share includes net cash and other assets. Model values use your edits. ',
        link('#/method','Method and limitations →')));
    applyFind();
    mount(root, 'companies');
  }

  function quickAdd() {
    const results = h('div', { class: 'pf-results', hidden: true, 'aria-live': 'polite' });
    const input = h('input', { type: 'search', class: 'pf-search', 'data-fk': 'quick-add',
      'aria-label': 'Add a company to the watchlist', placeholder: 'Find a ticker or company', autocomplete: 'off' });
    let matches = [];
    function add(t) {
      filter = '';
      setStatus(t, 'watching');
      document.querySelector('[data-fk="quick-add"]')?.focus({ preventScroll: true });
    }
    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      results.replaceChildren();
      results.hidden = !q;
      matches = [];
      if (!q) return;
      const score = c => c.ticker.toLowerCase() === q ? 0 : c.ticker.toLowerCase().startsWith(q) ? 1 : 2;
      matches = companies.filter(c => (c.ticker + ' ' + c.name).toLowerCase().includes(q))
        .sort((a,b) => score(a) - score(b) || a.ticker.localeCompare(b.ticker)).slice(0, 6);
      if (!matches.length) results.append(h('p', { text: 'No modeled company matches.' }));
      matches.forEach(c => results.append(button({ disabled: has(c.ticker), onclick: () => add(c.ticker) },
        h('span', { class: 'tick', text: c.ticker }), h('span', { text: c.name }),
        h('span', { text: has(c.ticker) ? 'Saved' : '+ Add' }))));
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && matches.length && !has(matches[0].ticker)) {
        e.preventDefault();
        add(matches[0].ticker);
      } else if (e.key === 'Escape') {
        input.value = ''; results.hidden = true; matches = [];
      }
    });
    return h('div', { class: 'pf-quick' }, input, results);
  }

  function recentFeed() {
    const changes = model.recentChanges(data.changes || [], has).slice(0, 4);
    const section = h('section', { class: 'pf-news' },
      h('div', { class: 'pf-heading' }, h('h2', { text: 'Recent updates' }), link('#/changes/watchlist', 'View all →')));
    if (!changes.length) section.append(h('p', { class: 'soft', text: 'No recent updates for these companies.' }));
    else {
      section.append(small('Model value per share before costs'));
      for (const c of changes) section.append(h('details', null, h('summary', null,
        h('span', { class: 'muted', text: fmtDate(c.date) }), h('span', { class: 'tick', text: c.ticker }),
        h('span', { class: 'pf-reason', text: c.why || 'No reason recorded' }),
        num(fmtPrice(c.perShareOld) + ' → ' + fmtPrice(c.perShareNew))),
        h('p', { text: c.why || 'No reason recorded' }), link(companyPath(c.ticker), 'Open ' + c.ticker + ' →')));
    }
    return section;
  }

  function home() {
    const root = h('div', { class: 'pf-list' });
    const browse = link('#/companies', size() ? '+ Add companies' : 'Browse all ' + companies.length + ' companies →', 'pf-action');
    browse.addEventListener('click', () => { savedOnly = false; homeFind = ''; });
    const all = deepRows(true);
    const saved = all.filter(r => has(r.c.ticker));
    if (!saved.length) filter = '';
    const empty = !saved.length;
    const matching = status => saved.filter(r => !status || record(r.c.ticker).status === status);
    const sub = empty ? 'Star a company to start following its valuation, catalysts and updates.' :
      'Gap vs price compares the after-cost value per share with the current quote.';
    root.append(heading('My watchlist', empty ? null : saved.length, sub,
      browse));
    const bar = h('div', { class: 'bar pf-controls' }, quickAdd());
    if (!empty) bar.append(options('Portfolio filter', [['','All ' + size()],
      ['holding','Holdings ' + matching('holding').length],['watching','Watching ' + matching('watching').length]],
      filter, v => { filter = v; }));
    bar.append(h('span', { class: 'pf-local', text: store.persistent() ? 'Saved only in this browser' : warning }));
    root.append(bar);
    if (empty) {
      const updated = new Set(model.recentChanges(data.changes || [], () => true).map(r => r.ticker));
      const byTicker = new Map(all.map(r => [r.c.ticker,r]));
      const suggestions = Array.from(updated, t => byTicker.get(t)).filter(Boolean).slice(0,6);
      const rows = suggestions.length ? suggestions : all.slice().sort((a,b) => a.c.ticker.localeCompare(b.c.ticker)).slice(0,6);
      root.append(h('div', { class: 'pf-section' }, h('h2', { text: suggestions.length ? 'Recently updated companies' : 'Browse companies' }),
        link('#/changes/all', 'Daily updates →')));
      rows.forEach(r => { r.next = upcoming(r.c)[0]; });
      root.append(listing(rows, 'watch', true).wrap,
        h('p', { class: 'note', text: 'Gap vs price uses the after-cost value. A dash indicates that an estimate is unavailable.' }));
    } else {
      const rows = matching(filter);
      rows.forEach(r => { r.next = upcoming(r.c)[0]; });
      root.append(rows.length ? listing(rows, 'watch', false).wrap :
        h('p', { class: 'pf-placeholder', text: filter === 'holding' ? 'No holdings yet. Choose Holding in the List column of any watched company.' : 'No companies in Watching.' }));
      root.append(recentFeed());
    }
    mount(root, 'watchlist');
  }

  return { home, companies: viewCompanies, star, editor, has, size };
};
