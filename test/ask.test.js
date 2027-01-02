const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const A = require('../js/ask'), model = require('../js/rnpv');

const ctx = { window: {} };
for (const file of ['companies', 'meta']) vm.runInNewContext(fs.readFileSync(require.resolve('../data/' + file + '.js'), 'utf8'), ctx);
const data = ctx.window.BT, companies = data.companies;
const TODAY = '2026-12-19';
const ui = {
  companies, meta: data.meta, today: TODAY,
  valuationOf: (c) => model.valueCompany(c),
  upcoming: (c) => (c.catalysts || []).filter((k) => (k.windowEnd || k.date || '') >= TODAY).sort((a, b) => String(a.date).localeCompare(String(b.date))),
  leadAsset: (c, val) => (c.assets || []).slice().sort((a, b) => ((val.byId[b.id] || {}).rNPV || 0) - ((val.byId[a.id] || {}).rNPV || 0))[0] || null
};

// ---------- the request ----------
test('the request follows the Messages API and never carries a key', () => {
  const r = A.buildRequest('claude-opus-5-5', 'SYSTEM', [{ role: 'user', content: 'hi' }]);
  assert.equal(r.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(r.headers['anthropic-version'], '2026-10-21');
  assert.equal(r.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(r.headers['content-type'], 'application/json');
  assert.ok(!Object.keys(r.headers).some((k) => /key|authorization/i.test(k)), 'the page adds the key when it sends');
  assert.equal(r.body.model, 'claude-opus-5-5');
  assert.equal(r.body.stream, true);
  assert.deepEqual(r.body.thinking, { type: 'adaptive' });
  assert.deepEqual(r.body.output_config, { effort: 'medium' });
  assert.deepEqual(r.body.cache_control, { type: 'ephemeral' });
  assert.deepEqual(r.body.system, [{ type: 'text', text: 'SYSTEM', cache_control: { type: 'ephemeral' } }]);
  assert.ok(r.body.max_tokens > 0);
  for (const gone of ['temperature', 'top_p', 'top_k', 'tools', 'tool_choice']) assert.ok(!(gone in r.body), gone + ' is not sent');
  assert.ok(!('budget_tokens' in r.body.thinking));
});

test('fallbacks are asked for only where the model has them', () => {
  for (const m of A.MODELS) {
    const r = A.buildRequest(m.id, 's', []);
    if (m.fallbacks) { assert.equal(r.body.fallbacks, 'default'); assert.equal(r.headers['anthropic-beta'], 'server-side-fallback-2026-07-01'); }
    else { assert.ok(!('fallbacks' in r.body)); assert.ok(!('anthropic-beta' in r.headers)); }
  }
  assert.equal(A.MODELS[0].id, 'claude-opus-5-5', 'Claude Opus 5.5 is the default');
  assert.equal(A.modelOf('no-such-model').id, 'claude-opus-5-5');
  assert.equal(A.modelOf('claude-haiku-5-5').fallbacks, false);
});

// ---------- the streamed reply ----------
const sse = (events) => events.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('');
function run(events, chunk) {
  const reply = A.newReply(), seen = [], text = sse(events);
  const p = A.sseParser((ev) => { const s = A.applyEvent(reply, ev); if (s) seen.push(s); });
  for (let i = 0; i < text.length; i += chunk) p.push(text.slice(i, i + chunk));
  p.end();
  return { reply, seen, done: A.finishReply(reply) };
}
const PLAIN = [
  { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 40, cache_read_input_tokens: 30000, cache_creation_input_tokens: 500, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'ping' },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG==' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Spruce is ' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'priced below "value"\nafter costs.' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_details: null }, usage: { output_tokens: 212 } },
  { type: 'message_stop' }
];

