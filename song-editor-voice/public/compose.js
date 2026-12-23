// Turns a section plan (chords, intensity, parts) into ordinary editable notes.
// Everything is deterministic: the same plan and seed always give the same song.
import { parseChord, mod, random, hash } from './theory.js';

// part: [default instrument, track name, starting level, words people use]
// Levels come from measured loudness, so no part buries the others in a full section.
export const parts = {
  pads: ['warm_pad', 'Pads', 1, /\b(warm |soft )?(pads?|synth wash)\b/],
  piano: ['disco_piano', 'Piano', 0.44, /\bpianos?\b/],
  keys: ['fm_rhodes', 'Electric piano', 0.37, /\b(rhodes|electric pianos?|keys)\b/],
  organ: ['organ', 'Organ', 0.3, /\borgans?\b/],
  strings: ['disco_strings', 'Strings', 0.4, /\b(strings?|violins?|cellos?|orchestra)\b/],
  bass: ['synth_bass', 'Bass', 0.43, /\bbass(line)?\b/],
  arpeggio: ['sparkle_arp', 'Arpeggio', 0.72, /\b(arp(eggio)?s?|plucks?|bells?|sparkl\w+)\b/],
  lead: ['lead_synth', 'Lead', 0.5, /\b(lead|melody|solo|synth line)\b/],
  drums: ['disco_drums', 'Drums', 0.95, /\b(drums?|drum ?beat|percussion|kick|snare|hi-?hats?)\b/],
};
const byInst = {
  warm_pad: 'pads',
  juno_pad: 'pads',
  disco_piano: 'piano',
  fm_rhodes: 'keys',
  organ: 'organ',
  disco_strings: 'strings',
  synth_bass: 'bass',
  acid_bass: 'bass',
  slap_bass: 'bass',
  sparkle_arp: 'arpeggio',
  lead_synth: 'lead',
  disco_drums: 'drums',
};
export const partOf = (track) => (track.audio ? null : byInst[track.inst]);

// kick, snare and stab positions are sixteenths. bass is [beat, length, chord step].
export const feels = {
  pop: {
    kick: [0, 8, 10],
    extra: [7],
    snare: [4, 12],
    stabs: [0, 1.5, 3],
    bass: [[0, 1.25, 0], [1.5, 0.5, 0], [2, 1.25, 0], [3.5, 0.5, 'next']],
  },
  ballad: {
    kick: [0, 10],
    extra: [8],
    snare: [4, 12],
    stabs: [0, 2],
    bass: [[0, 2.25, 0], [2.5, 1, 7], [3.5, 0.5, 'next']],
  },
  rock: {
    kick: [0, 6, 8],
    extra: [14],
    snare: [4, 12],
    stabs: [0, 1, 2, 3],
    bass: [0, 0.5, 1, 1.5, 2, 2.5, 3].map((b) => [b, 0.45, 0]).concat([[3.5, 0.45, 'next']]),
  },
  house: {
    kick: [0, 4, 8, 12],
    extra: [],
    snare: [4, 12],
    clap: true,
    open: true,
    inst: { pads: 'juno_pad' },
    stabs: [0, 0.75, 1.5, 2.5, 3.25],
    bass: [[0.5, 0.4, 0], [1.5, 0.4, 0], [2.5, 0.4, 12], [3.25, 0.25, 0], [3.5, 0.4, 'next']],
  },
  funk: {
    kick: [0, 6, 10],
    extra: [3],
    snare: [4, 12],
    ghosts: [7, 9],
    inst: { bass: 'slap_bass' },
    stabs: [0.5, 1.25, 2.75],
    bass: [[0, 0.6, 0], [0.75, 0.25, 12], [1.5, 0.5, 7], [2.5, 0.5, 0], [3.25, 0.25, 12], [3.5, 0.5, 'next']],
  },
  hiphop: {
    kick: [0, 7, 10],
    extra: [15],
    snare: [4, 12],
    swing: 0.06,
    stabs: [0, 2.5],
    bass: [[0, 1.5, 0], [1.75, 0.5, 0], [2.5, 1.25, 7]],
  },
  ambient: { kick: [0], extra: [10], snare: [8], stabs: [0], bass: [[0, 3.9, 0]] },
  cinematic: {
    kick: [0, 6, 8],
    extra: [14],
    snare: [12],
    toms: true,
    stabs: [0, 2],
    bass: [[0, 1.9, 0], [2, 1.9, 0]],
  },
};
export function feelOf(text) {
  const t = String(text ?? '').toLowerCase();
  if (Object.hasOwn(feels, t)) return t;
  const near = [
    ['house', /house|edm|dance|techno|trance|disco|electronic|club|rave/],
    ['hiphop', /hip|trap|lo-?fi|r&b|rnb|soul|jazz|rap/],
    ['funk', /funk|groov/],
    ['rock', /rock|punk|metal|indie/],
    ['cinematic', /cinem|epic|orches|film|movie|score|classical|dramatic/],
    ['ambient', /ambient|calm|chill|drone|medit|sleep|space/],
    ['ballad', /ballad|folk|acoustic|slow|country/],
  ].find(([, re]) => re.test(t));
  return near ? near[0] : 'pop';
}

