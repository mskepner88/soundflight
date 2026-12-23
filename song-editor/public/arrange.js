// Applies a spoken plan to a song. Only what was asked for changes; every other note stays.
import {
  instrument,
  section,
  resizeSection,
  clamp,
  fresh,
  resolveFlyer,
  resolveVisual,
  visualShapes,
  visualLanes,
  visualHeights,
  visualReacts,
} from './song.js';
import { flyerPresets, flyerFormations, flyerTrails } from './flyer-spec.js';
import { describe } from './landscape.js';
import { parts, partOf, feels, feelOf, write } from './compose.js';
import { parseChord, parseKey, key as makeKey, guessKey, nameChord, transpose, remap, mod, hash } from './theory.js';
import { validBeat } from './tap.js';

const levels = { silent: 1, soft: 2, quiet: 1, calm: 2, low: 2, medium: 3, moderate: 3, strong: 4, high: 4, loud: 4, huge: 5, peak: 5 };
export const levelNames = ['', 'quiet', 'soft', 'medium', 'strong', 'huge'];
const level = (x) =>
  Number.isFinite(+x) && x !== null && x !== '' ? clamp(Math.round(+x), 1, 5) : levels[String(x).toLowerCase()];
const words = (x, max) =>
  typeof x === 'string' && x.trim() ? x.replace(/\s+/g, ' ').trim().slice(0, max) : undefined;
const list = (x) => (Array.isArray(x) ? x : typeof x === 'string' ? x.split(/,|\band\b/) : []);

export function partNames(x) {
  const found = [];
  for (const raw of list(x)) {
    const t = String(raw).toLowerCase().trim();
    // "Electric piano" must not also match piano.
    const name = Object.hasOwn(parts, t)
      ? t
      : /electric piano|rhodes|\bkeys\b/.test(t)
        ? 'keys'
        : Object.keys(parts).find((p) => parts[p][3].test(t));
    if (name && !found.includes(name)) found.push(name);
  }
  return found;
}
function mentioned(text) {
  const t = text.toLowerCase().replace(/electric pianos?/g, 'rhodes');
  return Object.keys(parts).filter((p) => parts[p][3].test(t));
}
const refused = (text) =>
  mentioned(
    [...text.toLowerCase().matchAll(/\b(?:no|without|skip the|leave out the)\s+((?:\w+\s){0,2}?\w+(?:\s+(?:or|and)\s+\w+)?)/g)]
      .map((m) => m[1])
      .join(', '),
  );
const chordList = (x) => {
  const chords = (Array.isArray(x) ? x : String(x ?? '').split(/[\s,|-]+/))
    .map((c) => String(c).trim())
    .filter((c) => c.length < 12 && parseChord(c));
  return chords.length ? chords.slice(0, 8) : undefined;
};
const barCount = (x) => (Number.isFinite(+x) && +x > 0 ? clamp(Math.round(+x), 1, 32) : undefined);
function cleanSection(s, i) {
  return {
    name: words(s?.name, 40) || 'Part ' + (i + 1),
    bars: barCount(s?.bars) || 8,
    intensity: level(s?.intensity) || 3,
    chords: chordList(s?.chords),
    playing: partNames(s?.playing ?? s?.parts),
  };
}

