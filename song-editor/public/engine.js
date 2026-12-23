import { Synth, createWorkerTicker, measureMasterFrames } from './synth.js';
import { audible, patches, plan, clamp, resolveVisual } from './song.js';
import { encodeAudioBufferToWav, createZipArchive } from './encode.js';
import { midi } from './midi.js';

export const tail = 2;
const channel = (t) => {
  const visual = resolveVisual(t);
  return {
    ...t,
    name: t.id,
    role: visual.role,
    visual,
    fx: { drumKit: '707', reverb: 0.15, delay: 0.05 },
  };
};
function graph(ctx, song, score, assets, live) {
  const tracks = Object.fromEntries(score.tracks.filter((t) => !t.audio).map((t) => [t.id, channel(t)]));
  const synth = new Synth(ctx, song.bpm, tracks);
  const capture =
    live && typeof ctx.createMediaStreamDestination === 'function' ? ctx.createMediaStreamDestination() : null;
  if (capture) synth.analyser.connect(capture);
  const meters = new Map(),
    audioGains = new Map();
  function schedule(e, at) {
    const id = e.track.id;
    if (e.note) {
      synth._triggerSynth(tracks[id], { midi: e.note.midi, velocity: e.note.v }, at, e.duration, song.bpm);
    } else {
      const buffer = assets.get(id)?.buffer;
      if (!buffer) throw Error('Missing audio for ' + e.track.name);
      const src = ctx.createBufferSource(),
        gain = ctx.createGain();
      src.buffer = buffer;
      gain.gain.value = live ? 0 : e.track.gain;
      src.connect(gain);
      audioGains.set(id, gain);
      if (live) {
        const meter = ctx.createAnalyser();
        meter.fftSize = 1024;
        meter.smoothingTimeConstant = 0.55;
        gain.connect(meter);
        meter.connect(synth.compressor);
        meters.set(id, {
          meter,
          last: 0,
          prevRms: 0,
          values: new Float32Array(1024),
          freq: new Uint8Array(meter.frequencyBinCount),
          visual: resolveVisual(e.track),
        });
      } else gain.connect(synth.compressor);
      src.start(at, e.offset, e.duration);
    }
  }
  return { synth, capture, meters, audioGains, tracks, schedule };
}