// Phrases of two bars: [beat, length]. Repeating a short rhythm is what makes a hook.
const phrases = {
  quiet: [
    [[0, 3], [3, 1], [4, 3.5]],
    [[1, 1], [2, 2], [5, 1], [6, 2]],
    [[0, 1.5], [1.5, 2.5], [4, 4]],
  ],
  verse: [
    [[0.5, 0.5], [1, 0.5], [1.5, 1], [3, 0.5], [3.5, 0.5], [4, 1.5], [6, 1]],
    [[0, 1], [1.5, 0.5], [2, 1.5], [4, 1], [5.5, 0.5], [6, 1.5]],
    [[0, 0.5], [0.5, 1], [2, 0.5], [2.5, 1], [4.5, 0.5], [5, 0.5], [5.5, 2]],
  ],
  chorus: [
    [[0, 1.5], [1.5, 1.5], [3, 1], [4, 1.5], [5.5, 0.5], [6, 2]],
    [[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2, 1], [3, 1], [4, 3]],
    [[0, 2], [2, 1], [3, 0.5], [3.5, 0.5], [4, 1.5], [5.5, 2]],
  ],
};
const moves = [
  [0, 1, 1, -1, -1, 1, 0],
  [0, 2, -1, -1, 2, -1, -1],
  [0, -1, -1, 2, 1, -1, -1],
  [0, 1, -2, 1, 1, 1, -2],
];
export const kind = (name) =>
  String(name)
    .toLowerCase()
    .replace(/\b(copy|[ivx]+|\d+|final|last|first|second|third)\b/g, '')
    .trim() || 'part';

function voice(pcs, previous, low = 55) {
  const set = pcs.length > 4 ? pcs.filter((_, i) => i !== 2) : pcs;
  const options = [];
  for (let start = low - 2; start <= low + 9; start++) {
    const i = set.indexOf(mod(start));
    if (i < 0) continue;
    const notes = [start];
    while (notes.length < Math.max(3, set.length)) {
      let n = notes.at(-1) + 1;
      while (!set.includes(mod(n))) n++;
      notes.push(n);
    }
    // Close clusters low in the range turn to mud.
    const mud = notes.some((n, j) => j && n - notes[j - 1] < 3 && n < 62) ? 5 : 0;
    const cost = previous
      ? notes.reduce((sum, n) => sum + Math.min(...previous.map((p) => Math.abs(p - n))), 0)
      : Math.abs(start - low - 3);
    options.push({ notes, cost: cost + mud });
  }
  return options.sort((a, b) => a.cost - b.cost)[0].notes;
}
const nearest = (n, pcs) => {
  for (let d = 0; d < 7; d++) for (const x of [n - d, n + d]) if (pcs.includes(mod(x))) return x;
  return n;
};
function step(n, direction, pcs) {
  let x = n + direction;
  while (!pcs.includes(mod(x))) x += direction;
  return x;
}

/**
 * Notes for one part of one section.
 * ctx: { key, feel, beat, seed, bars, name, intensity (1 to 5), chords, last, next }
 */
