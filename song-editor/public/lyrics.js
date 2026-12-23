// Pure parser and timeline matcher for Soundflight on-screen lyrics.
// Supports Enhanced LRC ([mm:ss.xx] <mm:ss.xx>word ...), standard LRC ([mm:ss.xx] Line), and plain lyrics.

export const lyricStyles = [
  ['cinema', 'Cinema caption'],
  ['glow', 'Neon glow'],
  ['karaoke', 'Karaoke word sweep'],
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
const wordTagRe = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]+)/g;
const tagRe = /^\[([^\]]+)\]$/;

function parseTs(min, sec, frac) {
  return Number(min) * 60 + Number(sec) + (frac ? Number('0.' + frac) : 0);
}

function buildWords(rawText, start, end) {
  const tagged = [];
  let m;
  wordTagRe.lastIndex = 0;
  while ((m = wordTagRe.exec(rawText)) !== null) {
    const t = parseTs(m[1], m[2], m[3]);
    const piece = m[4].trim();
    if (!piece) continue;
    for (const w of piece.split(/\s+/)) {
      if (w) tagged.push({ start: t, text: w });
    }
  }
  if (tagged.length >= 2) {
    const words = tagged.map((item, i) => ({
      text: item.text,
      start: item.start,
      end: i + 1 < tagged.length ? Math.max(item.start + 0.06, tagged[i + 1].start) : Math.max(item.start + 0.12, end),
    }));
    return { text: words.map((w) => w.text).join(' '), words };
  }

  const clean = rawText.replace(/<\d{1,2}:\d{2}(?:\.\d{1,3})?>/g, '').trim();
  if (!clean) return { text: '', words: [] };
  const tokens = clean.split(/\s+/).filter(Boolean);
  const totalChars = tokens.reduce((acc, w) => acc + Math.max(2, w.length), 0) || 1;
  const span = Math.max(0.25, end - start);
  let cur = start;
  const words = tokens.map((w) => {
    const dur = (Math.max(2, w.length) / totalChars) * span;
    const item = { text: w, start: cur, end: cur + dur };
    cur += dur;
    return item;
  });
  return { text: clean, words };
}

export function parseLyrics(raw = '', totalDuration = 165) {
  const lines = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim());

  const timed = [];
  for (const line of lines) {
    const m = line.match(lrcLineRe);
    if (!m) continue;
    timed.push({ start: parseTs(m[1], m[2], m[3]), raw: m[4].trim() });
  }

  if (timed.length >= 2) {
    timed.sort((a, b) => a.start - b.start);
    return timed.map((item, i) => {
      const end =
        i + 1 < timed.length ? Math.max(item.start + 0.4, timed[i + 1].start) : Math.max(item.start + 4, totalDuration);
      const { text, words } = buildWords(item.raw, item.start, end);
      return { start: item.start, end, text, words };
    });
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
      const { text, words } = buildWords(tok.text, cur, cur + span);
      cues.push({ start: cur, end: cur + span, text, words });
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
      const words = c.words || [];
      let wordIndex = -1;
      let wordProgress = 0;
      for (let w = 0; w < words.length; w++) {
        if (t >= words[w].start) {
          wordIndex = w;
          wordProgress = Math.max(0, Math.min(1, (t - words[w].start) / Math.max(0.05, words[w].end - words[w].start)));
        }
      }
      return {
        text: c.text,
        next: next && next.start - c.end < 4 ? next.text : '',
        progress,
        words,
        wordIndex,
        wordProgress,
      };
    }
  }
  return null;
}
