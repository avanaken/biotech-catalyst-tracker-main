/*
 * Biotech catalyst tracker: UI.
 * Data arrives as window.BT = { meta, companies, categories } (built by scripts/build-data.mjs).
 * Every valuation figure is computed here from the inputs by js/rnpv.js, so edits to
 * peak sales, probability of approval or the discount rate re-price a company instantly.
 * Edits are kept in this browser only (localStorage).
 */
(function () {
  'use strict';

  var BT = window.BT || {};
  var META = BT.meta || {};
  var COMPANIES = (BT.companies || []).slice().sort(function (a, b) { return (a.rank || 999) - (b.rank || 999); });
  var CATEGORIES = (BT.categories || []).slice();
  var VALUE = BT.value || {};
  var byTicker = {}, catById = {};
  COMPANIES.forEach(function (c) { byTicker[c.ticker] = c; });
  // The catalyst list. COMPANIES also holds the companies the value screen researched in depth, which have no rank.
  var RANKED = COMPANIES.filter(function (c) { return c.rank != null; });
  CATEGORIES.forEach(function (c) { catById[c.id] = c; });

  var view = document.getElementById('view');
  var tipEl = document.getElementById('tip');
  function today() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; } // read each time: the page can stay open for days
  var LIVE = { on: false, at: null, quotes: {}, count: 0 };
  var charts = [];

  // ---------- small helpers ----------
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        var v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style') el.style.cssText = v;
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(el, x); });
    else if (c.nodeType) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
  function has(x) { return x != null && String(x).trim() !== ''; }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function parseISO(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function fmtDate(s) {
    var d = parseISO(s);
    return d ? d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() : (s || '');
  }
  function quarterOf(s) {
    var d = parseISO(s);
    return d ? 'Q' + (Math.floor(d.getMonth() / 3) + 1) + ' ' + d.getFullYear() : 'Undated';
  }
  function fmtM(x) {
    if (!isNum(x)) return '–';
    var a = Math.abs(x), s;
    if (a >= 100000) s = (a / 1000).toFixed(0) + 'B';
    else if (a >= 10000) s = (a / 1000).toFixed(1) + 'B';
    else if (a >= 1000) s = (a / 1000).toFixed(2) + 'B';
    else if (a >= 10) s = a.toFixed(0) + 'M';
    else s = a.toFixed(1) + 'M';
    return (x < 0 ? '−$' : '$') + s;
  }
  function fmtPrice(x) {
    if (!isNum(x)) return '–';
    return (x < 0 ? '−$' : '$') + (Math.abs(x) >= 1000 ? Math.abs(x).toFixed(0) : Math.abs(x).toFixed(2));
  }
  function fmtPct(x, d) { return isNum(x) ? x.toFixed(d == null ? 0 : d) + '%' : '–'; }
  function fmtSignedPct(x) { return isNum(x) ? (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(0) + '%' : '–'; }
  function fmtSignedPrice(x) { return isNum(x) ? (x > 0 ? '+$' : x < 0 ? '−$' : '$') + Math.abs(x).toFixed(2) : '–'; }
  function fmtYear(x) { return isNum(x) ? String(Math.floor(x)) : '–'; }
  function clip(s, n) {
    var t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1).replace(/[\s,;:(]+$/, '') + '…' : t;
  }
  // Research text is written in full sentences; tables need the short form.
  function shortIndication(s) { return clip(String(s || '').split(/[(;,]| in adults| in patients| with a confirmed| caused by/)[0], 44); }
  function shortRunway(s) {
    var m = /\b(into|through|beyond|until|past|to)\s+(?:the\s+)?((?:(?:first|second)\s+half\s+of\s+|mid-|early\s+|late\s+|Q[1-4]\s+|H[12]\s+|year-end\s+|the\s+end\s+of\s+)?20\d\d)/i.exec(String(s || ''));
    if (m) return m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase() + ' ' + m[2];
    if (/profitab|cash[- ]flow positive|self-fund/i.test(String(s || ''))) return 'Self-funding';
    return has(s) ? 'See notes below' : '–';
  }
  // "Q4 2027 (estimated; no PDUFA date yet)" -> main label "Q4 2027", remainder as the small line.
  function splitLabel(k) {
    var full = has(k.dateLabel) ? String(k.dateLabel).trim() : fmtDate(k.date);
    var m = /^(.{3,30}?)\s*[(;:,]\s*(.+?)\)?$/.exec(full);
    if (m && full.length > 24) return { main: m[1].trim(), rest: clip(m[2], 70) };
    return { main: clip(full, 30), rest: '' };
  }
  function whenCell(k, passed) {
    var p = splitLabel(k);
    var small = passed ? 'Date passed: check outcome' : (p.rest || (k.certainty === 'estimated' ? 'Estimated timing' : ''));
    return [h('div', { class: 'nowrap' }, importanceDot(k.importance), p.main), small ? h('div', { class: 'l2', text: small }) : null];
  }

  // ---------- user edits (this browser only) ----------
  var STORE_KEY = 'bt.overrides.v1';
  var store = (function () { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (e) { return {}; } })();
  function saveStore() { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* private mode: edits last for the session */ } }
  function editsOf(ticker) { return store[ticker] || { assets: {} }; }
  function hasEdits(ticker) {
    var e = store[ticker];
    return !!e && (e.discountRatePct != null || Object.keys(e.assets || {}).length > 0);
  }
  function setAssetEdit(ticker, assetId, key, value, original) {
    var e = store[ticker] || (store[ticker] = { assets: {} });
    e.assets = e.assets || {};
    var a = e.assets[assetId] || (e.assets[assetId] = {});
    if (value == null || value === original) delete a[key]; else a[key] = value;
    if (!Object.keys(a).length) delete e.assets[assetId];
    if (!Object.keys(e.assets).length && e.discountRatePct == null) delete store[ticker];
    saveStore();
  }
  function setRateEdit(ticker, value, original) {
    var e = store[ticker] || (store[ticker] = { assets: {} });
    if (value == null || Math.abs(value - original) < 1e-6) delete e.discountRatePct; else e.discountRatePct = value;
    if (!Object.keys(e.assets || {}).length && e.discountRatePct == null) delete store[ticker];
    saveStore();
  }

  // ---------- valuation ----------
  // When a live quote was made, as a New York day and hour. The standalone server (Yahoo) sends the day as `date`; the terminal's feed
  // sends the time of the last trade as `ts`. Null when the quote says nothing about its time.
  var NY_TIME = null;
  try { NY_TIME = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }); } catch (e) { /* no time zone data: quotes carry no day */ }
  function quoteTime(q) {
    if (q.date) return { day: String(q.date).slice(0, 10), hour: null };
    var t = q.ts ? new Date(q.ts) : null;
    if (!t || isNaN(t.getTime()) || !NY_TIME) return null;
    var p = {};
    NY_TIME.formatToParts(t).forEach(function (x) { p[x.type] = x.value; });
    return { day: p.year + '-' + p.month + '-' + p.day, hour: Number(p.hour) };
  }
  // A live quote that can stand in for the snapshot price: a number, and not older than the snapshot, which is the closing price of
  // market.priceDate. The terminal's feed is one exchange, so a thinly traded name can have a last trade from days ago, or from before
  // that day's close; neither is newer than the snapshot.
  function liveQuote(c) {
    var q = LIVE.quotes[c.ticker];
    if (!q || !isNum(q.price)) return null;
    var at = quoteTime(q), snap = c.market.priceDate;
    if (at && snap && (at.day < snap || (at.day === snap && at.hour != null && at.hour < 16))) return null;
    return { price: q.price, day: at ? at.day : null };
  }
  function withLive(c) {
    var q = liveQuote(c);
    if (!q) return c;
    var m = Object.assign({}, c.market, { price: q.price, priceDate: q.day });   // no date is shown under a price that did not say when it traded
    if (isNum(c.market.sharesBasicM)) m.marketCapUSDm = q.price * c.market.sharesBasicM;
    return Object.assign({}, c, { market: m });
  }
  // A company re-priced after the tracker's price date, because news made the older close misleading, says so on its row and in the top line.
  function pricedLate(c) { return !!(c && c.market && has(c.market.priceDate) && c.market.priceDate !== (META.priceDate || META.asOf)) && !liveQuote(c); }
  function lateNote(c) { return pricedLate(c) ? ' · price at ' + fmtDate(c.market.priceDate) : ''; }
  function valuationOpts(c) {
    var e = editsOf(c.ticker);
    return {
      discountRate: e.discountRatePct != null ? e.discountRatePct / 100 : undefined,
      overrides: e.assets || {}
    };
  }
  function valuationOf(c) { return RNPV.valueCompany(withLive(c), valuationOpts(c)); }
  // Price check (js/pricecheck.js): the same company, price and engine call as valuationOf, worked out once per company and kept
  // until its price or this browser's edits to it change, so redrawing a list does not work it out again.
  var pcCache = {};
  function priceCheckOf(c) {
    if (typeof PriceCheck === 'undefined') return null;
    var eff = withLive(c), key = eff.market.price + '|' + JSON.stringify(store[c.ticker] || null);
    var hit = pcCache[c.ticker];
    if (hit && hit.key === key) return hit.r;
    var r = PriceCheck.compute(eff, valuationOpts(c));
    pcCache[c.ticker] = { key: key, r: r };
    return r;
  }
  function assetOf(c, id) { return (c.assets || []).filter(function (a) { return a.id === id; })[0] || null; }
  function isPassed(k) { var d = parseISO(k.windowEnd || k.date); return !!d && d < today(); }
  function byDate(a, b) { return String(a.date || '9999').localeCompare(String(b.date || '9999')); }
  function upcoming(c) { return (c.catalysts || []).filter(function (k) { return !isPassed(k); }).sort(byDate); }
  // The lead drug is the one worth most on the model. Where no drug has a positive value (on every line the
  // development cost outweighs the odds-weighted reward), it is the one that would be worth most if it worked;
  // otherwise the least negative line would be named, which is usually a small follow-on use.
  function leadAsset(c, val) {
    var best = null, bv = -Infinity;
    (c.assets || []).forEach(function (a) { var v = val.byId[a.id]; if (v && v.rNPV > bv) { bv = v.rNPV; best = a; } });
    if (best && bv <= 0) {
      var bu = -Infinity;
      (c.assets || []).forEach(function (a) { var v = val.byId[a.id]; if (v && isNum(v.unriskedNPV) && v.unriskedNPV > bu) { bu = v.unriskedNPV; best = a; } });
    }
    return best;
  }
  // The next decisive event for each asset: its first upcoming high-importance catalyst,
  // or the first medium one if none is high. The model move is shown on that event only.
  function keyCatalysts(c) {
    var map = {}, up = upcoming(c);
    up.forEach(function (k) { if (k.assetId && k.importance === 'high' && !map[k.assetId]) map[k.assetId] = k; });
    up.forEach(function (k) { if (k.assetId && k.importance === 'medium' && !map[k.assetId]) map[k.assetId] = k; });
    return map;
  }
  // The decisive event shows the probability the model uses for that drug, so the
  // probability and the model move on the same row always agree. Other events show their own.
  function catalystPos(c, k, keys) {
    var a = assetOf(c, k.assetId);
    if (a && a.stage !== 'Approved' && a.pos && keys[k.assetId] === k && isNum(a.pos.nextCatalystPct)) {
      var e = (editsOf(c.ticker).assets || {})[a.id];
      return e && e.nextCatalystPct != null ? e.nextCatalystPct : a.pos.nextCatalystPct;
    }
    return isNum(k.posPct) ? k.posPct : null;
  }
  function modelMove(c, k, keys, val) { // { hit, miss } in USD per share, or null
    var a = assetOf(c, k.assetId), v = a ? val.byId[a.id] : null;
    if (!a || !v || a.stage === 'Approved' || keys[k.assetId] !== k || !isNum(v.hitPerShare)) return null;
    return { hit: v.hitPerShare, miss: v.missPerShare };
  }
  function scenarioLink(c, a) {
    return h('a', {href:'#/analysis/scenarios/' + encodeURIComponent(c.ticker) + '/' + encodeURIComponent(a.id), text:'Test scenarios →'});
  }

  // ---------- shared pieces ----------
  function stageChip(stage) { return h('span', { class: 'chip', text: stage || '–' }); }
  function meter(pct) {
    if (!isNum(pct)) return h('span', { class: 'muted', text: '–' });
    return h('span', { class: 'meter' },
      h('span', { class: 'track' }, h('span', { class: 'fill', style: 'width:' + Math.max(0, Math.min(100, pct)) + '%' })),
      h('span', { class: 'num', text: fmtPct(pct) }));
  }
  function delta(frac) { // fraction, e.g. 0.32 = +32%
    if (!isNum(frac)) return h('span', { class: 'muted', text: '–' });
    var w = Math.min(100, Math.abs(frac) * 100) / 100 * 50;
    return h('span', { class: 'delta' },
      h('span', { class: 'num', text: fmtSignedPct(frac * 100) }),
      h('span', { class: 'axis' }, h('i', { class: frac >= 0 ? 'up' : 'down', style: 'width:' + w.toFixed(1) + '%' })));
  }
  function importanceDot(level) { return h('span', { class: 'imp ' + (level || 'medium'), title: (level || 'medium') + ' importance' }); }
  var VERDICT_CLASS = { 'Best-in-class potential': 'v-best', 'Differentiated': 'v-diff', 'Comparable': 'v-comp', 'Behind': 'v-behind', 'Too early to call': 'v-early' };
  function verdictTag(v) { return h('span', { class: 'tag ' + (VERDICT_CLASS[v] || 'v-early'), text: v || 'Too early to call' }); }
  function sourceList(sources) {
    var ul = h('ul', { class: 'srcs' });
    (sources || []).forEach(function (s) {
      if (!s || !has(s.url)) return;
      var safe = /^https?:\/\//i.test(s.url);
      ul.appendChild(h('li', null,
        safe ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.name || s.url }) : (s.name || ''),
        has(s.date) ? ' (' + s.date + ')' : ''));
    });
    return ul;
  }
  function tipSpan(text, tip) { return h('span', { class: 'has-tip', 'data-tip': tip, tabindex: '0', text: text }); }
  function section(title, lede) {
    var s = h('section', { class: 'section' }, h('h2', { text: title }));
    if (lede) s.appendChild(h('p', { class: 'lede', text: lede }));
    for (var i = 2; i < arguments.length; i++) add(s, arguments[i]);
    return s;
  }
  function kv(pairs) {
    var dl = h('dl', { class: 'kv' });
    pairs.forEach(function (p) {
      if (!p || !has(p[1])) return;
      dl.appendChild(h('dt', { text: p[0] }));
      var dd = h('dd'); add(dd, p[1]); dl.appendChild(dd);
    });
    return dl;
  }
  function list(items) {
    var ul = h('ul', { class: 'list' });
    (items || []).forEach(function (t) { if (has(t)) ul.appendChild(h('li', { text: t })); });
    return ul;
  }
  // Inside the terminal the page sits in a frame and the terminal keeps the history: it mirrors this page's route in its own address
  // (src/pages/BiotechSector.tsx in the terminal). So the frame replaces its address instead of adding history entries of its own,
  // which would be left behind as dead Back steps whenever the frame is rebuilt. Standalone, each route is an ordinary history entry.
  var IN_TERMINAL = location.pathname.indexOf('/research/sectors/biotech/') === 0;
  var EMBEDDED = IN_TERMINAL && window.parent !== window;
  // ownMove: the next change of route was made here (a click), not by the terminal's Back or Forward. seenScroll: how far each route was
  // scrolled when it was left, so Back and Forward can return there (the frame has no history entries of its own for the browser to use).
  var ownMove = false, seenScroll = {};
  // The list a company page was opened from, when it was the value screen or the catalyst tab: the page's link back and its lit tab
  // follow it. From anywhere else, or on a direct link, a company page belongs to the Companies list.
  var listFrom = null;
  function routeKey(hash) { return hash === '' || hash === '#' || hash === '#/' ? '#/companies' : hash; }
  function go(hash) {
    if (!EMBEDDED) { location.hash = hash; return; }
    if (hash === location.hash) return;
    ownMove = true;
    location.replace(hash);
    window.dispatchEvent(new CustomEvent('tracker-route'));   // tells the terminal, which records the view in its own address
  }
  // Re-render in place and keep the reader's spot: page scroll, sideways table scroll, the sections
  // they opened (<details>, matched by the summary line and, where several share a line, by their
  // order) and keyboard focus (matched through the data-fk attribute on controls).
  function rerender(render) {
    var FOCUSABLE = 'a[href],button,input,select,textarea,[tabindex]';
    var act = document.activeElement;
    var inView = act && view.contains(act);
    var fk = inView && act.getAttribute ? act.getAttribute('data-fk') : null;
    // Controls without a key (plain links) are matched by their position among focusable elements.
    var pos = inView && !fk ? Array.prototype.indexOf.call(view.querySelectorAll(FOCUSABLE), act) : -1;
    var count = view.querySelectorAll(FOCUSABLE).length;
    var y = window.scrollY;
    var lefts = Array.prototype.map.call(view.querySelectorAll('.table-wrap'), function (w) { return w.scrollLeft; });
    var sections = function () {
      var seen = Object.create(null);
      return Array.prototype.map.call(view.querySelectorAll('details'), function (d) {
        var s = d.firstElementChild, line = s && s.tagName === 'SUMMARY' ? s.textContent : '';
        seen[line] = (seen[line] || 0) + 1;
        return { el: d, key: seen[line] + '|' + line };
      });
    };
    var opened = Object.create(null);
    sections().forEach(function (x) { if (x.el.open) opened[x.key] = true; });
    render();
    sections().forEach(function (x) { if (opened[x.key]) x.el.open = true; });
    Array.prototype.forEach.call(view.querySelectorAll('.table-wrap'), function (w, i) { if (lefts[i]) w.scrollLeft = lefts[i]; });
    window.scrollTo(0, y);
    var target = null;
    if (fk) {
      var all = view.querySelectorAll('[data-fk]');
      for (var i = 0; i < all.length; i++) if (all[i].getAttribute('data-fk') === fk) { target = all[i]; break; }
    } else if (pos >= 0) {
      var now = view.querySelectorAll(FOCUSABLE);
      if (now.length === count) target = now[pos]; // same layout, so the same slot is the same control
    }
    if (target) { try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); } }
  }
  // ---------- section menu (phones) ----------
  // On a narrow screen the section tabs would fill half of it, so they fold away behind one button that names the current
  // section (css/styles.css). On a wide screen the button is not shown and the tabs are always there.
  var topBar = document.querySelector('.top'), menuBtn = document.getElementById('menu-btn');
  function closeMenu() { if (topBar) topBar.classList.remove('open'); if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false'); }
  function showSection() {
    var cur = document.querySelector('.tab[aria-current="page"]');
    if (menuBtn) menuBtn.textContent = cur ? cur.textContent : 'Sections';
    closeMenu();
  }
  if (menuBtn && topBar) {
    menuBtn.addEventListener('click', function () { menuBtn.setAttribute('aria-expanded', topBar.classList.toggle('open') ? 'true' : 'false'); });
    topBar.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('.tab, .brand')) closeMenu(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
  }
  function clickable(tr, hash) {
    tr.className += ' click';
    tr.tabIndex = 0;
    tr.addEventListener('click', function (e) { if (!e.target.closest('a,input,button')) go(hash); });
    tr.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target === tr) go(hash); });
    return tr;
  }
  function mount(node, tab) {
    LIVE.redraw = false;   // a full render shows the current prices
    charts.forEach(function (c) { try { c && c.destroy && c.destroy(); } catch (e) { /* chart already gone */ } });
    charts = [];
    view.textContent = '';
    view.appendChild(node);
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      if (t.getAttribute('data-tab') === tab) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    showSection();
    renderMeta();
  }
  function renderMeta() {
    var el = document.getElementById('top-meta');
    el.textContent = '';
    var priceTxt = 'prices at ' + fmtDate(META.priceDate || META.asOf) + ' close';
    var late = COMPANIES.filter(pricedLate);
    if (late.length) priceTxt += late.length <= 3 ? ' (' + late.map(function (c) { return c.ticker + ' at ' + fmtDate(c.market.priceDate); }).join(', ') + ')' : ' (' + late.length + ' companies at a later close)';
    if (LIVE.on) priceTxt = (LIVE.count < COMPANIES.length ? 'live prices for ' + LIVE.count + ' of ' + COMPANIES.length : 'prices live') + ', fetched ' + LIVE.at;
    // The daily update (scripts/rnpv-daily-prompt.md) reads each evening's news after the research date: its last logged day is shown.
    var lastNews = (BT.changes || []).reduce(function (m, e) { return e && e.date > m ? e.date : m; }, '');
    add(el, [h('span', { class: 'dot' + (LIVE.on ? ' live' : '') }), 'Research as of ' + fmtDate(META.asOf) + (lastNews ? ' · news read to ' + fmtDate(lastNews) : '') + ' · ' + priceTxt]);
    if (LIVE.on && LIVE.source) el.title = 'Live prices: ' + LIVE.source; else el.removeAttribute('title');
  }

  // ---------- companies: every researched company, by upside (the home page) ----------
  // Every company in COMPANIES has a full research record with each of its drugs valued, so each has an rNPV per share. The list is
  // sorted by that value against the price, with the two harsher readings beside it (README, "Stress test and value after costs").
  var homeSort = { key: 'upside', dir: -1 };
  var homeFind = '';   // what is typed in the search box; kept while the page is open, so sorting or opening a company and coming back does not clear it
  function homeCols() {   // built on demand: the tips and helpers it names are defined further down
    return [
      { key: 'name', label: 'Company', get: function (r) { return r.c.name.toLowerCase(); } },
      { key: 'mcap', label: 'Market cap', cls: 'r', get: function (r) { return r.mcap; } },
      { key: 'price', label: 'Price', cls: 'r', get: function (r) { return r.price; } },
      { key: 'value', label: 'rNPV / share', cls: 'r', tip: 'Sum of risk-adjusted asset values plus net cash, per diluted share. Open a company to see and edit the inputs.', get: function (r) { return r.val.perShare; } },
      { key: 'upside', label: 'vs price', cls: 'r', tip: 'rNPV per share against the share price. A model output, not a price target.', get: function (r) { return r.val.upside; } },
      { key: 'costs', label: 'After costs', cls: 'r', tip: COSTS_TIP, get: function (r) { var k = afterCosts(r.val); return k ? k.upside : null; } },
      { key: 'stress', label: 'Stress test', cls: 'r', tip: STRESS_TIP, get: function (r) { var st = r.val.stress; return st && isNum(st.upside) ? st.upside : null; } },
      { key: 'lead', label: 'Value rests on', tip: 'The drug with the largest value in the model, and its share of the value of all the drugs.', get: function (r) { return r.lead ? r.lead.drug.toLowerCase() : null; } },
      { key: 'next', label: 'Next major catalyst', tip: 'The next high-importance event still ahead.', get: function (r) { return r.next ? (r.next.date || '9999') : null; } }
    ];
  }
  function viewCompanies() {
    var root = h('div');
    var rows = deepRows();   // every company with a model value, at live prices where there are any, with this browser's edits
    var nAssets = COMPANIES.reduce(function (s, c) { return s + (c.assets || []).length; }, 0);
    var nBelow = rows.filter(function (r) { return r.val.upside > 0; }).length, nOwn = COMPANIES.length - RANKED.length;
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', { text: 'All ' + rows.length + ' researched companies, by upside to rNPV' }),
      h('span', { class: 'sub', text: nAssets + ' drug programs valued · ' + nBelow + ' companies priced below rNPV' })));
    root.appendChild(h('div',{class:'cv-shortcuts'},
      h('a',{href:'#/coverage/companies',text:'Coverage additions →'}),
      h('a',{href:'#/coverage/technology',text:'Next-generation medicines →'}),
      h('a',{href:'#/coverage/commercial',text:'Commercial stage →'})));
    if (!rows.length) { root.appendChild(h('p', { class: 'empty', text: 'No company data loaded yet.' })); return mount(root, 'companies'); }
    add(root, eventLine());
    root.appendChild(h('p', { class: 'prose', text: 'Every company with a full research record, each of its drugs valued, sorted by rNPV per share against the share price. After costs and Stress test are two harsher readings of the same gap; click a column heading to sort by it.' + (nOwn ? ' A positive gap is common here and is not a signal by itself: ' + nOwn + ' of these companies were added because they looked cheap.' : '') }));
    if (rows.length < COMPANIES.length) root.appendChild(h('p', { class: 'note', text: (COMPANIES.length - rows.length) + ' tracked companies have no model value at these prices and are not listed.' }));
    var cols = homeCols(), col = cols.filter(function (c) { return c.key === homeSort.key; })[0] || cols[4];
    rows.sort(function (a, b) {
      var x = col.get(a), y = col.get(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * homeSort.dir;
    });
    var thead = h('tr', null, h('th', { class: 'rank', scope: 'col', text: '#' }));
    cols.forEach(function (c) {
      var on = homeSort.key === c.key;
      var th = h('th', { class: 'sortable ' + (c.cls || ''), scope: 'col', tabindex: '0', 'data-fk': 'home:' + c.key, 'aria-sort': on ? (homeSort.dir > 0 ? 'ascending' : 'descending') : null },
        c.tip ? h('span', { class: 'has-tip', 'data-tip': c.tip, text: c.label }) : c.label,
        h('span', { class: 'arrow', text: on ? (homeSort.dir > 0 ? '↑' : '↓') : '' }));
      var act = function () {
        if (on) homeSort.dir = -homeSort.dir;
        else { homeSort.key = c.key; homeSort.dir = (c.key === 'name' || c.key === 'lead' || c.key === 'next') ? 1 : -1; }
        rerender(viewCompanies);
      };
      th.addEventListener('click', act);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
      thead.appendChild(th);
    });
    var tbody = h('tbody'), items = [];
    rows.forEach(function (r, i) {
      var c = r.c, areas = c.therapeuticAreas || [];
      var hit = h('div', { class: 'l2 hit', hidden: true });   // names what a search matched, when it is not in the two lines above it
      var tr = clickable(h('tr', null,
        h('td', { class: 'rank num', text: i + 1 }),
        h('td', null,
          h('div', { class: 'l1' }, c.name, ' ', h('span', { class: 'tick muted', text: c.ticker })),
          h('div', { class: 'l2', text: areas.slice(0, 2).map(function (x) { return clip(x, 30); }).join(' · ') + (hasEdits(c.ticker) ? ' · edited' : '') + lateNote(c) }),
          hit),
        h('td', { class: 'r num', text: fmtM(r.mcap) }),
        h('td', { class: 'r num', text: fmtPrice(r.price) }),
        h('td', { class: 'r num', text: fmtPrice(r.val.perShare) }),
        h('td', { class: 'r' }, delta(r.val.upside)),
        h('td', { class: 'r' }, costsCell(r.val)),
        h('td', { class: 'r' }, stressCell(r.val)),
        h('td', { class: 'lead' }, r.lead ? [h('div', { class: 'l1', text: clip(r.lead.drug, 30) }), h('div', { class: 'l2', title: r.lead.indication, text: shortIndication(r.lead.indication) + (isNum(r.leadShare) ? ' · ' + fmtPct(r.leadShare * 100) + ' of drug value' : '') })] : '–'),
        h('td', { class: 'when' }, r.next ? [h('div', { class: 'l1 nowrap' }, importanceDot(r.next.importance), splitLabel(r.next).main), h('div', { class: 'l2', title: r.next.event, text: clip(r.next.event, 90) })] : h('span', { class: 'muted', text: 'None dated' }))),
        '#/company/' + encodeURIComponent(c.ticker));
      tbody.appendChild(tr);
      items.push({
        tr: tr, hit: hit, c: c,
        shown: (c.name + ' ' + c.ticker + ' ' + areas.slice(0, 2).join(' ')).toLowerCase(),   // what the row already shows
        more: (c.assets || []).map(function (a) { return { label: clip(a.drug, 30) + ' · ' + shortIndication(a.indication), hay: [a.drug, a.brand, a.codes, a.indication, a.target].filter(Boolean).join(' ').toLowerCase() }; })
          .concat(areas.slice(2).map(function (x) { return { label: x, hay: x.toLowerCase() }; }))
      });
    });
    // The search box hides the rows that do not match and leaves the rest where they are, so # stays a company's place in the full list.
    var wrap = h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, thead), tbody));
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
      var fp = (VALUE.firstPass || []).filter(function (r) { var s = ((r.name || '') + ' ' + r.ticker).toLowerCase(); return !r.deep && terms.every(function (t) { return s.indexOf(t) >= 0; }); });
      none.textContent = 'No researched company matches “' + homeFind.trim() + '”. ';
      if (fp.length) {
        none.appendChild(document.createTextNode('The first-pass list on the '));
        none.appendChild(h('a', { href: '#/value', text: 'Value screen' }));
        none.appendChild(document.createTextNode(' has ' + fp.slice(0, 3).map(function (r) { return r.name + ' (' + r.ticker + ')'; }).join(', ') + (fp.length > 3 ? ' and ' + (fp.length - 3) + ' more' : '') + ': a quick model value, not full research.'));
      } else {
        // a company the first pass looked at and left out (being acquired, a shell, not a drug business): say why instead of "not covered"
        var left = (VALUE.excluded || []).filter(function (x) { var s = ((x.name || '') + ' ' + x.ticker).toLowerCase(); return terms.every(function (t) { return s.indexOf(t) >= 0; }); });
        if (left.length) none.appendChild(document.createTextNode(left.slice(0, 2).map(function (x) { return x.name + ' (' + x.ticker + ') was looked at for the first-pass list and left out' + (has(x.reason) ? ': ' + String(x.reason).replace(/[\s.]+$/, '') : '') + '.'; }).join(' ')));
        else none.appendChild(document.createTextNode('The first-pass list on the Value screen has no match either, so the tracker does not cover it.'));
      }
    };
    find.addEventListener('input', function () { homeFind = find.value; applyFind(); });
    find.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && only) go('#/company/' + encodeURIComponent(only.c.ticker));
      else if (e.key === 'Escape' && homeFind) { e.preventDefault(); find.value = homeFind = ''; applyFind(); }
    });
    root.appendChild(h('div', { class: 'bar' }, h('label', null, h('span', { class: 'ctl-label', text: 'Find a company' }), find), count));
    root.appendChild(none);
    root.appendChild(wrap);
    applyFind();
    root.appendChild(h('p', { class: 'note', text: 'rNPV per share is the risk-adjusted value of the drugs plus net cash, per diluted share: this tracker\'s model estimate from the inputs on each company page. The gap to the price is a model output, not a price target, and the Value screen tab gives the reason behind each price. After costs takes off the spending the model leaves out; a dash there means the record has no cost estimate. The stress test cuts the odds of approval and the commercial value of every drug. Figures use live prices when they are available, and your edits on company pages. It is research for discussion, not investment advice.' }));
    mount(root, 'companies');
  }

  // ---------- catalyst tab: ranked list ----------
  var sortState = { key: 'rank', dir: 1 };
  var subView = 'list';
  var calFilter = { importance: 'major', type: 'all', passed: false };

  function companyRows() {
    return RANKED.map(function (c) {
      var val = valuationOf(c), eff = withLive(c), up = upcoming(c), keys = keyCatalysts(c);
      var next = up.filter(function (k) { return k.importance === 'high'; })[0] || up.filter(function (k) { return k.importance !== 'low'; })[0] || up[0] || null;
      return {
        c: c, val: val, price: eff.market.price, mcap: eff.market.marketCapUSDm,
        lead: leadAsset(c, val), next: next,
        pNext: next ? catalystPos(c, next, keys) : null,
        nCat: up.filter(function (k) { return k.importance !== 'low'; }).length
      };
    });
  }
  var COLS = [
    { key: 'rank', label: '#', cls: 'rank', get: function (r) { return r.c.rank; } },
    { key: 'name', label: 'Company', get: function (r) { return r.c.name.toLowerCase(); } },
    { key: 'mcap', label: 'Market cap', cls: 'r', get: function (r) { return r.mcap; } },
    { key: 'price', label: 'Price', cls: 'r', get: function (r) { return r.price; } },
    { key: 'value', label: 'rNPV / share', cls: 'r', tip: 'Sum of risk-adjusted asset values plus net cash, per diluted share. Open a company to see and edit the inputs.', get: function (r) { return r.val.perShare; } },
    { key: 'upside', label: 'vs price', cls: 'r', tip: 'rNPV per share against the share price. A model output, not a price target.', get: function (r) { return r.val.upside; } },
    { key: 'lead', label: 'Largest asset', get: function (r) { return r.lead ? r.lead.drug.toLowerCase() : ''; } },
    { key: 'next', label: 'Next major catalyst', tip: 'The next high-importance event still ahead. The Catalyst calendar lists every event.', get: function (r) { return r.next ? r.next.date : '9999'; } },
    { key: 'pnext', label: 'P(success)', tip: 'Estimated probability that the next catalyst is positive.', get: function (r) { return r.pNext; } },
    { key: 'ncat', label: 'Catalysts', cls: 'r', tip: 'High and medium importance events still ahead, through ' + fmtDate(META.windowEnd) + '.', get: function (r) { return r.nCat; } }
  ];

  function viewCatalyst(sub, id) {
    if (sub === 'calendar' || sub === 'list' || (sub === 'events' && EVENTS.length)) subView = sub;
    var root = h('div');
    var ev = subView === 'events' ? (eventById(id) || eventNow()) : null;
    var nAssets = RANKED.reduce(function (s, c) { return s + (c.assets || []).length; }, 0);
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', { text: ev ? ev.name + ': event brief' : subView === 'calendar' ? 'Catalyst calendar' : 'Top ' + RANKED.length + ' catalyst-driven biotech stocks' }),
      h('span', { class: 'sub', text: ev ? [fmtSpan(ev.start, ev.end), ev.place, eventWhen(ev), has(ev.asOf) ? 'written ' + fmtDate(ev.asOf) : ''].filter(has).join(' · ')
        : nAssets + ' drug programs valued · ' + CATEGORIES.length + ' therapeutic classes compared · catalysts through ' + fmtDate(META.windowEnd) })));
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'View' },
      h('button', { type: 'button', 'aria-pressed': String(subView === 'list'), text: 'Ranked list', onclick: function () { if (subView !== 'list') go('#/catalyst/list'); } }),
      h('button', { type: 'button', 'aria-pressed': String(subView === 'calendar'), text: 'Catalyst calendar', onclick: function () { if (subView !== 'calendar') go('#/catalyst/calendar'); } }),
      EVENTS.length ? h('button', { type: 'button', 'aria-pressed': String(subView === 'events'), text: 'Event briefs', onclick: function () { if (subView !== 'events') go('#/catalyst/events'); } }) : null);
    var bar = h('div', { class: 'bar' }, seg);
    root.appendChild(bar);
    if (ev) { buildEvent(root, bar, ev); return mount(root, 'catalyst'); }
    if (!RANKED.length) { root.appendChild(h('p', { class: 'empty', text: 'No company data loaded yet.' })); return mount(root, 'catalyst'); }
    if (subView === 'calendar') buildCalendar(root, bar); else buildRanked(root);
    mount(root, 'catalyst');
  }

  function buildRanked(root) {
    var rows = companyRows();
    var col = COLS.filter(function (c) { return c.key === sortState.key; })[0] || COLS[0];
    rows.sort(function (a, b) {
      var x = col.get(a), y = col.get(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * sortState.dir;
    });
    var thead = h('tr');
    COLS.forEach(function (c) {
      var th = h('th', { class: 'sortable ' + (c.cls || ''), scope: 'col', tabindex: '0', 'data-fk': 'sort:' + c.key, 'aria-sort': sortState.key === c.key ? (sortState.dir > 0 ? 'ascending' : 'descending') : null },
        c.tip ? h('span', { class: 'has-tip', 'data-tip': c.tip, text: c.label }) : c.label,
        h('span', { class: 'arrow', text: sortState.key === c.key ? (sortState.dir > 0 ? '↑' : '↓') : '' }));
      var act = function () {
        if (sortState.key === c.key) sortState.dir = -sortState.dir;
        else { sortState.key = c.key; sortState.dir = (c.key === 'rank' || c.key === 'name' || c.key === 'next' || c.key === 'lead') ? 1 : -1; }
        rerender(function () { viewCatalyst('list'); });
      };
      th.addEventListener('click', act);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
      thead.appendChild(th);
    });
    var tbody = h('tbody');
    rows.forEach(function (r) {
      var c = r.c;
      var tr = h('tr', null,
        h('td', { class: 'rank num', text: c.rank }),
        h('td', null,
          h('div', { class: 'l1' }, c.name, ' ', h('span', { class: 'tick muted', text: c.ticker })),
          h('div', { class: 'l2', text: (c.therapeuticAreas || []).slice(0, 2).map(function (x) { return clip(x, 30); }).join(' · ') + (hasEdits(c.ticker) ? ' · edited' : '') + lateNote(c) })),
        h('td', { class: 'r num', text: fmtM(r.mcap) }),
        h('td', { class: 'r num', text: fmtPrice(r.price) }),
        h('td', { class: 'r num', text: fmtPrice(r.val.perShare) }),
        h('td', { class: 'r' }, delta(r.val.upside)),
        h('td', { class: 'lead' }, r.lead ? [h('div', { class: 'l1', text: clip(r.lead.drug, 30) }), h('div', { class: 'l2', title: r.lead.indication, text: shortIndication(r.lead.indication) + ' · ' + r.lead.stage })] : '–'),
        h('td', { class: 'wide' }, r.next ? [h('div', { class: 'l1 nowrap' }, importanceDot(r.next.importance), splitLabel(r.next).main), h('div', { class: 'l2', title: r.next.event, text: clip(r.next.event, 120) })] : h('span', { class: 'muted', text: 'None dated' })),
        h('td', null, meter(r.pNext)),
        h('td', { class: 'r num', text: r.nCat }));
      tbody.appendChild(clickable(tr, '#/company/' + encodeURIComponent(c.ticker)));
    });
    root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, thead), tbody)));
    root.appendChild(h('p', { class: 'note', text: 'Ranked by catalyst significance: size of the event against market value, probability of success, how soon and how many, and standing against competing drugs. rNPV per share is this tracker\'s model estimate from the inputs on each company page. It is research for discussion, not investment advice.' }));
  }

  // ---------- catalyst tab: catalyst calendar ----------
  function typeGroup(t) {
    var s = String(t || '').toLowerCase();
    if (/pdufa|fda|approval|decision|adcomm|advisory/.test(s)) return 'fda';
    if (/readout|data|topline|interim|results/.test(s)) return 'readout';
    return 'other';
  }
  function buildCalendar(root, bar) {
    function segOf(label, key, opts) {
      var s = h('div', { class: 'seg', role: 'group', 'aria-label': label });
      opts.forEach(function (o) {
        s.appendChild(h('button', { type: 'button', 'data-fk': 'cal:' + key + ':' + o[0], 'aria-pressed': String(calFilter[key] === o[0]), text: o[1], onclick: function () { calFilter[key] = o[0]; rerender(function () { viewCatalyst('calendar'); }); } }));
      });
      return h('span', null, h('span', { class: 'ctl-label', text: label }), s);
    }
    bar.appendChild(segOf('Importance', 'importance', [['high', 'High only'], ['major', 'High and medium'], ['all', 'All']]));
    bar.appendChild(segOf('Type', 'type', [['all', 'All'], ['fda', 'FDA decisions'], ['readout', 'Trial readouts'], ['other', 'Other']]));
    bar.appendChild(segOf('Passed dates', 'passed', [[false, 'Hide'], [true, 'Show']]));

    var items = [];
    RANKED.forEach(function (c) {
      var val = valuationOf(c), keys = keyCatalysts(c);
      (c.catalysts || []).forEach(function (k) {
        items.push({ c: c, k: k, a: assetOf(c, k.assetId), val: val, pos: catalystPos(c, k, keys), move: modelMove(c, k, keys, val), passed: isPassed(k) });
      });
    });
    items = items.filter(function (it) {
      if (!calFilter.passed && it.passed) return false;
      if (calFilter.importance === 'high' && it.k.importance !== 'high') return false;
      if (calFilter.importance === 'major' && it.k.importance === 'low') return false;
      if (calFilter.type !== 'all' && typeGroup(it.k.type) !== calFilter.type) return false;
      return true;
    }).sort(function (x, y) { return byDate(x.k, y.k); });
    if (!items.length) { root.appendChild(h('p', { class: 'empty', text: 'No catalysts match these filters.' })); return; }

    var groups = [], idx = {};
    items.forEach(function (it) {
      var q = quarterOf(it.k.date);
      if (!idx[q]) { idx[q] = { q: q, items: [] }; groups.push(idx[q]); }
      idx[q].items.push(it);
    });
    groups.forEach(function (g) {
      var tbody = h('tbody');
      g.items.forEach(function (it) {
        var k = it.k, c = it.c;
        var base = it.val.perShare;
        var hit = it.move && isNum(base) && base > 0 ? it.move.hit / base : null;
        var miss = it.move && isNum(base) && base > 0 ? it.move.miss / base : null;
        var tr = h('tr', { class: it.passed ? 'passed' : '' },
          h('td', { class: 'when' }, whenCell(k, it.passed)),
          h('td', null, h('div', { class: 'l1' }, h('span', { class: 'tick', text: c.ticker })), h('div', { class: 'l2', text: clip(c.name, 28) })),
          h('td', { class: 'text' }, h('div', { class: 'l1', text: k.event }), it.a ? h('div', { class: 'l2', text: clip(it.a.drug, 30) + ' · ' + shortIndication(it.a.indication) }) : null,
            it.move && scenarioLink(c, it.a)),
          h('td', null, h('span', { class: 'chip', text: k.type || 'Event' })),
          h('td', null, meter(it.pos)),
          h('td', { class: 'r num nowrap', text: isNum(hit) && isNum(miss) ? fmtSignedPct(hit * 100) + ' / ' + fmtSignedPct(miss * 100) : '–' }),
          h('td', { class: 'text soft', text: k.winLooksLike || '' }));
        tbody.appendChild(clickable(tr, '#/company/' + encodeURIComponent(c.ticker) + (it.a ? '/' + encodeURIComponent(it.a.id) : '')));
      });
      root.appendChild(h('div', { class: 'cal-q' }, h('h2', { text: g.q + ' · ' + g.items.length + (g.items.length === 1 ? ' event' : ' events') }),
        h('div', { class: 'table-wrap', style: 'border-top:0' }, h('table', { class: 'grid' },
          h('thead', null, h('tr', null,
            h('th', { text: 'When' }), h('th', { text: 'Company' }), h('th', { text: 'Event' }), h('th', { text: 'Type' }),
            h('th', null, tipSpan('P(success)', 'Estimated probability that this event is positive.')),
            h('th', { class: 'r' }, tipSpan('Model move: hit / miss', 'Change in the company\'s rNPV per share if the event succeeds or fails, shown on the next decisive event for each drug. A success lifts the probability of approval; a failure writes the indication off.')),
            h('th', { text: 'What a win looks like' }))), tbody))));
    });
    root.appendChild(h('p', { class: 'note', text: 'Timing follows each company\'s latest guidance and moves often. Filled dot: high importance. Gray dot: medium. Open dot: low.' }));
  }

  // ---------- catalyst tab: event briefs ----------
  // One brief per meeting (data/src/events/<id>.json): the companies with the most riding on it in the order the brief ranks them, the
  // drugs most watched there, and the sessions by day. The order and the tiers are judgments written into the file with their reasons.
  // The figures beside a company with a research record (its market value, the drug's share of the model's value) are worked out here,
  // at the prices on screen, so they move with the model.
  var EVENTS = (BT.events || []).slice();
  var eventState = { open: {} };
  var EVENT_TIER = { 'High': 'v-diff', 'Medium': 'v-comp', 'Lower': 'v-early' };
  var EVENT_KNOWN = { researched: 'full record', firstpass: 'quick look only', '': 'not in the tracker' };
  var EVENT_SHARE_TIP = 'For a company with a full research record: this drug\'s rNPV, over all the uses listed for it, as a share of everything the model counts for the company (the rNPV of all its drugs plus its cash net of debt). No figure is shown where the model values the drug at nothing after its development cost. The line under it says where the drug stands in the company.';
  var EVENT_NEW_TIP = 'What kind of results the meeting adds to what was already public. Abstracts come out weeks ahead, so a first result can already be known in outline.';
  function eventById(id) { return EVENTS.filter(function (e) { return e.id === id; })[0] || null; }
  function eventNow() {   // the meeting under way or the next to open; once all are over, the latest
    var t = isoDay(today());
    return EVENTS.filter(function (e) { return e.end >= t; })[0] || EVENTS[EVENTS.length - 1] || null;
  }
  function eventWhen(ev) {
    var t = today(), a = parseISO(ev.start), b = parseISO(ev.end);
    if (!a || !b) return '';
    var toStart = Math.round((a - t) / 86400000), sinceEnd = Math.round((t - b) / 86400000);
    if (toStart > 1) return 'opens in ' + toStart + ' days';
    if (toStart === 1) return 'opens tomorrow';
    if (sinceEnd <= 0) return toStart === 0 ? 'opens today' : 'under way';
    return sinceEnd === 1 ? 'ended yesterday' : 'ended ' + sinceEnd + ' days ago';
  }
  // A pointer to the brief on the home page while its meeting is near: from three weeks before it opens to two weeks after it ends.
  function eventLine() {
    var ev = eventNow(), t = isoDay(today());
    if (!ev || t < addDays(ev.start, -21) || t > addDays(ev.end, 14)) return null;
    return h('p', { class: 'event-line' }, h('span', { class: 'chip solid', text: 'Event brief' }), ' ',
      h('a', { href: '#/catalyst/events/' + encodeURIComponent(ev.id), text: ev.name }),
      ' · ' + fmtSpan(ev.start, ev.end) + ', ' + eventWhen(ev) + ' · the companies with the most at stake and the most-watched drugs');
  }
  function presWhen(p) { return dayLabel(p.date) + (has(p.time) ? ', ' + p.time : ''); }
  function presKind(p) { return p.type + (has(p.number) ? ' ' + p.number : ''); }
  function presLink(p, text) { return has(p.url) ? h('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer', text: text }) : text; }
  function presList(ps) {
    var ul = h('ul', { class: 'list' });
    ps.forEach(function (p) { ul.appendChild(h('li', null, presWhen(p) + ' · ' + presKind(p) + (has(p.title) ? ': ' : has(p.url) ? ' · ' : ''), has(p.title) ? presLink(p, p.title) : has(p.url) ? presLink(p, 'programme') : null)); });
    return ul;
  }
  function presShort(ps) {   // the first session, and how many more there are
    return ps.length ? presWhen(ps[0]) + ' · ' + presKind(ps[0]) + (ps.length > 1 ? ' · and ' + (ps.length - 1) + ' more' : '') : '';
  }
  // The tracker's own figures for a stake in a company with a research record; null for any other company.
  function stakeModel(s) {
    var c = s.tracked === 'researched' ? byTicker[s.ticker] : null;
    if (!c) return null;
    var live = withLive(c), val = valuationOf(c), drug = 0, per = 0, n = 0;
    s.assetIds.forEach(function (id) { var v = val.byId[id]; if (v) { n++; drug += Math.max(0, v.rNPV); if (isNum(v.perShare)) per += v.perShare; } });
    var counted = val.assets.reduce(function (t, v) { return t + Math.max(0, v.rNPV); }, 0) + Math.max(0, val.netCash + val.otherAssets);
    // A drug the model values at or below nothing after its development cost shows no share: the line under the meter says where it stands.
    return { val: val, price: live.market.price, marketCap: live.market.marketCapUSDm, share: n && drug > 0 && counted > 0 ? drug / counted * 100 : null, drugPerShare: n ? per : null };
  }
  function eventRow(key, cells, colspan, detail, redraw) {   // a row that opens a detail row under it, like the first-pass rows on the value screen
    var open = !!eventState.open[key];
    var tr = h('tr', { class: 'click' + (open ? ' open' : ''), tabindex: '0', 'data-fk': 'ev:' + key, 'aria-expanded': String(open) }, cells);
    var toggle = function () { eventState.open[key] = !eventState.open[key]; rerender(redraw); };
    tr.addEventListener('click', function (e) { if (!e.target.closest('a')) toggle(); });
    tr.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === tr) { e.preventDefault(); toggle(); } });
    return open ? [tr, h('tr', { class: 'fp-detail' }, h('td', { colspan: String(colspan) }, detail()))] : [tr];
  }
  function tickLink(x) {   // a ticker that opens the company page when the tracker has one
    return x.tracked === 'researched' ? h('a', { class: 'tick', href: '#/company/' + encodeURIComponent(x.ticker), title: x.note || null, text: x.ticker }) : h('span', { class: 'tick', title: x.note || null, text: x.ticker });
  }
  function buildEvent(root, bar, ev) {
    var redraw = function () { viewCatalyst('events', ev.id); };
    if (EVENTS.length > 1) {
      var pick = h('div', { class: 'seg', role: 'group', 'aria-label': 'Meeting' });
      EVENTS.forEach(function (e) { pick.appendChild(h('button', { type: 'button', 'data-fk': 'ev:pick:' + e.id, 'aria-pressed': String(e.id === ev.id), text: e.name, onclick: function () { if (e.id !== ev.id) go('#/catalyst/events/' + encodeURIComponent(e.id)); } })); });
      bar.appendChild(h('span', null, h('span', { class: 'ctl-label', text: 'Meeting' }), pick));
    }
    if (ev.summary.length) root.appendChild(h('div', { class: 'prose' }, ev.summary.map(function (t) { return h('p', { text: t }); })));

    var fp = {};
    (VALUE.firstPass || []).forEach(function (r) { fp[r.ticker] = r; });
    if (ev.stakes.length) {
      var tb = h('tbody');
      ev.stakes.forEach(function (s, i) {
        var m = stakeModel(s), mcap = m ? m.marketCap : s.tracked === 'firstpass' && fp[s.ticker] ? fp[s.ticker].marketCapUSDm : s.marketCapUSDm;
        add(tb, eventRow(ev.id + ':s' + i, [
          h('td', { class: 'rank num', text: i + 1 }),
          h('td', null,
            h('div', { class: 'l1' }, s.company, has(s.ticker) ? [' ', h('span', { class: 'tick muted', text: s.ticker })] : null),
            h('div', { class: 'l2', text: [isNum(mcap) ? fmtM(mcap) + ' market value' : '', EVENT_KNOWN[s.tracked]].filter(has).join(' · ') })),
          h('td', { class: 'lead' }, h('div', { class: 'l1', text: s.drug }), h('div', { class: 'l2', text: s.setting })),
          h('td', { class: 'why' }, h('div', { class: 'l1', text: s.headline }), s.presentations.length ? h('div', { class: 'l2', text: presShort(s.presentations) }) : null),
          h('td', null, h('span', { class: 'chip', text: s.newData })),
          h('td', null, m && isNum(m.share) ? meter(m.share) : h('span', { class: 'muted', text: '–' }), has(s.place) ? h('div', { class: 'l2', text: s.place }) : null),
          h('td', null, h('span', { class: 'tag ' + EVENT_TIER[s.tier], text: s.tier }))
        ], 7, function () {
          var model = null;
          if (m && isNum(m.val.perShare)) {
            model = h('span', null,
              (!isNum(m.drugPerShare) ? 'Model value ' + fmtPrice(m.val.perShare) + ' a share'
                : m.drugPerShare > 0 ? 'This drug is ' + fmtPrice(m.drugPerShare) + ' of the model\'s ' + fmtPrice(m.val.perShare) + ' a share'
                : 'The model puts no value on this drug after its remaining development cost (' + fmtPrice(m.drugPerShare) + ' of its ' + fmtPrice(m.val.perShare) + ' a share)') + '; the share price is ' + fmtPrice(m.price) + '. ',
              h('a', { href: '#/company/' + encodeURIComponent(s.ticker) + (s.assetIds[0] ? '/' + encodeURIComponent(s.assetIds[0]) : ''), text: 'Company page' }));
          } else if (s.tracked === 'firstpass') {
            model = h('span', null, 'Quick look only, with no drug-by-drug research: see its row in the first pass on the ', h('a', { href: '#/value', text: 'Value screen' }), '.');
          }
          return h('div', null, kv([
            ['Why it ranks here', s.why],
            ['Already public', s.alreadyPublic],
            ['New at the meeting', s.newAtMeeting],
            ['A good outcome', s.good],
            ['A poor outcome', s.poor],
            ['Read-across', s.readAcross],
            ['Company event', s.investorEvent],
            ['In the tracker', model],
            ['Size', m ? '' : s.sizeNote],
            ['Sessions', s.presentations.length ? presList(s.presentations) : '']
          ]), sourceList(s.sources));
        }, redraw));
      });
      root.appendChild(section('Companies with the most at stake',
        'Ranked on three things, with the reasons given for each company: whether the results shown are new and bear on a decision, how much of the company the drug is, and how small or short of cash the company is. A rival\'s results can count as much as a company\'s own. Click a row for what is already public, what is new, and what a good and a poor outcome would look like.',
        h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null,
          h('th', { text: '#' }), h('th', { text: 'Company' }), h('th', { text: 'Drug' }), h('th', { text: 'At the meeting' }),
          h('th', null, tipSpan('New data', EVENT_NEW_TIP)), h('th', null, tipSpan('Share of model value', EVENT_SHARE_TIP)), h('th', { text: 'At stake' }))), tb))));
    }

    if (ev.watched.length) {
      var tw = h('tbody');
      ev.watched.forEach(function (d, i) {
        add(tw, eventRow(ev.id + ':w' + i, [
          h('td', { class: 'rank num', text: i + 1 }),
          h('td', { class: 'lead' }, h('div', { class: 'l1', text: d.drug }), h('div', { class: 'l2' }, d.owner, has(d.ticker) ? [' ', h('span', { class: 'tick', text: d.ticker })] : null)),
          h('td', { class: 'text', text: d.setting }),
          h('td', { class: 'when' }, d.presentations.length ? [h('div', { class: 'l1', text: presWhen(d.presentations[0]) }), h('div', { class: 'l2', text: presKind(d.presentations[0]) + (d.presentations.length > 1 ? ' · and ' + (d.presentations.length - 1) + ' more' : '') })] : h('span', { class: 'muted', text: 'Session not found' })),
          h('td', { class: 'why', text: d.why }),
          h('td', { class: 'ev-affects' }, d.affects.length ? d.affects.map(function (x, j) { return [j ? ', ' : '', tickLink(x)]; }) : h('span', { class: 'muted', text: '–' }))
        ], 6, function () {
          return h('div', null, kv([
            ['What to watch for', d.watchFor],
            ['Tracked companies it bears on', d.affects.length ? list(d.affects.map(function (x) { return x.ticker + (has(x.name) ? ' (' + x.name + ')' : '') + (has(x.note) ? ': ' + x.note : ''); })) : ''],
            ['Sessions', d.presentations.length ? presList(d.presentations) : '']
          ]), sourceList(d.sources));
        }, redraw));
      });
      root.appendChild(section('Most-watched drugs',
        'The results the meeting will be judged on, whoever owns the drug, with the tracked companies each one bears on. Click a row for what to watch for.',
        h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null,
          h('th', { text: '#' }), h('th', { text: 'Drug' }), h('th', { text: 'Disease' }), h('th', { text: 'When' }), h('th', { text: 'Why it is watched' }),
          h('th', null, tipSpan('Bears on', 'Tracked companies whose own drug this result helps or hurts. Hover a ticker for how.')))), tw))));
    }

    // Every session named above, once, by day and time.
    var rows = [], seen = Object.create(null);
    var take = function (p, x) {
      var key = has(p.number) ? '#' + p.number : p.date + '|' + p.title + '|' + (x.company || x.owner);
      if (seen[key]) return;
      seen[key] = true;
      rows.push({ p: p, who: x.company || x.owner, ticker: x.ticker, tracked: x.tracked, drug: x.drug });
    };
    ev.stakes.forEach(function (s) { s.presentations.forEach(function (p) { take(p, s); }); });
    ev.watched.forEach(function (d) { d.presentations.forEach(function (p) { take(p, d); }); });
    rows.sort(function (a, b) { return a.p.date.localeCompare(b.p.date) || (a.p.mins == null ? 1e9 : a.p.mins) - (b.p.mins == null ? 1e9 : b.p.mins) || a.who.localeCompare(b.who); });
    if (rows.length) {
      var sched = section('Day by day', 'Every session named above.' + (has(ev.timeNote) ? ' ' + ev.timeNote : '')), days = [], byDay = {};
      rows.forEach(function (r) { if (!byDay[r.p.date]) { byDay[r.p.date] = []; days.push(r.p.date); } byDay[r.p.date].push(r); });
      days.forEach(function (day) {
        sched.appendChild(h('div', { class: 'cal-q' }, h('h2', { text: dayLabel(day) + ' · ' + byDay[day].length + (byDay[day].length === 1 ? ' session' : ' sessions') }),
          h('div', { class: 'table-wrap', style: 'border-top:0' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null,
            h('th', { text: 'Time' }), h('th', { text: 'Company' }), h('th', { text: 'Drug' }), h('th', { text: 'Session' }), h('th', { text: 'Title' }))),
            h('tbody', null, byDay[day].map(function (r) {
              return h('tr', null,
                h('td', { class: 'nowrap num', text: has(r.p.time) ? r.p.time : '–' }),
                h('td', null, r.who, has(r.ticker) ? [' ', tickLink(r)] : null),
                h('td', { text: r.drug }),
                h('td', { class: 'nowrap', text: presKind(r.p) }),
                h('td', { class: 'ev-title' }, has(r.p.title) ? presLink(r.p, r.p.title) : has(r.p.url) ? presLink(r.p, 'programme') : ''));
            }))))));
      });
      root.appendChild(sched);
    }

    if (ev.howBuilt.length || ev.sources.length) root.appendChild(section('How this brief was put together', null, h('div', { class: 'prose' }, ev.howBuilt.map(function (t) { return h('p', { text: t }); })), sourceList(ev.sources)));
    root.appendChild(h('p', { class: 'note', text: 'The order and the tiers are judgments, with the reasons in each row. Sessions, numbers and times follow the meeting\'s programme and the companies\' notices as read on ' + (has(ev.asOf) ? fmtDate(ev.asOf) : 'the date above') + ', and can change. Research for discussion, not investment advice.' }));
  }

  // ---------- company page ----------
  var openAssets = {};
  function viewCompany(ticker, focusAsset) {
    var c = byTicker[ticker];
    if (!c) return mount(h('p', { class: 'empty', text: 'Company not found: ' + (ticker || '') }), 'companies');
    if (focusAsset) openAssets[ticker + ':' + focusAsset] = true;
    var eff = withLive(c), m = eff.market, val = valuationOf(c), e = editsOf(ticker);
    var baseRate = RNPV.discountRateFor(c) * 100;
    var root = h('div');
    var from = listFrom || { href: '#/companies', text: '← All companies', tab: 'companies' };
    root.appendChild(h('a', { class: 'crumb', href: from.href, text: from.text }));
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', null, c.name, ' ', h('span', { class: 'tick muted', text: c.ticker })),
      h('span', { class: 'sub', text: [(c.rank != null ? 'Rank ' + c.rank : 'Value screen'), c.exchange, c.hq].filter(has).join(' · ') })));
    if (has(c.oneLiner)) root.appendChild(h('p', { class: 'prose', text: c.oneLiner }));
    if (BT.independent[ticker]) root.appendChild(h('a', { class:'iv-company-link', href:'#/independent/'+encodeURIComponent(ticker), text:'Independent valuation and market expectations →' }));
    if (askView) root.appendChild(h('a', { class: 'ask-company-link', href: '#/ask/' + encodeURIComponent(ticker), text: 'Ask Claude about ' + c.name + ' →' }));
    if (c.status && c.status !== 'independent') root.appendChild(h('p', { class: 'note', text: 'Status: ' + c.status.replace(/_/g, ' ') + (has(c.statusNote) ? '. ' + c.statusNote : '') }));
    if (c.factChecked === false) root.appendChild(h('p', { class: 'note', text: BT.independent[ticker] ? 'A separate company valuation is available. The original asset inputs still await a second fact check.' : 'This record still awaits a second fact check.' }));

    var ev = isNum(m.marketCapUSDm) ? m.marketCapUSDm - (m.cashUSDm || 0) + (m.debtUSDm || 0) : null;
    function stat(k, v, d) { return h('div', { class: 'stat' }, h('div', { class: 'k', text: k }), h('div', { class: 'v' + (typeof v === 'string' && v.length > 12 ? ' long' : '') }, v), has(d) ? h('div', { class: 'd', text: d }) : null); }
    root.appendChild(h('div', { class: 'stats' },
      stat('Share price', fmtPrice(m.price), [has(m.priceDate) ? fmtDate(m.priceDate) : null, isNum(m.week52Low) && isNum(m.week52High) ? '52-wk ' + fmtPrice(m.week52Low) + ' to ' + fmtPrice(m.week52High) : null].filter(has).join(' · ')),
      stat('Market cap', fmtM(m.marketCapUSDm), isNum(m.sharesBasicM) ? m.sharesBasicM.toFixed(1) + 'M shares' : ''),
      stat('Cash', fmtM(m.cashUSDm), (has(m.cashDate) ? 'at ' + fmtDate(m.cashDate) : '') + (m.debtUSDm ? ' · debt ' + fmtM(m.debtUSDm) : '')),
      stat('Enterprise value', fmtM(ev), 'market cap less net cash'),
      stat('rNPV per share', fmtPrice(val.perShare), 'at ' + (val.discountRate * 100).toFixed(1) + '% discount rate'),
      stat('rNPV vs price', [isNum(val.upside) ? h('span', { class: 'dir ' + (val.upside >= 0 ? 'up' : 'down') }) : null, fmtSignedPct(isNum(val.upside) ? val.upside * 100 : null)], 'model output, not a target'),
      stat('Street target', fmtPrice(m.consensusPriceTargetUSD), has(m.analystRatingSummary) ? clip(String(m.analystRatingSummary).split(/[;.]/)[0], 56) : 'consensus mean'),
      stat('Cash runway', shortRunway(m.runwayGuidance), isNum(m.quarterlyOpexUSDm) && m.quarterlyOpexUSDm > 0 ? fmtM(m.quarterlyOpexUSDm) + ' opex per quarter' : '')));


    // thesis
    var t = c.thesis || {};
    root.appendChild(section(c.list === 'value' ? 'Why it screens as cheap' : 'Why it is on the list', null,
      h('p', { class: 'prose', text: c.whyOnList || '' }),
      h('div', { class: 'cols', style: 'margin-top:14px' },
        h('div', null, h('h3', { class: 'mini', text: 'What has to go right' }), list(t.bull)),
        h('div', null, h('h3', { class: 'mini', text: 'What could go wrong' }), list(t.bear))),
      has(t.keyDebate) ? h('p', { class: 'prose', style: 'margin-top:12px' }, h('strong', { text: 'Key debate. ' }), t.keyDebate) : null));

    // valuation
    var sotp = h('tbody');
    (c.assets || []).forEach(function (a) {
      var v = val.byId[a.id];
      sotp.appendChild(h('tr', null,
        h('td', null, h('div', { class: 'l1', text: a.drug }), h('div', { class: 'l2', text: a.indication })),
        h('td', { class: 'r num', text: fmtM(v.rNPV) }),
        h('td', { class: 'r num', text: fmtPrice(v.perShare) }),
        h('td', { class: 'r num', text: fmtPct(v.shareOfPipeline * 100) }),
        h('td', { class: 'r num', text: fmtM(v.stressRNPV) })));
    });
    // stressUsd: the same line under the stress test (cash, debt and other assets do not change)
    function line(label, usd, cls, per, stressUsd) {
      sotp.appendChild(h('tr', { class: cls || 'sub' }, h('td', { text: label }), h('td', { class: 'r num', text: fmtM(usd) }), h('td', { class: 'r num', text: per === false ? '' : fmtPrice(isNum(usd) && (m.sharesDilutedM || m.sharesBasicM) ? usd / (m.sharesDilutedM || m.sharesBasicM) : null) }), h('td'),
        h('td', { class: 'r num', text: fmtM(stressUsd === undefined ? usd : stressUsd) })));
    }
    line('Pipeline rNPV', val.pipelineRNPV, 'total', undefined, val.stress.pipelineRNPV);
    line('Plus cash and investments', m.cashUSDm || 0);
    if (m.debtUSDm) line('Less debt', -m.debtUSDm);
    if (val.otherAssets) line('Plus other assets', val.otherAssets);
    line('Equity value', val.equityValue, 'total', undefined, val.stress.equityValue);
    var chartEl = h('div', { class: 'chart' });
    var rateIn = h('input', { class: 'cell-in narrow' + (e.discountRatePct != null ? ' edited' : ''), type: 'number', min: '4', max: '25', step: '0.5', value: (val.discountRate * 100).toFixed(1), 'aria-label': 'Discount rate, percent', 'data-fk': 'rate' });
    rateIn.addEventListener('change', function () {
      var x = parseFloat(rateIn.value);
      setRateEdit(ticker, isNum(x) && x >= 4 && x <= 25 ? x : null, baseRate);
      refresh();
    });
    var resetBtn = h('button', { class: 'btn', type: 'button', text: 'Reset my edits', 'data-fk': 'reset', disabled: !hasEdits(ticker), onclick: function () { delete store[ticker]; saveStore(); refresh(); } });
    if (c.valueCase) root.appendChild(valueCaseSection(c));
    if (c.gapCase) root.appendChild(gapCaseSection(c));
    if (c.pipelinePromise) root.appendChild(promiseSection(c));
    if (c.longTermAssets) root.appendChild(assetSection(c));
    var impliedTxt = isNum(val.impliedByMarket)
      ? 'The market pays ' + fmtM(val.impliedByMarket) + ' for the pipeline (market cap on basic shares, less net cash' + (val.otherAssets ? ' and other assets' : '') + '). This model puts it at ' + fmtM(val.pipelineRNPV) + ' risk-adjusted and ' + fmtM(val.pipelineUnrisked) + ' if every program were approved.'
      : null;
    root.appendChild(section('Sum-of-the-parts valuation', impliedTxt,
      h('div', { class: 'bar' },
        h('label', null, h('span', { class: 'ctl-label', text: 'Discount rate %' }), rateIn),
        h('span', { class: 'muted', text: 'Tax ' + (RNPV.DEFAULTS.taxRate * 100).toFixed(0) + '% · diluted shares ' + (isNum(m.sharesDilutedM) ? m.sharesDilutedM.toFixed(1) + 'M' : '–') }),
        resetBtn),
      h('div', { class: 'cols wide-left' },
        h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
          h('thead', null, h('tr', null, h('th', { text: 'Asset' }), h('th', { class: 'r', text: 'rNPV' }), h('th', { class: 'r', text: 'Per share' }), h('th', { class: 'r', text: 'Share of pipeline' }),
            h('th', { class: 'r' }, tipSpan('Stress test', 'The same drug on harsher inputs: odds of approval cut by a third if it is not yet approved, commercial value cut by a quarter, and nothing counted before Phase 3.')))), sotp)),
        chartEl),
      null));
    add(root, stressSection(c, val, m.price));
    add(root, priceCheckSection(c));

    // pipeline
    var ptb = h('tbody');
    (c.assets || []).forEach(function (a) {
      var v = val.byId[a.id], ae = (e.assets || {})[a.id] || {}, key = ticker + ':' + a.id;
      var peakIn = h('input', { class: 'cell-in' + (ae.peakSalesUSDm != null ? ' edited' : ''), type: 'number', min: '0', step: '50', value: String(ae.peakSalesUSDm != null ? ae.peakSalesUSDm : a.peakSalesUSDm), 'aria-label': 'Peak sales for ' + a.drug + ' in ' + a.indication + ', USD millions', 'data-fk': 'peak:' + a.id });
      peakIn.addEventListener('change', function () {
        var x = parseFloat(peakIn.value);
        setAssetEdit(ticker, a.id, 'peakSalesUSDm', isNum(x) && x >= 0 ? x : null, a.peakSalesUSDm);
        refresh();
      });
      var approved = a.stage === 'Approved';
      var oddsChange = approved ? null : Opportunities.scenario(eff, a.id, valuationOpts(c), val);
      var loaIn = approved ? h('span', { class: 'num muted', text: 'Approved' }) :
        h('input', { class: 'cell-in narrow' + (ae.approvalPct != null ? ' edited' : ''), type: 'number', min: '0', max: '100', step: '5', value: String(ae.approvalPct != null ? ae.approvalPct : a.pos.approvalPct), 'aria-label': 'Probability of FDA approval for ' + a.drug + ' in ' + a.indication + ', percent', 'data-fk': 'loa:' + a.id });
      if (!approved) loaIn.addEventListener('change', function () {
        var x = parseFloat(loaIn.value);
        setAssetEdit(ticker, a.id, 'approvalPct', isNum(x) && x >= 0 && x <= 100 ? x : null, a.pos.approvalPct);
        refresh();
      });
      var tr = h('tr', { class: 'click' + (openAssets[key] ? ' open' : ''), id: 'asset-' + a.id, tabindex: '0', 'data-fk': 'row:' + a.id, 'aria-expanded': String(!!openAssets[key]) },
        h('td', null, h('div', { class: 'l1' }, h('span', { class: 'chev', text: openAssets[key] ? '▾ ' : '▸ ' }), a.drug), h('div', { class: 'l2', text: [a.brand, a.codes].filter(has).join(' · ') })),
        h('td', { class: 'text', text: a.indication }),
        h('td', null, stageChip(a.stage)),
        h('td', { class: 'text soft', title: a.nextCatalyst || '', text: has(a.nextCatalyst) ? clip(a.nextCatalyst, 110) : '–' }),
        h('td', { class: 'r' }, peakIn),
        h('td', null, approved ? h('span', { class: 'muted', text: '–' }) : meter(a.pos.nextCatalystPct)),
        h('td', { class: 'r' }, loaIn),
        h('td', { class: 'r num', text: fmtM(v.unriskedNPV) }),
        h('td', { class: 'r num', text: fmtM(v.rNPV) }),
        h('td', { class: 'r num', text: fmtPrice(v.perShare) }),
        h('td', { class: 'r num' }, oddsChange ? [fmtSignedPrice(oddsChange.perShare),
          h('div', { class: 'l2', text: fmtPct(oddsChange.percent, 1) + (oddsChange.from > 90 ? ' capped' : '') })] : '–'));
      var toggle = function (ev2) {
        if (ev2.target.closest('input,a,button')) return;
        openAssets[key] = !openAssets[key];
        refresh();
      };
      tr.addEventListener('click', toggle);
      tr.addEventListener('keydown', function (ev2) { if ((ev2.key === 'Enter' || ev2.key === ' ') && ev2.target === tr) { ev2.preventDefault(); toggle(ev2); } });
      ptb.appendChild(tr);
      if (openAssets[key]) ptb.appendChild(h('tr', null, h('td', { class: 'detail', colspan: '11' }, assetDetail(c, a, v, val))));
    });
    root.appendChild(section('Pipeline and drug-level value', 'One row per drug and indication. Peak sales and probability of FDA approval are editable; the valuation updates when you leave the field. Click a row for the evidence behind each number.',
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', null, h('tr', null,
          h('th', { text: 'Drug' }), h('th', { text: 'Indication' }), h('th', { text: 'Stage' }), h('th', { text: 'Next catalyst' }),
          h('th', { class: 'r' }, tipSpan('Peak sales, $M', 'Worldwide end-market sales in the peak year, before any probability weighting.')),
          h('th', null, tipSpan('P(next catalyst)', 'Probability that the next trial readout or regulatory decision is positive.')),
          h('th', { class: 'r' }, tipSpan('P(FDA approval)', 'Cumulative probability the drug is approved by the FDA in this indication.')),
          h('th', { class: 'r' }, tipSpan('If approved', 'Net present value assuming approval (unrisked), after remaining development cost.')),
          h('th', { class: 'r' }, tipSpan('rNPV', 'Risk-adjusted net present value: value if approved times probability of approval, less risk-weighted development cost.')),
          h('th', { class: 'r', text: 'Per share' }),
          h('th', { class: 'r' }, tipSpan('Δ +10 pts', 'Change per share and as a share of price if FDA approval odds rise 10 percentage points, capped at 100%. Before additional financing.')))), ptb))));

    // catalysts
    var ktb = h('tbody'), keys = keyCatalysts(c);
    (c.catalysts || []).slice().sort(byDate).forEach(function (k) {
      var a = assetOf(c, k.assetId), passed = isPassed(k), mv = modelMove(c, k, keys, val);
      ktb.appendChild(h('tr', { class: passed ? 'passed' : '' },
        h('td', { class: 'when' }, whenCell(k, passed)),
        h('td', { class: 'text' }, h('div', { class: 'l1', text: k.event }), a ? h('div', { class: 'l2', text: clip(a.drug, 30) + ' · ' + shortIndication(a.indication) }) : null,
          mv && scenarioLink(c, a)),
        h('td', null, h('span', { class: 'chip', text: k.type || 'Event' })),
        h('td', null, meter(catalystPos(c, k, keys))),
        h('td', { class: 'r num nowrap', text: mv ? fmtSignedPrice(mv.hit) : '–' }),
        h('td', { class: 'r num nowrap', text: mv ? fmtSignedPrice(mv.miss) : '–' }),
        h('td', { class: 'text soft' }, k.winLooksLike || '', has(k.sourceUrl) && /^https?:\/\//i.test(k.sourceUrl) ? [' ', h('a', { href: k.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'source' })] : null)));
    });
    root.appendChild(section('Catalysts through ' + fmtDate(META.windowEnd), 'Model move is the change in rNPV per share if the event succeeds or fails, shown on the next decisive event for each drug. It measures what is at stake in this model, not a forecast of the share-price reaction.',
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', null, h('tr', null, h('th', { text: 'When' }), h('th', { text: 'Event' }), h('th', { text: 'Type' }), h('th', { text: 'P(success)' }), h('th', { class: 'r', text: 'If it hits' }), h('th', { class: 'r', text: 'If it misses' }), h('th', { text: 'What a win looks like' }))), ktb))));

    var balance = [['Cash runway', m.runwayGuidance], ['Share count', m.sharesNote], ['Debt', m.debtNote], ['Analysts', m.analystRatingSummary], ['Other assets', c.valuation && c.valuation.otherAssetsNote]];
    if (balance.some(function (b) { return has(b[1]); })) root.appendChild(section('Balance sheet and coverage notes', null, kv(balance)));
    if ((c.sources || []).length || has(c.researchNotes)) {
      root.appendChild(section('Sources and caveats', null,
        has(c.researchNotes) ? h('p', { class: 'prose', text: c.researchNotes }) : null, sourceList(c.sources)));
    }

    // Deferred so the click or Tab that committed an edit still lands on the old DOM first;
    // rerender() then puts focus back on the matching control.
    function refresh() {
      var at = location.hash;
      setTimeout(function () { if (location.hash === at) rerender(function () { viewCompany(ticker); }); }, 0);
    }
    mount(root, from.tab);
    charts.push(BTCharts.valuation(chartEl, (c.assets || []).map(function (a) {
      var v = val.byId[a.id];
      return { label: a.drug + ' · ' + a.indication, rnpv: Math.round(v.rNPV), unrisked: Math.round(v.unriskedNPV) };
    }), 'Value by asset: risk-adjusted against if approved'));
    if (focusAsset) {
      var el = document.getElementById('asset-' + focusAsset);
      if (el) el.scrollIntoView({ block: 'center' });
    }
  }

  function assetDetail(c, a, v, val) {
    var cat = catById[a.categoryId];
    var base = isNum(val.perShare) && val.perShare > 0 ? val.perShare : null;
    var posLine = a.stage === 'Approved'
      ? 'Approved. Commercial execution is the remaining risk and sits in the peak sales estimate.'
      : 'Next catalyst ' + fmtPct(a.pos.nextCatalystPct) + ' · FDA approval ' + fmtPct(a.pos.approvalPct) + (isNum(a.pos.baseRatePct) ? ' · industry base rate for this stage ' + fmtPct(a.pos.baseRatePct) : '');
    var moveLine = a.stage !== 'Approved' && isNum(v.hitPerShare)
      ? 'In this model a positive result changes rNPV by ' + fmtSignedPrice(v.hitPerShare) + ' per share' + (base ? ' (' + fmtSignedPct(v.hitPerShare / base * 100) + ')' : '') + '; a failure by ' + fmtSignedPrice(v.missPerShare) + (base ? ' (' + fmtSignedPct(v.missPerShare / base * 100) + ')' : '') + '.'
      : null;
    var econ = a.econ || {};
    var analysisPath = function (mode) { return '#/analysis/' + mode + '/' + encodeURIComponent(c.ticker) + '/' + encodeURIComponent(a.id); };
    var left = h('div', null,
      h('div', {class:'ax-actions ax-links'},
        h('a',{href:'#/mispricing/'+encodeURIComponent(c.ticker)+'/'+encodeURIComponent(a.id),text:'Mispricing analysis →'}),
        a.stage !== 'Approved' && h('a',{href:analysisPath('implied'),text:'Market-implied odds →'}),
        a.stage !== 'Approved' && h('a',{href:analysisPath('scenarios'),text:'Catalyst scenarios →'}),
        h('a',{href:analysisPath('readthrough'),text:'Scientific read-through →'})),
      h('h3', { class: 'mini', text: 'Drug and economics' }),
      kv([
        ['Mechanism', [a.modality, a.target].filter(has).join(' · ') + (has(a.mechanism) ? '. ' + a.mechanism : '')],
        ['Stage', a.stageDetail],
        ['Designations', a.designations],
        ['Rights', a.rights],
        ['Economics', (isNum(econ.netMarginPct) ? fmtPct(econ.netMarginPct) + ' pre-tax margin on end-market sales' : '') + (has(econ.note) ? '. ' + econ.note : '')],
        ['Sales curve', 'Launch ' + fmtYear(a.launchYear) + ' · ' + (a.yearsToPeak || 6) + ' years to peak · exclusivity to ' + fmtYear(a.loeYear) + (has(a.loeBasis) ? ' (' + a.loeBasis + ')' : '')],
        ['Peak sales basis', a.peakSalesBasis],
        ['Cost to finish', isNum(a.remainingDevCostUSDm) && a.remainingDevCostUSDm > 0 ? fmtM(a.remainingDevCostUSDm) + ' remaining development spend' : null]
      ]),
      h('h3', { class: 'mini', style: 'margin-top:14px', text: 'Clinical evidence' }),
      kv([
        ['Key trial', a.clinical && a.clinical.keyTrial],
        ['Efficacy', a.clinical && a.clinical.efficacy],
        ['Safety', a.clinical && a.clinical.safety],
        ['Evidence gaps', a.clinical && a.clinical.evidenceGaps]
      ]));
    var right = h('div', null,
      h('h3', { class: 'mini', text: 'Probability of success' }),
      h('p', { class: 'num', text: posLine }),
      has(a.pos && a.pos.rationale) ? h('p', { style: 'margin-top:4px', text: a.pos.rationale }) : null,
      moveLine ? h('p', { style: 'margin-top:4px', class: 'soft', text: moveLine }) : null,
      h('h3', { class: 'mini', style: 'margin-top:14px', text: 'Against the competition' }),
      h('p', { text: a.competition || '' }),
      (function () {
        var bc = cat && cat.bic ? (cat.bic.candidates || []).filter(function (x) { return x.ticker === c.ticker && x.assetId === a.id; })[0] : null;
        return bc ? h('p', { style: 'margin-top:4px' }, 'Best-in-class screen: ', bicTag(bc.status), h('span', { class: 'muted', text: ' · evidence: ' + bc.evidenceGrade.toLowerCase() })) : null;
      })(),
      cat ? h('p', { style: 'margin-top:4px' }, h('a', { href: '#/category/' + encodeURIComponent(cat.id), text: 'Compare with every drug in ' + cat.name + ' →' })) : null,
      (a.risks || []).length ? [h('h3', { class: 'mini', style: 'margin-top:14px', text: 'Risks' }), list(a.risks)] : null,
      (a.sources || []).length ? [h('h3', { class: 'mini', style: 'margin-top:14px', text: 'Sources' }), sourceList(a.sources)] : null);
    return h('div', { class: 'detail-grid' }, left, right);
  }

  // ---------- therapeutic categories ----------
  var STATUS_ORDER = { 'Approved': 0, 'Filed': 1, 'Phase 3': 2, 'Phase 2': 3, 'Phase 1': 4, 'Preclinical': 5, 'Discontinued': 6 };
  function viewCategories(sub) {
    var root = h('div');
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', { text: 'Therapeutic categories' }),
      h('span', { class: 'sub', text: 'Each tracked drug against the approved and pipeline drugs it competes with' })));
    if (!CATEGORIES.length) { root.appendChild(h('p', { class: 'empty', text: 'No category data loaded yet.' })); return mount(root, 'categories'); }
    root.appendChild(h('div', { class: 'bar' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'View' },
      h('button', { type: 'button', 'aria-pressed': String(sub !== 'screen'), text: 'All classes', onclick: function () { go('#/categories'); } }),
      h('button', { type: 'button', 'aria-pressed': String(sub === 'screen'), text: 'Best-in-class screen', onclick: function () { go('#/categories/screen'); } }))));
    if (sub === 'screen') { buildScreen(root); return mount(root, 'categories'); }
    var areas = {}, order = [];
    CATEGORIES.forEach(function (cat) {
      var a = cat.area || 'Other';
      if (!areas[a]) { areas[a] = []; order.push(a); }
      areas[a].push(cat);
    });
    order.sort();
    var tbody = h('tbody');
    order.forEach(function (a) {
      tbody.appendChild(h('tr', { class: 'group' }, h('td', { colspan: '5', text: a })));
      areas[a].sort(function (x, y) { return x.name.localeCompare(y.name); }).forEach(function (cat) {
        var tracked = (cat.trackedAssessments || []);
        var tr = h('tr', null,
          h('td', null, h('div', { class: 'l1', text: cat.name })),
          h('td', null, tracked.map(function (t) { return h('div', null, t.drug + ' ', h('span', { class: 'tick muted', text: t.ticker })); })),
          h('td', null, tracked.map(function (t) { return h('div', null, verdictTag(t.verdict)); })),
          h('td', { class: 'r num', text: (cat.drugs || []).length }),
          h('td', { class: 'text soft', text: cat.standardOfCareShort || cat.standardOfCare || '' }));
        tbody.appendChild(clickable(tr, '#/category/' + encodeURIComponent(cat.id)));
      });
    });
    root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
      h('thead', null, h('tr', null, h('th', { text: 'Category' }), h('th', { text: 'Tracked drugs' }), h('th', { text: 'Standing in class' }), h('th', { class: 'r', text: 'Drugs compared' }), h('th', { text: 'Standard of care today' }))), tbody)));
    root.appendChild(h('p', { class: 'note', text: 'Standing is this tracker\'s judgment from published data. Most comparisons are across separate trials with different patients and endpoints, so treat gaps between drugs as indicative.' }));
    mount(root, 'categories');
  }

  function viewCategory(id) {
    var cat = catById[id];
    if (!cat) return mount(h('p', { class: 'empty', text: 'Category not found.' }), 'categories');
    var root = h('div');
    root.appendChild(h('a', { class: 'crumb', href: '#/categories', text: '← All categories' }));
    root.appendChild(h('div', { class: 'page-head' }, h('h1', { text: cat.name }), h('span', { class: 'sub', text: cat.area || '' })));
    if (cat.factChecked === false) root.appendChild(h('p', { class: 'note', style: 'margin:0 0 10px', text: 'Single-pass research: this comparison has not yet had its independent second check.' }));
    root.appendChild(kv([
      ['What it covers', cat.definition],
      ['Patients', cat.epidemiology],
      ['Standard of care', cat.standardOfCare],
      ['Market', cat.marketSize],
      ['Unmet need', cat.unmetNeed]
    ]));

    var tracked = cat.trackedAssessments || [];
    if (tracked.length) {
      var sec = section('How the tracked ' + (tracked.length === 1 ? 'drug compares' : 'drugs compare'));
      tracked.forEach(function (t) {
        var comp = byTicker[t.ticker];
        sec.appendChild(h('div', { class: 'verdict' },
          h('div', { class: 'head' },
            h('span', { class: 'name' }, t.drug + ' ', comp ? h('a', { class: 'tick', href: '#/company/' + encodeURIComponent(t.ticker) + (t.assetId ? '/' + encodeURIComponent(t.assetId) : ''), text: t.ticker }) : h('span', { class: 'tick muted', text: t.ticker || '' })),
            verdictTag(t.verdict)),
          h('p', { class: 'prose', text: t.summary || '' }),
          h('div', { style: 'margin-top:8px' }, kv([
            ['Efficacy', t.efficacyVs],
            ['Safety and tolerability', t.safetyVs],
            ['Dosing and convenience', t.convenienceVs],
            ['Timing and commercial', t.timingAndCommercial],
            ['What would change the view', t.whatWouldChangeView]
          ]))));
      });
      root.appendChild(sec);
    }

    var bicEl = bicSection(cat);
    if (bicEl) root.appendChild(bicEl);
    var metricEls = [];
    var metrics = (cat.metrics || []).filter(function (mm) { return (mm.values || []).length >= 2; }).slice(0, 2);
    if (metrics.length) {
      var grid = h('div', { class: metrics.length > 1 ? 'cols' : '' });
      metrics.forEach(function (mm) {
        if (BTCharts.available) {
          var el = h('div', { class: 'chart' });
          metricEls.push([el, mm]);
          grid.appendChild(h('div', null, el, has(mm.caveat) ? h('p', { class: 'note', style: 'margin-top:2px', text: 'How to read it: ' + mm.caveat }) : null));
          return;
        }
        // No chart library (offline): show the same figures as a small table.
        var unit = mm.unit === '%' ? '%' : (mm.unit && mm.unit !== '$' ? ' ' + mm.unit : '');
        var mtb = h('tbody');
        (mm.values || []).slice().sort(function (x, y) { return (mm.higherIsBetter === false ? 1 : -1) * (x.value - y.value); }).forEach(function (v) {
          mtb.appendChild(h('tr', { class: v.tracked ? 'tracked' : '' }, h('td', { text: v.drug }), h('td', { class: 'r num', text: (mm.unit === '$' ? '$' : '') + v.value + unit }), h('td', { class: 'soft', text: v.note || '' })));
        });
        grid.appendChild(h('div', null, h('h3', { class: 'mini', text: mm.name }), h('p', { class: 'note', style: 'margin:0 0 6px', text: (mm.higherIsBetter === false ? 'Lower is better. ' : 'Higher is better. ') + (mm.caveat || '') }),
          h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', { text: 'Drug' }), h('th', { class: 'r', text: 'Value' }), h('th', { text: 'Trial and timepoint' }))), mtb))));
      });
      root.appendChild(section('Headline numbers side by side', null, grid));
    }

    var drugs = (cat.drugs || []).slice().sort(function (a, b) {
      if (!!a.tracked !== !!b.tracked) return a.tracked ? -1 : 1;
      var sa = STATUS_ORDER[a.status], sb = STATUS_ORDER[b.status];
      return (sa === undefined ? 9 : sa) - (sb === undefined ? 9 : sb);
    });
    var tb = h('tbody');
    drugs.forEach(function (d) {
      tb.appendChild(h('tr', { class: d.tracked ? 'tracked' : '' },
        h('td', null, h('div', { class: 'l1', text: d.drug }), has(d.brand) ? h('div', { class: 'l2', text: d.brand }) : null),
        h('td', null, h('div', null, d.company || ''), d.tracked && byTicker[d.trackedTicker || d.ticker] ? h('a', { class: 'tick', href: '#/company/' + encodeURIComponent(d.trackedTicker || d.ticker), text: d.trackedTicker || d.ticker }) : (has(d.ticker) ? h('span', { class: 'tick muted', text: d.ticker }) : null)),
        h('td', { class: 'text', text: d.mechanism || '' }),
        h('td', null, stageChip(d.status), has(d.statusDetail) ? h('div', { class: 'l2', text: d.statusDetail }) : null, d.sweep ? h('div', { class: 'l2', text: 'Added by the Phase 2 sweep' }) : null),
        h('td', { class: 'text', text: d.dosing || '' }),
        h('td', { class: 'text' }, has(d.keyTrial) ? h('div', { class: 'l2', style: 'margin:0 0 2px', text: d.keyTrial }) : null, d.efficacy || ''),
        h('td', { class: 'text', text: d.safety || '' }),
        h('td', { class: 'text soft' }, d.differentiation || '', isNum(d.annualSalesUSDm) && d.annualSalesUSDm > 0 ? h('div', { class: 'l2', text: fmtM(d.annualSalesUSDm) + ' sales' + (has(d.salesYear) ? ' in ' + d.salesYear : '') }) : null,
          has(d.sourceUrl) && /^https?:\/\//i.test(d.sourceUrl) ? h('div', { class: 'l2' }, h('a', { href: d.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'source' })) : null)));
    });
    root.appendChild(section('Every drug in the class', 'Tracked drugs are marked in blue and listed first, then approved drugs, then the pipeline by stage.',
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', null, h('tr', null, h('th', { text: 'Drug' }), h('th', { text: 'Company' }), h('th', { text: 'Mechanism' }), h('th', { text: 'Status' }), h('th', { text: 'Dosing' }), h('th', { text: 'Efficacy' }), h('th', { text: 'Safety and tolerability' }), h('th', { text: 'Notes' }))), tb))));

    var p2 = cat.phase2Sweep;
    if (p2) {
      var p2did = [];
      if ((p2.added || []).length) p2did.push('Added to the table above: ' + p2.added.join(', ') + '.');
      if (p2.values > 0) p2did.push(p2.values + (p2.values === 1 ? ' result was' : ' results were') + ' added to the headline measures' + (has(p2.newMetric) ? ', and a measure the class did not have: ' + p2.newMetric : '') + '.');
      if (!p2did.length) p2did.push('No early drug has a reported number on the same measure as the drug to beat, so nothing was added.');
      if (has(p2.benchmarkOnly)) p2did.push('A benchmark for the drug to beat was found, but no drug to compare on it: ' + p2.benchmarkOnly + '.');
      var p2res = (p2.results || []).map(function (x) {
        var mm = (cat.metrics || []).filter(function (m) { return m.name === x.metric; })[0];
        return h('li', null, h('b', { text: x.drug }), ': ' + x.metric + (isNum(x.value) ? ', ' + watchNum(x.value, mm ? mm.unit : '') : '') + '. ' + x.detail + ' ',
          has(x.sourceUrl) ? h('a', { href: x.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'source' }) : null);
      });
      var p2nc = (p2.notComparable || []).map(function (x) { return x.drug + (has(x.company) ? ' (' + clip(x.company, 48) + (has(x.stage) ? ', ' + clip(x.stage, 60) : '') + ')' : '') + ': ' + x.why; });
      var p2dr = (p2.dropped || []).map(function (x) { return x.drug + ': ' + x.why; });
      root.appendChild(section('Phase 2 sweep', 'A search on ' + fmtDate(p2.date) + ' for Phase 2 and earlier drugs with a result on this class\'s headline measures, for the best-in-class watch. ' + p2did.join(' ') + (p2.checked ? ' Every number added was checked against its source by a second analyst.' : ''),
        p2res.length ? h('h3', { class: 'mini', style: 'margin-top:12px', text: 'Results added, with the trial behind each' }) : null, p2res.length ? h('ul', { class: 'list' }, p2res) : null,
        p2nc.length ? h('h3', { class: 'mini', style: 'margin-top:12px', text: 'Found with results, but no like-for-like number (the second check covered the numbers added, not this list)' }) : null, p2nc.length ? list(p2nc) : null,
        p2dr.length ? h('h3', { class: 'mini', style: 'margin-top:12px', text: 'Removed at the second check or on review' }) : null, p2dr.length ? list(p2dr) : null));
    }

    var cc = cat.competitorCatalysts || [];
    if (cc.length) {
      var ctb = h('tbody');
      cc.slice().sort(byDate).forEach(function (k) {
        ctb.appendChild(h('tr', null,
          h('td', { class: 'nowrap', text: k.dateLabel || fmtDate(k.date) }),
          h('td', null, h('div', { class: 'l1', text: k.drug || '' }), h('div', { class: 'l2', text: k.company || '' })),
          h('td', { class: 'text', text: k.event || '' }),
          h('td', { class: 'text soft', text: k.whyItMatters || '' })));
      });
      root.appendChild(section('Competitor events to watch', null,
        h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
          h('thead', null, h('tr', null, h('th', { text: 'When' }), h('th', { text: 'Drug' }), h('th', { text: 'Event' }), h('th', { text: 'Why it matters for the tracked drug' }))), ctb))));
    }
    if ((cat.sources || []).length || has(cat.researchNotes)) {
      root.appendChild(section('Sources and caveats', null, has(cat.researchNotes) ? h('p', { class: 'prose', text: cat.researchNotes }) : null, sourceList(cat.sources)));
    }
    mount(root, 'categories');
    metricEls.forEach(function (p) { charts.push(BTCharts.metric(p[0], p[1])); });
  }

  // ---------- best-in-class screen ----------
  var BIC_ORDER = ['Best in class (proven)', 'Leading candidate', 'Possible candidate', 'Not a candidate', 'Too early to tell'];
  var BIC_CLASS = { 'Best in class (proven)': 'v-best', 'Leading candidate': 'v-diff', 'Possible candidate': 'v-comp', 'Not a candidate': '', 'Too early to tell': 'v-early' };
  var screenFilter = 'candidates';
  function bicTag(status) { return h('span', { class: 'tag ' + (BIC_CLASS[status] || ''), text: status }); }
  function pips(n) {
    if (!isNum(n)) return h('span', { class: 'muted', text: '–' });
    var s = h('span', { class: 'pips', title: n + ' of 5', 'aria-label': n + ' of 5' });
    for (var i = 1; i <= 5; i++) s.appendChild(h('i', { class: i <= n ? 'on' : '' }));
    s.appendChild(h('span', { class: 'num', text: ' ' + n }));
    return s;
  }
  function proofWhen(x) { return has(x.proofDateLabel) ? clip(x.proofDateLabel, 34) : (has(x.proofDate) ? fmtDate(x.proofDate) : '–'); }
  // Cross-class table: every tracked drug with its best-in-class status, the evidence behind it and the event that settles it.
  function buildScreen(root) {
    var rows = [];
    CATEGORIES.forEach(function (cat) { ((cat.bic && cat.bic.candidates) || []).forEach(function (x) { rows.push({ cat: cat, x: x }); }); });
    var counts = {}; rows.forEach(function (r) { counts[r.x.status] = (counts[r.x.status] || 0) + 1; });
    var shown = rows.filter(function (r) { return screenFilter === 'all' || BIC_ORDER.indexOf(r.x.status) <= 2; });
    shown.sort(function (a, b) { return BIC_ORDER.indexOf(a.x.status) - BIC_ORDER.indexOf(b.x.status) || String(a.x.proofDate || '9999').localeCompare(String(b.x.proofDate || '9999')); });
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Show' });
    [['candidates', 'Proven and candidates'], ['all', 'All tracked drugs']].forEach(function (o) {
      seg.appendChild(h('button', { type: 'button', 'data-fk': 'screen:' + o[0], 'aria-pressed': String(screenFilter === o[0]), text: o[1], onclick: function () { screenFilter = o[0]; rerender(function () { viewCategories('screen'); }); } }));
    });
    root.appendChild(h('div', { class: 'bar' }, h('span', null, h('span', { class: 'ctl-label', text: 'Show' }), seg),
      h('span', { class: 'muted', text: BIC_ORDER.map(function (s) { return (counts[s] || 0) + ' ' + s.toLowerCase(); }).join(' · ') })));
    var tb = h('tbody');
    shown.forEach(function (r) {
      var x = r.x, b = r.cat.bic;
      var tr = h('tr', null,
        h('td', null, h('div', { class: 'l1', text: clip(x.drug, 34) }), h('div', { class: 'l2' }, h('span', { class: 'tick', text: x.ticker }), ' · ' + clip(r.cat.name, 44))),
        h('td', null, bicTag(x.status)),
        h('td', null, h('span', { class: 'chip', text: x.evidenceGrade })),
        h('td', { class: 'text', text: x.edge || '–' }),
        h('td', { class: 'text soft', text: x.against || (b.drugToBeat ? b.drugToBeat.drug : '–') }),
        h('td', { class: 'text' }, h('div', { text: x.proofEvent || '–' }), has(x.proofEvent) ? h('div', { class: 'l2', text: proofWhen(x) }) : null));
      tb.appendChild(clickable(tr, '#/category/' + encodeURIComponent(r.cat.id)));
    });
    if (!shown.length) { root.appendChild(h('p', { class: 'empty', text: 'No drugs match this filter.' })); return; }
    root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
      h('thead', null, h('tr', null, h('th', { text: 'Tracked drug' }), h('th', { text: 'Status' }),
        h('th', null, tipSpan('Evidence', 'The strongest evidence behind the comparison with the drug to beat: a head-to-head trial, an indirect comparison, a cross-trial comparison, or mechanism only.')),
        h('th', { text: 'Edge claimed' }), h('th', { text: 'Drug to beat' }), h('th', { text: 'What would prove it, and when' }))), tb)));
    root.appendChild(h('p', { class: 'note', text: 'Best in class (proven) needs a head-to-head win without a safety cost, or an established standard that challengers have failed to beat. A leading candidate has controlled evidence of an advantage and a proof event ahead. A possible candidate has a plausible edge on thinner evidence. Every strong call was challenged by a second reviewer told to downgrade when in doubt.' }));
  }
  // Section on a class page.
  function bicSection(cat) {
    var b = cat.bic;
    if (!b) return null;
    var sec = section('Best-in-class screen', b.screened ? null : 'Not screened yet: the tracked drugs here have no comparative data to grade.');
    if (b.drugToBeat) sec.appendChild(kv([['Drug to beat', b.drugToBeat.drug + (has(b.drugToBeat.company) ? ' (' + b.drugToBeat.company + '). ' : '. ') + b.drugToBeat.why], ['Its weak point', b.incumbentFlaw]]));
    (b.candidates || []).forEach(function (x) {
      var comp = byTicker[x.ticker];
      sec.appendChild(h('div', { class: 'verdict' },
        h('div', { class: 'head' }, h('span', { class: 'name' }, x.drug + ' ', comp ? h('a', { class: 'tick', href: '#/company/' + encodeURIComponent(x.ticker) + '/' + encodeURIComponent(x.assetId), text: x.ticker }) : h('span', { class: 'tick muted', text: x.ticker })),
          bicTag(x.status), h('span', { class: 'chip', text: 'Evidence: ' + x.evidenceGrade.toLowerCase() })),
        kv([['Edge claimed', x.edge], ['Must beat', x.against], ['What would prove it', has(x.proofEvent) ? x.proofEvent + (proofWhen(x) !== '–' ? ' (' + proofWhen(x) + ')' : '') : ''], ['What would disprove it', x.whatWouldDisprove]])));
    });
    if ((b.scores || []).length) {
      var stb = h('tbody');
      b.scores.forEach(function (s) {
        stb.appendChild(h('tr', { class: s.tracked ? 'tracked' : '' }, h('td', null, h('div', { class: 'l1', text: s.drug }), has(s.company) ? h('div', { class: 'l2', text: s.company }) : null),
          h('td', null, pips(s.efficacy)), h('td', null, pips(s.safety)), h('td', null, pips(s.convenience)), h('td', null, pips(s.evidence)), h('td', { class: 'text soft', text: s.note })));
      });
      sec.appendChild(h('h3', { class: 'mini', style: 'margin-top:16px', text: 'Scores within the class (5 is best)' }));
      sec.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', { text: 'Drug' }), h('th', { text: 'Efficacy' }), h('th', { text: 'Safety and tolerability' }), h('th', { text: 'Dosing and convenience' }), h('th', { text: 'Strength of evidence' }), h('th', { text: 'Basis' }))), stb)));
    }
    if (b.screened) {
      sec.appendChild(h('h3', { class: 'mini', style: 'margin-top:16px', text: 'Head-to-head trials in the class' }));
      if ((b.headToHead || []).length) {
        var htb = h('tbody');
        b.headToHead.forEach(function (t) {
          htb.appendChild(h('tr', null, h('td', { class: 'text' }, h('div', { class: 'l1', text: t.trial }), has(t.sourceUrl) ? h('div', { class: 'l2' }, h('a', { href: t.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'source' })) : null),
            h('td', { class: 'text', text: t.comparison }), h('td', { text: t.status }), h('td', { class: 'nowrap', text: clip(t.readout, 30) }), h('td', { class: 'text soft', text: t.result })));
        });
        sec.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', { text: 'Trial' }), h('th', { text: 'Comparison' }), h('th', { text: 'Status' }), h('th', { text: 'Readout' }), h('th', { text: 'Result' }))), htb)));
      } else sec.appendChild(h('p', { class: 'muted', text: 'None found. Every comparison in this class is across separate trials.' }));
    }
    if ((b.otherContenders || []).length) {
      sec.appendChild(h('h3', { class: 'mini', style: 'margin-top:16px', text: 'Other contenders, not tracked' }));
      sec.appendChild(list(b.otherContenders.map(function (o) { return o.drug + (has(o.company) ? ' (' + o.company + '): ' : ': ') + o.why; })));
    }
    if (has(b.notes)) sec.appendChild(h('p', { class: 'note', text: b.notes }));
    if ((b.sources || []).length) sec.appendChild(sourceList(b.sources));
    return sec;
  }

  // ---------- method ----------
  function viewMethod() {
    var d = RNPV.DISCOUNT_BY_PROFILE;
    var root = h('div');
    root.appendChild(h('div', { class: 'page-head' }, h('h1', { text: 'Method' }), h('span', { class: 'sub', text: 'How the list was chosen and how each number is built' })));
    var notes = META.notes || [];
    root.appendChild(section('How the list was chosen', null, h('div', { class: 'prose' },
      h('p', { text: 'The screen covered US-listed biotech companies with at least one hard catalyst between ' + fmtDate(META.asOf) + ' and ' + fmtDate(META.windowEnd) + ': a pivotal trial readout, an FDA decision, or a first-year launch on an asset that matters to the company\'s value. Candidates were ranked on the size of the event against market value, the probability of success given prior data, how many catalysts fall in the window and how soon, standing against competing drugs, and cash runway through the event.' }),
      h('p', { text: 'About 75 candidates came out of eight research sweeps (the FDA calendar, oncology, cardiometabolic, neurology and eye, immunology, rare and genetic disease, large-cap and analyst signal, and a sweep for what changed since mid-2026: acquisitions, approvals and failures). Three reviewers then ranked them independently through different lenses: risk-adjusted upside, catalyst quality and timing, and a skeptic looking for reasons to exclude. The order shown is their combined vote.' }),
      h('p', { text: 'Each company was then researched from primary sources (10-Q filings, company releases and presentations, ClinicalTrials.gov, FDA documents) and most records were re-checked by a second analyst working independently; the notes at the bottom of this page say which. Links sit on each company and category page. Catalyst dates follow company guidance and move often.' }),
      (META.bench || []).length ? h('p', { text: 'Researched to the same depth and ready to add: ' + META.bench.join(', ') + '.' }) : null)));
    root.appendChild(section('How a drug is valued (rNPV)', null, h('div', { class: 'prose' },
      h('p', { text: 'Each drug-indication pair is valued on its own. Sales rise along an S-curve from launch to the peak-sales estimate, hold flat until loss of exclusivity, then erode (fast for small molecules, slower for biologics and RNA medicines, slowest for gene and cell therapies).' }),
      h('p', { text: 'Sales convert to profit at the company\'s pre-tax margin on end-market sales: roughly 60-70% for an owned specialty or rare-disease drug, lower for primary-care drugs that need large sales forces, about half that under a 50/50 profit share, and the royalty rate when a partner sells the drug. Margins ramp over the first three years of a launch. Profit is taxed at ' + (RNPV.DEFAULTS.taxRate * 100).toFixed(0) + '% and discounted to today at mid-year.' }),
      h('p', { text: 'rNPV = probability of FDA approval x (present value of profits + partner milestones) minus the remaining development cost. Late-stage development cost is treated as committed; early-stage cost is weighted by the chance the program gets that far.' }),
      h('p', { text: 'Discount rates: ' + d.profitable_commercial + '% for profitable commercial companies, ' + d.commercial_stage + '% for companies with products on the market but not yet profitable, ' + d.clinical_stage + '% for clinical-stage companies. You can change the rate on any company page.' }),
      h('p', { text: 'Company value = sum of drug rNPVs + cash and investments - debt + other disclosed assets, divided by diluted shares. It leaves out unallocated corporate overhead and earlier-stage programs, which push in opposite directions.' }),
      h('p', { text: 'The model usually lands below the share price. It gives no credit for tax shields from past losses, early research and platform value, or a takeover premium, and it discounts clinical-stage cash flows at 12%. Read the gap across companies, and how far it moves when you change an assumption, more than its absolute level.' }))));
    root.appendChild(section('Probabilities', null, h('div', { class: 'prose' },
      h('p', { text: 'Two probabilities sit on each unapproved drug. P(next catalyst) is the chance the next readout or regulatory decision is positive. P(FDA approval) is the cumulative chance the drug is approved in that indication. Each starts from the industry base rate for the phase and therapeutic area and moves up or down on the drug\'s own evidence: mechanism validation, the size and consistency of earlier results, endpoint and regulatory precedent, and safety.' }),
      h('p', { text: 'Industry base rates (BIO, Informa and QLS, 2011-2020): about 8% from Phase 1 to approval, 15% from Phase 2, 50-58% from Phase 3, and about 90% once an application is filed. Oncology and neurology run lower; hematology and rare disease run higher.' }),
      h('p', { text: 'The "model move" on each catalyst shows what is at stake: a success raises P(approval) to its value given the hit, a failure writes the indication off. It is not a forecast of the share-price reaction, which also depends on what the market already expects.' }))));
    root.appendChild(section('Therapeutic categories', null, h('div', { class: 'prose' },
      h('p', { text: 'Each tracked drug is placed in the class it competes in and set against approved drugs and the late-stage pipeline: mechanism, dosing, pivotal-trial efficacy, safety and tolerability. The standing call (best-in-class potential, differentiated, comparable, behind, too early to call) is a judgment from published data. Most comparisons are across separate trials, so differences in patients, endpoints and follow-up limit how much weight a gap can bear.' }))));
    root.appendChild(section('Best-in-class screen', null, h('div', { class: 'prose' },
      h('p', { text: 'The screen asks a narrower question than the standing call: is a tracked drug the best drug in its class, or a credible candidate to become it, and how strong is the proof? For each class it names the drug to beat and its weak point, lists every head-to-head trial, scores the main drugs from 1 to 5 on efficacy, safety, dosing and strength of evidence, and gives each tracked drug a status with the event that would prove or disprove it.' }),
      h('p', { text: 'Evidence is graded from strongest to weakest: a head-to-head randomized trial, an indirect comparison across trials with matched patients and endpoints, a plain cross-trial comparison, and mechanism only. "Best in class (proven)" needs a head-to-head win without a safety cost, or an established standard that challengers have failed to beat. Every strong call was sent to a second reviewer instructed to refute it and to downgrade when in doubt. Best in class is not the same as best stock: the advantage also has to be unpriced.' }))));
    var wd = watchData();
    root.appendChild(section('Best-in-class watch', null, h('div', { class: 'prose' },
      h('p', { text: 'The watch is a rule applied to the class records, not a judgment. For each class with a drug to beat it takes the headline measures on the class page and compares every unapproved drug in the class table (filed, Phase 3, Phase 2, Phase 1 or preclinical) with the drug to beat, on each measure where both have a number. The difference is taken as a share of the drug to beat\'s figure, with the sign turned so that positive always means better: more than ' + (WATCH_BAND * 100).toFixed(0) + '% better is "ahead", within ' + (WATCH_BAND * 100).toFixed(0) + '% either way is "in line", more than ' + (WATCH_BAND * 100).toFixed(0) + '% worse is "behind". A drug is flagged when it is ahead or in line on at least one measure, and the measures where it is behind are shown on the same row. Within a stage group the rows are ordered by the best efficacy result. A drug that matches only on a tolerability or convenience measure (told by the measure\'s name: discontinuations, adverse events, infusions per year and the like) is still flagged, but its row says so and it is listed last.' }),
      h('p', { text: 'Limits: the numbers come from separate trials with different patients, endpoints, doses and follow-up, not from head-to-head comparisons, and the ' + (WATCH_BAND * 100).toFixed(0) + '% band is a fixed rule that ignores trial size and confidence intervals. Phase 2 results come from small trials and often shrink in Phase 3. One or two measures per class do not cover safety, dosing and durability together, so a flag on a tolerability measure alone says nothing about efficacy. The drug to beat can itself be unapproved, and its number can come from an indication where its trial failed; the Drug to beat column says so. A Phase 3 or filed drug can be flagged on a Phase 2 number, which is marked under its stage where the trial note says so. A measure where the drug to beat scores zero is skipped. ' + wd.screened + ' of ' + CATEGORIES.length + ' classes could be screened; the rest have no drug to beat named or no number recorded for it. A flag is a reason to look, not a finding.' }),
      wd.sweep.classes ? h('p', { text: 'Phase 2 sweep: the class comparisons were built around approved drugs and the late-stage pipeline, so on their own they hold few early drugs. On ' + fmtDate(wd.sweep.date) + ' each of ' + wd.sweep.classes + ' classes with a drug to beat was searched once more for drugs from any sponsor in Phase 2 or earlier (and Phase 3 drugs with only Phase 2 results) that have reported a number on the same headline measures. A number was taken only when it is the same measure, in the same unit and direction, placebo-adjusted or absolute as the measure says; differences in dose, timepoint, population and trial size are allowed and written in the note beside it. Nothing was estimated, converted or read off a chart. A second analyst then opened the source for every number and removed whatever could not be confirmed, was on a different endpoint, or belonged to a discontinued programme. The sweep added ' + wd.sweep.rows + (wd.sweep.rows === 1 ? ' drug' : ' drugs') + ' and ' + wd.sweep.values + (wd.sweep.values === 1 ? ' result' : ' results') + (wd.sweep.metrics ? ', and a benchmark measure in ' + wd.sweep.metrics + (wd.sweep.metrics === 1 ? ' class' : ' classes') + ' that had none' : '') + '. It ran on a lighter research model than the class comparisons, with at most two web searches per class, so it is a first sweep and not a census: a drug that is missing may simply not have been found. The ' + wd.sweep.notComparable.length + ' early drugs it found with results but no like-for-like number are listed under the table on the watch tab and on each class page; the second check covered the numbers that were added, not that list.' }) : null,
      wd.sweep.classes ? h('p', { text: 'Third check: each flag that rested on a sweep number was then put to three independent skeptics, one re-deriving the number from its sources, one testing whether the comparison is fair, and one checking what has happened to the programme since. The numbers held up, with one small correction. A flag was taken off where the result was measured at a different point in time from the measure it was filed under, where it was a post hoc or off-treatment variant of the measure, where a median survival time rested on fewer than 20 patients, where the figure was the best of several doses in a trial that missed its primary endpoint, and where the programme is shelved or dormant. Those drugs are listed with the not-compared drugs, or under what was removed on the class page. For the flags that remain, the skeptics\' main objection stands and cannot be fixed: an early, small, sometimes single-arm result is not on the same footing as a Phase 3 figure. The note beside each number says what it rests on.' }) : null)));
    var uni = VALUE.universe || {};
    root.appendChild(section('Value screen', null, h('div', { class: 'prose' },
      h('p', { text: 'A different question from the catalyst ranking: which companies are priced below the model value. The universe is every US-listed biotech and pharma company between $200M and $15B' + (uni.listed ? ' (' + uni.listed + ' listings on ' + fmtDate(VALUE.asOf) + ')' : '') + ', less those already on the catalyst list, a few listings that are not ordinary shares, and businesses that do not develop or sell their own branded drugs.' + (uni.added && has(uni.added.note) ? ' ' + uni.added.note : '') }),
      h('p', { text: 'First pass: one analyst pass per company collects the balance sheet and up to four drugs, with probabilities of approval set around base rates for each stage, and the same rNPV engine values them. These figures run generous (about half the companies come out above their price), use basic share counts where no diluted count was found, and have had no second check.' }),
      h('p', { text: 'Deep dives: the 40 cheapest-looking companies above $250M went to three independent reviewers, each ranking them from a different angle (a skeptic looking for flawed inputs, a balance-sheet view, and what could settle the question within 18 months). The 20 with the most votes were researched from primary sources with a second analyst check, the same process as the catalyst list. The other 20, and everything below $250M, were not researched; they are in the first-pass table.' }),
      h('p', { text: 'Each researched company gets a read: mispriced on the evidence, cheap for a reason, value trap risk, or not cheap on closer look. The read is a judgment made after corporate overhead and early research spending, which the model does not charge, so it can differ from the sign of the gap. The strongest read went to a further skeptical check and was downgraded when in doubt. Both stages of this screen ran on a lighter research model than the catalyst list. Nothing here is a recommendation.' }))));
    root.appendChild(section('Value screen: second round and asset grades', null, h('div', { class: 'prose' },
      h('p', { text: 'Second round (28 Nov 2026): the first round researched the 20 cheapest-looking companies. The second asked a narrower question: which companies trade below or near their rNPV and own assets worth holding for ten years. Of the first-pass companies not yet researched, those whose quick model value was no more than 10% below the price went to three judges, who each scored every one from 1 to 5: on long-term asset quality, on whether the discount survives a hard look, and on staying power (cash, debt and dilution). The scores are on the first-pass table as a quick read. They come from first-pass notes and the judges\' own knowledge, not from research. The companies scoring 3 or better on assets were ordered by asset score, then by the judges\' vote, and the first 48 were researched in depth, in two tranches of 24, with a second analyst check, the same way as the first round. Of the seven others that scored 3 or better, six have not been researched; the seventh, DBV Technologies, was researched on request. Thirteen companies in all were researched on request: Generate Biomedicines on 30 Nov 2026, although its quick model value was below the price; Olema Oncology on 1 Dec 2026, although the judges had scored its assets 2 of 5; Alumis, DBV Technologies, Atea and Vanda on 6 Dec 2026, after a scan of trial results found a positive late-stage trial at each; and Allogene, Agenus, Rigel, Cullinan, ORIC, Benitec and Monte Rosa on 7 Dec 2026, after the registry scan listed a drug with a new mechanism at each (at Agenus as a partner on another sponsor\'s trial, and at Cullinan a drug the company had already stopped). The catalyst-list companies priced below the model, or with a model value no more than 10% below the price, got the same account of their price; the rest of the catalyst list is priced further above the model and is marked as such. Every "Mispriced on the evidence" read from the second round was then challenged by two skeptics, one on what shareholders receive after overhead and dilution and one on the inputs, and none survived both. All four came from the first tranche; the second tranche produced none. Before the second tranche was published, every figure quoted in a write-up was checked against the value this page computes from the same record, and 50 were corrected in 35 write-ups.' }),
      h('p', { text: 'Long-term assets: a researched company can be graded as a ten-year holding, whatever its price. Franchise: an approved or pivotal-proven drug that is first or best in a large or growing market, with exclusivity to 2035 or later, economics the company mostly keeps and a second leg. Solid: a real long-lived asset with one clear weakness (a single product, a crowded class, a partner holding about half, or strong Phase 2 data awaiting Phase 3). Unproven: the value rests mostly on assets without controlled proof. Short-lived: the main asset loses exclusivity before 2032, is shrinking, is a me-too, or mostly belongs to a partner. The grade is a judgment from the research record, checked by a second reviewer told to downgrade when in doubt. The list at the top of the Value tab shows the companies graded Franchise or Solid that are priced below the model value or within 10% above it. It is a place to start reading, not a recommendation.' }),
      h('p', { text: 'Gap-closing ranking (29 Nov 2026): the companies read as cheap for a reason whose assets grade Solid were taken one step further. For each, an analyst set out the reason for the low price, the dated events that would settle it, the odds of each, what a share would be worth on the model after a good and a bad outcome, and the money the company needs first, and checked for news since the research. Two skeptics challenged each case, one on the dates and odds and one on whether a good outcome would in fact close the gap, and an editor kept the more cautious figure wherever they differed, so the value after costs is the lowest of three estimates and in places includes a cut to an input the skeptics could not support (each case says how it was reached). Three judges then ranked the companies, each on a different question: the probability-weighted payoff, how soon and how cleanly the question is settled, and which would be least regretted if the event disappoints. The order shown adds the three ranks. The odds and values are judgments made by a research model on the lighter setting, the values rest on this page\'s model, and a company can rank first and still lose money.' }),
      h('p', { text: 'Pipeline cut (29 Nov 2026): a different question from the asset grade, which favours approved drugs. The companies priced below the model value with a quarter or more of their drug value in drugs not yet approved were taken, and two things were done for each from its research record. First, the spending the drug-by-drug model leaves out was estimated: general and administrative expense, research that belongs to none of the modelled drugs and pre-launch selling cost, as a yearly figure charged until the company can fund itself, and the shares it will probably have to sell before then. The page charges that spending at the company\'s discount rate, before tax, and issues the new shares at the share price; the result is the value after spending. Second, the lead unapproved drug was graded on its evidence. Proven in a controlled trial: a randomized, controlled trial met its primary endpoint with a meaningful effect and the filing rests on it. Strong signal: a controlled Phase 2, or a registrational single-arm study where the regulator accepts one, showed a clear effect on the pivotal endpoint, the mechanism is validated by an approved drug or by human genetics, and a pivotal trial is running with an agreed design. Early signal: the case rests on open-label, small or biomarker-only data, a mixed Phase 2, a mechanism not yet validated in the disease, or a pivotal design not yet agreed. Contested: a pivotal trial missed or gave a mixed result, the regulator has refused or disputed the package, or a safety problem threatens the label. A skeptic checked each estimate and each grade. The list shows the companies priced below the value after spending whose lead drug grades in the top two. The grade is read from the research record and not from a fresh comparison with competing drugs, and the spending estimate is the largest source of error in the value.' }),
      h('p', { text: 'Stress test and value after costs (8 Dec 2026): two harsher readings sit beside the gap on the Value tab and on each company page. After costs takes off the spending the model leaves out and adds the shares the company will probably have to sell; it comes from the spending estimate in the record or, where there is none, from the value a gap-closing case worked out by hand. Since 9 Dec 2026 the new shares are counted at the share price or, when it is lower, at the model value per share: sold for more than the model value they would add to the value of today\'s shares, and the value after costs could come out above the value before them. Where the model value is not above zero no price on the model would sell the shares, so the spending comes off and nothing is raised. The stress test cuts the odds of approval by a third for every drug not yet approved, cuts the commercial value of every drug by a quarter and counts nothing for a drug before Phase 3, neither its value nor its development cost; cash and debt are unchanged. With both applied, the development the model sets against the dropped drugs is taken off as well: the company still pays for it and no cost estimate covers it. Thirteen companies with drugs on the market had no cost estimate and were given one on 8 Dec 2026: the gap between the company\'s operating result and what the model credits at today\'s sales, with development taken as the model charges it and stock compensation counted as a cost, followed along the model\'s own sales with costs flat and with costs growing 3% a year, the midpoint taken, charged until the gap closes and for five years at most. Where the record already stated a larger figure for the same costs and a skeptic could support it, the record\'s figure was kept. Four second analysts checked the thirteen against the records and the quarterly filings the same day; nine estimates changed, four were kept, and all thirteen are marked as checked. Limits: the spending is charged before tax; stock compensation is charged at today\'s expense as a stand-in for the awards still to be made, which is too little where a company grants more than that (Arcutis granted about twice it in 2026) and too much where it grants less, and each of the thirteen says what it would be without it; for the thirteen the estimate assumes the cost base does not fall when a development programme ends; a gap-case figure is fixed at its date and can already include cuts to inputs, so the stress test on top of it counts some cuts twice; the stress factors are round numbers, not estimates; and a company that passes both readings by less than 10% is at the line, not clear of it.' }))));
    root.appendChild(section('Price check', null, h('div', { class: 'prose' },
      h('p', { text: 'Two figures sit on each company page and on the Price check tab, worked out from the same model and the same share price as the rest of the page, with any edits made in this browser. Value if all approved is the model value per share with the odds of approval and of the next catalyst set to 100% on every modelled drug line and nothing else changed; at certain approval the remaining development cost is charged in full, so for a few companies it comes out below the model value. Peak needed is the peak sales of the lead drug at which the model value per share equals the share price, with that drug\'s odds, timing, margin, exclusivity and costs and every other line as the record has them. The lead drug is the one named under Pipeline promise, or else the line with the largest peak sales. It is found by halving the interval between nothing and ' + (typeof PriceCheck !== 'undefined' ? PriceCheck.MAX_MULTIPLE : 200) + ' times the modelled peak until the value is within half a cent of the price. Where the rest of the model already reaches the price, the page says the price is covered without this drug.' }),
      h('p', { text: 'The reading compares the price with the model value and with the larger of the model value and the value if all approved. At or below the model value: the price is no more than the model value. Within reach of the modelled drugs: the price lies between the two, so a different view of the odds could close the gap. Beyond the modelled drugs: the price is above both, so even with every approval certain the model does not reach it; the gap rests on what the model does not count, such as larger sales or uses and drugs it does not model, and a change to the odds cannot close it.' }),
      h('p', { text: 'Limits: the first figure changes only the odds and the second only the lead drug\'s peak sales; neither adds a drug or a use the record does not model, and neither changes the discount rate, the timing or the costs. A peak several times the modelled one is a measure of the gap, not a judgment that such sales are possible or impossible. Both are model outputs, not forecasts or targets.' }))));
    var CS = (BT.candidates || {}), csw = CS.sweep || {}, cy = (CS.spendingTest || {}).years || 2, cyrs = cy === 2 ? 'two' : String(cy);
    if ((CS.companies || []).length) root.appendChild(section('Candidates', null, h('div', { class: 'prose' },
      h('p', { text: 'The Candidates tab lists listed companies working on newer types of medicine that the tracker had no full research record for at the time. They come from one sweep of ' + (has(csw.source) ? csw.source : 'ClinicalTrials.gov') + (has(CS.asOf) ? ' on ' + fmtDate(CS.asOf) : '') + ': the trials started since ' + (has(csw.startedSince) ? fmtDate(csw.startedSince) : 'the start date') + ' in ' + (csw.areas || []).length + ' areas (' + (csw.areas || []).map(function (a) { return a.label; }).filter(has).join('; ') + '), ' + (isNum(csw.trials) ? csw.trials.toLocaleString('en-US') + ' trials in all' : '') + '. The sponsors were read for listed companies whose main programmes are of these types, those the tracker already covers in full were set aside, and ' + (isNum(csw.found) ? csw.found : 'some') + ' companies were picked out. It is a reading of the registry, not a complete list of every listed sponsor. ' + (isNum(csw.screened) ? csw.screened : 'Some') + ' of them were screened; the rest are named on the tab with the reason they were not.' + (candAddedSentence(CS) ? ' ' + candAddedSentence(CS) : '') }),
      h('p', { text: 'Each screened company has a quick record in the Value screen\'s first-pass format: the balance sheet and up to four drugs, from one analyst pass, priced at its own close and valued by the same code as the first pass. Quick value is that record\'s rNPV per share. Runway is cash, with any cash raised since the balance sheet, divided by the quarterly burn. Newness is a score of 0 to 100 for each drug, on the rules of the Target evidence view (precedent on the target, crowding and type), with its reason and any caveat. The dose check asks whether the company has an open question about the dose of its lead drug and when the answer is due. A second reader checked the balance-sheet facts of some records. A going-concern statement was looked for in each company\'s latest filing or, where the filing could not be read, in its results release; each row says which.' }),
      h('p', { text: 'The spending test uses the engine\'s own spending mechanism, the one behind the value after costs. The yearly spending is four times the latest quarterly burn, charged for ' + cyrs + (cy === 1 ? ' year' : ' years') + ' from the valuation date at the company\'s discount rate. The money to raise is that spending for ' + cyrs + (cy === 1 ? ' year' : ' years') + ' less the cash, and never less than nothing; cash raised after the balance-sheet date counts as cash where the record names it. The new shares are counted at the share price, or at the quick value per share when that is lower, as on the Value tab. After spending is the value per share that leaves, floored at zero, against the price. The price check is the Price check tab\'s calculation on the same quick record: the value with every approval certain and, for a company priced above the quick value, the peak sales its lead drug would need for the quick value to equal the price.' }),
      h('p', { text: 'The test leans both ways. It is harsh because the quick value already charges each drug\'s remaining trial cost, and the burn pays for those trials too, so some spending counts twice. It is kind because the spending is charged for ' + cyrs + (cy === 1 ? ' year' : ' years') + ' only, and most of these companies will spend for longer before a drug earns money.' }),
      h('p', { text: 'Three groups. Holds after spending: priced below the quick value and still below the value after spending, and no going-concern statement was found. Does not hold: priced below the quick value, but the value after spending is at or below the price, the latest filing has a going-concern statement, or there is no burn figure to test with. Priced above the quick value: the price is at or above it.' }),
      h('p', { text: 'Limits: every figure rests on a single pass, and most records are at low confidence. Prices are each record\'s own close and the daily update does not refresh them. Newness measures precedent on the target, not the quality of the drug or its data. No source found in the dose check showed AI choosing a dose. Where the Value screen\'s first pass has its own quick record for the same company, the tab shows both; two quick records by different analysts can differ a lot. A company researched in full after the sweep stays on the tab with a link to its record: the table keeps its quick figures and its group, and the row gives what the full record found. Model output, not a forecast or a target.' }))));
    root.appendChild(section('Scientific opportunities', null, opportunityView.method()));
    root.appendChild(section('Catalyst analysis', null, analysisView.method()));
    var mw = MECH.weights || {};
    root.appendChild(section('New mechanisms', null, h('div', { class: 'prose' },
      h('p', { text: 'A separate question from value: which drugs on the tracker work in a way no approved medicine does, and how interesting is the mechanism. A drug is listed when it is not yet approved and fits one of four kinds. A new kind of medicine: none of its type is approved. A new target: no approved medicine acts on it. A known target hit in a new way: for example destroying a protein that approved drugs only block, hitting one subtype or one mutant form, or switching on what others switch off. A proven mechanism in a new disease: the mechanism is approved elsewhere and nothing of its kind is approved in this disease. Approved means approved by the FDA or, where a search found it, by the regulator in China, Europe or Japan. A drug that is itself approved abroad but not in the US stays on the list if it is the first of its kind. Left out: follow-on drugs in an approved class, new formulations, new ways of delivering an approved mechanism in the same disease, and drugs whose target the company has not disclosed.' }),
      h('p', { text: 'Four things are judged from 1 to 5. Biology: how strong the reason is to believe the mechanism changes the disease in people. Novelty: how new it is. Prize: what it opens up if it works, in the patients it could reach and in other diseases the same approach could then take on. Doable: whether a drug can reach its target and act on it safely. The score is ' + (mw.biology || 0) + '% Biology, ' + (mw.novelty || 0) + '% Novelty, ' + (mw.prize || 0) + '% Prize and ' + (mw.doable || 0) + '% Doable, scaled so that four fives make 100 and four ones make 20. It is a judgment and not a probability, and it enters no value: the odds of approval and the rNPV beside it come from the company models, which is how a drug with nothing shown in people still gets an rNPV, at low odds.' }),
      h('p', { text: 'Two labels say where a judgment stands. Shown in people has four levels: no results in people; the drug acts as intended in people (it reaches its target and a marker moves) with no patient benefit shown; an early patient signal (patients did better in a small or uncontrolled study); and a controlled or registrational trial has reported. That label says how far the mechanism has been tested, not that the result was good: a failed trial counts, and it lowers the Biology judgment. Rests on names the main support for the Biology judgment: the drug acts on the direct cause of the disease, human genetics, another medicine\'s results in patients, its own trial results, animal and cell work, or a reasoned idea with mixed or thin support.' }),
      h('p', { text: 'Limits: the judgments were made by the research model' + (MECH.asOf ? ', last on ' + fmtDate(MECH.asOf) : '') + ', from the tracker\'s records and its general knowledge of the biology. There is no written case for each drug, only the labels and the four numbers. At the first scoring, on 6 Dec 2026, a second pass checked 32 of the labels against approvals and trial results found by search, and 15 entries were changed, some of them to keep the labels consistent with each other; the other judgments had no second check. On 7 Dec 2026, 15 drugs were added: 13 at the seven companies researched that day, and Legend\'s LB2501 and Immunocore\'s IMC-P115C. A second pass checked the kind and the level of proof of each against the tracker\'s records and against approvals found by search, and changed none. The list covers the tracked companies only, which were chosen for near-term catalysts and for value, so most early drugs with new mechanisms sit at companies that are not here. The daily update does not rescore the list: a drug that is approved or dropped leaves it, and nothing else changes until it is scored again.' }))));
    var rc = REG.counts || {};
    root.appendChild(section('Registry scan', null, h('div', { class: 'prose' },
      h('p', { text: 'The Registry scan view of New mechanisms asks the same question outside the tracker, from one source: ClinicalTrials.gov. The scan pulls every active, company-sponsored Phase 1 to 3 trial of a drug, biological or genetic intervention' + (rc.trials ? ' (' + regCount(rc.trials) + ' at the last scan)' : '') + '. In each trial the drug under test is an intervention given in an experimental arm that is not a placebo, a standard treatment or a background drug: one that four or more sponsors give, or that two or more give and the registry lists among its indexed substances. Trials of one drug are grouped by sponsor and name, and the same code under two sponsors is one drug with partners. Copies of marketed medicines, imaging agents and follow-up studies that give no drug are left out.' }),
      h('p', { text: 'The scan then reads what the records say the drug acts on, by pattern: "NAME, a KRAS G12D inhibitor", "an antibody that binds to X", "anti-X CAR-T". It keeps the target with the strongest wording and the sentence it came from. It also reads the kind of medicine, from a fixed list of kinds. For every target (a two-target drug has two) and for each kind, it asks the registry how many interventional trials of any sponsor name it in the title, summaries, drug names, descriptions or keywords, when the first was posted, and how many are Phase 3 or 4. Where records give a spelled-out name with its symbol, the two are counted as one target. A named form of a target whose family is already in Phase 3 with others is not listed.' }),
      h('p', { text: 'A drug is listed in one of three cases: no Phase 3 or 4 trial names its target (or kind); the only ones that do are its own sponsor\'s; or one or two by other sponsors do. The page calls the first two new and the third nearly new. Each listed drug is then looked up by name, and one with a Phase 4 trial, or an expanded-access record marked approved for marketing, is dropped. The score is 50, 45 or 30 for the three cases, plus 20 where the first trial naming the target was posted within three years (10 within six) and 10 where five trials or fewer name it (5 for fifteen or fewer). A target known only by a spelled-out name gets neither addition, because such a name is worded too many ways to count, and a target read from a bare label loses 5. The kind of medicine is scored the same way, and a quarter of the smaller figure is added to the larger. The score orders the list. It is not a probability and not a view of the science.' }),
      h('p', { text: 'Limits: the scan reads the registry and nothing else. Only about one drug in six states a target it can read' + (rc.withTarget && rc.drugs ? ' (' + regCount(rc.withTarget) + ' of ' + regCount(rc.drugs) + ')' : '') + '. A target that older Phase 3 records worded differently, or did not name, looks newer than it is. The registry does not record approvals, so targets the reviewer knows to have a marketed medicine are removed by hand, each with its reason, in data/src/registry-notes.json; that list comes from memory, not from a source, and is incomplete. Patterns misread some sentences: the first scan was read by hand twice, the misreadings found were fixed by rule or listed in the same file, and every row quotes its source sentence so that a wrong reading can be seen. A sponsor is matched to a tracked or screened company by name, so a subsidiary under another name is missed. The scan is run by hand, and each run records which drugs joined the list, moved up a phase or left it.' }))));
    if (TGT.drugs.length) root.appendChild(section('Target evidence', null, h('div', { class: 'prose' },
      h('p', { text: 'The Target evidence view of New mechanisms checks each unapproved drug on the tracker against human genetics. First each drug was given the gene whose product it acts on, the way it acts and its disease, from the tracker\'s own record: two independent passes made the assignment, the two were compared line by line and the differences were settled by hand. Antibody-drug conjugates, cell therapies and radioligands are marked as using their target only as an address on the cell, and anti-infectives as acting on no human gene; neither gets a genetics level.' }),
      h('p', null, 'The scan then asks Open Targets, a public database, for its direct evidence on each gene: for every disease, a score from 0 to 1 built from population studies (GWAS), rare-variant studies and rare-disease genetics (ClinVar, Orphanet, ClinGen and others). The level is the best score on the drug\'s disease or on any of its forms: 0.6 or more is Strong, 0.3 or more Supported. Where only the next wider disease reaches 0.3 the level is Broader disease only; anything lower is Weak; nothing above 0.05 is None found. For a cancer the scan also asks whether the gene is a known cancer gene in that tumour, from the Cancer Gene Census and IntOGen; where it is, and the inherited evidence is short of Supported, the drug is filed under Tumour genetics. The reason to care is an analysis of past drug programmes in which mechanisms with genetic support were 2.6 times as likely to go from clinical development to approval (',
        h('a', { href: TGT_PAPER, target: '_blank', rel: 'noopener noreferrer', text: 'Minikel and others, Nature, 2024' }), ').'),
      h('p', { text: 'The other drugs on a target come from three places: the tracker itself; active company trials on ClinicalTrials.gov; and Open Targets\' record of drugs by mechanism, which is curated and lags new drugs. A drug in a trial is tied to a gene in one of three ways: its trial record states the target, read with the registry scan\'s rules (about one drug in six); Open Targets has the drug under the same name with a mechanism; or the opening sentence of the drug\'s own description in a trial record names the gene beside a word such as inhibitor or targeting. A target name that several genes go by is matched only through a short hand-kept list. A further hand-kept list ties a few dozen well-known drugs to their gene where the records say nothing a rule can read, and takes off readings known to be wrong. The lists are therefore a floor, not a census: a rival that states no target in its records, and that nobody has added by hand, is missing.' }),
      h('p', { text: 'Approved on the target counts the medicines Open Targets records as approved on the same gene in the same direction, in any disease, including ones later withdrawn. Open Targets ties an enzyme replacement to no gene and can lag a new approval by a release or more, so a short hand-kept list adds the approved medicines it misses. None means the target is unproven in people as far as those two sources go.' }),
      h('p', { text: 'Results due elsewhere lists the Phase 2 and later trials of those other drugs by primary completion date, for two years ahead. A date in the last six months is kept while the registry still lists the trial as active, because the result may not be out; the page says the date has passed. Each drug gets a row for its nearest trial and one more for each later trial that is the first in a tracked drug\'s disease. A company\'s own drug under another name is left out. A result is taken to read through to a tracked drug only when the two push the gene the same way, as far as the records say, and never from a drug that merely uses the protein as an address to one that changes what it does. A row is marked same disease when the trial\'s condition is the tracked drug\'s disease, a form of it or the disease it is a form of, and unproven target when no approved medicine acts on the gene that way. The view opens on the most telling rows: those with an unproven target, and those in the same disease on a target with fewer than ' + TGT_CROWDED + ' approved medicines, which leaves out the crowded targets where one more result changes little. At other companies runs the genetics check on the registry\'s drugs, matching each trial\'s condition to a disease by name, and keeps those with strong or supported evidence.' }),
      h('p', { text: 'Newness ranks the tracked drugs by how new their target is, from 0 to 100, from the facts above and nothing else. Precedent, up to 60 points: 60 if no approved medicine acts on the target the same way and no other drug doing so has reached Phase 3 (First on its target); 45 if none is approved but another has reached Phase 3 or been filed (First, with a rival close); 20 if approved medicines act on it the same way, but not in this disease (Proven target, new disease); 0 if one does in this disease or a closely related one (Follow-on). Crowding, up to 20: other drugs in company trials or on the tracker that act on the target the same way, each drug counted once however many diseases it is tried in: none 20, one 14, two or three 8, four to six 3, more 0. Type, up to 20: 20 if no approved medicine of any kind acts on the target, 12 if approved ones do but none of this drug\'s broad type (small molecule, antibody, antibody-drug conjugate, protein, oligonucleotide, gene therapy, cell therapy, radiopharmaceutical and so on), 0 if one of the same type is approved, and 6 if the type of the approved ones is not on file. A drug that acts on several genes is scored on the newest of them, and its reason says so. Drugs with no human gene target on file are not ranked and come last. Many drugs share the top score of 100, most of them gene or enzyme replacements for single-gene diseases, first on their gene almost by construction; drugs level on the score keep the genetic-support order.' }),
      h('p', { text: 'The facts come in full from the scan: for each gene, every approved medicine by the way it acts, with its type and the diseases Open Targets records it as approved in, and the other molecules at Phase 3. An approved medicine counts as being in the same disease when one of its approved diseases is the drug\'s own disease, a form of it or the next broader disease in Open Targets\' disease tree; or when the disease names share a word that names a particular disease; or when the tracker\'s own research on the drug (its indication, competition, results, and its category\'s standard of care and approved drugs) names the medicine. Each part has limits. Open Targets\' record of approvals lags: in a check of 30 drugs called Proven target, new disease, 6 were wrong (one of them borderline), mostly because a newer approval in the same disease, such as a KRAS inhibitor in colorectal cancer, was not yet in the record. Open Targets does not tell a bispecific from another antibody, or a peptide from a protein, so those count as the same type; the few approved medicines it gives no type are typed from the stem of their name. And a new target is not always new biology: zilebesiran acts on AGT, the source of angiotensin, which no approved medicine targets, yet blood-pressure medicines already act further down the same pathway. Where the research model of the New mechanisms list has judged the same drug, its label and its novelty score from 1 to 5 are shown beside the score; they are not part of it.' }),
      h('p', { text: 'Limits: the check is one gene against one disease. It does not test whether the drug pushes the gene in the direction the genetics favours, and it gives no credit for support on a partner in the same pathway, such as the receptor when the drug binds its ligand, or for evidence filed under a measurement instead of a disease. So an inhibitor of a gene whose loss raises the risk of a cancer still shows support, and a drug such as an INHBE silencer, whose genetic case rests on body-fat distribution, shows none. A trial\'s condition is matched to a disease by name or synonym, and some are matched loosely or not at all. Completion dates are the sponsors\' own estimates. The scores are Open Targets\' own and move with its releases' + (has(TGT.openTargets) ? ' (release ' + TGT.openTargets + ', read ' + fmtDate(TGT.asOf) + ')' : '') + '. Nothing in the view feeds an rNPV.' }))));
    var AIM = BT.ai || {};
    if ((AIM.criteria || []).length) root.appendChild(section('AI biotechs', null, h('div', { class: 'prose' },
      h('p', { text: 'The AI biotechs tab lists companies listed in the US that develop their own drugs and for which, by their own account in SEC filings, AI, machine learning or computational design is central to how they find those drugs (Built on AI). A short second group is not built around AI but has made a documented, material use of it (Material use). Sellers of AI software with no drugs of their own, large pharmaceutical companies and companies not listed in the US are left out; the tab names the best known of them and says why.' }),
      h('p', { text: 'The evidence was gathered first, company by company, from filings, company releases and trial registries. Each company was then scored from 0 to 5 on ' + AIM.criteria.length + ' criteria from that evidence alone. The first ' + (AIM.criteria.length - 1) + ' measure use and the last measures proof. The total sets the order; a tie goes to the higher sum of the criteria that measure use. A company\'s own words ("AI-native", "AI-designed") count as a claim, not as evidence: the score rests on what the filings and results show the AI did.' }),
      AIM.criteria.map(function (k) { return h('div', null, h('p', null, h('strong', { text: k.name + '. ' }), k.what), list(k.levels)); }),
      (AIM.notes || []).length ? list(AIM.notes) : null,
      h('p', { text: 'The score has no part in any valuation. The pipeline value shown beside it is the tracker\'s model of the company\'s drugs: the full research record where the tracker has one, and otherwise a quick model in the first-pass format (one analyst pass, no second check), which the same engine values. For a company outside the first pass\'s size range the quick model is kept with the AI list and appears only on that tab.' }),
      ((AIM.otherDrugs || {}).rows || []).length ? h('p', { text: 'Under the ranking the tab lists drugs with AI, machine learning or computational design behind them that belong to companies outside the list: large pharmaceutical companies, private companies and companies listed elsewhere. A drug is listed when a paper, a filing or a company release says what the method did for it; physics-based simulation is kept in a group of its own. Each drug still in development carries a quick model of the drug alone, in its lead use, valued by the same engine at the tracker\'s discount rate for the kind of company that carries it. That figure is the whole drug\'s value to everyone with a share in it together. It is not divided between the owner, its partner and the company that designed the drug, and it is set against no share price. A stopped drug has no value. The list is what one research pass found, not a census.' }) : null)));
    root.appendChild(section('Limits', null, h('div', { class: 'prose' },
      h('p', { text: 'Peak sales and probabilities are estimates and carry most of the uncertainty; edit them on the company page to see how much the answer moves. Prices are the closing prices of the snapshot unless live quotes are available: inside the terminal from its quote feed (real time, one exchange), standalone from the local server (Yahoo, delayed). The top bar says which prices are shown and when they were fetched. Edits are stored in this browser only. Nothing here is investment advice.' }),
      notes.length ? list(notes) : null)));
    mount(root, 'method');
  }

  // ---------- value screen ----------
  // Which companies are priced below the model's value. Two layers: every company researched in depth (the catalyst list plus the
  // value screen's own deep dives), valued live like any company page; and the first pass over the wider universe (BT.value), a quick
  // model from one analyst pass with no second check.
  var VALUE_CLASS = { 'Mispriced on the evidence': 'v-best', 'Cheap for a reason': 'v-comp', 'Value trap risk': 'v-behind', 'Not cheap on closer look': 'v-early' };
  var valueState = { show: 'below', fpKey: 'gap', fpDir: -1, fpAll: false, open: {} };   // show: below | costs | stress | all (the cut of the researched table)
  function fmtNetPct(x) { return isNum(x) ? (x < 0 ? '−' : '') + Math.abs(x * 100).toFixed(0) + '%' : '–'; }   // a fraction of market cap, with a true minus
  function valueTag(v) { return v ? h('span', { class: 'tag ' + (VALUE_CLASS[v] || 'v-early'), text: v }) : h('span', { class: 'muted', text: '–' }); }
  // The second read on a researched company: its assets graded as a ten-year holding, whatever the share price.
  var ASSET_CLASS = { 'Franchise': 'v-best', 'Solid': 'v-comp', 'Unproven': 'v-early', 'Short-lived': 'v-behind' };
  var NEAR = 1 / 1.1 - 1;   // "near rNPV": priced no more than 10% above the model value, which is an upside of about -9%
  function assetTag(g) { return g ? h('span', { class: 'tag ' + (ASSET_CLASS[g.grade] || 'v-early'), title: g.reason, text: g.grade }) : h('span', { class: 'muted', text: 'not graded' }); }
  // n: room for the drug name; the exclusivity year is never cut off
  function assetLine(g, n) { return g ? [n ? clip(g.anchorAsset, n) : g.anchorAsset, has(g.exclusivityThrough) ? 'exclusivity to ' + g.exclusivityThrough : ''].filter(has).join(' · ') : ''; }
  function readRank(c) { var i = c.valueCase ? ['Mispriced on the evidence', 'Cheap for a reason', 'Value trap risk', 'Not cheap on closer look'].indexOf(c.valueCase.verdict) : -1; return i < 0 ? 9 : i; }
  function assetSection(c) {
    var g = c.longTermAssets;
    return section('Long-term assets', 'The assets graded as a ten-year holding, whatever the share price. A judgment from the research record, not a forecast.',
      h('p', { class: 'prose' }, assetTag(g), ' ', g.reason),
      kv([['Rests on', g.anchorAsset], ['Exclusivity expected to', g.exclusivityThrough], ['What could erode it', g.threats.length ? list(g.threats) : '']]));
  }
  function deepRows() {
    return COMPANIES.map(function (c) {
      var val = valuationOf(c), m = withLive(c).market, up = upcoming(c), lead = leadAsset(c, val), lv = lead ? val.byId[lead.id] : null;
      return {
        c: c, val: val, price: m.price, mcap: m.marketCapUSDm,
        netCashPct: isNum(m.cashUSDm) && m.marketCapUSDm > 0 ? (m.cashUSDm - (m.debtUSDm || 0)) / m.marketCapUSDm : null,
        lead: lead, leadShare: lv ? lv.shareOfPipeline : null,
        next: up.filter(function (k) { return k.importance === 'high'; })[0] || up.filter(function (k) { return k.importance !== 'low'; })[0] || up[0] || null
      };
    }).filter(function (r) { return isNum(r.val.upside); }).sort(function (a, b) { return b.val.upside - a.val.upside; });
  }
  function valueCaseSection(c) {
    var v = c.valueCase;
    function block(title, node) { return node ? h('div', { class: 'vc-block' }, h('h3', { text: title }), node) : null; }
    var sec = section('Why the price is low', null,
      h('p', { class: 'prose' }, valueTag(v.verdict), ' ', v.verdictReason),
      h('p', { class: 'prose', text: v.whyCheap }));
    add(sec, block('What the market appears to fear', v.marketFears.length ? list(v.marketFears) : null));
    add(sec, block('What would settle it', v.closesGap.length ? list(v.closesGap.map(function (e) { return (e.date ? fmtDate(e.date) + ': ' : '') + e.event; })) : null));
    add(sec, block('What would make it a trap', v.trapRisks.length ? list(v.trapRisks) : null));
    add(sec, block('Cash and financing', has(v.financing) ? h('p', { class: 'prose', text: v.financing }) : null));
    return sec;
  }
  // What would close the gap, and when: the gap-closing case of a company read as cheap for a reason (README, "Gap-closing cases").
  // A value per share with its distance from the price.
  function gapWorth(v, price) { return isNum(v) ? fmtPrice(v) + (isNum(price) && price > 0 ? ' (' + fmtSignedPct((v / price - 1) * 100) + ')' : '') : '–'; }
  // The two outcomes of an event weighted by its odds.
  function gapWeighted(e) { return isNum(e.probGoodPct) && isNum(e.valueIfGood) && isNum(e.valueIfBad) ? e.probGoodPct / 100 * e.valueIfGood + (1 - e.probGoodPct / 100) * e.valueIfBad : null; }
  // The odds-weighted value of a whole case at the event that matters most. An earlier event whose bad outcome would leave clearly less
  // than a bad outcome of that event is a gate: the case only reaches the later event if the gate goes well.
  function gapChained(g) {
    var d = g.events[g.decisiveEvent] || g.events[0], w = gapWeighted(d);
    if (w == null) return null;
    var reach = 1, total = 0;
    for (var i = 0; i < g.decisiveEvent; i++) {
      var e = g.events[i];
      if (!isNum(e.probGoodPct) || !isNum(e.valueIfBad) || !(e.valueIfBad < d.valueIfBad * 0.9)) continue;
      total += reach * (1 - e.probGoodPct / 100) * e.valueIfBad;
      reach *= e.probGoodPct / 100;
    }
    return total + reach * w;
  }
  function gapCaseSection(c) {
    var g = c.gapCase, price = withLive(c).market.price;
    var pk = g.pipeline && isNum(g.pipeline.rank) ? g.pipeline : null;
    function judgeLines(k) { return k && k.ranks && k.reasons ? [['Payoff', 'payoff'], ['Timing', 'timing'], ['Least regret', 'regret']].filter(function (x) { return isNum(k.ranks[x[1]]); }).map(function (x) { return x[0] + ', ' + k.ranks[x[1]] + (isNum(k.of) ? ' of ' + k.of : '') + ': ' + k.reasons[x[1]]; }) : []; }
    var sec = section('What would close the gap, and when', (isNum(g.rank) ? 'Ranked ' + g.rank + (isNum(g.of) ? ' of ' + g.of : '') + ' among the companies read as cheap for a reason with solid assets. ' : '') + (pk ? 'Ranked ' + pk.rank + (isNum(pk.of) ? ' of ' + pk.of : '') + ' among the pipeline companies priced below their value after spending. ' : '') + 'The events that would settle the reason for the low price, with the odds of each and what a share would be worth on the model afterwards. ' + (g.singlePass ? 'This case was written in one pass: it has not had the two-skeptic challenge or the ranking that the cases of 29 Nov 2026 had. Judgments' : 'Two skeptics challenged the case and the more cautious figures were kept. Judgments') + (g.date ? ' of ' + fmtDate(g.date) : '') + ', not forecasts.',
      h('p', { class: 'prose', text: g.cause }));
    var tb = h('tbody');
    g.events.forEach(function (e, i) {
      tb.appendChild(h('tr', null,
        h('td', { class: 'when' }, h('div', { class: 'l1 nowrap', text: e.date ? fmtDate(e.date) : 'No date' }), h('div', { class: 'l2', text: [e.dateBasis, i === g.decisiveEvent && g.events.length > 1 ? 'the one that matters most' : ''].filter(has).join(' · ') })),
        h('td', { class: 'why' }, h('div', { class: 'l1', text: e.event }), has(e.goodOutcome) ? h('div', { class: 'l2', text: 'A good outcome: ' + e.goodOutcome }) : null),
        h('td', { class: 'r num', text: fmtPct(e.probGoodPct) }),
        h('td', { class: 'r num', text: gapWorth(e.valueIfGood, price) }),
        h('td', { class: 'r num', text: gapWorth(e.valueIfBad, price) }),
        h('td', { class: 'r num', text: gapWorth(gapWeighted(e), price) }),
        h('td', { text: 'Settles ' + e.settles })));
    });
    sec.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null,
      h('th', { text: 'When' }), h('th', { text: 'Event' }), h('th', { class: 'r', text: 'Odds' }), h('th', { class: 'r', text: 'Worth if it goes well' }), h('th', { class: 'r', text: 'Worth if it does not' }), h('th', { class: 'r' }, tipSpan('Odds-weighted', 'The two values weighted by the odds. A rough guide: each row looks at one event only.')), h('th', { text: 'Of the reason' }))), tb)));
    var judges = isNum(g.rank) ? judgeLines(g) : [], pjudges = pk ? judgeLines(pk) : [];
    add(sec, kv([
      ['Value after costs', isNum(g.valueAfterCosts) ? gapWorth(g.valueAfterCosts, price) + ' a share against the price' + (g.singlePass ? '. ' : ', the lowest of three estimates. ') + g.valueAfterCostsBasis : ''],
      ['What no event settles', g.structuralPart],
      ['Money needed first', [g.financingBefore, isNum(g.dilutionPct) && g.dilutionPct > 0 ? 'About ' + fmtPct(g.dilutionPct) + ' more shares.' : ''].filter(has).join(' ')],
      ['Chance the reason is resolved', isNum(g.resolved12Pct) ? fmtPct(g.resolved12Pct) + ' a year from the date of the case' + (isNum(g.resolved24Pct) ? ', ' + fmtPct(g.resolved24Pct) + ' two years from it' : '') + ' (in the company\'s favour; a later event can undo an earlier one)' : ''],
      ['What still stands against it', g.objection],
      ['News since the research', g.newsSince],
      [pjudges.length ? 'Among the cheap-for-a-reason companies' : 'How three judges placed it', judges.length ? list(judges) : ''],
      [judges.length ? 'Among the pipeline companies' : 'How three judges placed it', pjudges.length ? list(pjudges) : '']]));
    add(sec, sourceList(g.sources));
    return sec;
  }
  // Pipeline promise (README, "Pipeline promise and spending"): the lead unapproved drug graded on its evidence, and the company's value
  // after the spending the drug-by-drug model leaves out.
  var PROMISE_CLASS = { 'Proven in a controlled trial': 'v-best', 'Strong signal': 'v-comp', 'Early signal': 'v-early', 'Contested': 'v-behind' };
  var PROMISE_TOP = { 'Proven in a controlled trial': 0, 'Strong signal': 1 };
  function promiseTag(p) { return p ? h('span', { class: 'tag ' + (PROMISE_CLASS[p.grade] || 'v-early'), title: p.evidence, text: p.grade }) : h('span', { class: 'muted', text: 'not graded' }); }
  function fmtUntil(y) { if (!isNum(y)) return ''; var k = y - Math.floor(y); return (k < 0.25 ? 'early ' : k < 0.75 ? 'mid-' : 'late ') + Math.floor(y); }
  function afterSpending(val) { return val && val.spending && isNum(val.spending.upsideAfter) ? val.spending.upsideAfter : null; }
  // Value after costs and the stress test (README, "Stress test and value after costs"). Both are worked out by the engine: after costs
  // from the record's spending estimate, or from the figure a gap-closing case arrived at when the record has no spending estimate.
  var COSTS_FROM = {
    spending: 'From the spending estimate in the record: the yearly spending the model leaves out, charged until the company can fund itself, and the shares it will probably have to sell, counted at the share price or at the model value per share when that is lower.',
    gapCase: 'From the gap-closing case, which worked the costs out by hand. Fixed at the date of the case.'
  };
  // How the reading counts the shares to be sold (the engine's spending.issueBasis): at the share price; at the model value per share when
  // that is below the price, so that the sale cannot add to the value of today's shares; or not at all when the model value is not above zero.
  function raiseInTable(sp) {      // closes the sentence in the "What it takes off" column
    var more = ' (about ' + fmtPct(sp.dilution * 100) + ' more shares)';
    return sp.issueBasis === 'price' ? ', and ' + fmtM(sp.raise) + ' of new shares sold at the share price' + more + '.'
      : sp.issueBasis === 'model' ? ', and ' + fmtM(sp.raise) + ' of new shares sold at the model value of ' + fmtPrice(sp.issuePrice) + ' a share, which is below the share price' + more + '.'
      : sp.issueBasis === 'unsold' ? '. The ' + fmtM(sp.raise) + ' the company must raise is left out: the model value is not above zero, so no price on the model would sell the shares.'
      : ', and no new shares.';
  }
  function sharesToSell(sp) {      // opens the "Shares to be sold" line, before the record's own sentence
    return sp.issueBasis === 'price' ? fmtM(sp.raise) + ', about ' + fmtPct(sp.dilution * 100) + ' more shares at this price. '
      : sp.issueBasis === 'model' ? fmtM(sp.raise) + ', about ' + fmtPct(sp.dilution * 100) + ' more shares when sold at the model value of ' + fmtPrice(sp.issuePrice) + ' a share, which is below the share price. '
      : sp.issueBasis === 'unsold' ? fmtM(sp.raise) + ', which the value after costs leaves out: the model value is not above zero, so no price on the model would sell the shares. '
      : 'None assumed. ';
  }
  function raisedClause(sp) {      // inside the "Value after spending" sentence
    return sp.issueBasis === 'price' ? ', and ' + fmtM(sp.raise) + ' raised at the share price'
      : sp.issueBasis === 'model' ? ', and ' + fmtM(sp.raise) + ' raised at the model value, which is below the share price'
      : sp.issueBasis === 'unsold' ? ', and nothing raised, because the model value is not above zero' : '';
  }
  var STRESS_TIP = 'The model value on harsher inputs: odds of approval cut by a third for every drug not yet approved, the commercial value of every drug cut by a quarter, and nothing counted for a drug before Phase 3. Cash, debt and other assets are unchanged. Below it, the same test with the costs charged as well.';
  var COSTS_TIP = 'The model value less the spending the drug-by-drug model leaves out (overhead, research outside the listed drugs, selling cost ahead of a launch), with the shares the company will probably have to sell, counted at the share price or at the model value per share when that is lower. Shown where the record has an estimate. Below it, the value per share.';
  function afterCosts(val) { return val && val.afterCosts && isNum(val.afterCosts.upside) ? val.afterCosts : null; }
  function costsCell(val) {
    var k = afterCosts(val);
    if (!k) return h('span', { class: 'muted', title: 'The record has no cost estimate.', text: '–' });
    return [delta(k.upside), h('div', { class: 'l2 nowrap', title: COSTS_FROM[k.basis], text: fmtPrice(k.perShare) + ' a share' })];
  }
  function stressCell(val) {
    var st = val && val.stress;
    if (!st || !isNum(st.upside)) return h('span', { class: 'muted', text: '–' });
    return [delta(st.upside), h('div', { class: 'l2 nowrap', text: isNum(st.upsideAfterCosts) ? fmtSignedPct(st.upsideAfterCosts * 100) + ' after costs' : 'costs not estimated' })];
  }
  // Company page: the model value, the value after costs, the stress test, and the stress test after costs, one under the other.
  function stressSection(c, val, price) {
    var st = val.stress, k = afterCosts(val), sp = val.spending, sIn = c.spending;
    if (!st || !isNum(st.perShare)) return null;
    var cut = Math.round((1 - st.oddsFactor) * 100), hair = Math.round((1 - st.valueFactor) * 100);
    var noSpend = !!(sp && sIn && k && k.basis === 'spending' && !(sp.pv > 0) && !(sp.raise > 0));   // the record looked and found nothing to charge
    var costsHow = !k ? 'The record has no cost estimate.'
      : noSpend ? 'Nothing: the record finds no spending the model leaves out, and no new shares.'
      : k.basis === 'spending' ? fmtM(sIn.annualUSDm) + ' a year to ' + fmtUntil(sIn.untilYear) + ', which is ' + fmtM(sp.pv) + ' in today\'s money' + raiseInTable(sp)
      : 'The value after costs from the gap-closing case above, fixed at the date of the case.';
    // The stress test drops the drugs before Phase 3 with their development cost. The company still pays that cost and no cost estimate
    // covers it, so the reading with costs takes it off too (the engine's stress.droppedDevelopment).
    var dropped = st.droppedDevelopment > 0.05 ? fmtM(st.droppedDevelopment) : null;
    var droppedHow = dropped ? ' It also takes off the ' + dropped + ' of development the model sets against the drugs before ' + st.firstStage + ': this reading gives those drugs no value, but the company still pays for them.' : '';
    var bothHow = !k ? 'The record has no cost estimate.'
      : noSpend ? (dropped ? 'There is no spending to charge, but the ' + dropped + ' of development the model sets against the drugs before ' + st.firstStage + ' is taken off: this reading gives those drugs no value, but the company still pays for them.' : 'The same as the stress test: there is no spending to charge.')
      : (k.basis !== 'spending' ? 'The stress test less the same amount per share that the gap-closing case takes off.'
        : sp.issueBasis === 'unsold' ? 'The stress test with the same spending charged and, as above, nothing raised.'
        : sp.issueBasis === 'none' ? 'The stress test with the same spending charged.'
        : 'The stress test with the same spending charged and the same new shares.') + droppedHow;
    function row(label, per, how) {
      return h('tr', null, h('td', { text: label }), h('td', { class: 'r num', text: fmtPrice(per) }),
        h('td', { class: 'r' }, isNum(per) && price > 0 ? delta(per / price - 1) : h('span', { class: 'muted', text: '–' })), h('td', { class: 'why', text: how }));
    }
    var sec = section('After costs and under a stress test', 'Two harsher readings of the same model, each against the share price of ' + fmtPrice(price) + '. They test how much of the gap rests on spending the model leaves out and on generous inputs. Neither is a forecast.',
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', null, h('tr', null, h('th', { text: 'Reading' }), h('th', { class: 'r', text: 'Per share' }), h('th', { class: 'r', text: 'vs price' }), h('th', { text: 'What it takes off' }))),
        h('tbody', null,
          row('Model value (rNPV)', val.perShare, 'Nothing: the sum of the parts above.'),
          row('After costs', k ? k.perShare : null, costsHow),
          row('Stress test', st.perShare, 'Odds of approval cut by ' + (cut === 33 ? 'a third' : cut + '%') + ' for every drug not yet approved, the commercial value of every drug cut by ' + (hair === 25 ? 'a quarter' : hair + '%') + ', and nothing counted for a drug before ' + st.firstStage + '. The drugs fall from ' + fmtM(val.pipelineRNPV) + ' to ' + fmtM(st.pipelineRNPV) + '; cash, debt and other assets are unchanged.'),
          row('Stress test, after costs', st.perShareAfterCosts, bothHow)))));
    // The three inputs behind the spending estimate, where the Pipeline promise section above does not already set them out.
    if (sp && sIn && !c.pipelinePromise) add(sec, h('div', { class: 'vc-block' }, h('h3', { text: 'Spending the model does not charge' }), kv([
      ['Left out each year', (noSpend ? 'Nothing. ' : fmtM(sIn.annualUSDm) + ' a year. ') + sIn.annualBasis],
      ['Charged until', (noSpend ? '' : fmtUntil(sIn.untilYear) + '. ') + sIn.untilBasis],
      ['Shares to be sold', sharesToSell(sp) + sIn.raiseBasis]]),
      h('p', { class: 'note', text: 'Estimated from the research record' + (sIn.date ? ' on ' + fmtDate(sIn.date) : '') + (sIn.checked ? ' and checked by a skeptic.' : '. It has not had a second check.') })));
    else if (sp && sIn) add(sec, h('p', { class: 'note', text: 'The three inputs behind the costs are set out under Pipeline promise above.' }));
    return sec;
  }

  // ---------- price check (js/pricecheck.js; README, "Price check") ----------
  var PC_SHORT = { within: 'Within reach', beyond: 'Beyond', at: 'At or below' };
  var PC_ORDER = { within: 0, beyond: 1, at: 2 };
  function fmtTimes(x) { return isNum(x) ? (x >= 10 ? Math.round(x).toFixed(0) : x.toFixed(1)) : '–'; }
  function pcChip(r) { return r && r.reading ? h('span', { class: 'chip', title: r.readingLabel, text: PC_SHORT[r.reading] }) : h('span', { class: 'muted', text: '–' }); }
  // The peak sales the price needs on the lead line, in a few words: short for the table, a sentence for the company page.
  function pcNeededText(r, long) {
    var n = r.needed;
    if (n.status === 'found') return long ? 'about ' + fmtM(n.peak) + ' a year at peak, against the ' + fmtM(r.lead.peak) + ' modelled (about ' + fmtTimes(n.multiple) + ' times)' : fmtM(n.peak);
    if (n.status === 'covered') return long ? 'none: the rest of the model already reaches the price, so it is covered without this drug' : 'Covered without this drug';
    if (n.status === 'above') return 'more than ' + PriceCheck.MAX_MULTIPLE + ' times the modelled figure';
    return long ? 'not computed (the line has no peak figure, or its value does not rise with the peak)' : 'Not computed';
  }
  function pcReadingSentence(r) {
    if (r.reading === 'at') return 'At or below the model value: the price of ' + fmtPrice(r.price) + ' is no more than the model value of ' + fmtPrice(r.value) + '.';
    if (r.reading === 'within') return 'Within reach of the modelled drugs: the price lies between the model value and the value with every approval certain, so the odds of approval matter here.';
    return 'Beyond the modelled drugs: even with every approval certain the model reaches only ' + fmtPrice(r.certain) + (r.certain < r.value ? ' (less than the model value, because the remaining development cost is then charged in full)' : '') + ', so the gap rests on what the model does not count (larger sales, or uses and drugs it does not model), and no change to the odds can close it.';
  }
  function priceCheckSection(c) {
    var r = priceCheckOf(c);
    if (!r || !r.reading) return null;
    var L = r.lead;
    return section('Price check', null,
      kv([
        ['If every approval were certain', [h('span', { class: 'num', text: fmtPrice(r.certain) }), ' a share, against a model value of ', h('span', { class: 'num', text: fmtPrice(r.value) }), ' and a price of ', h('span', { class: 'num', text: fmtPrice(r.price) })]],
        ['Peak sales the price needs', L ? [h('b', { text: L.drug }), ': ' + pcNeededText(r, true)] : 'No drug line to test.'],
        ['Reading', pcReadingSentence(r)]
      ]),
      h('p', { class: 'note' }, 'Model output, not a forecast or a target. The first figure changes only the odds; the second only the lead drug\'s peak sales. ', h('a', { href: '#/price-check', text: 'Every company' }), ' · ', h('a', { href: '#/method', text: 'Method' })));
  }
  function promiseSection(c) {
    var p = c.pipelinePromise, val = valuationOf(c), sp = val.spending, sIn = c.spending;
    var sec = section('Pipeline promise', 'The lead unapproved drug graded on its evidence' + (sp && sIn ? ', and what a share is worth after the spending the model leaves out' : '') + '. Judgments' + (p.date ? ' of ' + fmtDate(p.date) : '') + ' from the research record, each checked by a skeptic.',
      h('p', { class: 'prose' }, promiseTag(p), ' ', [p.drug, p.indication].filter(has).join(', ') + (has(p.stage) ? ' (' + p.stage + ')' : '') + '.'));
    add(sec, kv([
      ['The evidence', p.evidence], ['Against the standard of care', p.vsStandard], ['Mechanism', p.mechanism], ['With the regulator', p.path],
      ['What could sink it', p.risk], ['What would prove it', has(p.provesIt.event) ? (p.provesIt.date ? fmtDate(p.provesIt.date) + ': ' : '') + p.provesIt.event : '']]));
    if (sp && sIn) add(sec, h('div', { class: 'vc-block' }, h('h3', { text: 'Spending the model does not charge' }), kv([
      ['Left out each year', fmtM(sIn.annualUSDm) + ' a year. ' + sIn.annualBasis],
      ['Charged until', fmtUntil(sIn.untilYear) + '. ' + sIn.untilBasis],
      ['Shares to be sold', sharesToSell(sp) + sIn.raiseBasis],
      ['Value after spending', fmtPrice(sp.perShareAfter) + ' a share (' + fmtSignedPct(sp.upsideAfter * 100) + ' against the price), from ' + fmtPrice(val.perShare) + ' before it: ' + fmtM(sp.pv) + ' of spending in today\'s money' + raisedClause(sp) + '.']])));
    return sec;
  }
  var FP_COLS = [
    { key: 'name', label: 'Company', get: function (r) { return r.name.toLowerCase(); } },
    { key: 'mcap', label: 'Market cap', cls: 'r', get: function (r) { return r.marketCapUSDm; } },
    { key: 'cash', label: 'Net cash', cls: 'r', tip: 'Cash less debt, as a share of market cap.', get: function (r) { return r.netCashPct; } },
    { key: 'value', label: 'Quick rNPV / share', cls: 'r', tip: 'First-pass model: up to four drugs plus net cash, per share. One analyst pass, not second-checked.', get: function (r) { return r.perShare; } },
    { key: 'gap', label: 'vs price', cls: 'r', get: function (r) { return r.gap; } },
    { key: 'lead', label: 'Largest drug', get: function (r) { return r.drugs[0] ? r.drugs[0].drug.toLowerCase() : ''; } },
    { key: 'conf', label: 'Confidence', tip: 'How well the first-pass inputs were confirmed: high = primary sources from the last six months.', get: function (r) { return { high: 3, medium: 2, low: 1 }[r.confidence] || 0; } },
    { key: 'assets', label: 'Assets', cls: 'r', tip: 'Long-term asset quality, 1 to 5: a quick read by a judge working from the first-pass notes, for the companies priced below or near the quick model. Not research. Click a row for all three scores.', get: function (r) { return r.triage && r.triage.assets ? r.triage.assets.score : null; } },
    { key: 'why', label: 'Why it may be cheap', get: function (r) { return r.whyCheap.toLowerCase(); } }
  ];
  // First-pass prices are the close on one date (VALUE.priceDate). A record added to the list later, or reviewed and repriced later, carries the date of its own close.
  function fpPriceDate(r) { return (r && has(r.priceDate) ? r.priceDate : null) || VALUE.priceDate || META.priceDate; }
  function fpLate(r) { return has(r.priceDate) && r.priceDate !== (VALUE.priceDate || META.priceDate); }
  function fpDetail(r) {
    var drugs = h('table', { class: 'grid fp-drugs' }, h('thead', null, h('tr', null,
      h('th', { text: 'Drug' }), h('th', { text: 'Stage' }), h('th', { class: 'r', text: 'Peak sales' }), h('th', { class: 'r', text: 'P(approval)' }), h('th', { class: 'r', text: 'rNPV' }), h('th', { text: 'Peak sales rest on' }))),
      h('tbody', null, r.drugs.map(function (d) {
        return h('tr', null,
          h('td', null, h('div', { class: 'l1', text: d.drug }), h('div', { class: 'l2', text: d.indication })),
          h('td', null, stageChip(d.stage)), h('td', { class: 'r num', text: fmtM(d.peakSalesUSDm) }), h('td', { class: 'r num', text: fmtPct(d.approvalPct) }),
          h('td', { class: 'r num', text: isNum(d.rNPVUSDm) ? fmtM(d.rNPVUSDm) : '–' }), h('td', { class: 'why', text: d.peakSalesBasis }));
      })));
    var facts = [
      ['Price', isNum(r.price) ? fmtPrice(r.price) + ' at the ' + fmtDate(fpPriceDate(r)) + ' close' + (has(r.addedOn) ? ' (added to this list on ' + fmtDate(r.addedOn) + ')' : '') : ''],
      ['Cash and debt', isNum(r.cashUSDm) ? fmtM(r.cashUSDm) + ' cash, ' + fmtM(r.debtUSDm || 0) + ' debt' + (r.balanceSheetDate ? ' at ' + fmtDate(r.balanceSheetDate) : '') + (isNum(r.quarterlyBurnUSDm) && r.quarterlyBurnUSDm > 0 ? '; burning about ' + fmtM(r.quarterlyBurnUSDm) + ' a quarter' : '') : 'not found'],
      ['Main risk', r.keyRisk],
      ['Next event', has(r.nextCatalyst) ? (r.nextCatalystDate ? fmtDate(r.nextCatalystDate) + ': ' : '') + r.nextCatalyst : ''],
      ['Quick read by three judges (not research)', r.triage ? [['Long-term assets', r.triage.assets], ['Is the discount real', r.triage.discount], ['Staying power', r.triage.staying]].filter(function (x) { return x[1]; }).map(function (x) { return x[0] + ' ' + x[1].score + '/5: ' + x[1].reason; }).join(' · ') + (r.triage.problems.length ? ' · Flagged in the quick model: ' + r.triage.problems.join('; ') : '') : ''],
      ['Not confirmed', [r.unverified].concat(r.flags || []).filter(has).join('; ')]
    ].filter(function (x) { return has(x[1]); });
    return h('div', null, h('p', { class: 'prose', text: r.thesis }), r.drugs.length ? h('div', { class: 'table-wrap' }, drugs) : null, kv(facts), sourceList(r.sources));
  }
  function viewValue() {
    var root = h('div');
    var deep = deepRows(), below = deep.filter(function (r) { return r.val.upside > 0; });
    var nOwn = COMPANIES.length - RANKED.length;
    var fpAllRows = (VALUE.firstPass || []), fp = fpAllRows.filter(function (r) { return !r.deep; }), out = VALUE.excluded || [];
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', { text: 'Value screen: priced below rNPV' }),
      h('span', { class: 'sub', text: below.length + ' of ' + deep.length + ' researched companies are priced below the model value' + (fpAllRows.length ? ' · first pass covered ' + (fpAllRows.length + out.length) + ' companies' : '') })));
    var nRankedBelow = RANKED.filter(function (c) { var u = valuationOf(c).upside; return isNum(u) && u > 0; }).length;
    root.appendChild(h('p', { class: 'prose', text: 'The Catalyst tab ranks by catalysts, and the Companies tab lists every researched company by its gap to the model value: rNPV per share (the risk-adjusted value of the drugs plus net cash) against the share price. This tab asks what is behind that gap. On the catalyst list ' + nRankedBelow + ' of ' + RANKED.length + ' companies are priced below the model value. The companies added here were picked because they looked cheap, so a positive gap is the norm on this tab and not a signal by itself: read the order and the reasons, not the level. A low price usually has a reason, and the last columns say what it is.' }));

    // --- pipeline promise: companies with much of their value in unapproved drugs, the lead drug graded, and the price against the value after spending
    var pipeRows = deep.filter(function (r) { return r.c.pipelinePromise && r.c.spending; });   // a company graded outside the cut has no spending estimate and stays off this list
    if (pipeRows.length) {
      var pRank = function (r) { var g = r.c.gapCase; return g && g.pipeline && isNum(g.pipeline.rank) ? g.pipeline.rank : null; };
      var onList = pipeRows.filter(function (r) { var a = afterSpending(r.val); return PROMISE_TOP[r.c.pipelinePromise.grade] != null && a != null && a > 0; })
        .sort(function (a, b) { return (pRank(a) == null ? 999 : pRank(a)) - (pRank(b) == null ? 999 : pRank(b)) || afterSpending(b.val) - afterSpending(a.val); });
      var offList = pipeRows.filter(function (r) { return onList.indexOf(r) < 0; })
        .sort(function (a, b) { var x = afterSpending(a.val), y = afterSpending(b.val); return (PROMISE_TOP[a.c.pipelinePromise.grade] != null ? 0 : 1) - (PROMISE_TOP[b.c.pipelinePromise.grade] != null ? 0 : 1) || (y == null ? -9 : y) - (x == null ? -9 : x); });
      var pdate = pipeRows[0].c.pipelinePromise.date, anyRank = onList.some(function (r) { return pRank(r) != null; });
      var psec = section('Pipeline promise: priced below rNPV after spending', pipeRows.length + ' companies carry a grade for their lead unapproved drug: those priced below the model value on the research date with a quarter or more of their drug value in drugs not yet approved, and the companies researched on request since then, whatever their price. For each, the lead unapproved drug was graded on its evidence, and the spending the model leaves out (overhead, research outside the modelled drugs, and the shares the company must sell to get to self-funding) was estimated and charged. ' + onList.length + ' are priced below the value after that spending and have a lead drug graded Proven in a controlled trial or Strong signal' + (anyRank ? ', in the order three judges placed them' : '') + '. Estimates and judgments' + (pdate ? ' of ' + fmtDate(pdate) : '') + ', each checked by a skeptic; not forecasts, and not a recommendation.');
      var ptb = h('tbody');
      onList.forEach(function (r) {
        var c = r.c, p = c.pipelinePromise, g = c.gapCase, e = g ? (g.events[g.decisiveEvent] || g.events[0]) : null, a = afterSpending(r.val), k = pRank(r);
        var placed = g && g.pipeline && g.pipeline.ranks ? 'Payoff ' + g.pipeline.ranks.payoff + ', timing ' + g.pipeline.ranks.timing + ', least regret ' + g.pipeline.ranks.regret : null;
        ptb.appendChild(clickable(h('tr', null,
          h('td', { class: 'rank num', title: placed, text: k == null ? '–' : k }),
          h('td', null, h('div', { class: 'l1' }, c.name, ' ', h('span', { class: 'tick muted', text: c.ticker })), h('div', { class: 'l2', title: p.indication, text: clip(p.drug, 34) + (has(p.stage) ? ' · ' + p.stage : '') })),
          h('td', null, promiseTag(p)),
          h('td', { class: 'why', title: p.evidence, text: clip(p.evidence, 170) }),
          h('td', { class: 'r' }, delta(r.val.upside), h('div', { class: 'l2', text: fmtSignedPct(a * 100) + ' after spending' })),
          h('td', { class: 'when' }, e ? [h('div', { class: 'l1 nowrap', text: e.date ? fmtDate(e.date) : 'No date' }), h('div', { class: 'l2', title: e.event, text: clip(e.event, 90) })] : [h('div', { class: 'l1 nowrap', text: p.provesIt.date ? fmtDate(p.provesIt.date) : 'No date' }), h('div', { class: 'l2', title: p.provesIt.event, text: clip(p.provesIt.event, 90) })]),
          h('td', { class: 'r num', text: e ? fmtPct(e.probGoodPct) : '–' }),
          h('td', { class: 'r num' }, e ? [h('div', { text: gapWorth(e.valueIfGood, r.price) }), h('div', { class: 'l2', text: gapWorth(e.valueIfBad, r.price) })] : '–'),
          h('td', { class: 'r num', text: e ? gapWorth(gapChained(g), r.price) : '–' }),
          h('td', { class: 'why', title: g ? g.objection : p.risk, text: clip(g ? g.objection : p.risk, 170) })), '#/company/' + encodeURIComponent(c.ticker)));
      });
      if (onList.length) psec.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null,
        h('th', { scope: 'col', class: 'rank', text: '#' }), h('th', { scope: 'col', text: 'Company and lead drug' }),
        h('th', { scope: 'col' }, tipSpan('Promise', 'The lead unapproved drug graded on its evidence: proven in a controlled trial, strong signal, early signal or contested. The Method tab defines each.')),
        h('th', { scope: 'col', text: 'The evidence' }),
        h('th', { scope: 'col', class: 'r' }, tipSpan('vs price', 'The model value against the price, and below it the value after the spending the model leaves out and the shares the company must sell.')),
        h('th', { scope: 'col', text: 'What would settle it' }),
        h('th', { scope: 'col', class: 'r' }, tipSpan('Odds', 'The chance the event goes the company\'s way.')),
        h('th', { scope: 'col', class: 'r' }, tipSpan('Worth after', 'Value per share on the model, after costs, if the event goes well and, below it, if it does not, each with its distance from the price.')),
        h('th', { scope: 'col', class: 'r' }, tipSpan('Odds-weighted', 'The two values weighted by the odds, after allowing for an earlier event that could end the case first, with its distance from the price. A rough guide.')),
        h('th', { scope: 'col', text: 'What still stands against it' }))), ptb)));
      else psec.appendChild(h('p', { class: 'empty', text: 'No candidate is both priced below the value after spending and graded Proven in a controlled trial or Strong signal at these prices.' }));
      if (offList.length) {
        var otb2 = h('tbody');
        offList.forEach(function (r) {
          var c = r.c, p = c.pipelinePromise, a = afterSpending(r.val);
          var why = p.grade === 'Contested' ? 'The evidence is contested' : p.grade === 'Early signal' ? 'The evidence is early' : a == null ? 'Spending not estimated' : 'Priced ' + fmtPct((1 / (1 + a) - 1) * 100) + ' above the value after spending';
          if (PROMISE_TOP[p.grade] == null && a != null && a <= 0) why += ', and the price is above the value after spending';
          otb2.appendChild(clickable(h('tr', null,
            h('td', null, h('div', { class: 'l1' }, c.name, ' ', h('span', { class: 'tick muted', text: c.ticker })), h('div', { class: 'l2', title: p.indication, text: clip(p.drug, 34) + (has(p.stage) ? ' · ' + p.stage : '') })),
            h('td', null, promiseTag(p)),
            h('td', { class: 'why', title: p.evidence, text: clip(p.evidence, 150) }),
            h('td', { class: 'r' }, delta(r.val.upside), a != null ? h('div', { class: 'l2', text: fmtSignedPct(a * 100) + ' after spending' }) : null),
            h('td', { class: 'why', text: why })), '#/company/' + encodeURIComponent(c.ticker)));
        });
        psec.appendChild(h('details', { class: 'watch-nc' }, h('summary', { text: 'The other ' + offList.length + ' candidates, and why each is not on the list' }),
          h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null,
            h('th', { scope: 'col', text: 'Company and lead drug' }), h('th', { scope: 'col', text: 'Promise' }), h('th', { scope: 'col', text: 'The evidence' }), h('th', { scope: 'col', class: 'r', text: 'vs price' }), h('th', { scope: 'col', text: 'Why it is not on the list' }))), otb2))));
      }
      root.appendChild(psec);
    }

    // --- cheap for a reason, with solid assets: in the order three judges placed them on what would close the gap, and when
    var gapRows = deep.filter(function (r) { return r.c.gapCase && isNum(r.c.gapCase.rank); }).sort(function (a, b) { return a.c.gapCase.rank - b.c.gapCase.rank; });
    if (gapRows.length) {
      var gdate = gapRows[0].c.gapCase.date;
      var nGone = gapRows.filter(function (r) { return isNum(r.c.gapCase.valueAfterCosts) && r.c.gapCase.valueAfterCosts <= r.price; }).length;
      var gsec = section('Cheap for a reason: what would close the gap, and when', 'The ' + gapRows.length + ' companies read as cheap for a reason whose assets grade Solid, in the order three judges placed them: one on the probability-weighted payoff, one on how soon and how cleanly the question is settled, and one on which would be least regretted if the event disappoints. Each row shows the event that matters most; the company page has the rest. Two skeptics challenged every case and the more cautious figures were kept, so the value after costs is the lowest of three estimates' + (nGone ? ': on it ' + nGone + ' of the ' + gapRows.length + ' are worth no more than the price' : '') + '. Judgments' + (gdate ? ' of ' + fmtDate(gdate) : '') + ', not forecasts, and not a recommendation.');
      var gtb = h('tbody');
      gapRows.forEach(function (r) {
        var c = r.c, g = c.gapCase, e = g.events[g.decisiveEvent] || g.events[0];
        var placed = g.ranks ? 'Payoff ' + g.ranks.payoff + ', timing ' + g.ranks.timing + ', least regret ' + g.ranks.regret : null;
        gtb.appendChild(clickable(h('tr', null,
          h('td', { class: 'rank num', title: placed, text: g.rank }),
          h('td', null, h('div', { class: 'l1' }, c.name, ' ', h('span', { class: 'tick muted', text: c.ticker })), h('div', { class: 'l2', text: g.causeType })),
          h('td', { class: 'r' }, delta(r.val.upside), isNum(g.valueAfterCosts) && r.price > 0 ? h('div', { class: 'l2', text: fmtSignedPct((g.valueAfterCosts / r.price - 1) * 100) + ' after costs' }) : null),
          h('td', { class: 'why', title: g.cause, text: clip(g.cause, 150) }),
          h('td', { class: 'when' }, h('div', { class: 'l1 nowrap', text: e.date ? fmtDate(e.date) : 'No date' }), h('div', { class: 'l2', title: e.event, text: clip(e.event, 90) })),
          h('td', { class: 'r num', text: fmtPct(e.probGoodPct) }),
          h('td', { class: 'r num' }, h('div', { text: gapWorth(e.valueIfGood, r.price) }), h('div', { class: 'l2', text: gapWorth(e.valueIfBad, r.price) })),
          h('td', { class: 'r num', text: gapWorth(gapChained(g), r.price) }),
          h('td', { class: 'r num', text: fmtPct(g.resolved12Pct) }),
          h('td', { class: 'why', title: g.objection, text: clip(g.objection, 170) })), '#/company/' + encodeURIComponent(c.ticker)));
      });
      gsec.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null,
        h('th', { scope: 'col', class: 'rank', text: '#' }), h('th', { scope: 'col', text: 'Company' }),
        h('th', { scope: 'col', class: 'r' }, tipSpan('vs price', 'The model value against the price, and below it the value after overhead, research spending and likely dilution, which the model does not charge.')),
        h('th', { scope: 'col', text: 'Why it is cheap' }), h('th', { scope: 'col', text: 'What would settle it' }),
        h('th', { scope: 'col', class: 'r' }, tipSpan('Odds', 'The chance the event goes the company\'s way.')),
        h('th', { scope: 'col', class: 'r' }, tipSpan('Worth after', 'Value per share on the model, after costs, if the event goes well and, below it, if it does not, each with its distance from the price.')),
        h('th', { scope: 'col', class: 'r' }, tipSpan('Odds-weighted', 'The two values weighted by the odds, after allowing for an earlier event that could end the case first, with its distance from the price. A rough guide.')),
        h('th', { scope: 'col', class: 'r' }, tipSpan('Settled in a year', 'The chance that, a year from the date of the case, the reason for the low price has been resolved in the company\'s favour.')),
        h('th', { scope: 'col', text: 'What still stands against it' }))), gtb)));
      root.appendChild(gsec);
    }

    // --- the short list the screen is for: priced below or near the model value, with assets worth holding
    var graded = deep.filter(function (r) { return r.c.longTermAssets; });
    var ORDER_G = { 'Franchise': 0, 'Solid': 1 };
    var opp = graded.filter(function (r) { return ORDER_G[r.c.longTermAssets.grade] != null && r.val.upside >= NEAR; })
      .sort(function (a, b) { return ORDER_G[a.c.longTermAssets.grade] - ORDER_G[b.c.longTermAssets.grade] || readRank(a.c) - readRank(b.c) || b.val.upside - a.val.upside; });
    if (graded.length) {
      var osec = section('Below or near rNPV, with strong long-term assets', opp.length + ' of the ' + graded.length + ' graded companies are priced below the model value, or no more than 10% above it, and own assets graded Franchise or Solid as a ten-year holding. The grade judges the assets and the read judges the price: a company can have fine assets and still be priced for them. Listed by grade, then by the read on the price, then by the gap. A place to start reading, not a recommendation.');
      var otb = h('tbody');
      opp.forEach(function (r) {
        var c = r.c, g = c.longTermAssets, vc = c.valueCase;
        otb.appendChild(clickable(h('tr', null,
          h('td', null, h('div', { class: 'l1' }, c.name, ' ', h('span', { class: 'tick muted', text: c.ticker })), h('div', { class: 'l2', text: c.list === 'value' ? 'Added by the value screen' : 'Catalyst list #' + c.rank })),
          h('td', { class: 'r' }, delta(r.val.upside)),
          h('td', null, assetTag(g), has(assetLine(g)) ? h('div', { class: 'l2', title: assetLine(g), text: assetLine(g, 44) }) : null),
          h('td', { class: 'why', title: g.reason, text: clip(g.reason, 200) }),
          h('td', null, vc ? valueTag(vc.verdict) : h('span', { class: 'muted', text: 'not assessed' })),
          h('td', { class: 'why', title: vc ? vc.verdictReason : null, text: vc ? clip(vc.verdictReason, 170) : '' })), '#/company/' + encodeURIComponent(c.ticker)));
      });
      if (opp.length) osec.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null,
        h('th', { text: 'Company' }), h('th', { class: 'r', text: 'vs price' }), h('th', { text: 'Long-term assets' }), h('th', { text: 'Why the assets rate' }), h('th', { text: 'Read on the price' }), h('th', { text: 'Why' }))), otb)));
      else osec.appendChild(h('p', { class: 'empty', text: 'No graded company is both priced at or near the model value and graded Franchise or Solid at these prices.' }));
      root.appendChild(osec);
    }

    // --- researched in depth
    // Three cuts of the same table: priced below the model value, still below it after costs, and still below it under the stress test.
    function byUp(get) { return function (a, b) { return get(b) - get(a); }; }
    var belowCosts = below.filter(function (r) { var k = afterCosts(r.val); return k && k.upside > 0; }).sort(byUp(function (r) { return r.val.afterCosts.upside; }));
    var belowStress = below.filter(function (r) { return r.val.stress.upside > 0; }).sort(byUp(function (r) { return r.val.stress.upside; }));
    var belowBoth = below.filter(function (r) { return isNum(r.val.stress.upsideAfterCosts) && r.val.stress.upsideAfterCosts > 0; }).sort(byUp(function (r) { return r.val.stress.upsideAfterCosts; }));
    var noCosts = below.filter(function (r) { return !afterCosts(r.val); }).length;
    var CUTS = { below: below, costs: belowCosts, stress: belowStress, all: deep };
    var rows = CUTS[valueState.show] || below;
    var sec = section('Researched in depth', 'Full records with a second analyst check: the ' + RANKED.length + ' companies on the catalyst list' + (nOwn ? ' and ' + nOwn + ' added by this screen' : '') + '. Figures use live prices when they are available, and your edits on company pages. The model does not charge corporate overhead or early research spending; where that removes the gap, the read says so.');
    function names(list) { return list.map(function (r) { return r.c.ticker + ' (' + fmtSignedPct(r.val.stress.upsideAfterCosts * 100) + ')'; }).join(', '); }
    var thin = belowBoth.length && belowBoth.every(function (r) { return r.val.stress.upsideAfterCosts < 0.1; });
    if (below.length) sec.appendChild(h('p', { class: 'prose', text: 'Two harsher readings sit beside the gap. After costs takes off the spending the model leaves out and adds the shares the company will probably have to sell, where the record has an estimate. The stress test cuts the odds of approval by a third for every drug not yet approved and the commercial value of every drug by a quarter, and counts nothing for a drug before Phase 3. Of the ' + below.length + ' companies priced below rNPV, ' + belowCosts.length + (belowCosts.length === 1 ? ' stays' : ' stay') + ' below it after costs' + (noCosts ? ' (' + noCosts + (noCosts === 1 ? ' has' : ' have') + ' no cost estimate)' : '') + ' and ' + belowStress.length + ' under the stress test. With both applied, and the development of the dropped drugs still charged, ' + (belowBoth.length ? belowBoth.length + (belowBoth.length === 1 ? ' does' : ' do') + (belowBoth.length <= 12 ? ': ' + names(belowBoth) : '') : 'none does') + '.' + (thin ? ' A margin under 10% is inside the error of a cost estimate, so read ' + (belowBoth.length === 1 ? 'it' : 'these') + ' as at the line, not clear of it.' : '') }));
    function cutBtn(key, label, n) { return h('button', { type: 'button', 'aria-pressed': String((CUTS[valueState.show] ? valueState.show : 'below') === key), 'data-fk': 'value:' + key, text: label + ' (' + n + ')', onclick: function () { valueState.show = key; rerender(viewValue); } }); }
    sec.appendChild(h('div', { class: 'bar' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Which companies' },
      cutBtn('below', 'Below rNPV', below.length), cutBtn('costs', 'Below after costs', belowCosts.length), cutBtn('stress', 'Below under the stress test', belowStress.length), cutBtn('all', 'All researched', deep.length))));
    var tbody = h('tbody');
    rows.forEach(function (r, i) {
      var c = r.c, vc = c.valueCase;
      // Companies from the catalyst list have no account of their price: show the open question on them instead, labelled as such.
      var why = vc ? vc.whyCheap : (c.thesis && has(c.thesis.keyDebate) ? 'Key debate: ' + c.thesis.keyDebate : '');
      var tr = h('tr', null,
        h('td', { class: 'rank num', text: i + 1 }),
        h('td', null, h('div', { class: 'l1' }, c.name, ' ', h('span', { class: 'tick muted', text: c.ticker })),
          h('div', { class: 'l2', text: (c.list === 'value' ? 'Added by the value screen' : 'Catalyst list #' + c.rank) + (hasEdits(c.ticker) ? ' · edited' : '') + lateNote(c) })),
        h('td', { class: 'r num', text: fmtPrice(r.price) }),
        h('td', { class: 'r num', text: fmtPrice(r.val.perShare) }),
        h('td', { class: 'r' }, delta(r.val.upside)),
        h('td', { class: 'r' }, costsCell(r.val)),
        h('td', { class: 'r' }, stressCell(r.val)),
        h('td', { class: 'r num', text: fmtNetPct(r.netCashPct) }),
        h('td', { class: 'lead' }, r.lead ? [h('div', { class: 'l1', text: clip(r.lead.drug, 30) }), h('div', { class: 'l2', title: r.lead.indication, text: shortIndication(r.lead.indication) + (isNum(r.leadShare) ? ' · ' + fmtPct(r.leadShare * 100) + ' of drug value' : '') })] : '–'),
        h('td', null, assetTag(c.longTermAssets), has(assetLine(c.longTermAssets)) ? h('div', { class: 'l2', title: assetLine(c.longTermAssets), text: assetLine(c.longTermAssets, 30) }) : null),
        h('td', { class: 'why' + (vc ? '' : ' muted'), title: why, text: clip(why, 170) }),
        h('td', null, vc ? valueTag(vc.verdict) : h('span', { class: 'muted', text: r.val.upside < NEAR ? 'Above the model value' : 'not assessed' })),
        h('td', { class: 'when' }, r.next ? [h('div', { class: 'l1 nowrap' }, importanceDot(r.next.importance), splitLabel(r.next).main), h('div', { class: 'l2', title: r.next.event, text: clip(r.next.event, 70) })] : h('span', { class: 'muted', text: '–' })));
      tbody.appendChild(clickable(tr, '#/company/' + encodeURIComponent(c.ticker)));
    });
    var head = h('tr', null, [
      { t: '#', cls: 'rank' }, { t: 'Company' }, { t: 'Price', cls: 'r' }, { t: 'rNPV / share', cls: 'r' }, { t: 'vs price', cls: 'r' },
      { t: 'After costs', cls: 'r', tip: COSTS_TIP }, { t: 'Stress test', cls: 'r', tip: STRESS_TIP },
      { t: 'Net cash', cls: 'r', tip: 'Cash less debt, as a share of market cap.' }, { t: 'Value rests on' },
      { t: 'Long-term assets', tip: 'The assets graded as a ten-year holding, whatever the share price: Franchise, Solid, Unproven or Short-lived. The Method tab defines each.' },
      { t: 'Why it is priced here' },
      { t: 'Read', tip: 'The value screen\'s read after a deep dive. It judges the gap after corporate overhead and early research spending, which the "vs price" figure does not include. Catalyst-list companies priced more than 10% above the model were not given one.' },
      { t: 'Next major catalyst' }].map(function (k) {
      return h('th', { scope: 'col', class: k.cls || '' }, k.tip ? h('span', { class: 'has-tip', 'data-tip': k.tip, text: k.t }) : k.t);
    }));
    if (rows.length) sec.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, head), tbody)));
    else sec.appendChild(h('p', { class: 'empty', text: valueState.show === 'costs' ? 'No researched company is priced below its value after costs at these prices.' : valueState.show === 'stress' ? 'No researched company is priced below its stress-test value at these prices.' : 'No researched company is priced below the model value at these prices.' }));
    var chartEl = below.length > 1 ? h('div', { class: 'chart' }) : null;
    if (chartEl) sec.appendChild(chartEl);
    root.appendChild(sec);

    // --- first pass
    if (fpAllRows.length) {
      var col = FP_COLS.filter(function (c) { return c.key === valueState.fpKey; })[0] || FP_COLS[4];
      var sorted = fp.slice().sort(function (a, b) {
        var x = col.get(a), y = col.get(b);
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return (x < y ? -1 : x > y ? 1 : 0) * valueState.fpDir;
      });
      var nBelow = fp.filter(function (r) { return isNum(r.gap) && r.gap > 0; }).length, LIMIT = 40;
      var shown = valueState.fpAll ? sorted : sorted.slice(0, LIMIT);
      // How far the deep dives moved the first-pass figure for the companies that got one: the honest scale for reading this table.
      var pairs = COMPANIES.filter(function (c) { return c.list === 'value'; }).map(function (c) {
        var f = fpAllRows.filter(function (r) { return r.ticker === c.ticker; })[0], v = RNPV.valueCompany(c);   // both sides on the snapshot prices, without live quotes or edits
        return f && isNum(f.gap) && isNum(v.upside) ? [f.gap, v.upside] : null;
      }).filter(Boolean);
      var medOf = function (xs) { xs = xs.slice().sort(function (a, b) { return a - b; }); var n = xs.length; return n % 2 ? xs[(n - 1) / 2] : (xs[n / 2 - 1] + xs[n / 2]) / 2; };
      var cut = pairs.length >= 5 ? ' For the ' + pairs.length + ' companies then researched in depth, the median gap fell from ' + fmtSignedPct(medOf(pairs.map(function (x) { return x[0]; })) * 100) + ' on the first pass to ' + fmtSignedPct(medOf(pairs.map(function (x) { return x[1]; })) * 100) + ', so read a first-pass gap as a fraction of what it shows.' : '';
      var late = fp.filter(fpLate), lateDates = late.map(function (r) { return r.priceDate; }).filter(function (d, i, a) { return a.indexOf(d) === i; });
      cut += ' Gaps in this table use the ' + fmtDate(fpPriceDate()) + ' closing prices, not live quotes' + (late.length ? '; the ' + late.length + (late.length === 1 ? ' company added or repriced later uses' : ' companies added or repriced later use') + ' the ' + (lateDates.length === 1 ? fmtDate(lateDates[0]) + ' close' : 'close on a later date') + ', marked under the name' : '') + '.';
      var sec2 = section('First pass: the wider universe', fp.length + ' more companies with a quick model each (' + nBelow + ' priced below it). One analyst pass on a lighter model, no second check: use it to see where to look, not as a valuation.' + cut + ' Click a row for the inputs.');
      var thead = h('tr');
      FP_COLS.forEach(function (c) {
        var on = valueState.fpKey === c.key;
        var th = h('th', { class: 'sortable ' + (c.cls || ''), scope: 'col', tabindex: '0', 'data-fk': 'fpsort:' + c.key, 'aria-sort': on ? (valueState.fpDir > 0 ? 'ascending' : 'descending') : null },
          c.tip ? h('span', { class: 'has-tip', 'data-tip': c.tip, text: c.label }) : c.label, h('span', { class: 'arrow', text: on ? (valueState.fpDir > 0 ? '↑' : '↓') : '' }));
        var act = function () {
          if (on) valueState.fpDir = -valueState.fpDir; else { valueState.fpKey = c.key; valueState.fpDir = (c.key === 'name' || c.key === 'lead' || c.key === 'why') ? 1 : -1; }
          rerender(viewValue);
        };
        th.addEventListener('click', act);
        th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
        thead.appendChild(th);
      });
      var tb2 = h('tbody');
      shown.forEach(function (r) {
        var d = r.drugs[0], open = !!valueState.open[r.ticker];
        var tr = h('tr', { class: 'click', tabindex: '0', 'data-fk': 'fp:' + r.ticker, 'aria-expanded': String(open) },
          h('td', null, h('div', { class: 'l1' }, r.name, ' ', h('span', { class: 'tick muted', text: r.ticker })), h('div', { class: 'l2', text: r.businessType + (fpLate(r) ? ' · price at ' + fmtDate(r.priceDate) : '') })),
          h('td', { class: 'r num', text: fmtM(r.marketCapUSDm) }),
          h('td', { class: 'r num', text: fmtNetPct(r.netCashPct) }),
          h('td', { class: 'r num', text: fmtPrice(r.perShare) }),
          h('td', { class: 'r' }, delta(r.gap)),
          h('td', { class: 'lead' }, d ? [h('div', { class: 'l1', text: clip(d.drug, 30) }), h('div', { class: 'l2', title: d.indication, text: shortIndication(d.indication) + ' · ' + d.stage })] : '–'),
          h('td', { text: r.confidence }),
          h('td', { class: 'r num', title: r.triage && r.triage.assets ? r.triage.assets.reason : null, text: r.triage && r.triage.assets ? r.triage.assets.score + '/5' : '–' }),
          h('td', { class: 'why', title: r.whyCheap, text: clip(r.whyCheap, 150) }));
        var toggle = function () { valueState.open[r.ticker] = !valueState.open[r.ticker]; rerender(viewValue); };
        tr.addEventListener('click', function (e) { if (!e.target.closest('a')) toggle(); });
        tr.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === tr) { e.preventDefault(); toggle(); } });
        tb2.appendChild(tr);
        if (open) tb2.appendChild(h('tr', { class: 'fp-detail' }, h('td', { colspan: String(FP_COLS.length) }, fpDetail(r))));
      });
      sec2.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, thead), tb2)));
      if (sorted.length > LIMIT) sec2.appendChild(h('p', null, h('button', { type: 'button', class: 'linkish', 'data-fk': 'fp:more', text: valueState.fpAll ? 'Show the first ' + LIMIT : 'Show all ' + sorted.length, onclick: function () { valueState.fpAll = !valueState.fpAll; rerender(viewValue); } })));
      if (out.length) sec2.appendChild(h('details', { class: 'fp-out' }, h('summary', { text: out.length + (out.length === 1 ? ' company in the size range was' : ' companies in the size range were') + ' left out (not developing or selling their own branded drugs, or being acquired)' }),
        list(out.map(function (x) { return x.name + ' (' + x.ticker + ')' + (has(x.reason) ? ': ' + x.reason : ''); }))));
      root.appendChild(sec2);
    } else {
      root.appendChild(section('First pass: the wider universe', 'Not loaded yet.'));
    }
    root.appendChild(h('p', { class: 'note', text: 'How the screen works is on the Method tab. Research for discussion, not investment advice.' }));
    mount(root, 'value');
    if (chartEl && BTCharts.available) {
      var ch = BTCharts.gap(chartEl, below.map(function (r) { return { label: r.c.name + ' (' + r.c.ticker + ')', gapPct: Math.round(r.val.upside * 100), own: r.c.list === 'value' }; }), 'Priced below rNPV: researched companies');
      if (ch) charts.push(ch);
    } else if (chartEl) chartEl.remove();
  }

  // ---------- best-in-class watch ----------
  // Unapproved drugs whose reported numbers are in line with or ahead of the drug to beat in their class. Nothing here is researched
  // separately: it is computed from each class record (the headline metrics, the class table and the drug to beat the screen names).
  var WATCH_BAND = 0.15;   // within 15% of the drug to beat, either way, counts as in line
  var WATCH_GROUP = { 'Filed': 'late', 'Phase 3': 'late', 'Phase 2': 'early', 'Phase 1': 'early', 'Preclinical': 'early' };
  var WATCH_TAG = { 'ahead': 'v-best', 'in line': 'v-comp', 'behind': 'v-behind' };
  // Lower-is-better measures of tolerability or convenience, told by the metric's name (the data has no field for it). A drug that only
  // matches on one of these is still flagged, but the row says so and sorts last: nothing about its efficacy was in line.
  var WATCH_TOL = /discontinu|adverse|reaction|\bARIA\b|infusions|sedation|somnolence|inflammation|potassium|diarrh|neutropenia|infection|intraocular pressure|LVEF|Grade 3/i;
  var watchState = { show: 'early', nc: false }, watchCache = null;
  // The same drug is written differently across a record ("vosoritide (Voxzogo)", "vosoritide"), so names are compared in steps and the
  // closest step wins: the whole name, the name without its parentheses, the brand, then the first word. The first word is taken only
  // when it points at one drug: "lutetium Lu 177 PNT2002" is not Pluvicto, and a metric value for "bezuclastinib (advanced SM)" belongs
  // to that row alone, not to the non-advanced row. A code is one word ("TAR-200" is not "TAR-210", "BMN 349" is not "BMN 333").
  function wFull(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); }
  function wKey(s) { return wFull(s).replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(); }
  function wQual(s) { var m = /\(([^)]*)\)/.exec(wFull(s)); return m ? m[1].trim() : ''; }
  function wFirst(s) {
    var t = wFull(s).replace(/\([^)]*\)/g, ' ').trim().split(/[\s\/+,;]+/);
    var w = (t[0] || '').replace(/[^a-z0-9]/g, '');
    return /^[a-z]{2,4}$/.test(w) && /^\d+$/.test(t[1] || '') ? w + t[1] : w;
  }
  function wName(x) { return x.drug; }
  function wBrand(x) { return x.brand; }
  // loose: several different names sharing the first word are all accepted (one drug listed once per indication).
  function wMatch(name, items, loose) {
    var full = wFull(name), key = wKey(name), first = wFirst(name), steps = [[], [], [], []];
    if (!key) return [];
    items.forEach(function (it) {
      var n = wName(it), b = wBrand(it);
      if (wFull(n) === full) steps[0].push(it);
      else if (wKey(n) === key) steps[1].push(it);
      else if (has(b) && wKey(b) === key) steps[2].push(it);
      else if (wFirst(n) === first) steps[3].push(it);
    });
    for (var i = 0; i < 3; i++) if (steps[i].length) return steps[i];
    var names = {};
    steps[3].forEach(function (it) { names[wKey(wName(it))] = 1; });
    return loose || Object.keys(names).length === 1 ? steps[3] : [];
  }
  function watchData() {
    if (watchCache) return watchCache;
    var rows = [], noDtb = 0, noBench = 0, screened = 0;
    CATEGORIES.forEach(function (k) {
      var dtb = k.bic && k.bic.drugToBeat, drugs = k.drugs || [];
      var metrics = (k.metrics || []).filter(function (m) { return (m.values || []).length; });
      if (!dtb || !has(dtb.drug)) { noDtb++; return; }
      var dtbRows = wMatch(dtb.drug, drugs);   // more than one row when the drug to beat is listed once per indication
      var bench = [];
      metrics.forEach(function (m) {
        var owners = m.values.map(function (v) { return wMatch(v.drug, drugs); });
        var direct = dtbRows.length ? [] : wMatch(dtb.drug, m.values);
        var bs = m.values.filter(function (v, i) {   // a benchmark of zero has no relative difference
          return isNum(v.value) && v.value !== 0 && (direct.indexOf(v) >= 0 || owners[i].some(function (r) { return dtbRows.indexOf(r) >= 0; }));
        });
        if (bs.length) bench.push({ m: m, owners: owners, bs: bs });
      });
      if (!bench.length) { noBench++; return; }
      screened++;
      drugs.forEach(function (d) {
        if (!WATCH_GROUP[d.status] || dtbRows.indexOf(d) >= 0) return;
        var lines = [], q = wQual(d.drug);
        bench.forEach(function (x) {
          var v = x.m.values.filter(function (v, i) { return isNum(v.value) && x.owners[i].indexOf(d) >= 0; })[0];
          if (!v) return;
          // Where the drug to beat has a number per indication ("mavacamten (nHCM)"), compare within the same indication.
          var b = x.bs.filter(function (b) { return q && wQual(b.drug) === q; })[0] || x.bs[0];
          var rel = (v.value - b.value) / Math.abs(b.value) * (x.m.higherIsBetter === false ? -1 : 1);   // positive = better than the drug to beat
          rel = Math.round(rel * 1e9) / 1e9;   // 3.45 against 3 is exactly 15%, not 0.15000000000000005
          // bRow: the class-table row that owns the benchmark, kept because the drug to beat can itself be unapproved or discontinued there.
          lines.push({ m: x.m, v: v, b: b, bRow: x.owners[x.m.values.indexOf(b)].filter(function (r) { return dtbRows.indexOf(r) >= 0; })[0] || null,
            d: rel, tol: x.m.higherIsBetter === false && WATCH_TOL.test(x.m.name), call: rel > WATCH_BAND ? 'ahead' : rel >= -WATCH_BAND ? 'in line' : 'behind' });
        });
        var hits = lines.filter(function (l) { return l.call !== 'behind'; });
        if (!hits.length) return;
        var eff = lines.filter(function (l) { return !l.tol; });
        var ticker = byTicker[d.trackedTicker] ? d.trackedTicker : (byTicker[d.ticker] ? d.ticker : null);
        var read = ticker ? wMatch(d.drug, ((k.bic && k.bic.candidates) || []).filter(function (c) { return c.ticker === ticker; }), true) : [];
        // best: the sort key, taken from the efficacy measures where there are any, so a zero on a safety rate (+100%) does not top the list.
        rows.push({ cat: k, drug: d, dtb: dtb, lines: lines, group: WATCH_GROUP[d.status], ticker: ticker, read: read,
          tolOnly: !hits.some(function (l) { return !l.tol; }), hasEff: eff.length > 0,
          earlyData: WATCH_GROUP[d.status] === 'late' && hits.some(function (l) { return /\bphase [12]/i.test(l.v.note || ''); }),
          sweep: hits.some(function (l) { return l.v.sweep === true || l.b.sweep === true; }),   // flagged on a number the Phase 2 sweep added
          best: Math.max.apply(null, (eff.length ? eff : lines).map(function (l) { return l.d; })) });
      });
    });
    rows.sort(function (a, b) { return (a.group === b.group ? 0 : a.group === 'early' ? -1 : 1) || (a.tolOnly === b.tolOnly ? 0 : a.tolOnly ? 1 : -1) || b.best - a.best; });
    watchCache = { rows: rows, screened: screened, noDtb: noDtb, noBench: noBench, sweep: sweepData() };
    return watchCache;
  }
  // The Phase 2 sweep: a dedicated search per class for early drugs with a number on the class's headline measures. The build carries
  // what it left on each class record (phase2Sweep): the rows and values it added are marked, and the drugs it found without a
  // like-for-like number are listed here so the reader can see what was looked at and not flagged.
  function sweepData() {
    var out = { classes: 0, date: '', rows: 0, values: 0, metrics: 0, notComparable: [] };
    CATEGORIES.forEach(function (k) {
      var p = k.phase2Sweep;
      if (!p) return;
      out.classes++;
      if (p.date > out.date) out.date = p.date;
      out.rows += (p.added || []).length; out.values += p.values || 0; out.metrics += has(p.newMetric) ? 1 : 0;
      (p.notComparable || []).forEach(function (x) { out.notComparable.push({ cat: k, drug: x.drug, company: x.company, stage: x.stage, why: x.why }); });
    });
    return out;
  }
  function watchNum(x, unit) {
    var u = String(unit || '').trim();
    return (x < 0 ? '−' : '') + (u === '$' ? '$' : '') + String(Math.round(Math.abs(x) * 100) / 100) + (u === '%' ? '%' : (u && u !== '$' ? ' ' + u : ''));
  }
  function viewWatch() {
    var w = watchData(), root = h('div');
    var nEarly = w.rows.filter(function (r) { return r.group === 'early'; }).length;
    var nEarlyTol = w.rows.filter(function (r) { return r.group === 'early' && r.tolOnly; }).length;
    var classes = {};
    w.rows.forEach(function (r) { classes[r.cat.id] = 1; });
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', { text: 'Best-in-class watch' }),
      h('span', { class: 'sub', text: w.rows.length + ' flags in ' + Object.keys(classes).length + ' classes · ' + nEarly + ' in Phase 2 or earlier' + (nEarlyTol ? ', ' + nEarlyTol + ' of them on tolerability alone' : '') })));
    root.appendChild(h('p', { class: 'prose' },
      'Unapproved drugs whose reported results are in line with or ahead of the drug to beat in their class, on the headline measures recorded in the class comparisons. The numbers come from separate trials, not head-to-head. Phase 2 results are small and often shrink in Phase 3. A flag is a reason to look, not a finding. ',
      h('a', { href: '#/categories/screen', text: 'The drug to beat' }), ' in each class is the tracker\'s own judgment.'));
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Stage' });
    [['early', 'Phase 2 and earlier', nEarly], ['late', 'Phase 3 and filed', w.rows.length - nEarly], ['all', 'All unapproved', w.rows.length]].forEach(function (o) {
      seg.appendChild(h('button', { type: 'button', 'data-fk': 'watch:' + o[0], 'aria-pressed': String(watchState.show === o[0]), text: o[1] + ' (' + o[2] + ')', onclick: function () { watchState.show = o[0]; rerender(viewWatch); } }));
    });
    root.appendChild(h('div', { class: 'bar' }, seg));
    var shown = w.rows.filter(function (r) { return watchState.show === 'all' || r.group === watchState.show; });
    var tb = h('tbody'), caveats = [];
    shown.forEach(function (r) {
      var d = r.drug, tick = d.trackedTicker || d.ticker, reads = [], bench = [];
      // The stage is the drug's standing in the US. A drug sold in China or Japan with no US filing is a Phase 2 or Phase 3 row here, so say so.
      var abroad = /(?:^|\. )Approved in (China|Japan)\b/.exec(d.statusDetail || '');
      // The screen can grade one drug once per indication ("..., wet AMD", "..., retinal vein occlusion"): each status carries its own label.
      r.read.forEach(function (c) {
        var a = byTicker[r.ticker] ? assetOf(byTicker[r.ticker], c.assetId) : null;
        var bare = c.drug.replace(/\([^)]*\)/g, ''), label = bare.indexOf(',') >= 0 ? bare.slice(bare.lastIndexOf(',') + 1).trim() : (r.read.length > 1 && a ? shortIndication(a.indication) : '');
        if (!reads.some(function (x) { return x.status === c.status && x.label === label; })) reads.push({ status: c.status, label: label, full: a ? a.indication : null });
      });
      reads.sort(function (a, b) { return BIC_ORDER.indexOf(a.status) - BIC_ORDER.indexOf(b.status); });
      r.lines.forEach(function (l) {
        if (!l.bRow || l.bRow.status === 'Approved') return;
        var s = (wQual(l.bRow.drug) ? l.bRow.drug + ': ' : '') + (l.bRow.status === 'Discontinued' ? 'discontinued' : l.bRow.status + ', not approved');
        if (bench.indexOf(s) < 0) bench.push(s);
      });
      tb.appendChild(h('tr', null,
        h('td', { class: 'lead' }, h('div', { class: 'l1' }, r.ticker ? h('a', { href: '#/company/' + encodeURIComponent(r.ticker), text: d.drug }) : d.drug),
          h('div', { class: 'l2', title: d.company }, clip(d.company, 48), has(tick) ? [' ', h('span', { class: 'tick', text: tick })] : null)),
        h('td', { class: 'lead' }, h('a', { href: '#/category/' + encodeURIComponent(r.cat.id), text: r.cat.name })),
        h('td', null, stageChip(d.status), abroad ? h('div', { class: 'l2', title: d.statusDetail, text: 'Approved in ' + abroad[1] }) : null, r.earlyData ? h('div', { class: 'l2', text: 'Phase 2 or earlier data' }) : null, r.sweep ? h('div', { class: 'l2', text: 'Phase 2 sweep' }) : null),
        h('td', { class: 'lead' }, r.dtb.drug, bench.map(function (s) { return h('div', { class: 'l2', text: s }); })),
        h('td', { class: 'watch-res' }, r.tolOnly ? h('div', { class: 'watch-line muted', text: 'Flagged on a tolerability or convenience measure only: ' + (r.hasEff ? 'efficacy is behind.' : 'no efficacy measure is compared.') }) : null, r.lines.map(function (l) {
          var cav = has(l.m.caveat) ? clip(r.cat.name, 44) + ': ' + clip(l.m.caveat, 240) : '';
          if (cav && caveats.indexOf(cav) < 0) caveats.push(cav);
          return h('div', { class: 'watch-line', title: has(l.m.caveat) ? 'How to read it: ' + l.m.caveat : null },
            h('div', null, l.m.name + ': ', h('span', { class: 'num', text: watchNum(l.v.value, l.m.unit) + ' vs ' + watchNum(l.b.value, l.m.unit) }), ' ', h('span', { class: 'tag ' + WATCH_TAG[l.call], text: l.call })),
            h('div', { class: 'l2', text: (l.m.higherIsBetter === false ? 'Lower is better. ' : '') + [l.v.note, has(l.b.note) ? l.b.drug + ': ' + l.b.note : ''].filter(has).join(' · ') }));
        })),
        h('td', null, reads.length ? reads.map(function (x) { return h('div', null, bicTag(x.status), x.label ? h('div', { class: 'l2', title: x.full, text: x.label }) : null); }) : h('span', { class: 'muted', text: '–' }))));
    });
    if (shown.length) root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
      h('thead', null, h('tr', null, h('th', { text: 'Drug' }), h('th', { text: 'Class' }), h('th', { text: 'Stage' }), h('th', { text: 'Drug to beat' }),
        h('th', null, tipSpan('Results against it', 'Each headline measure where both drugs have a number: this drug, then the drug to beat. Ahead is more than 15% better, in line is within 15% either way, behind is more than 15% worse. The small line gives the trial behind each number.')),
        h('th', null, tipSpan('Tracker read', 'The best-in-class screen\'s status for this drug, where its company is on the tracker. More than one status means the screen grades the drug separately by indication; each is labelled, and it may not be the indication the result on this row comes from.')))), tb)));
    else root.appendChild(h('p', { class: 'empty', text: watchState.show === 'early' ? 'No drug in Phase 2 or earlier has reported results in line with or ahead of the drug to beat in its class.' : watchState.show === 'late' ? 'No Phase 3 or filed drug has reported results in line with or ahead of the drug to beat in its class.' : 'No unapproved drug has reported results in line with or ahead of the drug to beat in its class.' }));
    var sw = w.sweep, nSweep = w.rows.filter(function (r) { return r.sweep; }).length;
    if (sw.notComparable.length) {
      var ntb = h('tbody');
      sw.notComparable.forEach(function (x) {
        ntb.appendChild(h('tr', null,
          h('td', { class: 'lead' }, h('div', { class: 'l1', text: x.drug }), has(x.company) ? h('div', { class: 'l2', title: x.company, text: clip(x.company, 56) }) : null),
          h('td', { class: 'lead' }, h('a', { href: '#/category/' + encodeURIComponent(x.cat.id), text: x.cat.name })),
          h('td', { class: 'text soft', title: x.stage, text: clip(x.stage, 90) }),
          h('td', { class: 'text', text: x.why })));
      });
      root.appendChild(h('details', { class: 'fp-out watch-nc', open: watchState.nc, ontoggle: function () { watchState.nc = this.open; } },
        h('summary', { 'data-fk': 'watch:nc', text: sw.notComparable.length + ' more early drugs were found with results but no like-for-like number, so they are not compared' }),
        h('p', { class: 'note', text: 'From the Phase 2 sweep: each has reported results, but not on the same measure as the drug to beat in its class (a different endpoint, a single-arm trial where the measure is placebo-adjusted, a median not yet reached, and so on). Discontinued programmes are listed where the search met them. The second check covered the numbers that were added, not this list.' }),
        h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
          h('thead', null, h('tr', null, h('th', { text: 'Drug' }), h('th', { text: 'Class' }), h('th', { text: 'Stage' }), h('th', { text: 'Why it is not compared' }))), ntb))));
    }
    var nTol = w.rows.filter(function (r) { return r.tolOnly; }).length, nEarlyData = w.rows.filter(function (r) { return r.earlyData; }).length;
    root.appendChild(h('p', { class: 'note', text: 'A drug is flagged when it is ahead or in line on at least one measure; measures where it is behind stay on the row. A drug in two classes is listed once for each. ' +
      'Within a stage group the best efficacy result comes first. ' + (nTol ? nTol + ' of the ' + w.rows.length + ' rows match on a tolerability or convenience measure alone: such a row says so and comes last. ' : '') +
      (nEarlyData ? 'Phase 3 and filed drugs flagged on a Phase 1 or Phase 2 number: ' + nEarlyData + ', marked under the stage where the trial note says so. ' : '') +
      'Where the drug to beat is itself unapproved, or its number comes from a programme it dropped, its column says so. ' +
      'The stage is the standing in the US: a drug approved only in China or Japan is listed at its US stage and marked. ' +
      (sw.classes ? 'The class comparisons were built around late-stage drugs, so on ' + fmtDate(sw.date) + ' a sweep of ' + sw.classes + ' classes looked for Phase 2 and earlier drugs with a number on the same measures: it added ' + sw.rows + (sw.rows === 1 ? ' drug' : ' drugs') + ' and ' + sw.values + (sw.values === 1 ? ' result' : ' results') + ', each checked against its source by a second analyst. Every flag resting on one of them was then challenged by three independent skeptics, and the ones that were not a fair reading were taken off. ' + (nSweep ? nSweep + ' of the ' + w.rows.length + ' rows are flagged on a sweep result and say "Phase 2 sweep" under the stage; the small line under each number says what it rests on. ' : '') : '') +
      w.screened + ' of ' + CATEGORIES.length + ' classes were screened. ' + (w.noBench + w.noDtb) + ' could not be: ' + w.noBench + ' have no number recorded for the drug to beat on any headline measure, and ' + w.noDtb + ' have no drug to beat named. How the flag is computed is on the Method tab. Research for discussion, not investment advice.' }));
    if (caveats.length) {
      var MAXC = 3;
      root.appendChild(h('div', { class: 'note' }, 'Caveats recorded with these measures' + (caveats.length > MAXC ? ' (the first ' + MAXC + ' of ' + caveats.length + '; hover a result for its own, or open the class)' : '') + ':',
        list(caveats.slice(0, MAXC))));
    }
    mount(root, 'watch');
  }


  // ---------- new mechanisms: drugs that work in a way no approved medicine does ----------
  // data/src/mechanisms.json -> data/mechanisms.js. For each such drug the file holds labels (what is new about it, how much has been shown in
  // people, what the belief rests on, the main hurdle) and four judgments from 1 to 5. The score is worked out here from the four and the
  // weights in the file. The odds and the values are not in the file: they come from the company models, so an edit on a company page shows here.
  var MECH = BT.mechanisms || { asOf: '', weights: {}, entries: [] };
  var MECH_SCORES = [['biology', 'Biology'], ['novelty', 'Novelty'], ['prize', 'Prize'], ['doable', 'Doable']];
  var MECH_KIND = { medicine: 'New kind of medicine', target: 'New target', way: 'Known target, new way', use: 'Proven mechanism, new disease' };
  var MECH_PROOF = { none: 'No human results', engagement: 'Acts as intended', signal: 'Early signal', pivotal: 'Controlled result' };
  var MECH_LEVEL = { none: 0, engagement: 1, signal: 2, pivotal: 3 };
  var MECH_BASIS = { cause: 'acting on the direct cause', genetics: 'human genetics', 'class': 'another medicine\'s results in patients', result: 'its own trial results', animal: 'animal and cell work', hypothesis: 'a reasoned idea, support mixed or thin' };
  var MECH_HURDLE = { delivery: 'getting the drug to the tissue', safety: 'safety', effect: 'a large enough effect', durability: 'how long the effect lasts', proof: 'proving the benefit to regulators', selectivity: 'hitting only the intended target', competition: 'competitors ahead or alongside', practical: 'cost and practicality of treatment' };
  var mechState = { show: 'all', order: 'score' };
  // The weights add up to 100 and each judgment is a whole number from 1 to 5, so the score runs from 20 to 100 and never lands on a half.
  function mechScore(s) {
    var sum = 0;
    MECH_SCORES.forEach(function (k) { sum += (MECH.weights[k[0]] || 0) * s[k[0]]; });
    return Math.round(sum / 5);
  }
  function mechPips(level) {
    var el = h('span', { class: 'pips', 'aria-hidden': 'true' });
    for (var i = 1; i <= 3; i++) el.appendChild(h('i', { class: i <= level ? 'on' : null }));
    return el;
  }
  function mechRows() {
    var vals = {}, rows = [];
    MECH.entries.forEach(function (e) {
      var c = byTicker[e.ticker];
      if (!c) return;
      var val = vals[c.ticker] || (vals[c.ticker] = valuationOf(c));
      // An approved drug is no longer a bet on its mechanism, and a drug the tracker has dropped has no value to show.
      var live = e.assets.map(function (id) { return assetOf(c, id); }).filter(function (a) { return a && a.stage !== 'Approved' && val.byId[a.id]; });
      if (!live.length) return;
      var rnpv = 0, unrisked = 0, perShare = 0, price = withLive(c).market.price;
      live.forEach(function (a) { var v = val.byId[a.id]; rnpv += v.rNPV; unrisked += v.unriskedNPV; perShare += isNum(v.perShare) ? v.perShare : NaN; });
      rows.push({ e: e, c: c, val: val, live: live, lead: live[0], v: val.byId[live[0].id], rnpv: rnpv, unrisked: unrisked, score: mechScore(e.scores),
        ofPrice: isNum(perShare) && isNum(price) && price > 0 && rnpv > 0 ? perShare / price * 100 : null,
        group: MECH_LEVEL[e.proof] <= 1 ? 'none' : e.proof });
    });
    rows.sort(function (a, b) { return b.score - a.score || b.e.scores.biology - a.e.scores.biology || b.e.scores.prize - a.e.scores.prize || (a.e.id < b.e.id ? -1 : 1); });
    rows.forEach(function (r, i) { r.rank = i + 1; });
    return rows;
  }
  function viewMechanisms(sub) {
    if (sub === 'registry' && REG.drugs.length) return viewRegistry();
    if (sub === 'targets' && TGT.drugs.length) return viewTargets();
    var rows = mechRows(), root = h('div');
    var companies = {}, n = { all: rows.length, none: 0, signal: 0, pivotal: 0 };
    rows.forEach(function (r) { companies[r.c.ticker] = 1; n[r.group]++; });
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', { text: 'New mechanisms' }),
      h('span', { class: 'sub', text: rows.length + ' drug mechanisms at ' + Object.keys(companies).length + ' companies · ' + n.none + ' with no patient results yet' })));
    var nav = mechNav('');
    if (nav) root.appendChild(nav);
    root.appendChild(h('p', { class: 'prose' },
      'Unapproved drugs on the tracker that work in a way no approved medicine does, ranked by how interesting the mechanism is. The score is the tracker\'s own judgment of four things, each from 1 to 5. Biology: how strong the reason is to believe the mechanism changes the disease in people. Novelty: how new it is. Prize: what it opens up if it works. Doable: whether a drug can reach its target and act on it safely. The score is not the odds of approval. The odds and the rNPV come from each company\'s model and sit beside the score, so a drug with nothing shown in people can rank high here and still carry low odds and a small value. ',
      h('a', { href: '#/method', text: 'How the score is built' }), ' is on the Method tab.'));
    if (!rows.length) {
      root.appendChild(h('p', { class: 'empty', text: 'No drug has been scored yet.' }));
      mount(root, 'mechanisms');
      return;
    }
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Shown in people' });
    [['all', 'All'], ['none', 'No patient results yet'], ['signal', MECH_PROOF.signal], ['pivotal', MECH_PROOF.pivotal]].forEach(function (o) {
      seg.appendChild(h('button', { type: 'button', 'data-fk': 'mech:' + o[0], 'aria-pressed': String(mechState.show === o[0]), text: o[1] + ' (' + n[o[0]] + ')', onclick: function () { mechState.show = o[0]; rerender(viewMechanisms); } }));
    });
    var ord = h('div', { class: 'seg', role: 'group', 'aria-label': 'Order' });
    [['score', 'Score'], ['rnpv', 'rNPV'], ['gap', 'Price against value']].forEach(function (o) {
      ord.appendChild(h('button', { type: 'button', 'data-fk': 'mech-order:' + o[0], 'aria-pressed': String(mechState.order === o[0]), text: o[1], onclick: function () { mechState.order = o[0]; rerender(viewMechanisms); } }));
    });
    root.appendChild(h('div', { class: 'bar mech-bar' }, h('span', null, h('span', { class: 'ctl-label', text: 'Show' }), seg), h('span', null, h('span', { class: 'ctl-label', text: 'Order by' }), ord)));
    var shown = rows.filter(function (r) { return mechState.show === 'all' || r.group === mechState.show; });
    var gapOf = function (r) { return isNum(r.val.upside) ? r.val.upside : -Infinity; };
    if (mechState.order === 'rnpv') shown.sort(function (a, b) { return b.rnpv - a.rnpv || a.rank - b.rank; });
    else if (mechState.order === 'gap') shown.sort(function (a, b) { return (gapOf(b) > gapOf(a) ? 1 : gapOf(b) < gapOf(a) ? -1 : 0) || a.rank - b.rank; });
    var tb = h('tbody');
    shown.forEach(function (r) {
      var e = r.e, a = r.lead, names = [], uses = [];
      r.live.forEach(function (x) { if (has(x.drug) && names.indexOf(x.drug) < 0) names.push(x.drug); uses.push(shortIndication(x.indication)); });
      // Two table rows for each drug: the figures, then the mechanism on a line of its own across the table. As a column it is squeezed into a tall strip.
      tb.appendChild(h('tr', { class: 'mech-main' },
        h('td', { class: 'rank num', text: String(r.rank) }),
        h('td', { class: 'lead' },
          h('div', { class: 'l1' }, h('a', { href: '#/company/' + encodeURIComponent(r.c.ticker) + '/' + encodeURIComponent(a.id), text: names.join(', ') || a.id })),
          h('div', { class: 'l2', title: r.c.name }, clip(r.c.name, 40), ' ', h('span', { class: 'tick', text: r.c.ticker })),
          h('div', { class: 'l2', title: r.live.map(function (x) { return x.indication; }).join(' · '), text: clip(uses.join('; '), 96) })),
        h('td', { class: 'mech-new' }, h('div', { class: 'l1', text: MECH_KIND[e.kind] }),
          h('div', { class: 'l2', text: 'Rests on ' + MECH_BASIS[e.basis] }),
          h('div', { class: 'l2', text: 'Main hurdle: ' + MECH_HURDLE[e.hurdle] })),
        h('td', null, h('div', { class: 'mech-proof' }, mechPips(MECH_LEVEL[e.proof]), MECH_PROOF[e.proof]), h('div', { class: 'l2' }, stageChip(a.stage))),
        h('td', null, h('div', { class: 'num mech-score', text: String(r.score) }),
          h('div', { class: 'mech-scores' }, MECH_SCORES.map(function (k) { return [h('span', { text: k[1] }), pips(e.scores[k[0]])]; }))),
        h('td', { class: 'r num', text: fmtPct(r.v.loa * 100) }),
        h('td', { class: 'r num', text: fmtM(r.unrisked) }),
        h('td', { class: 'r num', text: fmtM(r.rnpv) }),
        h('td', { class: 'r' }, delta(r.val.upside), r.ofPrice != null ? h('div', { class: 'l2', text: 'drug is ' + fmtPct(r.ofPrice) + ' of the price' }) : null)));
      var kind = [has(a.modality) ? 'Type: ' + a.modality : '', has(a.target) ? 'Target: ' + a.target : ''].filter(has).join(' · ');
      tb.appendChild(h('tr', { class: 'mech-how' }, h('td', { 'aria-hidden': 'true' }), h('td', { colspan: '8' },
        h('span', { class: 'muted', text: 'How it works: ' }), has(a.mechanism) ? a.mechanism : 'not recorded.',
        kind ? h('span', { class: 'muted', text: ' ' + kind }) : null)));
    });
    if (shown.length) root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
      h('thead', null, h('tr', null,
        h('th', null, tipSpan('#', 'Place in the ranking by score. It stays the same however the table is filtered or ordered.')),
        h('th', null, tipSpan('Drug', 'The drug, its company and the uses counted. The line under each row gives the mechanism as the tracker records it for the first use named, with the type of medicine and its target.')),
        h('th', null, tipSpan('What is new', 'A new kind of medicine: none of its type is approved. A new target: no approved medicine acts on it. A known target, new way: for example destroying a protein that approved drugs only block, hitting one subtype or one mutant form, or switching on what others switch off. A proven mechanism, new disease: approved elsewhere, with nothing of its kind approved in this disease. Below it: what the Biology judgment mainly rests on, and the main thing that could stop the drug.')),
        h('th', null, tipSpan('Shown in people', 'How far the mechanism has been tested, not whether the result was good. No human results. Acts as intended: in people it reaches its target and a marker moves, with no patient benefit shown. Early signal: patients did better in a small or uncontrolled study. Controlled result: a controlled or registrational trial has reported, whatever the outcome. Below it: the stage of the lead use.')),
        h('th', null, tipSpan('Score', 'A judgment, not a probability. Under it, the four judgments it is built from, each from 1 to 5 where 5 is best. Biology: the strength of the reason to believe the mechanism changes the disease in people. Novelty: how new it is. Prize: what it opens up if it works. Doable: whether a drug can reach its target and act on it safely. The score is ' + MECH_SCORES.map(function (k) { return (MECH.weights[k[0]] || 0) + '% ' + k[1]; }).join(', ') + ', scaled so that four fives make 100 and four ones make 20.')),
        h('th', { class: 'r' }, tipSpan('Odds', 'The probability of FDA approval in the company model, for the lead use. It reflects the evidence so far, so it can be low where the score is high.')),
        h('th', { class: 'r' }, tipSpan('If approved', 'Net present value in the company model assuming every use listed is approved (unrisked), after remaining development cost.')),
        h('th', { class: 'r' }, tipSpan('rNPV', 'Risk-adjusted net present value in the company model, added up over the uses listed: the value if approved times the probability of approval, less risk-weighted development cost. It can be negative where the odds are low and the trials still to pay for are large.')),
        h('th', { class: 'r' }, tipSpan('Company vs price', 'The whole company\'s model value per share against its share price: a positive figure means the shares are priced below the model value. Below it, where the drug\'s value is positive: its risk-adjusted value per share as a percentage of the share price.')))), tb)));
    else root.appendChild(h('p', { class: 'empty', text: 'No drug on the list is at this level of proof.' }));
    root.appendChild(h('p', { class: 'note', text: 'A drug is listed when the tracker holds it, it is not yet approved, and no approved medicine works the way it does. Follow-on drugs in an approved class, new formulations, new ways of delivering an approved mechanism in the same disease and drugs with an undisclosed target are left out. ' +
      'The list covers the tracked companies only, which were chosen for near-term catalysts and for value, so most early drugs with new mechanisms sit at companies that are not here. ' +
      'The labels and the four judgments were set by the research model' + (MECH.asOf ? ', most recently on ' + fmtDate(MECH.asOf) : '') + ', from the tracker\'s records and its general knowledge of the biology; there is no written case for each drug. The daily update does not rescore them: a drug that is approved or dropped leaves the list, and the odds and values move with the company models. ' +
      'Each row is one mechanism at one company. Where it covers more than one use or more than one drug, the mechanism, stage and odds are those of the first named and the values are added up. Research for discussion, not investment advice.' }));
    mount(root, 'mechanisms');
  }

  // ---------- registry scan: new mechanisms read from ClinicalTrials.gov ----------
  // scripts/registry-scan.mjs reads the registry and writes data/src/registry.json; the build trims it to data/registry.js and marks the sponsors
  // that are companies on the tracker or on the first-pass list. Everything shown is the registry's own record: the scan reads what a trial
  // record says a drug acts on, then asks the registry how often, since when and how late in development that has been named. Nothing is judged.
  var REG = BT.registry || { asOf: '', registryData: '', counts: {}, kinds: {}, drugs: [], events: [] };
  var REG_ACT = { block: 'Blocks', activate: 'Activates', remove: 'Removes', modulate: 'Modulates', bind: 'Binds to' };
  var REG_LIMIT = 100;
  var regState = { show: 'all', stage: 'all', order: 'score', find: '', all: false, timer: null };
  // The views of this tab. The second and third appear only once their scan has been run.
  function mechNav(sub) {
    if (!REG.drugs.length && !TGT.drugs.length) return null;
    return h('div', { class: 'bar' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'View' },
      h('button', { type: 'button', 'aria-pressed': String(sub !== 'registry' && sub !== 'targets'), text: 'Scored drugs on the tracker', onclick: function () { go('#/mechanisms'); } }),
      REG.drugs.length ? h('button', { type: 'button', 'aria-pressed': String(sub === 'registry'), text: 'Registry scan', onclick: function () { go('#/mechanisms/registry'); } }) : null,
      TGT.drugs.length ? h('button', { type: 'button', 'aria-pressed': String(sub === 'targets'), text: 'Target evidence', onclick: function () { go('#/mechanisms/targets'); } }) : null));
  }
  function regYear(s) { return has(s) ? String(s).slice(0, 4) : ''; }
  function regCount(n) { return isNum(n) ? n.toLocaleString('en-US') : '–'; }
  function regStanding(x) {
    if (x.tier === 'new') return 'No Phase 3 trial names it';
    if (x.tier === 'own') return 'In Phase 3 only with its own sponsor';
    return x.others === 1 ? 'One Phase 3 trial by another sponsor' : 'Two Phase 3 trials by other sponsors';
  }
  // "New" where no other sponsor has a Phase 3 trial naming it, "nearly new" where one or two have.
  function regNew(t, k) {
    var tl = t ? (t.tier === 'few' ? 'Nearly new target' : 'New target') : '', kl = k ? (k.tier === 'few' ? 'nearly new kind of medicine' : 'new kind of medicine') : '';
    return t && k ? tl + ', ' + kl : t ? tl : kl.charAt(0).toUpperCase() + kl.slice(1);
  }
  function regHistory(x, peers) {
    return [h('div', { class: 'l1', text: regStanding(x) }),
      h('div', { class: 'l2', text: (x.n === 1 ? '1 trial names it' : regCount(x.n) + ' trials name it') + (has(x.first) ? ', the first posted in ' + regYear(x.first) : '') }),
      peers > 0 ? h('div', { class: 'l2', text: peers === 1 ? '1 other drug in active trials' : peers + ' other drugs in active trials' }) : null];
  }
  function regRows() {
    var fp = {};
    (VALUE.firstPass || []).forEach(function (r) { fp[r.ticker] = r; });
    return REG.drugs.map(function (d, i) {
      return { d: d, rank: i + 1, onTarget: !!(d.target && d.target.tier), onKind: !!d.kindNew,
        newTarget: !!(d.target && d.target.tier && d.target.tier !== 'few'), newKind: !!(d.kindNew && d.kindNew.tier !== 'few'),
        c: d.list === 'tracked' ? byTicker[d.ticker] || null : null, fp: d.list === 'screened' ? fp[d.ticker] || null : null,
        stage: d.phase >= 2.5 ? 'late' : d.phase >= 2 ? 'mid' : 'early', first: d.record && has(d.record.first) ? d.record.first : d.firstPosted || '',
        hay: [d.name].concat(d.aliases || [], [d.sponsor], d.partners || [], d.conds || [], [d.target ? d.target.text : '', d.kind, d.ticker || '']).join(' ').toLowerCase() };
    });
  }
  function viewRegistry() {
    var rows = regRows(), root = h('div'), ct = REG.counts || {};
    var n = { all: rows.length, target: 0, kind: 0, near: 0, mine: 0, early: 0, mid: 0, late: 0 };
    rows.forEach(function (r) { if (r.newTarget) n.target++; if (r.newKind) n.kind++; if (!r.newTarget && !r.newKind) n.near++; if (r.c || r.fp) n.mine++; n[r.stage]++; });
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', { text: 'New mechanisms' }),
      h('span', { class: 'sub', text: rows.length + ' drugs in company trials whose target or kind of medicine is new, or nearly new, to Phase 3 · ClinicalTrials.gov, read ' + fmtDate(REG.asOf) })));
    var nav = mechNav('registry');
    if (nav) root.appendChild(nav);
    root.appendChild(h('div', { class: 'prose' },
      h('p', { text: 'A scan of ClinicalTrials.gov, not of the tracker. It reads every active, company-sponsored Phase 1 to 3 trial of a drug (' + regCount(ct.trials) + ' trials, ' + regCount(ct.drugs) + ' drugs under test), takes what each record says its drug acts on and what kind of medicine it is, and asks the registry how many trials have ever named that target, when the first was posted, and how many are Phase 3 or later. A drug is listed when no Phase 3 trial names its target, when the only ones that do are its own sponsor\'s, or when at most two by other sponsors do. The page calls the first two cases new and the third nearly new. The same test is applied to its kind of medicine.' }),
      h('p', null, 'The score is arithmetic on those counts, not a view of the science: it is higher where no Phase 3 trial names the target, where the target first appeared in the registry within the last three years, and where few trials name it. Only ' + regCount(ct.withTarget) + ' of the ' + regCount(ct.drugs) + ' drugs state a target the scan can read, so most drugs can be neither listed nor ruled out this way. ',
        h('a', { href: '#/method', text: 'How the scan works' }), ' is on the Method tab.')));
    if (!rows.length) {
      root.appendChild(h('p', { class: 'empty', text: 'No scan has been run yet.' }));
      mount(root, 'mechanisms');
      return;
    }
    var again = function () { rerender(viewRegistry); };
    var segOf = function (label, key, options) {
      var seg = h('div', { class: 'seg', role: 'group', 'aria-label': label });
      options.forEach(function (o) {
        seg.appendChild(h('button', { type: 'button', 'data-fk': 'reg-' + key + ':' + o[0], 'aria-pressed': String(regState[key] === o[0]), text: o[1], onclick: function () { regState[key] = o[0]; regState.all = false; again(); } }));
      });
      return h('span', null, h('span', { class: 'ctl-label', text: label }), seg);
    };
    var find = h('input', { class: 'reg-find', type: 'search', value: regState.find, placeholder: 'Drug, company, target or disease', 'aria-label': 'Find in the list', 'data-fk': 'reg-find' });
    find.addEventListener('input', function () {
      var v = find.value;
      clearTimeout(regState.timer);
      regState.timer = setTimeout(function () {
        regState.find = v; regState.all = false;
        if (location.hash.indexOf('#/mechanisms/registry') !== 0) return;   // the reader has gone to another view since typing: do not draw this one over it
        again();
        var el = view.querySelector('[data-fk="reg-find"]');   // the box is rebuilt: put the caret back at the end of what was typed
        if (el && document.activeElement === el) { try { el.setSelectionRange(v.length, v.length); } catch (e) { /* a field without a caret */ } }
      }, 180);
    });
    root.appendChild(h('div', { class: 'bar mech-bar' },
      segOf('Show', 'show', [['all', 'All (' + n.all + ')'], ['target', 'New target (' + n.target + ')'], ['kind', 'New kind of medicine (' + n.kind + ')'], ['near', 'Nearly new (' + n.near + ')'], ['mine', 'At a company here (' + n.mine + ')']]),
      segOf('Stage', 'stage', [['all', 'All'], ['early', 'Phase 1 (' + n.early + ')'], ['mid', 'Phase 2 (' + n.mid + ')'], ['late', 'Phase 3 (' + n.late + ')']]),
      segOf('Order by', 'order', [['score', 'Score'], ['stage', 'Stage'], ['newest', 'Newest']]),
      h('span', null, find)));
    var q = regState.find.trim().toLowerCase();
    var shown = rows.filter(function (r) {
      if (regState.show === 'target' && !r.newTarget) return false;
      if (regState.show === 'kind' && !r.newKind) return false;
      if (regState.show === 'near' && (r.newTarget || r.newKind)) return false;
      if (regState.show === 'mine' && !(r.c || r.fp)) return false;
      if (regState.stage !== 'all' && r.stage !== regState.stage) return false;
      return !q || r.hay.indexOf(q) >= 0;
    });
    if (regState.order === 'stage') shown.sort(function (a, b) { return b.d.phase - a.d.phase || a.rank - b.rank; });
    else if (regState.order === 'newest') shown.sort(function (a, b) { return (a.first < b.first ? 1 : a.first > b.first ? -1 : 0) || a.rank - b.rank; });
    var vals = {}, tb = h('tbody'), limit = regState.all ? shown.length : REG_LIMIT;
    shown.slice(0, limit).forEach(function (r) {
      var d = r.d, t = r.onTarget ? d.target : null, k = d.kindNew, said = d.target;
      var tick = r.c ? h('a', { class: 'tick', href: '#/company/' + encodeURIComponent(d.ticker) + (d.asset ? '/' + encodeURIComponent(d.asset) : ''), text: d.ticker })
        : r.fp ? h('span', { class: 'tick', title: 'On the Value screen\'s first-pass list', text: d.ticker }) : null;
      var since = regYear(r.first);
      var co = h('td', { class: 'r' });
      if (r.c) add(co, delta((vals[d.ticker] || (vals[d.ticker] = valuationOf(r.c))).upside));
      else if (r.fp) add(co, delta(r.fp.gap));
      else add(co, h('span', { class: 'muted', text: '–' }));
      if (r.c || r.fp) add(co, h('div', { class: 'l2', text: (r.c ? 'on the tracker' : 'first-pass list') + (d.via === 'partner' ? ', as a partner' : '') }));
      // Two table rows for each drug, as on the scored list: the figures, then the sentence the target was read from, across the table.
      tb.appendChild(h('tr', { class: 'mech-main' },
        h('td', { class: 'rank num', text: String(r.rank) }),
        h('td', { class: 'lead' },
          h('div', { class: 'l1', title: (d.aliases || []).length ? 'Also registered as ' + d.aliases.join(', ') : null, text: d.name }),
          h('div', { class: 'l2', title: d.sponsor + ((d.partners || []).length ? ' with ' + d.partners.join(', ') : '') }, clip(d.sponsor, 40), tick ? ' ' : null, tick),
          (d.conds || []).length ? h('div', { class: 'l2', title: d.conds.join(' · '), text: clip(d.conds.join('; '), 96) }) : null),
        h('td', { class: 'mech-new' },
          h('div', { class: 'l1', text: regNew(t, k) }),
          said ? h('div', { class: 'l2', text: (REG_ACT[said.action] || 'Acts on') + ' ' + said.text + (t ? '' : said.why === 'unfound' ? ' (not counted: the registry\'s search does not find it)' : said.why === 'late' ? ' (already in Phase 3)' : '') }) : null,
          has(d.kind) ? h('div', { class: 'l2', text: d.kind }) : null),
        h('td', { class: 'reg-hist' }, t ? regHistory(t, t.peers) : regHistory(k, 0),
          t && k ? h('div', { class: 'l2', text: 'Its kind of medicine: ' + regStanding(k).charAt(0).toLowerCase() + regStanding(k).slice(1) }) : null),
        h('td', null, h('div', null, stageChip(d.phaseLabel)),
          h('div', { class: 'l2', text: (d.nTrials === 1 ? '1 active trial' : d.nTrials + ' active trials') + (d.fih ? ' · first in people' : '') }),
          since ? h('div', { class: 'l2', text: 'In the registry since ' + since }) : null),
        h('td', { class: 'r' }, h('div', { class: 'num mech-score', text: String(d.score) })),
        co));
      var nct = said && has(said.nct) ? said.nct : d.nct;
      tb.appendChild(h('tr', { class: 'mech-how' }, h('td', { 'aria-hidden': 'true' }), h('td', { colspan: '6' },
        said && has(said.quote) ? [h('span', { class: 'muted', text: 'The record says: ' }), '“' + said.quote + '” '] : h('span', { class: 'muted', text: 'The kind of medicine was read from the trial record. ' }),
        has(nct) ? h('a', { href: 'https://clinicaltrials.gov/study/' + encodeURIComponent(nct), target: '_blank', rel: 'noopener noreferrer', text: nct }) : null,
        t && (t.also || []).length ? h('span', { class: 'muted', text: ' · counted together with ' + t.also.join(', ') }) : null,
        d.claim ? h('span', { class: 'muted', text: ' · the record calls it first in class' }) : null)));
    });
    if (shown.length) {
      root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', null, h('tr', null,
          h('th', null, tipSpan('#', 'Place in the order by score. It stays the same however the list is filtered or ordered.')),
          h('th', null, tipSpan('Drug', 'The name the sponsor registered, the sponsor, and the conditions of its trials. A ticker marks a sponsor on the tracker (a link to its page) or on the Value screen\'s first-pass list.')),
          h('th', null, tipSpan('What is new', 'New: no Phase 3 trial by another sponsor names what the record says the drug acts on (its target), or its type, such as base editing (its kind of medicine). Nearly new: one or two do. Below it, the target in the registry\'s own words and the kind of medicine the scan read.')),
          h('th', null, tipSpan('In the registry', 'How the target (or, where only the kind of medicine is new, the kind) stands across every interventional trial on ClinicalTrials.gov, whoever the sponsor: how many trials name it in their title, summary, description, drug names or keywords, when the first was posted, and how many of them are Phase 3 or Phase 4. Entry criteria are not searched.')),
          h('th', null, tipSpan('Stage', 'The furthest phase among the drug\'s active trials, how many it has, and the year the first trial under its names was posted.')),
          h('th', { class: 'r' }, tipSpan('Score', 'From 25 to 100, from the registry counts alone. 50 where no Phase 3 trial names the target, 45 where only its own sponsor\'s does, 30 where one or two by others do. Add 20 where the target first appeared within three years (10 within six) and 10 where five trials or fewer name it (5 for fifteen or fewer); a target known only by a spelled-out name gets neither, and one read from a bare label loses 5. The kind of medicine is scored the same way, and a quarter of the smaller of the two figures is added to the larger.')),
          h('th', { class: 'r' }, tipSpan('Company vs price', 'Where the sponsor is on the tracker: its model value per share against the share price. Where it is on the first-pass list: the first-pass figure. A positive figure means priced below the model value. The figure is for the whole company, not for this drug.')))), tb)));
      if (shown.length > REG_LIMIT) root.appendChild(h('p', null, h('button', { type: 'button', class: 'linkish', 'data-fk': 'reg-more', text: regState.all ? 'Show the first ' + REG_LIMIT : 'Show all ' + shown.length, onclick: function () { regState.all = !regState.all; again(); } })));
    } else root.appendChild(h('p', { class: 'empty', text: 'No drug on the list matches.' }));

    var ev = REG.events || [];
    var evText = { added: 'new on the list', phase: 'moved up', known: 'left the list', left: 'left the list' };
    root.appendChild(section('Changes since the last scan', ev.length ? null : 'This is the first scan, read on ' + fmtDate(REG.asOf) + '. From the next one, drugs that join the list, move up a phase or leave it are recorded here.',
      ev.length ? list(ev.slice(0, 60).map(function (e) {
        return fmtDate(e.date) + ' · ' + e.name + (has(e.sponsor) ? ' (' + clip(e.sponsor, 40) + ')' : '') + ': ' + evText[e.kind] + (has(e.detail) ? (e.kind === 'added' ? ', ' : e.kind === 'phase' ? ' from ' : ': ') + e.detail : '');
      })) : null));

    var kindKeys = Object.keys(REG.kinds || {}), listed = {};
    rows.forEach(function (r) { if (r.onKind) listed[r.d.kind] = (listed[r.d.kind] || 0) + 1; });
    if (kindKeys.length) {
      var ktb = h('tbody');
      kindKeys.map(function (key) { return REG.kinds[key]; }).sort(function (a, b) { return a.late - b.late || a.n - b.n; }).forEach(function (kd) {
        ktb.appendChild(h('tr', null, h('td', { text: kd.label }), h('td', { class: 'r num', text: regCount(kd.n) }), h('td', { class: 'r num', text: regYear(kd.first) || '–' }),
          h('td', { class: 'r num', text: regCount(kd.late) }), h('td', { class: 'r num', text: listed[kd.label] ? String(listed[kd.label]) : '–' })));
      });
      root.appendChild(h('details', { class: 'fp-out' }, h('summary', { text: 'Kinds of medicine the scan looks for, and how far each has got in the registry (' + kindKeys.length + ')' }),
        h('div', { class: 'table-wrap' }, h('table', { class: 'grid reg-kinds' },
          h('thead', null, h('tr', null, h('th', { text: 'Kind of medicine' }), h('th', { class: 'r', text: 'Trials naming it' }), h('th', { class: 'r', text: 'First posted' }), h('th', { class: 'r', text: 'Phase 3 or 4 trials' }), h('th', { class: 'r', text: 'Drugs listed for it' }))), ktb))));
    }
    root.appendChild(h('p', { class: 'note', text: 'A reason to look, not a finding. The list says what the registry\'s records show and nothing about whether a drug is likely to work. ' +
      'Known gaps: about five drugs in six state no target the scan can read. A target that older Phase 3 records worded differently, or did not name, looks newer than it is. The registry does not record approvals: a drug with a Phase 4 trial is dropped (' + regCount(ct.marketed) + ' this time), and targets the reviewer knows to have a marketed medicine are removed by hand, so a recently approved medicine can still be listed. ' +
      'A pattern can misread a sentence, which is why each row quotes the sentence it was read from and links to the trial. Trials registered elsewhere are not seen. ' +
      (has(REG.registryData) ? 'Registry data as of ' + fmtDate(REG.registryData) + '. ' : '') + 'Research for discussion, not investment advice.' }));
    mount(root, 'mechanisms');
  }


  // ---------- target evidence: human genetics, and the other drugs on the same target ----------
  // Written by scripts/target-scan.mjs (data/src/targets.json -> data/targets.js) from data/src/targets-map.json, Open Targets and ClinicalTrials.gov.
  // Nothing in it is a judgment of the tracker's own and nothing in it feeds an rNPV.
  var TGT = BT.targets || { asOf: '', openTargets: '', registry: '', sources: {}, counts: {}, drugs: [], targets: {}, due: [], leads: [] };
  var TGT_LEVEL = { strong: 'Strong', supported: 'Supported', tumour: 'Tumour genetics', broader: 'Broader disease only', weak: 'Weak', none: 'None found', na: 'Not applicable' };
  var TGT_TAG = { strong: 'v-best', supported: 'v-best', tumour: 'v-diff', broader: 'v-comp', weak: 'v-early', none: 'v-early', na: 'v-early' };
  var TGT_RANK = { strong: 6, supported: 5, tumour: 4, broader: 3, weak: 2, none: 1, na: 0 };
  var TGT_WHY = { antigen: 'The target is an address on the cell, not a cause of the disease.', nonhuman: 'The drug acts on a virus, bacterium, fungus or parasite.', unknown: 'The target is not disclosed, or is not one gene.',
    broad: 'The disease is too widely defined for a gene-by-disease check.', disease: 'The disease is not in the database under this name.', gene: 'The gene is not in the database.' };
  var TGT_ACT = { block: 'Blocks', lower: 'Lowers', activate: 'Activates', replace: 'Replaces or restores', kill: 'Aims at', other: 'Acts on' };
  var TGT_HOW = { described: 'its trial record describes it so', ot: 'by Open Targets\' record of the drug', hand: 'tied to the gene by hand' };
  var TGT_PAPER = 'https://doi.org/10.1038/s41586-024-07316-0';
  var TGT_LIMIT = 80;
  var tgtState = { list: 'tracked', show: 'all', stage: 'all', when: 'ahead', order: 'genetics', find: '', all: false, open: {}, timer: null };
  function tgtMonth(s) {
    var m = String(s || '').match(/^(\d{4})-(\d{2})/);
    return m ? MONTHS[+m[2] - 1] + ' ' + m[1] : String(s || '');
  }
  function tgtSources(src) { return (src || []).map(function (k) { return (TGT.sources || {})[k] || k; }).join(', '); }
  function tgtWhere(g) { return g.where === 'subtype' ? ' (a form of this disease)' : g.where === 'broader' ? ' (the broader disease)' : ''; }
  // What the row is filed under: the inherited level, or, where that is short of Supported and the gene is a known cancer gene in the drug's own tumour, tumour genetics.
  function tgtLevel(g) { return g.level !== 'strong' && g.level !== 'supported' && g.somatic ? 'tumour' : g.level; }
  function tgtAsset(id) {
    var i = String(id).indexOf(':'), c = byTicker[id.slice(0, i)], a = c ? (c.assets || []).filter(function (x) { return x.id === id.slice(i + 1); })[0] : null;
    return a ? { c: c, a: a, href: '#/company/' + encodeURIComponent(c.ticker) + '/' + encodeURIComponent(a.id) } : null;
  }
  // The genetics cell: the level, the gene and disease it rests on, where it comes from, and for a cancer whether the gene is a known cancer gene there.
  function tgtGenetics(g, T) {
    var lvl = tgtLevel(g), out = [h('span', { class: 'tag ' + (TGT_TAG[lvl] || ''), text: TGT_LEVEL[lvl] || lvl })];
    if (g.somatic) out.push(h('div', { class: 'l2', title: tgtSources(g.somatic.src), text: g.gene + ' is a known cancer gene in ' + clip(g.somatic.on, 48) }));
    if (g.level === 'na') out.push(h('div', { class: 'l2', text: TGT_WHY[g.why] || '' }));
    else if (g.level === 'none') {
      var links = T && (T.genetic || []).length ? T.genetic.slice(0, 2).map(function (x) { return x.name; }).join(', ') : '';
      if (!g.somatic) out.push(h('div', { class: 'l2', text: links ? 'Inherited genetics ties ' + g.gene + ' to other conditions: ' + clip(links, 70) : 'No inherited tie to any disease on record for ' + g.gene }));
    } else {
      out.push(h('div', { class: 'l2', text: (lvl === 'tumour' ? 'Inherited, ' + TGT_LEVEL[g.level].toLowerCase() + ': ' : '') + g.gene + ' and ' + clip(g.on, 54) + tgtWhere(g) }));
      if ((g.src || []).length) out.push(h('div', { class: 'l2', title: tgtSources(g.src), text: 'From ' + clip(tgtSources(g.src), 64) }));
    }
    return out;
  }
  // Whether what happens to another drug on the gene says something about this one: the two must push the gene the same way, as far as is known,
  // and a drug that only uses the protein as an address says nothing about one that changes what it does. k is the other drug's class from the scan.
  function tgtFits(t, k) {
    if (t.role === 'antigen') return true;
    if (k === 'a') return false;
    var dir = t.act === 'block' || t.act === 'lower' ? 'd' : t.act === 'activate' || t.act === 'replace' ? 'u' : 'q';
    return dir === 'q' || !k || k === 'q' || k === dir;
  }
  // A result elsewhere that tells something about a tracked drug: no approved medicine acts on the shared gene that way, or the trial is in the drug's
  // own disease and the target is not already crowded with approved medicines. With id, whether it does so for that drug; without, for any.
  var TGT_CROWDED = 6;
  function tgtTelling(e, id) {
    var unp = e.unp || [], same = e.same || [], few = e.few || [];
    var ok = function (x) { return unp.indexOf(x) >= 0 || (same.indexOf(x) >= 0 && few.indexOf(x) >= 0); };   // few: the least crowded gene the two share has fewer than TGT_CROWDED approved medicines
    return id ? ok(id) : (e.to || []).some(ok);
  }

  // ---------- Newness: how new each tracked drug's target is, worked out from the facts on file and nothing else ----------
  // Three parts. Precedent (0 to 60): is an approved medicine already acting on the gene the same way, and if so in this disease or only in
  // others; short of approval, has another drug acting on it the same way reached Phase 3. Crowding (0 to 20): how many other drugs in trials act
  // on the gene the same way, each drug counted once however many diseases it is tried in. Type (0 to 20): is a medicine of the same broad type
  // approved on the gene, whichever way it acts. A drug acting on several genes through their function is scored on the newest of them.
  // The research model's judgment in mechanisms.json is shown beside the score and never enters it.
  var TGT_NEW = {
    precedent: { first: 60, rival: 45, proven: 20, follow: 0 },
    crowd: [[0, 20], [1, 14], [3, 8], [6, 3]],          // up to this many other drugs in trials: these points; more than the last: none
    type: { none: 20, other: 12, unclear: 6, same: 0 }  // unclear: approved medicines are on the gene but the type of some is not on file
  };
  var TGT_NEW_LABEL = { first: 'First on its target', rival: 'First, with a rival close', proven: 'Proven target, new disease', follow: 'Follow-on' };
  var TGT_NEW_TAG = { first: 'v-best', rival: 'v-diff', proven: 'v-comp', follow: 'v-early' };
  var TGT_ORDER = { genetics: 'Genetic support', newest: 'Newest first', newsup: 'New and supported' };
  // A tracked drug's broad type, from the modality in its record, and which of Open Targets' types (t in a known drug) count as the same.
  // Open Targets files bispecifics with antibodies and peptides with proteins, so those pairs count as the same type: the safe side.
  var TGT_KIND = { small: ['small molecule', ['sm']], antibody: ['antibody', ['ab']], bispecific: ['bispecific antibody', ['ab']], adc: ['antibody-drug conjugate', ['adc']],
    protein: ['protein', ['pr']], peptide: ['peptide', ['pr']], oligo: ['oligonucleotide', ['ol']], gene: ['gene therapy', ['ge']], editing: ['gene-editing medicine', ['ge']],
    cell: ['cell therapy', ['ce']], cellgene: ['cell or gene therapy', ['ce', 'ge']], radio: ['radiopharmaceutical', ['radio']], vaccine: ['vaccine', ['va']] };
  function tgtKindOf(mod) {
    var m = String(mod || '').toLowerCase();
    if (/conjugate|toxin|mmae/.test(m)) return 'adc';
    if (/radio/.test(m)) return 'radio';
    if (/gene editing|prime edit|base edit|crispr/.test(m)) return 'editing';
    if (/bispecific|t[- ]cell engager/.test(m)) return 'bispecific';
    if (/antibod/.test(m)) return 'antibody';
    if (/cell or gene/.test(m)) return 'cellgene';
    if (/gene therapy/.test(m)) return 'gene';
    if (/cell therapy|\bcar[- ]?t\b/.test(m)) return 'cell';
    if (/sirna|antisense|oligonucleotide/.test(m)) return 'oligo';
    if (/vaccine/.test(m)) return 'vaccine';
    if (/peptide/.test(m)) return 'peptide';
    if (/protein|enzyme/.test(m)) return 'protein';
    if (/small molecule/.test(m)) return 'small';
    return '';
  }
  // An approved medicine's type: a radioligand by its name (Open Targets files most as small molecules), otherwise Open Targets' own (t in ap).
  // Last resort, for a medicine with no type on file (most are ones added by hand in targets-map.json): the stem of its international name
  // (-mab an antibody, -siran an oligonucleotide and so on); a plain one-word name with no biologic stem is taken as a small molecule.
  function tgtApKind(k) {
    if (/lutetium|actinium|radium|yttrium|samarium|strontium|iodine i|\blu[- ]?177|177lu|225ac/i.test(k.n)) return 'radio';
    return k.t || tgtStemKind(k.n);
  }
  function tgtStemKind(name) {
    var n = String(name || '').toLowerCase();
    if (/vedotin|deruxtecan|emtansine|govitecan|ozogamicin|mafodotin|tesirine|soravtansine|duocarmazine/.test(n)) return 'adc';
    if (/mab\b/.test(n)) return 'ab';
    if (/(?:rsen|siran|sen)\b/.test(n)) return 'ol';
    if (/(?:vec|gene \w+)\b/.test(n)) return 'ge';
    if (/cel\b/.test(n)) return 'ce';
    if (/(?:cept|ase|alfa|beta|leukin|ermin|globulin|fusp|tide|relin|pressin|tocin)\b|insulin|interferon|toxin|pegol/.test(n)) return 'pr';
    return /^[a-z]+(?: (?:hydrochloride|sodium|potassium|calcium|mesylate|maleate|citrate|tartrate|besylate|fumarate|succinate|acetate|bromide|sulfate|phosphate|anhydrous))?$/.test(n) ? 'sm' : '';
  }
  // Whether the tracker's own research on the drug names an approved medicine: the line's indication, competition and results, and its
  // category's standard of care and approved drugs (the record's comparator list is not published to the page; the category carries the same names).
  // The drug's own name is left out, so that an approved form of the same molecule does not count by its name alone.
  var TGT_NAME_STOP = { human: 1, recombinant: 1, insulin: 1, sodium: 1, hydrochloride: 1 };
  function tgtNamedIn(name, a) {
    var cat = catById[a.categoryId] || {};
    var approvedInCat = (cat.drugs || []).filter(function (x) { return /approv|market/i.test(x.status || ''); }).map(function (x) { return x.drug + ' ' + (x.brand || ''); });
    var text = [a.indication, a.competition, (a.clinical || {}).efficacy, cat.standardOfCare].concat(approvedInCat).join(' ').toLowerCase(), own = String(a.drug || '').toLowerCase();
    var full = String(name || '').toLowerCase(), first = full.split(/[\s,]+/)[0];
    var hit = function (w) { return w.length >= 5 && !TGT_NAME_STOP[w] && own.indexOf(w) < 0 && new RegExp('(^|[^a-z])' + w.replace(/[^a-z0-9 ]/g, '.') + '([^a-z]|$)').test(text); };
    return hit(full) || (first.length >= 6 && hit(first));
  }
  // Same disease or a closely related one, by the words of the disease names: a rough test (see the Method page). Words that name no disease
  // in particular do not count, so "breast cancer" and "lung cancer" do not match, while "hypoparathyroidism" and "familial hypoparathyroidism" do.
  var TGT_DZ_STOP = {};
  ('disease disorder syndrome cancer carcinoma neoplasm tumor tumour malignant malignancy type chronic acute primary secondary adult child childhood pediatric ' +
    'the and with due associated related cell solid advanced metastatic severe moderate mild familial hereditary congenital idiopathic inherited deficiency ' +
    'infection symptom abnormal abnormality level increased decreased high low early late stage refractory relapsed recurrent resistant positive negative ' +
    'autosomal dominant recessive form onset patient system human genetic rare progressive failure insufficiency inflammatory inflammation dysfunction function ' +
    'non small large body induced other unspecified').split(' ').forEach(function (w) { TGT_DZ_STOP[w] = 1; });
  function tgtWords(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').map(function (w) { return w.length > 4 && /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w; })
      .filter(function (w) { return w.length >= 3 && !TGT_DZ_STOP[w]; });
  }
  function tgtSameDz(names, d) {
    var mine = {};
    tgtWords((d.disease || '') + ' ' + (d.note || '')).forEach(function (w) { mine[w] = 1; });
    return (names || []).some(function (n) { return tgtWords(n).some(function (w) { return mine[w]; }); });
  }
  function tgtDir(act) { return act === 'block' || act === 'lower' ? 'd' : act === 'activate' || act === 'replace' ? 'u' : 'q'; }
  function tgtNorm(s) { return String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ''); }
  var TGT_NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  function tgtCount(n, one, many) { return (n < TGT_NUM.length ? TGT_NUM[n] : String(n)) + ' ' + (n === 1 ? one : many); }
  function tgtCap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  var tgtById = null, tgtMech = null;
  function tgtNewness(d, a) {
    if (!tgtById) {
      tgtById = {}; TGT.drugs.forEach(function (x) { tgtById[x.id] = x; });
      tgtMech = {}; (MECH.entries || []).forEach(function (e) { (e.assets || []).forEach(function (id) { tgtMech[e.ticker + ':' + id] = e; }); });
    }
    var mech = tgtMech[d.id] || null;
    var genes = (d.targets || []).filter(function (t) { return t.role === 'driver' || t.role === 'antigen'; });
    if (!genes.length) return { score: null, mech: mech, why: 'Not ranked: no human gene target on file.' };
    var kind = tgtKindOf(a.modality), own = tgtNorm(a.drug), sd = d.sd || {};
    var best = null;
    genes.forEach(function (t) {
      // the scan's full record for the gene: approved medicines by the way they act (ap) and other molecules at Phase 3 (p3)
      var T = TGT.targets[t.s] || {}, ap = T.ap || {}, p3 = T.p3 || {}, way = t.role === 'antigen' ? 'any' : tgtDir(t.act);
      var pick = function (byWay) { return way === 'any' || way === 'q' ? [].concat(byWay.d || [], byWay.u || [], byWay.q || []) : [].concat(byWay[way] || [], byWay.q || []); };
      var appr = [].concat(ap.d || [], ap.u || [], ap.q || []), same = pick(ap);
      var nSame = same.length, nOther = appr.length - same.length;
      // other drugs in trials acting on the gene the same way, by name, so that one drug tried in several diseases counts once
      var rivals = {}, late = [];
      (T.tracked || []).forEach(function (id) {
        var x = id !== d.id ? tgtAsset(id) : null, nm = x ? tgtNorm(x.a.drug) : '';
        if (!x || nm === own) return;
        var ot = ((tgtById[id] || {}).targets || []).filter(function (y) { return y.s === t.s; })[0];
        if (ot && t.role !== 'antigen' && ot.role !== 'antigen' && tgtDir(t.act) !== 'q' && tgtDir(ot.act) !== 'q' && tgtDir(t.act) !== tgtDir(ot.act)) return;
        rivals[nm] = 1;
        if (x.a.stage === 'Phase 3' || x.a.stage === 'Filed') late.push(x.a.drug);
      });
      (T.outside || []).forEach(function (o) {
        var nm = tgtNorm(o.name);
        if ((o.ticker && o.ticker === d.ticker) || nm === own || !tgtFits(t, o.k)) return;
        rivals[nm] = 1;
        if (o.phaseLabel === 'Phase 3' || o.phaseLabel === 'Phase 2/3') late.push(o.name);
      });
      var nRivals = Object.keys(rivals).length + Math.max(0, (T.nOutside || 0) - (T.outside || []).length);   // past the 15 listed, direction unknown: counted
      pick(p3).forEach(function (nm) { if (tgtNorm(nm) !== own && late.indexOf(nm) < 0) late.push(nm); });
      // Same disease: the disease tree says so (sd, from the scan), or the words of the medicine's diseases match, or the tracker's research on
      // this drug names the medicine. A medicine with no disease on file cannot be placed.
      var inTree = {}; (sd[t.s] || []).forEach(function (nm) { inTree[nm] = 1; });
      var withDz = same.filter(function (k) { return (k.dz || []).length || inTree[k.n]; });
      var inDz = same.filter(function (k) { return inTree[k.n] || tgtSameDz(k.dz, d) || tgtNamedIn(k.n, a); });
      var step = !nSame ? (late.length ? 'rival' : 'first') : inDz.length || !withDz.length ? 'follow' : 'proven';
      var crowd = 0;
      for (var i = 0; i < TGT_NEW.crowd.length; i++) if (nRivals <= TGT_NEW.crowd[i][0]) { crowd = TGT_NEW.crowd[i][1]; break; }
      // the type part: any approved medicine on the gene, whichever way it acts
      var kinds = appr.map(tgtApKind).filter(Boolean), stem = appr.some(function (k) { return !k.t; });
      var typeStep = !appr.length ? 'none' : !kind || !kinds.length ? 'unclear' : kinds.some(function (x) { return TGT_KIND[kind][1].indexOf(x) >= 0; }) ? 'same' : 'other';
      var c = { t: t, step: step, prec: TGT_NEW.precedent[step], crowd: crowd, type: TGT_NEW.type[typeStep], typeStep: typeStep, nSame: nSame, nOther: nOther, late: late, nRivals: nRivals,
        same: same, inDz: inDz, unknownDz: !inDz.length && !withDz.length, stem: stem && typeStep !== 'none' };
      c.score = c.prec + c.crowd + c.type;
      if (!best || c.prec > best.prec || (c.prec === best.prec && (c.crowd > best.crowd || (c.crowd === best.crowd && c.type > best.type)))) best = c;
    });
    var b = best, g = b.t.s;
    var act = b.t.role === 'antigen' ? 'act on' : ({ block: 'block', lower: 'lower', activate: 'activate', replace: 'replace', kill: 'aim at' })[b.t.act] || 'act on';
    var acts = act.replace(/^(\w+)/, function (v) { return v + 's'; });
    var names = function (list) { return list.length ? ' (' + list.slice(0, 2).map(function (k) { return k.n; }).join(', ') + (list.length > 2 ? ' and others' : '') + ')' : ''; };
    var why = [];
    if (genes.length > 1) why.push('Scored on ' + g + ', the newest of its ' + genes.length + ' targets.');
    if (b.step === 'first') why.push('No approved medicine ' + acts + ' ' + g + (b.nOther ? ' (' + tgtCount(b.nOther, 'approved one acts', 'approved ones act') + ' on it the other way)' : '') + ', and no other drug doing so has reached Phase 3.');
    else if (b.step === 'rival') why.push('No approved medicine ' + acts + ' ' + g + ' yet, but ' + b.late[0] + (b.late.length > 1 ? ' and ' + (b.late.length - 1) + ' more have' : ' has') + ' reached Phase 3.');
    else if (b.step === 'proven') why.push(tgtCap(tgtCount(b.nSame, 'approved medicine already ' + acts, 'approved medicines already ' + act)) + ' ' + g + names(b.same) + ', but not in this disease as far as the record shows.');
    else if (b.unknownDz) why.push(tgtCap(tgtCount(b.nSame, 'approved medicine already ' + acts, 'approved medicines already ' + act)) + ' ' + g + '; their diseases are not on file, so it counts as a follow-on.');
    else why.push(tgtCap(tgtCount(b.nSame, 'approved medicine already ' + acts, 'approved medicines already ' + act)) + ' ' + g + ' in the same or a related disease' + names(b.inDz) + '.');
    why.push(b.nRivals ? tgtCap(tgtCount(b.nRivals, 'other drug in trials does', 'other drugs in trials do')) + ' the same.' : 'No other drug in trials does the same.');
    if (b.typeStep === 'other') why.push('None of the approved ones is ' + (/^[aeio]/.test(TGT_KIND[kind][0]) ? 'an ' : 'a ') + TGT_KIND[kind][0] + '.');
    else if (b.typeStep === 'same' && !b.nSame) why.push('An approved medicine of the same type acts on it the other way.');
    else if (b.typeStep === 'unclear') why.push(kind ? 'The type of the approved ones is not on file.' : 'The drug\'s own type is not one of the broad types.');
    var lvl = tgtLevel(d.genetics);
    if (lvl !== 'na') why.push('Human genetics: ' + TGT_LEVEL[lvl].toLowerCase() + '.');
    return { score: b.score, step: b.step, label: TGT_NEW_LABEL[b.step], gene: g, parts: [b.prec, b.crowd, b.type], mech: mech, why: why.join(' '), stem: b.stem };
  }
  function tgtRows() {
    var dueTo = {};
    (TGT.due || []).forEach(function (e) { (e.to || []).forEach(function (id) { (dueTo[id] = dueTo[id] || []).push(e); }); });   // already in date order
    var vals = {};                                               // one valuation per company: the odds shown are the model's, edits included
    return TGT.drugs.map(function (d) {
      var c = byTicker[d.ticker], a = c ? (c.assets || []).filter(function (x) { return x.id === d.asset; })[0] : null;
      if (!c || !a) return null;
      var val = vals[c.ticker] || (vals[c.ticker] = valuationOf(c)), v = val.byId[a.id];
      var genes = (d.targets || []).filter(function (t) { return t.role === 'driver' || t.role === 'antigen'; });
      var tracked = {}, outside = [], known = [], nOut = 0, nKnown = 0, seenOut = {};
      genes.forEach(function (t) {
        var T = TGT.targets[t.s];
        if (!T) return;
        (T.tracked || []).forEach(function (id) { if (id !== d.id) tracked[id] = t.s; });
        var own = 0;                                             // the company's own drug under another name is not one of the others
        (T.outside || []).forEach(function (o) {
          var k = o.name + '|' + o.nct;
          if (o.ticker && o.ticker === d.ticker) { own++; return; }
          if (!seenOut[k]) { seenOut[k] = 1; outside.push({ o: o, fits: tgtFits(t, o.k), addr: o.k === 'a' }); }
        });
        (T.known || []).forEach(function (k) { known.push({ k: k, fits: t.role === 'antigen' || tgtFits(t, k.k) }); });
        nOut += Math.max(0, (T.nOutside || 0) - own); nKnown += T.nKnown || 0;
      });
      // the nearest result elsewhere that tells something about this drug: in its own disease, or on a gene of its own that no approved medicine acts on
      var telling = (dueTo[d.id] || []).filter(function (e) { return tgtTelling(e, d.id); });
      var next = telling.filter(function (e) { return !e.past; })[0] || telling[0] || null;      // one still to come before one whose date has passed
      var lvl = tgtLevel(d.genetics);
      return { d: d, c: c, a: a, lvl: lvl, genes: genes, tracked: Object.keys(tracked), outside: outside, known: known, nOut: nOut, nKnown: nKnown, next: next, odds: v && isNum(v.loa) ? v.loa * 100 : null, nw: tgtNewness(d, a),
        support: lvl === 'strong' || lvl === 'supported' || lvl === 'tumour', unproven: !(d.approved && d.approved.n), stage: a.stage === 'Phase 3' || a.stage === 'Filed' ? 'late' : a.stage === 'Phase 2' ? 'mid' : 'early',
        hay: [a.drug, a.codes, c.name, c.ticker, d.disease, a.indication].concat((d.targets || []).map(function (t) { return t.s; })).join(' ').toLowerCase() };
    }).filter(Boolean).sort(function (x, y) {
      return TGT_RANK[y.lvl] - TGT_RANK[x.lvl] || (y.unproven - x.unproven) || (y.d.genetics.score || 0) - (x.d.genetics.score || 0) || (x.a.drug < y.a.drug ? -1 : 1);
    }).map(function (r, i) { r.gi = i; return r; });
  }
  // The other two orders of the list: by Newness, a drug not ranked last; or drugs with genetic support first and by Newness within them.
  // Ties keep the genetics order.
  function tgtOrder(list) {
    if (tgtState.order === 'genetics') return list;
    var sc = function (r) { return r.nw.score == null ? -1 : r.nw.score; };
    return list.slice().sort(function (x, y) { return (tgtState.order === 'newsup' ? y.support - x.support : 0) || sc(y) - sc(x) || x.gi - y.gi; });
  }
  function tgtNewCell(nw) {
    if (nw.score == null) return [h('div', { class: 'l1 muted', text: 'Not ranked' }), h('div', { class: 'l2', text: 'No human gene target on file' })];
    var parts = 'Precedent ' + nw.parts[0] + ' of 60 · crowding ' + nw.parts[1] + ' of 20 · type ' + nw.parts[2] + ' of 20';
    return [h('div', { class: 'tgt-new-head', title: parts }, h('span', { class: 'num mech-score', text: String(nw.score) }),
        h('span', { class: 'num tgt-new-parts', 'aria-label': parts, text: nw.parts.join('+') }), h('span', { class: 'tag ' + TGT_NEW_TAG[nw.step], text: nw.label })),
      h('div', { class: 'l2', text: nw.why }),
      nw.mech ? h('div', { class: 'l2 tgt-new-mech', text: 'Research model: ' + (MECH_KIND[nw.mech.kind] || nw.mech.kind) + ', novelty ' + nw.mech.scores.novelty + ' of 5' }) : null];
  }
  function viewTargets() {
    var rows = tgtRows(), leads = TGT.leads || [], due = TGT.due || [], root = h('div');
    var n = { all: rows.length, support: 0, inherited: 0, unproven: 0, shared: 0 }, ln = { unproven: 0, mine: 0 };
    rows.forEach(function (r) { if (r.support) n.support++; if (r.lvl === 'strong' || r.lvl === 'supported') n.inherited++; if (r.support && r.unproven) n.unproven++; if (r.tracked.length || r.nOut) n.shared++; });
    leads.forEach(function (l) { if (!l.approved) ln.unproven++; if (l.ticker) ln.mine++; });
    var dn = { key: 0, same: 0, unproven: 0, all: 0, ahead: 0, wAhead: 0, wPast: 0 }, whenPast = tgtState.when === 'past';
    var dueIn = function (e) { return tgtState.show === 'key' ? tgtTelling(e) : tgtState.show === 'same' ? (e.same || []).length > 0 : tgtState.show === 'unproven' ? (e.unp || []).length > 0 : true; };
    due.forEach(function (e) {
      var tell = tgtTelling(e);
      if (tell && !e.past) dn.ahead++;                       // the number on the list's own button: telling results still to come
      if (dueIn(e)) { if (e.past) dn.wPast++; else dn.wAhead++; }
      if (!!e.past !== whenPast) return;
      dn.all++; if ((e.same || []).length) dn.same++; if ((e.unp || []).length) dn.unproven++; if (tell) dn.key++;
    });
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', { text: 'New mechanisms' }),
      h('span', { class: 'sub', text: rows.length + ' unapproved drugs checked against human genetics · ' + n.inherited + ' with inherited support, ' + (n.support - n.inherited) + ' more on a known cancer gene · Open Targets' + (has(TGT.openTargets) ? ' ' + TGT.openTargets : '') + ', read ' + fmtDate(TGT.asOf) })));
    var nav = mechNav('targets');
    if (nav) root.appendChild(nav);
    root.appendChild(h('div', { class: 'prose' },
      h('p', null, 'For each unapproved drug on the tracker: the gene whose product it acts on, what human genetics says about that gene in the drug\'s own disease, whether a medicine on the same gene is already approved, and which other drugs act on it. ' +
        'A published analysis of past drug programmes found that mechanisms with genetic support were 2.6 times as likely to reach approval as those without (',
        h('a', { href: TGT_PAPER, target: '_blank', rel: 'noopener noreferrer', text: 'Minikel and others, Nature, 2024' }), ').'),
      h('p', null, 'Strong and Supported mean that population studies or rare-disease genetics tie the gene to this disease or to one of its forms. Tumour genetics means the gene is a known cancer gene in the drug\'s own tumour, which for a cancer drug is the evidence that counts. Broader disease only means the tie is to the next wider disease. ' +
        'None found does not count against a drug by itself: many approved medicines have none. The check does not say whether the drug pushes the gene in the helpful direction, and it does not count support for a partner in the same pathway. ' +
        'The other two lists look outside the tracker: trial results due at other companies on a gene a tracked drug shares, and drugs at other companies that pass the same genetics check. Nothing here feeds a valuation. ',
        h('a', { href: '#/method', text: 'How it is worked out' }), ' is on the Method tab.')));
    var mode = tgtState.list;
    var again = function () { rerender(viewTargets); };
    var segOf = function (label, key, options) {
      var seg = h('div', { class: 'seg', role: 'group', 'aria-label': label });
      options.forEach(function (o) {
        seg.appendChild(h('button', { type: 'button', 'data-fk': 'tgt-' + key + ':' + o[0], 'aria-pressed': String(tgtState[key] === o[0]), text: o[1],
          onclick: function () { if (key === 'list' && tgtState.list !== o[0]) { tgtState.show = o[0] === 'due' ? 'key' : 'all'; tgtState.stage = 'all'; tgtState.when = 'ahead'; } tgtState[key] = o[0]; tgtState.all = false; again(); } }));
      });
      return h('span', null, h('span', { class: 'ctl-label', text: label }), seg);
    };
    var find = h('input', { class: 'reg-find', type: 'search', value: tgtState.find, placeholder: 'Drug, company, gene or disease', 'aria-label': 'Find in the list', 'data-fk': 'tgt-find' });
    find.addEventListener('input', function () {
      var v = find.value;
      clearTimeout(tgtState.timer);
      tgtState.timer = setTimeout(function () {
        tgtState.find = v; tgtState.all = false;
        if (location.hash.indexOf('#/mechanisms/targets') !== 0) return;   // the reader has gone to another view since typing: do not draw this one over it
        again();
        var el = view.querySelector('[data-fk="tgt-find"]');   // the box is rebuilt: put the caret back at the end of what was typed
        if (el && document.activeElement === el) { try { el.setSelectionRange(v.length, v.length); } catch (e) { /* a field without a caret */ } }
      }, 180);
    });
    root.appendChild(h('div', { class: 'bar mech-bar' },
      segOf('List', 'list', [['tracked', 'Drugs on the tracker (' + n.all + ')'], ['due', 'Results due elsewhere (' + dn.ahead + ')'], ['leads', 'At other companies (' + leads.length + ')']]),
      mode === 'leads' ? segOf('Show', 'show', [['all', 'All'], ['unproven', 'No approved medicine on the target (' + ln.unproven + ')']].concat(ln.mine ? [['mine', 'At a company here (' + ln.mine + ')']] : []))
        : mode === 'due' ? segOf('Show', 'show', [['key', 'Most telling (' + dn.key + ')'], ['same', 'Same disease (' + dn.same + ')'], ['unproven', 'Unproven target (' + dn.unproven + ')'], ['all', 'Every shared target (' + dn.all + ')']])
        : segOf('Show', 'show', [['all', 'All'], ['support', 'Genetic support (' + n.support + ')'], ['unproven', 'Support, no approved medicine (' + n.unproven + ')'], ['shared', 'Shared target (' + n.shared + ')']]),
      mode === 'due' ? segOf('When', 'when', [['ahead', 'Still to come (' + dn.wAhead + ')'], ['past', 'Date passed (' + dn.wPast + ')']]) : null,
      mode === 'due' ? segOf('Stage', 'stage', [['all', 'All'], ['mid', 'Phase 2'], ['late', 'Phase 3']])
        : segOf('Stage', 'stage', [['all', 'All'], ['early', 'Phase 1'], ['mid', 'Phase 2'], ['late', mode === 'leads' ? 'Phase 3' : 'Phase 3 or filed']]),
      mode === 'tracked' ? segOf('Order', 'order', Object.keys(TGT_ORDER).map(function (k) { return [k, TGT_ORDER[k]]; })) : null,
      h('span', null, find)));
    if (mode === 'tracked' && tgtState.order !== 'genetics') root.appendChild(h('p', { class: 'note', text: 'Newness, 0 to 100, is worked out from the facts on file: whether an approved medicine already acts on the target the same way (up to 60), how many other drugs in trials do (up to 20), and whether a medicine of the same type is approved on it (up to 20). ' +
      (tgtState.order === 'newsup' ? 'Drugs with genetic support (strong, supported or tumour genetics) come first. ' : '') + 'A new target is not always new biology. Most of the drugs at 100 replace a missing gene or enzyme in a single-gene disease, which makes them first on their gene almost by construction; drugs level on the score keep the genetic-support order. The research model\'s own view, where it has one, is shown beside the score and is not part of it.' }));
    if (mode === 'due') root.appendChild(h('p', { class: 'note', text: 'Most telling: no approved medicine acts on the shared target the same way, or the trial is in a tracked drug\'s own disease and the target has fewer than ' + TGT_CROWDED + ' approved medicines. A row is one trial: a drug\'s nearest, and any later one that is the first in a tracked drug\'s disease.' +
      (whenPast ? ' Date passed: the trial\'s primary completion date fell in the last six months and the registry still lists it as active, so its result may be awaited or may already have been announced. Check before relying on a row.' : '') }));
    var q = tgtState.find.trim().toLowerCase();
    var trial = function (nct) { return has(nct) ? h('a', { href: 'https://clinicaltrials.gov/study/' + encodeURIComponent(nct), target: '_blank', rel: 'noopener noreferrer', text: nct }) : null; };
    var tickOf = function (t) { return t && byTicker[t] ? h('a', { class: 'tick', href: '#/company/' + encodeURIComponent(t), text: t }) : null; };
    var approvedCell = function (nAppr, names) {
      return nAppr ? [h('div', { class: 'l1', text: nAppr === 1 ? '1 approved medicine' : nAppr + ' approved medicines' }), h('div', { class: 'l2', title: (names || []).join(', '), text: clip((names || []).join(', '), 60) })]
        : [h('div', { class: 'l1', text: 'None' }), h('div', { class: 'l2', text: 'No approved medicine acts on it' })];
    };
    var moreOf = function (shown) {
      return shown.length > TGT_LIMIT ? h('p', null, h('button', { type: 'button', class: 'linkish', 'data-fk': 'tgt-more', text: tgtState.all ? 'Show the first ' + TGT_LIMIT : 'Show all ' + shown.length, onclick: function () { tgtState.all = !tgtState.all; again(); } })) : null;
    };
    var tableOf = function (shown, heads, tb, cls) {
      if (!shown.length) { root.appendChild(h('p', { class: 'empty', text: 'Nothing on the list matches.' })); return; }
      root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' + (cls ? ' ' + cls : '') }, h('thead', null, h('tr', null, heads.map(function (x) { return h('th', null, tipSpan(x[0], x[1])); }))), tb)));
      var more = moreOf(shown);
      if (more) root.appendChild(more);
    };
    var tb = h('tbody'), shown;

    // In a Newness order the Newness column comes straight after Drug, so that on a phone the score shows without scrolling sideways.
    var newFirst = tgtState.order !== 'genetics';
    var placeNew = function (cells) { if (newFirst) cells.splice(1, 0, cells.splice(3, 1)[0]); return cells; };
    if (mode === 'tracked') {
      shown = tgtOrder(rows).filter(function (r) {
        if (tgtState.show === 'support' && !r.support) return false;
        if (tgtState.show === 'unproven' && !(r.support && r.unproven)) return false;
        if (tgtState.show === 'shared' && !(r.tracked.length || r.nOut)) return false;
        if (tgtState.stage !== 'all' && r.stage !== tgtState.stage) return false;
        return !q || r.hay.indexOf(q) >= 0;
      });
      (tgtState.all ? shown : shown.slice(0, TGT_LIMIT)).forEach(function (r) {
        var d = r.d, a = r.a, g = d.genetics, T0 = r.genes.length ? TGT.targets[r.genes[0].s] : null;
        var acts = {};
        (d.targets || []).forEach(function (t) { if (t.role === 'effector' || t.role === 'shuttle') return; var k = TGT_ACT[t.act] || 'Acts on'; (acts[k] = acts[k] || []).push(t.s); });
        var what = Object.keys(acts).map(function (k) { return k + ' ' + acts[k].join(', '); }).join('; ');
        var others = [];
        if (r.tracked.length) others.push(r.tracked.length + ' on the tracker');
        if (r.nOut) others.push(r.nOut + ' in company trials');
        if (r.nKnown) others.push(r.nKnown + ' more on record');
        var open = !!tgtState.open[d.id];
        tb.appendChild(h('tr', { class: 'tgt-row' + (open ? ' open' : '') }, placeNew([
          h('td', { class: 'lead' },
            h('div', { class: 'l1' }, h('a', { href: '#/company/' + encodeURIComponent(d.ticker) + '/' + encodeURIComponent(d.asset), text: a.drug })),
            h('div', { class: 'l2' }, clip(r.c.name, 40), ' ', tickOf(d.ticker)),
            h('div', { class: 'l2', title: a.indication, text: clip(d.disease, 70) })),
          h('td', null,
            h('div', { class: 'l1', text: what || 'No single gene' }),
            T0 ? h('div', { class: 'l2', text: clip(T0.name, 60) }) : null,
            d.conf === 'low' && (d.targets || []).length ? h('div', { class: 'l2', text: 'The assignment is uncertain' }) : null,
            has(d.note) ? h('div', { class: 'l2', title: d.note, text: clip(d.note, 70) }) : null),
          h('td', null, tgtGenetics(g, T0),
            (d.geneticsAlso || []).filter(function (x) { return TGT_RANK[x.level] >= 3; }).map(function (x) { return h('div', { class: 'l2', text: 'Also ' + x.gene + ': ' + TGT_LEVEL[x.level].toLowerCase() }); })),
          h('td', { class: 'tgt-new' }, tgtNewCell(r.nw)),
          h('td', null, r.genes.length ? approvedCell(d.approved ? d.approved.n : 0, d.approved ? d.approved.names : []) : h('span', { class: 'muted', text: '–' })),
          h('td', null, others.length ? [h('div', { class: 'l1', text: others.join(' · ') }),
            h('button', { type: 'button', class: 'linkish', 'data-fk': 'tgt-open:' + d.id, 'aria-expanded': String(open), text: open ? 'Hide them' : 'Show them', onclick: function () { tgtState.open[d.id] = !open; again(); } })]
            : h('span', { class: 'muted', text: r.genes.length ? 'None found' : '–' })),
          h('td', null, r.next ? [h('div', { class: 'l1', text: tgtMonth(r.next.pcd) + (r.next.past ? ', date passed' : '') }), h('div', { class: 'l2', title: r.next.sponsor, text: clip(r.next.name + ', ' + r.next.sponsor, 44) }),
            h('div', { class: 'l2', text: (r.next.same || []).indexOf(d.id) >= 0 ? 'In the same disease' : 'On a target with no approved medicine' })] : h('span', { class: 'muted', text: '–' })),
          h('td', null, h('div', null, stageChip(a.stage)), isNum(r.odds) ? h('div', { class: 'l2', text: 'Odds of approval in the model: ' + fmtPct(r.odds) }) : null)])));
        if (open) {
          var lines = [];
          r.tracked.forEach(function (id) {
            var x = tgtAsset(id);
            if (x) lines.push(h('li', null, h('a', { href: x.href, text: x.a.drug }), ' · ' + x.c.name + ' (' + x.c.ticker + '), on the tracker · ' + x.a.stage));
          });
          r.outside.forEach(function (x) {
            var o = x.o;
            lines.push(h('li', null, o.name + ' · ' + o.sponsor + (o.ticker ? ' (' + o.ticker + ')' : '') + ' · ' + o.phaseLabel + ((o.conds || []).length ? ' · ' + clip(o.conds.join('; '), 60) : '') +
              (o.next ? ' · next main result due ' + tgtMonth(o.next) : '') + (x.fits ? '' : x.addr ? ' · uses the target only as an address' : ' · acts on it the other way') + (TGT_HOW[o.how] ? ' · ' + TGT_HOW[o.how] : '') + ' · ', trial(o.nct)));
          });
          r.known.forEach(function (x) {
            var k = x.k;
            lines.push(h('li', null, k.name + ' · ' + k.stage + ((k.dz || []).length ? ' · ' + clip(k.dz.join('; '), 60) : '') + (x.fits ? '' : ' · acts on it the other way') + (k.many ? ' · acts on several targets' : '') + ' · on record at Open Targets'));
          });
          var note = r.nOut > r.outside.length || r.nKnown > r.known.length ? h('p', { class: 'l2', text: 'The first ' + r.outside.length + ' of ' + r.nOut + ' in company trials and ' + r.known.length + ' of ' + r.nKnown + ' on record are shown, furthest along first.' }) : null;
          tb.appendChild(h('tr', { class: 'mech-how' }, h('td', { colspan: '8' }, h('ul', { class: 'list' }, lines), note)));
        }
      });
      tableOf(shown, placeNew([
        ['Drug', 'The drug, its company and the disease the check was run for: the lead use in the tracker\'s record.'],
        ['Target', 'The gene whose product the drug acts on, and how. Assigned from the tracker\'s record by two independent passes that were then compared; the gene name is the standard symbol.'],
        ['Human genetics', 'Open Targets\' direct evidence that the gene is tied to this disease or one of its forms, from population studies (GWAS), rare-variant studies and rare-disease genetics (ClinVar, Orphanet and others). Strong: 0.6 or more on its scale of 0 to 1. Supported: 0.3 or more. Tumour genetics: short of that, but a known cancer gene in this tumour (Cancer Gene Census, IntOGen), 0.3 or more. Broader disease only: 0.3 or more on the next wider disease. Weak: under 0.3.'],
        ['Newness', 'How new the drug\'s target is, 0 to 100, from facts on file only. Precedent, up to 60: 60 if no approved medicine acts on the target the same way and no other drug doing so has reached Phase 3; 45 if one has reached Phase 3 or been filed; 20 if approved medicines act on it the same way but not in this disease as far as the record shows; 0 if they do in this disease. Crowding, up to 20: other drugs in trials acting on it the same way, each counted once (none 20, one 14, two or three 8, four to six 3, more 0). Type, up to 20: 20 if no approved medicine acts on the target, 12 if none of the approved ones is of this drug\'s type, 0 if one is. A drug acting on several genes is scored on the newest. The three small numbers beside the score are the three parts. The research model\'s label and novelty judgment are shown beside it and are not part of it.'],
        ['Approved on the target', 'Approved medicines that act on the same gene in the same direction, in any disease, as Open Targets records them. None means the target itself is still unproven in people.'],
        ['Others on the target', 'Other drugs on the same gene: on the tracker; in active company trials on ClinicalTrials.gov, where the trial record or Open Targets says what the drug acts on; and others on record at Open Targets at Phase 2 or later. The list is not complete.'],
        ['Next result elsewhere', 'The nearest primary completion date of a Phase 2 or later trial of another company\'s drug that acts on the same gene the same way, where the result tells something about this drug: the trial is in the same disease, or no approved medicine acts on the gene. The date is the sponsor\'s own, as last given to the registry.'],
        ['Stage', 'The drug\'s stage and its odds of approval in the tracker\'s model. The genetics check does not change those odds.']]), tb, 'tgt-grid');
    } else if (mode === 'due') {
      var dueRows = due.map(function (e) {
        var same = {}, unp = {}, mine = [];
        (e.same || []).forEach(function (id) { same[id] = 1; });
        (e.unp || []).forEach(function (id) { unp[id] = 1; });
        (e.to || []).forEach(function (id) { var x = tgtAsset(id); if (x) mine.push({ x: x, same: !!same[id], unp: !!unp[id] }); });
        mine.sort(function (p1, p2) { return (p2.same - p1.same) || (p2.unp - p1.unp); });
        var seenDrug = {};                                         // one line for a drug tracked in several uses: the use that matches comes first
        mine = mine.filter(function (m) { var k = m.x.c.ticker + '|' + m.x.a.drug; if (seenDrug[k]) return false; seenDrug[k] = 1; return true; });
        return { e: e, mine: mine, telling: tgtTelling(e), nSame: (e.same || []).length, nUnp: (e.unp || []).length,
          hay: [e.name, e.sponsor, e.ticker || '', (e.genes || []).join(' '), (e.conds || []).join(' ')].concat(mine.map(function (m) { return m.x.a.drug + ' ' + m.x.c.ticker + ' ' + m.x.c.name; })).join(' ').toLowerCase() };
      });
      shown = dueRows.filter(function (r) {
        if (!!r.e.past !== whenPast) return false;
        if (tgtState.show === 'key' && !r.telling) return false;
        if (tgtState.show === 'same' && !r.nSame) return false;
        if (tgtState.show === 'unproven' && !r.nUnp) return false;
        if (tgtState.stage === 'late' && !r.e.late) return false;
        if (tgtState.stage === 'mid' && r.e.late) return false;
        return !q || r.hay.indexOf(q) >= 0;
      });
      (tgtState.all ? shown : shown.slice(0, TGT_LIMIT)).forEach(function (r) {
        var e = r.e, genes = e.genes || [];
        tb.appendChild(h('tr', { class: 'tgt-row' },
          h('td', null, h('div', { class: 'l1 num', text: tgtMonth(e.pcd) }), e.past ? h('div', { class: 'l2', title: 'The trial\'s primary completion date has passed and the registry still lists it as active. Its result may already have been announced: check.', text: 'Date passed' }) : null),
          h('td', { class: 'lead' }, h('div', { class: 'l1', text: e.name }), h('div', { class: 'l2', title: e.sponsor }, clip(e.sponsor, 40), e.ticker ? ' ' : null, tickOf(e.ticker)),
            (e.conds || []).length ? h('div', { class: 'l2', text: clip(e.conds.join('; '), 80) }) : null),
          h('td', null, h('div', { class: 'l1', text: genes.join(', ') }),
            r.mine.length && r.mine.every(function (m) { return m.unp; }) ? h('div', { class: 'l2', text: 'No approved medicine acts on it this way' }) : null,
            e.how === 'described' ? h('div', { class: 'l2', text: 'Read from the trial record\'s description of the drug' }) : null),
          h('td', null, h('div', null, stageChip(e.phaseLabel)), h('div', { class: 'l2' }, trial(e.nct))),
          h('td', null, r.mine.slice(0, 6).map(function (m) {
            return h('div', { class: 'l2' }, h('a', { href: m.x.href, title: m.x.a.drug, text: clip(m.x.a.drug, 34) }), ' · ' + m.x.c.ticker + ' · ' + m.x.a.stage, m.same ? [' ', h('span', { class: 'tag v-best', text: 'same disease' })] : null,
              m.unp ? [' ', h('span', { class: 'tag v-diff', text: 'unproven target' })] : null);
          }), r.mine.length > 6 ? h('div', { class: 'l2', text: 'and ' + (r.mine.length - 6) + ' more' }) : null)));
      });
      tableOf(shown, [
        ['Due', 'The primary completion date of the trial, as its sponsor last gave it to the registry: when the last participant\'s main measurement is due. Results usually follow within months. Sponsors move these dates. A date in the last six months is kept while the registry still lists the trial as active: its result may be awaited, or may already have been announced.'],
        ['Drug elsewhere', 'A drug that is not on the tracker, its sponsor and the conditions of the trial. A ticker marks a sponsor that is on the tracker with other drugs.'],
        ['Shared target', 'The gene this drug and the tracked drugs both act on, the same way as far as the records say. Where no approved medicine acts on the gene that way, the result is also a test of the target itself.'],
        ['Trial', 'The phase of the trial whose date this is, and its registry record.'],
        ['Reads through to', 'The unapproved drugs on the tracker that act on the same gene the same way. Same disease marks a tracked drug whose disease is the trial\'s condition, a form of it or the disease it is a form of; the condition is matched by name. Unproven target marks one for which no approved medicine acts on the gene that way, as far as Open Targets records.']], tb);
    } else {
      var lrows = leads.map(function (l) { return { l: l, stage: l.phase >= 2.5 ? 'late' : l.phase >= 2 ? 'mid' : 'early', hay: [l.name, l.sponsor, l.ticker || '', l.said || '', l.gene, l.cond, l.disease].join(' ').toLowerCase() }; });
      shown = lrows.filter(function (r) {
        if (tgtState.show === 'unproven' && r.l.approved) return false;
        if (tgtState.show === 'mine' && !r.l.ticker) return false;
        if (tgtState.stage !== 'all' && r.stage !== tgtState.stage) return false;
        return !q || r.hay.indexOf(q) >= 0;
      });
      (tgtState.all ? shown : shown.slice(0, TGT_LIMIT)).forEach(function (r) {
        var l = r.l, T = TGT.targets[l.gene];
        tb.appendChild(h('tr', { class: 'tgt-row' },
          h('td', { class: 'lead' }, h('div', { class: 'l1', text: l.name }), h('div', { class: 'l2', title: l.sponsor }, clip(l.sponsor, 40), l.ticker ? ' ' : null, tickOf(l.ticker)), h('div', { class: 'l2', text: clip(l.cond, 70) })),
          h('td', null, h('div', { class: 'l1', text: l.gene }), h('div', { class: 'l2', text: has(l.said) ? 'The trial record says: ' + clip(l.said, 44) : l.how === 'hand' ? 'Tied to the gene by hand' : 'From Open Targets\' record of the drug' }),
            T && (T.tracked || []).length ? h('div', { class: 'l2', text: (T.tracked.length === 1 ? '1 drug' : T.tracked.length + ' drugs') + ' on the tracker on this gene' }) : null),
          h('td', null, tgtGenetics({ level: l.level, gene: l.gene, on: l.on, src: l.src, where: String(l.on).toLowerCase() === String(l.disease).toLowerCase() ? 'same' : 'subtype' }, null),
            l.approx ? h('div', { class: 'l2', text: 'Condition matched loosely to: ' + clip(l.disease, 40) }) : null),
          h('td', null, approvedCell(l.approved, l.approvedNames)),
          h('td', null, h('div', null, stageChip(l.phaseLabel)), l.next ? h('div', { class: 'l2', text: 'Next main result due ' + tgtMonth(l.next) }) : null, h('div', { class: 'l2' }, trial(l.nct)))));
      });
      tableOf(shown, [
        ['Drug', 'The name the sponsor registered, the sponsor and the condition of the trial the check was run for. A ticker marks a sponsor on the tracker. Drugs that use their target only as an address (cell therapies, antibody-drug conjugates, radioligands, T-cell engagers, vaccines) are left out.'],
        ['Target', 'The gene, from the target the trial record states, from Open Targets\' record of the drug, or from a short hand-kept list of well-known drugs.'],
        ['Human genetics', 'Listed only where the gene has strong or supported genetic evidence in the trial\'s own condition or one of its forms. The condition is matched to a disease by name, so a loose match is marked.'],
        ['Approved on the target', 'Approved medicines that act on the same gene in the same direction, in any disease. None means the target is still unproven in people: these rows come first.'],
        ['Stage', 'The furthest phase among the drug\'s active trials, the nearest primary completion date of a Phase 2 or later trial, and a trial record.']], tb);
    }
    root.appendChild(h('p', { class: 'note', text: 'A reason to look, not a finding. Known gaps: the gene and the disease of each tracked drug were assigned by hand and can be wrong; the genetics is taken at the level of one gene and one disease, so a drug on a partner of a genetically supported gene shows none; ' +
      'the lists of other drugs on a target are incomplete, because most trial records do not say what the drug acts on and Open Targets\' record of mechanisms lags new drugs; dates are sponsors\' own estimates. ' +
      (has(TGT.registry) ? 'ClinicalTrials.gov read on ' + fmtDate(TGT.registry) + '. ' : '') + 'Research for discussion, not investment advice.' }));
    mount(root, 'mechanisms');
  }


  // ---------- daily changes: what moved the model values, day by day ----------
  // Written by scripts/rnpv-log.mjs (data/src/rnpv-log.json -> data/changes.js): the daily session edits the research files, the script values every company before and after with this same engine.
  // One table row per company that moved. The Daily changes tab passes the log's own rows; the All changes tab passes the same rows
  // added up over every logged day (allChanges), where a reason is one dated line for each day (`reasons`) and not a single sentence (`why`).
  function chgSgn(x, f) { return (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x)); }
  function chgTone(x) { return x > 0 ? 'color:var(--pos)' : x < 0 ? 'color:var(--neg)' : ''; }
  function chgLinks(src) { return (src || []).map(function (s, i) { return h('span', null, i ? ' · ' : '', h('a', { href: s.url, target: '_blank', rel: 'noreferrer', text: clip(s.title || s.url.replace(/^https?:\/\//, ''), 48) })); }); }
  function chgReasons(x, cls) {
    if (x.reasons) return x.reasons.map(function (r) { return h('div', { class: cls }, h('span', { class: 'muted', text: fmtDate(r.date) + ': ' }), r.text); });
    return has(x.why) ? [h('div', { class: cls, text: x.why })] : [];
  }
  function changeRow(c, nLinks) {
    var co = byTicker[c.ticker];
    var drugs = c.assets.filter(function (a) { return Math.abs(a.deltaM) >= 0.5 || (a.inputs && a.inputs.length) || (a.reasons && a.reasons.length); });
    var why = chgReasons(c, null);
    var all = (c.sources || []).concat([].concat.apply([], c.assets.map(function (a) { return a.sources || []; })));
    return h('tr', null,
      h('td', { class: 'lead' }, h('div', { class: 'l1' }, co ? h('a', { href: '#/company/' + encodeURIComponent(c.ticker), text: c.name }) : c.name), h('div', { class: 'l2' }, h('span', { class: 'tick', text: c.ticker })),
        has(c.when) ? h('div', { class: 'l2', text: c.when }) : null),
      h('td', { class: 'r num' }, h('div', { text: fmtPrice(c.perShareOld) + ' → ' + fmtPrice(c.perShareNew) }), h('div', { class: 'l2', style: chgTone(c.deltaPerShare), text: chgSgn(c.deltaPerShare, function (v) { return '$' + v.toFixed(2); }) + (isNum(c.deltaPct) ? ' (' + chgSgn(c.deltaPct, function (v) { return v.toFixed(1) + '%'; }) + ')' : '') })),
      h('td', { class: 'text' },
        drugs.map(function (a) {
          return h('div', { class: 'watch-line' },
            h('div', null, h('b', { text: a.drug }), a.indication ? h('span', { class: 'soft', text: ' · ' + clip(a.indication, 44) }) : null, ' ',
              h('span', { class: 'num', text: (isNum(a.rNPVOldM) ? fmtM(a.rNPVOldM) : 'new') + ' → ' + (isNum(a.rNPVNewM) ? fmtM(a.rNPVNewM) : 'removed') }), ' ',
              h('span', { class: 'num', style: chgTone(a.deltaM), text: chgSgn(a.deltaM, function (v) { return fmtM(v); }) })),
            (a.inputs || []).length ? h('div', { class: 'l2', text: a.inputs.map(function (i) { return i.field + ': ' + (i.old == null ? '–' : i.old) + ' → ' + (i.new == null ? '–' : i.new); }).join(' · ') }) : null,
            chgReasons(a, 'l2'));
        }),
        isNum(c.balanceSheetDeltaM) && Math.abs(c.balanceSheetDeltaM) >= 0.5 ? h('div', { class: 'l2', text: 'Balance sheet and other assets: ' + chgSgn(c.balanceSheetDeltaM, function (v) { return fmtM(v); }) + (c.sharesChanged ? '; share count changed' : '') }) : (c.sharesChanged ? h('div', { class: 'l2', text: 'Share count changed' }) : null)),
      h('td', { class: 'text' }, why.length ? why : h('div', { class: 'l2', text: 'No reason recorded' }),
        all.length ? h('div', { class: 'l2' }, chgLinks(all.slice(0, nLinks))) : h('div', { class: 'l2', text: 'No source recorded' })));
  }
  function changesTable(rows, nLinks) {
    var tb = h('tbody');
    rows.forEach(function (c) { tb.appendChild(changeRow(c, nLinks)); });
    return h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
      h('thead', null, h('tr', null, h('th', { text: 'Company' }), h('th', { class: 'r', text: 'Value per share' }), h('th', { text: 'Drugs (risk-adjusted NPV)' }), h('th', { text: 'Why, and where it comes from' }))), tb));
  }

  function viewChanges() {
    var log = (BT.changes || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var root = h('div', { class: 'page' });
    root.appendChild(h('div', { class: 'page-head' }, h('h1', { text: 'Daily changes' }),
      h('span', { class: 'sub', text: log.length ? 'last run ' + fmtDate(log[0].date) + ' · how each day\'s results, approvals and sales updates moved the model values' : 'how each day\'s results, approvals and sales updates move the model values' })));
    root.appendChild(h('p', { class: 'prose' }, 'Every day a session reads the news for the tracked companies (trial results, FDA decisions, quarterly sales, guidance) and, where something changes a drug\'s inputs, edits its record. The values below are the same model the rest of the tracker uses: value per share is risk-adjusted pipeline value plus cash, less debt, over diluted shares, and each drug is its risk-adjusted NPV. Prices do not enter, so a stock move alone never shows here. A change with no reason or source is flagged. ', h('a', { href: '#/all-changes', text: 'All changes' }), ' adds the days up, company by company.'));
    if (!log.length) { root.appendChild(h('p', { class: 'empty', text: 'No day has been logged yet. The first daily run writes its entry here, including days when nothing moved.' })); mount(root, 'changes'); return; }
    log.forEach(function (e, idx) {
      var t = e.totals || {};
      var head = fmtDate(e.date) + ' · ' + (t.companies ? t.companies + (t.companies === 1 ? ' company' : ' companies') + ' moved (' + t.up + ' up, ' + t.down + ' down), ' + t.assets + (t.assets === 1 ? ' drug' : ' drugs') : 'no rNPV moved') + (e.checked && e.checked.length ? ' · ' + e.checked.length + ' checked' : '');
      var body = h('div', null);
      if (has(e.summary)) body.appendChild(h('p', { class: 'prose', text: e.summary }));
      if ((e.companies || []).length) body.appendChild(changesTable(e.companies, 4));
      else body.appendChild(h('p', { class: 'empty', text: 'Nothing changed any drug\'s value that day.' }));
      root.appendChild(idx === 0
        ? h('section', { class: 'section' }, h('h2', { text: head }), body)
        : h('details', { class: 'fp-out' }, h('summary', { text: head }), body));
    });
    mount(root, 'changes');
  }

  // ---------- all changes: the daily log again, added up company by company ----------
  function isoDay(d) { var m = d.getMonth() + 1, n = d.getDate(); return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (n < 10 ? '0' : '') + n; }
  function addDays(s, n) { var d = parseISO(s); if (!d) return null; d.setDate(d.getDate() + n); return isoDay(d); }
  function dayLabel(s) { var d = parseISO(s); return d ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] : String(s || ''); }
  function fmtSpan(a, b) {   // "7 to 13 Dec 2026", "30 Nov to 6 Dec 2026", "28 Dec 2026 to 3 Jan 2027"
    var x = parseISO(a), y = parseISO(b);
    if (!x || !y || x.getFullYear() !== y.getFullYear()) return fmtDate(a) + ' to ' + fmtDate(b);
    return x.getDate() + (x.getMonth() !== y.getMonth() ? ' ' + MONTHS[x.getMonth()] : '') + ' to ' + fmtDate(b);
  }
  // Nothing is measured again here. A company's line runs from its value before its first logged change to its value after its last
  // one, and a drug's likewise, so a change that was later reversed nets out. A company that changed on one day repeats that day's own
  // figures, so the two tabs agree to the cent. Returns the days (oldest first), the companies (rows shaped like the daily log's, see
  // changeRow) and the totals. The log on the page is the one build-data.mjs publishes, so `first` is the oldest day it still carries.
  function allChanges(log) {
    var w = { first: null, last: null, days: [], checked: Object.create(null), rows: Object.create(null), companies: [] };
    log.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }).forEach(function (e) {
      if (!parseISO(e.date)) return;
      if (!w.first) w.first = e.date;
      w.last = e.date;
      w.days.push(e);
      (e.checked || []).forEach(function (t) { w.checked[t] = true; });
      (e.companies || []).forEach(function (c) {
        var x = w.rows[c.ticker];
        if (!x) {
          x = w.rows[c.ticker] = { ticker: c.ticker, perShareOld: c.perShareOld, days: 0, balanceSheetDeltaM: 0, sharesChanged: false, assets: [], byId: Object.create(null), reasons: [], sources: [], urls: Object.create(null) };
          w.companies.push(x);
        }
        function cite(list) { (list || []).forEach(function (s) { if (s && s.url && !x.urls[s.url]) { x.urls[s.url] = true; x.sources.push(s); } }); }
        x.name = c.name;
        x.perShareNew = c.perShareNew;
        x.days++;
        x.lastDay = e.date;
        x.deltaPerShare = isNum(c.deltaPerShare) ? c.deltaPerShare : 0;
        x.deltaPct = c.deltaPct;
        if (isNum(c.balanceSheetDeltaM)) x.balanceSheetDeltaM += c.balanceSheetDeltaM;
        if (c.sharesChanged) x.sharesChanged = true;
        if (has(c.why)) x.reasons.push({ date: e.date, text: c.why });
        cite(c.sources);
        (c.assets || []).forEach(function (a) {
          var id = a.id != null ? a.id : a.drug + ' | ' + (a.indication || '');
          var y = x.byId[id];
          if (!y) { y = x.byId[id] = { rNPVOldM: a.rNPVOldM, days: 0, sumM: 0, inputs: [], fields: Object.create(null), reasons: [] }; x.assets.push(y); }
          y.drug = a.drug;
          y.indication = a.indication;
          y.rNPVNewM = a.rNPVNewM;
          y.days++;
          y.deltaM = isNum(a.deltaM) ? a.deltaM : 0;
          y.sumM += y.deltaM;
          (a.inputs || []).forEach(function (i) {
            var f = y.fields[i.field];
            if (!f) { f = y.fields[i.field] = { field: i.field, old: i.old }; y.inputs.push(f); }
            f['new'] = i['new'];
          });
          if (has(a.why)) y.reasons.push({ date: e.date, text: a.why });
          cite(a.sources);
        });
      });
    });
    var up = 0, down = 0, drugs = 0;
    w.companies.forEach(function (x) {
      if (x.days > 1) {
        x.deltaPerShare = Math.round(((isNum(x.perShareNew) ? x.perShareNew : 0) - (isNum(x.perShareOld) ? x.perShareOld : 0)) * 100) / 100;
        x.deltaPct = x.perShareOld > 0 ? Math.round(x.deltaPerShare / x.perShareOld * 100 * 10) / 10 : null;
      }
      x.balanceSheetDeltaM = Math.round(x.balanceSheetDeltaM * 10) / 10;
      x.assets.forEach(function (y) {
        if (y.days > 1) y.deltaM = Math.round((isNum(y.rNPVOldM) && isNum(y.rNPVNewM) ? y.rNPVNewM - y.rNPVOldM : y.sumM) * 10) / 10;   // a drug added or removed along the way has no first or last value
        y.inputs = y.inputs.filter(function (i) { return String(i.old) !== String(i['new']); });   // changed and changed back is not a change
        if (Math.abs(y.deltaM) >= 0.5) drugs++;
      });
      x.assets.sort(function (a, b) { return Math.abs(b.deltaM) - Math.abs(a.deltaM); });
      x.when = x.days > 1 ? 'Changed on ' + x.days + ' days, last on ' + fmtDate(x.lastDay) : 'Changed on ' + fmtDate(x.lastDay);
      x.dir = x.deltaPerShare > 0 ? 'up' : x.deltaPerShare < 0 ? 'down' : 'flat';
      x.hay = [x.name, x.ticker].concat(x.assets.map(function (y) { return y.drug + ' ' + (y.indication || ''); })).join(' ').toLowerCase();
      if (x.dir === 'up') up++; else if (x.dir === 'down') down++;
    });
    w.totals = {
      companies: w.companies.length, up: up, down: down, flat: w.companies.length - up - down, assets: drugs,
      days: w.days.length, quiet: w.days.filter(function (e) { return !(e.companies || []).length; }).length, checked: Object.keys(w.checked).length
    };
    return w;
  }

  var allChgState = { show: 'all', order: 'size', find: '', timer: null };
  function viewAllChanges() {
    var w = allChanges(BT.changes || []), t = w.totals;
    var root = h('div', { class: 'page' });
    root.appendChild(h('div', { class: 'page-head' }, h('h1', { text: 'All changes' }),
      h('span', { class: 'sub', text: (w.last ? 'last run ' + fmtDate(w.last) + ' · ' : '') + 'every change to a model value, company by company, added to as new data comes in' })));
    root.appendChild(h('p', { class: 'prose' }, 'Every change on the ', h('a', { href: '#/changes', text: 'Daily changes' }), ' tab, in one list. Whenever new data changes a model value (a trial result, an FDA decision, quarterly sales, a balance sheet, a fresh review of a record), that evening\'s run adds it here. ' +
      'A company\'s line runs from its model value before its first logged change to its value now, and a drug\'s likewise, so a change that was later reversed shows only its net effect, and each reason is listed with its date. Nothing is measured again here, and prices do not enter, so a stock move alone never shows.'));
    if (!w.days.length) { root.appendChild(h('p', { class: 'empty', text: 'No day has been logged yet. The first daily run starts the list.' })); mount(root, 'all-changes'); return; }
    var head = 'Since ' + fmtDate(w.first) + ' · '
      + (t.companies ? t.companies + (t.companies === 1 ? ' company' : ' companies') + ' moved (' + t.up + ' up, ' + t.down + ' down' + (t.flat ? ', ' + t.flat + ' with no net change' : '') + '), ' + t.assets + (t.assets === 1 ? ' drug' : ' drugs') : 'no rNPV moved')
      + ' · ' + t.days + (t.days === 1 ? ' day' : ' days') + ' logged' + (t.checked ? ' · ' + t.checked + ' companies checked' : '');
    var sec = h('section', { class: 'section' }, h('h2', { text: head }));
    var again = function () { rerender(viewAllChanges); };
    var segOf = function (label, key, options) {
      var seg = h('div', { class: 'seg', role: 'group', 'aria-label': label });
      options.forEach(function (o) {
        seg.appendChild(h('button', { type: 'button', 'data-fk': 'allchg-' + key + ':' + o[0], 'aria-pressed': String(allChgState[key] === o[0]), text: o[1], onclick: function () { allChgState[key] = o[0]; again(); } }));
      });
      return h('span', null, h('span', { class: 'ctl-label', text: label }), seg);
    };
    if (allChgState.show === 'flat' && !t.flat) allChgState.show = 'all';
    var find = h('input', { class: 'reg-find', type: 'search', value: allChgState.find, placeholder: 'Company, ticker or drug', 'aria-label': 'Find in the list', 'data-fk': 'allchg-find' });
    find.addEventListener('input', function () {
      var v = find.value;
      clearTimeout(allChgState.timer);
      allChgState.timer = setTimeout(function () {
        allChgState.find = v;
        if (location.hash.indexOf('#/all-changes') !== 0 && location.hash.indexOf('#/weekly') !== 0) return;   // the reader has gone to another view since typing: do not draw this one over it
        again();
        var el = view.querySelector('[data-fk="allchg-find"]');   // the box is rebuilt: put the caret back at the end of what was typed
        if (el && document.activeElement === el) { try { el.setSelectionRange(v.length, v.length); } catch (e) { /* a field without a caret */ } }
      }, 180);
    });
    if (t.companies) sec.appendChild(h('div', { class: 'bar mech-bar' },
      segOf('Show', 'show', [['all', 'All (' + t.companies + ')'], ['up', 'Up (' + t.up + ')'], ['down', 'Down (' + t.down + ')']].concat(t.flat ? [['flat', 'No net change (' + t.flat + ')']] : [])),
      segOf('Order', 'order', [['size', 'Largest move'], ['recent', 'Most recent']]),
      find));
    var q = allChgState.find.trim().toLowerCase();
    var size = function (a, b) { return Math.abs(b.deltaPct || 0) - Math.abs(a.deltaPct || 0) || Math.abs(b.deltaPerShare) - Math.abs(a.deltaPerShare); };
    var rows = w.companies.filter(function (x) { return (allChgState.show === 'all' || x.dir === allChgState.show) && (!q || x.hay.indexOf(q) >= 0); })
      .sort(allChgState.order === 'recent' ? function (a, b) { return a.lastDay < b.lastDay ? 1 : a.lastDay > b.lastDay ? -1 : size(a, b); } : size);
    if (!t.companies) sec.appendChild(h('p', { class: 'empty', text: 'Nothing has changed any drug\'s value yet.' }));
    else if (!rows.length) sec.appendChild(h('p', { class: 'empty', text: 'No company in the list matches.' }));
    else sec.appendChild(changesTable(rows, 6));
    root.appendChild(sec);
    root.appendChild(h('details', { class: 'fp-out' }, h('summary', { text: 'The ' + (t.days === 1 ? 'day' : t.days + ' days') + ' behind this list' + (t.quiet ? ' (' + t.quiet + ' with no change)' : '') }),
      h('ul', { class: 'list prose' }, w.days.slice().reverse().map(function (e) {
        var n = (e.companies || []).length;
        return h('li', null, h('b', { text: fmtDate(e.date) }), ' · ' + (n ? n + (n === 1 ? ' company' : ' companies') + ' moved' : 'no rNPV moved') + (has(e.summary) ? ': ' + e.summary : ''));
      }))));
    mount(root, 'all-changes');
  }

  // ---------- price check: every company, the value with every approval certain and the peak sales the price needs ----------
  var pcState = { show: 'all', find: '', timer: null };
  function viewPriceCheck() {
    var root = h('div', { class: 'page' });
    root.appendChild(h('div', { class: 'page-head' }, h('h1', { text: 'Price check' }),
      h('span', { class: 'sub', text: 'where a review of the odds could close the gap to the price, and where it could not' })));
    root.appendChild(h('p', { class: 'prose' }, 'Two figures for every company, from the same model and price as its page. Value if all approved is the model value per share with every modelled approval certain; nothing else changes. Peak needed is the peak sales the lead drug would need for the model value to equal the share price, with every other input as the record has it. ' +
      'Within reach: the price lies between the model value and the value with every approval certain, so the odds matter. Beyond: the price is above both, so the gap rests on what the model does not count, and no change to the odds can close it. How each is worked out is on the ', h('a', { href: '#/method', text: 'Method' }), ' tab.'));
    var rows = COMPANIES.map(function (c) { return { c: c, r: priceCheckOf(c) }; }).filter(function (x) { return x.r && x.r.reading; });
    if (!rows.length) { root.appendChild(h('p', { class: 'empty', text: 'No company has a model value and a price to check.' })); mount(root, 'price-check'); return; }
    var n = { all: rows.length, within: 0, beyond: 0, at: 0 };
    rows.forEach(function (x) { n[x.r.reading]++; });
    if (pcState.show !== 'all' && !n[pcState.show]) pcState.show = 'all';
    var again = function () { rerender(viewPriceCheck); };
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Show' });
    [['all', 'All'], ['within', PC_SHORT.within], ['beyond', PC_SHORT.beyond], ['at', PC_SHORT.at]].forEach(function (o) {
      seg.appendChild(h('button', { type: 'button', 'data-fk': 'pc-show:' + o[0], 'aria-pressed': String(pcState.show === o[0]), text: o[1] + ' (' + n[o[0]] + ')', onclick: function () { pcState.show = o[0]; again(); } }));
    });
    var find = h('input', { class: 'reg-find', type: 'search', value: pcState.find, placeholder: 'Company, ticker or drug', 'aria-label': 'Find in the list', 'data-fk': 'pc-find' });
    find.addEventListener('input', function () {
      var v = find.value;
      clearTimeout(pcState.timer);
      pcState.timer = setTimeout(function () {
        pcState.find = v;
        if (location.hash.indexOf('#/price-check') !== 0) return;   // the reader has gone to another view since typing
        again();
        var el = view.querySelector('[data-fk="pc-find"]');   // the box is rebuilt: put the caret back at the end of what was typed
        if (el && document.activeElement === el) { try { el.setSelectionRange(v.length, v.length); } catch (e) { /* a field without a caret */ } }
      }, 180);
    });
    root.appendChild(h('div', { class: 'bar mech-bar' }, h('span', null, h('span', { class: 'ctl-label', text: 'Show' }), seg), find));
    // The gap as the rest of the site measures it: the model value against the price.
    var gap = function (r) { return r.price > 0 && isNum(r.value) ? r.value / r.price - 1 : null; };
    var q = pcState.find.trim().toLowerCase();
    var shown = rows.filter(function (x) {
      if (pcState.show !== 'all' && x.r.reading !== pcState.show) return false;
      if (!q) return true;
      var L = x.r.lead;
      return (x.c.name + ' ' + x.c.ticker + ' ' + (L ? L.drug + ' ' + (L.indication || '') : '')).toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) {
      return PC_ORDER[a.r.reading] - PC_ORDER[b.r.reading] || Math.abs(gap(b.r) || 0) - Math.abs(gap(a.r) || 0) || a.c.name.localeCompare(b.c.name);
    });
    if (!shown.length) root.appendChild(h('p', { class: 'empty', text: 'No company in the list matches.' }));
    else {
      var tb = h('tbody');
      shown.forEach(function (x) {
        var r = x.r, co = x.c, L = r.lead, nd = r.needed;
        tb.appendChild(clickable(h('tr', null,
          h('td', { class: 'co' }, h('div', { class: 'l1' }, h('a', { href: '#/company/' + encodeURIComponent(co.ticker), text: co.name })), h('div', { class: 'l2' }, h('span', { class: 'tick', text: co.ticker }), (hasEdits(co.ticker) ? ' · edited' : '') + lateNote(co))),
          h('td', { class: 'r num', text: fmtPrice(r.price) }),
          h('td', { class: 'r num' }, h('div', { text: fmtPrice(r.value) }), h('div', { class: 'l2 nowrap', text: fmtSignedPct(isNum(gap(r)) ? gap(r) * 100 : null) + ' vs price' })),
          h('td', { class: 'r num', text: fmtPrice(r.certain) }),
          h('td', null, pcChip(r)),
          h('td', { class: 'lead' }, L ? [h('div', { class: 'l1', title: L.drug, text: clip(L.drug, 30) }), h('div', { class: 'l2', title: L.indication, text: shortIndication(L.indication) })] : '–'),
          h('td', { class: 'r num', text: L ? fmtM(L.peak) : '–' }),
          h('td', { class: 'r num' }, nd.status === 'found' ? [h('div', { text: fmtM(nd.peak) }), h('div', { class: 'l2 nowrap', text: 'about ' + fmtTimes(nd.multiple) + ' times' })]
            : h('span', { class: 'l2', text: nd.status === 'above' ? 'More than ' + PriceCheck.MAX_MULTIPLE + ' times' : pcNeededText(r, false) }))),
          '#/company/' + encodeURIComponent(co.ticker)));
      });
      root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', null, h('tr', null,
          h('th', { text: 'Company' }),
          h('th', { class: 'r', text: 'Price' }),
          h('th', { class: 'r' }, tipSpan('Model value', 'rNPV per share, as on the company page, with this browser\'s edits.')),
          h('th', { class: 'r' }, tipSpan('If all approved', 'The model value per share with every modelled approval certain (odds at 100%), everything else unchanged.')),
          h('th', null, tipSpan('Reading', 'At or below: the price is no more than the model value. Within reach: between the model value and the value with every approval certain. Beyond: above both.')),
          h('th', null, tipSpan('Lead drug', 'The drug named under Pipeline promise on the company page; where there is none, the line with the largest peak sales.')),
          h('th', { class: 'r', text: 'Modelled peak' }),
          h('th', { class: 'r' }, tipSpan('Peak needed', 'The lead drug\'s peak sales at which the model value equals the price, every other input unchanged.')))), tb)));
    }
    root.appendChild(h('p', { class: 'note', text: 'Model output, not a forecast or a target. The first figure changes only the odds and the second only the lead drug\'s peak sales; neither adds a drug or a use the record does not model. Figures use live prices when they are available, and your edits on company pages. Research for discussion, not investment advice.' }));
    mount(root, 'price-check');
  }


  // ---------- agent view: the review agent's own adjustments, shown beside the model ----------
  // data/src/judgment.json -> data/judgment.js (scripts/build-data.mjs checks it). The model everywhere else in the tracker is rules and sources only; nothing here feeds it.
  function viewJudgment() {
    var J = BT.judgment || { overlays: [], companies: [], track: null, runs: [] };
    var root = h('div', { class: 'page' });
    var act = J.overlays.filter(function (o) { return o.active; });
    var last = (J.runs || [])[(J.runs || []).length - 1];
    root.appendChild(h('div', { class: 'page-head' }, h('h1', { text: 'Agent view' }),
      h('span', { class: 'sub', text: act.length ? act.length + (act.length === 1 ? ' adjustment' : ' adjustments') + ' on ' + J.companies.length + (J.companies.length === 1 ? ' company' : ' companies') + (last ? ' · last review ' + fmtDate(last.date) : '') : 'the review agent\'s own view of the model, beside the model' })));
    root.appendChild(h('p', { class: 'prose', text: 'A second agent reviews the model\'s inputs each evening and may hold a view of its own on a drug\'s probability of approval or peak sales. Those views are kept apart from the model: the rest of the tracker is rules and sources only and never reads them. Each adjustment is limited (a probability moves at most 25 points, peak sales at most a factor of two), must cite evidence and state the strongest argument against it, is argued against by a second agent before it is shown, and lapses after 45 days unless a later review renews it. Where an adjustment forecasts a dated event, the outcome is scored against the model\'s own odds below. An adjustment is an opinion, not a finding.' }));
    if (last && has(last.summary)) root.appendChild(h('p', { class: 'prose', text: fmtDate(last.date) + ': ' + last.summary }));

    function sgn(x, f) { return (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x)); }
    function tone(x) { return x > 0 ? 'color:var(--pos)' : x < 0 ? 'color:var(--neg)' : ''; }
    function val(o, x) { return o.field === 'posApprovalPct' ? fmtPct(x, x % 1 ? 1 : 0) : fmtM(x); }
    function links(src) { return (src || []).map(function (s, i) { return h('span', null, i ? ' · ' : '', h('a', { href: s.url, target: '_blank', rel: 'noreferrer', text: clip(s.title || s.url.replace(/^https?:\/\//, ''), 44) })); }); }
    function detail(o) {
      return h('details', { class: 'fp-out' }, h('summary', { text: 'Why, the counterargument, the second agent\'s review' }),
        h('p', { class: 'note' }, h('b', { text: 'Reasoning. ' }), o.rationale),
        h('p', { class: 'note' }, h('b', { text: 'Against it. ' }), o.counter),
        h('p', { class: 'note' }, h('b', { text: 'Second agent (' + (o.review ? o.review.verdict : 'none') + '). ' }), o.review ? o.review.note : ''),
        o.forecast ? h('p', { class: 'note' }, h('b', { text: 'Forecast. ' }), o.forecast.event + ' by ' + fmtDate(o.forecast.resolveBy) + ': the model\'s odds ' + o.forecast.pBase + '%, the agent\'s ' + o.forecast.pAgent + '%.') : null,
        h('p', { class: 'note' }, h('b', { text: 'Evidence. ' }), links(o.evidence)));
    }

    if (!J.companies.length) {
      root.appendChild(h('p', { class: 'empty', text: 'No adjustment is active. The agent adjusts only where it can name the evidence and survive the second agent\'s challenge; most days that is nothing.' }));
    } else {
      var tb = h('tbody');
      J.companies.forEach(function (c) {
        var os = act.filter(function (o) { return o.ticker === c.ticker; });
        tb.appendChild(h('tr', null,
          h('td', { class: 'lead' }, h('div', { class: 'l1' }, byTicker[c.ticker] ? h('a', { href: '#/company/' + encodeURIComponent(c.ticker), text: c.name }) : c.name), h('div', { class: 'l2' }, h('span', { class: 'tick', text: c.ticker }))),
          h('td', { class: 'r num' }, fmtPrice(c.perShareModel)),
          h('td', { class: 'r num' }, h('div', { text: fmtPrice(c.perShareAdjusted) }), h('div', { class: 'l2', style: tone(c.deltaPct), text: isNum(c.deltaPct) ? sgn(c.deltaPct, function (v) { return v.toFixed(1) + '%'; }) : '' })),
          h('td', { class: 'text' }, os.map(function (o) {
            var a = c.assets.filter(function (x) { return x.id === o.assetId; })[0] || {};
            return h('div', { class: 'watch-line' },
              h('div', null, h('b', { text: o.drug }), ' · ' + o.fieldLabel + ' ', h('span', { class: 'num', text: val(o, o.baseNow) + ' → ' + val(o, o.adjusted) }),
                ' · rNPV ', h('span', { class: 'num', text: fmtM(a.rNPVModelM) + ' → ' + fmtM(a.rNPVAdjustedM) }), ' ', h('span', { class: 'tag', text: o.confidence + ' confidence' })),
              h('div', { class: 'l2', text: 'until ' + fmtDate(o.expires) + (o.baseMoved ? ' · the model\'s own figure has moved since this was reviewed (' + val(o, o.baseAtReview) + ' → ' + val(o, o.baseNow) + '): due for a fresh review' : '') }),
              detail(o));
          }))));
      });
      root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', null, h('tr', null, h('th', { text: 'Company' }), h('th', { class: 'r', text: 'Model value per share' }), h('th', { class: 'r', text: 'Agent-adjusted' }), h('th', { text: 'Adjustments' }))), tb)));
    }

    var rej = J.overlays.filter(function (o) { return o.review && o.review.verdict === 'reject'; });
    if (rej.length) {
      root.appendChild(h('details', { class: 'fp-out' }, h('summary', { text: rej.length + ' proposed ' + (rej.length === 1 ? 'adjustment was' : 'adjustments were') + ' rejected by the second agent' }),
        rej.map(function (o) { return h('p', { class: 'note' }, h('b', { text: o.ticker + ' ' + o.drug + ': ' }), o.fieldLabel + ' ' + val(o, o.baseAtReview) + ' → ' + val(o, o.adjusted) + ' proposed. ' + o.review.note); })));
    }

    var T = J.track;
    root.appendChild(h('div', { class: 'section' }, h('h2', { text: 'Track record' })));
    if (!T || !T.resolved) {
      root.appendChild(h('p', { class: 'note', text: 'No forecast has resolved yet' + (T && T.open ? ' (' + T.open + ' open)' : '') + '. Each adjustment that forecasts a dated event (an approval, a readout) is scored when the event happens: the squared error of the stated probability, for the agent and for the model\'s own odds. Lower is better. Until about 20 events have resolved the comparison says little, and it will be labelled so.' }));
    } else {
      var few = T.resolved < 20;
      root.appendChild(h('p', { class: 'prose' }, T.resolved + ' resolved, ' + T.open + ' open. Mean squared error (lower is better): the agent ', h('b', { class: 'num', text: T.brierAgent.toFixed(3) }), ', the model\'s odds ', h('b', { class: 'num', text: T.brierBase.toFixed(3) }), '. The agent was closer in ' + T.agentBetter + ' of ' + T.resolved + '.' + (few ? ' Too few events to tell skill from luck: ' + (20 - T.resolved) + ' more before this means much.' : '')));
      var rb = h('tbody');
      T.rows.forEach(function (r) {
        rb.appendChild(h('tr', null, h('td', { class: 'lead' }, h('div', { class: 'l1', text: r.drug }), h('div', { class: 'l2', text: r.ticker })), h('td', { class: 'text', text: r.event }),
          h('td', { class: 'r num', text: r.pBase + '%' }), h('td', { class: 'r num', text: r.pAgent + '%' }), h('td', { text: r.happened ? 'Happened' : 'Did not happen' }),
          h('td', { class: 'r num', text: r.brierBase.toFixed(2) }), h('td', { class: 'r num', text: r.brierAgent.toFixed(2) }), h('td', { class: 'soft', text: r.resolved ? fmtDate(r.resolved) : '' })));
      });
      root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', null, h('tr', null, h('th', { text: 'Drug' }), h('th', { text: 'Event' }), h('th', { class: 'r', text: 'Model odds' }), h('th', { class: 'r', text: 'Agent odds' }), h('th', { text: 'Outcome' }), h('th', { class: 'r', text: 'Model error' }), h('th', { class: 'r', text: 'Agent error' }), h('th', { text: 'Resolved' }))), rb)));
    }
    mount(root, 'judgment');
  }

  // ---------- AI biotechs ----------
  // US-listed drug developers ranked by how much they use AI: a score of 0 to 5 on each criterion, made from their filings and results,
  // with its reason, and beside each company the model's value of its pipeline (the research record where there is one, else a quick
  // model). The scores are judgments held in data/src/ai/ai.json; nothing on this tab feeds a valuation (README, "AI biotechs").
  var AI = BT.ai || {};
  var aiState = { key: 'score', dir: -1, group: 'all', open: {} };
  function aiRows() {
    var fpBy = {};
    (VALUE.firstPass || []).forEach(function (r) { fpBy[r.ticker] = r; });
    return (AI.companies || []).map(function (x) {
      var c = x.model === 'full' ? byTicker[x.ticker] || null : null;
      var q = c ? null : (x.model === 'firstpass' ? fpBy[x.ticker] : x.quick) || null;
      var r = { x: x, c: c, q: q, pipeline: null, perShare: null, gap: null, price: null, mcap: null, late: '' };
      if (c) {   // a full record: the same figures as the Companies tab, at live prices where there are any, with this browser's edits
        var val = valuationOf(c), m = withLive(c).market;
        r.pipeline = val.pipelineRNPV; r.perShare = val.perShare; r.gap = val.upside; r.price = m.price; r.mcap = m.marketCapUSDm; r.late = pricedLate(c) ? fmtDate(c.market.priceDate) : '';
      } else if (q) {   // a quick model: the build's figures at the close it was priced at
        r.pipeline = q.pipelineUSDm; r.perShare = q.perShare; r.gap = q.gap; r.price = q.price; r.mcap = q.marketCapUSDm; r.late = fpLate(q) ? fmtDate(q.priceDate) : '';
      }
      return r;
    });
  }
  function aiCols() {
    var crit = AI.criteria || [], max = crit.length * 5;
    var cols = [
      { key: 'name', label: 'Company', get: function (r) { return r.x.name.toLowerCase(); } },
      { key: 'score', label: 'AI use', cls: 'r', tip: 'The sum of the ' + crit.length + ' scores beside it, out of ' + max + '. Each is a judgment of 0 to 5 made from the company\'s filings and results; click a row for the reasons.', get: function (r) { return r.x.total + r.x.use / 100; } }
    ];
    crit.forEach(function (k, i) { cols.push({ key: 'c:' + k.key, label: k.short || k.name, cls: 'r', tip: k.name + ': ' + k.what + (i === 0 ? ' Under the score: how many of the drugs it has in human trials came from the platform, by its own account.' : ''), get: function (r) { return r.x.scores[k.key].score; } }); });
    return cols.concat([
      { key: 'mcap', label: 'Market cap', cls: 'r', get: function (r) { return r.mcap; } },
      { key: 'pipeline', label: 'Pipeline rNPV', cls: 'r', tip: 'The model\'s risk-adjusted value of the company\'s drugs alone, before cash, debt and anything else it owns. Under it: whether the figure comes from a full research record or from a quick model (one analyst pass, no second check).', get: function (r) { return r.pipeline; } },
      { key: 'value', label: 'rNPV / share', cls: 'r', tip: 'The value of the drugs plus net cash and other assets, per share. Under it: the share price it is set against, with its date where that is not the snapshot\'s.', get: function (r) { return r.perShare; } },
      { key: 'gap', label: 'vs price', cls: 'r', tip: 'rNPV per share against the share price. A model output, not a price target.', get: function (r) { return r.gap; } },
      { key: 'lead', label: 'Lead drug', tip: 'The company\'s most advanced drug and where it stands.', get: function (r) { return has(r.x.leadDrug.name) ? r.x.leadDrug.name.toLowerCase() : null; } }
    ]);
  }
  function aiDetail(r) {
    var x = r.x, tb = h('tbody');
    (AI.criteria || []).forEach(function (k) {
      var s = x.scores[k.key];
      tb.appendChild(h('tr', null,
        h('td', null, h('div', { class: 'l1', text: k.name }), h('div', { class: 'l2', text: k.what })),
        h('td', { class: 'nowrap' }, pips(s.score)),
        h('td', { class: 'why' }, h('div', { text: s.why }), has(x.evidence[k.key]) ? h('div', { class: 'l2', text: x.evidence[k.key] }) : null)));
    });
    var model;
    if (r.c) {
      var val = valuationOf(r.c), lead = leadAsset(r.c, val), lv = lead ? val.byId[lead.id] : null, n = (r.c.assets || []).length;
      model = h('p', { class: 'prose' }, 'From its full research record: ' + n + (n === 1 ? ' drug program' : ' drug programs') + ' valued, worth ' + fmtM(val.pipelineRNPV) + ' together'
        + (lead && lv && isNum(lv.rNPV) && lv.rNPV > 0 ? ', the largest being ' + lead.drug + ' (' + fmtM(lv.rNPV) + ')' : '') + '. ',
        h('a', { href: '#/company/' + encodeURIComponent(x.ticker), text: 'Open the company page' }), ' for every drug and its inputs.');
    } else if (r.q) {
      model = h('div', null,
        h('p', { class: 'prose', text: 'From a quick model: one analyst pass on a lighter model, with no second check. Read it as rough.' }),
        fpDetail(r.q), has(x.quickNote) ? kv([['Notes on this model', x.quickNote]]) : null);
    } else model = h('p', { class: 'note', text: 'The tracker has no model for this company yet.' });
    return h('div', { class: 'ai-detail' },
      has(x.oneLine) ? h('p', { class: 'prose', text: x.oneLine }) : null,
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid ai-crit' }, h('thead', null, h('tr', null, h('th', { text: 'Criterion' }), h('th', { text: 'Score' }), h('th', { text: 'Why, and the evidence behind it' }))), tb)),
      kv([['What counts against it', x.against], ['Scoring note', x.scoreNote], ['Not established', x.notEstablished]]),
      h('h3', { text: 'Pipeline value' }), model,
      (x.sources || []).length ? [h('h3', { text: 'Sources for the AI evidence' }), sourceList(x.sources)] : null);
  }
  // ---------- AI-designed drugs at other companies (the second section of the AI tab) ----------
  // Drugs with AI or computational design behind them whose owner is not on the list above. Each row says what the AI did and how well
  // that is evidenced, and carries a quick model of the drug alone: the value of the whole drug to everyone with a share in it, as the
  // build computed it from data/src/ai/drugs.json. It is not one company's share and is set against no share price (README, "AI biotechs").
  var AID = AI.otherDrugs || {};
  var AID_ORDER = ['Approved', 'Filed', 'Phase 3', 'Phase 2', 'Phase 1', 'Stopped'];
  var AID_PROFILE = { profitable_commercial: 'a profitable company', commercial_stage: 'a company that sells drugs at a loss', clinical_stage: 'a company still in trials' };
  var aidState = { key: 'stage', dir: 1, group: 'all', open: {} };
  function aiDrugCols() {
    var val = function (f) { return function (d) { return d.model ? d.model[f] : null; }; };
    return [
      { key: 'name', label: 'Drug', tip: 'Under the name: the disease it is being developed for.', get: function (d) { return d.name.toLowerCase(); } },
      { key: 'owner', label: 'Owner', tip: 'The company that owns or co-develops the drug. Under it: where the drug, or the AI behind it, came from.', get: function (d) { return d.owner.toLowerCase(); } },
      { key: 'stage', label: 'Stage', tip: 'Where the drug stands. A stopped drug has no value in the model.', get: function (d) { return AID_ORDER.indexOf(d.status); } },
      { key: 'ai', label: 'What the AI did', tip: 'The part AI or computation played, in a few words. Under it: whether a paper or filing describes that part, or only a company statement says so. Click the row for the detail.', get: function (d) { return d.aiKind.toLowerCase(); } },
      { key: 'peak', label: 'Peak sales', cls: 'r', tip: 'The model\'s worldwide sales of the drug in its lead use in the peak year, if it is approved.', get: val('peakSalesUSDm') },
      { key: 'odds', label: 'P(approval)', cls: 'r', tip: 'The model\'s probability that the drug is approved in that use, from today.', get: val('approvalPct') },
      { key: 'rnpv', label: 'rNPV of the drug', cls: 'r', tip: 'The risk-adjusted value today of the whole drug in its lead use: its profits if it is approved, weighted by the odds, less the development still to be paid for. It belongs to everyone with a share in the drug together; it is not one company\'s share and is not set against a share price. A quick model: one analyst pass, no second check.', get: val('rNPVUSDm') }
    ];
  }
  function aiDrugDetail(d) {
    var m = d.model;
    var then = function (s) { return has(s) ? '. ' + String(s).charAt(0).toUpperCase() + String(s).slice(1) : ''; };   // a basis, added after a figure as its own sentence
    var pages = (d.links || []).map(function (t) { return byTicker[t]; }).filter(Boolean);
    var facts = kv([
      ['What it is', d.what + (has(d.disease) ? '. For: ' + d.disease.charAt(0).toLowerCase() + d.disease.slice(1) + '.' : '')],
      ['Owner', d.owner + (has(d.ownerListing) ? ' (' + d.ownerListing + ')' : '')],
      ['Where it came from', d.originator],
      ['Where it stands', d.latest],
      ['What the AI did', d.aiRole],
      ['Evidence', d.evidence + (has(d.evidenceNote) ? ': ' + d.evidenceNote : '')],
      ['Keep in mind', d.caveat],
      pages.length ? ['On the tracker', pages.map(function (c, i) { return [i ? ', ' : '', h('a', { href: '#/company/' + encodeURIComponent(c.ticker), text: c.name + ' (' + c.ticker + ')' })]; })] : null
    ]);
    var model;
    if (m) {
      var odds = m.stage === 'Approved' ? 'Approved' + (isNum(m.markedDownTo) ? ', with peak sales marked down to ' + m.markedDownTo + '% as the analyst did' : '') : fmtPct(m.approvalPct) + then(m.posReason);
      model = h('div', null,
        h('p', { class: 'prose', text: 'A quick model of the drug alone, in the use named below: one analyst pass with no second check, so read it as rough. The value is the whole drug\'s, for everyone with a share in it together.' }),
        kv([
          ['Valued in', (has(m.indication) ? m.indication : d.disease) + (has(m.stageNote) ? ' (' + m.stageNote + ')' : '')],
          ['Peak sales', fmtM(m.peakSalesUSDm) + ' a year' + (m.currentAnnualSalesUSDm > 0 ? ' (selling ' + fmtM(m.currentAnnualSalesUSDm) + ' a year now)' : '') + then(m.peakSalesBasis)],
          ['Chance of approval', odds],
          ['Launch and exclusivity', 'First sales in ' + fmtYear(m.launchYear) + ', ' + m.yearsToPeak + ' years to the peak, exclusivity to ' + fmtYear(m.loeYear) + then(m.loeBasis)],
          ['Profit on sales', fmtPct(m.netMarginPct) + ' before tax, to all the parties together' + then(m.marginBasis)],
          ['Development still to pay', (m.remainingDevCostUSDm > 0 ? fmtM(m.remainingDevCostUSDm) : 'None') + then(m.devCostBasis)],
          ['Discount rate', fmtPct(m.discountRatePct, m.discountRatePct % 1 ? 1 : 0) + ' a year, the tracker\'s rate for ' + (AID_PROFILE[m.ownerProfile] || 'this kind of company')],
          ['The sum', fmtM(m.rNPVUSDm) + ' today: ' + fmtM(m.ifApprovedUSDm) + ' if approved (profits after tax, discounted to today)' + (m.stage === 'Approved' ? '' : ', times the ' + fmtPct(m.approvalPct) + ' chance of approval') + (m.devCostPVUSDm > 0 ? ', less ' + fmtM(m.devCostPVUSDm) + ' of development weighted by the chance it is spent' : '') + '.'],
          ['Who gets it', m.whoGetsIt],
          ['Not confirmed', m.notConfirmed],
          ['Confidence in the inputs', m.confidence]
        ]));
    } else model = h('p', { class: 'note', text: has(d.noModel) ? d.noModel : 'The tracker has no model for this drug.' });
    return h('div', { class: 'ai-detail' }, facts, h('h3', { text: 'The quick model' }), model,
      (d.sources || []).length ? [h('h3', { text: 'Sources' }), sourceList(d.sources)] : null);
  }
  function aiDrugsSection() {
    var all = AID.rows || [];
    if (!all.length) return null;
    var count = function (s) { return all.filter(function (d) { return d.status === s; }).length; };
    var live = all.filter(function (d) { return d.status !== 'Stopped'; }), valued = all.filter(function (d) { return d.model; });
    var parts = AID_ORDER.filter(function (s) { return s !== 'Stopped' && count(s); }).map(function (s) { return count(s) + (s === 'Approved' ? ' approved' : s === 'Filed' ? ' filed for approval' : ' in ' + s); });
    var sec = section('AI-designed drugs at other companies',
      all.length + ' drugs that reached human trials with AI, machine learning or computational design behind them and that belong to companies outside the list above' + (has(AID.asOf) ? ', as found on ' + fmtDate(AID.asOf) : '') + '. '
      + parts.join(', ') + (count('Stopped') ? '; ' + count('Stopped') + ' stopped' : '') + '. '
      + valued.length + ' of the ' + live.length + ' still in development carry a quick rNPV of the drug alone: the value of the whole drug to everyone with a share in it, not one company\'s share. Click a row for what the AI did, the evidence for it and the model\'s inputs.');
    sec.id = 'ai-other-drugs';
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Kind of method' });
    [['all', 'All']].concat((AID.groups || []).map(function (g) { return [g, g]; })).forEach(function (g) {
      var n = g[0] === 'all' ? all.length : all.filter(function (d) { return d.group === g[0]; }).length;
      seg.appendChild(h('button', { type: 'button', 'data-fk': 'aid:g:' + g[0], 'aria-pressed': String(aidState.group === g[0]), text: g[1] + ' (' + n + ')', onclick: function () { aidState.group = g[0]; rerender(viewAI); } }));
    });
    sec.appendChild(h('div', { class: 'bar' }, seg, h('span', { class: 'muted', text: 'Physics-based simulation is computation, not machine learning, and is kept apart.' })));
    var rows = all.filter(function (d) { return aidState.group === 'all' || d.group === aidState.group; });
    var cols = aiDrugCols(), col = cols.filter(function (c) { return c.key === aidState.key; })[0] || cols[2];
    rows.sort(function (a, b) {   // stable, so drugs level on a column keep the build's order: by stage, then by value
      var p = col.get(a), q = col.get(b);
      if (p == null && q == null) return 0;
      if (p == null) return 1;
      if (q == null) return -1;
      return (p < q ? -1 : p > q ? 1 : 0) * aidState.dir;
    });
    var thead = h('tr');
    cols.forEach(function (c) {
      var on = aidState.key === c.key;
      var th = h('th', { class: 'sortable ' + (c.cls || ''), scope: 'col', tabindex: '0', 'data-fk': 'aidsort:' + c.key, 'aria-sort': on ? (aidState.dir > 0 ? 'ascending' : 'descending') : null },
        c.tip ? h('span', { class: 'has-tip', 'data-tip': c.tip, text: c.label }) : c.label, h('span', { class: 'arrow', text: on ? (aidState.dir > 0 ? '↑' : '↓') : '' }));
      var act = function () {
        if (on) aidState.dir = -aidState.dir; else { aidState.key = c.key; aidState.dir = c.cls === 'r' ? -1 : 1; }
        rerender(viewAI);
      };
      th.addEventListener('click', act);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
      thead.appendChild(th);
    });
    var tbody = h('tbody');
    rows.forEach(function (d) {
      var open = !!aidState.open[d.id], m = d.model;
      var tr = h('tr', { class: 'click', tabindex: '0', 'data-fk': 'aid:' + d.id, 'aria-expanded': String(open) },
        h('td', { class: 'co' },
          h('div', { class: 'l1' }, d.name, has(d.code) ? [' ', h('span', { class: 'tick muted', text: d.code })] : null),
          h('div', { class: 'l2', title: d.disease, text: clip(d.disease, 56) })),
        h('td', null, h('div', { class: 'l1', title: d.owner + (has(d.ownerListing) ? ' (' + d.ownerListing + ')' : ''), text: clip(d.owner, 30) }), h('div', { class: 'l2', title: d.originator, text: clip(d.originator, 38) })),
        h('td', null, stageChip(d.status)),
        h('td', null, h('div', { class: 'l1', text: d.aiKind }), h('div', { class: 'l2', text: d.evidence })),
        h('td', { class: 'r num', text: m ? fmtM(m.peakSalesUSDm) : '–' }),
        h('td', { class: 'r num', text: m ? fmtPct(m.approvalPct) : '–' }),
        h('td', { class: 'r' }, h('div', { class: 'l1 num', text: m ? fmtM(m.rNPVUSDm) : '–' }), h('div', { class: 'l2 nowrap', text: m ? 'Quick model' : d.status === 'Stopped' ? 'Stopped' : 'No model' })));
      var toggle = function () { aidState.open[d.id] = !aidState.open[d.id]; rerender(viewAI); };
      tr.addEventListener('click', function (e) { if (!e.target.closest('a')) toggle(); });
      tr.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === tr) { e.preventDefault(); toggle(); } });
      tbody.appendChild(tr);
      if (open) tbody.appendChild(h('tr', { class: 'fp-detail' }, h('td', { colspan: String(cols.length) }, aiDrugDetail(d))));
    });
    sec.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, thead), tbody)));
    var lo = AID.leftOut || [];
    if (lo.length) sec.appendChild(h('details', { class: 'fp-out' }, h('summary', { text: lo.length + ' claims that were looked at and left out, and why' }), list(lo.map(function (o) { return o.name + ': ' + o.why; }))));
    if ((AID.notes || []).length) sec.appendChild(h('details', { class: 'fp-out' }, h('summary', { text: 'How to read this section' }), list(AID.notes)));
    return sec;
  }
  function viewAI() {
    var root = h('div'), all = aiRows(), crit = AI.criteria || [], max = crit.length * 5, nOther = (AID.rows || []).length;
    root.appendChild(h('div', { class: 'page-head' },
      h('h1', { text: 'AI biotechs, ranked by how much they use AI' }),
      h('span', { class: 'sub', text: all.length + ' US-listed drug developers' + (has(AI.asOf) ? ' · scored on ' + fmtDate(AI.asOf) : '') + (nOther ? ' · ' + nOther + ' AI-designed drugs at other companies below' : '') })));
    if (!all.length) { root.appendChild(h('p', { class: 'empty', text: 'No AI list loaded yet.' })); return mount(root, 'ai'); }
    var nFull = all.filter(function (r) { return r.c; }).length, nQuick = all.filter(function (r) { return r.q; }).length;
    root.appendChild(h('p', { class: 'prose', text: 'Drug developers listed in the US whose drugs come from an AI or computational platform, or that make a documented, material use of AI. Each is scored 0 to 5 on ' + crit.length + ' things, from what its filings and results show and not from what it calls itself: ' + crit.map(function (k) { return k.name.charAt(0).toLowerCase() + k.name.slice(1); }).join('; ') + '. The total, out of ' + max + ', sets the order.' }));
    root.appendChild(h('p', { class: 'prose', text: 'The score measures use of AI. It does not say whether the drugs will work or whether the shares are cheap. The pipeline value beside it is the tracker\'s own model: from a full research record for ' + nFull + ' of the companies and from a quick model for ' + nQuick + ' (one analyst pass on a lighter model, no second check: read those as rough). Click a row for the reason behind each score, what counts against the company\'s AI story and the model behind its value.' }));
    if (nOther) root.appendChild(h('p', { class: 'prose' }, 'Below the ranking: ' + nOther + ' drugs with AI in their design that belong to companies outside this list, each with a quick rNPV of the drug. ',
      h('a', { href: '#/ai', 'data-fk': 'aid:jump', text: 'Go to the drugs', onclick: function (e) { e.preventDefault(); var el = document.getElementById('ai-other-drugs'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }), '.'));
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Group' });
    [['all', 'All'], ['Built on AI', 'Built on AI'], ['Material use', 'Material use']].forEach(function (g) {
      var n = g[0] === 'all' ? all.length : all.filter(function (r) { return r.x.group === g[0]; }).length;
      seg.appendChild(h('button', { type: 'button', 'data-fk': 'ai:g:' + g[0], 'aria-pressed': String(aiState.group === g[0]), text: g[1] + ' (' + n + ')', onclick: function () { aiState.group = g[0]; rerender(viewAI); } }));
    });
    root.appendChild(h('div', { class: 'bar' }, seg, h('span', { class: 'muted', text: 'Built on AI: its filings describe AI or computation as how it finds its drugs. Material use: not built around AI, but with a documented, material use of it.' })));
    var rows = all.filter(function (r) { return aiState.group === 'all' || r.x.group === aiState.group; });
    var cols = aiCols(), col = cols.filter(function (c) { return c.key === aiState.key; })[0] || cols[1];
    rows.sort(function (a, b) {   // stable, so companies level on a column stay in the order of the ranking
      var p = col.get(a), q = col.get(b);
      if (p == null && q == null) return 0;
      if (p == null) return 1;
      if (q == null) return -1;
      return (p < q ? -1 : p > q ? 1 : 0) * aiState.dir;
    });
    var thead = h('tr', null, h('th', { class: 'rank', scope: 'col' }, tipSpan('#', 'The company\'s place by AI use among all ' + all.length + ', whatever the table is sorted by. Companies level on the total and on the first three scores share a place.')));
    cols.forEach(function (c) {
      var on = aiState.key === c.key;
      var th = h('th', { class: 'sortable ' + (c.cls || ''), scope: 'col', tabindex: '0', 'data-fk': 'aisort:' + c.key, 'aria-sort': on ? (aiState.dir > 0 ? 'ascending' : 'descending') : null },
        c.tip ? h('span', { class: 'has-tip', 'data-tip': c.tip, text: c.label }) : c.label, h('span', { class: 'arrow', text: on ? (aiState.dir > 0 ? '↑' : '↓') : '' }));
      var act = function () {
        if (on) aiState.dir = -aiState.dir; else { aiState.key = c.key; aiState.dir = (c.key === 'name' || c.key === 'lead') ? 1 : -1; }
        rerender(viewAI);
      };
      th.addEventListener('click', act);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
      thead.appendChild(th);
    });
    var tbody = h('tbody');
    rows.forEach(function (r) {
      var x = r.x, open = !!aiState.open[x.ticker];
      var tr = h('tr', { class: 'click', tabindex: '0', 'data-fk': 'ai:' + x.ticker, 'aria-expanded': String(open) },
        h('td', { class: 'rank num', text: x.rank }),
        h('td', { class: 'co' },
          h('div', { class: 'l1' }, x.name, ' ', r.c ? h('a', { class: 'tick', href: '#/company/' + encodeURIComponent(x.ticker), text: x.ticker }) : h('span', { class: 'tick muted', text: x.ticker })),
          h('div', { class: 'l2', text: x.group + (has(x.kind) ? ' · ' + x.kind : '') })),
        h('td', { class: 'r num nowrap' }, h('strong', { text: x.total }), h('span', { class: 'muted', text: ' / ' + max })));
      crit.forEach(function (k, i) {   // under the first score, the count it rests on: drugs in people that came from the platform, of all in people
        var count = i === 0 && (isNum(x.drugsInHumans) || isNum(x.aiOriginDrugsInHumans)) ? (isNum(x.aiOriginDrugsInHumans) ? x.aiOriginDrugsInHumans : '–') + ' of ' + (isNum(x.drugsInHumans) ? x.drugsInHumans : '–') : '';
        tr.appendChild(h('td', { class: 'r', title: x.scores[k.key].why }, h('div', { class: 'l1 num', text: x.scores[k.key].score }), count ? h('div', { class: 'l2 nowrap', text: count }) : null));
      });
      add(tr, [
        h('td', { class: 'r num', text: fmtM(r.mcap) }),
        h('td', { class: 'r' }, h('div', { class: 'l1 num', text: isNum(r.pipeline) ? fmtM(r.pipeline) : '–' }), h('div', { class: 'l2', text: r.c ? 'Full record' : r.q ? 'Quick model' : 'No model' })),
        h('td', { class: 'r' }, h('div', { class: 'l1 num', text: fmtPrice(r.perShare) }), h('div', { class: 'l2 nowrap', text: isNum(r.price) ? 'price ' + fmtPrice(r.price) + (r.late ? ' (' + r.late.replace(/ \d{4}$/, '') + ')' : '') : '' })),
        h('td', { class: 'r' }, delta(r.gap)),
        h('td', { class: 'lead' }, has(x.leadDrug.name) ? [h('div', { class: 'l1', title: x.leadDrug.name + (has(x.leadDrug.what) ? ': ' + x.leadDrug.what : ''), text: clip(x.leadDrug.name, 26) }), h('div', { class: 'l2', title: x.leadDrug.stage, text: clip(x.leadDrug.stage, 30) })] : '–')
      ]);
      var toggle = function () { aiState.open[x.ticker] = !aiState.open[x.ticker]; rerender(viewAI); };
      tr.addEventListener('click', function (e) { if (!e.target.closest('a')) toggle(); });
      tr.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === tr) { e.preventDefault(); toggle(); } });
      tbody.appendChild(tr);
      if (open) tbody.appendChild(h('tr', { class: 'fp-detail' }, h('td', { colspan: String(cols.length + 1) }, aiDetail(r))));
    });
    root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, thead), tbody)));
    var lo = AI.leftOut || [];
    if (lo.length) root.appendChild(h('details', { class: 'fp-out' }, h('summary', { text: lo.length + ' names a reader might expect are left out, and why' }), list(lo.map(function (o) { return o.name + ': ' + o.why; }))));
    if ((AI.notes || []).length) root.appendChild(section('How to read this list', null, list(AI.notes)));
    add(root, aiDrugsSection());
    root.appendChild(h('p', { class: 'note' }, 'What each score from 0 to 5 means is on the ', h('a', { href: '#/method', text: 'Method' }), ' tab. Research for discussion, not investment advice.'));
    mount(root, 'ai');
  }

  // ---------- candidates: companies a registry sweep found that the tracker had no full record for at the time ----------
  // data/src/candidates -> data/candidates.js (scripts/build-data.mjs). Each company carries a quick record valued by the same code as the
  // first pass, a spending test, the price check and a group, all worked out by the build at the record's own price; nothing here feeds a
  // valuation, and live quotes do not touch it (README, "Candidates").
  var CAND = BT.candidates || {};
  var CAND_GROUPS = [['holds', 'Holds after spending'], ['fails', 'Does not hold'], ['above', 'Priced above the quick value']];
  var CAND_ORDER = { holds: 0, fails: 1, above: 2 };
  var candState = { group: 'all', area: 'all', find: '', timer: null, key: null, dir: -1, open: {} };
  function candCols() {
    var sp = function (r) { return r.spend && isNum(r.spend.gap) ? r.spend.gap : null; };
    return [
      { key: 'name', label: 'Company', tip: 'Under the name: the ticker and any flags. Going concern: the latest filing has a going-concern statement. Under $1: the share price is below one dollar. Checked: a second reader checked the balance-sheet facts.', get: function (r) { return String(r.name || r.ticker).toLowerCase(); } },
      { key: 'area', label: 'Type', tip: 'The type of medicine the sweep found the company under, or the group it was added under, in short. The full name is in the filter above and under the pointer.', get: function (r) { return String(r.areaLabel || '').toLowerCase(); } },
      { key: 'drug', label: 'Lead drug', tip: 'The drug the company was screened on, and where it stands.', get: function (r) { return String(r.drug || '').toLowerCase(); } },
      { key: 'price', label: 'Price', cls: 'r', tip: 'The close the quick record was priced at. The daily update does not refresh it.', get: function (r) { return r.price; } },
      { key: 'value', label: 'Quick value', cls: 'r', tip: 'The quick record\'s rNPV per share (one analyst pass on up to four drugs, plus net cash) against the price. Under it, the value per share. A model output, not a price target.', get: function (r) { return r.gap; } },
      { key: 'spend', label: 'After spending', cls: 'r', tip: 'The quick value less two years of spending at four times the latest quarterly burn, with the money the cash does not cover raised in new shares, against the price. Under it, the value per share.', get: sp },
      { key: 'runway', label: 'Runway', cls: 'r', tip: 'Cash divided by the quarterly burn, in quarters. Cash raised after the balance sheet is counted where the record names it.', get: function (r) { return r.runwayQuarters; } },
      { key: 'newness', label: 'Newness', cls: 'r', tip: 'The highest newness score of 0 to 100 among the company\'s drugs, with that drug under it. It measures precedent on the target, not quality. Not ranked: no human gene target on file.', get: function (r) { return r.newnessTop && isNum(r.newnessTop.score) ? r.newnessTop.score : null; } },
      { key: 'next', label: 'Next event', tip: 'What the research found next on the calendar. Sorted by the date of the next event in the quick record, with a quarter or a half-year taken at its last day.', get: function (r) { var d = r.quick && r.quick.nextCatalystDate; return has(d) ? String(d) : null; } }
    ];
  }
  var CAND_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function candMonth(s) { var d = parseISO(s); return d ? CAND_MONTHS[d.getMonth()] + ' ' + d.getFullYear() : (has(s) ? String(s) : '–'); }
  // Companies put on the list after the sweep, on request: one sentence for each added group that has companies, or '' when there are none.
  function candAddedGroups(C) { return ((C && C.added) || []).filter(function (a) { return a && (a.companies || []).length; }); }
  function candAddedSentence(C) {
    return candAddedGroups(C).map(function (a) {
      var n = a.companies.length;
      return n + (n === 1 ? ' more company was' : ' more companies were') + ' added on request' + (has(a.date) ? ' on ' + fmtDate(a.date) : '') + ' under "' + (a.label || a.key) + '"' + (has(a.note) ? ', ' + a.note : '')
        + (has(a.priceDate) ? '; ' + (n === 1 ? 'it is' : 'they are') + ' priced at the ' + fmtDate(a.priceDate) + ' close' : '') + '.';
    }).join(' ');
  }
  function candGapCell(gap, per, none) {
    if (!isNum(gap)) return h('span', { class: 'muted', text: none || '–' });
    return [delta(gap), h('div', { class: 'l2 nowrap', text: fmtPrice(per) + ' a share' })];
  }
  function candSpendSentence(r) {
    var s = r.spend, q = r.quick || {};
    if (!s) return 'Not worked out: the quick record has no quarterly burn.';
    var yrs = s.years === 2 ? 'two years' : s.years + (s.years === 1 ? ' year' : ' years');
    var since = isNum(r.cashSinceUSDm) && r.cashSinceUSDm > 0;
    var cash = isNum(s.cashUSDm) ? fmtM(s.cashUSDm) + (since ? ' (' + fmtM(r.cashSinceUSDm) + ' of it raised since the balance sheet)' : '') : isNum(q.cashUSDm) ? fmtM(q.cashUSDm) : 'no cash figure';
    var shares = 'about ' + (isNum(s.newSharesM) ? s.newSharesM.toFixed(1) + 'M' : '–') + ' new shares';
    var raise = !(s.raiseUSDm > 0) ? 'the cash of ' + cash + ' covers it, so nothing is raised'
      : s.issueBasis === 'price' ? 'the cash of ' + cash + ' falls ' + fmtM(s.raiseUSDm) + ' short, which is raised in ' + shares + ' at the share price'
      : s.issueBasis === 'model' ? 'the cash of ' + cash + ' falls ' + fmtM(s.raiseUSDm) + ' short, which is raised in ' + shares + ' at the quick value of ' + fmtPrice(r.perShare) + ' a share, because it is below the price'
      : s.issueBasis === 'unsold' ? 'the cash of ' + cash + ' falls ' + fmtM(s.raiseUSDm) + ' short, and that is left out: the quick value is not above zero, so the model gives no price at which to issue the shares'
      : 'nothing is raised';
    return 'Spending of ' + fmtM(s.annualUSDm) + ' a year (four times the quarterly burn) charged for ' + yrs + '; ' + raise + '. That leaves ' + fmtPrice(s.perShare) + ' a share, ' + fmtSignedPct(isNum(s.gap) ? s.gap * 100 : null) + ' against the price of ' + fmtPrice(r.price) + '.';
  }
  function candPriceCheckSentence(r) {
    var p = r.priceCheck;
    if (!p || !isNum(p.certain)) return 'Not worked out.';
    var out = 'With every approval certain the quick model reaches ' + fmtPrice(p.certain) + ' a share, against a quick value of ' + fmtPrice(r.perShare) + ' and a price of ' + fmtPrice(r.price) + '.' + (has(p.readingLabel) ? ' Reading: ' + p.readingLabel.charAt(0).toLowerCase() + p.readingLabel.slice(1) + '.' : '');
    if (r.group === 'above' && p.lead && p.needed) {
      var n = p.needed, drug = has(p.lead.drug) ? p.lead.drug : 'the lead drug';
      out += n.status === 'found' ? ' For the quick value to equal the price, ' + drug + ' would need peak sales of about ' + fmtM(n.peakUSDm) + ' a year, about ' + fmtTimes(n.multiple) + ' times the ' + fmtM(p.lead.peakUSDm) + ' modelled.'
        : n.status === 'above' ? ' For the quick value to equal the price, ' + drug + ' would need more than ' + (typeof PriceCheck !== 'undefined' ? PriceCheck.MAX_MULTIPLE : 200) + ' times the ' + fmtM(p.lead.peakUSDm) + ' of peak sales modelled.'
        : ' The peak sales the price needs were not computed.';
    }
    return out;
  }
  function candGoingConcern(g) {
    if (!g) return 'Not checked.';
    return (g.stated === true ? 'The latest filing has a going-concern statement.' : g.stated === false ? 'No going-concern statement found.' : 'Not settled.') + (has(g.basis) ? ' ' + g.basis : '');
  }
  function candQuick(q) {   // the quick row with its lists always lists, so fpDetail never meets a missing one
    var x = Object.assign({}, q);
    ['drugs', 'sources', 'flags'].forEach(function (k) { if (!Array.isArray(x[k])) x[k] = []; });
    return x;
  }
  function candFull(r) {   // what the full research record says now, beside the quick pass the row was screened on
    var c = byTicker[r.ticker], link = h('a', { href: '#/company/' + encodeURIComponent(r.ticker), text: 'Open the full research record' });
    if (!c) return link;
    var live = withLive(c), v = RNPV.valueCompany(live, valuationOpts(c)), k = afterCosts(v), st = v.stress, px = live.market && live.market.price, bits = [];
    if (isNum(v.perShare)) bits.push('model value ' + fmtPrice(v.perShare) + ' a share');
    if (k && isNum(k.perShare)) bits.push(fmtPrice(k.perShare) + ' after costs');
    if (st && isNum(st.perShare)) bits.push(fmtPrice(st.perShare) + ' in the stress test' + (isNum(st.perShareAfterCosts) ? ' (' + fmtPrice(st.perShareAfterCosts) + ' after costs)' : ''));
    var line = ['Researched in full since the sweep' + (bits.length ? ': ' + bits.join(', ') + (isNum(px) ? ', against a price of ' + fmtPrice(px) : '') : '') + '. '];
    if (c.valueCase && has(c.valueCase.verdict)) line.push(valueTag(c.valueCase.verdict), ' ');
    line.push(link);
    return line;
  }
  function candDetail(r) {
    var d = r.dose, ck = r.check, gc = r.goingConcern, q = r.quick, fp = r.firstPass, since = isNum(r.cashSinceUSDm) && r.cashSinceUSDm > 0;
    var dose = [has(r.doseNote) ? r.doseNote : '', d ? [d.question, has(d.due) ? 'Answer due: ' + d.due + (d.dueDate ? ' (' + fmtDate(d.dueDate) + ')' : '') + '.' : '', has(d.why) ? 'Why it matters: ' + d.why + '.' : ''].filter(has).join(' ') : ''].filter(has).join(' ');
    var facts = kv([
      ['Exchange', r.exchange],
      ['Mechanism', r.mechanism],
      ['What is new', r.whatIsNew],
      ['Stage', r.stage],
      ['Human data so far', r.humanData],
      ['Dose', dose],
      ['Main risk', r.mainRisk],
      ['Next event', r.nextEvent],
      ['Other programmes', r.otherProgrammes],
      ['Where it stands here', r.groupWhy],
      r.deep ? ['On the tracker', candFull(r)] : null
    ]);
    var newness = (r.newness || []).length ? h('div', { class: 'table-wrap' }, h('table', { class: 'grid ai-crit' },
      h('thead', null, h('tr', null, h('th', { text: 'Drug' }), h('th', { class: 'r', text: 'Score' }), h('th', { text: 'Step' }), h('th', { text: 'Why, and what to keep in mind' }))),
      h('tbody', null, r.newness.map(function (n) {
        return h('tr', null,
          h('td', null, h('div', { class: 'l1', text: n.drug }), h('div', { class: 'l2', text: [n.disease, n.type].filter(has).join(' · ') })),
          h('td', { class: 'r num', text: isNum(n.score) ? n.score : 'not ranked' }),
          h('td', { text: n.label || '–' }),
          h('td', { class: 'why' }, h('div', { text: n.reason }), has(n.caveat) ? h('div', { class: 'l2', text: 'Caveat: ' + n.caveat }) : null, (n.sources || []).length ? sourceList(n.sources) : null));
      })))) : h('p', { class: 'note', text: 'No newness line.' });
    var trials = (r.trials || []).map(function (t) {
      var text = [t.phase, t.status, t.note].filter(has).join(' · ');
      return h('li', null, has(t.nct) ? [h('a', { href: 'https://clinicaltrials.gov/study/' + encodeURIComponent(t.nct), target: '_blank', rel: 'noopener noreferrer', text: t.nct }), text ? ': ' + text : ''] : (text || 'No registry number'));
    });
    return h('div', { class: 'ai-detail cand-detail' },
      facts,
      h('h3', { text: 'Spending test' }), h('p', { class: 'prose', text: candSpendSentence(r) }),
      h('h3', { text: 'Price check' }), h('p', { class: 'prose', text: candPriceCheckSentence(r) }),
      fp ? h('p', { class: 'prose', text: 'The Value screen\'s first pass has a second quick record for this company, by another analyst and priced on its own date: ' + fmtPrice(fp.perShare) + ' a share against a price of ' + fmtPrice(fp.price) + (has(fp.priceDate) ? ' at the ' + fmtDate(fp.priceDate) + ' close' : '') + '. Two quick records can differ a lot.' }) : null,
      h('h3', { text: 'The quick model' }),
      q ? [h('p', { class: 'prose', text: 'One analyst pass on a lighter model, with no second check of the drugs. Confidence in the inputs: ' + (q.confidence || 'low') + '.' + (isNum(r.runwayQuarters) ? ' Cash' + (since ? ', with the ' + fmtM(r.cashSinceUSDm) + ' raised since the balance sheet,' : '') + ' covers about ' + r.runwayQuarters.toFixed(1) + ' quarters at the burn shown.' : '') + (since ? ' That money' + (has(r.cashSinceNote) ? ' is ' + r.cashSinceNote + ', and the quick record holds it' : ' is held in the quick record') + ' as other value, so the value per share counts it.' : '') }),
        fpDetail(candQuick(q))] : h('p', { class: 'note', text: 'No quick model.' }),
      h('h3', { text: 'Newness' }), newness,
      h('h3', { text: 'Going concern and second reader' }),
      kv([['Going concern', candGoingConcern(gc)], ['Second reader', ck ? [has(ck.verdict) ? ck.verdict.charAt(0).toUpperCase() + ck.verdict.slice(1) : '', ck.date ? fmtDate(ck.date) : ''].filter(has).join(', ') + (has(ck.note) ? '. ' + ck.note : '') : 'Not checked by a second reader.']]),
      gc && (gc.sources || []).length ? sourceList(gc.sources) : null,
      trials.length ? [h('h3', { text: 'Trials' }), h('ul', { class: 'list' }, trials)] : null,
      (r.sources || []).length ? [h('h3', { text: 'Sources' }), sourceList(r.sources)] : null);
  }
  function viewCandidates() {
    var root = h('div', { class: 'page' });
    var all = (CAND.companies || []).filter(function (r) { return r && r.ticker; }), sw = CAND.sweep || {}, nsc = CAND.notScreened || [];
    var areaName = {};
    (sw.areas || []).forEach(function (a) { areaName[a.key] = a.label || a.key; });
    root.appendChild(h('div', { class: 'page-head' }, h('h1', { text: 'Candidates' }),
      h('span', { class: 'sub', text: 'companies on newer types of medicine that had no full record on the tracker' + (has(CAND.asOf) ? ' when found on ' + fmtDate(CAND.asOf) : ' when found') + (candAddedGroups(CAND).length ? ' or added later' : '') })));
    if (!all.length && !nsc.length) { root.appendChild(h('p', { class: 'empty', text: 'No candidates to show yet.' })); mount(root, 'candidates'); return; }
    var nAreas = (sw.areas || []).length, cnt = function (x) { return isNum(x) ? x.toLocaleString('en-US') : '–'; };
    root.appendChild(h('p', { class: 'prose', text: 'Listed companies working on newer types of medicine that the tracker had no full research record for at the time. They were found' + (has(CAND.asOf) ? ' on ' + fmtDate(CAND.asOf) : '') + ' by reading ' + cnt(sw.trials) + ' trials started since ' + candMonth(sw.startedSince) + ' on ' + (has(sw.source) ? sw.source : 'ClinicalTrials.gov') + ', in ' + nAreas + (nAreas === 1 ? ' area' : ' areas') + (nAreas ? ' (' + (sw.areas || []).map(function (a) { return a.label; }).filter(has).join('; ') + ')' : '') + '. ' + cnt(sw.found) + ' companies were picked out, and ' + cnt(sw.screened) + ' of them were given a quick value, a newness score and a dose check. The sweep is a reading of the registry, not a complete list of every listed sponsor.' + (candAddedSentence(CAND) ? ' ' + candAddedSentence(CAND) : '') + ' Click a row for the reasons, the quick model and the sources.' }));
    root.appendChild(h('p', { class: 'note', text: 'Quick values are one analyst pass each, most at low confidence. Prices are the ' + (has(CAND.priceDate) ? fmtDate(CAND.priceDate) + ' close' : 'close each record was priced at') + (candAddedGroups(CAND).length ? ' for the companies of the sweep and the close named above for those added later' : '') + ', and the daily update does not refresh them. Model output, not a forecast or a target.' }));
    if ((CAND.notes || []).length) root.appendChild(list(CAND.notes));
    var deepRows = all.filter(function (r) { return r.deep && byTicker[r.ticker]; });
    if (deepRows.length) {   // researched in full since the sweep: say what the full records found, because the table keeps the quick pass
      var below = deepRows.filter(function (r) { var k = afterCosts(valuationOf(byTicker[r.ticker])); return k && k.upside > 0; }).length, one = deepRows.length === 1;
      root.appendChild(h('p', { class: 'note', text: deepRows.length + (one ? ' company has' : ' companies have') + ' been researched in full since the sweep and ' + (one ? 'carries' : 'carry') + ' a "full record" link. '
        + (one ? 'On its full record the share price is ' + (below ? '' : 'not ') + 'below the value after costs.' : 'On the full records the share price is below the value after costs for ' + (below || 'none') + ' of them.')
        + ' The groups and figures in this table are still the quick pass; open a row to see what the full record found.' }));
    }
    if (all.length) {
      var again = function () { rerender(viewCandidates); };
      var nG = { all: all.length }, nA = { all: all.length };
      var ak = function (r) { return has(r.area) ? String(r.area) : ''; };
      all.forEach(function (r) { nG[r.group] = (nG[r.group] || 0) + 1; nA[ak(r)] = (nA[ak(r)] || 0) + 1; });
      if (candState.group !== 'all' && !nG[candState.group]) candState.group = 'all';
      if (candState.area !== 'all' && !nA[candState.area]) candState.area = 'all';
      var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Group' });
      [['all', 'All']].concat(CAND_GROUPS).forEach(function (o) {
        if (o[0] !== 'all' && !nG[o[0]]) return;
        seg.appendChild(h('button', { type: 'button', 'data-fk': 'cand-g:' + o[0], 'aria-pressed': String(candState.group === o[0]), text: o[1] + ' (' + (nG[o[0]] || 0) + ')', onclick: function () { candState.group = o[0]; again(); } }));
      });
      var segA = h('div', { class: 'seg', role: 'group', 'aria-label': 'Type of medicine' });
      var areaKeys = (sw.areas || []).map(function (a) { return a.key; }).filter(function (k) { return nA[k]; });
      Object.keys(nA).forEach(function (k) { if (k !== 'all' && areaKeys.indexOf(k) < 0) areaKeys.push(k); });   // a key the sweep does not list still gets a button
      [['all', 'All']].concat(areaKeys.map(function (k) { var one = all.filter(function (r) { return ak(r) === k; })[0]; return [k, areaName[k] || (one && one.areaLabel) || k || 'Not given']; })).forEach(function (o) {
        segA.appendChild(h('button', { type: 'button', 'data-fk': 'cand-a:' + o[0], 'aria-pressed': String(candState.area === o[0]), text: o[1] + ' (' + (nA[o[0]] || 0) + ')', onclick: function () { candState.area = o[0]; again(); } }));
      });
      var find = h('input', { class: 'reg-find', type: 'search', value: candState.find, placeholder: 'Ticker, company, drug or mechanism', 'aria-label': 'Find in the list', 'data-fk': 'cand-find' });
      find.addEventListener('input', function () {
        var v = find.value;
        clearTimeout(candState.timer);
        candState.timer = setTimeout(function () {
          candState.find = v;
          if (location.hash.indexOf('#/candidates') !== 0) return;   // the reader has gone to another view since typing
          again();
          var el = view.querySelector('[data-fk="cand-find"]');   // the box is rebuilt: put the caret back at the end of what was typed
          if (el && document.activeElement === el) { try { el.setSelectionRange(v.length, v.length); } catch (e) { /* a field without a caret */ } }
        }, 180);
      });
      root.appendChild(h('div', { class: 'bar mech-bar' }, h('span', null, h('span', { class: 'ctl-label', text: 'Show' }), seg), find));
      root.appendChild(h('div', { class: 'bar mech-bar' }, h('span', null, h('span', { class: 'ctl-label', text: 'Type' }), segA)));
      var q = candState.find.trim().toLowerCase();
      var rows = all.filter(function (r) {
        if (candState.group !== 'all' && r.group !== candState.group) return false;
        if (candState.area !== 'all' && ak(r) !== candState.area) return false;
        return !q || [r.ticker, r.name, r.drug, r.mechanism].join(' ').toLowerCase().indexOf(q) >= 0;
      });
      var cols = candCols(), col = cols.filter(function (c) { return c.key === candState.key; })[0] || null;
      if (col) rows.sort(function (a, b) {   // stable, so rows level on a column keep the default order
        var p = col.get(a), o = col.get(b);
        if (p == null && o == null) return 0;
        if (p == null) return 1;
        if (o == null) return -1;
        return (p < o ? -1 : p > o ? 1 : 0) * candState.dir;
      });
      if (!rows.length) root.appendChild(h('p', { class: 'empty', text: 'No company in the list matches.' }));
      else {
        var thead = h('tr');
        cols.forEach(function (c) {
          var on = candState.key === c.key;
          var th = h('th', { class: 'sortable ' + (c.cls || ''), scope: 'col', tabindex: '0', 'data-fk': 'candsort:' + c.key, 'aria-sort': on ? (candState.dir > 0 ? 'ascending' : 'descending') : null },
            c.tip ? h('span', { class: 'has-tip', 'data-tip': c.tip, text: c.label }) : c.label, h('span', { class: 'arrow', text: on ? (candState.dir > 0 ? '↑' : '↓') : '' }));
          var act = function () {
            if (on) candState.dir = -candState.dir; else { candState.key = c.key; candState.dir = c.cls === 'r' ? -1 : 1; }
            again();
          };
          th.addEventListener('click', act);
          th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
          thead.appendChild(th);
        });
        var tbody = h('tbody'), lastGroup = null;
        rows.forEach(function (r) {
          if (!col && r.group !== lastGroup) {   // in the default order, a line above each group
            lastGroup = r.group;
            var gl = CAND_GROUPS.filter(function (g) { return g[0] === r.group; })[0];
            tbody.appendChild(h('tr', { class: 'group' }, h('td', { colspan: String(cols.length), text: gl ? gl[1] : String(r.group || '') })));
          }
          var open = !!candState.open[r.ticker], nt = r.newnessTop, sp = r.spend;
          var flags = [];
          if (r.goingConcern && r.goingConcern.stated === true) flags.push(h('span', { class: 'chip', title: 'The latest filing has a going-concern statement.', text: 'going concern' }));
          if (r.belowOneDollar) flags.push(h('span', { class: 'chip', title: 'The share price is below one dollar.', text: 'under $1' }));
          if (r.check) flags.push(h('span', { class: 'chip', title: 'A second reader checked the balance-sheet facts' + (has(r.check.verdict) ? ': ' + r.check.verdict : '') + '.', text: 'checked' }));
          if (r.deep) flags.push(h('a', { class: 'chip', href: '#/company/' + encodeURIComponent(r.ticker), title: 'The tracker now has a full research record for this company.', text: 'full record' }));
          var tr = h('tr', { class: 'click' + (open ? ' open' : ''), tabindex: '0', 'data-fk': 'cand:' + r.ticker, 'aria-expanded': String(open) },
            h('td', { class: 'co' }, h('div', { class: 'l1' }, r.name || r.ticker), h('div', { class: 'l2' }, h('span', { class: 'tick', text: r.ticker }), flags.map(function (f) { return [' ', f]; }))),
            h('td', null, h('div', { title: r.areaLabel, text: has(r.areaShort) ? r.areaShort : clip(r.areaLabel, 30) })),
            h('td', { class: 'lead' }, h('div', { class: 'l1', title: r.drug, text: clip(r.drug, 30) }), h('div', { class: 'l2', title: r.stage, text: clip(r.stage, 40) })),
            h('td', { class: 'r num', text: fmtPrice(r.price) }),
            h('td', { class: 'r' }, candGapCell(r.gap, r.perShare)),
            h('td', { class: 'r', title: sp ? null : 'No quarterly burn in the quick record.' }, candGapCell(sp ? sp.gap : null, sp ? sp.perShare : null)),
            h('td', { class: 'r num', text: isNum(r.runwayQuarters) ? r.runwayQuarters.toFixed(1) : '–' }),
            h('td', { class: 'r' }, nt ? [h('div', { class: 'l1 num', title: nt.label, text: isNum(nt.score) ? String(nt.score) : 'not ranked' }), h('div', { class: 'l2', title: nt.drug, text: clip(nt.drug, 26) })] : h('span', { class: 'muted', text: '–' })),
            h('td', { class: 'when', title: r.nextEvent, text: has(r.nextEvent) ? clip(r.nextEvent, 70) : '–' }));
          var toggle = function () { candState.open[r.ticker] = !candState.open[r.ticker]; again(); };
          tr.addEventListener('click', function (e) { if (!e.target.closest('a')) toggle(); });
          tr.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === tr) { e.preventDefault(); toggle(); } });
          tbody.appendChild(tr);
          if (open) tbody.appendChild(h('tr', { class: 'fp-detail' }, h('td', { colspan: String(cols.length) }, candDetail(r))));
        });
        if (col) root.appendChild(h('p', { class: 'note' }, 'Sorted by ' + col.label.toLowerCase() + '. ', h('button', { type: 'button', class: 'linkish', 'data-fk': 'cand-default', text: 'Back to the default order', onclick: function () { candState.key = null; again(); } }), ' (by group, then by the gap after spending, largest first).'));
        root.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, thead), tbody)));
      }
    }
    if (nsc.length) root.appendChild(section('Found but not screened', nsc.length + (nsc.length === 1 ? ' more company' : ' more companies') + ' were picked out in the sweep and not given a quick value, with the reason.',
      list(nsc.map(function (x) { return [x.ticker, x.name].filter(has).join(', ') + (has(x.exchange) ? ' (' + x.exchange + ')' : '') + ' · ' + (x.areaLabel || areaName[x.area] || x.area || '–') + (has(x.drug) ? ' · ' + x.drug : '') + (has(x.why) ? ': ' + x.why : ''); }))));
    root.appendChild(h('p', { class: 'note' }, 'How the sweep was run and how each figure is worked out is on the ', h('a', { href: '#/method', text: 'Method' }), ' tab. Research for discussion, not investment advice.'));
    mount(root, 'candidates');
  }

  var coverageView = window.createCoverageView({h, mount, fmtM, fmtPrice, fmtDate, withLive, valuationOf, hasEdits, companies: COMPANIES, data: BT});
  var opportunityView = window.createOpportunityView({
    h, mount, fmtM, fmtPrice, fmtSignedPrice, fmtDate, fmtPct, parseISO, today, withLive, valuationOpts, hasEdits,
    companies: COMPANIES, data: BT.opportunities
  });

  var analysisView = window.createAnalysisView({
    h, mount, go, fmtM, fmtPrice, fmtSignedPrice, fmtDate, fmtPct, clip, shortIndication,
    withLive, valuationOpts, keyCatalysts, hasEdits, sourceList,
    companies: COMPANIES, categories: CATEGORIES, changes: BT.changes || [], entries: BT.opportunities.entries
  });

  var independentView = window.createIndependentView({
    h, mount, clickable, fmtM, fmtPrice, fmtDate, withLive, valuationOf, hasEdits,
    companies: COMPANIES, data: BT.independent, coverage: BT.coverage
  });

  var mispricingView = window.createMispricingView({
    h, mount, go, clickable, fmtM, fmtPrice, fmtDate, withLive, valuationOpts, hasEdits,
    companies: COMPANIES, data: BT.independent
  });

  var reviewView = window.createReviewView({
    h, mount, go, fmtM, fmtPrice, fmtDate, withLive, valuationOf, hasEdits, companies: COMPANIES, data: BT
  });

  // Three checks beside the valuations: reported sales against what the price needs, changes to trial records, and what owners did.
  var QUICK = (BT.value || {}).firstPass || [], CANDIDATE_ROWS = (BT.candidates || {}).companies || [];
  var paceView = window.createPaceView({ h, mount, clickable, fmtM, fmtPrice, fmtDate, withLive, valuationOpts, hasEdits, companies: COMPANIES, data: BT.pace });
  var trialChangesView = window.createTrialChangesView({ h, mount, fmtDate, companies: COMPANIES, quick: QUICK, data: BT.trialChanges });
  var ownersView = window.createOwnersView({ h, mount, fmtM, fmtPrice, fmtDate, withLive, valuationOf, companies: COMPANIES, quick: QUICK, candidates: CANDIDATE_ROWS, data: BT.owners });
  // ---------- router ----------
  // Ask Claude (js/ask.js, js/ask-view.js): questions about the tracker, answered through the Claude API with the reader's own key.
  // Its figures are worked out at the snapshot's prices, so the dates it quotes hold when live quotes are on. A host that serves
  // the page without those two files simply has no Ask tab.
  var askView = window.createAskView && window.Ask ? window.createAskView({
    h: h, mount: mount, companies: COMPANIES, byTicker: byTicker, meta: META, upcoming: upcoming, leadAsset: leadAsset, hasEdits: hasEdits,
    valuationOf: function (c) { return RNPV.valueCompany(c, valuationOpts(c)); },
    editsKey: function () { return JSON.stringify(store); }
  }) : null;
  if (!askView) Array.prototype.forEach.call(document.querySelectorAll('.tab[data-tab="ask"]'), function (t) { t.hidden = true; });

  function route() {
    if (EMBEDDED && route.lastHash != null) seenScroll[routeKey(route.lastHash)] = window.scrollY;   // the view being left is still on screen here
    var parts = location.hash.replace(/^#\/?/, '').split('/').map(function (p) { try { return decodeURIComponent(p); } catch (e) { return p; } });
    var keepScroll = route.last === parts[0] + '/' + (parts[1] || '');
    route.last = parts[0] + '/' + (parts[1] || '');
    // A deep link opens its drug row once, on arrival. Later re-renders of the same
    // address (quote refreshes) leave rows the way the reader set them.
    var arrived = route.lastHash !== location.hash;
    route.lastHash = location.hash;
    var oldCalendar = parts[0] === 'companies' && parts[1] === 'calendar';   // the calendar's address before the catalyst list had its own tab
    if (parts[0] !== 'company') {
      listFrom = parts[0] === 'value' ? { href: '#/value', text: '← Value screen', tab: 'value' }
        : parts[0] === 'coverage' ? { href: location.hash, text: '← Coverage', tab: 'coverage' }
        : parts[0] === 'opportunities' ? { href: location.hash, text: '← Scientific opportunities', tab: 'opportunities' }
        : parts[0] === 'analysis' ? { href: location.hash, text: '← Catalyst analysis', tab: 'analysis' }
        : parts[0] === 'independent' ? { href: location.hash, text: '← Independent valuation', tab: 'independent' }
        : parts[0] === 'mispricing' ? { href: location.hash, text: '← Mispricing analysis', tab: 'mispricing' }
        : parts[0] === 'conviction' ? { href: location.hash, text: '← Conviction', tab: 'conviction' }
        : parts[0] === 'predictions' ? { href: location.hash, text: '← Prediction history', tab: 'predictions' }
        : parts[0] === 'ai' ? { href: '#/ai', text: '← AI biotechs', tab: 'ai' }
        : parts[0] === 'price-check' ? { href: '#/price-check', text: '← Price check', tab: 'price-check' }
        : parts[0] === 'pace' ? { href: '#/pace', text: '← Sales pace', tab: 'pace' }
        : parts[0] === 'trial-changes' ? { href: '#/trial-changes', text: '← Trial record changes', tab: 'trial-changes' }
        : parts[0] === 'owners' ? { href: '#/owners', text: '← Owners', tab: 'owners' }
        : parts[0] === 'candidates' ? { href: '#/candidates', text: '← Candidates', tab: 'candidates' }
        : parts[0] === 'ask' ? { href: location.hash, text: '← Ask Claude', tab: 'ask' }
        : parts[0] === 'catalyst' && parts[1] === 'events' ? { href: '#/catalyst/events' + (parts[2] ? '/' + encodeURIComponent(parts[2]) : ''), text: '← Event brief', tab: 'catalyst' }
        : parts[0] === 'catalyst' || oldCalendar ? { href: '#/catalyst' + (parts[1] === 'calendar' ? '/calendar' : ''), text: parts[1] === 'calendar' ? '← Catalyst calendar' : '← Catalyst list', tab: 'catalyst' }
        : null;
    }
    switch (parts[0]) {
      case 'company': viewCompany(parts[1], arrived ? parts[2] : null); break;
      case 'catalyst': viewCatalyst(parts[1], parts[2]); break;
      case 'categories': viewCategories(parts[1]); break;
      case 'category': viewCategory(parts[1]); break;
      case 'value': viewValue(); break;
      case 'price-check': viewPriceCheck(); break;
      case 'pace': paceView.view(); break;
      case 'trial-changes': trialChangesView.view(); break;
      case 'owners': ownersView.view(); break;
      case 'watch': viewWatch(); break;
      case 'mechanisms': viewMechanisms(parts[1]); break;
      case 'ai': viewAI(); break;
      case 'coverage': coverageView.view(parts[1],parts[2]); break;
      case 'opportunities': opportunityView.view(parts[1]); break;
      case 'analysis': analysisView.view(parts[1], parts[2], parts[3]); break;
      case 'independent': independentView.view(parts[1], parts[2], parts[3]); break;
      case 'mispricing': mispricingView.view(parts[1], parts[2]); break;
      case 'conviction': reviewView.dashboard(parts[1]); break;
      case 'predictions': reviewView.history(parts[1],parts[2]); break;
      case 'candidates': viewCandidates(); break;
      case 'changes': viewChanges(); break;
      case 'all-changes': case 'weekly': viewAllChanges(); break;   // 'weekly' is the tab's address before it became one running list
      case 'judgment': viewJudgment(); break;
      case 'method': viewMethod(); break;
      case 'ask': if (askView) askView.view(parts[1]); else viewCompanies(); break;
      default: if (oldCalendar) viewCatalyst('calendar'); else viewCompanies();
    }
    // Arrived by the terminal's Back or Forward, not by a click here: return to where this view was left.
    var back = EMBEDDED && arrived && !ownMove ? seenScroll[routeKey(location.hash)] : null;
    ownMove = false;
    if (back != null) window.scrollTo(0, back);
    else if ((!keepScroll || (['analysis','mispricing'].includes(parts[0]) && arrived)) && !(parts[0] === 'company' && parts[2] && arrived)) window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  // A plain link to a route (<a href="#/...">) would add a history entry in the frame: replace instead (see EMBEDDED). A click with a
  // modifier key or another mouse button is left alone, so a route can still be opened in a new tab.
  if (EMBEDDED) document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href^="#/"]') : null;
    if (!a || a.target) return;
    e.preventDefault();
    go(a.getAttribute('href'));
  });

  // ---------- tooltips for abbreviated headers ----------
  function showTip(target) {
    tipEl.textContent = target.getAttribute('data-tip');
    tipEl.hidden = false;
    var r = target.getBoundingClientRect(), w = tipEl.offsetWidth, hgt = tipEl.offsetHeight;
    var left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    var top = r.bottom + 8 + hgt > window.innerHeight ? r.top - hgt - 8 : r.bottom + 8;
    tipEl.style.left = left + 'px';
    tipEl.style.top = top + 'px';
  }
  function hideTip() { tipEl.hidden = true; }
  document.addEventListener('mouseover', function (e) { var t = e.target.closest && e.target.closest('[data-tip]'); if (t) showTip(t); else hideTip(); });
  document.addEventListener('focusin', function (e) {
    var el = e.target;
    var t = el.closest && el.closest('[data-tip]');
    if (!t && el.tagName === 'TH' && el.querySelector) t = el.querySelector('[data-tip]'); // focusable header with a tip inside
    if (t) showTip(t);
  });
  document.addEventListener('focusout', hideTip);
  window.addEventListener('scroll', hideTip, { passive: true });

  // ---------- live quotes ----------
  // Standalone (node server.mjs): the tracker's own proxy, api/quotes next to the page (Yahoo, delayed). Inside the terminal: the terminal's
  // /api/quotes (real time, one exchange). Both answer { quotes: { TICKER: { price } } }; any other answer leaves the snapshot prices.
  var QUOTES_URL = IN_TERMINAL ? '/api/quotes' : 'api/quotes';
  var QUOTES_PER_REQUEST = 50;   // the terminal's endpoint takes at most 60 symbols a request, the standalone server 80
  function refreshQuotes() {
    if (!/^https?:$/.test(location.protocol) || !COMPANIES.length) return;
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 9000);
    var tickers = COMPANIES.map(function (c) { return c.ticker; }), requests = [];
    for (var i = 0; i < tickers.length; i += QUOTES_PER_REQUEST) {
      requests.push(fetch(QUOTES_URL + '?symbols=' + encodeURIComponent(tickers.slice(i, i + QUOTES_PER_REQUEST).join(',')), ctl ? { signal: ctl.signal } : undefined)
        .then(function (r) { return r.ok ? r.json() : null; }));
    }
    // A request the server refused counts as no quotes for its companies; one that failed outright (network, timeout) leaves the page as it was.
    Promise.all(requests)
      .then(function (answers) {
        clearTimeout(timer);
        var quotes = {}, times = [], source = '';
        answers.forEach(function (j) {
          if (!j || !j.quotes) return;
          Object.keys(j.quotes).forEach(function (t) { quotes[t] = j.quotes[t]; });
          var at = Date.parse(j.oldestFetchedAt || j.fetchedAt || j.asof || '');
          if (!isNaN(at)) times.push(at);
          if (!source && j.source) source = String(j.source);
        });
        var wasOn = LIVE.on;
        LIVE.quotes = quotes;
        var usable = COMPANIES.map(function (c) { return liveQuote(c); }).filter(Boolean);
        if (!usable.length) {
          LIVE.on = false; LIVE.quotes = {}; LIVE.count = 0; LIVE.source = '';
          if (wasOn) LIVE.redraw = true;   // back on the snapshot: the prices on the page need redrawing too
        } else {
          // Counted as live: quotes from the latest trading day in the answer. An older last trade is still shown, under its own date.
          var newest = usable.map(function (q) { return q.day || ''; }).sort().pop();
          LIVE.on = true;
          LIVE.count = usable.filter(function (q) { return !q.day || q.day === newest; }).length;
          LIVE.source = source;
          // Show when the quotes were actually fetched from the feed (the oldest answer), not when the server answered.
          var d = new Date(times.length ? Math.min.apply(null, times) : Date.now());
          LIVE.at = d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2);
          LIVE.redraw = true;
        }
        // Redraw the page, unless a field is being edited (a redraw would drop what is being typed): then the redraw stays owed.
        var editing = document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
        if (LIVE.redraw && !editing) rerender(route); else renderMeta();
      })
      .catch(function () { clearTimeout(timer); });
  }

  route();
  refreshQuotes();
  setInterval(function () { if (!document.hidden) refreshQuotes(); }, 5 * 60 * 1000);
})();