export function write(part, ctx) {
  const { key, bars, name, last } = ctx,
    level = Math.min(5, Math.max(1, Math.round(ctx.intensity)));
  const feel = feels[ctx.feel] || feels.pop,
    end = bars * 4,
    notes = [];
  const symbols = ctx.chords.map(parseChord).filter(Boolean);
  const tonic = parseChord(key.name.split(' ')[0] + (key.mode === 'minor' ? 'm' : ''));
  if (!symbols.length) symbols.push(tonic);
  const chord = (b) => (last && b === bars - 1 ? tonic : symbols[mod(b, symbols.length)]);
  const rising = /build|lift|rise|pre|climb|ascen/i.test(name) || (ctx.next > level && ctx.next === 5);
  const swell = (at) => (rising ? 0.84 + (0.26 * at) / end : 1);
  const rnd = random(ctx.seed ^ hash(part + kind(name)));
  const base = [0, 0.46, 0.53, 0.62, 0.71, 0.79][level];
  const put = (at, midi, len, v) => {
    const swung = feel.swing && Math.round(at * 4) % 2 ? at + feel.swing : at;
    if (swung >= end - 0.01) return;
    notes.push({
      at: swung,
      midi: Math.round(midi),
      len: Math.max(0.05, Math.min(len, end - swung)),
      v: Math.min(1, Math.max(0.05, v * swell(at) * (0.97 + 0.06 * rnd()))),
    });
  };
  const held = (b) => last && b === bars - 1;
  let previous = null;
  const voicings = [];
  for (let b = 0; b < bars; b++) voicings.push((previous = voice(chord(b).pcs, previous)));

  if (part === 'drums') return drums(ctx, feel, level, put, notes);
  if (part === 'lead') return melody(ctx, level, chord, base, rnd, put, notes, key);

  const kicks = ctx.beat && new Set(ctx.beat.steps);
  for (let b = 0; b < bars; b++) {
    const at = b * 4,
      c = chord(b),
      v = voicings[b],
      final = held(b);
    if (part === 'pads') {
      // Pads often play alone, so they stay clearly audible when quiet.
      const pad = 0.58 + level * 0.03;
      for (const n of v) put(at, n, 3.95, pad);
      if (level >= 4) put(at, v[0] - 12, 3.95, pad * 0.65);
    }
    if (part === 'organ') {
      for (const n of v) {
        put(at, n, final || level < 4 ? 3.9 : 2.4, base * 0.85);
        if (!final && level >= 4) put(at + 2.5, n, 1.4, base * 0.75);
      }
    }
    if (part === 'strings') {
      const top = nearest(74 + (b % 4 === 2 ? 3 : 0), c.pcs);
      put(at, top, 3.95, base * 0.85);
      if (level >= 2) put(at, step(top, -1, c.pcs), 3.95, base * 0.7);
      if (level >= 4 && !final) {
        // A moving inner line lifts the big sections without crowding the lead.
        const low = nearest(62, c.pcs);
        put(at, low, 1.95, base * 0.75);
        put(at + 2, step(low, 1, c.pcs), 1.95, base * 0.75);
      }
      if (level === 5) put(at, top + 12 > 90 ? top : top + 12, 3.95, base * 0.45);
    }
    if (part === 'piano' || part === 'keys') {
      if (final) {
        put(at, 36 + mod(c.root), 3.9, base * 0.8);
        for (const n of v) put(at, n, 3.9, base * 0.9);
      } else if (level <= 2 || ctx.feel === 'ballad' || ctx.feel === 'ambient') {
        // Broken chords over a held low note.
        put(at, 36 + mod(c.bass), 3.8, base * 0.8);
        const run = [v[0], v[1], v[2], v.at(-1) + (v.length > 3 ? 0 : 12)];
        const order = level <= 1 ? [0, 2] : [0, 1, 2, 3, 2, 1, 2, 1];
        const gap = 4 / order.length;
        order.forEach((k, j) => put(at + j * gap, run[k], gap * 1.4, base * (j % 4 ? 0.72 : 0.92)));
      } else {
        const hits = feel.stabs;
        hits.forEach((h, j) => {
          const len = Math.min((hits[j + 1] ?? 4) - h, ctx.feel === 'house' || ctx.feel === 'funk' ? 0.4 : 1.6);
          for (const n of v) put(at + h, n, len * 0.95, base * (j ? 0.8 : 0.95));
          if (level === 5 && !j) put(at, v.at(-1) + 12 - (v.length > 3 ? 12 : 0), len, base * 0.7);
        });
      }
    }
    if (part === 'arpeggio') {
      const run = [...v, ...v.map((n) => n + 12)].slice(0, 6).map((n) => n + 12);
      const shape = [[0, 1, 2, 3, 4, 3, 2, 1], [0, 2, 1, 3, 2, 4, 3, 1], [4, 2, 3, 1, 2, 0, 1, 2]][
        ctx.seed % 3
      ];
      const count = final ? 1 : level >= 4 ? 16 : 8,
        gap = 4 / count;
      for (let j = 0; j < count; j++) {
        // Leave air in quieter sections.
        if (level <= 2 && !final && j % 4 === 3) continue;
        put(at + j * gap, run[shape[j % 8] % run.length], final ? 3 : gap * 0.9, base * (j % 4 ? 0.62 : 0.86));
      }
    }
    if (part === 'bass') {
      const low = (pc) => 28 + mod(pc - 28);
      const root = low(c.bass),
        after = low(chord(Math.min(b + 1, bars - 1)).bass);
      // Come into the next chord by step from whichever side is closer.
      const lead = after === root ? root : after + (after > root ? -1 : 1);
      const approach = key.scale.includes(mod(lead)) ? lead : after + (after > root ? -2 : 2);
      if (final) put(at, root, 3.9, base);
      else if (kicks) {
        const bar = (b % ctx.beat.bars) * 16;
        const hits = [...kicks].filter((s) => s >= bar && s < bar + 16).map((s) => (s - bar) / 4);
        if (!hits.includes(0)) hits.unshift(0);
        hits.forEach((h, j) => {
          const gap = (hits[j + 1] ?? 4) - h;
          put(at + h, h === 3.5 ? approach : j % 3 === 2 && level >= 4 ? root + 12 : root, Math.min(gap * 0.9, 1.5), base * (j ? 0.88 : 1));
        });
      } else if (level === 1) put(at, root, 3.8, base * 0.9);
      else {
        const line = ctx.feel === 'cinematic' && level >= 4 ? feels.rock.bass : feel.bass;
        for (const [beat, len, tone] of line) {
          if (level === 2 && beat % 1 && tone !== 'next') continue;
          const n =
            tone === 'next'
              ? approach
              : tone === 7
                ? nearest(root + 7, c.pcs)
                : tone === 12 && level < 3
                  ? root
                  : root + tone;
          put(at + beat, n, len, base * (beat === 0 ? 1 : 0.86));
        }
      }
    }
  }
  return tidy(notes);
}