// ---- Reading a song, including ones made by hand ----
function weigh(song, s, bar) {
  const weights = Array(12).fill(0);
  let bass = null,
    low = 200;
  for (const t of song.tracks) {
    if (t.audio || t.inst === 'disco_drums') continue;
    for (const n of s.parts[t.id] || []) {
      const overlap = bar < 0 ? n.len : Math.min(n.at + n.len, bar * 4 + 4) - Math.max(n.at, bar * 4);
      if (overlap <= 0) continue;
      weights[n.midi % 12] += overlap;
      if (bar >= 0 && n.midi < low) {
        low = n.midi;
        bass = n.midi % 12;
      }
    }
  }
  return { weights, bass };
}
function hearChords(song, s, key) {
  const chords = [];
  for (let b = 0; b < Math.min(8, s.bars); b++) {
    const { weights, bass } = weigh(song, s, b);
    chords.push(nameChord(weights, bass) || chords.at(-1) || null);
  }
  const first = chords.find(Boolean) || key.name.split(' ')[0] + (key.mode === 'minor' ? 'm' : '');
  const full = chords.map((c) => c || first);
  return full.length === 8 && full.slice(0, 4).join() === full.slice(4).join() ? full.slice(0, 4) : full;
}
export function read(song) {
  const stored = song.plan && typeof song.plan === 'object' ? song.plan : {};
  const total = Array(12).fill(0);
  for (const s of song.sections) weigh(song, s, -1).weights.forEach((w, i) => (total[i] += w));
  const key = parseKey(stored.key) || (total.some(Boolean) ? guessKey(total) : makeKey(0, 'major'));
  const sections = song.sections.map((s) => {
    const known = stored.sections?.[s.id];
    const playing = [
      ...new Set(song.tracks.filter((t) => !t.audio && s.parts[t.id]?.length).map((t) => partOf(t))),
    ];
    return {
      id: s.id,
      name: s.name,
      bars: s.bars,
      intensity: level(known?.intensity) || clamp(playing.length, 1, 5),
      chords: chordList(known?.chords) || hearChords(song, s, key),
      playing,
    };
  });
  return {
    title: song.title,
    world: song.world,
    bpm: song.bpm,
    key,
    feel: Object.hasOwn(feels, stored.feel) ? stored.feel : 'pop',
    seed: Number.isInteger(stored.seed) ? stored.seed >>> 0 : hash(song.title),
    beat: validBeat(stored.beat) ? stored.beat : null,
    speed: song.speed,
    sections,
  };
}
// What the planner is shown. Section numbers are how it refers back.
export function outline(song) {
  const r = read(song);
  const f = resolveFlyer(song);
  return {
    title: r.title,
    world: r.world,
    bpm: r.bpm,
    key: r.key.name,
    feel: r.feel,
    speed: song.speed,
    flyer: {
      prompts: f.prompts,
      formation: f.formation,
      trail: f.trail,
      scale: f.scale,
    },
    tracks: song.tracks.map((t) => ({
      name: t.name,
      audio: Boolean(t.audio),
      muted: Boolean(t.muted),
      solo: Boolean(t.solo),
      visual: (() => {
        const v = resolveVisual(t);
        return { shape: v.shape, color: v.color || 'auto', lane: v.lane, height: v.height, size: v.size };
      })(),
    })),
    sections: r.sections.map((s, i) => ({
      section: i + 1,
      name: s.name,
      bars: s.bars,
      intensity: levelNames[s.intensity],
      chords: s.chords,
      playing: s.playing,
    })),
  };
}

const flyerFormationKeys = new Set(flyerFormations.map(([k]) => k));
const flyerTrailKeys = new Set(flyerTrails.map(([k]) => k));
const allFlyerPresetPrompts = flyerPresets.filter(([, p]) => !!p).map(([, p]) => p);
const visualShapeKeys = new Set(visualShapes.map(([k]) => k));
const visualLaneKeys = new Set(visualLanes.map(([k]) => k));
const visualHeightKeys = new Set(visualHeights.map(([k]) => k));
const visualReactKeys = new Set(visualReacts.map(([k]) => k));
const namedVisualColors = {
  red: '#ef4444',
  crimson: '#e63946',
  orange: '#ff7a29',
  amber: '#f59e0b',
  gold: '#fbbf24',
  yellow: '#facc15',
  green: '#22c55e',
  emerald: '#10b981',
  teal: '#14b8a6',
  cyan: '#38e8ff',
  aqua: '#22d3ee',
  blue: '#3b82f6',
  indigo: '#6366f1',
  purple: '#a855f7',
  violet: '#8b5cf6',
  magenta: '#ec4899',
  pink: '#f472b6',
  white: '#f8fafc',
};

