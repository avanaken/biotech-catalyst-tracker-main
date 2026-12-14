// Trial record changes tab (#/trial-changes): what moved on ClinicalTrials.gov between two copies of the registry, and what it means.
// The comparison is scripts/registry-watch.mjs; the notes are written by hand after each run (data/src/registry-watch/read.json).
window.createTrialChangesView = function (ui) {
  'use strict';
  const { h, mount, fmtDate, companies } = ui;
  const d = ui.data || {}, quick = ui.quick || [];
  const events = d.events || [], notes = d.notes || [], picks = d.picks || [];
  const state = { kind: '', covered: true, late: false };
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
  const th = (text) => h('th', { text });
  const table = (head, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, head.map(th))), h('tbody', null, rows)));
  const nct = (id) => h('a', { href: 'https://clinicaltrials.gov/study/' + encodeURIComponent(id), target: '_blank', rel: 'noopener', text: id });
  const ANNOUNCED = { yes: 'Announced', partly: 'Partly announced', no: 'Not announced' };
  const WEIGHT = { high: 'Matters most', medium: 'Worth knowing', low: 'Minor' };
  function who(ticker) {
    const c = companies.find((x) => x.ticker === ticker);
    if (c) return h('a', { href: '#/company/' + encodeURIComponent(ticker), text: c.name + ' (' + ticker + ')' });
    const q = quick.find((x) => x.ticker === ticker);
    return q ? h('span', null, q.name + ' (' + ticker + '), ', h('a', { href: '#/value', text: 'quick record' })) : h('span', { text: ticker });
  }
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return 'source'; } };
  const sources = (list) => (list && list.length ? h('p', { class: 'muted ck-sub' }, 'Sources: ', list.map((u, i) => [i ? ', ' : '', h('a', { href: u, target: '_blank', rel: 'noopener', text: host(u) })])) : null);
  const para = (label, text) => (text ? h('p', null, h('strong', { text: label + ' ' }), text) : null);

  function block(n, name) {
    return h('div', { class: 'ck-note' },
      h('div', { class: 'ck-note-head' }, name, ' · ', nct(n.nct), n.phase ? ' · ' + n.phase : '', ' ',
        h('span', { class: 'chip' + (n.weight === 'high' ? ' ck-weak' : ''), text: WEIGHT[n.weight] }), ' ', h('span', { class: 'chip', text: ANNOUNCED[n.announced] })),
      para('Trial.', n.trial), para('Change.', n.change), para('What it means.', n.meaning), para('For the tracker\'s record.', n.record), sources(n.sources));
  }
  function minorRow(n) {
    return h('tr', null, h('td', null, who(n.ticker)), h('td', null, nct(n.nct), n.phase ? h('div', { class: 'muted ck-sub', text: n.phase }) : null),
      h('td', null, h('div', { class: 'ck-what', text: n.change })), h('td', { text: ANNOUNCED[n.announced] }), h('td', null, h('div', { class: 'ck-what', text: n.meaning })));
  }
  function eventRows() {
    return events.filter((e) => (!state.kind || e.kind === state.kind) && (!state.covered || e.ticker) && (!state.late || e.late)).map((e) => h('tr', null,
      h('td', { text: cap(e.kind) }),
      h('td', null, e.ticker ? who(e.ticker) : e.sponsor, e.ticker && e.sponsor ? h('div', { class: 'muted ck-sub', text: 'Registered by ' + e.sponsor }) : null),
      h('td', null, nct(e.nct), ' ', e.phase, h('div', { class: 'muted ck-sub ck-what', text: e.title })),
      h('td', null, h('div', { class: 'ck-what', text: e.what }))));
  }

  function view() {
    if (!events.length) { mount(h('div', { class: 'ck' }, h('div', { class: 'page-head' }, h('h1', { text: 'Trial record changes' })), h('p', { class: 'lede', text: 'No comparison has been run yet.' })), 'trial-changes'); return; }
    const main = notes.filter((n) => n.weight !== 'low'), minor = notes.filter((n) => n.weight === 'low');
    const unannounced = main.filter((n) => n.announced === 'no').length;
    const kinds = Object.keys(d.counts || {});
    const body = h('tbody', null, eventRows()), shown = h('span', { class: 'muted' });
    const redraw = () => { const rows = eventRows(); body.replaceChildren.apply(body, rows); shown.textContent = rows.length + ' of ' + events.length + ' changes'; };
    const check = (key, label) => { const box = h('input', { type: 'checkbox', onchange: () => { state[key] = box.checked; redraw(); } }); box.checked = state[key]; return h('label', null, box, ' ' + label); };
    const pick = h('select', { 'aria-label': 'Kind of change', onchange: () => { state.kind = pick.value; redraw(); } },
      [h('option', { value: '', text: 'Every kind of change' })].concat(kinds.map((k) => h('option', { value: k, text: cap(k) + ' (' + d.counts[k].all + ')' }))));
    pick.value = state.kind;
    const root = h('div', { class: 'ck' },
      h('div', { class: 'page-head' }, h('h1', { text: 'Trial record changes' }),
        h('span', { class: 'sub', text: fmtDate(d.baseline) + ' to ' + fmtDate(d.today) + ' · ' + (d.baselineTrials || 0).toLocaleString('en-US') + ' trials compared' + (d.reviewed ? ' · read on ' + fmtDate(d.reviewed) : '') })),
      h('p', { class: 'lede', text: 'Companies change their trial records on ClinicalTrials.gov before, or without, saying so: a finish date moves, a trial stops recruiting, the patient count changes. This page compares two copies of every company-sponsored Phase 1 to 3 drug trial that is open and lists what changed. Each change at a company the tracker covers has been read against what the company has said.' }),
      d.reviewed ? h('p', { class: 'note', text: main.length + ' of the ' + notes.length + ' changes at covered companies are worth knowing. ' + (unannounced ? unannounced + ' of those had not been announced.' : 'None of those was both important and unannounced.') + ' The notes are a judgment made on ' + fmtDate(d.reviewed) + ' and are not updated between runs.' })
        : h('p', { class: 'note', text: 'This list has not been read yet, so it carries no notes on what each change means.' }),
      main.length ? h('div', { class: 'section' }, h('h2', { text: 'Changes worth knowing at covered companies' }), main.map((n) => block(n, who(n.ticker)))) : null,
      minor.length ? h('div', { class: 'section' }, h('h2', { text: 'Minor changes at covered companies' }),
        h('details', { class: 'ck-details' }, h('summary', { text: 'Show ' + minor.length + ' minor changes' }), table(['Company', 'Trial', 'Change', 'Announced', 'What it means'], minor.map(minorRow)))) : null,
      picks.length ? h('div', { class: 'section' }, h('h2', { text: 'At companies the tracker does not cover' }),
        h('p', { class: 'lede', text: 'A few late-stage changes picked from the rest of the list.' }),
        picks.map((p) => block(p, h('span', null, p.sponsor, p.listed ? h('span', { class: 'muted', text: ' (' + p.listed + ')' }) : null)))) : null,
      h('div', { class: 'section' }, h('h2', { text: 'Every change the comparison listed' }),
        h('div', { class: 'ck-filter' }, pick, check('covered', 'Covered companies only'), check('late', 'Phase 2 and 3 only'), shown),
        h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, ['Kind', 'Company', 'Trial', 'What the record shows'].map(th))), body))),
      (d.notConfirmed || []).length || (d.notFound || []).length ? h('div', { class: 'section' }, h('h2', { text: 'Not confirmed and not found' }),
        h('ul', { class: 'ck-list' }, (d.notConfirmed || []).concat(d.notFound || []).map((x) => h('li', { text: String(x) })))) : null,
      h('div', { class: 'section' }, h('h2', { text: 'How this works and its limits' }), h('ul', { class: 'ck-list' }, [
        'The comparison covers trials with a company as lead sponsor, in Phase 1 to 3, testing a drug, biologic or gene therapy, that are open (not yet recruiting, recruiting, or active). ' + (d.unchanged || 0).toLocaleString('en-US') + ' of the ' + (d.baselineTrials || 0).toLocaleString('en-US') + ' trials did not change.',
        'A change is listed when the status, phase, sponsor or collaborators change, the primary completion date moves by 60 days or more or is reached, the patient target moves by 15% and at least 20 patients, the primary endpoint text changes, or a trial closes, stops or is newly registered.',
        d.firstRun,
        'A record shows what a company told the registry, often weeks after the fact. A moved date is not a failed trial, and many changes are housekeeping. The notes say which is which, as far as company statements allow.',
        'Nothing runs on a schedule. A new comparison is made by running scripts/registry-watch.mjs and then reading the list, as scripts/registry-watch-weekly.md describes.'
      ].filter(Boolean).map((x) => h('li', { text: x })))));
    mount(root, 'trial-changes');
    redraw();
  }
  return { view };
};
