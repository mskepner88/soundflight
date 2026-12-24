// 4-lane arcade rhythm auto-charter, timing windows, scoring, and high scores for SoundFlight.
import { plan, resolveVisual } from './song.js';

export const KEY_LAYOUTS = {
  dfjk: {
    id: 'dfjk',
    label: 'D F J K',
    hint: 'Two-hand home row',
    codes: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
    labels: ['D', 'F', 'J', 'K'],
    spaceOverdrive: true,
  },
  asdf: {
    id: 'asdf',
    label: 'A S D F',
    hint: 'Left-hand classic',
    codes: ['KeyA', 'KeyS', 'KeyD', 'KeyF'],
    labels: ['A', 'S', 'D', 'F'],
    spaceOverdrive: true,
  },
  siop: {
    id: 'siop',
    label: 'SPACE I O P',
    hint: 'Soundflight Classic',
    codes: ['Space', 'KeyI', 'KeyO', 'KeyP'],
    labels: ['SPACE', 'I', 'O', 'P'],
    spaceOverdrive: false,
  },
};

export const DEFAULT_KEY_LAYOUT = 'dfjk';

export function keyLayoutConfig(id = DEFAULT_KEY_LAYOUT) {
  return KEY_LAYOUTS[id] || KEY_LAYOUTS[DEFAULT_KEY_LAYOUT];
}

export const LANES = [
  { id: 0, key: 'd', code: 'KeyD', label: 'D', color: '#d946ef', glow: '#f5d0fe' },
  { id: 1, key: 'f', code: 'KeyF', label: 'F', color: '#2dd4bf', glow: '#99f6e4' },
  { id: 2, key: 'j', code: 'KeyJ', label: 'J', color: '#fb923c', glow: '#fed7aa' },
  { id: 3, key: 'k', code: 'KeyK', label: 'K', color: '#f43f5e', glow: '#fecdd3' },
];

export const DIFFICULTIES = {
  easy: {
    id: 'easy',
    label: 'Easy',
    tagline: 'Chill jam · 3 lanes · forgiving timing',
    maxLane: 2,
    minGapBeats: 1.0,
    subdiv: 2, // 8th-note snap, spaced to >= 1 beat
    allowChords: false,
    chordProb: 0,
    minHoldSec: 0.65,
    lookaheadSec: 2.25,
    windowMs: 145,
    perfectMs: 62,
    greatMs: 108,
    audioThreshold: 1.38,
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    tagline: 'Groove · all 4 lanes · steady rhythm',
    maxLane: 3,
    minGapBeats: 0.5,
    subdiv: 2,
    allowChords: false,
    chordProb: 0,
    minHoldSec: 0.5,
    lookaheadSec: 1.85,
    windowMs: 118,
    perfectMs: 50,
    greatMs: 88,
    audioThreshold: 1.24,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    tagline: 'Headliner · chords & sustains',
    maxLane: 3,
    minGapBeats: 0.35,
    subdiv: 4,
    allowChords: true,
    chordProb: 0.22,
    minHoldSec: 0.42,
    lookaheadSec: 1.52,
    windowMs: 96,
    perfectMs: 42,
    greatMs: 72,
    audioThreshold: 1.14,
  },
  expert: {
    id: 'expert',
    label: 'Expert',
    tagline: 'Flight God · fast runs & double chords',
    maxLane: 3,
    minGapBeats: 0.22,
    subdiv: 4,
    allowChords: true,
    chordProb: 0.36,
    minHoldSec: 0.35,
    lookaheadSec: 1.25,
    windowMs: 78,
    perfectMs: 34,
    greatMs: 58,
    audioThreshold: 1.06,
  },
};

export function difficultyConfig(id) {
  return DIFFICULTIES[id] || DIFFICULTIES.easy;
}

export function multiplierFor(streak, overdrive = false) {
  const base = streak >= 30 ? 4 : streak >= 20 ? 3 : streak >= 10 ? 2 : 1;
  return overdrive ? base * 2 : base;
}

export function scoreHit(deltaMs, diffId) {
  const cfg = difficultyConfig(diffId);
  const abs = Math.abs(deltaMs);
  if (abs <= cfg.perfectMs) return { judgment: 'PERFECT', points: 100, rock: 3.2, accuracy: 1.0 };
  if (abs <= cfg.greatMs) return { judgment: 'GREAT', points: 75, rock: 2.0, accuracy: 0.8 };
  if (abs <= cfg.windowMs) return { judgment: 'GOOD', points: 50, rock: 0.8, accuracy: 0.55 };
  return null;
}

