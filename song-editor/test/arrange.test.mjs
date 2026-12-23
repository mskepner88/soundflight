import test from 'node:test';
import assert from 'node:assert/strict';
import { build, revise, read, outline, useBeat, partNames } from '../public/arrange.js';
import { write, feels, parts, partOf } from '../public/compose.js';
import { parseChord, parseKey, transpose, remap, mod } from '../public/theory.js';
import { fresh, validate, layout } from '../public/song.js';
import { flyerPresets } from '../public/flyer-spec.js';
import { places } from '../planner.mjs';

const plan = (more = {}) => ({
  action: 'new',
  world: 'Low flight through a snowy canyon at dawn',
  title: 'First Light',
  bpm: 120,
  key: 'G major',
  feel: 'pop',
  sections: [
    { name: 'Intro', bars: 8, intensity: 'quiet', chords: ['G', 'D', 'Em', 'C'], playing: ['pads'] },
    { name: 'Build', bars: 8, intensity: 'medium', chords: ['C', 'D', 'Em', 'D'], playing: ['pads', 'bass', 'drums'] },
    { name: 'Chorus', bars: 16, intensity: 'huge', chords: ['C', 'G', 'D', 'Em'], playing: ['pads', 'piano', 'strings', 'bass', 'arpeggio', 'lead', 'drums'] },
    { name: 'Outro', bars: 8, intensity: 'soft', chords: ['G', 'D', 'Em', 'C'], playing: ['pads', 'piano'] },
  ],
  ...more,
});
const notesOf = (song, i, part) => song.sections[i].parts[song.tracks.find((t) => partOf(t) === part)?.id] || [];
const playing = (song, i) => read(song).sections[i].playing.toSorted();