test('a streamed reply reads the same however the network cuts it up', () => {
  for (const chunk of [1, 7, 64, 100000]) {
    const { reply, seen, done } = run(PLAIN, chunk);
    assert.equal(done.text, 'Spruce is priced below "value"\nafter costs.');
    assert.equal(reply.done, true);
    assert.equal(done.stopReason, 'end_turn');
    assert.equal(done.model, 'claude-opus-5-5');
    assert.deepEqual(done.usage, { input: 30540, cached: 30000, output: 212 });
    assert.deepEqual(done.content[0], { type: 'thinking', thinking: '', signature: 'SIG==' }, 'the thinking block goes back as it came');
    assert.equal(done.content[1].type, 'text');
    assert.ok(seen.some((s) => s.thinking) && seen.filter((s) => s.text).length === 2);
  }
});

test('carriage returns and comment lines in the stream are tolerated', () => {
  const reply = A.newReply(), p = A.sseParser((ev) => A.applyEvent(reply, ev));
  p.push(': keep-alive\r\n\r\n' + sse(PLAIN).replace(/\n/g, '\r\n'));
  p.end();
  assert.equal(A.finishReply(reply).text, 'Spruce is priced below "value"\nafter costs.');
});

test('a stream that stops early is not taken for an answer', () => {
  const { reply } = run(PLAIN.slice(0, 7), 50);
  assert.equal(reply.done, false);
});

test('an error sent inside the stream is raised with the API\'s own type', () => {
  const reply = A.newReply();
  A.applyEvent(reply, PLAIN[0]);
  assert.throws(() => A.applyEvent(reply, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), (e) => e.apiType === 'overloaded_error' && /Overloaded/.test(e.message));
});

test('a refusal is reported as one, with its details', () => {
  const { done } = run([PLAIN[0], { type: 'message_delta', delta: { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'bio', explanation: 'Declined.' } }, usage: { output_tokens: 0 } }, { type: 'message_stop' }], 33);
  assert.equal(done.stopReason, 'refusal');
  assert.equal(done.stopDetails.category, 'bio');
  assert.equal(done.text, '');
});

test('after a handoff to another model, only what the API asks for is sent back', () => {
  const fb = { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' }, trigger: { type: 'refusal', category: 'bio' } };
  const events = [
    PLAIN[0],
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: 'A' } }, { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'First part. ' } }, { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: fb }, { type: 'content_block_stop', index: 2 },
    { type: 'content_block_start', index: 3, content_block: { type: 'thinking', thinking: '', signature: 'B' } }, { type: 'content_block_stop', index: 3 },
    { type: 'content_block_start', index: 4, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 4, delta: { type: 'text_delta', text: 'Second part.' } }, { type: 'content_block_stop', index: 4 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } }, { type: 'message_stop' }
  ];
  const { done, seen } = run(events, 41);
  assert.equal(done.text, 'First part. Second part.');
  assert.equal(done.model, 'claude-opus-4-8', 'the handoff names who took over');
  assert.deepEqual(done.content.map((b) => b.type), ['text', 'fallback', 'thinking', 'text']);
  assert.deepEqual(done.content[1], fb, 'the marker is kept as it came');
  assert.equal(done.content[2].signature, 'B');
  assert.ok(seen.some((s) => s.fallback === 'claude-opus-4-8'));
  // a decline before any output: the marker comes first and everything after it is kept
  assert.deepEqual(A.echoContent([fb, { type: 'thinking', thinking: '', signature: 'C' }, { type: 'text', text: 'x' }]).map((b) => b.type), ['fallback', 'thinking', 'text']);
  // no handoff: nothing is dropped
  assert.equal(A.echoContent([{ type: 'thinking', thinking: '', signature: 'D' }, { type: 'text', text: 'x' }]).length, 2);
});

