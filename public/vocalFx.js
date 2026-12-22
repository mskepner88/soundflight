// Mono recording effects. All offsets are samples in the original take.
function scaleFor(key) {
  const [, letter, accidental, mode] = /^([A-G])([#b]?)\s*(.*)$/i.exec(key) || ['', 'C', '', 'major'];
  const root = 'C D EF G A B'.indexOf(letter.toUpperCase()) + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0);
  const steps = /^min|^m$/i.test(mode) ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  return Array.from({ length: 11 }, (_, i) => steps.map(n => n + root + 12 * i)).flat();
}

// Normalized autocorrelation at ~8 kHz. Ignore unvoiced windows and choose
// the earliest strong peak to avoid mistaking an octave for the fundamental.
function periodAt(x, center, rate) {
  const stride = Math.max(1, Math.round(rate / 8000));
  const max = Math.ceil(rate / (75 * stride));
  const start = center - max * stride;
  if (start < 0 || center + max * stride >= x.length) return 0;
  const scores = new Float32Array(max + 1);
  let peak = 0;
  const min = Math.floor(rate / (650 * stride));
  for (let lag = min; lag <= max; lag++) {
    let cross = 0, power = 0;
    for (let i = start; i < center; i += stride) {
      const a = x[i], b = x[i + lag * stride];
      cross += 2 * a * b;
      power += a * a + b * b;
    }
    scores[lag] = power < 0.001 ? 0 : cross / power;
    peak = Math.max(peak, scores[lag]);
  }
  for (let k = min + 1; k < max; k++) {
    const a = scores[k - 1], b = scores[k], c = scores[k + 1];
    if (b > 0.7 && b >= peak * 0.92 && b > a && b >= c) {
      return stride * (k + 0.5 * (a - c) / (a - 2 * b + c));
    }
  }
  return 0;
}

function resing(x, rate, scale, harmony) {
  const out = new Float32Array(x.length);
  const weight = new Float32Array(x.length);
  const hop = Math.round(rate * 0.012);
  let anchor = 0, next = 0;
  for (let frame = 0; frame < x.length; frame += hop) {
    const period = periodAt(x, frame, rate);
    if (!period) {
      next = anchor = frame + hop;
      continue;
    }
    const midi = 69 + 12 * Math.log2(rate / period / 440);
    const nearest = scale.reduce((best, n, i) => Math.abs(n - midi) < Math.abs(scale[best] - midi) ? i : best, 0);
    const target = scale[nearest + (harmony ? 2 : 0)];
    // Pitch-synchronous overlap-add. Copy complete waves without changing
    // the duration of the phrase or resampling its formants.
    while (next < frame + hop) {
      anchor += Math.round((next - anchor) / period) * period;
      const radius = Math.floor(period);
      for (let j = -radius; j <= radius; j++) {
        const dst = Math.round(next) + j, src = Math.round(anchor) + j;
        if (dst < 0 || dst >= x.length || src < 0 || src >= x.length) continue;
        const w = 0.5 + 0.5 * Math.cos(Math.PI * j / radius);
        out[dst] += x[src] * w;
        weight[dst] += w;
      }
      next += rate / (440 * 2 ** ((target - 69) / 12));
    }
  }
  for (let i = 0; i < x.length; i++) {
    const blend = Math.min(1, weight[i]);
    const shifted = out[i] / Math.max(1, weight[i]);
    out[i] = harmony ? x[i] * (1 - 0.24 * blend) + 0.45 * shifted : x[i] * (1 - blend) + shifted;
  }
  return out;
}

function vocode(x, rate, root) {
  const out = new Float32Array(x.length);
  const carrier = new Float32Array(x.length);
  const hz = 440 * 2 ** ((48 + root - 69) / 12);
  for (let i = 0; i < x.length; i++) {
    const phase = i * hz / rate;
    carrier[i] = (phase % 1) + ((phase * 1.5) % 1) - 1;
  }
  const attack = 1 - Math.exp(-1 / (0.004 * rate));
  const release = 1 - Math.exp(-1 / (0.045 * rate));
  // Matching constant-Q bandpasses on voice and saw carrier.
  for (let f = 140; f < Math.min(8800, rate * 0.45); f *= 1.34) {
    const omega = 2 * Math.PI * f / rate, alpha = Math.sin(omega) / 6;
    const a = 2 * Math.cos(omega) / (1 + alpha), b = (alpha - 1) / (1 + alpha);
    const gain = alpha / (1 + alpha);
    let x1 = 0, x2 = 0, c1 = 0, c2 = 0, env = 0;
    for (let i = 2; i < x.length; i++) {
      const voice = gain * (x[i] - x[i - 2]) + a * x1 + b * x2;
      const synth = gain * (carrier[i] - carrier[i - 2]) + a * c1 + b * c2;
      x2 = x1; x1 = voice;
      c2 = c1; c1 = synth;
      const delta = Math.abs(voice) - env;
      env += delta * (delta > 0 ? attack : release);
      out[i] += synth * env * 4 * Math.sqrt(f / 240);
    }
  }
  for (let i = 0; i < x.length; i++) out[i] = Math.tanh(out[i] + 0.17 * x[i]);
  return out;
}

export function processVoice(samples, rate, key, mode) {
  const scale = scaleFor(key);
  if (mode === 'vocoder') return vocode(samples, rate, scale[0]);
  if (mode === 'tune' || mode === 'harmony') return resing(samples, rate, scale, mode === 'harmony');
  return samples;
}