export class Transport {
  constructor(onHit, onEnd) {
    this.onHit = onHit;
    this.onEnd = onEnd;
    this.position = 0;
  }
  get playing() {
    return !!this.ctx;
  }
  get audioStream() {
    return this.graph?.capture?.stream || null;
  }
  get clock() {
    return this.ctx ? this.graph.synth.visualClock() : 0;
  }
  get current() {
    return this.ctx ? clamp(this.position + Math.max(0, this.clock - this.zero), 0, this.end) : this.position;
  }
  async play(song, assets) {
    if (this.ctx) return;
    const score = plan(song);
    if (this.position >= score.duration - 0.001) this.position = 0;
    // Schedule all tracks in live mode to allow mixer changes without restarting the song.
    const all = plan(
      {
        ...song,
        tracks: song.tracks.map((t) => ({ ...t, muted: false, solo: false, gain: t.gain || 0.001 })),
      },
      this.position,
    );
    const ctx = new AudioContext();
    try {
      await ctx.resume();
      this.graph = graph(ctx, song, all, assets, true);
      this.end = score.duration;
      this.ctx = ctx;
      this.zero = ctx.currentTime + 0.075;
      this.visuals = [];
      this.mix(song);
      let cursor = 0;
      const tick = () => {
        if (this.ctx !== ctx) return;
        const now = ctx.currentTime;
        if (now > this.zero + this.end - this.position + tail) {
          this.pause();
          this.position = this.end;
          this.onEnd();
          return;
        }
        while (cursor < all.events.length && this.zero + all.events[cursor].time <= now + 0.24) {
          const e = all.events[cursor++],
            at = this.zero + e.time;
          if (at < now - 0.04 && e.note) continue;
          if (!e.note && at < now) {
            const skip = now - at;
            if (skip >= e.duration) continue;
            this.graph.schedule({ ...e, offset: e.offset + skip, duration: e.duration - skip }, now);
          } else this.graph.schedule(e, at);
          if (e.note)
            this.visuals.push({
              track: this.graph.tracks[e.track.id],
              at,
              note: { midi: e.note.midi, velocity: e.note.v },
              duration: e.duration,
            });
          else this.mix(song);
        }
      };
      tick();
      this.timer = createWorkerTicker(25, tick);
    } catch (err) {
      this.ctx = null;
      await ctx.close();
      throw err;
    }
  }
  mix(song) {
    if (!this.ctx) return;
    const { tracks, audioGains, synth } = this.graph;
    this.active = new Set(audible(song).map((t) => t.id));
    for (const t of song.tracks) {
      const gain = this.active.has(t.id) ? t.gain : 0;
      const visual = resolveVisual(t);
      if (t.audio) {
        const node = audioGains.get(t.id);
        if (node) node.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.008);
        const m = this.graph.meters.get(t.id);
        if (m) m.visual = visual;
      } else {
        tracks[t.id].gain = gain;
        tracks[t.id].role = visual.role;
        tracks[t.id].visual = visual;
        synth._updateTrackBusParams(synth.trackBusses.get(t.id), tracks[t.id]);
      }
    }
  }
  previewVisual(id, visual) {
    if (!this.ctx) return;
    const m = this.graph.meters.get(id);
    if (m) m.visual = visual;
    const tr = this.graph.tracks[id];
    if (tr) {
      tr.role = visual.role;
      tr.visual = visual;
    }
  }
  sample() {
    if (!this.ctx) return { rms: 0 };
    const now = this.clock;
    while (this.visuals.length && this.visuals[0].at <= now) {
      const e = this.visuals.shift();
      if (this.active.has(e.track.id) && now - e.at < 0.24) this.onHit(e);
    }
    for (const [id, m] of this.graph.meters) {
      const v = m.visual;
      if (!this.active.has(id) || v.shape === 'off') continue;
      const rate = v.rate ?? 0.14;
      if (now - m.last < rate) continue;
      m.meter.getFloatTimeDomainData(m.values);
      let sum = 0;
      for (const s of m.values) sum += s * s;
      const rms = Math.sqrt(sum / m.values.length);
      const flux = Math.max(0, rms - m.prevRms);
      m.prevRms = m.prevRms * 0.65 + rms * 0.35;
      const sens = v.sensitivity ?? 1;
      const react = v.react || 'spectral';
      const triggered =
        react === 'transient'
          ? (flux > 0.006 / sens && rms > 0.009 / sens) || rms > 0.095 / sens
          : rms > 0.008 / sens;
      if (!triggered) continue;
      m.meter.getByteFrequencyData(m.freq);
      let low = 0,
        high = 0,
        wSum = 0,
        wNum = 0;
      for (let i = 1; i < 200; i++) {
        const mag = m.freq[i];
        if (i <= 7) low += mag;
        else if (i >= 48) high += mag;
        wSum += mag;
        wNum += mag * i;
      }
      const centroid = wSum > 0 ? clamp(Math.log2(1 + wNum / wSum) / Math.log2(201), 0, 1) : 0.45;
      let midi;
      if (v.role === 'drums' && v.shape === 'auto' && low / 7 > (high / 152) * 1.8 && low > 260) {
        midi = 36;
      } else if (react === 'pulse') {
        midi = 64;
      } else {
        midi = Math.round(44 + centroid * 40);
      }
      m.last = now;
      this.onHit({
        track: { id, role: v.role, visual: v },
        at: now,
        note: { midi, velocity: clamp(rms * 6 * sens, 0.15, 1) },
        duration: clamp(rate * 1.7, 0.18, 0.65),
      });
    }
    return this.graph.synth.getAudioMetrics();
  }
  pause() {
    if (!this.ctx) return;
    this.position = this.current;
    this.timer?.stop();
    this.graph.synth.analyser.disconnect();
    this.ctx.close();
    this.ctx = null;
    this.graph = null;
    this.visuals = [];
  }
  seek(s) {
    this.pause();
    this.position = s;
  }
}

function frameCount(duration, rate, tailSeconds) {
  if (![44100, 48000].includes(rate) || ![tail, 16].includes(tailSeconds))
    throw Error('Unsupported export rate or tail.');
  const frames = Math.ceil((duration + tailSeconds) * rate);
  if (frames > 60 * 20 * rate)
    throw Error('WAV rendering is limited to 20 minutes including the effects tail.');
  return frames;
}