function expandFlyerPrompt(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  const exact = flyerPresets.find(([name, p]) => p && name.toLowerCase() === low);
  if (exact) return exact[1];
  const shortAlias = {
    cat: 'Flying Cat',
    kitty: 'Flying Cat',
    dog: 'Flying Dog',
    puppy: 'Flying Dog',
    hero: 'Caped Hero',
    superhero: 'Caped Hero',
    whale: 'Sky Whale',
    ship: 'Starfighter',
    spaceship: 'Starfighter',
    saucer: 'UFO',
  }[low];
  if (shortAlias) return flyerPresets.find(([name]) => name === shortAlias)?.[1] || s;
  return s.slice(0, 240);
}

function shortFlyerName(prompt) {
  const preset = flyerPresets.find(([, p]) => p === prompt);
  if (preset) return preset[0];
  return prompt.length > 32 ? prompt.slice(0, 29) + '...' : prompt;
}

export function applyFlyer(song, spec) {
  if (!spec || typeof spec !== 'object') return [];
  const cur = resolveFlyer(song);
  let prompts = [...cur.prompts];
  let formation = cur.formation;
  let trail = cur.trail;
  let scale = cur.scale;
  let changed = false;
  const notes = [];

  if (spec.clear === true || spec.prompts === null || (Array.isArray(spec.prompts) && spec.prompts.length === 0)) {
    if (prompts.length) {
      prompts = [];
      changed = true;
      notes.push('Cleared flyers');
    }
  } else if (spec.all === true) {
    const extras = prompts.filter((p) => !allFlyerPresetPrompts.includes(p));
    prompts = [...allFlyerPresetPrompts, ...extras].slice(0, 16);
    changed = true;
    notes.push('All ' + prompts.length + ' flyers active');
  } else {
    if (spec.prompts !== undefined) {
      const next = (Array.isArray(spec.prompts) ? spec.prompts : [spec.prompts])
        .map(expandFlyerPrompt)
        .filter(Boolean);
      const unique = [...new Set(next)].slice(0, 16);
      if (unique.length && unique.join('|') !== prompts.join('|')) {
        prompts = unique;
        changed = true;
        notes.push('Flyers: ' + named(prompts.map(shortFlyerName)));
      }
    }
    if (spec.add !== undefined) {
      const toAdd = (Array.isArray(spec.add) ? spec.add : [spec.add]).map(expandFlyerPrompt).filter(Boolean);
      const added = [];
      for (const p of toAdd) {
        if (!prompts.includes(p) && prompts.length < 16) {
          prompts.push(p);
          added.push(shortFlyerName(p));
        }
      }
      if (added.length) {
        changed = true;
        notes.push('Added ' + named(added));
      }
    }
    if (spec.remove !== undefined) {
      const terms = (Array.isArray(spec.remove) ? spec.remove : [spec.remove])
        .map((x) => String(x || '').trim().toLowerCase())
        .filter(Boolean);
      const beforeLen = prompts.length;
      prompts = prompts.filter((p) => {
        const low = p.toLowerCase();
        const short = shortFlyerName(p).toLowerCase();
        return !terms.some((t) => low.includes(t) || short.includes(t));
      });
      if (prompts.length !== beforeLen) {
        changed = true;
        notes.push('Removed flyer');
      }
    }
  }

  if (typeof spec.formation === 'string') {
    const raw = spec.formation.trim().toLowerCase();
    const mapped =
      raw === 'ring' || raw === 'sky ring'
        ? 'circle'
        : raw === 'v-formation' || raw === 'v formation'
          ? 'v'
          : raw === 'diagonal'
            ? 'echelon'
            : raw;
    if (flyerFormationKeys.has(mapped) && mapped !== formation) {
      formation = mapped;
      changed = true;
      const label = flyerFormations.find(([k]) => k === formation)?.[1] || formation;
      notes.push(label);
    }
  }
  if (typeof spec.trail === 'string') {
    const raw = spec.trail.trim().toLowerCase();
    const mapped = raw === 'embers' || raw === 'flames' ? 'fire' : raw === 'off' ? 'none' : raw;
    if (flyerTrailKeys.has(mapped) && mapped !== trail) {
      trail = mapped;
      changed = true;
      notes.push(mapped === 'none' ? 'No flyer trail' : mapped[0].toUpperCase() + mapped.slice(1) + ' trail');
    }
  }
  if (spec.scale !== undefined && Number.isFinite(+spec.scale)) {
    const s = clamp(Math.round(+spec.scale * 100) / 100, 0.4, 2.4);
    if (Math.abs(s - scale) >= 0.02) {
      scale = s;
      changed = true;
      notes.push('Flyer size ' + scale.toFixed(1) + 'x');
    }
  }
  if (changed) {
    song.flyer = { prompt: prompts[0] || '', prompts, scale, formation, trail };
  }
  return notes;
}

