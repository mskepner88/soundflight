import { plan, patches } from './song.js';

const ppq = 480;
const int = (v, n) => Array.from({ length: n }, (_, i) => (v >>> (8 * (n - i - 1))) & 255);
const bytes = (s) => [...new TextEncoder().encode(s)];
function vlq(v) {
  const out = [v & 127];
  while ((v >>>= 7)) out.unshift((v & 127) | 128);
  return out;
}
function label(kind, text) {
  const b = bytes(text);
  return [255, kind, ...vlq(b.length), ...b];
}
function chunk(events, end) {
  const data = [];
  let tick = 0;
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [at, , event] of events) {
    data.push(...vlq(at - tick), ...event);
    tick = at;
  }
  data.push(...vlq(Math.max(0, end - tick)), 255, 47, 0);
  return new Uint8Array([...bytes('MTrk'), ...int(data.length, 4), ...data]);
}

export function midi(song) {
  const { spb, duration, tracks, events, sections } = plan(song);
  const end = Math.round((duration / spb) * ppq);
  const parts = [
    chunk(
      [
        [0, 0, label(3, song.title)],
        [0, 0, [255, 81, 3, ...int(Math.round(spb * 1e6), 3)]],
        [0, 0, [255, 88, 4, 4, 2, 24, 8]],
        ...sections.map(({ s, start }) => [start * ppq, 0, label(6, s.name)]),
      ],
      end,
    ),
  ];
  let next = 0;
  for (const t of tracks) {
    const notes = events.filter((e) => e.note && e.track.id === t.id);
    if (!notes.length) continue;
    const drum = t.inst === 'disco_drums';
    if (next === 9) next++;
    const ch = drum ? 9 : next++;
    if (ch > 15) throw Error('MIDI allows 15 pitched channels plus drums. Solo fewer instruments.');
    const items = [
      [0, 0, label(3, t.name)],
      [0, 0, [176 + ch, 7, Math.round(t.gain * 100)]],
    ];
    if (!drum) items.push([0, 0, [192 + ch, patches[t.inst][2]]]);
    for (const { beat, note } of notes) {
      items.push(
        [Math.round(beat * ppq), 2, [144 + ch, note.midi, Math.round(note.v * 127)]],
        [Math.round((beat + note.len) * ppq), 1, [128 + ch, note.midi, 0]],
      );
    }
    parts.push(chunk(items, end));
  }
  const out = new Uint8Array(14 + parts.reduce((sum, p) => sum + p.length, 0));
  out.set([...bytes('MThd'), 0, 0, 0, 6, 0, 1, ...int(parts.length, 2), ...int(ppq, 2)]);
  let start = 14;
  for (const p of parts) {
    out.set(p, start);
    start += p.length;
  }
  return out;
}
