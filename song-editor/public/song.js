import { initialWorld } from './landscape.js';
import { flyerStuntKeys, stuntPresets } from './flyer-stunts.js';
export { stuntPresets };
const flyerFormationKeys = ['v', 'circle', 'line', 'echelon', 'swarm', 'weave', 'center', 'left', 'right'];
const flyerTrailKeys = ['auto', 'stardust', 'rainbow', 'fire', 'neon', 'none'];
const lyricStyleKeys = ['cinema', 'glow', 'karaoke'];
const lyricSizeKeys = ['sm', 'md', 'lg'];
const lyricPosKeys = ['bottom', 'center', 'top'];
export const cameraPresets = [
  ['', 'Keep camera'],
  ['chase', 'Chase behind'],
  ['orbit', 'Hero orbit'],
  ['autopan', 'Auto pan 360°'],
  ['low', 'Low sweep'],
  ['high', 'High soar'],
];
const cameraPresetKeys = cameraPresets.map(([k]) => k).concat(['keep']);
export const patches = {
  fm_rhodes: ['Rhodes', 'harmony', 4],
  disco_piano: ['Piano', 'harmony', 0],
  organ: ['Organ', 'harmony', 16],
  warm_pad: ['Warm pad', 'harmony', 89],
  juno_pad: ['Juno pad', 'harmony', 90],
  disco_strings: ['Strings', 'harmony', 48],
  synth_bass: ['Synth bass', 'bass', 38],
  acid_bass: ['Acid bass', 'bass', 39],
  slap_bass: ['Slap bass', 'bass', 36],
  sparkle_arp: ['Plucked arp', 'arp', 80],
  lead_synth: ['Lead synth', 'lead', 81],
  disco_drums: ['Studio kit', 'drums', 0],
};
export const drums = {
  36: 'Kick',
  38: 'Snare',
  39: 'Clap',
  42: 'Closed hat',
  43: 'Low tom',
  45: 'Mid tom',
  46: 'Open hat',
  48: 'High tom',
};
export const visualRoles = [
  ['vocals', 'Vocals'],
  ['drums', 'Drums'],
  ['bass', 'Bass'],
  ['harmony', 'Synths / Harmony'],
  ['lead', 'Lead'],
  ['arp', 'Arp / Pluck'],
];
export const visualShapes = [
  ['auto', 'Auto (by role)'],
  ['orb', 'Glow orb'],
  ['ring', 'Ground ring'],
  ['pillar', 'Light pillar'],
  ['spark', 'Rising spark'],
  ['off', 'Hidden'],
];
export const visualLanes = [
  ['auto', 'Auto'],
  ['left', 'Left'],
  ['center', 'Center'],
  ['right', 'Right'],
  ['wide', 'Wide stereo'],
  ['custom', 'Custom X'],
];
export const visualHeights = [
  ['auto', 'Auto'],
  ['ground', 'Ground'],
  ['low', 'Low'],
  ['mid', 'Mid'],
  ['high', 'High'],
  ['custom', 'Custom Y'],
];
export const visualReacts = [
  ['spectral', 'Follow tone'],
  ['transient', 'Punch on hits'],
  ['pulse', 'Steady pulse'],
];
const rolePresets = {
  vocals: { shape: 'orb', lane: 'center', height: 'high', distance: 56, spread: 0.9, size: 1.1, rate: 0.12, sensitivity: 1.15, drift: 1.0, react: 'spectral' },
  drums: { shape: 'auto', lane: 'wide', height: 'low', distance: 60, spread: 1.2, size: 1.15, rate: 0.09, sensitivity: 1.25, drift: 1.1, react: 'transient' },
  bass: { shape: 'ring', lane: 'center', height: 'ground', distance: 76, spread: 0.7, size: 1.15, rate: 0.16, sensitivity: 1.1, drift: 0.8, react: 'spectral' },
  harmony: { shape: 'pillar', lane: 'wide', height: 'mid', distance: 64, spread: 1.4, size: 1.05, rate: 0.16, sensitivity: 1.0, drift: 0.9, react: 'spectral' },
  lead: { shape: 'orb', lane: 'wide', height: 'high', distance: 54, spread: 1.3, size: 1.0, rate: 0.11, sensitivity: 1.1, drift: 1.1, react: 'spectral' },
  arp: { shape: 'spark', lane: 'wide', height: 'mid', distance: 52, spread: 1.5, size: 0.95, rate: 0.09, sensitivity: 1.15, drift: 1.4, react: 'transient' },
};
export function guessRole(name = '') {
  const s = String(name).toLowerCase();
  if (/\b(drum|drums|kick|snare|perc|percussion|beat|hat|kit|cymbal)\b/.test(s)) return 'drums';
  if (/\b(bass|sub|808)\b/.test(s)) return 'bass';
  if (/\b(vocal|vocals|vox|voice|sing|choir|acapella|lyric)\b/.test(s)) return 'vocals';
  if (/\b(arp|pluck|seq)\b/.test(s)) return 'arp';
  if (/\b(lead|melody|solo|guitar|brass)\b/.test(s)) return 'lead';
  if (/\b(other|synth|synths|pad|pads|key|keys|piano|chord|chords|harm|harmony|string|strings|inst|instrumental)\b/.test(s))
    return 'harmony';
  return 'vocals';
}
export function visualPreset(role = 'vocals') {
  const r = Object.hasOwn(rolePresets, role) ? role : 'vocals';
  return { role: r, color: '', x: 0, y: 0, ...rolePresets[r] };
}
export function resolveVisual(track) {
  const baseRole =
    track?.visual?.role ||
    (track?.audio ? guessRole((track.name || '') + ' ' + (track.file || '')) : patches[track?.inst]?.[1] || 'lead');
  const base = track?.audio
    ? visualPreset(baseRole)
    : {
        role: baseRole,
        color: '',
        shape: 'auto',
        lane: 'auto',
        x: 0,
        height: 'auto',
        y: 0,
        distance: 56,
        spread: 1,
        size: 1,
        rate: 0.14,
        sensitivity: 1,
        drift: 1,
        react: 'spectral',
      };
  return { ...base, ...(track?.visual || {}), role: baseRole };
}
export function resolveFlyer(song) {
  const f = song?.flyer || {};
  let prompts = [];
  if (Array.isArray(f.prompts)) {
    prompts = f.prompts.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim());
  } else if (typeof f.prompt === 'string' && f.prompt.trim()) {
    prompts = [f.prompt.trim()];
  }
  return {
    prompt: prompts[0] || '',
    prompts,
    scale: Number.isFinite(f.scale) ? f.scale : 1,
    formation: flyerFormationKeys.includes(f.formation) ? (f.formation === 'center' ? 'v' : f.formation) : 'v',
    trail: flyerTrailKeys.includes(f.trail) ? f.trail : 'auto',
  };
}
export function resolveLyrics(song) {
  const l = song?.lyrics || {};
  const text = typeof l.text === 'string' ? l.text : '';
  return {
    text,
    show: typeof l.show === 'boolean' ? l.show : !!text.trim(),
    style: lyricStyleKeys.includes(l.style) ? l.style : 'cinema',
    size: lyricSizeKeys.includes(l.size) ? l.size : 'md',
    position: lyricPosKeys.includes(l.position) ? l.position : 'bottom',
    offset: Number.isFinite(l.offset) ? l.offset : 0,
  };
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const uid = () => crypto.randomUUID();
export const pitch = (m) =>
  ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][m % 12] + (Math.floor(m / 12) - 1);
