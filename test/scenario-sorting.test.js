const test = require('node:test');
const assert = require('node:assert/strict');
const {sortMetric} = require('../js/scenarios.js');

test('dollar sorting preserves deficits and works without a quote', () => {
  const values = [10, 2.5, -3, 0];
  const byPrice = dir => v => sortMetric(v, null, 'price', dir);
  assert.deepEqual(values.map(byPrice('asc')), values);
  const descending = byPrice('desc');
  assert.deepEqual(values.sort((a,b) => descending(a) - descending(b)), [10, 2.5, 0, -3]);
  assert.equal(sortMetric(2.5, 100, 'price', 'desc'), -2.5);
});

test('percentage sorting ranks equal dollar values by return relative to each quote', () => {
  const quotes = [10, 5, 20];
  assert.deepEqual(quotes.map(q => sortMetric(10, q, 'percent', 'asc')), [0, 100, -50]);
  const descending = q => sortMetric(10, q, 'percent', 'desc');
  assert.deepEqual(quotes.sort((a,b) => descending(a) - descending(b)), [5, 10, 20]);
  for (const value of [0, -3]) assert.equal(sortMetric(value, 5, 'percent', 'asc'), -100);
});

test('missing values and invalid percentage quotes stay unranked in both directions', () => {
  for (const dir of ['asc', 'desc']) {
    for (const value of [null, undefined, NaN, Infinity, -Infinity]) {
      for (const metric of ['price', 'percent']) assert.equal(sortMetric(value, 5, metric, dir), null);
    }
    for (const quote of [null, undefined, NaN, Infinity, 0, -1]) {
      assert.equal(sortMetric(5, quote, 'percent', dir), null);
    }
  }
});