export function gradeFor(accuracy, fullCombo = false) {
  if (fullCombo && accuracy >= 0.96) return 'S+';
  if (accuracy >= 0.95) return 'S';
  if (accuracy >= 0.88) return 'A';
  if (accuracy >= 0.78) return 'B';
  if (accuracy >= 0.65) return 'C';
  return 'D';
}

export function starsFor(accuracy, fullCombo = false) {
  if (fullCombo && accuracy >= 0.95) return { count: 5, gold: true };
  if (accuracy >= 0.92) return { count: 5, gold: false };
  if (accuracy >= 0.82) return { count: 4, gold: false };
  if (accuracy >= 0.7) return { count: 3, gold: false };
  if (accuracy >= 0.55) return { count: 2, gold: false };
  return { count: 1, gold: false };
}

function roleToLane(role, midi, maxLane, seqIndex) {
  if (role === 'drums') {
    if (midi <= 40) return 0; // kick -> SPACE
    if (midi <= 46) return Math.min(1, maxLane); // snare -> I
    return Math.min(2 + (seqIndex % 2), maxLane);
  }
  if (role === 'bass') return 0;
  if (role === 'vocals') {
    if (maxLane < 3) return midi >= 64 ? 2 : 1;
    return midi >= 67 ? 3 : midi >= 60 ? 2 : 1;
  }
  if (role === 'harmony') return Math.min(1 + (midi % 2), maxLane);
  // lead / arp: pitch-mapped across I / O / P (and SPACE for low notes)
  if (midi < 52) return 0;
  if (midi < 62) return 1;
  if (midi < 72) return Math.min(2, maxLane);
  return Math.min(3, maxLane);
}

// Offline onset extraction for imported audio tracks / stems.
function extractAudioEvents(track, buffer, bpm, cfg) {
  if (!buffer || typeof buffer.getChannelData !== 'function') return [];
  const sr = buffer.sampleRate || 44100;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const startOffset = Math.max(0, track.offset || 0);
  const clipLen = Math.min(track.length || buffer.duration, buffer.duration - startOffset);
  if (clipLen <= 0.1) return [];

  const spb = 60 / Math.max(40, Math.min(220, bpm || 120));
  const stepSec = spb / cfg.subdiv;
  const totalSteps = Math.floor(clipLen / stepSec);
  if (totalSteps <= 0) return [];

  const energies = new Float32Array(totalSteps);
  const lowEnergies = new Float32Array(totalSteps);
  const highEnergies = new Float32Array(totalSteps);

  for (let s = 0; s < totalSteps; s++) {
    const t0 = startOffset + s * stepSec;
    const i0 = Math.floor(t0 * sr);
    const i1 = Math.min(ch0.length, Math.floor((t0 + stepSec) * sr));
    const stride = Math.max(1, Math.floor((i1 - i0) / 320));
    let sum = 0;
    let lp = 0;
    let lowSum = 0;
    let highSum = 0;
    let n = 0;
    for (let i = i0; i < i1; i += stride) {
      const sample = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      lp = lp * 0.84 + sample * 0.16;
      const hp = sample - lp;
      sum += sample * sample;
      lowSum += lp * lp;
      highSum += hp * hp;
      n++;
    }
    if (n > 0) {
      energies[s] = Math.sqrt(sum / n);
      lowEnergies[s] = Math.sqrt(lowSum / n);
      highEnergies[s] = Math.sqrt(highSum / n);
    }
  }

  let globalSum = 0;
  for (let i = 0; i < totalSteps; i++) globalSum += energies[i];
  const globalAvg = globalSum / Math.max(1, totalSteps);
  if (globalAvg < 0.002) return [];

  const role = resolveVisual(track).role;
  const events = [];
  const win = 8;

  for (let s = 0; s < totalSteps; s++) {
    const e = energies[s];
    if (e < globalAvg * 0.45) continue;
    let localSum = 0;
    let localCount = 0;
    for (let k = Math.max(0, s - win); k <= Math.min(totalSteps - 1, s + win); k++) {
      localSum += energies[k];
      localCount++;
    }
    const localAvg = localSum / Math.max(1, localCount);
    const prev = s > 0 ? energies[s - 1] : 0;
    const next = s + 1 < totalSteps ? energies[s + 1] : 0;
    const isPeak = e >= prev && e >= next * 0.96;
    const flux = e - prev;
    if (!isPeak && flux < localAvg * 0.32) continue;
    if (e < localAvg * cfg.audioThreshold && flux < localAvg * 0.4) continue;

    // Detect sustain length if energy remains strong after the peak
    let holdSteps = 0;
    if (role !== 'drums') {
      while (
        s + holdSteps + 1 < totalSteps &&
        energies[s + holdSteps + 1] > e * 0.42 &&
        holdSteps < cfg.subdiv * 6
      ) {
        holdSteps++;
      }
    }
    const holdDur = holdSteps * stepSec;
    const timeSec = (track.start || 0) + s * stepSec;
    const brightRatio = highEnergies[s] / (lowEnergies[s] + 1e-5);
    const fakeMidi =
      role === 'drums'
        ? brightRatio < 0.55
          ? 36
          : brightRatio < 1.3
            ? 42
            : 50
        : role === 'bass'
          ? 40
          : Math.round(52 + Math.min(1, brightRatio * 0.45) * 28);

    events.push({
      time: timeSec,
      duration: holdDur >= cfg.minHoldSec ? Math.min(holdDur, spb * 4) : 0,
      role,
      midi: fakeMidi,
      strength: Math.min(1, e / Math.max(0.01, globalAvg * 2.2)),
      source: 'audio',
    });
  }
  return events;
}

