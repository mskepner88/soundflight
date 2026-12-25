import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUALITY_MODES,
  normalizeQualityMode,
  resolveQualityConfig,
  periodicNoise,
  periodicFbm,
  computeHeightFieldNormals,
} from '../public/pbr-math.js';

test('resolveQualityConfig returns full Cinematic PBR features and clean Classic fallback', () => {
  assert.deepEqual(QUALITY_MODES, ['cinematic', 'classic']);
  assert.equal(normalizeQualityMode('cinematic'), 'cinematic');
  assert.equal(normalizeQualityMode('classic'), 'classic');
  assert.equal(normalizeQualityMode('unknown'), 'cinematic');

  const cin = resolveQualityConfig('cinematic');
  assert.equal(cin.mode, 'cinematic');
  assert.equal(cin.pbr, true);
  assert.equal(cin.normalMaps, true);
  assert.equal(cin.roughnessMaps, true);
  assert.equal(cin.ao, true);
  assert.equal(cin.shadows, true);
  assert.equal(cin.shadowMapSize, 2048);
  assert.equal(cin.sss, true);
  assert.equal(cin.fresnel, true);
  assert.equal(cin.caustics, true);
  assert.equal(cin.volumetricFog, true);
  assert.equal(cin.bloom, true);
  assert.equal(cin.hdrBloom, true);

  const classic = resolveQualityConfig('classic');
  assert.equal(classic.mode, 'classic');
  assert.equal(classic.pbr, false);
  assert.equal(classic.shadows, false);
  assert.equal(classic.bloom, false);
  assert.equal(classic.caustics, false);

  const downgraded = resolveQualityConfig('cinematic', { reduced: true });
  assert.equal(downgraded.mode, 'classic');
  assert.equal(downgraded.shadows, false);
});

test('periodicNoise and periodicFbm are deterministic, bounded in [0,1], and seamlessly tile', () => {
  for (let i = 0; i < 32; i++) {
    const u = i / 32;
    const v = ((i * 7) % 32) / 32;
    const a = periodicNoise(u * 8, v * 8, 8, 17);
    const b = periodicNoise((u + 1) * 8, (v + 1) * 8, 8, 17);
    assert.ok(a >= 0 && a <= 1);
    assert.ok(Math.abs(a - b) < 1e-9, 'periodicNoise wraps seamlessly across period boundaries');

    const fa = periodicFbm(u, v, 8, 4, 23);
    const fb = periodicFbm(u + 1, v + 1, 8, 4, 23);
    assert.ok(fa >= 0 && fa <= 1);
    assert.ok(Math.abs(fa - fb) < 1e-9, 'periodicFbm wraps seamlessly across UV tile edges');
  }
});

test('computeHeightFieldNormals produces flat (128,128,255) on uniform heightfield and unit normals on slopes', () => {
  const size = 16;
  const flat = new Float32Array(size * size).fill(0.5);
  const flatOut = computeHeightFieldNormals(flat, size, 3.0);
  assert.equal(flatOut.length, size * size * 4);
  for (let i = 0; i < size * size; i++) {
    assert.equal(flatOut[i * 4], 128);
    assert.equal(flatOut[i * 4 + 1], 128);
    assert.equal(flatOut[i * 4 + 2], 255);
    assert.equal(flatOut[i * 4 + 3], 255);
  }

  const wave = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      wave[y * size + x] = 0.5 + 0.4 * Math.sin((x / size) * Math.PI * 2);
    }
  }
  const waveOut = computeHeightFieldNormals(wave, size, 2.5);
  let nonFlat = 0;
  for (let i = 0; i < size * size; i++) {
    const nx = (waveOut[i * 4] / 255) * 2 - 1;
    const ny = (waveOut[i * 4 + 1] / 255) * 2 - 1;
    const nz = (waveOut[i * 4 + 2] / 255) * 2 - 1;
    const len = Math.hypot(nx, ny, nz);
    assert.ok(len > 0.94 && len < 1.06, `expected near-unit normal length, got ${len}`);
    assert.ok(nz > 0, 'tangent-space normal must point +Z');
    if (Math.abs(nx) > 0.08) nonFlat++;
  }
  assert.ok(nonFlat > size * 4, 'sloped heightfield must produce visible normal tilt');
});