export const time = (s) =>
  Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') + '.' + Math.floor((s % 1) * 10);
export function instrument(inst, name = patches[inst][0]) {
  return { id: uid(), name, inst, gain: 0.62, muted: false, solo: false };
}
export function section(name, bars = 8) {
  return { id: uid(), name, bars, parts: {} };
}
export function copySection(s) {
  const copy = structuredClone(s);
  copy.name = s.name + ' copy';
  copy.id = uid();
  return copy;
}
export function resizeSection(s, bars) {
  for (const [id, notes] of Object.entries(s.parts)) {
    s.parts[id] = notes
      .filter((n) => n.at < bars * 4)
      .map((n) => ({ ...n, len: Math.min(n.len, bars * 4 - n.at) }));
  }
  s.bars = bars;
}
export function fresh(demo = false) {
  const tracks = [
    instrument('fm_rhodes', 'Keys'),
    instrument('synth_bass', 'Bass'),
    instrument('lead_synth', 'Lead'),
    instrument('disco_drums', 'Drums'),
  ];
  const song = {
    version: 1,
    title: demo ? 'Afterglow · Demo' : 'Untitled song',
    bpm: 112,
    world: initialWorld,
    speed: 1,
    tracks,
    sections: [],
  };
  if (!demo) {
    song.sections.push(section('Intro'));
    return song;
  }
  // Original study. Repeated motifs are ordinary editable notes in separate sections.
  const chords = [
    [50, 57, 60, 65],
    [46, 53, 57, 62],
    [53, 57, 60, 64],
    [48, 55, 58, 64],
    [43, 50, 53, 58],
    [45, 52, 55, 60],
  ];
  const form = [
    ['Intro', 4, 0],
    ['Verse', 8, 1],
    ['Lift', 4, 2],
    ['Chorus', 12, 3],
    ['Break', 4, 0],
    ['Verse II', 8, 2],
    ['Finale', 12, 3],
    ['Outro', 4, 1],
  ];
  for (const [i, [name, bars, energy]] of form.entries()) {
    const s = section(name, bars);
    song.sections.push(s);
    for (let b = 0; b < bars; b++) {
      const tones = chords[(i === 2 ? [4, 1, 3, 5] : i === 4 ? [1, 2, 4, 3] : [0, 1, 2, 3])[b % 4]];
      const put = (j, at, midi, len, v) => {
        (s.parts[tracks[j].id] ??= []).push({ at: 4 * b + at, midi, len, v });
      };
      for (const m of tones) {
        put(0, 0, m, energy >= 2 ? 1.5 : 3.5, 0.53);
        if (energy >= 2) put(0, 2.5, m, 0.75, 0.43);
      }
      if (energy || b >= 2) {
        put(1, 0, tones[0] - 12, 1.5, 0.72);
        put(1, energy === 3 ? 1.75 : 2, tones[0] - 12, 1.25, 0.62);
        if (energy >= 2) put(1, 3.5, tones[0], 0.5, 0.55);
      }
      if ((energy >= 1 || i === 4) && i !== 7) {
        const line = energy === 3 ? [3, 2, 1, 2, 3] : [2, 3, 1];
        line.forEach((k, j) =>
          put(
            2,
            [0.25, 1, 1.75, 2.5, 3.25][j],
            tones[k] + 12 + (b % 4 === 3 && j === 0 ? 12 : 0),
            0.5,
            0.5 + j * 0.045,
          ),
        );
      }
      if (energy && i !== 7) {
        for (let j = 0; j < 4; j++) {
          if (energy >= 2 || j % 2 === 0) put(3, j, 36, 0.25, 0.9);
          if (j % 2) put(3, j, energy === 3 ? 39 : 38, 0.25, 0.68);
          put(3, j + 0.5, energy === 3 && j === 3 ? 46 : 42, 0.25, 0.44);
        }
        if (b === bars - 1) put(3, 3.75, 45, 0.25, 0.56);
      }
    }
  }
  return song;
}

