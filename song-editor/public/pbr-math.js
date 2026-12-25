// Pure, dependency-free PBR quality config, seamless periodic noise, and Sobel normal-map math.
export const QUALITY_MODES = ['cinematic', 'classic'];
export const QUALITY_STORAGE_KEY = 'soundflight-graphics-quality-v1';

export function normalizeQualityMode(mode) {
  return mode === 'classic' ? 'classic' : 'cinematic';
}

export function resolveQualityConfig(mode = 'cinematic', { reduced = false } = {}) {
  const m = reduced ? 'classic' : normalizeQualityMode(mode);
  if (m === 'classic') {
    return {
      mode: 'classic',
      pbr: false,
      normalMaps: false,
      roughnessMaps: false,
      ao: false,
      shadows: false,
      shadowMapSize: 0,
      sss: false,
      fresnel: false,
      caustics: false,
      volumetricFog: false,
      bloom: false,
      hdrBloom: false,
      reflectionSize: [240, 144],
      pixelRatioCap: 1.25,
    };
  }
  return {
    mode: 'cinematic',
    pbr: true,
    normalMaps: true,
    roughnessMaps: true,
    ao: true,
    shadows: true,
    shadowMapSize: 2048,
    sss: true,
    fresnel: true,
    caustics: true,
    volumetricFog: true,
    bloom: true,
    hdrBloom: true,
    reflectionSize: [640, 384],
    pixelRatioCap: 2,
  };
}

function hash2i(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function periodicNoise(x, y, period, seed = 1) {
  const fx = ((x % period) + period) % period;
  const fy = ((y % period) + period) % period;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const tx = fx - x0;
  const ty = fy - y0;
  const ux = tx * tx * (3 - 2 * tx);
  const uy = ty * ty * (3 - 2 * ty);
  const a = hash2i(x0, y0, seed);
  const b = hash2i(x1, y0, seed);
  const c = hash2i(x0, y1, seed);
  const d = hash2i(x1, y1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function periodicFbm(u, v, baseFreq = 8, octaves = 4, seed = 1) {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += periodicNoise(u * freq, v * freq, freq, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

// Sobel tangent-space normal map generator from a tileable scalar heightfield [0..1].
export function computeHeightFieldNormals(heights, size, strength = 2.6) {
  const out = new Uint8Array(size * size * 4);
  const at = (x, y) => heights[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * size + x) * 4;
      out[idx] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      out[idx + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      out[idx + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      out[idx + 3] = 255;
    }
  }
  return out;
}