function matchTracks(song, key) {
  const raw = String(key || '').trim().toLowerCase();
  if (!raw) return [];
  if (raw === 'all' || raw === 'everything' || raw === 'every track') return [...song.tracks];
  // First match by track name or filename (covers imported audio stems like Vocals, Drums, Bass, Synths / Other)
  const byName = song.tracks.filter(
    (t) =>
      t.name.toLowerCase() === raw ||
      t.name.toLowerCase().includes(raw) ||
      (t.audio && String(t.file || '').toLowerCase().includes(raw)),
  );
  if (byName.length) return byName;
  const [part] = partNames([raw]);
  if (part) return song.tracks.filter((t) => !t.audio && partOf(t) === part);
  return [];
}

function parseColor(raw) {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim().toLowerCase();
  if (!s || s === 'auto' || s === 'default') return '';
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (Object.hasOwn(namedVisualColors, s)) return namedVisualColors[s];
  for (const [name, hex] of Object.entries(namedVisualColors)) {
    if (s.includes(name)) return hex;
  }
  return undefined;
}

export function applyVisuals(song, spec) {
  if (!spec || typeof spec !== 'object') return [];
  const notes = [];
  for (const [targetKey, patch] of Object.entries(spec)) {
    if (!patch || typeof patch !== 'object') continue;
    const tracks = matchTracks(song, targetKey);
    if (!tracks.length) continue;
    let touched = false;
    for (const t of tracks) {
      if (patch.reset === true) {
        delete t.visual;
        touched = true;
        continue;
      }
      const v = { ...resolveVisual(t) };
      if (patch.color !== undefined) {
        const c = parseColor(patch.color);
        if (c !== undefined && c !== v.color) {
          v.color = c;
          touched = true;
        }
      }
      if (typeof patch.shape === 'string') {
        const sh = patch.shape.trim().toLowerCase();
        const mapped =
          sh === 'orbs' || sh === 'glow'
            ? 'orb'
            : sh === 'rings'
              ? 'ring'
              : sh === 'pillars' || sh === 'beams' || sh === 'beam'
                ? 'pillar'
                : sh === 'sparks'
                  ? 'spark'
                  : sh === 'hidden' || sh === 'hide' || sh === 'none'
                    ? 'off'
                    : sh;
        if (visualShapeKeys.has(mapped) && mapped !== v.shape) {
          v.shape = mapped;
          touched = true;
        }
      }
      if (typeof patch.lane === 'string') {
        const ln = patch.lane.trim().toLowerCase();
        if (visualLaneKeys.has(ln) && ln !== v.lane) {
          v.lane = ln;
          touched = true;
        }
      }
      if (typeof patch.height === 'string') {
        const ht = patch.height.trim().toLowerCase();
        if (visualHeightKeys.has(ht) && ht !== v.height) {
          v.height = ht;
          touched = true;
        }
      }
      if (typeof patch.react === 'string') {
        const rc = patch.react.trim().toLowerCase();
        if (visualReactKeys.has(rc) && rc !== v.react) {
          v.react = rc;
          touched = true;
        }
      }
      for (const [k, lo, hi] of [
        ['size', 0.3, 3.0],
        ['sensitivity', 0.2, 2.5],
        ['spread', 0.2, 3.0],
        ['drift', 0.1, 3.0],
        ['distance', 25, 130],
        ['rate', 0.04, 0.5],
      ]) {
        if (patch[k] !== undefined && Number.isFinite(+patch[k])) {
          const val = clamp(Math.round(+patch[k] * 100) / 100, lo, hi);
          if (Math.abs(val - v[k]) >= 0.01) {
            v[k] = val;
            touched = true;
          }
        }
      }
      if (touched) t.visual = v;
    }
    if (touched) {
      const label = targetKey.toLowerCase() === 'all' ? 'All flight visuals' : tracks[0].name + ' visuals';
      notes.push(patch.reset === true ? label + ' reset' : label + ' updated');
    }
  }
  return notes;
}

