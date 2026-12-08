/*
 * Charts. Highcharts with Andrew's house theme (andrew-chart-style, pasted as supplied).
 * Every chart: one y-axis with its own unit format, tooltip units set per series, a real
 * source line, transparent background. Emphasis form: the tracked drug carries the accent,
 * everything else is gray. Values are printed on the bars so nothing depends on hover.
 * If Highcharts did not load (offline), charts are skipped and tables carry the data.
 */
window.BTCharts = (function () {
  'use strict';
  var ok = typeof Highcharts !== 'undefined';
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  // Inside the terminal the theme is set on the page (data-theme, from ?theme= in index.html); otherwise it follows the system setting.
  var forced = document.documentElement.getAttribute('data-theme');
  var dark = forced ? forced === 'dark' : !!(mq && mq.matches);

  // The theme is fixed at load, so a light/dark switch reloads the page to redraw charts.
  if (mq && !forced) {
    var onScheme = function () { window.location.reload(); };
    if (mq.addEventListener) mq.addEventListener('change', onScheme); else if (mq.addListener) mq.addListener(onScheme);
  }

  if (ok) {
    // ---- Andrew's Highcharts house theme (from the skill's assets/highcharts-theme.js) ----
    (function () {
      var palette = [
        '#649BE2', dark ? '#30C8CB' : '#0E6C6D', '#F75218', '#E7BF57', dark ? '#315F97' : '#324E73',
        '#EA7AAE', '#6DBA70', '#8D3DA4', '#3B0F67', '#95282A',
        '#A3CEFF', '#7FDDDE', '#FFB6A1', '#E3C885', '#C3C9D2',
        '#CFE7FF', '#BFF0F0', '#FFDACD', '#F2E3BF', '#E2E6EC'
      ];
      var text = dark ? '#E5E7EB' : '#1F2937';
      var muted = dark ? '#9CA3AF' : '#6B7280';
      var grid = dark ? 'rgba(255,255,255,0.08)' : '#E5E7EB';
      var axisLine = dark ? 'rgba(255,255,255,0.18)' : '#C9CED6';

      Highcharts.setOptions({
        colors: palette,
        chart: {
          backgroundColor: 'transparent', borderWidth: 0, plotBorderWidth: 0,
          style: { fontFamily: '"Inter", -apple-system, "Segoe UI", Helvetica, Arial, sans-serif', color: text }
        },
        title: { align: 'left', style: { fontSize: '16px', fontWeight: '600', color: text } },
        subtitle: { align: 'left', style: { fontSize: '12px', color: muted } },
        xAxis: {
          gridLineWidth: 0, lineColor: axisLine, tickColor: axisLine,
          labels: { style: { fontSize: '11px', color: muted } },
          title: { style: { fontSize: '12px', fontWeight: '400', color: muted } }
        },
        yAxis: {
          gridLineWidth: 1, gridLineColor: grid, lineWidth: 0,
          labels: { style: { fontSize: '11px', color: muted } },
          title: { style: { fontSize: '12px', fontWeight: '400', color: muted } }
        },
        legend: {
          align: 'left', verticalAlign: 'top',
          itemStyle: { fontSize: '12px', fontWeight: '400', color: text },
          itemHoverStyle: { color: muted }
        },
        tooltip: {
          shared: true, shadow: false, borderRadius: 6,
          backgroundColor: dark ? '#1F2937' : '#FFFFFF', borderColor: axisLine,
          style: { fontSize: '12px', color: text }
        },
        plotOptions: {
          series: { animation: false, shadow: false, marker: { radius: 3 } },
          column: { borderWidth: 0, borderRadius: 2 },
          bar: { borderWidth: 0, borderRadius: 2 }
        },
        credits: {
          enabled: true, href: null, text: 'Source: ',
          position: { align: 'left', x: 10, y: -6 },
          style: { fontSize: '10px', color: muted, cursor: 'default' }
        },
        accessibility: { enabled: false }
      });
    })();
    // Number format: comma thousands, so "$1,500M" rather than Highcharts' default "$1 500M".
    Highcharts.setOptions({ lang: { thousandsSep: ',' } });
  }

  var INK = dark ? '#E5E7EB' : '#1F2937';
  var MUTED = dark ? '#9CA3AF' : '#6B7280';
  var BLUE = '#649BE2';
  var BLUE_TINT = dark ? '#315F97' : '#A3CEFF';
  var GRAY = dark ? '#4B5563' : '#C3C9D2';

  // Data text is handed to Highcharts as markup, so escape it first.
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fallback(el, msg) {
    el.className = 'chart-fallback';
    el.textContent = msg || 'Chart library not loaded (offline). The table carries the same figures.';
  }

  // Decimals needed to show a value without hiding real differences (at most 2).
  function decimalsFor(values) {
    var d = 0;
    values.forEach(function (v) {
      if (typeof v !== 'number' || !isFinite(v)) return;
      var a = Math.abs(v);
      if (Math.abs(a * 10 - Math.round(a * 10)) > 1e-9) d = Math.max(d, 2);
      else if (Math.abs(a - Math.round(a)) > 1e-9) d = Math.max(d, 1);
    });
    return d;
  }

  // Risk-adjusted value against value-if-approved, one row per asset.
  // rows: [{ label, rnpv, unrisked }] in USD millions. Long drug names -> horizontal bars.
  function valuation(el, rows, title) {
    if (!ok) return fallback(el);
    var max = rows.reduce(function (m, r) { return Math.max(m, r.unrisked, r.rnpv); }, 0);
    var min = rows.reduce(function (m, r) { return Math.min(m, r.rnpv, r.unrisked); }, 0);
    var inB = max >= 3000;
    var k = inB ? 1000 : 1;
    el.style.height = Math.max(240, 110 + rows.length * 46) + 'px';
    var seriesTip = { valuePrefix: '$', valueSuffix: inB ? 'B' : 'M', valueDecimals: inB ? 2 : 0 };
    return Highcharts.chart(el, {
      chart: { type: 'bar', spacingBottom: 26, marginRight: 30 },
      title: { text: esc(title) },
      xAxis: { categories: rows.map(function (r) { return esc(r.label); }), labels: { style: { fontSize: '11.5px', color: INK }, step: 1 } },
      yAxis: {
        min: Math.min(0, min / k),
        title: { text: null },
        labels: { format: inB ? '${value:.1f}B' : '${value:,.0f}M' }
      },
      plotOptions: { bar: { pointPadding: 0.08, groupPadding: 0.14, maxPointWidth: 16 } },
      series: [
        { name: 'Risk-adjusted (rNPV)', color: BLUE, data: rows.map(function (r) { return r.rnpv / k; }), tooltip: seriesTip },
        { name: 'If approved (unrisked)', color: BLUE_TINT, data: rows.map(function (r) { return r.unrisked / k; }), tooltip: seriesTip }
      ],
      credits: { text: 'Source: tracker rNPV model; inputs from company filings and the cited research' }
    });
  }

  function unitFormat(unit, dec) {
    var u = String(unit || '').trim();
    var v = dec ? '{value:.' + dec + 'f}' : '{value}';
    if (u === '%') return v + '%';
    if (u === '$') return '$' + v;
    if (u === 'x') return v + 'x';
    return u ? v + ' ' + u : v;
  }

  // Class comparison on one metric.
  // metric: { name, unit, higherIsBetter, caveat, values: [{ drug, value, note, tracked }] }
  function metric(el, m) {
    if (!ok) return fallback(el);
    var vals = (m.values || []).filter(function (v) { return typeof v.value === 'number' && isFinite(v.value); });
    if (!vals.length) { el.remove(); return null; }
    var dir = m.higherIsBetter === false ? 1 : -1;
    vals = vals.slice().sort(function (a, b) { return dir * (a.value - b.value); });
    var longest = vals.reduce(function (n, v) { return Math.max(n, String(v.drug).length); }, 0);
    var horizontal = vals.length > 7 || longest > 16; // house rule: column by default, bar for long or many labels
    var unit = String(m.unit || '').trim();
    var suffix = unit === '%' ? '%' : (unit === 'x' ? 'x' : (unit && unit !== '$' ? ' ' + unit : ''));
    var prefix = unit === '$' ? '$' : '';
    var dec = decimalsFor(vals.map(function (v) { return v.value; }));
    var tracked = vals.map(function (v) { return v.tracked ? v.value : null; });
    var others = vals.map(function (v) { return v.tracked ? null : v.value; });
    var notes = vals.map(function (v) { return v.note; });
    // Units are set per series; the point line adds the trial note under the value.
    var seriesTip = {
      valuePrefix: prefix, valueSuffix: suffix, valueDecimals: dec,
      headerFormat: '<span style="font-size:11px">{point.key}</span><br/>',
      pointFormatter: function () {
        var note = notes[this.index];
        return '<b>' + prefix + Highcharts.numberFormat(this.y, dec) + suffix + '</b>' + (note ? '<br/><span style="opacity:.75">' + esc(note) + '</span>' : '');
      }
    };
    function labels(color, weight) {
      return { enabled: true, formatter: function () { return this.y == null ? null : prefix + Highcharts.numberFormat(this.y, dec) + suffix; }, style: { fontSize: '11px', fontWeight: weight, color: color, textOutline: 'none' } };
    }
    el.style.height = horizontal ? Math.max(260, 120 + vals.length * 30) + 'px' : '340px';
    return Highcharts.chart(el, {
      chart: { type: horizontal ? 'bar' : 'column', spacingBottom: 26, marginRight: horizontal ? 44 : undefined },
      title: { text: esc(m.name) },
      subtitle: { text: esc((m.higherIsBetter === false ? 'Lower is better. ' : 'Higher is better. ') + 'Separate trials, not head-to-head.') },
      xAxis: { categories: vals.map(function (v) { return esc(v.drug); }), labels: { style: { fontSize: '11.5px', color: INK } } },
      yAxis: { title: { text: null }, labels: { format: unitFormat(unit, dec > 1 ? 1 : 0) } },
      plotOptions: {
        series: { grouping: false, maxPointWidth: 22 },
        bar: { pointPadding: 0.12 }, column: { pointPadding: 0.12 }
      },
      tooltip: { shared: false },
      series: [
        { name: 'Tracked drug', color: BLUE, data: tracked, tooltip: seriesTip, dataLabels: labels(INK, '600') },
        { name: 'Other drugs in class', color: GRAY, data: others, tooltip: seriesTip, dataLabels: labels(MUTED, '400') }
      ],
      credits: { text: 'Source: company reports, FDA labels and publications cited below' }
    });
  }

  // How far the model value sits above the price, one bar per company (the value screen).
  // rows: [{ label, gapPct, own }]; own = added by the value screen (accent), otherwise from the catalyst list (gray).
  function gap(el, rows, title) {
    if (!ok) return fallback(el);
    el.style.height = Math.max(220, 110 + rows.length * 26) + 'px';
    var tip = { valuePrefix: '+', valueSuffix: '%', valueDecimals: 0 };
    function labels(color, weight) { return { enabled: true, format: '+{y:.0f}%', style: { fontSize: '11px', fontWeight: weight, color: color, textOutline: 'none' } }; }
    return Highcharts.chart(el, {
      chart: { type: 'bar', spacingBottom: 26, marginRight: 48 },
      title: { text: esc(title) },
      subtitle: { text: 'rNPV per share above the share price. A model output, not a price target.' },
      xAxis: { categories: rows.map(function (r) { return esc(r.label); }), labels: { style: { fontSize: '11.5px', color: INK }, step: 1 } },
      yAxis: { min: 0, title: { text: null }, labels: { format: '+{value}%' } },
      plotOptions: { series: { grouping: false, maxPointWidth: 16 }, bar: { pointPadding: 0.1 } },
      tooltip: { shared: false },
      series: [
        { name: 'Added by the value screen', color: BLUE, data: rows.map(function (r) { return r.own ? r.gapPct : null; }), tooltip: tip, dataLabels: labels(INK, '600') },
        { name: 'On the catalyst list', color: GRAY, data: rows.map(function (r) { return r.own ? null : r.gapPct; }), tooltip: tip, dataLabels: labels(MUTED, '400') }
      ],
      credits: { text: 'Source: tracker rNPV model; share prices as shown in the top bar' }
    });
  }

  return { available: ok, valuation: valuation, metric: metric, gap: gap };
})();
