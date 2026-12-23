// Reads a tempo and a rhythm from tap times in milliseconds. The first tap is beat one.
const fit = (times, steps) => {
  const n = times.length,
    mx = steps.reduce((a, b) => a + b) / n,
    my = times.reduce((a, b) => a + b) / n;
  let top = 0,
    bottom = 0;
  for (let i = 0; i < n; i++) {
    top += (steps[i] - mx) * (times[i] - my);
    bottom += (steps[i] - mx) ** 2;
  }
  const slope = top / bottom,
    start = my - slope * mx;
  const error = Math.sqrt(times.reduce((s, t, i) => s + (t - start - slope * steps[i]) ** 2, 0) / n);
  return { slope, error };
};
export function readBeat(taps) {
  // Key bounce and accidental doubles.
  const times = [];
  for (const t of taps) if (!times.length || t - times.at(-1) > 70) times.push(t);
  if (times.length < 4) return null;
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  const mean = (times.at(-1) - times[0]) / gaps.length;
  const spread = Math.sqrt(gaps.reduce((s, g) => s + (g - mean) ** 2, 0) / gaps.length) / mean;
  if (spread < 0.13) {
    // Even taps say how fast, not which drum plays where.
    let bpm = 60000 / fit(times, times.map((_, i) => i)).slope;
    while (bpm > 185) bpm /= 2;
    while (bpm < 55) bpm *= 2;
    return { bpm: Math.round(bpm), steady: true, bars: 1, steps: [0, 4, 8, 12] };
  }
  let best = null;
  for (let bpm = 60; bpm <= 180; bpm += 0.5) {
    const unit = 15000 / bpm;
    let steps = times.map((t) => Math.round((t - times[0]) / unit)),
      line = fit(times, steps);
    // Refit once so a slow drift or a rushed first tap does not shift later hits.
    steps = times.map((t) => Math.round((t - times[0]) / line.slope));
    if (new Set(steps).size !== steps.length) continue;
    line = fit(times, steps);
    const tempo = 15000 / line.slope;
    if (tempo < 58 || tempo > 186) continue;
    const off = steps.reduce((s, q) => s + (q % 4 === 0 ? 0 : q % 2 === 0 ? 0.35 : 1), 0) / steps.length;
    const { agreement, hits } = loop(steps);
    const cost =
      (line.error / line.slope) * 3 +
      line.error / 45 +
      off * 0.55 +
      Math.abs(Math.log2(tempo / 108)) * 0.4 +
      (1 - agreement) * 0.5 +
      // A repeated rhythm needs few distinct hits. A wrong tempo needs many.
      (hits.length / steps.length) * 0.7;
    if (!best || cost < best.cost) best = { cost, tempo, steps };
  }
  if (!best) return null;
  const { bars, hits } = loop(best.steps);
  return { bpm: Math.round(best.tempo), steady: false, bars, steps: hits };
}
// Fold the taps onto one or two bars, whichever they repeat over.
function loop(steps) {
  const last = steps.at(-1);
  const fold = (length) => {
    const votes = new Map();
    for (const s of steps) votes.set(s % length, (votes.get(s % length) || 0) + 1);
    let agree = 0,
      total = 0;
    const hits = [];
    for (const [s, n] of votes) {
      const chances = Math.floor((last - s) / length) + 1;
      agree += n;
      total += chances;
      if (n / chances >= 0.5) hits.push(s);
    }
    return { bars: length / 16, hits: hits.sort((a, b) => a - b), agreement: agree / total };
  };
  const one = fold(16);
  if (last < 20 || one.agreement >= 0.95) return one;
  const two = fold(32);
  return two.agreement > one.agreement + 0.04 || one.agreement < 0.8 ? two : one;
}
// Same taps heard at half or double speed.
export function scaleBeat(beat, factor) {
  const bpm = Math.round(beat.bpm * factor);
  if (bpm < 40 || bpm > 220) return beat;
  if (beat.steady) return { ...beat, bpm };
  if (factor === 2) {
    // Twice the beats in the same time: every hit lands twice as far along.
    const steps = beat.steps.map((s) => s * 2);
    if (beat.bars === 1) return { ...beat, bpm, bars: 2, steps };
    return { ...beat, bpm, bars: 4, steps };
  }
  const steps = [...new Set(beat.steps.map((s) => Math.round(s / 2)))];
  if (beat.bars > 1) return { ...beat, bpm, bars: beat.bars / 2, steps: steps.filter((s) => s < beat.bars * 8) };
  // A one bar rhythm becomes half a bar, so it plays twice.
  return { ...beat, bpm, bars: 1, steps: [...steps, ...steps.map((s) => s + 8)].filter((s) => s < 16) };
}
export function validBeat(beat) {
  return !!(
    beat &&
    Number.isFinite(beat.bpm) &&
    beat.bpm >= 40 &&
    beat.bpm <= 220 &&
    [1, 2, 4].includes(beat.bars) &&
    Array.isArray(beat.steps) &&
    beat.steps.length > 0 &&
    beat.steps.length <= 64 &&
    beat.steps.every((s) => Number.isInteger(s) && s >= 0 && s < beat.bars * 16)
  );
}
