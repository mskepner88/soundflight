import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fresh,
  extraBars,
  extend,
  validate,
  layout,
  plan,
  copySection,
  section,
  resizeSection,
  uid,
  guessRole,
  visualPreset,
  resolveVisual,
} from '../public/song.js';
import { pack, unpack } from '../public/storage.js';
import { midi } from '../public/midi.js';
import { describeFlyer } from '../public/flyer-spec.js';
import { parseLyrics, activeLyric } from '../public/lyrics.js';

function fixture() {
  const s = fresh();
  s.bpm = 120;
  const a = s.sections[0],
    id = s.tracks[0].id;
  a.bars = 2;
  a.parts[id] = [{ at: 1.25, midi: 60, len: 2, v: 0.8 }];
  const b = copySection(a);
  b.name = 'Verse';
  b.parts[id][0].midi = 66;
  s.sections.push(b);
  return s;
}
function audio(s) {
  const t = {
    id: uid(),
    audio: true,
    file: 'source.wav',
    name: 'Voice',
    start: 0.5,
    offset: 2,
    length: 12,
    duration: 15,
    gain: 1,
    solo: false,
    muted: false,
  };
  s.tracks.push(t);
  return t;
}
test('independent sections, move, resize and placement on the absolute timeline', () => {
  const s = fixture(),
    id = s.tracks[0].id;
  assert.deepEqual(
    plan(s).events.map((e) => [e.time, e.note.midi]),
    [
      [0.625, 60],
      [4.625, 66],
    ],
  );
  s.sections.reverse();
  resizeSection(s.sections[0], 1);
  assert.deepEqual(
    plan(s).events.map((e) => [e.time, e.note.midi]),
    [
      [0.625, 66],
      [2.625, 60],
    ],
  );
  s.sections[0].parts[id][0].at = 3.75;
  resizeSection(s.sections[0], 1);
  assert.equal(s.sections[0].parts[id][0].len, 0.25);
  assert.equal(s.sections[1].parts[id][0].len, 2);
});
test('seek carries pitched releases and advances source trim. Files never wrap at sections', () => {
  const s = fixture(),
    a = audio(s);
  validate(s);
  const events = plan(s, 1).events;
  assert.equal(layout(s).duration, 12.5);
  assert.equal(events.filter((e) => e.track.audio).length, 1);
  const clip = events.find((e) => e.track === a);
  assert.deepEqual([clip.time, clip.duration, clip.offset], [0, 11.5, 2.5]);
  assert.equal(events.find((e) => e.note).duration, 0.625);
  s.bpm = 60;
  assert.equal(layout(s).duration, 16);
  assert.equal(plan(s, 10).events.find((e) => e.track === a).offset, 11.5);
  assert.equal(plan(s, 13).events.length, 0);
});
test('mute and solo apply to both media and notes, with full-length silent padding for stems', () => {
  const s = fixture(),
    a = audio(s);
  a.solo = true;
  assert.equal(plan(s).events.length, 1);
  a.muted = true;
  assert.equal(plan(s).events.length, 0);
  a.solo = false;
  assert.equal(plan(s).events.length, 2);
  assert.equal(plan(s, 0, s.tracks[0].id).duration, 12.5);
});
test('portable project preserves section notes, binary audio and parameters, detects truncation', async () => {
  const s = fixture(),
    a = audio(s);
  const bytes = Uint8Array.of(0, 255, 41, 13, 2);
  const b = pack(s, new Map([[a.id, { blob: new Blob([bytes]) }]]));
  const restored = await unpack(b);
  assert.deepEqual(restored.song, s);
  assert.deepEqual(new Uint8Array(await restored.assets.get(a.id).blob.arrayBuffer()), bytes);
  await assert.rejects(unpack(b.slice(0, b.size - 1)));
  assert.throws(() => pack(s, new Map()));
  s.sections.push(s.sections[0]);
  assert.throws(() => validate(s));
});

