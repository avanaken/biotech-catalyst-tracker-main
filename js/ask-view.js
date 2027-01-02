/*
 * Ask Claude: the page. Questions about the tracker, answered by Claude through the Claude API.
 *
 * The site is a set of static files with no server of its own, so the request goes straight from this browser to
 * api.anthropic.com with the reader's own API key. The key is typed here once and kept in this browser (localStorage);
 * it is never part of the site's files and goes nowhere but the API. Anyone else who opens the site has no key and gets
 * the setup card. What is sent, and how the reply is read, is in js/ask.js.
 */
window.createAskView = function (ui) {
  'use strict';
  var h = ui.h, mount = ui.mount, A = window.Ask;
  var KEY = 'bt.ask.key', MODEL = 'bt.ask.model', CHAT = 'bt.ask.chat';
  var KEEP_CHARS = 1200000;   // the most of a conversation this browser is asked to keep (the edits to assumptions share the same store)
  var LONG_TOKENS = 150000;   // past this, the page suggests a new conversation
  var built = null;           // { key, index, system }: the same text until the day or the reader's edits change, so the API can reuse its copy
  var running = null;         // the request in flight: { stop() }
  var root = null, focus = null, draft = '', problem = '', lost = null, liveEl = null;
  var chat = load() || fresh();

  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) {
    try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; }
    catch (e) { try { localStorage.removeItem(k); } catch (e2) { /* storage is off */ } return false; }
  }
  function fresh() { return { model: A.modelOf(get(MODEL)).id, api: [], turns: [], attached: [] }; }
  function load() {
    try {
      var c = JSON.parse(get(CHAT) || 'null');
      return c && Array.isArray(c.api) && Array.isArray(c.turns) && Array.isArray(c.attached) && A.modelOf(c.model).id === c.model ? c : null;
    } catch (e) { return null; }
  }
  // The conversation comes back when the app is reopened. One too long to keep is dropped from the store, not cut.
  function save() { var s = JSON.stringify(chat); set(CHAT, chat.turns.length && s.length <= KEEP_CHARS ? s : null); }
  function todayISO() { var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  function context() {
    var day = todayISO(), key = day + '|' + (ui.editsKey ? ui.editsKey() : '');
    if (!built || built.key !== key) {
      built = { key: key, index: A.buildIndex(ui.companies),
        system: A.systemText({ companies: ui.companies, valuationOf: ui.valuationOf, upcoming: ui.upcoming, leadAsset: ui.leadAsset, meta: ui.meta, today: day }) };
    }
    return built;
  }
  function num(n) { return String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function onPage() { return !!(root && root.isConnected); }
  function nearEnd() { return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 180; }
  function toEnd() { window.scrollTo(0, document.documentElement.scrollHeight); }

  // ---------- Markdown tree (js/ask.js) to elements: no HTML strings anywhere ----------
  function inl(nodes) {
    return (nodes || []).map(function (n) {
      if (n.t === 'text') return n.v;
      if (n.t === 'code') return h('code', { text: n.v });
      if (n.t === 'b') return h('strong', null, inl(n.c));
      if (n.t === 'i') return h('em', null, inl(n.c));
      if (n.t === 'a') return h('a', n.href.charAt(0) === '#' ? { href: n.href } : { href: n.href, target: '_blank', rel: 'noopener noreferrer' }, inl(n.c));
      return '';
    });
  }
  function items(list) { return list.map(function (it) { return h('li', null, inl(it.c), it.sub && it.sub.length ? h('ul', null, items(it.sub)) : null); }); }
  function blocks(tree) {
    return (tree || []).map(function (b) {
      if (b.t === 'p') return h('p', null, inl(b.c));
      if (b.t === 'h') return h('h3', { class: 'ask-h' }, inl(b.c));
      if (b.t === 'hr') return h('hr');
      if (b.t === 'pre') return h('pre', { text: b.v });
      if (b.t === 'ul') return h('ul', null, items(b.items));
      if (b.t === 'ol') return h('ol', b.start > 1 ? { start: String(b.start) } : null, items(b.items));
      if (b.t === 'table') {
        return h('div', { class: 'ask-table' }, h('table', { class: 'grid' },
          h('thead', null, h('tr', null, b.head.map(function (c) { return h('th', null, inl(c)); }))),
          h('tbody', null, b.rows.map(function (r) { return h('tr', null, r.map(function (c) { return h('td', null, inl(c)); })); }))));
      }
      return null;
    });
  }
  function fill(el, text) { el.textContent = ''; blocks(A.markdown(text)).forEach(function (n) { if (n) el.appendChild(n); }); }

  // ---------- the page ----------
  function view(ticker) {
    var t = String(ticker || '').toUpperCase(), f = ui.byTicker[t] ? t : null;
    // The page redrawing itself for new prices: nothing here shows one, so what is on screen (and half typed) stays.
    if (onPage() && f === focus) { mount(root, 'ask'); return; }
    focus = f;
    root = h('div', { class: 'ask' });
    draw();
    mount(root, 'ask');
  }
  function draw() {
    if (!root) return;
    var key = get(KEY), c = focus && chat.attached.indexOf(focus) < 0 ? ui.byTicker[focus] : null;
    root.textContent = '';
    liveEl = null;
    root.appendChild(h('div', { class: 'page-head' }, h('h1', { text: 'Ask Claude' }), h('span', { class: 'sub', text: 'Questions about the tracker, answered from its records' })));
    if (!key) { root.appendChild(setupCard()); root.appendChild(note()); return; }
    var log = h('div', { class: 'ask-log' });
    chat.turns.forEach(function (turn) { log.appendChild(turnEl(turn)); });
    if (lost) log.appendChild(lostEl());
    root.appendChild(log);
    var last = chat.turns[chat.turns.length - 1];
    if (last && last.usage && last.usage.input > LONG_TOKENS) root.appendChild(h('p', { class: 'ask-small', text: 'This conversation now sends about ' + num(last.usage.input) + ' tokens with each question. A new conversation (under Settings) costs less.' }));
    if (problem) root.appendChild(h('p', { class: 'ask-problem', role: 'alert', text: problem }));
    if (c) root.appendChild(h('p', { class: 'ask-about' }, 'About ', h('a', { href: '#/company/' + encodeURIComponent(c.ticker), text: c.name }), ' (' + c.ticker + '): its record goes with your next question.'));
    if (!chat.turns.length && !running) root.appendChild(suggestions(c));
    root.appendChild(form());
    root.appendChild(settings());
    root.appendChild(note());
  }
  function turnEl(turn) {
    if (turn.role === 'user') {
      var sent = (turn.attached || []).map(function (a) { return a.ticker + (a.condensed ? ' (shortened)' : ''); });
      return h('div', { class: 'ask-turn user' }, h('div', { class: 'ask-q', text: turn.text }),
        sent.length ? h('div', { class: 'ask-meta', text: 'Sent with it: the record' + (sent.length > 1 ? 's' : '') + ' of ' + sent.join(', ') }) : null);
    }
    var body = h('div', { class: 'ask-a' });
    if (turn.pending) { liveEl = body; if (turn.text) fill(body, turn.text); else body.appendChild(h('p', { class: 'ask-wait', text: turn.status || 'Sending' })); }
    else fill(body, turn.text);
    var bits = [];
    if (turn.model) bits.push(turn.stoodIn ? A.modelLabel(turn.model) + ' (in place of ' + A.modelLabel(turn.asked) + ')' : A.modelLabel(turn.model));
    if (turn.usage) bits.push(num(turn.usage.input) + ' tokens read' + (turn.usage.cached ? ' (' + num(turn.usage.cached) + ' reused)' : '') + ', ' + num(turn.usage.output) + ' written');
    if (turn.cut) bits.push('cut off at the length limit');
    return h('div', { class: 'ask-turn assistant' }, body, bits.length ? h('div', { class: 'ask-meta', text: bits.join(' · ') }) : null);
  }
  function lostEl() {
    var body = h('div', { class: 'ask-a' });
    fill(body, lost.text);
    return h('div', { class: 'ask-turn assistant lost' }, body, h('div', { class: 'ask-meta', text: 'Unfinished answer to "' + lost.question + '". It is not part of the conversation: ask again for the whole answer.' }));
  }
  function suggestions(c) {
    var list = c ? ['Summarise the case for and against ' + c.name, 'What has to go right for ' + c.name + ' to be worth its price?', 'What are the next events for ' + c.name + ', and what would each change?']
      : ['Which companies are priced below their value after costs?', 'What events are due in the next 30 days?', 'Which companies have the widest gap between price and model value?'];
    return h('div', { class: 'ask-suggest' }, list.map(function (q) { return h('button', { type: 'button', class: 'ask-chip', text: q, onclick: function () { send(q); } }); }));
  }
  function form() {
    var box = h('textarea', { class: 'ask-box', rows: '2', 'data-fk': 'ask-box', placeholder: 'Ask about a company, a drug or the whole list', 'aria-label': 'Your question', enterkeyhint: 'send' });
    box.value = draft;
    box.addEventListener('input', function () { draft = box.value; });
    box.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } });
    function go() { if (running || !box.value.trim()) return; var q = box.value; draft = ''; send(q); }
    var btn = running ? h('button', { type: 'button', class: 'btn ask-send', text: 'Stop', onclick: function () { if (running) running.stop(); } })
      : h('button', { type: 'submit', class: 'btn ask-send', text: 'Send' });
    return h('form', { class: 'ask-form', onsubmit: function (e) { e.preventDefault(); go(); } }, box, btn);
  }
  function settings() {
    var pick = h('select', { 'aria-label': 'Model', onchange: function (e) { set(MODEL, e.target.value); newChat(); } },
      A.MODELS.map(function (m) { return h('option', { value: m.id, text: m.name + ' (' + m.note + ')' }); }));
    pick.value = chat.model;
    return h('details', { class: 'ask-settings' }, h('summary', { text: 'Settings' }),
      h('label', null, 'Model ', pick),
      h('p', { class: 'ask-small', text: 'Changing the model starts a new conversation. Each question sends Claude one line for every company, the upcoming events, and the record of each company you name by ticker, name or drug (up to ' + A.MAX_ATTACH + '). Opening Ask from a company\'s page sends that company\'s record.' }),
      h('p', { class: 'ask-small', text: 'If Claude\'s safeguards decline a question, the API may pass it to another Claude model. The line under the answer then names the model that wrote it.' }),
      h('div', { class: 'ask-row' },
        h('button', { type: 'button', class: 'btn', text: 'New conversation', onclick: newChat }),
        h('button', { type: 'button', class: 'btn', text: 'Remove the key from this device', onclick: function () { if (running) running.stop(); set(KEY, null); draw(); } })));
  }
  function note() { return h('p', { class: 'ask-note', text: 'Answers are written by Claude from the tracker\'s records and can be wrong: check the company page before relying on a figure. Research for discussion, not investment advice.' }); }
  function setupCard() {
    var input = h('input', { type: 'password', class: 'ask-key', placeholder: 'Claude API key', 'aria-label': 'Claude API key', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
    var msg = h('p', { class: 'ask-problem', role: 'alert', hidden: true });
    function keep(e) {
      e.preventDefault();
      var v = input.value.trim();
      if (!v) { msg.hidden = false; msg.textContent = 'Paste a key first.'; return; }
      if (!set(KEY, v)) { msg.hidden = false; msg.textContent = 'This browser would not keep the key (its storage is off or full).'; return; }
      input.value = ''; problem = ''; draw();
    }
    return h('form', { class: 'ask-setup', onsubmit: keep },
      h('p', null, 'Ask sends your questions to Claude through the Claude API, with your own API key. The key is kept in this browser on this device and goes only to Anthropic\'s API (api.anthropic.com). It is not part of the site, so nobody else who opens the site can use it.'),
      h('p', null, 'API use is billed to a Claude Console account, apart from a Claude plan. ',
        h('a', { href: 'https://platform.claude.com/keys/api-keys', target: '_blank', rel: 'noopener noreferrer', text: 'Create a key in the Claude Console' }),
        '. A key made for this app, in a workspace with a monthly spend limit, is the safer choice: anyone who can open this browser can use the key.'),
      h('div', { class: 'ask-row' }, input, h('button', { type: 'submit', class: 'btn', text: 'Keep on this device' })),
      msg);
  }
  function newChat() { if (running) running.stop(); chat = fresh(); problem = ''; lost = null; save(); if (onPage()) draw(); }

  // ---------- asking ----------
  function send(question) {
    question = String(question || '').trim();
    var key = get(KEY);
    if (!question || running || !key) return;
    var ctx = context(), want = [];
    if (focus) want.push(focus);
    A.matchCompanies(question, ctx.index, A.MAX_ATTACH).forEach(function (t) { if (want.indexOf(t) < 0) want.push(t); });
    want = want.filter(function (t) { return ui.byTicker[t] && chat.attached.indexOf(t) < 0; }).slice(0, A.MAX_ATTACH);
    var records = want.map(function (t) {
      var c = ui.byTicker[t], val = null;
      try { val = ui.valuationOf(c); } catch (e) { /* the record still goes, without the model's figures */ }
      return A.companyRecord(c, val, null, ui.hasEdits && ui.hasEdits(t) ? 'The reader has changed some of this company\'s assumptions in this browser. The model values here include those changes.' : '');
    });
    var asked = { role: 'user', text: question, attached: records.map(function (r) { return { ticker: r.ticker, condensed: r.condensed }; }) };
    var answer = { role: 'assistant', text: '', pending: true, status: 'Sending' };
    chat.api.push({ role: 'user', content: A.userContent(question, records) });
    chat.turns.push(asked, answer);
    want.forEach(function (t) { chat.attached.push(t); });
    problem = ''; lost = null;

    var req = A.buildRequest(chat.model, ctx.system, chat.api), ctl = new AbortController(), reply = A.newReply(), queued = false;
    req.headers['x-api-key'] = key;
    running = { stop: function () { ctl.abort(); } };
    if (onPage()) { draw(); toEnd(); }

    function show() {
      queued = false;
      if (!liveEl || !onPage() || !answer.pending) return;
      var stick = nearEnd();
      if (answer.text) fill(liveEl, answer.text); else { liveEl.textContent = ''; liveEl.appendChild(h('p', { class: 'ask-wait', text: answer.status })); }
      if (stick) toEnd();
    }
    function later() { if (!queued) { queued = true; setTimeout(show, 80); } }
    // Take the question back out, so the next request holds only what Claude has answered. What had arrived of the answer can stay on screen.
    function undo(why, keepText) {
      running = null;
      chat.api.pop();
      want.forEach(function (t) { var i = chat.attached.indexOf(t); if (i >= 0) chat.attached.splice(i, 1); });
      var at = chat.turns.indexOf(asked); if (at >= 0) chat.turns.splice(at, 2);
      lost = keepText && answer.text.trim() ? { question: question, text: answer.text } : null;
      draft = question; problem = why; save();
      if (onPage()) draw();
    }
    function done() {
      var r = A.finishReply(reply);
      if (!reply.message || !reply.done) { undo('The connection dropped before the answer finished. Your question is back in the box.', true); return; }
      if (r.stopReason === 'refusal') {
        var d = r.stopDetails || {};
        undo('Claude declined this question' + (d.explanation ? ': ' + String(d.explanation).replace(/\.$/, '') : '') + '. Wording it differently may help, and so may another model (under Settings). Your question is back in the box.', false);
        return;
      }
      running = null;
      chat.api.push({ role: 'assistant', content: r.content });
      delete answer.pending; delete answer.status;
      answer.text = r.text || '(Claude sent no text.)'; answer.usage = r.usage; answer.cut = r.stopReason === 'max_tokens' || r.stopReason === 'model_context_window_exceeded';
      answer.model = r.model; answer.asked = chat.model; answer.stoodIn = !!r.model && r.model.indexOf(chat.model) !== 0;
      save();
      if (onPage()) { var stick = nearEnd(); draw(); if (stick) toEnd(); }
    }
    fetch(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(req.body), signal: ctl.signal }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          var j = null; try { j = JSON.parse(t); } catch (e) { /* not JSON */ }
          throw A.ApiError(j && j.error && j.error.type, (j && j.error && j.error.message) || t.slice(0, 300), res.status);
        });
      }
      var reader = res.body.getReader(), dec = new TextDecoder();
      var parser = A.sseParser(function (ev) {
        var s = A.applyEvent(reply, ev);
        if (!s) return;
        if (s.text) answer.text += s.text;
        else if (s.thinking) answer.status = 'Thinking';
        else if (s.fallback != null) answer.status = 'Passed to another model';
        later();
      });
      answer.status = 'Waiting for Claude'; later();
      return (function pump() {
        return reader.read().then(function (r) {
          if (r.done) { parser.push(dec.decode()); parser.end(); return null; }
          parser.push(dec.decode(r.value, { stream: true }));
          return pump();
        });
      })();
    }).then(done, function (err) {
      if (err && err.name === 'AbortError') undo('Stopped. Your question is back in the box.', true);
      else if (err && (err.status || err.apiType)) undo(A.explainError(err.status, err.apiType, err.message), !err.status);
      else undo('Could not reach the Claude API. Check the connection and try again. Your question is back in the box.', true);
    });
  }

  return { view: view };
};
