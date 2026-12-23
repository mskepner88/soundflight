import { isolated } from './isolated.mjs';

async function evaluateRate(rate) {
  const { baseline: old, lab } = window.modules;
  const { fresh, instrument, section } = lab.song;
  const assert = (ok, name) => {
    if (!ok) throw Error(name);
  };
  const report = { rate };
  const lead = (report.masterFrames = await lab.synth.measureMasterFrames(rate));
  assert(lead === (await lab.synth.measureMasterFrames(rate)), 'inconsistent calibration');
  // Same reverb impulse and drum noise for each paired render, only in this test realm.
  const reset = () => {
    let n = 1234567;
    Math.random = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
  };
  const pulse = (length, events, hz = rate) => {
    const buffer = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: hz });
    for (const [at, ch, v = 0.2] of events) buffer.getChannelData(ch)[at] = v;
    return { buffer };
  };
  const track = (id, start, length, offset = 0) => ({
    id,
    name: id,
    audio: true,
    file: id + '.wav',
    start,
    length,
    offset,
    duration: length + offset,
    gain: 0.8,
    solo: false,
    muted: false,
  });
  const base = () => ({ ...fresh(), bpm: 120, tracks: [], sections: [section('A', 2), section('B', 2)] });
  // The original UI exports 44.1 only. Use its unchanged parameterized renderer
  // and PCM encoder at 48 kHz, and its real ZIP export at 44.1.
  async function reference(s, a, id = null) {
    reset();
    return old.encode.encodeAudioBufferToWav(await old.engine.render(s, a, id, rate));
  }
  async function out(s, a, kind = 'wav', compensate = true, tailSeconds = 2) {
    reset();
    return new Uint8Array(
      await (await lab.engine.output(s, a, kind, undefined, { rate, compensate, tailSeconds })).arrayBuffer(),
    );
  }
  function unzip(zip) {
    const files = [],
      view = new DataView(zip.buffer);
    let i = 0;
    while (view.getUint32(i, true) === 0x04034b50) {
      const size = view.getUint32(i + 18, true);
      const start = i + 30 + view.getUint16(i + 26, true) + view.getUint16(i + 28, true);
      assert(view.getUint16(i + 8, true) === 0, 'expected uncompressed WAV');
      files.push(zip.slice(start, start + size));
      i = start + size;
    }
    return files;
  }
  function pcm(b, seconds) {
    const h = new DataView(b.buffer, b.byteOffset, b.byteLength);
    assert(
      h.getUint32(24, true) === rate &&
        h.getUint16(22, true) === 2 &&
        h.getUint16(34, true) === 16 &&
        h.getUint32(40, true) === 4 * seconds * rate &&
        b.length === 44 + seconds * 4 * rate,
      'WAV size, format or rate',
    );
    return new Int16Array(b.buffer, b.byteOffset + 44, (b.length - 44) / 2);
  }
  function peak(x, ch, start, end) {
    let k = start;
    for (let i = start + 1; i < end; i++) if (Math.abs(x[i * 2 + ch]) > Math.abs(x[k * 2 + ch])) k = i;
    assert(Math.abs(x[k * 2 + ch]) > 50, 'missing pulse at ' + start);
    return k;
  }
  function diff(a, b, skip = 0, from = 0, to = Math.min(a.length / 2, b.length / 2 - skip)) {
    let max = 0,
      changed = 0;
    for (let i = from * 2; i < to * 2; i++) {
      const d = Math.abs(a[i] - b[i + 2 * skip]);
      if (d) changed++;
      max = Math.max(max, d);
    }
    return { max, changed };
  }
  const r = rate,
    mark = [0, 2 * r, 4 * r - 1, 5 * r, 6 * r, 8 * r - 1];
  const other = [2 * r, 4 * r - 1, 5 * r + 1, 6 * r + 7, 8 * r - 1];
  const s = base(),
    data = new Map();
  s.tracks = [track('A', 0, 8), track('B', 2, 6, 0.25)];
  data.set(
    'A',
    pulse(
      8 * r,
      mark.map((t) => [t, 0]),
    ),
  );
  const cut = r / 4;
  data.set(
    'B',
    pulse(7 * r, [[cut - 1, 1, 0.7], ...other.map((t) => [t - 2 * r + cut, 1, 0.3]), [cut + 6 * r, 1, 0.7]]),
  );
  s.tracks[1].duration = 7;
  const original = pcm(await reference(s, data), 10);
  const candidate = pcm(await out(s, data), 10);
  const raw = pcm(await out(s, data, 'wav', false), 10);
  const stems = unzip(await out(s, data, 'zip')).map((z) => pcm(z, 10));
  assert(stems.length === 2, 'stems');
  const originalStems = (
    rate === 44100
      ? unzip(new Uint8Array(await (await old.engine.output(s, data, 'zip')).arrayBuffer()))
      : [await reference(s, data, 'A'), await reference(s, data, 'B')]
  ).map((z) => pcm(z, 10));
  report.rawMismatch = diff(raw, original);
  report.shiftedMismatch = diff(candidate, original, lead);
  assert(!report.rawMismatch.max, 'uncompensated PCM comparison');
  report.baselineMissing = [];
  let count = 0;
  for (const [ch, marks] of [mark, other].entries()) {
    for (const m of marks) {
      for (const [b, d] of [
        [candidate, 0],
        [stems[ch], 0],
        [original, lead],
        [originalStems[ch], lead],
      ]) {
        if ((b === original || b === originalStems[ch]) && !b[(m + d) * 2 + ch]) {
          report.baselineMissing.push([ch, m, b === original ? 'mix' : 'stem']);
          continue;
        }
        const loc = peak(b, ch, Math.max(0, m - 50), m + lead + 51);
        assert(loc === m + d, 'misplaced impulse ' + ch + ' ' + m + ' ' + loc + ' vs ' + d);
        count++;
      }
    }
    assert(
      stems[ch].every((x, i) => i % 2 === ch || x === 0),
      'stem crosstalk',
    );
  }
  assert(!candidate.subarray(16 * r).some((v) => v !== 0), 'audio-only tail');
  report.pulseChecks = count;
  // Baseline omissions are reported, not waived for the candidate.
  assert(
    report.baselineMissing.every((m) => m[1] === 8 * r - 1),
    'baseline missed a nonterminal impulse',
  );
  assert(diff(candidate, original, lead, 0, 8 * r - 1).max === 0, 'unexpected change before last sample');
  // Cross a scheduling window at precisely the start of section B.
  const boundary = base();
  boundary.tracks = [track('early', 0, 4), track('late', 4, 4)];
  const ba = new Map([
    ['early', pulse(4 * r, [[4 * r - 1, 0]])],
    ['late', pulse(4 * r, [[0, 1]])],
  ]);
  if (typeof OfflineAudioContext.prototype.suspend === 'function') {
    const z = pcm(await reference(boundary, ba), 10);
    assert(peak(z, 1, 4 * r, 4 * r + lead + 50) === 4 * r + lead, 'original late schedule');
    report.originalSuspend = true;
  } else {
    report.originalSuspend = false;
    try {
      await reference(boundary, ba);
    } catch (e) {
      report.originalLateError = e.name + ' ' + e.message.slice(0, 60);
    }
  }
  const cross = pcm(await out(boundary, ba), 10);
  report.boundary = [
    peak(cross, 0, 4 * r - 10, 4 * r + 10) - 4 * r,
    peak(cross, 1, 4 * r - 10, 4 * r + 10) - 4 * r,
  ];
  assert(report.boundary.join(',') === '-1,0', 'adjacent boundary');
  // Round-trip an actual WAV through the unmodified 44.1 kHz import decoder.
  // Track the peak because rate conversion can introduce pre-ringing.
  const input = pulse(2 * r, [
    [r / 2, 0],
    [(3 * r) / 2, 0],
  ]);
  const imp = await lab.storage.decode(new Blob([lab.encode.encodeAudioBufferToWav(input.buffer)]));
  const song = base();
  song.tracks = [track('file', 1, 1, 0.25)];
  const fa = new Map([['file', imp]]);
  const z1 = pcm(await reference(song, fa), 10),
    z2 = pcm(await out(song, fa), 10);
  const at = r * 1.25;
  report.decodedRate = imp.buffer.sampleRate;
  report.filePeaks = [z1, z2].map((z) => peak(z, 0, at - 60, at + lead + 60) - at);
  assert(report.filePeaks[0] - report.filePeaks[1] === lead, 'decode path');
  // Compare fade-in onsets with the same PCM threshold used for the original GUI fixture.
  const tones = new AudioBuffer({ numberOfChannels: 2, length: 4 * r, sampleRate: r });
  const waveform = tones.getChannelData(0);
  for (let n = 0; n < 4 * r; n++) {
    const t = (n % r) / r;
    waveform[n] =
      (4800 / 32767) *
      Math.sin(2 * Math.PI * [220, 330, 440, 660][Math.floor(n / r)] * t) *
      Math.max(0, Math.min(1, t / 0.015, (0.8 - t) / 0.03));
  }
  tones.copyToChannel(waveform, 1);
  const toneSong = base();
  toneSong.tracks = [track('tones', 0, 4)];
  const fixture = new Map([
    ['tones', await lab.storage.decode(new Blob([lab.encode.encodeAudioBufferToWav(tones)]))],
  ]);
  const beforeTones = pcm(await reference(toneSong, fixture), 10),
    afterTones = pcm(await out(toneSong, fixture), 10);
  report.fadeOnsets = [beforeTones, afterTones].map((x) =>
    [0, 1, 2, 3].map((i) => x.subarray(2 * i * r, 2 * (i + 1) * r).findIndex((v) => v !== 0) / 2),
  );
  assert(
    report.fadeOnsets[0].every((n, i) => n - report.fadeOnsets[1][i] === lead),
    'tone shift',
  );
  // Compare a deliberately simultaneous instrument-bus impulse and imported
  // audio pulse using the actual Synth. Subtract the idle bus signal first.
  async function probe(which, kit) {
    reset();
    const ctx = new OfflineAudioContext(2, r, r);
    const t = {
      id: 'k',
      name: 'k',
      inst: 'fm_rhodes',
      role: 'harmony',
      gain: 0.62,
      fx: { reverb: 0, delay: 0 },
    };
    const synth = new kit.synth.Synth(ctx, 120, { k: t });
    for (const side of which) {
      const src = ctx.createBufferSource();
      src.buffer = pulse(r, [
        [r / 2, 0, 0.13],
        [r / 2, 1, 0.13],
      ]).buffer;
      src.connect(side === 'a' ? synth.compressor : synth.trackBusses.get('k').input);
      src.start(0);
    }
    return (await ctx.startRendering()).getChannelData(0);
  }
  const idle = await probe('', lab);
  const maxima = async (which) => {
    const y = await probe(which, lab);
    let k = r / 2;
    for (let i = r / 2; i < r / 2 + 0.05 * r; i++)
      if (Math.abs(y[i] - idle[i]) > Math.abs(y[k] - idle[k])) k = i;
    return k - r / 2;
  };
  const importLag = await maxima('a'),
    busLag = await maxima('b');
  const both = await probe('ab', lab),
    oldBoth = await probe('ab', old);
  const peaks = [importLag, busLag].map((x) => {
    const at = r / 2 + x;
    return [both[at] - idle[at], oldBoth[at] - idle[at]];
  });
  assert(
    peaks.every((pair) => pair.every((v) => Math.abs(v) > 0.01)),
    'simultaneous pulse responses',
  );
  report.dualPeaks = [importLag, busLag];
  report.busResidual = busLag - importLag;
  assert(importLag === lead, 'direct master');
  // Slow tempo, a real final chord with sustained release at the exact song end.
  // Compare with an unchanged editor render lengthened using a silent timeline
  // extension only. Include the final compensated samples, not just overlap.
  const tailSong = base(),
    notes = instrument('organ'),
    clip = track('cue', 0, 6);
  tailSong.bpm = 40;
  tailSong.sections = [section('Last', 1)]; // Put the instrument first so that its seeded reverb matches the standalone control.
  tailSong.tracks = [notes, clip];
  tailSong.sections[0].parts[notes.id] = [60, 64, 67].map((midi) => ({ at: 2, len: 2, midi, v: 0.8 }));
  const ta = new Map([
    [
      'cue',
      pulse(6 * r, [
        [3 * r, 0, 0.5],
        [6 * r - 1, 1, 0.4],
      ]),
    ],
  ]);
  const padded = structuredClone(tailSong);
  padded.tracks.push({ ...track('extend', 0, 21), muted: true });
  const control = pcm(await reference(padded, ta), 23);
  const orig = pcm(await reference(tailSong, ta), 8);
  const normal = pcm(await out(tailSong, ta), 8);
  const longer = pcm(await out(tailSong, ta, 'wav', true, 16), 22);
  const stemSet = unzip(await out(tailSong, ta, 'zip', true, 16)).map((z) => pcm(z, 22));
  const referenceStem = pcm(await reference(padded, ta, notes.id), 23);
  assert(stemSet.length === 2, 'tail stem count');
  report.effectDiff = {
    original: diff(orig, control),
    overlap: diff(normal, orig, lead),
    fullTwo: diff(normal, control, lead),
    lastRecovered: diff(normal, control, lead, 8 * r - lead, 8 * r),
    fullSixteen: diff(longer, control, lead),
    instrumentStem: diff(stemSet[0], referenceStem, lead),
  };
  // Absolute PCM includes a small nonzero DC component on some instrument
  // buses. Measure AC variation independently to avoid mistaking it for echo.
  function range(x, start, end) {
    let lo = Infinity,
      hi = -Infinity;
    for (let i = start; i < end; i++) {
      lo = Math.min(lo, x[2 * i]);
      hi = Math.max(hi, x[2 * i]);
    }
    return [lo, hi];
  }
  report.leftTailRanges = [
    range(longer, 8 * r - lead, 8 * r),
    range(longer, 8 * r, 12 * r),
    range(longer, 21 * r, 22 * r),
  ];
  report.endControlRanges = [
    range(control, 21 * r + lead, 22 * r + lead),
    range(stemSet[0], 21 * r, 22 * r),
    range(referenceStem, 21 * r + lead, 22 * r + lead),
  ];
  report.peakToPeakLastSecond = report.leftTailRanges[2][1] - report.leftTailRanges[2][0];
  report.rawRepeat = diff(control, pcm(await reference(padded, ta), 23));
  report.sameWindow = diff(normal, longer);
  report.finalWindow = range(normal, 8 * r - lead, 8 * r);
  report.mixPeak = peak(normal, 0, 3 * r - 5, 3 * r + 25) - 3 * r;
  report.cueStemPeak = peak(stemSet[1], 0, 3 * r - 5, 3 * r + 25) - 3 * r;
  report.finalCue = peak(stemSet[1], 1, 6 * r - 5, 6 * r + 25) - 6 * r;
  assert(report.mixPeak === 0 && report.cueStemPeak === 0 && report.finalCue === -1, 'mixed timing');
  assert(report.leftTailRanges[1][1] - report.leftTailRanges[1][0] > 20, 'fixture must include late effects');
  assert(report.finalWindow[1] - report.finalWindow[0] > 10, 'rendered tail replaced by zeros');
  assert(report.filePeaks[1] === 0, 'trimmed file peak');
  return report;
}

const engines = process.argv.slice(2);
for (const name of engines.length ? engines : ['chromium', 'firefox', 'webkit']) {
  try {
    await isolated(name, async (page) => {
      for (const rate of [44100, 48000]) {
        try {
          const summary = await page.evaluate(evaluateRate, rate);
          console.log(JSON.stringify(summary));
        } catch (err) {
          console.error(name, rate, err.message.slice(0, 350));
          process.exitCode = 1;
        }
      }
    });
  } catch (err) {
    console.error(name, err.message.slice(0, 350));
    process.exitCode = 1;
  }
}
