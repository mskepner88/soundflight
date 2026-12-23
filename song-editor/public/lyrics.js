// Pure parser and timeline matcher for Soundflight on-screen lyrics.
// Supports both timestamped LRC ([mm:ss.xx] Line) and plain lyrics with [Section] tags.

export const lyricStyles = [
  ['cinema', 'Cinema caption'],
  ['glow', 'Neon glow'],
  ['karaoke', 'Karaoke sweep'],
];

export const lyricSizes = [
  ['sm', 'Small'],
  ['md', 'Medium'],
  ['lg', 'Large'],
];

export const lyricPositions = [
  ['bottom', 'Bottom'],
  ['center', 'Center'],
  ['top', 'Top'],
];

const lrcLineRe = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
const tagRe = /^\[([^\]]+)\]$/;

export function parseLyrics(raw = '', totalDuration = 165) {
  const lines = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim());

  const timed = [];
  for (const line of lines) {
    const m = line.match(lrcLineRe);
    if (!m) continue;
    const min = Number(m[1]);
    const sec = Number(m[2]);
    const frac = m[3] ? Number('0.' + m[3]) : 0;
    const t = min * 60 + sec + frac;
    const text = m[4].trim();
    timed.push({ start: t, text });
  }

  if (timed.length >= 2) {
    timed.sort((a, b) => a.start - b.start);
    return timed.map((item, i) => ({
      start: item.start,
      end: i + 1 < timed.length ? Math.max(item.start + 0.4, timed[i + 1].start) : Math.max(item.start + 4, totalDuration),
      text: item.text,
    }));
  }

  // Plain text mode: convert lines & section markers into clean paced cues
  const tokens = [];
  for (const line of lines) {
    if (!line) continue;
    const tm = line.match(tagRe);
    if (tm) {
      const tag = tm[1].toLowerCase();
      if (/intro/.test(tag)) tokens.push({ pause: 2.2 });
      else if (/drop|instrumental|solo|break/.test(tag)) tokens.push({ pause: 4.5 });
      else if (/outro/.test(tag)) tokens.push({ pause: 1.5 });
      else tokens.push({ pause: 0.7 });
      continue;
    }
    tokens.push({ text: line, weight: Math.max(0.75, Math.min(1.6, line.length / 26)) });
  }

  const sung = tokens.filter((x) => x.text);
  if (!sung.length) return [];

  const dur = Math.max(12, Number(totalDuration) || 120);
  const startLead = tokens[0]?.pause ? 0 : Math.min(6, dur * 0.04);
  const endTail = Math.min(5, dur * 0.03);
  const usable = Math.max(8, dur - startLead - endTail);
  const totalWeight = tokens.reduce((acc, x) => acc + (x.pause || x.weight), 0);

  const cues = [];
  let cur = startLead;
  for (const tok of tokens) {
    const span = ((tok.pause || tok.weight) / totalWeight) * usable;
    if (tok.text) {
      cues.push({ start: cur, end: cur + span, text: tok.text });
    }
    cur += span;
  }
  return cues;
}

export function activeLyric(cues, now, offset = 0) {
  if (!cues?.length) return null;
  const t = now - offset;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (t >= c.start && t < c.end) {
      const next = cues[i + 1];
      const progress = Math.max(0, Math.min(1, (t - c.start) / Math.max(0.1, c.end - c.start)));
      return {
        text: c.text,
        next: next && next.start - c.end < 4 ? next.text : '',
        progress,
      };
    }
  }
  return null;
}