export function chartSong(song, assets = new Map(), diffId = 'easy') {
  const cfg = difficultyConfig(diffId);
  const score = plan(song);
  const bpm = Math.max(40, Math.min(220, song.bpm || 120));
  const spb = 60 / bpm;
  const duration = Math.max(4, score.duration || 30);

  const raw = [];
  for (const e of score.events) {
    if (e.note) {
      const role = resolveVisual(e.track).role;
      raw.push({
        time: e.time,
        duration: e.duration >= cfg.minHoldSec && role !== 'drums' ? Math.min(e.duration, spb * 4) : 0,
        role,
        midi: e.note.midi,
        strength: e.note.v ?? 0.8,
        source: 'synth',
      });
    }
  }

  for (const t of score.tracks) {
    if (!t.audio) continue;
    const asset = assets?.get?.(t.id);
    if (asset?.buffer) {
      raw.push(...extractAudioEvents(t, asset.buffer, bpm, cfg));
    }
  }

  // Fallback rhythmic beat chart if song has no audible notes/buffers yet
  if (!raw.length) {
    const step = spb * Math.max(0.5, cfg.minGapBeats);
    for (let t = spb * 2; t < Math.min(duration - 0.5, 60); t += step) {
      const idx = Math.round(t / step);
      raw.push({
        time: t,
        duration: idx % 8 === 0 ? spb * 1.2 : 0,
        role: idx % 4 === 0 ? 'drums' : 'lead',
        midi: idx % 4 === 0 ? 36 : 56 + ((idx * 5) % 24),
        strength: 0.8,
        source: 'beat',
      });
    }
  }

  // Quantize gently to sub-beat slots and group simultaneous hits
  const slotSec = spb / cfg.subdiv;
  const buckets = new Map();
  for (const item of raw) {
    if (item.time < 0.75 || item.time > duration - 0.15) continue;
    const slot = Math.round(item.time / slotSec);
    if (!buckets.has(slot)) buckets.set(slot, []);
    buckets.get(slot).push(item);
  }

  const sortedSlots = [...buckets.keys()].sort((a, b) => a - b);
  const notes = [];
  let lastNoteTime = -10;
  let lastLane = -1;
  let nextId = 1;
  const minGapSec = spb * cfg.minGapBeats;
  const laneBusyUntil = [0, 0, 0, 0];

  for (const slot of sortedSlots) {
    const t = slot * slotSec;
    if (t - lastNoteTime < minGapSec - 0.01) continue;
    const group = buckets.get(slot).sort((a, b) => {
      const aScore = a.strength + (a.duration >= cfg.minHoldSec ? 0.25 : 0);
      const bScore = b.strength + (b.duration >= cfg.minHoldSec ? 0.25 : 0);
      return bScore - aScore;
    });
    const primary = group[0];
    let lane = roleToLane(primary.role, primary.midi, cfg.maxLane, notes.length);

    // Avoid monotonous same-lane spam on melodic tracks unless it's a kick/bass pulse
    if (lane === lastLane && primary.role !== 'drums' && primary.role !== 'bass' && notes.length % 2 === 1) {
      lane = (lane + 1) % (cfg.maxLane + 1);
    }
    if (t < laneBusyUntil[lane] + 0.08) {
      let alt = -1;
      for (let cand = 0; cand <= cfg.maxLane; cand++) {
        if (t >= laneBusyUntil[cand] + 0.08) {
          alt = cand;
          break;
        }
      }
      if (alt === -1) continue;
      lane = alt;
    }

    const hold = primary.duration >= cfg.minHoldSec ? primary.duration : 0;
    const chordId = notes.length + 1;
    const added = [
      {
        id: nextId++,
        time: Number(t.toFixed(4)),
        lane,
        duration: Number(hold.toFixed(4)),
        chord: false,
        chordGroup: chordId,
        star: false,
        phraseId: 0,
        role: primary.role,
      },
    ];
    laneBusyUntil[lane] = t + hold;

    // Add a 2-key chord on Hard / Expert when multiple strong voices hit together (or on strong downbeats)
    if (cfg.allowChords && hold === 0) {
      const secondary = group.find((g) => {
        const l2 = roleToLane(g.role, g.midi, cfg.maxLane, notes.length + 1);
        return l2 !== lane && t >= laneBusyUntil[l2] + 0.08;
      });
      const beatNum = Math.round(t / spb);
      const deterministicRoll = ((slot * 2654435761) >>> 0) / 4294967296;
      if (secondary && (beatNum % 4 === 0 || deterministicRoll < cfg.chordProb)) {
        const lane2 = roleToLane(secondary.role, secondary.midi, cfg.maxLane, notes.length + 1);
        added[0].chord = true;
        added.push({
          id: nextId++,
          time: Number(t.toFixed(4)),
          lane: lane2,
          duration: 0,
          chord: true,
          chordGroup: chordId,
          star: false,
          phraseId: 0,
          role: secondary.role,
        });
        laneBusyUntil[lane2] = t;
      }
    }

    notes.push(...added);
    lastNoteTime = t;
    lastLane = lane;
  }

  // Mark Star Power phrases (4-note streaks spaced cleanly across the song!)
  const phraseLen = diffId === 'easy' ? 3 : 4;
  const phraseSpacing = diffId === 'easy' ? 12 : 16;
  let phraseId = 0;
  for (let i = 6; i + phraseLen < notes.length; i += phraseSpacing) {
    phraseId++;
    for (let k = 0; k < phraseLen; k++) {
      notes[i + k].star = true;
      notes[i + k].phraseId = phraseId;
    }
  }

  // Build beatlines for visual highway grid
  const beats = [];
  for (let b = 0; b * spb <= duration + 0.5; b++) {
    beats.push({ time: Number((b * spb).toFixed(4)), measure: b % 4 === 0 });
  }

  return {
    difficulty: cfg.id,
    bpm,
    duration,
    notes,
    beats,
    totalPhrases: phraseId,
    config: cfg,
  };
}

