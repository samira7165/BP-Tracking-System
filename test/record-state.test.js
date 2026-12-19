const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/record/record-state.js');

/** Runs events from a state; fails on the first one that does not apply. */
const run = (state, events) =>
  events.reduce((s, e) => {
    const n = S.next(s, e);
    assert.ok(n, `"${e}" should apply in "${s}"`);
    return n;
  }, state);

test('idle -> camera on -> countdown -> recording -> review -> sent', () => {
  assert.equal(run('off', ['cameraOn']), 'ready');
  assert.equal(run('ready', ['record']), 'countdown');
  assert.equal(run('countdown', ['countdownDone']), 'recording');
  assert.equal(run('recording', ['stop']), 'review');
  assert.equal(run('off', ['cameraOn', 'record', 'countdownDone', 'pause', 'resume', 'stop', 'send', 'sent']), 'sent');
});

test('steps shown in the header', () => {
  assert.equal(S.step('ready'), 'record');
  assert.equal(S.step('recording'), 'record');
  assert.equal(S.step('review'), 'review');
  assert.equal(S.step('sent'), 'done');
});

test('cannot record without the camera, or send before recording', () => {
  assert.equal(S.next('off', 'record'), null);
  assert.equal(S.next('ready', 'send'), null);
  assert.equal(S.next('recording', 'send'), null);
  assert.equal(S.next('countdown', 'stop'), null);
});

test('restart, cancel, limit, failed upload and re-record', () => {
  assert.equal(run('recording', ['restart']), 'countdown');
  assert.equal(run('paused', ['restart']), 'countdown');
  assert.equal(run('countdown', ['cancel']), 'ready');
  assert.equal(run('recording', ['limit']), 'review');
  assert.equal(run('review', ['send', 'failed']), 'review', 'a failed upload keeps the take');
  assert.equal(run('review', ['rerecord']), 'ready');
  assert.equal(run('sent', ['again']), 'ready');
});

test('uploading a file skips the camera', () => {
  assert.equal(run('off', ['upload']), 'review');
  assert.equal(S.next('recording', 'upload'), null);
});

test('camera, microphone and script are locked while busy', () => {
  for (const s of ['countdown', 'recording', 'paused', 'sending']) assert.equal(S.locked(s), true, s);
  for (const s of ['off', 'ready', 'review', 'sent']) assert.equal(S.locked(s), false, s);
});
