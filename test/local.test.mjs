import test from 'node:test';
import assert from 'node:assert/strict';
import { compose } from '../server/composer.mjs';
import { StudioSession } from '../server/session.mjs';
import { isTrustedRequest } from '../server/requestGuard.mjs';
import { planSound } from '../server/localPlanner.mjs';

test('optional local planner receives only trimmed text and produces an undoable edit', async () => {
  const studio = new StudioSession();
  const before = studio.captureMusicalState();
  const msg = { transcript: '  glass garden  ', composer: 'local' };
  assert.equal(planSound(msg.transcript), null);
  await compose(studio, msg, (...args) => {
    assert.deepEqual(args, ['glass garden']);
    return { harmony: 'warm_pad', bpm: 96 };
  });
  assert.equal(studio.state.bpm, 96);
  assert.equal(studio.state.tracks.harmony.inst, 'warm_pad');
  studio.undo();
  assert.deepEqual(studio.captureMusicalState(), before);
});

test('rejects provider overrides and invalid plans without committing music', async () => {
  const s = new StudioSession();
  const saved = s.captureMusicalState();
  const msg = { transcript: 'glass garden' };
  for (const patch of [{ composer: 'other' }, { model: 'other' }])
    await assert.rejects(compose(s, { ...msg, ...patch }), /Only the local/);
  for (const plan of [{ bpm: 2 }, { bass: 'unknown' }, { command: 'invalid' }, { replace: 42 }, []])
    await assert.rejects(compose(s, msg, () => plan));
  await assert.rejects(compose(s, msg, () => { throw Error('adapter failed'); }), /adapter failed/);
  assert.deepEqual(s.captureMusicalState(), saved);
});

test('loopback host, browser origin and fetch metadata must agree', () => {
  const host = '127.0.0.1:47431';
  const origin = 'http://' + host;
  const check = (headers, method = 'GET', socket = false, url = '/') =>
    isTrustedRequest({ headers, method, url }, 47431, socket);
  assert.ok(check({ host }));
  assert.ok(check({ host, origin }, 'POST'));
  assert.ok(check({ host, origin }, 'GET', true));
  assert.equal(check({ host }, 'POST'), false);
  assert.equal(check({ host }, 'GET', true), false);
  assert.equal(check({ host, origin: 'null' }), false);
  assert.equal(check({ host, origin: origin + '0' }), false);
  assert.equal(check({ host: host + '0' }), false);
  assert.equal(check({ host, 'sec-fetch-site': 'cross-site' }), false);
  assert.equal(check({ host }, 'GET', false, '//invalid'), false);
});