test('errors are explained in plain words, with what the API said', () => {
  assert.match(A.explainError(401, 'authentication_error', 'invalid x-api-key'), /did not accept this key.*invalid x-api-key/);
  assert.match(A.explainError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), /no credit/);
  assert.match(A.explainError(429, 'rate_limit_error', ''), /limit/);
  assert.match(A.explainError(529, 'overloaded_error', ''), /busy/);
  assert.match(A.explainError(null, 'overloaded_error', 'Overloaded'), /busy/);
  assert.match(A.explainError(404, 'not_found_error', 'model: x'), /cannot use this model/);
  // an account that takes no requests from a web page answers with a 401 too: the key is not the problem
  const blocked = A.explainError(401, 'authentication_error', 'CORS requests are not allowed for this Organization');
  assert.match(blocked, /does not take requests sent from a web page/);
  assert.doesNotMatch(blocked, /did not accept this key/);
});

test('any model that answers gets a readable name', () => {
  assert.equal(A.modelLabel('claude-opus-5-5'), 'Claude Opus 5.5');
  assert.equal(A.modelLabel('claude-opus-4-8'), 'Claude Opus 4.8');
  assert.equal(A.modelLabel('claude-sonnet-5'), 'Claude Sonnet 5');
  assert.equal(A.modelLabel('claude-opus-5-5-20261001'), 'Claude Opus 5.5');
  assert.equal(A.modelLabel(''), '');
});

// ---------- which companies a question names ----------
const FEW = [
  { ticker: 'SPRB', name: 'Spruce Biosciences, Inc.', assets: [{ drug: 'tralesinidase alfa', brand: 'none yet', codes: 'TA-ERT; AX 250' }] },
  { ticker: 'RLAY', name: 'Relay Therapeutics, Inc.', assets: [{ drug: 'zovegalisib', brand: '', codes: 'RLY-2608' }, { drug: 'lirafugratinib', brand: 'Lyrfigtu', codes: 'RLY-4008' }] },
  { ticker: 'RARE', name: 'Ultragenyx Pharmaceutical Inc.', assets: [{ drug: 'burosumab', brand: 'Crysvita (Kyowa Kirin)', codes: 'KRN23' }] },
  { ticker: 'UTHR', name: 'United Therapeutics Corporation', assets: [{ drug: 'treprostinil (inhaled)', brand: 'Tyvaso', codes: '' }] },
  { ticker: 'ARGX', name: 'argenx SE', oneLiner: 'argenx sells efgartigimod for rare autoimmune diseases.', assets: [{ drug: 'efgartigimod alfa', brand: 'Vyvgart', codes: 'ARGX-113' }] },
  { ticker: 'CGON', name: 'CG Oncology, Inc.', assets: [{ drug: 'cretostimogene grenadenorepvec', brand: '', codes: 'CG0070' }] },
  { ticker: 'DFTX', name: 'Definium Therapeutics, Inc. (formerly Mind Medicine (MindMed) Inc.)', assets: [{ drug: 'MM120 (lysergide D-tartrate)', brand: '', codes: 'MM120' }] },
  { ticker: 'ADCT', name: 'ADC Therapeutics SA', assets: [{ drug: 'Zynlonta (loncastuximab tesirine, CD19 antibody-drug conjugate), monotherapy', brand: '', codes: '' }] },
  { ticker: 'XYZA', name: 'Combo One Therapeutics', assets: [{ drug: 'alphamab plus pembrolizumab', brand: '', codes: 'XY-101' }] },
  { ticker: 'XYZB', name: 'Combo Two Therapeutics', assets: [{ drug: 'betamab plus pembrolizumab', brand: '', codes: 'XY-202' }] },
  { ticker: 'XYZC', name: 'Combo Three Therapeutics', assets: [{ drug: 'gammamab plus pembrolizumab', brand: '', codes: 'XY-303' }] }
];
const few = A.buildIndex(FEW), ask = (q, n) => A.matchCompanies(q, few, n);