// Read the exported file independently, including variable-length delta times.
function parse(bytes) {
  const view = new DataView(bytes.buffer),
    events = [];
  let i = 14;
  while (i < bytes.length) {
    const end = i + 8 + view.getUint32(i + 4);
    i += 8;
    let tick = 0;
    const varint = () => {
      let n = 0,
        b;
      do {
        b = bytes[i++];
        n = n * 128 + (b & 127);
      } while (b & 128);
      return n;
    };
    while (i < end) {
      tick += varint();
      const status = bytes[i++];
      if (status === 255) {
        const type = bytes[i++],
          size = varint();
        events.push({ tick, type, body: bytes.slice(i, i + size) });
        i += size;
      } else {
        const type = status >> 4;
        events.push({ tick, type, midi: bytes[i] });
        i += type === 12 ? 1 : 2;
      }
    }
    assert.equal(i, end);
  }
  return events;
}
test('MIDI includes markers, exact late note positions and end tick through audio tail', () => {
  const s = fixture();
  audio(s);
  const e = parse(midi(s));
  assert.deepEqual(
    e.filter((x) => x.type === 9).map((x) => [x.tick, x.midi]),
    [
      [600, 60],
      [4440, 66],
    ],
  );
  assert.deepEqual(
    e.filter((x) => x.type === 6).map((x) => [x.tick, new TextDecoder().decode(x.body)]),
    [
      [0, 'Intro'],
      [3840, 'Verse'],
    ],
  );
  assert.deepEqual(
    e.filter((x) => x.type === 47).map((x) => x.tick),
    [12000, 12000],
  );
});
test('long-form demo and empty sections do not lose elapsed time', () => {
  const s = validate(fresh(true));
  assert.equal(layout(s).duration, 120);
  assert.ok(plan(s).events.at(-1).time > 117);
  s.sections.push(section('Rest', 4));
  assert.ok(layout(s).duration > 128);
  assert.equal(parse(midi(s)).filter((e) => e.type === 9).length, plan(s).events.length);
});

test('a multi-minute audio file can be scored to its end without slicing or moving it', () => {
  const s = fixture(),
    a = audio(s);
  a.duration = 212;
  a.length = 209.8;
  assert.equal(extraBars(s), 102);
  extend(s);
  validate(s);
  assert.equal(layout(s).duration, 212);
  assert.equal(extraBars(s), 0);
  assert.equal(plan(s).events.filter((e) => e.track.audio).length, 1);
  assert.equal(a.offset, 2);
  assert.equal(a.start, 0.5);
  assert.equal(a.length, 209.8);
});

test('track flight visuals guess stem roles, validate bounds, and round-trip in .flight files', async () => {
  assert.equal(guessRole('demo-drums.wav'), 'drums');
  assert.equal(guessRole('demo-bass.wav'), 'bass');
  assert.equal(guessRole('demo-other.wav'), 'harmony');
  assert.equal(guessRole('demo-vocals.wav'), 'vocals');
  assert.equal(guessRole('tone.wav'), 'vocals');

  const s = fixture(),
    a = audio(s);
  a.name = 'Drums';
  a.file = 'demo-drums.wav';
  assert.equal(resolveVisual(a).role, 'drums');
  a.visual = { ...visualPreset('drums'), color: '#ff55aa', lane: 'custom', x: -12.5, height: 'high', size: 1.5 };
  validate(s);

  const restored = await unpack(pack(s, new Map([[a.id, { blob: new Blob([new Uint8Array(16)]) }]])));
  const ra = restored.song.tracks.find((t) => t.id === a.id);
  assert.equal(ra.visual.color, '#ff55aa');
  assert.equal(ra.visual.x, -12.5);

  a.visual.color = 'not-a-hex';
  assert.throws(() => validate(s));
  a.visual.color = '#ff55aa';
  a.visual.x = 999;
  assert.throws(() => validate(s));
});