// ---- Writing notes ----
function trackFor(song, part, feel) {
  let t = song.tracks.find((t) => partOf(t) === part);
  if (!t) {
    const [inst, name, gain] = parts[part];
    t = { ...instrument(feels[feel].inst?.[part] || inst, name), gain };
    song.tracks.push(t);
  }
  return t;
}
function render(song, state, i, which) {
  const s = song.sections[i],
    info = state.sections[i];
  for (const part of which) {
    const t = trackFor(song, part, state.feel);
    const notes = write(part, {
      key: state.key,
      feel: state.feel,
      beat: state.beat,
      seed: state.seed,
      bars: s.bars,
      name: s.name,
      intensity: info.intensity,
      chords: info.chords,
      last: i === song.sections.length - 1 && song.sections.length > 1,
      next: state.sections[i + 1]?.intensity ?? 0,
    });
    if (notes.length) s.parts[t.id] = notes;
    else delete s.parts[t.id];
  }
}
function store(song, state) {
  song.plan = {
    key: state.key.name,
    feel: state.feel,
    seed: state.seed,
    ...(state.beat ? { beat: { bpm: song.bpm, bars: state.beat.bars, steps: state.beat.steps } } : {}),
    sections: Object.fromEntries(
      state.sections.map((s, i) => [song.sections[i].id, { intensity: s.intensity, chords: s.chords }]),
    ),
  };
}
const chordsFor = (key, name) =>
  (key.mode === 'minor'
    ? /chorus|drop|climax/i.test(name)
      ? [5, 2, 6, 0]
      : [0, 5, 2, 6]
    : /chorus|drop|climax/i.test(name)
      ? [3, 0, 4, 5]
      : [0, 4, 5, 3]
  ).map((d) => {
    const pc = key.scale[d],
      names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    const minor = mod(key.scale[(d + 2) % 7] - pc) === 3;
    return names[pc] + (minor ? 'm' : '');
  });

/** A complete song from a planner reply. `heard` is what the person actually said. */
export function build(plan, heard = '', beat = null) {
  const song = fresh();
  song.tracks = [];
  song.sections = [];
  const key = parseKey(plan.key) || makeKey(0, 'major');
  let sections = (Array.isArray(plan.sections) ? plan.sections : []).slice(0, 16).map(cleanSection);
  if (sections.length < 2) throw Error('That did not come back as a full song. Try describing it again.');
  const no = refused(heard),
    yes = mentioned(heard).filter((p) => !no.includes(p));
  const top = Math.max(...sections.map((s) => s.intensity));
  // A plan with no real peak gets one where a listener expects it.
  if (top < 4) {
    const peak = sections.find((s) => /chorus|drop|climax|peak/i.test(s.name));
    if (peak && !/\b(calm|quiet|gentle|sleep|ambient|soft)\b/i.test(heard)) peak.intensity = 4;
  }
  for (const s of sections) {
    s.playing = s.playing.filter((p) => !no.includes(p));
    s.chords ||= chordsFor(key, s.name);
  }
  // Every instrument the person named plays at least in the biggest section.
  const big = sections.reduce((a, b) => (b.intensity > a.intensity ? b : a));
  for (const p of yes) if (!sections.some((s) => s.playing.includes(p))) big.playing.push(p);
  for (const s of sections) if (!s.playing.length) s.playing = [no.includes('pads') ? 'piano' : 'pads'];
  song.title = words(plan.title, 80) || 'New song';
  song.world = words(plan.world, 400) || song.world;
  const said = /\b(\d{2,3})\s*(?:bpm|beats? (?:per|a) minute)\b/i.exec(heard);
  song.bpm = beat ? beat.bpm : clamp(Math.round(+said?.[1] || +plan.bpm || 110), 40, 220);
  const flight = Number(plan.flight);
  if (plan.flight !== undefined && Number.isFinite(flight)) song.speed = clamp(flight, 0, 3);
  const state = {
    key,
    feel: feelOf(plan.feel),
    seed: hash(heard + song.title),
    beat: beat && !beat.steady ? beat : null,
    sections,
  };
  song.sections = sections.map((s) => section(s.name, s.bars));
  // Tracks appear in a steady top to bottom order, not the order they enter.
  for (const p of Object.keys(parts))
    if (sections.some((s) => s.playing.includes(p))) trackFor(song, p, state.feel);
  sections.forEach((s, i) => render(song, state, i, s.playing));
  if (plan.flyer) applyFlyer(song, plan.flyer);
  if (plan.visuals) applyVisuals(song, plan.visuals);
  store(song, state);
  return song;
}