export function validate(song) {
  const check = (ok) => {
    if (!ok) throw Error('Invalid song data or unsupported format.');
  };
  const num = (x, a, b) => Number.isFinite(x) && x >= a && x <= b;
  const id = (x) => typeof x === 'string' && /^[a-f0-9-]{36}$/.test(x);
  const name = (x) => typeof x === 'string' && x.length > 0 && x.length <= 500;
  check(
    song?.version === 1 &&
      name(song.title) &&
      num(song.bpm, 40, 220) &&
      name(song.world) &&
      num(song.speed, 0, 3),
  );
  if (song.flyer !== undefined) {
    const f = song.flyer;
    check(f && typeof f === 'object' && Object.getPrototypeOf(f) === Object.prototype);
    if (f.prompt !== undefined) check(typeof f.prompt === 'string' && f.prompt.length <= 300);
    if (f.prompts !== undefined) {
      check(Array.isArray(f.prompts) && f.prompts.length <= 24);
      for (const p of f.prompts) check(typeof p === 'string' && p.length <= 300);
    }
    if (f.scale !== undefined) check(num(f.scale, 0.4, 2.5));
    if (f.formation !== undefined) check(flyerFormationKeys.includes(f.formation));
    if (f.trail !== undefined) check(flyerTrailKeys.includes(f.trail));
    if (f.autoStunts !== undefined) check(typeof f.autoStunts === 'boolean');
  }
  if (song.lyrics !== undefined) {
    const l = song.lyrics;
    check(l && typeof l === 'object' && Object.getPrototypeOf(l) === Object.prototype);
    if (l.text !== undefined) check(typeof l.text === 'string' && l.text.length <= 12000);
    if (l.show !== undefined) check(typeof l.show === 'boolean');
    if (l.style !== undefined) check(lyricStyleKeys.includes(l.style));
    if (l.size !== undefined) check(lyricSizeKeys.includes(l.size));
    if (l.position !== undefined) check(lyricPosKeys.includes(l.position));
    if (l.offset !== undefined) check(num(l.offset, -15, 15));
  }
  check(
    Array.isArray(song.tracks) &&
      song.tracks.length <= 48 &&
      Array.isArray(song.sections) &&
      song.sections.length > 0 &&
      song.sections.length <= 256,
  );
  const ids = new Set(),
    parts = new Set();
  for (const t of song.tracks) {
    check(
      id(t.id) &&
        !ids.has(t.id) &&
        name(t.name) &&
        num(t.gain, 0, 1.2) &&
        typeof t.muted === 'boolean' &&
        typeof t.solo === 'boolean',
    );
    ids.add(t.id);
    if (t.audio)
      check(
        name(t.file) &&
          num(t.start, 0, 3600) &&
          num(t.duration, 0.001, 3600) &&
          num(t.offset, 0, t.duration) &&
          num(t.length, 0.001, t.duration - t.offset + 0.00001),
      );
    else {
      check(Object.hasOwn(patches, t.inst));
      parts.add(t.id);
    }
    if (t.visual !== undefined) {
      const v = t.visual;
      check(v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype);
      if (v.role !== undefined) check(Object.hasOwn(rolePresets, v.role));
      if (v.color !== undefined) check(typeof v.color === 'string' && /^($|#[0-9a-f]{6}$)/i.test(v.color));
      if (v.shape !== undefined) check(visualShapes.some(([k]) => k === v.shape));
      if (v.lane !== undefined) check(visualLanes.some(([k]) => k === v.lane));
      if (v.height !== undefined) check(visualHeights.some(([k]) => k === v.height));
      if (v.react !== undefined) check(visualReacts.some(([k]) => k === v.react));
      if (v.x !== undefined) check(num(v.x, -24, 24));
      if (v.y !== undefined) check(num(v.y, -10, 14));
      if (v.distance !== undefined) check(num(v.distance, 28, 120));
      if (v.spread !== undefined) check(num(v.spread, 0, 2.5));
      if (v.size !== undefined) check(num(v.size, 0.3, 2.5));
      if (v.rate !== undefined) check(num(v.rate, 0.06, 0.5));
      if (v.sensitivity !== undefined) check(num(v.sensitivity, 0.2, 3));
      if (v.drift !== undefined) check(num(v.drift, 0, 2.5));
    }
  }
  let count = 0;
  for (const s of song.sections) {
      check(
        id(s.id) &&
          !ids.has(s.id) &&
          name(s.name) &&
          Number.isInteger(s.bars) &&
          num(s.bars, 1, 64) &&
          s.parts &&
          Object.getPrototypeOf(s.parts) === Object.prototype,
      );
      if (s.world !== undefined) check(typeof s.world === 'string' && s.world.length <= 400);
      if (s.camera !== undefined) check(cameraPresetKeys.includes(s.camera));
      if (s.trick !== undefined) check(flyerStuntKeys.includes(s.trick));
    ids.add(s.id);
    for (const [k, notes] of Object.entries(s.parts)) {
      check(parts.has(k) && Array.isArray(notes));
      count += notes.length;
      for (const n of notes)
        check(
          Number.isInteger(n.midi) &&
            num(n.midi, 0, 127) &&
            num(n.at, 0, s.bars * 4) &&
            num(n.len, 0.01, s.bars * 4 - n.at + 0.00001) &&
            num(n.v, 0.01, 1),
        );
    }
  }
  check(count <= 50000 && layout(song).duration <= 3600);
  return song;
}
export function layout(song) {
  const spb = 60 / song.bpm;
  let beats = 0;
  const sections = song.sections.map((s) => {
    const start = beats;
    beats += s.bars * 4;
    return { s, start, sec: start * spb, end: beats * spb };
  });
  const duration = Math.max(
    beats * spb,
    ...song.tracks.filter((t) => t.audio).map((t) => t.start + t.length),
  );
  return { spb, sections, beats, duration };
}
export function audible(song) {
  const solo = song.tracks.some((t) => t.solo);
  return song.tracks.filter((t) => !t.muted && t.gain > 0 && (!solo || t.solo));
}
// Both playback and every export use this exact absolute-time event list.
export function plan(song, from = 0, only = null) {
  const map = layout(song),
    events = [];
  const tracks = audible(song).filter((t) => !only || t.id === only);
  for (const track of tracks) {
    if (track.audio) {
      const skip = Math.max(0, from - track.start);
      if (skip < track.length)
        events.push({
          track,
          time: Math.max(0, track.start - from),
          offset: track.offset + skip,
          duration: track.length - skip,
        });
      continue;
    }
    for (const { s, start } of map.sections)
      for (const note of s.parts[track.id] || []) {
        const beat = start + note.at,
          pos = beat * map.spb - from,
          duration = note.len * map.spb + Math.min(pos, 0);
        if (duration > 0.00001 && !(track.inst === 'disco_drums' && pos < -0.001))
          events.push({ track, note, beat, time: Math.max(0, pos), duration });
      }
  }
  return { ...map, tracks, events: events.sort((a, b) => a.time - b.time) };
}

// Keep imports at their exact original length. The user can optionally add a musical
// grid to the next bar line, so a long recording can be scored without manual setup.
export function extraBars(song) {
  const { duration, beats, spb } = layout(song);
  return Math.max(0, Math.ceil((duration / spb - beats) / 4 - 1e-7));
}
export function extend(song) {
  let bars = extraBars(song);
  while (bars > 0) {
    const n = Math.min(8, bars);
    song.sections.push(section('Part ' + (song.sections.length + 1), n));
    bars -= n;
  }
}