function melody(ctx, level, chord, base, rnd, put, notes, key) {
  const { bars, last } = ctx;
  const big = level >= 4,
    bank = phrases[level <= 1 || ctx.feel === 'ambient' ? 'quiet' : big ? 'chorus' : 'verse'];
  const main = Math.floor(rnd() * bank.length),
    motif = moves[Math.floor(rnd() * moves.length)],
    answer = moves[Math.floor(rnd() * moves.length)];
  const [low, high] = big ? [70, 86] : [64, 79];
  const home = big ? 76 : 70;
  for (let phrase = 0; phrase * 2 < bars; phrase++) {
    // Two bar phrases in the order: idea, idea, contrast, idea with an ending.
    const turn = phrase % 4 === 2,
      closing = phrase % 4 === 3 || phrase * 2 + 2 >= bars;
    const rhythm = bank[turn ? (main + 1) % bank.length : main],
      shape = turn ? answer : motif;
    let n = nearest(home + (turn ? 4 : 0), chord(phrase * 2).pcs);
    for (const [i, [beat, len]] of rhythm.entries()) {
      const at = phrase * 8 + beat,
        bar = Math.floor(at / 4);
      if (bar >= bars) break;
      const c = chord(bar);
      if (last && bar === bars - 1) {
        put(bar * 4, nearest(home, [key.tonic]), 3.8, base);
        return tidy(notes);
      }
      // Scale tones that rub against a borrowed chord are left out for that bar.
      const scale = [
        ...new Set([
          ...c.pcs,
          ...key.scale.filter((pc) => c.pcs.every((t) => key.scale.includes(t) || ![1, 11].includes(mod(pc - t)))),
        ]),
      ];
      const strong = len >= 1 || beat % 2 === 0,
        dir = shape[i % shape.length];
      let next = n;
      for (let k = 0; k < Math.abs(dir); k++) next = step(next, Math.sign(dir), scale);
      if (strong) {
        // Prefer the chord tone in the direction the line is already moving.
        next = c.pcs.includes(mod(next)) ? next : dir < 0 ? step(next, -1, c.pcs) : step(next, 1, c.pcs);
      }
      if (closing && i === rhythm.length - 1)
        next = nearest(home, c.pcs.includes(key.tonic) ? [key.tonic] : c.pcs);
      if (next > high) next = nearest(next - 7, strong ? c.pcs : scale);
      if (next < low) next = nearest(next + 7, strong ? c.pcs : scale);
      n = next;
      put(at, n, len * 0.94, base * (beat % 4 === 0 ? 1 : 0.88));
    }
  }
  return tidy(notes);
}

