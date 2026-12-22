// Validate decoded version-one data before cloning or adding an undo record.
// The HTTP reader also caps encoded bytes. These limits bound the expanded model.
const record = x => x !== null && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype;
const fields = (x, names) => record(x) && Object.keys(x).every(k => names.includes(k));
const list = (x, max, test) => Array.isArray(x) && x.length <= max && x.every(test);
const number = (lo, hi) => x => Number.isFinite(x) && x >= lo && x <= hi;
const integer = (lo, hi) => x => Number.isInteger(x) && x >= lo && x <= hi;
const oneOf = (...options) => x => options.includes(x);
const flag = x => typeof x === 'boolean';
const label = max => x => typeof x === 'string' && x.length <= max && x.isWellFormed()
  && !/[\p{Cc}\p{Cf}<>]/u.test(x);
const name = x => label(96)(x) && x.trim() === x && x.length > 0 &&
  !Object.hasOwn(Object.prototype, x) && x !== 'prototype';
const trackName = x => name(x) && !/[\\/:"|?*]/.test(x) && x !== '.' && x !== '..';
const optional = (o, rules) => Object.entries(rules).every(([k, check]) => !Object.hasOwn(o, k) || check(o[k]));
const shape = (o, rules) => fields(o, Object.keys(rules)) && optional(o, rules);
const unit = number(0, 1);
const bars = integer(1, 16);
const timestamp = integer(0, Number.MAX_SAFE_INTEGER);
const instruments = oneOf('disco_piano','organ','electric_piano','fm_rhodes','disco_strings',
  'juno_pad','warm_pad','disco_bass','synth_bass','acid_bass','slap_bass','sparkle_arp',
  'lead_synth','disco_drums','vocal_audio');
const roles = oneOf('harmony','bass','arp','lead','drums','vocals');
const fx = {
  trim: unit, width: number(0, 0.6), filterCutoff: number(20, 24000), resonance: number(0, 30), reverb: unit, delay: unit,
  chorus: unit, drive: unit, sidechain: unit, eqLow: number(-12, 12), eqMid: number(-12, 12),
  eqHigh: number(-12, 12), drumKit: oneOf('707','909','acoustic_disco','procedural'),
  attack: number(0, 10), release: number(0, 20), detune: number(-1200, 1200),
  octave: integer(-4, 4), vocalMode: oneOf('dry','tune','harmony','vocoder'),
};

function validNote(n, beats) {
  return shape(n, {
    midi: integer(0, 127), startBeat: x => number(0, beats)(x) && x < beats,
    durationBeats: number(0.001, 64), velocity: unit, hz: number(1, 24000),
    timingOffsetMs: number(-1000, 1000), note: label(24), beat: label(32), dur: label(64),
  }) && ['midi','startBeat','durationBeats'].every(k => Object.hasOwn(n, k));
}

function validTrack(t, key, beats, budget) {
  if (!trackName(key) || !shape(t, {
    name: v => v === key, inst: instruments, role: roles, gain: number(0, 1.2), pan: number(-1, 1),
    muted: flag, solo: flag, midiChannel: integer(1, 16), fx: x => shape(x, fx),
    vocalMeta: x => shape(x, { name: label(128), bars, latencyCompMs: number(-2000, 2000), recordedAt: timestamp }),
    notes: x => list(x, 2048, n => validNote(n, beats)),
  }) || t.name !== key || !instruments(t.inst) || !roles(t.role) || !Array.isArray(t.notes)) return false;
  budget.notes += t.notes.length;
  return budget.notes <= 16384;
}

function progression(p) {
  return list(p, 64, c => fields(c, ['bars','chord']) && number(0.0625, 16)(c.bars)
    && label(32)(c.chord) && c.chord.trim().length > 0)
    && p.reduce((sum, c) => sum + c.bars, 0) <= 16;
}
const common = {
  bars, progression, swing: number(0, 0.75), drumFill: flag,
  voicing: oneOf('close','drop2','open','disco_strings'),
  style: oneOf('disco','house','funk','synthwave','ambient','techno','lofi','hip-hop'),
};

const visualRanges = {
  intensity: number(0.1, 1), coreGlow: number(0.1, 1.5), cameraZoom: number(0.5, 2.5),
  tunnelSpeed: number(0, 3),
};

function validState(s, budget, sanitize) {
  const visuals = x => {
    if (!record(x)) return false;
    const clean = sanitize(x);
    // Generated intensity values can contain floating point rounding noise.
    // Numeric bounds are checked before any UI rounding or clamping.
    return Object.keys(x).every(k => Object.hasOwn(clean, k) &&
      (typeof clean[k] === 'number' ? visualRanges[k](x[k]) : clean[k] === x[k]));
  };
  if (!shape(s, {
    ...common, bpm: integer(50, 200), humanize: unit, playMode: oneOf('loop','arrangement'),
    session: name, window: label(100), activeSection: name, arrangementIndex: integer(-1, 255),
    sections: record, arrangement: a => list(a, 256, name), tracks: record, visuals,
  }) || !record(s.tracks)) return false;
  const tracks = Object.entries(s.tracks);
  if (tracks.length > 32 || !tracks.every(([k,t]) => validTrack(t, k, (s.bars ?? 4) * 4, budget))) return false;
  const sections = s.sections ?? {};
  const entries = Object.entries(sections);
  const trackList = a => list(a, 32, trackName);
  if (entries.length > 64 || !entries.every(([k,v]) => name(k) && shape(v, {
    ...common, name, energy: unit, mutedTracks: trackList, activeTracks: trackList,
    visualPalette: palette => visuals({ palette }),
  }) && v.name === k && bars(v.bars) && progression(v.progression))) return false;
  const order = s.arrangement ?? [];
  const index = s.arrangementIndex ?? -1;
  const active = s.activeSection ?? 'Main';
  return order.every(k => Object.hasOwn(sections, k)) &&
    (active === 'Main' || Object.hasOwn(sections, active)) &&
    (index === -1 || order[index] === active);
}

export function validProject(p, sanitize) {
  const budget = { notes: 0 };
  if (!fields(p, ['format','version','savedAt','musicalState','takes']) ||
      !optional(p, { format: oneOf('helium-studio-project'), version: oneOf(1),
        savedAt: x => label(64)(x) && Number.isFinite(Date.parse(x)) }) ||
      !validState(p.musicalState, budget, sanitize)) return false;
  if (!Object.hasOwn(p, 'takes')) return true;
  const names = new Set();
  return list(p.takes, 32, t => {
    if (!shape(t, { name, description: label(1024), summary: label(256), t: label(40),
      savedAt: timestamp, state: record }) || !name(t.name) || !validState(t.state, budget, sanitize)) return false;
    const key = t.name.toLowerCase();
    if (names.has(key)) return false;
    names.add(key);
    return true;
  });
}