test('a company is found by its ticker, its name or its drug', () => {
  assert.deepEqual(ask('what is the bear case on sprb?'), ['SPRB'], 'a ticker in lower case');
  assert.deepEqual(ask('Is $sprb cheap?'), ['SPRB']);
  assert.deepEqual(ask('Tell me about Spruce'), ['SPRB']);
  assert.deepEqual(ask('How does Ultragenyx compare with argenx?'), ['RARE', 'ARGX'], 'in the order they are named');
  assert.deepEqual(ask('what do you think of tralesinidase alfa'), ['SPRB'], 'a generic name');
  assert.deepEqual(ask('how are Tyvaso sales'), ['UTHR'], 'a brand');
  assert.deepEqual(ask('RLY-2608 data'), ['RLAY']);
  assert.deepEqual(ask('rly 2608 or rly2608?'), ['RLAY'], 'a code with or without its punctuation');
  assert.deepEqual(ask('united therapeutics outlook'), ['UTHR'], 'the full name in any case');
  assert.deepEqual(ask('cg oncology next readout'), ['CGON'], 'a name whose short form is too short to use');
  assert.deepEqual(ask('mindmed phase 3'), ['DFTX'], 'a former name');
});

test('ordinary words do not pull a company in', () => {
  assert.deepEqual(ask('which rare disease companies are cheap?'), [], 'rare is a word; RARE is a ticker');
  assert.deepEqual(ask('How does RARE compare?'), ['RARE']);
  assert.deepEqual(ask('is spruce a good wood'), [], 'a one-word name that is an ordinary word needs its capital');
  assert.deepEqual(ask('what about relay'), []);
  assert.deepEqual(ask('What about Relay?'), ['RLAY']);
  assert.deepEqual(ask('how big is the United States market'), [], 'United alone is not United Therapeutics');
  assert.deepEqual(ask('which ADC companies look cheap'), []);
  assert.deepEqual(ask('which companies have CD19 drugs for lung cancer'), [], 'descriptions in the drug fields are not names');
  assert.deepEqual(ask('pembrolizumab combinations'), [], 'a drug in three companies\' records points at none');
  assert.deepEqual(ask('Which companies are priced below their value after costs?'), []);
});

test('at most three companies a question, strongest match first', () => {
  assert.deepEqual(ask('compare tyvaso with SPRB, RLAY and ARGX'), ['SPRB', 'RLAY', 'ARGX'], 'a company named outranks one found by its drug');
  assert.equal(ask('SPRB RLAY ARGX CGON DFTX').length, 3);
  assert.equal(ask('SPRB RLAY ARGX CGON DFTX', 5).length, 5);
});

test('on the real records every ticker finds its own company, and a plain question finds none', () => {
  const index = A.buildIndex(companies);
  for (const c of companies) assert.ok(A.matchCompanies('What about ' + c.ticker + '?', index).includes(c.ticker), c.ticker);
  for (const c of companies) {
    const full = String(c.name).replace(/\([^)]*\)/g, ' ').replace(/[,.]/g, ' ');
    assert.ok(A.matchCompanies('Tell me about ' + full + ' please', index, 5).includes(c.ticker), 'full name: ' + c.name);
  }
  for (const q of ['Which companies are priced below their value after costs?', 'What events are due in the next 30 days?', 'Which companies have the widest gap between price and model value?', 'which rare disease or lung cancer names look cheap in the united states']) {
    assert.deepEqual(A.matchCompanies(q, index), [], q);
  }
});