// Persistent High Scores (localStorage, safe no-op in Node tests unless storage injected)
const SCORE_STORAGE_KEY = 'soundflight-jam-highscores-v1';

export function scoreBucketKey(songTitle, diffId) {
  const cleanTitle = String(songTitle || 'Untitled')
    .trim()
    .toLowerCase()
    .slice(0, 64);
  return `${cleanTitle}::${diffId || 'easy'}`;
}

export function loadHighScores(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(SCORE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getLeaderboard(songTitle, diffId, storage = globalThis.localStorage) {
  const all = loadHighScores(storage);
  const list = all[scoreBucketKey(songTitle, diffId)];
  return Array.isArray(list) ? list : [];
}

export function getBestScore(songTitle, diffId, storage = globalThis.localStorage) {
  return getLeaderboard(songTitle, diffId, storage)[0] || null;
}

export function recordHighScore(songTitle, diffId, entry, storage = globalThis.localStorage) {
  const all = loadHighScores(storage);
  const key = scoreBucketKey(songTitle, diffId);
  const prev = Array.isArray(all[key]) ? all[key] : [];
  const prevBest = prev[0]?.score ?? -1;
  const item = {
    score: Math.max(0, Math.round(entry.score || 0)),
    accuracy: Number((entry.accuracy || 0).toFixed(4)),
    maxStreak: Math.max(0, Math.round(entry.maxStreak || 0)),
    grade: entry.grade || 'C',
    stars: entry.stars || 1,
    gold: Boolean(entry.gold),
    fullCombo: Boolean(entry.fullCombo),
    date: entry.date || new Date().toISOString().slice(0, 10),
  };
  const next = [...prev, item]
    .sort((a, b) => b.score - a.score || b.accuracy - a.accuracy)
    .slice(0, 8);
  all[key] = next;
  try {
    storage?.setItem?.(SCORE_STORAGE_KEY, JSON.stringify(all));
  } catch {
    /* ignore storage quota errors */
  }
  return { isNewHigh: item.score > prevBest && item.score > 0, board: next, entry: item };
}
