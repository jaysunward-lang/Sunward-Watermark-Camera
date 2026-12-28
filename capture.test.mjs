import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startClip, watchPreview } from './capture.ts';

function clock(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return ms => t.mock.timers.tick(ms);
}

test('waits for the active video output, audio input and live preview', async t => {
  const advance = clock(t);
  const statuses = ['session', 'video', 'audio', 'preview', 'ready'];
  const results = [];
  watchPreview(async () => statuses.shift(), error => results.push(error));
  for (let i = 0; i < 4; i++) {
    await Promise.resolve();
    assert.equal(results.length, 0);
    advance(160);
  }
  await Promise.resolve();
  advance(10000);
  assert.deepEqual(results, [undefined]);
});

test('a previous lens or mode cannot enable the current shutter', async t => {
  const advance = clock(t);
  const results = [];
  const cancel = watchPreview(async () => 'ready', value => results.push(value));
  cancel();
  watchPreview(async () => 'audio', value => results.push(value));
  await Promise.resolve();
  advance(8000);
  assert.equal(results.length, 1);
  assert.match(results[0], /麦克风/);
});

test('a stuck native preview check expires even if its callback never arrives', async t => {
  const advance = clock(t);
  let resolve;
  const results = [];
  watchPreview(() => new Promise(ok => { resolve = ok; }), value => results.push(value));
  advance(8000);
  resolve('ready');
  await Promise.resolve();
  assert.equal(results.length, 1);
  assert.match(results[0], /相机未能启动/);
});

function recorder(t) {
  const advance = clock(t);
  const events = [], late = [], calls = [];
  let resolve, reject, stops = 0;
  const camera = {
    recordAsync(options) {
      calls.push(options);
      return new Promise((ok, fail) => { resolve = ok; reject = fail; });
    },
    stopRecording() { stops++; },
  };
  const clip = startClip(camera, (...args) => events.push(args), uri => late.push(uri));
  assert.deepEqual(calls, [{ maxDuration: 60, progressUpdateInterval: 0.2 }]);
  return { ...clip, advance, events, late, resolve, reject, stops: () => stops };
}

test('clock follows native frames, stop is idempotent and completion cancels all timeouts', async t => {
  const r = recorder(t);
  r.progress(0);
  r.progress(NaN);
  r.advance(900);
  assert.deepEqual(r.events, [['starting', 0]]);
  r.progress(0.5);
  r.progress(1.2);
  r.progress(0.7);
  r.stop();
  r.stop();
  r.progress(2.4);
  assert.deepEqual(r.events, [['starting', 0], ['recording', 0], ['recording', 1], ['stopping', 1]]);
  r.resolve({ uri: 'tmp/clip.mov' });
  assert.equal(await r.result, 'tmp/clip.mov');
  r.advance(90000);
  r.progress(3);
  assert.equal(r.stops(), 1);
  assert.equal(r.late.length, 0);
  assert.equal(r.events.length, 4);
});

test('first progress confirms recording immediately and fractional updates do not redraw the clock', async t => {
  const r = recorder(t);
  r.progress(0);
  assert.deepEqual(r.events, [['starting', 0]]);
  r.progress(0.12);
  assert.deepEqual(r.events.at(-1), ['recording', 0]);
  for (let i = 1; i < 10; i++) r.progress(i / 5);
  assert.deepEqual(r.events, [['starting', 0], ['recording', 0], ['recording', 1]]);
  r.stop();
  r.resolve({ uri: 'ok.mov' });
  assert.equal(await r.result, 'ok.mov');
});

test('stop tapped immediately after start is applied on the first frame', async t => {
  const r = recorder(t);
  r.stop();
  assert.equal(r.stops(), 0);
  r.progress(0.2);
  r.progress(0.7);
  assert.equal(r.stops(), 1);
  r.resolve({ uri: 'short.mov' });
  assert.equal(await r.result, 'short.mov');
});

test('native start never acknowledges, recovers instead of locking and ignores a late file', async t => {
  const r = recorder(t);
  r.advance(6000);
  assert.equal(r.stops(), 1);
  r.advance(6000);
  await assert.rejects(r.result, /录像没有启动/);
  r.resolve({ uri: 'late.mov' });
  await Promise.resolve();
  assert.deepEqual(r.late, ['late.mov']);
});

test('stalled recording can still return an intact shorter clip for review', async t => {
  const r = recorder(t);
  r.progress(3.25);
  r.advance(8000);
  assert.equal(r.stops(), 1);
  r.resolve({ uri: 'partial.mov' });
  assert.equal(await r.result, 'partial.mov');
});

test('background during startup stops even if the first stop was too early', async t => {
  const r = recorder(t);
  r.stop(true);
  assert.equal(r.stops(), 1);
  r.progress(0.4);
  r.progress(0.8);
  assert.equal(r.stops(), 2);
  r.advance(6000);
  await assert.rejects(r.result, /未能正常结束/);
});

test('a native failure releases timers and does not create a draft', async t => {
  const r = recorder(t);
  r.reject(new Error('interrupted'));
  await assert.rejects(r.result, /interrupted/);
  r.advance(90000);
  assert.equal(r.stops(), 0);
});

test('native 60 second completion needs no extra stop tap', async t => {
  const r = recorder(t);
  for (let i = 1; i <= 60; i++) {
    r.advance(1000);
    r.progress(i);
  }
  r.resolve({ uri: 'full.mov' });
  assert.equal(await r.result, 'full.mov');
  r.advance(90000);
  assert.equal(r.stops(), 0);
});
