import test from 'node:test';
import assert from 'node:assert/strict';
import { describe, landscape, presets } from '../public/landscape.js';

const canyons = [
  presets.find(([name]) => name === 'Canyon')[1],
  'Low flight through a dry canyon',
  'High flight over a wide river in a twisting gorge',
  'Snowy alpine canyon with pine trees and a lake',
  'Straight granite ravine at night',
];

test('quick worlds have distinct, recognized scenery', () => {
  const kinds = Object.fromEntries(presets.map(([name, text]) => [name, describe(text)]));
  assert.ok(Object.values(kinds).every((p) => !p.fallback));
  assert.ok(kinds.River.river && kinds.River.forest && !kinds.River.canyon);
  assert.ok(kinds.City.city && kinds.City.time === 'night');
  assert.ok(kinds.Canyon.canyon && kinds.Canyon.river && kinds.Canyon.time === 'sunset');
  assert.ok(kinds.Farm.farm && !kinds.Farm.canyon && kinds.Farm.time === 'dawn');
  assert.ok(kinds['Cloud Palace'].cloudPalace && kinds['Cloud Palace'].time === 'magic');
  assert.ok(kinds['Prism Highway'].prismHighway && kinds['Prism Highway'].time === 'space');
  assert.ok(kinds['Beach Flyover'].beachFlyover && kinds['Beach Flyover'].river && kinds['Beach Flyover'].time === 'day');
  assert.ok(kinds.Cyberpunk.cyberGrid && kinds.Cyberpunk.city && kinds.Cyberpunk.time === 'cyber');
  assert.ok(kinds.Volcano.volcano && kinds.Volcano.canyon && kinds.Volcano.time === 'volcano');
  assert.ok(kinds['Aurora Lagoon'].auroraLagoon && kinds['Aurora Lagoon'].river && kinds['Aurora Lagoon'].time === 'aurora');
});

test('canyons choose stone by description and leave cities and valleys alone', () => {
  assert.ok(describe('red canyon').desert);
  assert.ok(!describe('snowy canyon').desert);
  assert.ok(describe('desert canyon with a few trees').desert);
  assert.ok(!describe('city canyon between skyscrapers').canyon);
  assert.ok(!describe('mountain valley').canyon);
});

test('canyon walls are tall and steep on both sides and never reach the camera', () => {
  for (const text of canyons) {
    const p = describe(text),
      land = landscape(p);
    assert.ok(p.canyon, text);
    for (let s = 0; s < 12000; s += 7) {
      const x = land.path(s),
        // The lowest the camera bobs, less a margin.
        eye = p.height - 3.05 - 1;
      for (const side of [-1, 1]) {
        const f = land.foot(s, side);
        const low = land.ground(x + side * f, s),
          high = land.ground(x + side * (f + 32), s);
        assert.ok(high - low > 50, text + ' wall at ' + s + ': ' + (high - low));
      }
      for (let a = 0; a < 12; a++) {
        const y = land.ground(x + 6 * Math.cos((a * Math.PI) / 6), s + 6 * Math.sin((a * Math.PI) / 6));
        assert.ok(Number.isFinite(y) && y < eye, text + ' blocks the camera at ' + s);
      }
    }
  }
});

test('mesh columns stay in order from wall to wall', () => {
  const land = landscape(describe(canyons[0]));
  for (let s = 0; s < 3000; s += 11) {
    let last = -Infinity;
    for (let o = -400; o <= 400; o++) {
      const x = land.column(o, s);
      assert.ok(x > last);
      last = x;
    }
  }
});