test('flyer prompt parser and song.flyer validation support presets and custom descriptions', () => {
  assert.equal(describeFlyer(''), null);
  const uni = describeFlyer('White winged unicorn with rainbow mane');
  assert.equal(uni.kind, 'unicorn');
  assert.equal(uni.hasHorn, true);
  assert.equal(uni.hasWings, true);
  assert.equal(uni.rainbow, true);

  const hero = describeFlyer('Caped hero with blue suit and crimson cape');
  assert.equal(hero.kind, 'hero');
  assert.equal(hero.hasCape, true);
  assert.equal(hero.primary, '#2563eb');
  assert.equal(hero.secondary, '#e63946');

  const custom = describeFlyer('Giant neon purple flying car');
  assert.equal(custom.kind, 'craft');
  assert.equal(custom.isCar, true);
  assert.equal(custom.scale, 1.45);
  assert.equal(custom.primary, '#a855f7');

  const cat = describeFlyer('Black winged flying cat with rainbow trail');
  assert.equal(cat.kind, 'cat');
  assert.equal(cat.hasWings, true);
  assert.equal(cat.trail, 'rainbow');

  const dog = describeFlyer('Caped super dog');
  assert.equal(dog.kind, 'dog');
  assert.equal(dog.hasCape, true);
  assert.equal(dog.primary, '#f4f7ff');

  const girl = describeFlyer('Girl with medium brown hair flying in a purple adventure cape');
  assert.equal(girl.kind, 'kid');
  assert.equal(girl.hairColor, '#6b4226');
  assert.equal(girl.isToddler, false);

  const boy = describeFlyer('Small boy with longer blonde hair flying in a blue star suit and red cape');
  assert.equal(boy.kind, 'kid');
  assert.equal(boy.hairColor, '#f4d36a');
  assert.equal(boy.hairLength, 'long');
  assert.equal(boy.isToddler, true);

  const man = describeFlyer('Man with full dark dreadlocks, beard, navy jacket, and glowing purple cape');
  assert.equal(man.kind, 'hero');
  assert.equal(man.hasDreads, true);
  assert.equal(man.hasBeard, true);

  const woman = describeFlyer('Woman with fair skin, long golden blonde hair, emerald hero suit, and flowing rose gold cape');
  assert.equal(woman.kind, 'hero');
  assert.equal(woman.hasLongHair, true);
  assert.equal(woman.skinColor, '#fde3d0');
  assert.equal(woman.hairColor, '#f5d778');

  const solar = describeFlyer('Solar Warrior with blazing golden spiky hair, amber and cobalt martial tunic, and radiant solar aura');
  assert.equal(solar.kind, 'solar');
  assert.equal(solar.primary, '#f59e0b');
  assert.equal(solar.accent, '#fde047');

  const esper = describeFlyer('Astral Esper floating sleek lavender psychic sentinel with violet tail and glowing plasma orb');
  assert.equal(esper.kind, 'psychic');
  assert.equal(esper.secondary, '#7e3af2');

  const thunder = describeFlyer('Thunder Knight with winged silver helm, crimson cloak, glowing runic storm hammer, and electric cyan lightning');
  assert.equal(thunder.kind, 'thunder');
  assert.equal(thunder.accent, '#38e8ff');

  const s = fixture();
  s.flyer = {
    prompt: 'White winged unicorn',
    prompts: ['White winged unicorn', 'Orange tabby flying cat', 'Golden flying dog'],
    scale: 1.2,
    formation: 'circle',
    trail: 'rainbow',
  };
  validate(s);
  for (const form of ['v', 'circle', 'line', 'echelon', 'swarm', 'weave', 'left', 'right']) {
    s.flyer.formation = form;
    validate(s);
  }
  s.flyer.scale = 9;
  assert.throws(() => validate(s));

  const timed = parseLyrics('[00:05.0] First line\n[00:10.5] Second line', 30);
  assert.equal(timed.length, 2);
  assert.equal(activeLyric(timed, 6.0).text, 'First line');
  assert.equal(activeLyric(timed, 6.0).next, 'Second line');
  assert.equal(activeLyric(timed, 12.0).text, 'Second line');

  const plain = parseLyrics('[Intro]\n[Verse 1]\nHello world\nFlying high\n[Instrumental Drop]\n[Outro]\nSo free', 60);
  assert.equal(plain.length, 3);

  const s2 = fixture();
  s2.lyrics = { text: '[00:01.0] Hello', show: true, style: 'glow', size: 'lg', position: 'center', offset: -0.5 };
  validate(s2);
  s2.lyrics.offset = 99;
  assert.throws(() => validate(s2));

  // Enhanced LRC word-by-word karaoke sweep
  const elrc = parseLyrics('[00:10.00] <00:10.00>Mommy <00:10.60>does <00:11.00>it <00:11.30>all\n[00:13.00] Always on call', 30);
  assert.equal(elrc.length, 2);
  assert.equal(elrc[0].text, 'Mommy does it all');
  assert.equal(elrc[0].words.length, 4);
  assert.equal(activeLyric(elrc, 10.7).wordIndex, 1);
  assert.equal(activeLyric(elrc, 11.4).wordIndex, 3);
  assert.equal(activeLyric(elrc, 13.5).words.length, 3);

  // Director Mode section world & camera validation
  const s3 = fixture();
  s3.sections[0].world = 'A dense city of tall towers by a wide river at night';
  s3.sections[0].camera = 'autopan';
  validate(s3);
  s3.sections[0].camera = 'invalid-cam';
  assert.throws(() => validate(s3));
});
