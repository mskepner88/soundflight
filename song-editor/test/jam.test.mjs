import test from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from '../public/song.js';
import {
  LANES,
  KEY_LAYOUTS,
  DEFAULT_KEY_LAYOUT,
  keyLayoutConfig,
  chartSong,
  multiplierFor,
  scoreHit,
  gradeFor,
  starsFor,
  recordHighScore,
  getBestScore,
  getLeaderboard,
} from '../public/jam-chart.js';

function makeFakeAudioBuffer(bpm = 128, duration = 12, sr = 8000) {
  const len = Math.floor(duration * sr);
  const data = new Float32Array(len);
  const spb = 60 / bpm;
  // Synthetic 4-on-the-floor kick pulse + sustained pad every 4 beats
  for (let b = 0; b * spb < duration; b++) {
    const start = Math.floor(b * spb * sr);
    const pulseLen = Math.floor((b % 4 === 0 ? 0.65 : 0.12) * sr);
    for (let i = 0; i < pulseLen && start + i < len; i++) {
      const env = Math.exp(-i / (sr * (b % 4 === 0 ? 0.45 : 0.04)));
      data[start + i] += Math.sin((2 * Math.PI * (b % 2 === 0 ? 75 : 440) * i) / sr) * env * 0.9;
    }
  }
  return {
    sampleRate: sr,
    duration,
    numberOfChannels: 1,
    getChannelData: () => data,
  };
}

test('LANES default to D, F, J, K and KEY_LAYOUTS expose D F J K, A S D F, and SPACE I O P', () => {
  assert.equal(DEFAULT_KEY_LAYOUT, 'dfjk');
  assert.deepEqual(
    LANES.map((l) => l.code),
    ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
  );
  assert.deepEqual(Object.keys(KEY_LAYOUTS), ['dfjk', 'asdf', 'siop']);
  assert.deepEqual(keyLayoutConfig('asdf').codes, ['KeyA', 'KeyS', 'KeyD', 'KeyF']);
  assert.deepEqual(keyLayoutConfig('siop').codes, ['Space', 'KeyI', 'KeyO', 'KeyP']);
  assert.equal(keyLayoutConfig('dfjk').spaceOverdrive, true);
  assert.equal(keyLayoutConfig('siop').spaceOverdrive, false);
  assert.equal(keyLayoutConfig('unknown').id, 'dfjk');
});

test('chartSong builds playable charts for synth songs with difficulty scaling and Star Phrases', () => {
  const demo = fresh(true);
  const easy = chartSong(demo, new Map(), 'easy');
  const medium = chartSong(demo, new Map(), 'medium');
  const hard = chartSong(demo, new Map(), 'hard');
  const expert = chartSong(demo, new Map(), 'expert');

  assert.ok(easy.notes.length >= 10, 'Easy chart should have playable notes');
  assert.ok(easy.notes.every((n) => n.lane <= 2), 'Easy uses at most 3 lanes');
  assert.ok(medium.notes.length >= easy.notes.length, 'Medium has at least as many notes as Easy');
  assert.ok(expert.notes.length >= hard.notes.length, 'Expert has at least as many notes as Hard');
  assert.ok(hard.totalPhrases >= 1, 'Hard chart includes Star Power phrases');
  assert.ok(hard.notes.some((n) => n.star), 'Star notes are flagged');
});

test('chartSong extracts beat-snapped notes and sustains from imported audio stems', () => {
  const song = {
    version: 1,
    title: 'Stem Test',
    bpm: 128,
    world: 'Cloud Palace',
    speed: 1,
    sections: [{ id: 's1', name: 'Drop', bars: 8, parts: {} }],
    tracks: [
      {
        id: 't-drums',
        name: 'Drums',
        audio: true,
        gain: 1,
        muted: false,
        solo: false,
        start: 0,
        offset: 0,
        length: 12,
        duration: 12,
        visual: { role: 'drums' },
      },
      {
        id: 't-vocals',
        name: 'Vocals',
        audio: true,
        gain: 1,
        muted: false,
        solo: false,
        start: 0,
        offset: 0,
        length: 12,
        duration: 12,
        visual: { role: 'vocals' },
      },
    ],
  };
  const assets = new Map([
    ['t-drums', { buffer: makeFakeAudioBuffer(128, 12) }],
    ['t-vocals', { buffer: makeFakeAudioBuffer(128, 12) }],
  ]);

  const hard = chartSong(song, assets, 'hard');
  assert.ok(hard.notes.length >= 12, `Expected audio onset notes, got ${hard.notes.length}`);
  assert.ok(hard.notes.some((n) => n.duration > 0), 'Audio chart should detect sustain holds');
});

test('timing judgments, multiplier + 8x Overdrive, grades, and stars work accurately', () => {
  assert.equal(scoreHit(12, 'expert')?.judgment, 'PERFECT');
  assert.equal(scoreHit(50, 'expert')?.judgment, 'GREAT');
  assert.equal(scoreHit(70, 'expert')?.judgment, 'GOOD');
  assert.equal(scoreHit(95, 'expert'), null);
  assert.equal(scoreHit(95, 'easy')?.judgment, 'GREAT');

  assert.equal(multiplierFor(0, false), 1);
  assert.equal(multiplierFor(10, false), 2);
  assert.equal(multiplierFor(20, false), 3);
  assert.equal(multiplierFor(30, false), 4);
  assert.equal(multiplierFor(30, true), 8);

  assert.equal(gradeFor(0.98, true), 'S+');
  assert.equal(starsFor(0.98, true).gold, true);
  assert.equal(gradeFor(0.9, false), 'A');
  assert.equal(starsFor(0.84, false).count, 4);
});

test('high score storage persists sorted leaderboard per song and difficulty', () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
  };
  const r1 = recordHighScore('Electric Glow', 'hard', { score: 12000, accuracy: 0.89, maxStreak: 28, grade: 'A', stars: 4 }, storage);
  assert.equal(r1.isNewHigh, true);
  const r2 = recordHighScore('Electric Glow', 'hard', { score: 24500, accuracy: 0.97, maxStreak: 64, grade: 'S+', stars: 5, gold: true, fullCombo: true }, storage);
  assert.equal(r2.isNewHigh, true);
  const r3 = recordHighScore('Electric Glow', 'hard', { score: 9000, accuracy: 0.8, maxStreak: 15, grade: 'B', stars: 3 }, storage);
  assert.equal(r3.isNewHigh, false);

  const best = getBestScore('Electric Glow', 'hard', storage);
  assert.equal(best.score, 24500);
  assert.equal(best.fullCombo, true);
  assert.equal(getLeaderboard('Electric Glow', 'hard', storage).length, 3);
  assert.equal(getBestScore('Electric Glow', 'easy', storage), null);
});
