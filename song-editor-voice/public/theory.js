// Small music theory helpers. Pitch classes are 0 to 11 with C as 0.
const letters = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const scales = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
export const mod = (n, m = 12) => ((n % m) + m) % m;

function root(letter, accidental = '') {
  return mod(letters[letter.toUpperCase()] + (/[#♯]/.test(accidental) ? 1 : /[b♭]/.test(accidental) ? -1 : 0));
}
export function parseKey(text) {
  const m = /^\s*([A-Ga-g])\s*(#|♯|b(?![a-z])|♭|sharp|flat)?\s*[- ]?\s*(.*)$/.exec(String(text ?? ''));
  if (!m) return null;
  const accidental = m[2] === 'sharp' ? '#' : m[2] === 'flat' ? 'b' : m[2];
  const minor = /^(m(?!aj)|min|aeolian|dorian|phrygian)/i.test(m[3]) && !/^M(?!in)/.test(m[3]);
  return key(root(m[1], accidental), minor ? 'minor' : 'major');
}
export function key(tonic, mode) {
  return { tonic, mode, name: names[tonic] + ' ' + mode, scale: scales[mode].map((n) => mod(n + tonic)) };
}
const qualities = [
  [/^(maj7|M7|major7|Δ7?)/, [0, 4, 7, 11]],
  [/^(maj9|M9)/, [0, 4, 7, 11, 2]],
  [/^(m7b5|ø)/, [0, 3, 6, 10]],
  [/^(m9|min9)/, [0, 3, 7, 10, 2]],
  [/^(m7|min7|-7)/, [0, 3, 7, 10]],
  [/^(m6|min6)/, [0, 3, 7, 9]],
  [/^(dim7|°7)/, [0, 3, 6, 9]],
  [/^(dim|°)/, [0, 3, 6]],
  [/^(aug|\+)/, [0, 4, 8]],
  [/^(madd9)/, [0, 3, 7, 2]],
  [/^(maj|major)/, [0, 4, 7]],
  [/^(m|min|minor|-)(?![a-z])/, [0, 3, 7]],
  [/^(7?sus2)/, [0, 2, 7]],
  [/^(7?sus4?)/, [0, 5, 7]],
  [/^(add9|2)/, [0, 4, 7, 2]],
  [/^(6)/, [0, 4, 7, 9]],
  [/^(9)/, [0, 4, 7, 10, 2]],
  [/^(7|11|13)/, [0, 4, 7, 10]],
  [/^5/, [0, 7]],
];
export function parseChord(text) {
  const m = /^\s*([A-Ga-g])([#♯b♭]?)([^/\s]*)(?:\/([A-Ga-g])([#♯b♭]?))?\s*$/.exec(String(text ?? ''));
  if (!m) return null;
  const r = root(m[1], m[2]);
  const found = m[3] ? qualities.find(([re]) => re.test(m[3])) : [0, [0, 4, 7]];
  if (!found) return null;
  return {
    name: text.trim(),
    root: r,
    bass: m[4] ? root(m[4], m[5]) : r,
    pcs: found[1].map((n) => mod(n + r)),
    minor: found[1].includes(3),
  };
}
const suffix = (text) => /^\s*[A-Ga-g][#♯b♭]?([^/\s]*)/.exec(text)?.[1] ?? '';
export function transpose(text, steps) {
  const c = parseChord(text);
  return names[mod(c.root + steps)] + suffix(text) + (c.bass !== c.root ? '/' + names[mod(c.bass + steps)] : '');
}
// The triad on a scale step, so a song can move between major and minor.
export function diatonic(k, degree) {
  const [a, b, c] = [0, 2, 4].map((n) => k.scale[(degree + n) % 7]);
  const third = mod(b - a),
    fifth = mod(c - a);
  return names[a] + (fifth === 6 ? 'dim' : third === 3 ? 'm' : '');
}
export function remap(text, from, to) {
  const c = parseChord(text),
    degree = from.scale.indexOf(c.root);
  if (degree < 0) return transpose(text, to.tonic - from.tonic);
  const next = diatonic(to, degree);
  // Diminished triads sound out of place in these arrangements.
  return next.endsWith('dim') ? diatonic(to, (degree + 5) % 7) : next;
}
// Best major or minor triad for a bar of weighted pitch classes.
export function nameChord(weights, bass) {
  let best = null,
    score = 0;
  for (let r = 0; r < 12; r++)
    for (const [quality, tones] of [
      ['', [0, 4, 7]],
      ['m', [0, 3, 7]],
    ]) {
      const set = tones.map((n) => mod(n + r));
      let s = r === bass ? 0.6 : 0;
      weights.forEach((w, pc) => (s += set.includes(pc) ? w : -w * 0.4));
      if (s > score) {
        score = s;
        best = names[r] + quality;
      }
    }
  return best;
}
export function guessKey(weights) {
  let best = key(0, 'major'),
    score = -Infinity;
  for (let t = 0; t < 12; t++)
    for (const mode of ['major', 'minor']) {
      const k = key(t, mode);
      let s = 0;
      weights.forEach((w, pc) => (s += k.scale.includes(pc) ? w : -w));
      s += (weights[t] + 0.5 * weights[mod(t + 7)]) * 0.5;
      if (s > score) {
        score = s;
        best = k;
      }
    }
  return best;
}
export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash(text) {
  let h = 2166136261;
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
