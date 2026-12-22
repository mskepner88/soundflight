// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
import test from 'node:test';
import assert from 'node:assert/strict';
import { StudioSession } from '../server/session.mjs';
import { StudioAudioEngine } from '../public/audioEngine.js';
import { describe, landscape } from '../public/landscape.js';
import { compose, initialSound } from '../server/composer.mjs';

test('local sound combinations produce a single reversible, playable edit without CLI access', async () => {
  const s = new StudioSession();
  await compose(s, { transcript: initialSound });
  const saved = s.captureMusicalState();
  await compose(s, { transcript: 'only house organ, slap bass, a 707 beat and lead in E minor at 119 bpm' });
  assert.equal(s.state.session, 'E minor');
  assert.equal(s.state.bpm, 119);
  assert.equal(s.state.style, 'house');
  assert.equal(s.state.tracks.bass.inst, 'slap_bass');
  assert.equal(s.state.tracks.drums.fx.drumKit, '707');
  assert.equal(s.state.tracks.harmony.inst, 'organ');
  assert.ok(s.state.tracks.topLine.notes.length);
  assert.equal(s.state.tracks.arp, undefined);
  s.undo();
  assert.deepEqual(s.captureMusicalState(), saved);
  await assert.rejects(compose(s, { transcript: 'make me a kazoo' }));
  assert.deepEqual(s.captureMusicalState(), saved);
  await compose(s, { transcript: 'mute the drums' });
  assert.equal(s.state.tracks.drums.muted, true);
  await compose(s, { transcript: 'set tempo to 110' });
  assert.equal(s.state.bpm, 110);
});

test('clock queue waits for exact swing time and respects late mixer, solo and pause', () => {
  const hits = [],
    synth = [];
  const engine = new StudioAudioEngine({ onNoteTriggered: (e) => hits.push(e) });
  engine.ctx = { state: 'running', currentTime: 1 };
  const note = { startBeat: 0.125, durationBeats: 0.5, midi: 64 };
  const track = { name: 'arp', notes: [note] };
  engine.state = { playing: true, bpm: 120, bars: 4, tracks: { arp: track } };
  engine._triggerSynth = (tr, n, at) => synth.push(at);
  engine._scheduleBeat(0, 1, 120);
  assert.equal(synth[0], 1.0625);
  engine.flushVisuals(1.06);
  assert.equal(hits.length, 0);
  engine.flushVisuals(synth[0]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].duration, 0.25);
  for (const key of ['muted', 'solo', 'paused', 'gain', 'trim']) {
    engine.state = { playing: true, bpm: 120, bars: 4, tracks: { arp: { ...track } } };
    engine._scheduleBeat(0, 2, 120);
    if (key === 'muted') engine.state.tracks.arp.muted = true;
    if (key === 'solo') engine.state.tracks.drums = { solo: true };
    if (key === 'paused') engine.updateState({ ...engine.state, playing: false });
    if (key === 'gain') engine.state.tracks.arp.gain = 0;
    if (key === 'trim') engine.state.tracks.arp.fx = { trim: 0 };
    engine.flushVisuals(2.1);
    assert.equal(hits.length, 1, key);
  }
});

test('unbounded seeded path, compound terrain and honest fallback', () => {
  const p = describe('a foggy farm and a city by a wide river in the snowy mountains at night');
  assert.ok(p.city && p.farm && p.mountains && p.snow && p.river === 34 && p.time === 'night' && p.fog);
  assert.equal(describe('crystal labyrinth').fallback, true);
  const a = landscape(p),
    b = landscape(describe(p.text));
  const c = landscape(describe('another ' + p.text));
  assert.notEqual(a.path(20), c.path(20));
  for (let s = -96; s < 60000; s += 96) {
    assert.equal(a.path(s), b.path(s));
    assert.ok(Math.abs(a.path(s - 0.01) - a.path(s + 0.01)) < 0.02);
    assert.ok(a.ground(a.path(s), s) < 0);
    assert.ok(Number.isFinite(a.ground(300, s)));
  }
});
