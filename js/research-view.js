// A directory of the existing research views, with live previews from the same
// weekly index and catalyst records that populate those views.
window.createResearchView = function (ui) {
  'use strict';
  const { h, mount, fmtDate, data, companies, upcoming, portfolio } = ui;
  const modeled = new Map(companies.map(c => [c.ticker, c]));
  const link = (path, text) => h('a', { href: '#/' + path, text });
  const groups = [
    ['Explore the science', [
      ['opportunities', 'Scientific opportunities', 'Evidence, risks and next milestones'],
      ['early', 'Early-stage screen', 'Early drugs few investors seem to follow'],
      ['opportunities/dosing', 'Dosing evidence', 'Clinical validation of AI dosing tools'],
      ['categories', 'Therapeutic categories', 'Compare drugs in the same disease'],
      ['watch', 'Best-in-class watch', 'Early results against class benchmarks'],
      ['mechanisms', 'New mechanisms', 'Emerging targets and first human studies'],
      ['ai', 'AI biotechs', 'How companies use AI in development'],
      ['coverage/technology', 'Next-generation medicines', 'Platforms, stages and rights']
    ]],
    ['Track companies and events', [
      ['catalyst', 'Catalyst', 'Ranked companies, calendar and event briefs'],
      ['analysis/implied', 'Catalyst analysis', 'Implied odds and evidence from related drugs'],
      ['analysis/scenarios', 'Catalyst scenarios', 'Bear, base and bull cases by program'],
      ['trial-changes', 'Trial record changes', 'Revisions to trial plans and timelines'],
      ['coverage/companies', 'Coverage additions', 'New companies in the rNPV table'],
      ['candidates', 'Candidates', 'Companies under consideration for coverage'],
      ['owners', 'Owners', 'Insider purchases and fund holdings'],
      ['all-changes', 'All changes', 'Cumulative changes to model values']
    ]],
    ['Check valuations', [
      ['independent', 'Independent valuation', 'A second set of assumptions and scenarios'],
      ['mispricing', 'Mispricing analysis', 'What would close the gap to the quote'],
      ['conviction', 'Conviction', 'Compare independent and tracker estimates'],
      ['value', 'Value screen', 'Companies priced below modeled value'],
      ['price-check', 'Price check', 'Sales needed to support the share price'],
      ['pace', 'Sales pace', 'Actual sales against market expectations'],
      ['predictions', 'Prediction history', 'Compare past estimates with outcomes'],
      ['judgment', 'Agent view', 'Alternative approval and sales assumptions']
    ]]
  ];

  function directory(title, items) {
    return h('section', null, h('h2', { text: title }),
      h('ul', null, items.map(([path, name, description]) =>
        h('li', null, h('a', { href: '#/' + path }, name, h('small', { text: description }))))));
  }

  function preview(title, path, action, rows, empty) {
    return h('section', null,
      h('div', { class: 'rs-head' }, h('h2', { text: title }), link(path, action + ' →')),
      rows.length ? rows : h('p', { class: 'soft', text: empty }));
  }

  function weeklyPicks() {
    const latest = data.opportunities.reviews.at(-1);
    const entries = new Map(data.opportunities.entries.map(r => [r.id, r]));
    const picks = (latest?.picks || []).map(id => entries.get(id)).filter(Boolean);
    const rows = picks.slice(0, 3).map(r => {
      const c = modeled.get(r.ticker);
      return h('div', { class: 'rs-row' }, c && portfolio.star(c.ticker),
        h('details', null,
          h('summary', null, h('span', { class: 'tick', text: r.ticker }), ' · ', r.drug,
            h('small', { text: r.disease })),
          h('div', { class: 'rs-more' }, h('p', { text: r.evidence }), h('p', { text: r.risk }),
            h('p', { text: r.next }),
            c && link('company/' + encodeURIComponent(c.ticker) +
              (r.assetId ? '/' + encodeURIComponent(r.assetId) : ''), 'Open ' + c.ticker + ' →'))));
    });
    const date = latest?.date ? ' · ' + fmtDate(latest.date) : '';
    return preview('Weekly picks' + date, 'opportunities/weekly',
      picks.length > rows.length ? 'All ' + picks.length + ' picks' : 'Weekly reviews',
      rows, 'No programs featured in the latest review.');
  }

  function calendar() {
    // Keep the ranked-company scope of the calendar. Estimated windows
    // belong in the full calendar rather than the dated shortlist.
    const events = companies.filter(c => c.rank != null).flatMap(c =>
      upcoming(c).filter(k => k.importance === 'high' && k.certainty === 'fixed' && k.date)
        .map(k => ({ c, k })));
    events.sort((a, b) => a.k.date.localeCompare(b.k.date));
    const rows = events.slice(0, 3).map(({ c, k }) => {
      const asset = c.assets.find(a => a.id === k.assetId);
      return h('div', { class: 'rs-row' }, portfolio.star(c.ticker),
        h('a', { href: '#/company/' + encodeURIComponent(c.ticker) + (asset ? '/' + encodeURIComponent(asset.id) : '') },
          h('span', { class: 'tick', text: c.ticker }), ' · ', k.type,
          h('small', { text: asset ? asset.drug + ' · ' + asset.indication : k.event })),
        h('time', { datetime: k.date, text: fmtDate(k.date) }));
    });
    return preview('Upcoming target dates', 'catalyst/calendar', 'Catalyst calendar', rows,
      'No upcoming high-priority events with fixed dates. See the calendar for estimated windows.');
  }

  return function viewResearch() {
    const root = h('div', { class: 'research-hub' },
      h('div', { class: 'page-head' }, h('h1', { text: 'Research' }),
        h('div', { class: 'rs-tools' },
          window.createAskView && window.Ask && link('ask', 'Ask Claude'), link('method', 'Method'))),
      h('div', { class: 'rs-previews' }, weeklyPicks(), calendar()),
      h('nav', { class: 'rs-directory', 'aria-label': 'Research tools' },
        groups.map(([name, items]) => directory(name, items))));
    mount(root, 'research');
  };
};