// ---------- the text sent to Claude ----------
test('the system text has one line for every company and the dates', () => {
  const s = A.systemText(ui), lines = s.split('\n');
  const from = lines.findIndex((l) => l === '## Companies'), to = lines.findIndex((l) => /^## Calendar/.test(l));
  const rows = lines.slice(from + 2, to).filter(Boolean);
  assert.equal(rows.length, companies.length);
  assert.equal(new Set(rows.map((r) => r.split(' | ')[0])).size, companies.length, 'each ticker once');
  for (const r of rows) assert.equal(r.split(' | ').length, 13, r);
  assert.ok(s.includes('prices at the ' + data.meta.priceDate + ' close'));
  assert.ok(s.includes('today is ' + TODAY));
  const events = lines.slice(to + 2).filter(Boolean);
  assert.ok(events.length > 0 && events.every((e) => e.split(' | ').length === 4 && /^\d{4}-\d{2}-\d{2}/.test(e)), 'calendar rows');
  assert.deepEqual(events, events.slice().sort(), 'in date order');
  assert.ok(s.length > 20000 && s.length < 200000, 'size ' + s.length);
  assert.equal(A.systemText(ui), s, 'the same text every time, so the API can reuse its copy');
});

test('a company record is sent without its source list, and a long one is shortened and says so', () => {
  const big = companies.slice().sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length)[0];
  const small = companies.slice().sort((a, b) => JSON.stringify(a).length - JSON.stringify(b).length)[0];
  for (const c of [big, small]) {
    const r = A.companyRecord(c, model.valueCompany(c));
    assert.ok(r.chars <= A.RECORD_BUDGET, c.ticker + ' ' + r.chars);
    assert.ok(r.text.startsWith('<record company="' + c.ticker + '">') && r.text.endsWith('</record>'));
    const o = JSON.parse(r.text.slice(r.text.indexOf('\n') + 1, r.text.lastIndexOf('\n')));
    assert.ok(!('sources' in o) && o.assets.every((a) => !('sources' in a)));
    assert.equal(o.ticker, c.ticker);
    assert.ok(o.modelValues && typeof o.modelValues.perShare === 'number');
    assert.equal(o.assets.length, (c.assets || []).length, 'every programme is at least named');
    assert.equal(r.condensed, '_condensed' in o);
  }
  assert.equal(A.companyRecord(big, model.valueCompany(big)).condensed, true);
  assert.equal(A.companyRecord(small, model.valueCompany(small), null, 'NOTE')._note, undefined);
  assert.ok(A.companyRecord(small, model.valueCompany(small), null, 'NOTE').text.includes('"_note": "NOTE"'));
});

test('records go before the question', () => {
  assert.equal(A.userContent('Why?', []), 'Why?');
  const c = A.userContent('Why?', [{ text: '<record company="AAA">\n{}\n</record>' }]);
  assert.equal(c.length, 2);
  assert.ok(c[0].text.includes('<record company="AAA">'));
  assert.deepEqual(c[1], { type: 'text', text: 'Why?' });
});

// ---------- Markdown ----------
test('Markdown becomes a tree, and nothing in it is HTML', () => {
  const t = A.markdown('## Head\n\nA **bold** and *soft* `code` [SPRB](#/company/SPRB) <script>alert(1)</script>\n\n- one\n  - inner\n- two\n\n3. three\n4. four\n\n| a | b |\n|---|---|\n| 1 | **2** |\n\n```\nx < y\n```\n---');
  assert.deepEqual(t.map((b) => b.t), ['h', 'p', 'ul', 'ol', 'table', 'pre', 'hr']);
  const p = t[1].c;
  assert.deepEqual(p.map((n) => n.t), ['text', 'b', 'text', 'i', 'text', 'code', 'text', 'a', 'text']);
  assert.equal(p[7].href, '#/company/SPRB');
  assert.equal(p[8].v, ' <script>alert(1)</script>', 'markup stays text');
  assert.equal(t[2].items.length, 2);
  assert.equal(t[2].items[0].sub.length, 1);
  assert.equal(t[3].start, 3);
  assert.deepEqual(t[4].head.map((c) => c[0].v), ['a', 'b']);
  assert.equal(t[4].rows[0][1][0].t, 'b');
  assert.equal(t[5].v, 'x < y');
});

test('only web links and links inside the tracker become links', () => {
  assert.ok(A.safeHref('https://example.com/a?b=1'));
  assert.ok(A.safeHref('#/company/SPRB'));
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', 'file:///etc/passwd', '#x', 'https://a b', 'HTTPS://ok.example"onclick="x']) assert.ok(!A.safeHref(bad), bad);
  const n = A.inline('[x](javascript:alert(1)) and [y](https://example.com)');
  assert.deepEqual(n.map((k) => k.t), ['text', 'text', 'a']);
  assert.equal(n[0].v, 'x');
});
