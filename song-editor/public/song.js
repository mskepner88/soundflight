import { initialWorld } from './landscape.js';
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
