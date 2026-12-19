const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/record/pace.js');

test('words per minute', () => {
  assert.equal(P.wordsPerMinute(140, 60), 140);
  assert.equal(P.wordsPerMinute(35, 15), 140);
  assert.equal(P.wordsPerMinute(10, 4), null, 'under 5 seconds is too early to tell');
  assert.equal(P.wordsPerMinute(0, 30), null);
});

test('pace rating', () => {
  assert.equal(P.paceRating(100), 'slow');
  assert.equal(P.paceRating(110), 'good');
  assert.equal(P.paceRating(160), 'good');
  assert.equal(P.paceRating(175), 'fast');
  assert.equal(P.paceRating(null), null);
});

test('word count ignores punctuation on its own and counts Bangla', () => {
  assert.equal(P.countWords('Hello – this is   10% off …'), 5);
  assert.equal(P.countWords('এই অফারটা খুব ভালো'), 4);
});

test('estimate and target at 140 words a minute', () => {
  assert.equal(P.estimateSeconds(140), 60);
  const t = P.targetRange(175); // 75 s
  assert.deepEqual(t, { estimate: 75, min: 65, max: 95, limit: 210 });
  assert.equal(P.rangeLabel(t), '65–95 sec');
  assert.equal(P.rangeLabel({ min: 100, max: 150 }), '1:40–2:30');
  assert.equal(P.targetRange(10).limit, 120, 'never stops before 2 minutes');
  assert.equal(P.targetRange(5000).limit, 600, 'never runs past 10 minutes');
});

test('key point said', () => {
  assert.equal(P.keyPointSaid('10% cashback on every payment', 'you get ten percent cashback on each payment'), true);
  assert.equal(P.keyPointSaid('Offer ends 31 December', 'the offer is great'), false);
  assert.equal(P.keyPointSaid('Offer ends 31 December', 'this offer ends on 31 december'), true);
});

test('teleprompter lines and position', () => {
  const lines = P.scriptLines('Hello there. This is the offer!\nSign up today।  Thanks');
  assert.deepEqual(lines, ['Hello there.', 'This is the offer!', 'Sign up today।', 'Thanks']);
  assert.equal(P.lineAt(lines, 0), 0);
  assert.equal(P.lineAt(lines, 2), 1);
  assert.equal(P.lineAt(lines, 6), 2);
  assert.equal(P.lineAt(lines, 99), 3);
});