function drums(ctx, feel, level, put, notes) {
  const { bars, beat, last, next } = ctx;
  const hit = (b, s, midi, v) => put(b * 4 + s / 4, midi, 0.2, v);
  const loud = [0, 0.62, 0.7, 0.82, 0.9, 0.97][level];
  const rolls = next > level && next >= 4 && bars >= 4 && !last;
  for (let b = 0; b < bars; b++) {
    if (last && b === bars - 1) {
      hit(b, 0, 36, loud);
      hit(b, 0, 46, loud * 0.7);
      break;
    }
    if (b === 0 && level >= 4) hit(b, 0, 46, 0.75);
    const roll = rolls && b >= bars - 2,
      fill = !roll && b === bars - 1 && level >= 2 && bars > 1;
    // The last beat belongs to the fill, except where the person tapped something.
    const free = (s) => !(fill && s >= 12);
    let kick, snare;
    if (beat) {
      const own = beat.steps.filter((s) => Math.floor(s / 16) === b % beat.bars).map((s) => s % 16);
      snare = own.filter((s) => s === 4 || s === 12);
      kick = own.filter((s) => !snare.includes(s));
      const tapped = beat.steps.some((s) => s % 16 === 4 || s % 16 === 12);
      if (!tapped && level >= 3) snare = [4, 12];
    } else {
      kick = level === 1 ? [0] : level >= 4 ? [...feel.kick, ...feel.extra] : feel.kick;
      snare = level === 1 ? [] : feel.snare;
    }
    for (const s of kick) if (beat || free(s)) hit(b, s, 36, loud * (s % 4 ? 0.88 : 1));
    if (!roll)
      for (const s of snare) {
        if (!beat && !free(s)) continue;
        hit(b, s, feel.clap ? 39 : 38, loud * 0.86);
        if (level === 5) hit(b, s, feel.clap ? 38 : 39, loud * 0.55);
      }
    if (feel.ghosts && level >= 3 && !roll)
      for (const s of feel.ghosts) if (free(s)) hit(b, s, 38, 0.24);
    const gap = level === 5 && ctx.feel !== 'ballad' ? 1 : level <= 1 ? 4 : 2;
    for (let s = 0; s < 16; s += gap) {
      if (!free(s)) continue;
      const open = level >= 3 && (feel.open ? s % 4 === 2 : s === 14 && b % 2);
      hit(b, s, open ? 46 : 42, (s % 4 === 0 ? 0.46 : s % 2 ? 0.24 : 0.36) * (0.75 + level * 0.07));
    }
    if (feel.toms && level >= 3 && !fill && !roll)
      for (const [s, m] of [[3, 43], [11, 45]]) hit(b, s, m, loud * 0.6);
    if (roll) {
      const every = b === bars - 1 ? 1 : 2;
      for (let s = 0; s < 16; s += every)
        hit(b, s, 38, 0.3 + 0.55 * ((b - bars + 2) * 16 + s) * (1 / 32));
    } else if (fill) {
      const run = level >= 4 ? [[12, 48], [13, 48], [14, 45], [15, 43]] : [[12, 38], [14, 45], [15, 43]];
      for (const [s, m] of run) hit(b, s, m, loud * (0.62 + (s - 12) * 0.08));
    }
  }
  return tidy(notes);
}
// One note per pitch and start, in playing order.
function tidy(notes) {
  const seen = new Map();
  for (const n of notes) {
    const id = n.midi + '@' + n.at.toFixed(3);
    if (!seen.has(id) || seen.get(id).v < n.v) seen.set(id, n);
  }
  return [...seen.values()].sort((a, b) => a.at - b.at || a.midi - b.midi);
}