test('reads chord and key names people and models use', () => {
  assert.deepEqual(parseChord('F#m7/A').pcs, [6, 9, 1, 4]);
  assert.equal(parseChord('F#m7/A').bass, 9);
  assert.deepEqual(parseChord('Bb').pcs, [10, 2, 5]);
  for (const [t, name] of [['G major', 'G major'], ['Am', 'A minor'], ['C# minor', 'C# minor'], ['b flat major', 'Bb major'], ['E', 'E major'], ['Bm', 'B minor'], ['DM', 'D major'], ['Bb', 'Bb major']])
    assert.equal(parseKey(t)?.name, name, t);
  assert.equal(parseChord('hello'), null);
  assert.equal(transpose('Am7/G', 2), 'Bm7/A');
  assert.equal(remap('G', parseKey('G major'), parseKey('G minor')), 'Gm');
});
test('every instrument, feel and intensity writes playable notes in key', () => {
  const key = parseKey('A minor');
  for (const feel of Object.keys(feels))
    for (const part of Object.keys(parts))
      for (let intensity = 1; intensity <= 5; intensity++)
        for (const last of [false, true]) {
          const chords = ['Am', 'F', 'C', 'G'];
          const ctx = { key, feel, seed: 99, bars: 8, name: 'Verse', intensity, chords, last, next: 5 };
          const notes = write(part, ctx),
            label = [feel, part, intensity, last].join(' ');
          assert.ok(notes.length, label);
          assert.deepEqual(write(part, ctx), notes, label + ' is repeatable');
          for (const n of notes) {
            assert.ok(n.at >= 0 && n.at + n.len <= 32.0001 && n.len > 0 && n.v > 0 && n.v <= 1, label);
            if (part === 'drums') continue;
            assert.ok(n.midi >= 28 && n.midi <= 100, label + ' range ' + n.midi);
            if (part !== 'bass') assert.ok(key.scale.includes(n.midi % 12), label + ' out of key ' + n.midi);
          }
          // Strong beats of the lead sit on the chord underneath.
          if (part === 'lead')
            for (const n of notes.filter((n) => n.at % 4 === 0 && !(last && n.at >= 28)))
              assert.ok(parseChord(chords[(n.at / 4) % 4]).pcs.includes(n.midi % 12), label + ' at ' + n.at);
        }
});
test('a new song follows the plan and what was said', () => {
  const song = validate(build(plan(), 'pads then a huge chorus around 96 beats per minute with an organ'));
  assert.equal(song.bpm, 96);
  assert.deepEqual(playing(song, 0), ['pads']);
  assert.ok(playing(song, 2).includes('organ'), 'named instrument plays at the peak');
  assert.ok(notesOf(song, 2, 'drums').length > notesOf(song, 1, 'drums').length);
  const none = build(plan(), 'a hopeful song with no drums or bass');
  assert.ok(!none.tracks.some((t) => ['drums', 'bass'].includes(partOf(t))));
  assert.throws(() => build({ sections: [] }));
  // Junk from a model is repaired or dropped, never stored.
  const odd = validate(build(plan({ bpm: 'fast', key: 'purple', feel: 'x', world: 7, sections: [{ name: null, bars: 900, intensity: 'zz', chords: ['??'], playing: ['tuba'] }, {}] })));
  assert.equal(odd.sections.length, 2);
  assert.ok(layout(odd).duration < 200);
});
test('follow-ups change only what was asked', () => {
  const song = build(plan(), 'x');
  const lead = song.tracks.find((t) => partOf(t) === 'lead').id;
  song.sections[2].parts[lead][0].midi = 70; // a hand edit
  const before = structuredClone(song);
  const same = (i, part) => assert.deepEqual(notesOf(song, i, part), notesOf(before, i, part), i + part);
  let done = revise(song, { world: 'A city at night', key: 'C major', bpm: 90, title: 'Nope', feel: '', edit: [{ section: 2, only: ['pads', 'piano', 'bass'] }] }, 'make it night in a city and drop the drums before the chorus so it is just piano');
  assert.equal(song.world, 'A city at night');
  assert.deepEqual([song.bpm, song.title, song.plan.key], [120, 'First Light', 'G major'], 'unasked changes are ignored');
  assert.deepEqual(playing(song, 1), ['piano']);
  for (const p of ['lead', 'drums', 'pads']) same(2, p);
  same(0, 'pads');
  assert.match(done.join(), /city, night/);
  done = revise(song, { edit: [{ section: 4, add: ['strings'] }], mix: { drums: 'down' } }, 'add strings to the outro and turn the drums down');
  assert.ok(playing(song, 3).includes('strings'));
  same(3, 'pads');
  same(2, 'lead');
  assert.ok(song.tracks.find((t) => partOf(t) === 'drums').gain < before.tracks.find((t) => partOf(t) === 'drums').gain);
  assert.match(done.join(), /Drums quieter.*Outro: strings in/);
  revise(song, { edit: [{ section: 3, intensity: 'huge' }] }, 'make the chorus even bigger');
  assert.ok(playing(song, 2).length > before.tracks.length - 1);
  assert.deepEqual(revise(song, { bpm: 80 }, 'add some feeling'), []);
  validate(song);
});
test('key changes keep hand edits, and minor rewrites the harmony', () => {
  const song = build(plan(), 'x'),
    first = notesOf(song, 0, 'pads').map((n) => n.midi);
  revise(song, { key: 'A major' }, 'move it up to the key of A');
  assert.deepEqual(notesOf(song, 0, 'pads').map((n) => n.midi), first.map((n) => n + 2));
  revise(song, { key: 'A minor' }, 'make it sadder');
  assert.equal(song.plan.key, 'A minor');
  assert.ok(read(song).sections.every((s) => s.chords.every((c) => parseChord(c).pcs.every((pc) => parseKey('A minor').scale.includes(pc)))));
  validate(song);
});
test('sections can be added and removed, and only the last one ends the song', () => {
  const song = build(plan(), 'x'),
    ids = song.sections.map((s) => s.id);
  song.sections.splice(0, 1); // edited by hand while the plan was being written
  revise(song, { insert: [{ after: 4, name: 'Finale', bars: 8, intensity: 'huge', playing: ['pads', 'drums'] }], delete: [2] }, 'add a finale', ids);
  assert.deepEqual(song.sections.map((s) => s.name), ['Chorus', 'Outro', 'Finale']);
  const lastBar = (i) => notesOf(song, i, 'pads').filter((n) => n.at >= song.sections[i].bars * 4 - 4).map((n) => mod(n.midi));
  assert.ok(lastBar(2).every((pc) => [7, 11, 2].includes(pc)), 'ends on the home chord');
  assert.ok(lastBar(1).includes(0), 'the old ending carries on');
  validate(song);
});
test('works on songs made by hand, including the demo', () => {
  const song = fresh(true),
    before = structuredClone(song);
  assert.equal(outline(song).sections.length, 8);
  revise(song, { edit: [{ section: 4, add: ['strings'] }] }, 'add strings to the chorus');
  assert.ok(playing(song, 3).includes('strings'));
  for (const t of before.tracks) assert.deepEqual(song.sections[3].parts[t.id], before.sections[3].parts[t.id]);
  validate(song);
  const blank = fresh();
  revise(blank, { edit: [{ section: 1, add: ['drums'] }] }, 'add drums');
  assert.ok(validate(blank).sections[0].parts);
});
test('a tapped beat leads the drums and bass and survives saving', () => {
  const beat = { bpm: 93, steady: false, bars: 1, steps: [0, 3, 4, 10, 12] };
  const song = build(plan(), 'x');
  useBeat(song, beat);
  const inBar = (part, midi, bar) => notesOf(song, 1, part).filter((n) => (!midi || midi.includes(n.midi)) && Math.floor(n.at / 4) === bar).map((n) => Math.round((n.at % 4) * 4));
  assert.equal(song.bpm, 93);
  assert.deepEqual(inBar('drums', [36], 1), [0, 3, 10]);
  assert.deepEqual(inBar('drums', [38, 39], 1), [4, 12]);
  assert.deepEqual(inBar('bass', null, 1), [0, 3, 4, 10, 12]);
  const saved = JSON.parse(JSON.stringify(validate(song)));
  revise(saved, { edit: [{ section: 1, add: ['drums'] }] }, 'add drums to the intro');
  assert.ok(notesOf(saved, 0, 'drums').some((n) => n.midi === 36 && Math.abs((n.at % 4) - 0.75) < 0.01), 'later drums keep the rhythm');
  const made = build(plan(), 'x', beat);
  assert.deepEqual([made.bpm, made.plan.beat.steps], [93, beat.steps]);
  revise(made, { beat: 'clear' }, 'go back to normal drums');
  assert.equal(made.plan.beat, undefined);
});
test('instrument words', () => {
  assert.deepEqual(partNames(['Electric Piano', 'warm pads', 'drum beat', 'violins', 'nonsense']), ['keys', 'pads', 'drums', 'strings']);
});
test('before and after a section point at its neighbors', () => {
  const current = { sections: ['Intro', 'Verse', 'Chorus', 'Bridge', 'Chorus II'].map((name, i) => ({ section: i + 1, name })) };
  assert.match(places('only piano right before the chorus', current), /means section 2 or 4, not/);
  assert.match(places('a solo after the last chorus', current), /following section 3 or 5/);
  assert.equal(places('make the chorus bigger', current), '');
});
test('voice controls flyers, squadron formations, trails, and scale', () => {
  const song = build(
    { ...plan(), flyer: { prompts: ['Dragon'], formation: 'v', trail: 'fire', scale: 1.5 } },
    'dragon over canyon',
  );
  assert.equal(song.flyer.prompts.length, 1);
  assert.match(song.flyer.prompts[0], /dragon/i);
  assert.equal(song.flyer.formation, 'v');
  assert.equal(song.flyer.trail, 'fire');
  assert.equal(song.flyer.scale, 1.5);
  validate(song);

  const notes1 = revise(song, { flyer: { add: ['Unicorn', 'Flying Cat'], formation: 'circle', trail: 'rainbow' } }, 'add unicorn and cat in a circle with rainbow trails');
  assert.equal(song.flyer.prompts.length, 3);
  assert.equal(song.flyer.formation, 'circle');
  assert.equal(song.flyer.trail, 'rainbow');
  assert.ok(notes1.length >= 2);
  validate(song);

  revise(song, { flyer: { remove: ['dragon'] } }, 'remove the dragon');
  assert.equal(song.flyer.prompts.length, 2);
  revise(song, { flyer: { all: true, formation: 'swarm' } }, 'all flyers in a swarm');
  const expectedAll = flyerPresets.filter(([, p]) => !!p).length;
  assert.equal(song.flyer.prompts.length, expectedAll);
  assert.equal(song.flyer.formation, 'swarm');
  assert.equal(outline(song).flyer.prompts.length, expectedAll);
  revise(song, { flyer: { clear: true } }, 'clear flyers');
  assert.equal(song.flyer.prompts.length, 0);
  validate(song);
});
test('voice controls flight visuals and solo/mute on synth and audio tracks', () => {
  const song = fresh(true);
  song.tracks.push({
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Vocals',
    audio: true,
    file: 'electric-glow-vocals.wav',
    start: 0,
    duration: 165,
    offset: 0,
    length: 165,
    gain: 1,
    muted: false,
    solo: false,
  });
  const notes = revise(
    song,
    {
      mix: { vocals: 'solo', drums: 'down' },
      visuals: {
        drums: { color: 'cyan', shape: 'pillar', size: 1.8, react: 'transient' },
        vocals: { color: '#a855f7', shape: 'orb', height: 'high' },
      },
    },
    'solo vocals, lower drums, make drums cyan pillars and vocals purple orbs',
  );
  const vocals = song.tracks.find((t) => t.name === 'Vocals');
  const drums = song.tracks.find((t) => t.inst === 'disco_drums');
  assert.equal(vocals.solo, true);
  assert.equal(drums.visual.color, '#38e8ff');
  assert.equal(drums.visual.shape, 'pillar');
  assert.equal(drums.visual.size, 1.8);
  assert.equal(vocals.visual.color, '#a855f7');
  assert.equal(vocals.visual.shape, 'orb');
  assert.ok(notes.length >= 3);
  assert.ok(outline(song).tracks.some((t) => t.name === 'Vocals' && t.solo === true));
  revise(song, { mix: { vocals: 'unsolo' }, visuals: { drums: { reset: true } } }, 'unsolo vocals and reset drum visuals');
  assert.equal(vocals.solo, false);
  assert.equal(drums.visual, undefined);
  validate(song);
});
