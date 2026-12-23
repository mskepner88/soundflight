import test from 'node:test';
import assert from 'node:assert/strict';
import { readBeat, scaleBeat, validBeat } from '../public/tap.js';

let seed = 7;
const uniform = () => ((seed = (seed * 48271) % 2147483647) & 0x7fffffff) / 2147483647;
const noise = () => Math.sqrt(-2 * Math.log(uniform() + 1e-9)) * Math.cos(6.283 * uniform());
const patterns = {
  steady: [0, 4, 8, 12],
  'boom clap boom-boom clap': [0, 4, 8, 10, 12],
  'kick only': [0, 3, 6, 10],
  'hip hop': [0, 4, 7, 10, 12],
  tresillo: [0, 6, 12],
  rock: [0, 4, 6, 8, 12],
  'two bars': [0, 4, 10, 12, 16, 20, 22, 26, 28],
};
function accuracy(steps, jitter) {
  const length = steps.at(-1) > 15 ? 32 : 16;
  let good = 0,
    total = 0;
  for (const bpm of [75, 90, 104, 120, 140])
    for (let k = 0; k < 20; k++) {
      const taps = [];
      for (let loop = 0; loop < (length === 32 ? 2 : 3); loop++)
        for (const s of steps) taps.push(5000 + ((loop * length + s) * 15000) / bpm + jitter * noise());
      const beat = readBeat(taps);
      total++;
      if (beat && Math.abs(beat.bpm - bpm) <= 2 && beat.steps.join() === steps.join()) good++;
    }
  return good / total;
}
test('reads tempo and rhythm from human timing', () => {
  for (const [name, steps] of Object.entries(patterns)) {
    const tight = accuracy(steps, 12),
      loose = accuracy(steps, 22);
    if (process.env.SHOW) console.log(name.padEnd(26), tight, loose);
    assert.ok(tight >= 0.78, name + ' tight ' + tight);
    assert.ok(loose >= 0.65, name + ' loose ' + loose);
  }
});
test('needs four taps, ignores bounce, and reads even taps as tempo only', () => {
  assert.equal(readBeat([0, 500, 1000]), null);
  assert.equal(readBeat([0, 500, 505, 1000]), null);
  const beat = readBeat([0, 500, 530, 1000, 1500, 2000]);
  assert.equal(beat.bpm, 120);
  assert.ok(beat.steady);
});
test('half and double keep the hits at the same moments', () => {
  const beat = { bpm: 100, steady: false, bars: 1, steps: [0, 4, 8, 10, 12] };
  const double = scaleBeat(beat, 2);
  const ms = (b) => b.steps.map((s) => (s * 15000) / b.bpm);
  assert.deepEqual(ms(double), ms(beat));
  assert.deepEqual(scaleBeat(double, 0.5), beat);
  assert.ok(validBeat(double) && validBeat(scaleBeat(beat, 0.5)));
  assert.equal(scaleBeat({ ...beat, bpm: 120 }, 2).bpm, 120);
});
test('rejects malformed beats', () => {
  for (const bad of [null, {}, { bpm: 100, bars: 3, steps: [0] }, { bpm: 100, bars: 1, steps: [16] }, { bpm: 9, bars: 1, steps: [0] }])
    assert.ok(!validBeat(bad));
});
