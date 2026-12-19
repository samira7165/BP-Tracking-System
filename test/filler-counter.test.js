const { test } = require('node:test');
const assert = require('node:assert/strict');
const { countFillers, DEFAULT_FILLERS } = require('../public/record/filler-counter.js');

test('counts English fillers, whole words only', () => {
  assert.deepEqual(countFillers('Um, so the offer is, uh, basically great.'), { count: 3, found: ['um', 'uh', 'basically'] });
  assert.equal(countFillers('Bring an umbrella, it is a huge deal.').count, 0);
});

test('stretched sounds count once each', () => {
  assert.equal(countFillers('Ummm the offer... uhhh yes. Hmmmm.').count, 3);
});

test('phrases count as one filler, with any spacing', () => {
  const r = countFillers('You  know, it is free. I mean, really free, you know.');
  assert.equal(r.count, 3);
  assert.deepEqual(r.found, ['you know', 'i mean']);
});

test('Banglish and Bangla fillers', () => {
  assert.equal(countFillers('Mane offer ta ashole khub bhalo').count, 2);
  assert.equal(countFillers('আসলে এই অফারটা, মানে, খুব ভালো').count, 2);
  // a Bangla word that only starts with a filler is not one
  assert.equal(countFillers('মানেটা বুঝলাম').count, 0);
});

test('custom list replaces the default one', () => {
  assert.equal(countFillers('basically like um', ['like']).count, 1);
  assert.equal(countFillers('anything', []).count, 0);
  assert.ok(DEFAULT_FILLERS.includes('mane'));
});

test('empty input', () => {
  assert.deepEqual(countFillers(''), { count: 0, found: [] });
  assert.deepEqual(countFillers(undefined), { count: 0, found: [] });
});