const named = (x) => (x.length > 1 ? x.slice(0, -1).join(', ') + ' and ' + x.at(-1) : x[0]);
const plain = (p) => parts[p][1].toLowerCase();

// Models sometimes restyle things nobody mentioned. Only let through what was asked about.
const asked = {
  bpm: /\b(bpm|tempo|fast\w*|slow\w*|speed|quick\w*|beats? (per|a) minute|energ\w+|upbeat|laid.?back|chill\w*|double|half|\d{2,3})\b/i,
  key: /\b(key|major|minor|transpose|semitones?|octave|sad\w*|happ\w+|dark\w*|bright\w*|mood\w*|melanchol\w+|hopeful|uplift\w*|sinister|myster\w+|triumph\w*|emotion\w*|higher|lower)\b/i,
  chords: /\b(chords?|harmon\w+|progression|sad\w*|happ\w+|dark\w*|bright\w*|mood\w*|jazz\w*|melanchol\w+|hopeful|uplift\w*|tens\w+|major|minor|emotion\w*|myster\w+|sinister)\b/i,
  title: /\b(title|call|name|rename)\b/i,
  bars: /\b(bars?|long\w*|short\w*|extend\w*|double|half|twice|cut|trim|length)\b/i,
};

/**
 * Changes a song in place and returns a list of what really changed, in plain words.
 * `ids` are the section ids the planner saw, so a later edit cannot shift its numbers.
 */
