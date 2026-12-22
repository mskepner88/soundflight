import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseChordSymbol,
  expandProgressionSlots,
  generateHarmonyNotes,
  generateBasslineNotes,
  voiceLeadChord,
  voicingMovementDistance,
  normalizeVoicingStyle,
} from '../server/musicTheory.mjs';
import { StudioSession } from '../server/session.mjs';
import { executeDawTool } from '../server/mcp.mjs';

describe('Issue #8: Extended chords, slash chords, and smooth voice leading', () => {
  it('parses rich jazz/disco chord extensions accurately', () => {
    const dm11 = parseChordSymbol('Dm11');
    assert.deepEqual(dm11.intervals, [0, 3, 7, 10, 14, 17]);
    assert.equal(dm11.rootPc, 2); // D

    const fmaj9 = parseChordSymbol('Fmaj9');
    assert.deepEqual(fmaj9.intervals, [0, 4, 7, 11, 14]);
    assert.equal(fmaj9.rootPc, 5); // F

    const g13 = parseChordSymbol('G13');
    assert.deepEqual(g13.intervals, [0, 4, 7, 10, 14, 21]);
    assert.equal(g13.rootPc, 7); // G

    const e7s9 = parseChordSymbol('E7#9');
    assert.deepEqual(e7s9.intervals, [0, 4, 7, 10, 15]);
    assert.equal(e7s9.rootPc, 4); // E

    const e7s9Paren = parseChordSymbol('E7(#9)');
    assert.deepEqual(e7s9Paren.intervals, [0, 4, 7, 10, 15]);

    const gsus4 = parseChordSymbol('Gsus4');
    assert.deepEqual(gsus4.intervals, [0, 5, 7]);

    const c69 = parseChordSymbol('C6/9');
    assert.deepEqual(c69.intervals, [0, 4, 7, 9, 14]);
    assert.equal(c69.slashBass, false);
    assert.equal(c69.bassPc, 0); // C, not confused with slash chord

    const cmaj7s11 = parseChordSymbol('Cmaj7#11');
    assert.deepEqual(cmaj7s11.intervals, [0, 4, 7, 11, 18]);

    const a7alt = parseChordSymbol('A7alt');
    assert.deepEqual(a7alt.intervals, [0, 4, 10, 13, 15, 20]);
  });

  it('parses slash-bass inversions like F/G and Dm7/G accurately', () => {
    const fg = parseChordSymbol('F/G');
    assert.equal(fg.rootPc, 5); // F triad on top
    assert.equal(fg.bassPc, 7); // G in the bass
    assert.equal(fg.slashBass, true);
    assert.equal(fg.bassMidi % 12, 7); // G bass MIDI note
    assert.deepEqual(fg.intervals, [0, 4, 7]);

    const dm7g = parseChordSymbol('Dm7/G');
    assert.equal(dm7g.rootPc, 2);
    assert.equal(dm7g.bassPc, 7);
    assert.equal(dm7g.slashBass, true);
    assert.deepEqual(dm7g.intervals, [0, 3, 7, 10]);

    // Bassline generator uses the slash bass note
    const bassNotes = generateBasslineNotes([{ chord: 'F/G', bars: 1 }], 1, 122, 'disco');
    assert.ok(bassNotes.length > 0);
    assert.equal(bassNotes[0].midi % 12, 7, 'first bass note should be G for F/G');
  });

  it('minimizes total semitone movement across ii-V-I (Dm7 -> G7 -> Cmaj7) inside C3..G5', () => {
    const prog = [
      { chord: 'Dm7', bars: 1 },
      { chord: 'G7', bars: 1 },
      { chord: 'Cmaj7', bars: 1 },
      { chord: 'Am7', bars: 1 },
    ];
    const ledSlots = expandProgressionSlots(prog, 4, { voiceLead: true, voicing: 'close' });
    const rawSlots = expandProgressionSlots(prog, 4, { voiceLead: false });

    let ledMovement = 0;
    let rawMovement = 0;
    for (let i = 1; i < ledSlots.length; i++) {
      ledMovement += voicingMovementDistance(ledSlots[i - 1].parsed.midiNotes, ledSlots[i].parsed.midiNotes);
      rawMovement += voicingMovementDistance(rawSlots[i - 1].parsed.midiNotes, rawSlots[i].parsed.midiNotes);
    }

    assert.ok(
      ledMovement < rawMovement,
      `Expected voice-led movement (${ledMovement}) to be strictly less than root-position movement (${rawMovement})`,
    );
    // Dm7 -> G7 -> Cmaj7 -> Am7 should be super smooth (<= 14 semitones across all 3 transitions!)
    assert.ok(ledMovement <= 14, `Expected very smooth ii-V-I-vi movement <= 14, got ${ledMovement}`);

    // Every note in close voicing stays within optimal mid-range C3 (48) .. G5 (79)
    for (const slot of ledSlots) {
      for (const midi of slot.parsed.midiNotes) {
        assert.ok(midi >= 48 && midi <= 79, `MIDI ${midi} out of C3..G5 range in ${slot.chord}`);
      }
    }
  });

  it('keeps voicings smooth across classic disco Dm7 -> Fmaj7 -> G -> F/G progression', () => {
    const prog = [
      { chord: 'Dm7', bars: 1 },
      { chord: 'Fmaj7', bars: 1 },
      { chord: 'G', bars: 1 },
      { chord: 'F/G', bars: 1 },
    ];
    const slots = expandProgressionSlots(prog, 4, { voiceLead: true, voicing: 'close' });
    for (let i = 1; i < slots.length; i++) {
      const dist = voicingMovementDistance(slots[i - 1].parsed.midiNotes, slots[i].parsed.midiNotes);
      assert.ok(dist <= 8, `Expected smooth transition ${slots[i - 1].chord} -> ${slots[i].chord}, got ${dist}st`);
    }
  });

  it('supports drop2, open, and disco_strings voicing styles', () => {
    const prog = [
      { chord: 'Dm11', bars: 1 },
      { chord: 'Fmaj9', bars: 1 },
      { chord: 'G13', bars: 1 },
      { chord: 'E7#9', bars: 1 },
    ];

    const closeSlots = expandProgressionSlots(prog, 4, { voicing: 'close' });
    const drop2Slots = expandProgressionSlots(prog, 4, { voicing: 'drop2' });
    const openSlots = expandProgressionSlots(prog, 4, { voicing: 'open' });
    const stringsSlots = expandProgressionSlots(prog, 4, { voicing: 'disco_strings' });

    const span = (notes) => Math.max(...notes) - Math.min(...notes);

    // Drop-2 and open voicings have wider interval spread than close voicings
    assert.ok(span(drop2Slots[0].parsed.midiNotes) > span(closeSlots[0].parsed.midiNotes));
    assert.ok(span(openSlots[0].parsed.midiNotes) >= span(drop2Slots[0].parsed.midiNotes));

    // Disco strings add high voices above G4 (67) on top of the mid-range chord
    for (const slot of stringsSlots) {
      const maxNote = Math.max(...slot.parsed.midiNotes);
      assert.ok(maxNote >= 67 && maxNote <= 84, `Expected high disco string top note in G4..C6, got ${maxNote}`);
      assert.ok(slot.parsed.midiNotes.length > closeSlots[0].parsed.midiNotes.length - 1);
    }

    // Alias normalization works for natural language terms
    assert.equal(normalizeVoicingStyle('drop-2'), 'drop2');
    assert.equal(normalizeVoicingStyle('wide'), 'open');
    assert.equal(normalizeVoicingStyle('high strings'), 'disco_strings');
  });

  it('integrates voicing styles through StudioSession and MCP tools', () => {
    const session = new StudioSession();
    const res1 = executeDawTool(session, 'compose_set_progression', {
      chords: [
        { chord: 'Dm11', bars: 2 },
        { chord: 'Fmaj9', bars: 1 },
        { chord: 'F/G', bars: 1 },
      ],
      voicing: 'drop2',
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.voicing, 'drop2');
    assert.equal(session.state.voicing, 'drop2');
    assert.ok(session.state.tracks.harmony.notes.length > 0);

    // Switch to high disco strings via compose_set_patch
    const res2 = executeDawTool(session, 'compose_set_patch', {
      track: 'harmony',
      voicing: 'disco_strings',
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.voicing, 'disco_strings');

    const maxMidi = Math.max(...session.state.tracks.harmony.notes.map((n) => n.midi));
    assert.ok(maxMidi >= 72, `Expected disco_strings voicing to reach >= C5 (72), got ${maxMidi}`);

    const stateRes = executeDawTool(session, 'session_get_state', {});
    assert.equal(stateRes.voicing, 'disco_strings');

    // Direct voiceLeadChord fallback test
    const vl = voiceLeadChord(parseChordSymbol('G13'), [60, 64, 67, 71]);
    assert.ok(vl.length >= 4 && vl.length <= 5);
    assert.ok(generateHarmonyNotes([{ chord: 'G13', bars: 1 }], 1, 122, 'disco', 'open').length > 0);
  });
});
