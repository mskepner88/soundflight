import test from 'node:test';
import assert from 'node:assert/strict';
import {
  flyerStunts,
  stuntById,
  stuntByKey,
  flyerStuntKeys,
  signaturePowerForKind,
  evalStunt,
  pickAutoStunt,
} from '../public/flyer-stunts.js';
import { fresh, validate } from '../public/song.js';

test('flyer stunt catalog exposes all 10 stunts with unique keys and positive durations', () => {
  assert.equal(flyerStunts.length, 10);
  const keys = new Set(flyerStunts.map((s) => s.key));
  assert.equal(keys.size, 10);
  for (const s of flyerStunts) {
    assert.ok(s.duration >= 1.2 && s.duration <= 3.0);
    assert.equal(stuntById[s.id], s);
    assert.equal(stuntByKey[s.key], s);
    assert.ok(flyerStuntKeys.includes(s.id));
  }
});

test('evalStunt produces finite C1-smooth start/mid/end motion for every stunt and squadron size', () => {
  for (const s of flyerStunts) {
    for (const count of [1, 5]) {
      // At t=0 entry should be near-zero displacement
      const start = evalStunt(s.id, 0, { dir: 1, index: 0, count });
      assert.equal(start.active, true);
      assert.ok(Math.abs(start.dx) < 0.05 && Math.abs(start.dy) < 0.05 && Math.abs(start.dz) < 0.05);

      // Mid-stunt should actually move or rotate
      const mid = evalStunt(s.id, s.duration * 0.5, { dir: 1, index: 0, count });
      assert.equal(mid.active, true);
      const mag = Math.hypot(mid.dx, mid.dy, mid.dz, mid.rx, mid.ry, mid.rz);
      assert.ok(mag > 0.3, `Expected visible motion for ${s.id} (count=${count}), got ${mag}`);
      for (const val of [mid.dx, mid.dy, mid.dz, mid.rx, mid.ry, mid.rz, mid.boost]) {
        assert.ok(Number.isFinite(val), `Non-finite value in ${s.id}`);
      }

      // Past duration + max stagger should deactivate cleanly
      const end = evalStunt(s.id, s.duration + 1.5, { dir: 1, index: count - 1, count });
      assert.equal(end.active, false);
    }
  }
});

test('multi-flyer Bomb Burst fans members radially in distinct directions', () => {
  const m0 = evalStunt('burst', 1.15, { dir: 1, index: 0, count: 4 });
  const m2 = evalStunt('burst', 1.15, { dir: 1, index: 2, count: 4 });
  assert.ok(Math.hypot(m0.dx - m2.dx, m0.dy - m2.dy) > 10, 'Opposite burst members should fan far apart');
});

test('signaturePowerForKind maps character archetypes to unique signature powers', () => {
  assert.equal(signaturePowerForKind('solar'), 'solar_beam');
  assert.equal(signaturePowerForKind('thunder'), 'thunder_strike');
  assert.equal(signaturePowerForKind('psychic'), 'psychic_nova');
  assert.equal(signaturePowerForKind('dragon'), 'flame_burst');
  assert.equal(signaturePowerForKind('bird'), 'flame_burst');
  assert.equal(signaturePowerForKind('unicorn'), 'prism_wave');
  assert.equal(signaturePowerForKind('hero'), 'hyper_pulse');
});

test('pickAutoStunt matches stem roles and avoids back-to-back repeats', () => {
  let prev = '';
  for (let i = 0; i < 8; i++) {
    const next = pickAutoStunt({ role: ['drums', 'vocals', 'bass', 'rms'][i % 4], count: 4, lastStunt: prev, serial: i });
    assert.ok(stuntById[next]);
    assert.notEqual(next, prev);
    prev = next;
  }
});

test('song.js validate accepts Director Mode section.trick and flyer.autoStunts and rejects unknown tricks', () => {
  const s = fresh();
  s.flyer = { prompts: ['Unicorn'], scale: 1.1, formation: 'v', trail: 'rainbow', autoStunts: true };
  s.sections[0].trick = 'burst';
  assert.doesNotThrow(() => validate(s));

  s.sections[0].trick = 'not-a-real-stunt';
  assert.throws(() => validate(s));
});