export function revise(song, patch, heard = '', ids = song.sections.map((s) => s.id)) {
  const state = read(song),
    done = [];
  const at = (n) => song.sections.findIndex((s) => s.id === ids[Math.round(+n) - 1]);
  const redo = new Map();
  const again = (i, which) => {
    const id = song.sections[i].id;
    if (!redo.has(id)) redo.set(id, new Set());
    for (const p of which) redo.get(id).add(p);
  };
  const everything = () => state.sections.forEach((s, i) => again(i, s.playing));

  const world = words(patch.world, 400);
  if (world && world !== song.world) {
    song.world = world;
    done.push('The world is now ' + describe(world).label.toLowerCase().replaceAll(' · ', ', '));
  }
  const title = words(patch.title, 80);
  if (title && title !== song.title && asked.title.test(heard)) {
    song.title = title;
    done.push('Renamed to ' + title);
  }
  const flight = Number(patch.flight);
  if (patch.flight !== undefined && patch.flight !== null && Number.isFinite(flight) && clamp(flight, 0, 3) !== song.speed) {
    done.push('Flying ' + (flight > song.speed ? 'faster' : 'slower'));
    song.speed = clamp(flight, 0, 3);
  }
  const bpm = Math.round(+patch.bpm);
  if (bpm && asked.bpm.test(heard) && clamp(bpm, 40, 220) !== song.bpm) {
    song.bpm = clamp(bpm, 40, 220);
    done.push(song.bpm + ' BPM');
  }
  const key = asked.key.test(heard) && parseKey(patch.key);
  if (key && key.name !== state.key.name) {
    if (key.mode === state.key.mode) {
      // Same scale, new home note: shift every note, including hand edits.
      let shift = mod(key.tonic - state.key.tonic);
      if (shift > 6) shift -= 12;
      for (const s of state.sections) s.chords = s.chords.map((c) => transpose(c, shift));
      for (const s of song.sections)
        for (const t of song.tracks)
          if (!t.audio && t.inst !== 'disco_drums')
            for (const n of s.parts[t.id] || []) n.midi = clamp(n.midi + shift, 0, 127);
    } else {
      for (const s of state.sections) s.chords = s.chords.map((c) => remap(c, state.key, key));
      state.sections.forEach((s, i) => again(i, s.playing.filter((p) => p !== 'drums')));
    }
    state.key = key;
    done.push('Now in ' + key.name);
  }
  if (patch.feel && feelOf(patch.feel) !== state.feel) {
    state.feel = feelOf(patch.feel);
    everything();
    done.push(state.feel[0].toUpperCase() + state.feel.slice(1) + ' feel');
  }
  if (patch.beat === 'clear' && state.beat) {
    state.beat = null;
    state.sections.forEach((s, i) => again(i, s.playing.filter((p) => ['drums', 'bass'].includes(p))));
    done.push('Your tapped beat is off');
  }

  // "Just piano" means exactly that, even when the plan was loose about it.
  const just = mentioned(/\b(?:just|only|nothing but|(?:everything|all) (?:but|except(?: for)?))\s+(?:(?:the|a|an|with|some)\s+)*((?:\w+\s*,?\s*){1,5})/i.exec(heard)?.[1] || '');
  const affected = new Map();
  const note = (text, i) => {
    if (!affected.has(text)) affected.set(text, []);
    affected.get(text).push(i);
  };
  const edits = (Array.isArray(patch.edit) ? patch.edit : []).slice(0, 40);
  for (const e of edits) {
    const targets = [];
    for (const n of Array.isArray(e?.section) ? e.section : [e?.section]) {
      if (String(n).toLowerCase() === 'all') targets.push(...song.sections.keys());
      else if (at(n) >= 0) targets.push(at(n));
    }
    for (const i of new Set(targets)) {
      const s = song.sections[i],
        info = state.sections[i];
      const name = words(e.name, 40);
      if (name && name !== s.name && asked.title.test(heard)) {
        note('renamed ' + name, i);
        s.name = info.name = name;
      }
      const before = info.playing,
        only =
          just.length && (e.only || edits.length === 1) && !partNames(e.add).some((p) => !just.includes(p))
            ? just
            : partNames(e.only),
        remove = partNames(e.remove);
      let after = only.length ? only : before.filter((p) => !remove.includes(p));
      after = [...new Set([...after, ...partNames(e.add)])];
      // Already at full strength and asked for more: bring in what is missing.
      if (
        info.intensity === 5 &&
        level(e.intensity) === 5 &&
        after.every((p) => before.includes(p)) &&
        /\b(big\w*|huge\w*|more|epic|full\w*|energ\w+|massive|loud\w*)\b/i.test(heard)
      )
        after.push(...['strings', 'arpeggio', 'lead', 'organ', 'keys'].filter((p) => !after.includes(p)).slice(0, 1));
      const gone = before.filter((p) => !after.includes(p)),
        added = after.filter((p) => !before.includes(p));
      for (const t of song.tracks) if (gone.includes(partOf(t))) delete s.parts[t.id];
      info.playing = after;
      if (gone.length) note(named(gone.map(plain)) + ' out', i);
      if (added.length) {
        again(i, added);
        note(named(added.map(plain)) + ' in', i);
      }
      const chords = asked.chords.test(heard) && chordList(e.chords);
      if (chords && chords.join() !== info.chords.join()) {
        info.chords = chords;
        again(i, after.filter((p) => p !== 'drums'));
        note('new chords', i);
      }
      const n = level(e.intensity);
      if (n && n !== info.intensity) {
        note(n > info.intensity ? 'bigger' : 'quieter', i);
        info.intensity = n;
        again(i, after);
        // The section before it may now build up to it.
        if (i && state.sections[i - 1].playing.includes('drums')) again(i - 1, ['drums']);
      }
      const bars = asked.bars.test(heard) && barCount(e.bars);
      if (bars && bars !== s.bars) {
        resizeSection(s, bars);
        info.bars = bars;
        again(i, after);
        note(bars + ' bars', i);
      }
    }
  }

  const remove = (Array.isArray(patch.delete) ? patch.delete : []).map(at).filter((i) => i >= 0);
  const ending = song.sections.at(-1).id;
  for (const i of [...new Set(remove)].sort((a, b) => b - a)) {
    if (song.sections.length < 2) break;
    done.push('Removed ' + song.sections[i].name);
    song.sections.splice(i, 1);
    state.sections.splice(i, 1);
  }
  for (const raw of (Array.isArray(patch.insert) ? patch.insert : []).slice(0, 8)) {
    const s = cleanSection(raw, song.sections.length),
      after = +raw.after === 0 ? -1 : at(raw.after);
    const i = +raw.after === 0 ? 0 : after >= 0 ? after + 1 : song.sections.length;
    const near = state.sections[Math.max(0, i - 1)];
    s.chords ||= near.chords;
    if (!s.playing.length) s.playing = near.playing;
    song.sections.splice(i, 0, section(s.name, s.bars));
    state.sections.splice(i, 0, s);
    again(i, s.playing);
    done.push('Added ' + s.name);
  }
  // A new last section needs the ending, and the old one should no longer stop.
  if (song.sections.at(-1).id !== ending) {
    const old = song.sections.findIndex((s) => s.id === ending);
    if (old >= 0) again(old, state.sections[old].playing);
    again(song.sections.length - 1, state.sections.at(-1).playing);
  }

  const used = new Set(state.sections.flatMap((s) => s.playing));
  for (const [i, s] of song.sections.entries()) if (redo.has(s.id)) render(song, state, i, redo.get(s.id));
  // Drop only tracks this change emptied.
  const had = new Set(read({ ...song, plan: undefined }).sections.flatMap((s) => s.playing));
  const dropped = [...affected.keys()].some((k) => k.endsWith(' out'));
  if (dropped) song.tracks = song.tracks.filter((t) => t.audio || used.has(partOf(t)) || had.has(partOf(t)));

  for (const [p, move] of Object.entries(patch.mix && typeof patch.mix === 'object' ? patch.mix : {})) {
    const found = matchTracks(song, p);
    const how = String(move).toLowerCase().trim();
    if (!found.length || !/^(up|down|mute|unmute|solo|unsolo|louder|quieter)$/.test(how)) continue;
    for (const t of found) {
      if (how === 'mute' || how === 'unmute') t.muted = how === 'mute';
      else if (how === 'solo' || how === 'unsolo') t.solo = how === 'solo';
      else t.gain = clamp(t.gain * (/up|louder/.test(how) ? 1.4 : 0.68), 0.05, 1.2);
    }
    const label = p.toLowerCase() === 'all' ? 'All tracks' : found[0].name;
    done.push(
      label +
        ' ' +
        ({ up: 'louder', down: 'quieter', mute: 'muted', unmute: 'back on', solo: 'soloed', unsolo: 'unsoloed' }[how] ||
          how),
    );
  }
  if (patch.flyer) done.push(...applyFlyer(song, patch.flyer));
  if (patch.visuals) done.push(...applyVisuals(song, patch.visuals));
  for (const [text, where] of affected) {
    const all = where.length === state.sections.length && where.length > 2;
    done.push((all ? 'Whole song' : named([...new Set(where.map((i) => state.sections[i]?.name || 'Section'))])) + ': ' + text);
  }
  store(song, state);
  return done;
}

/** Sets the tempo and plays the tapped rhythm wherever the drums play. */
export function useBeat(song, beat) {
  const state = read(song);
  song.bpm = beat.bpm;
  state.beat = beat.steady ? null : beat;
  if (!state.sections.some((s) => s.playing.includes('drums')))
    state.sections.forEach((s, i) => {
      // Leave a quiet opening and ending alone in a longer song.
      if (state.sections.length < 3 || (i && i < state.sections.length - 1)) s.playing.push('drums');
    });
  state.sections.forEach((s, i) => {
    if (!beat.steady || !song.sections[i].parts[song.tracks.find((t) => partOf(t) === 'drums')?.id]?.length)
      render(
        song,
        state,
        i,
        s.playing.filter((p) => p === 'drums' || (p === 'bass' && !beat.steady)),
      );
  });
  store(song, state);
}