// Keep the original score and automation clock, including all events at frame 0.
// Render past the requested end BEFORE cropping. The encoder can read the
// window directly, avoiding an extra full-size AudioBuffer for large projects.
async function renderPadded(song, assets, only, rate, frames, lead) {
  const score = plan(song, 0, only);
  const ctx = new OfflineAudioContext(2, frames + lead, rate);
  if (ctx.sampleRate !== rate) throw Error('Browser did not honor the requested sample rate.');
  const mix = graph(ctx, song, score, assets, false);
  if (lead) {
    // Some engines stop processing the compressor as soon as the final clip
    // disconnects. Explicit zero samples keep delayed frames flowing. A
    // never-written buffer may itself be optimized away in Firefox.
    const zeros = ctx.createBuffer(2, 128, rate);
    for (let c = 0; c < 2; c++) zeros.getChannelData(c).fill(0);
    const flush = ctx.createBufferSource();
    flush.buffer = zeros;
    flush.loop = true;
    flush.connect(mix.synth.compressor);
    flush.start();
  }
  // Feed a single continuous offline graph in windows. Pre-scheduling thousands of
  // oscillators at t=0 makes the renderer visit every future voice on every quantum.
  let cursor = 0,
    rendering;
  // Some offline implementations (e.g. Firefox) cannot suspend/resume.
  const chunk = typeof ctx.suspend === 'function' && typeof ctx.resume === 'function' ? 4 : Infinity;
  for (let start = 0; start < score.duration; start += chunk) {
    const end = start + chunk;
    while (cursor < score.events.length && score.events[cursor].time < end) {
      const event = score.events[cursor++];
      mix.schedule(event, event.time);
    }
    const boundary = cursor < score.events.length ? ctx.suspend(end - 0.02) : null;
    if (!rendering) rendering = ctx.startRendering();
    else await ctx.resume();
    if (!boundary) break;
    await boundary;
  }
  return rendering;
}
export async function render(song, assets, only = null, rate = 44100, options = {}) {
  const frames = frameCount(plan(song).duration, rate, options.tailSeconds ?? tail);
  const lead = options.compensate === false ? 0 : await measureMasterFrames(rate);
  const buffer = await renderPadded(song, assets, only, rate, frames, lead);
  if (!lead) return buffer;
  const result = new AudioBuffer({ numberOfChannels: 2, length: frames, sampleRate: rate });
  for (let c = 0; c < 2; c++) result.copyToChannel(buffer.getChannelData(c).subarray(lead), c);
  return result;
}
export const safeName = (name) => name.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 80) || 'Song';
export async function output(song, assets, kind, progress = () => {}, options = {}) {
  const score = plan(song);
  if (!score.events.length) throw Error('No audible clips. Check mute and solo.');
  if (kind === 'mid') {
    if (!score.events.some((e) => e.note)) throw Error('MIDI needs an audible instrument part.');
    return new Blob([midi(song)], { type: 'audio/midi' });
  }
  const { rate = 44100, tailSeconds = tail, compensate = true } = options;
  const frames = frameCount(score.duration, rate, tailSeconds);
  const lead = compensate ? await measureMasterFrames(rate) : 0;
  const wav = async (id) =>
    encodeAudioBufferToWav(await renderPadded(song, assets, id, rate, frames, lead), lead);
  if (kind === 'wav') return new Blob([await wav(null)], { type: 'audio/wav' });
  const files = [],
    ids = new Set(score.events.map((e) => e.track.id));
  if (frames * ids.size * 4 > 768 * 1024 * 1024)
    throw Error('Stem set exceeds 768 MiB. Solo fewer tracks and export in groups.');
  for (const t of score.tracks.filter((t) => ids.has(t.id))) {
    progress('Rendering ' + t.name + ' (' + (files.length + 1) + ' of ' + ids.size + ')');
    files.push({
      name: String(files.length + 1).padStart(2, '0') + '-' + safeName(t.name) + '.wav',
      data: await wav(t.id),
    });
  }
  return createZipArchive(files);
}
