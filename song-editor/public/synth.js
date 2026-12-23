// Adapted from Soundflight. Only the Web Audio graph, patches and clock helpers are used.
function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function makeSoftClipCurve(amount = 0.25) {
  const n = 512;
  const curve = new Float32Array(n);
  const k = Math.max(0.01, amount * 22);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

export function createWorkerTicker(intervalMs, onTick) {
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    try {
      const code = `
        let timer = null;
        self.onmessage = (e) => {
          if (e.data === 'stop') {
            if (timer) clearInterval(timer);
            timer = null;
          } else if (e.data && e.data.cmd === 'start') {
            if (timer) clearInterval(timer);
            timer = setInterval(() => self.postMessage('tick'), e.data.interval || 25);
          }
        };
      `;
      const blob = new Blob([code], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      let fallbackId = null;
      let stopped = false;
      let ticked = false;
      const startFallback = () => {
        if (stopped || fallbackId !== null) return;
        try {
          worker.terminate();
          URL.revokeObjectURL(url);
        } catch {}
        fallbackId = setInterval(onTick, intervalMs);
      };
      worker.onmessage = () => {
        ticked = true;
        if (!stopped) onTick();
      };
      worker.onerror = () => startFallback();
      worker.postMessage({ cmd: 'start', interval: intervalMs });
      const watchdog = setTimeout(() => {
        if (!ticked) startFallback();
      }, Math.max(250, intervalMs * 6));
      return {
        kind: 'worker',
        stop() {
          stopped = true;
          clearTimeout(watchdog);
          if (fallbackId !== null) clearInterval(fallbackId);
          try {
            worker.postMessage('stop');
            worker.terminate();
            URL.revokeObjectURL(url);
          } catch {}
        },
      };
    } catch {}
  }

  const id = setInterval(onTick, intervalMs);
  return {
    kind: 'interval',
    stop() {
      clearInterval(id);
    },
  };
}

function masterProcessors(ctx) {
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 18;
  compressor.ratio.value = 4.5;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.14;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 2;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.06;

  compressor.connect(limiter);
  return { compressor, limiter };
}

// Isolate processor latency from clip silence, fades, sample conversion and patch attack.
// Reject an ambiguous response rather than guessing a browser-specific shift.
export async function measureMasterFrames(rate) {
  const gap = Math.ceil(rate * 0.12);
  const ctx = new OfflineAudioContext(2, 2 * gap, rate);
  const { compressor, limiter } = masterProcessors(ctx);
  const pulse = ctx.createBufferSource();
  const input = ctx.createBuffer(2, 2 * gap, rate);
  for (let c = 0; c < 2; c++) {
    const data = input.getChannelData(c);
    data[0] = 0.125;
    data[gap] = -0.0625;
  }
  pulse.buffer = input;
  pulse.connect(compressor);
  limiter.connect(ctx.destination);
  pulse.start();
  const buffer = await ctx.startRendering();
  let lag;
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    // Firefox produces small decaying samples after each impulse.
    // Require an unambiguous, dominant peak at the same offset in both windows.
    for (const start of [0, gap]) {
      const block = data.subarray(start, start + gap);
      let peak = 0;
      for (let i = 0; i < gap; i++) {
        if (!Number.isFinite(block[i])) throw Error('Invalid master calibration.');
        if (Math.abs(block[i]) > Math.abs(block[peak])) peak = i;
      }
      const amplitude = Math.abs(block[peak]);
      if (
        amplitude < 1e-5 ||
        (start ? block[peak] >= 0 : block[peak] <= 0) ||
        block.some((v, i) => i !== peak && Math.abs(v) > amplitude * 0.01) ||
        (lag !== undefined && lag !== peak)
      )
        throw Error('Unstable master delay. Select Leave unchanged to export without compensation.');
      lag = peak;
    }
  }
  return lag;
}

export class Synth {
  constructor(ctx, bpm, tracks) {
    this.ctx = ctx;
    this.state = { bpm, tracks, playing: true };
    this.trackBusses = new Map();
    this.customDrumSamples = new Map();
    this.activeVoices = [];
    this.maxPolyphony = 64;
    this.maxTrackVoices = 24;
    this.startTime = 0;
    this._setupMasterGraph(ctx);
    this._syncDelayTempo();
    this._syncAllTrackBusses();
  }
  _setupMasterGraph(ctx) {
    // Master glue compressor -> soft ceiling limiter -> masterGain -> analyser -> destination
    ({ compressor: this.compressor, limiter: this.limiter } = masterProcessors(ctx));
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.84;
    this.ducking = false;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.78;
    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Uint8Array(this.analyser.frequencyBinCount);

    this.limiter.connect(this.masterGain);
    this.transportGain = ctx.createGain();
    this.transportGain.gain.value = this.state?.playing === false && !ctx.startRendering ? 0 : 1;
    this.masterGain.connect(this.transportGain);
    this.transportGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    // Lush plate-style reverb send
    const convolver = ctx.createConvolver();
    convolver.buffer = this._createReverbImpulse(ctx, 2.2, 2.5);
    const reverbHp = ctx.createBiquadFilter();
    reverbHp.type = 'highpass';
    reverbHp.frequency.value = 220;
    const reverbReturn = ctx.createGain();
    reverbReturn.gain.value = 0.44;
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 1.0;
    this.reverbSend.connect(reverbHp);
    reverbHp.connect(convolver);
    convolver.connect(reverbReturn);
    reverbReturn.connect(this.compressor);

    // Tempo-synced dotted-8th stereo-ish delay send
    this.delaySend = ctx.createGain();
    this.delaySend.gain.value = 1.0;
    this.delayNode = ctx.createDelay(2.0);
    this.delayNode.delayTime.value = 0.37;
    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 3600;
    const delayFeedback = ctx.createGain();
    delayFeedback.gain.value = 0.38;
    const delayReturn = ctx.createGain();
    delayReturn.gain.value = 0.35;

    this.delaySend.connect(this.delayNode);
    this.delayNode.connect(delayFilter);
    delayFilter.connect(delayFeedback);
    delayFeedback.connect(this.delayNode);
    delayFilter.connect(delayReturn);
    delayReturn.connect(this.compressor);

    this.noiseBuffer = this._createNoiseBuffer(ctx);
  }

  _syncDelayTempo() {
    if (this.delayNode && this.ctx && this.state?.bpm) {
      const dottedEighth = (60 / this.state.bpm) * 0.75;
      this.delayNode.delayTime.setTargetAtTime(dottedEighth, this.ctx.currentTime, 0.05);
    }
  }

  _getOrCreateTrackBus(track) {
    if (!this.ctx || typeof this.ctx.createGain !== 'function') return null;
    const key = track.name || 'default';
    let bus = this.trackBusses.get(key);
    if (!bus) {
      const ctx = this.ctx;
      const input = ctx.createGain();
      const isVocal = track.role === 'vocals' || key === 'vocals';

      // Optional Vocal HPF + Vocal Compressor + De-esser (#10)
      let headOut = input;
      let vocalComp = null;
      if (isVocal) {
        const hpf = ctx.createBiquadFilter();
        hpf.type = 'highpass';
        hpf.frequency.value = 85;
        vocalComp = ctx.createDynamicsCompressor();
        vocalComp.threshold.value = -18;
        vocalComp.ratio.value = 3.5;
        vocalComp.attack.value = 0.008;
        vocalComp.release.value = 0.12;
        const deEss = ctx.createBiquadFilter();
        deEss.type = 'peaking';
        deEss.frequency.value = 6500;
        deEss.Q.value = 4.0;
        deEss.gain.value = -3.5;
        input.connect(hpf);
        hpf.connect(vocalComp);
        vocalComp.connect(deEss);
        headOut = deEss;
      }

      // 3-band EQ (#9)
      const eqLow = ctx.createBiquadFilter();
      eqLow.type = 'lowshelf';
      eqLow.frequency.value = 180;
      const eqMid = ctx.createBiquadFilter();
      eqMid.type = 'peaking';
      eqMid.frequency.value = isVocal ? 3200 : 1000;
      eqMid.Q.value = 1.1;
      const eqHigh = ctx.createBiquadFilter();
      eqHigh.type = 'highshelf';
      eqHigh.frequency.value = 5500;

      // Soft-clip saturation (#9)
      const shaper = ctx.createWaveShaper();
      shaper.oversample = '2x';
      shaper.curve = makeSoftClipCurve(0.08);

      // Subtle stereo chorus branch (#9)
      const chorusDelay = ctx.createDelay(0.06);
      chorusDelay.delayTime.value = 0.016;
      const chorusLfo = ctx.createOscillator();
      chorusLfo.type = 'sine';
      chorusLfo.frequency.value = 0.65;
      const chorusDepth = ctx.createGain();
      chorusDepth.gain.value = 0.003;
      const chorusWet = ctx.createGain();
      // Opposite polarity on the delayed branch adds width and cancels in mono.
      const width = ctx.createGain();
      width.gain.value = 0;
      const invert = ctx.createGain();
      invert.gain.value = -1;
      const stereo = ctx.createChannelMerger(2);
      chorusDelay.connect(width);
      width.connect(stereo, 0, 0);
      width.connect(invert);
      invert.connect(stereo, 0, 1);
      chorusWet.gain.value = 0.0;
      chorusLfo.connect(chorusDepth);
      chorusDepth.connect(chorusDelay.delayTime);
      chorusLfo.start();

      // Sidechain ducking stage (#9)
      const sidechainGain = ctx.createGain();
      sidechainGain.gain.value = 1.0;

      // Track fader + panner
      const gainNode = ctx.createGain();
      gainNode.gain.value = track.gain ?? 0.75;
      const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

      // Persistent FX sends
      const revSend = ctx.createGain();
      const delSend = ctx.createGain();
      // The first attack should not leak into either effect at unity gain.
      revSend.gain.value = (track.fx?.reverb ?? 0.2) * 0.75;
      delSend.gain.value = (track.fx?.delay ?? 0.1) * 0.6;
      input.gain.value = Math.max(0, Math.min(1, track.fx?.trim ?? 1));

      headOut.connect(eqLow);
      eqLow.connect(eqMid);
      eqMid.connect(eqHigh);
      eqHigh.connect(shaper);

      shaper.connect(sidechainGain);
      shaper.connect(chorusDelay);
      chorusDelay.connect(chorusWet);
      chorusWet.connect(sidechainGain);
      stereo.connect(sidechainGain);

      sidechainGain.connect(gainNode);
      if (panner) {
        gainNode.connect(panner);
        panner.connect(this.compressor);
      } else {
        gainNode.connect(this.compressor);
      }

      gainNode.connect(revSend);
      revSend.connect(this.reverbSend);
      gainNode.connect(delSend);
      delSend.connect(this.delaySend);

      bus = {
        input,
        eqLow,
        eqMid,
        eqHigh,
        shaper,
        chorusWet,
        width,
        sidechainGain,
        gainNode,
        panner,
        revSend,
        delSend,
        lastDrive: 0.08,
        role: track.role || 'harmony',
      };
      this.trackBusses.set(key, bus);
    }

    this._updateTrackBusParams(bus, track);
    return bus;
  }

  _updateTrackBusParams(bus, track) {
    if (!this.ctx || !bus || !track) return;
    const now = this.ctx.currentTime;
    const fx = track.fx || {};
    const anySolo = Object.values(this.state?.tracks || {}).some((t) => t.solo);
    const silenced = Boolean(track.muted) || (anySolo && !track.solo);
    const targetGain = silenced ? 0 : Math.max(0, Math.min(1.25, track.gain ?? 0.75));

    bus.role = track.role || bus.role;
    bus.input.gain.setTargetAtTime(Math.max(0, Math.min(1, fx.trim ?? 1)), now, 0.015);
    bus.width.gain.setTargetAtTime(Math.max(0, Math.min(0.6, fx.width ?? 0)), now, 0.02);
    bus.gainNode.gain.setTargetAtTime(targetGain, now, 0.015);
    if (bus.panner) {
      bus.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, track.pan ?? 0)), now, 0.02);
    }
    bus.eqLow.gain.setTargetAtTime(Math.max(-12, Math.min(12, Number(fx.eqLow) || 0)), now, 0.02);
    bus.eqMid.gain.setTargetAtTime(Math.max(-12, Math.min(12, Number(fx.eqMid) || 0)), now, 0.02);
    bus.eqHigh.gain.setTargetAtTime(Math.max(-12, Math.min(12, Number(fx.eqHigh) || 0)), now, 0.02);
    bus.chorusWet.gain.setTargetAtTime(
      Math.max(0, Math.min(0.65, (Number(fx.chorus) || 0) * 0.55)),
      now,
      0.03,
    );
    bus.revSend.gain.setTargetAtTime(Math.max(0, Math.min(1, (fx.reverb ?? 0.2) * 0.75)), now, 0.02);
    bus.delSend.gain.setTargetAtTime(Math.max(0, Math.min(1, (fx.delay ?? 0.1) * 0.6)), now, 0.02);

    const drive = Math.max(0, Math.min(1, Number(fx.drive) || 0.06));
    if (Math.abs(drive - bus.lastDrive) > 0.03) {
      bus.shaper.curve = makeSoftClipCurve(drive);
      bus.lastDrive = drive;
    }
  }

  _syncAllTrackBusses() {
    if (!this.ctx || !this.state?.tracks) return;
    for (const track of Object.values(this.state.tracks)) {
      this._getOrCreateTrackBus(track);
    }
  }

  // Kick-triggered sidechain ducking on pads, chords, bass, arp, vocals (#9)
  _triggerSidechainDuck(time, bpm) {
    if (!this.ctx || !this.state?.tracks) return;
    const releaseSec = Math.min(0.32, (60 / Math.max(50, bpm)) * 0.42);
    for (const [name, track] of Object.entries(this.state.tracks)) {
      if (track.role === 'drums' || track.inst === 'disco_drums') continue;
      const depth = Math.max(0, Math.min(0.92, Number(track.fx?.sidechain) || 0));
      if (depth < 0.03) continue;
      const bus = this.trackBusses.get(name);
      if (!bus) continue;
      const duckFloor = Math.max(0.08, 1 - depth);
      const param = bus.sidechainGain.gain;
      param.cancelScheduledValues(time);
      param.setValueAtTime(1.0, time);
      param.linearRampToValueAtTime(duckFloor, time + 0.008);
      param.exponentialRampToValueAtTime(1.0, time + releaseSec);
    }
  }

  // Voice pooling / stealing (#5)
  _registerVoice(trackName, stopAt, outGain, stopCallbacks) {
    // OfflineAudioContext schedules the entire song while currentTime is zero.
    // Each source already has a stop time. Only live playback needs voice stealing.
    if (typeof this.ctx?.startRendering === 'function') return;
    const now = this.ctx?.currentTime || 0;
    this.activeVoices = this.activeVoices.filter((v) => v.stopAt > now);

    const stealOldest = (filterFn) => {
      const idx = this.activeVoices.findIndex(filterFn);
      if (idx < 0) return;
      const [victim] = this.activeVoices.splice(idx, 1);
      try {
        victim.outGain.gain.cancelScheduledValues(now);
        victim.outGain.gain.setTargetAtTime(0.0001, now, 0.004);
        for (const fn of victim.stopCallbacks) fn(now + 0.015);
      } catch {}
    };

    const trackCount = this.activeVoices.filter((v) => v.trackName === trackName).length;
    if (trackCount >= this.maxTrackVoices) {
      stealOldest((v) => v.trackName === trackName);
    }
    if (this.activeVoices.length >= this.maxPolyphony) {
      stealOldest(() => true);
    }

    this.activeVoices.push({ trackName, stopAt, outGain, stopCallbacks });
  }

  visualClock() {
    if (!this.ctx) return 0;
    const stamp = this.ctx.getOutputTimestamp?.();
    return stamp?.contextTime > 0
      ? stamp.contextTime
      : Math.max(0, this.ctx.currentTime - (this.ctx.outputLatency || 0));
  }

  _triggerSynth(track, note, time, durSec, bpm = 122) {
    const inst = track.inst || 'disco_piano';
    const fx = track.fx || {};
    const freq = note.hz || midiToHz(note.midi || 60);
    const vel = Math.max(0.08, Math.min(1.0, note.velocity ?? 0.8));
    const bus = this._getOrCreateTrackBus(track);
    if (!bus) return;

    if (inst === 'disco_drums' || track.role === 'drums') {
      if (note.midi === 36) {
        this._triggerSidechainDuck(time, bpm);
      }
      this._triggerDrum(note.midi, time, vel, track, bus);
      return;
    }

    const out = this.ctx.createGain();
    out.gain.setValueAtTime(0.0001, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(fx.filterCutoff || 3600, time);
    filter.Q.setValueAtTime(fx.resonance || 1.8, time);
    filter.connect(out);
    out.connect(bus.input);

    const attack = fx.attack ?? 0.012;
    const release = fx.release ?? 0.22;
    const stopAt = time + durSec + release + 0.08;
    const stopCallbacks = [];

    const addOsc = (osc, end = stopAt) => {
      osc.start(time);
      osc.stop(end);
      stopCallbacks.push((t) => {
        try {
          osc.stop(t);
        } catch {}
      });
    };

    if (inst === 'organ') {
      const harmonics = [
        { mult: 0.5, amp: 0.22 },
        { mult: 1.0, amp: 0.42 },
        { mult: 2.0, amp: 0.28 },
        { mult: 3.0, amp: 0.14 },
        { mult: 4.0, amp: 0.09 },
      ];
      harmonics.forEach((h, i) => {
        const osc = this.ctx.createOscillator();
        osc.type = i === 1 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq * h.mult, time);
        osc.detune.setValueAtTime((i % 2 === 0 ? 1 : -1) * (fx.chorus ? fx.chorus * 12 : 5), time);
        const g = this.ctx.createGain();
        g.gain.value = h.amp * vel * 0.45;
        osc.connect(g);
        g.connect(filter);
        addOsc(osc);
      });
      out.gain.linearRampToValueAtTime(0.9, time + 0.012);
      out.gain.setValueAtTime(0.82, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release);
    } else if (inst === 'fm_rhodes') {
      // Upgraded 2-operator bell-tine FM Rhodes EP (#9)
      const carrier = this.ctx.createOscillator();
      const mod = this.ctx.createOscillator();
      const modGain = this.ctx.createGain();
      carrier.type = 'sine';
      mod.type = 'sine';
      carrier.frequency.setValueAtTime(freq, time);
      mod.frequency.setValueAtTime(freq * 14.0, time); // glassy tine harmonic
      modGain.gain.setValueAtTime(freq * 1.15 * vel, time);
      modGain.gain.exponentialRampToValueAtTime(8, time + 0.11);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const warmBody = this.ctx.createOscillator();
      warmBody.type = 'triangle';
      warmBody.frequency.setValueAtTime(freq, time);
      const cg = this.ctx.createGain();
      const wg = this.ctx.createGain();
      cg.gain.value = 0.42 * vel;
      wg.gain.value = 0.2 * vel;
      carrier.connect(cg);
      warmBody.connect(wg);
      cg.connect(filter);
      wg.connect(filter);

      filter.frequency.setValueAtTime(fx.filterCutoff || 4600, time);
      out.gain.linearRampToValueAtTime(0.95, time + 0.005);
      out.gain.exponentialRampToValueAtTime(0.38, time + Math.min(0.45, durSec));
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release + 0.12);
      addOsc(carrier, stopAt + 0.12);
      addOsc(mod, stopAt + 0.12);
      addOsc(warmBody, stopAt + 0.12);
    } else if (inst === 'disco_strings') {
      // Brassy/lush multi-saw detuned disco string ensemble (#9)
      [-14, -5, 5, 14].forEach((det) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time);
        osc.detune.setValueAtTime(det, time);
        const g = this.ctx.createGain();
        g.gain.value = 0.12 * vel;
        osc.connect(g);
        g.connect(filter);
        addOsc(osc, stopAt + 0.18);
      });
      filter.frequency.setValueAtTime(Math.min(7200, (fx.filterCutoff || 4400) * 1.25), time);
      out.gain.linearRampToValueAtTime(0.86, time + Math.min(0.075, durSec * 0.35));
      out.gain.setValueAtTime(0.78, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release + 0.15);
    } else if (inst === 'juno_pad') {
      // Roland Juno-style sub-oscillator + detuned saw chorus pad (#9)
      const sub = this.ctx.createOscillator();
      sub.type = 'square';
      sub.frequency.setValueAtTime(freq * 0.5, time);
      const sg = this.ctx.createGain();
      sg.gain.value = 0.14 * vel;
      sub.connect(sg);
      sg.connect(filter);
      addOsc(sub, stopAt + 0.3);

      [-9, 0, 9].forEach((det) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time);
        osc.detune.setValueAtTime(det, time);
        const g = this.ctx.createGain();
        g.gain.value = 0.15 * vel;
        osc.connect(g);
        g.connect(filter);
        addOsc(osc, stopAt + 0.3);
      });
      filter.frequency.setValueAtTime(fx.filterCutoff || 2400, time);
      out.gain.linearRampToValueAtTime(0.84, time + Math.min(0.18, durSec * 0.35));
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.42);
    } else if (inst === 'slap_bass') {
      // Punchy slap/octave thumb+pop bass (#9)
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(freq * 2, time);
      const g1 = this.ctx.createGain();
      const g2 = this.ctx.createGain();
      g1.gain.value = 0.62 * vel;
      g2.gain.value = 0.28 * vel;
      osc1.connect(g1);
      osc2.connect(g2);
      g1.connect(filter);
      g2.connect(filter);

      const cutoff = fx.filterCutoff || 2400;
      filter.Q.setValueAtTime(4.8, time);
      filter.frequency.setValueAtTime(cutoff * 2.8, time);
      filter.frequency.exponentialRampToValueAtTime(Math.max(220, cutoff * 0.35), time + 0.09);

      out.gain.linearRampToValueAtTime(1.0, time + 0.004);
      out.gain.exponentialRampToValueAtTime(0.28, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.09);
      addOsc(osc1);
      addOsc(osc2);
    } else if (inst === 'disco_bass' || inst === 'synth_bass' || inst === 'acid_bass') {
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = inst === 'acid_bass' ? 'square' : 'sine';
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(inst === 'disco_bass' ? freq * 0.5 : freq, time);

      const g1 = this.ctx.createGain();
      const g2 = this.ctx.createGain();
      g1.gain.value = 0.55 * vel;
      g2.gain.value = 0.52 * vel;
      osc1.connect(g1);
      osc2.connect(g2);
      g1.connect(filter);
      g2.connect(filter);

      const cutoff = fx.filterCutoff || 1400;
      filter.Q.setValueAtTime(inst === 'acid_bass' ? 9.5 : 4.2, time);
      filter.frequency.setValueAtTime(cutoff * 2.4, time);
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(180, cutoff * 0.55),
        time + Math.min(0.22, durSec),
      );

      out.gain.linearRampToValueAtTime(0.95, time + 0.008);
      out.gain.exponentialRampToValueAtTime(0.32, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.12);
      addOsc(osc1);
      addOsc(osc2);
    } else if (inst === 'sparkle_arp') {
      const carrier = this.ctx.createOscillator();
      const mod = this.ctx.createOscillator();
      const modGain = this.ctx.createGain();
      carrier.type = 'triangle';
      mod.type = 'sine';
      carrier.frequency.setValueAtTime(freq, time);
      mod.frequency.setValueAtTime(freq * 3.0, time);
      modGain.gain.setValueAtTime(freq * 1.4, time);
      modGain.gain.exponentialRampToValueAtTime(20, time + durSec);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const shimmer = this.ctx.createOscillator();
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(freq * 2.0, time);
      const shimGain = this.ctx.createGain();
      shimGain.gain.value = 0.25 * vel;
      const carGain = this.ctx.createGain();
      carGain.gain.value = 0.42 * vel;

      carrier.connect(carGain);
      shimmer.connect(shimGain);
      carGain.connect(filter);
      shimGain.connect(filter);

      filter.frequency.setValueAtTime(fx.filterCutoff || 8200, time);
      out.gain.linearRampToValueAtTime(0.85, time + 0.005);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.28);
      addOsc(carrier, stopAt + 0.15);
      addOsc(mod, stopAt + 0.15);
      addOsc(shimmer, stopAt + 0.15);
    } else if (inst === 'lead_synth') {
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(freq, time);
      osc1.detune.setValueAtTime(-7, time);
      osc2.detune.setValueAtTime(7, time);
      lfo.frequency.setValueAtTime(5.4, time);
      lfoGain.gain.setValueAtTime(7, time);
      lfo.connect(lfoGain);
      lfoGain.connect(osc1.detune);
      lfoGain.connect(osc2.detune);

      const mix = this.ctx.createGain();
      mix.gain.value = 0.36 * vel;
      osc1.connect(mix);
      osc2.connect(mix);
      mix.connect(filter);

      filter.frequency.setValueAtTime(Math.min(9000, (fx.filterCutoff || 5500) * 1.4), time);
      filter.frequency.exponentialRampToValueAtTime(fx.filterCutoff || 3400, time + 0.18);

      out.gain.linearRampToValueAtTime(0.9, time + attack);
      out.gain.setValueAtTime(0.75, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release);
      addOsc(osc1);
      addOsc(osc2);
      addOsc(lfo);
    } else if (inst === 'warm_pad') {
      [-10, 0, 10].forEach((det) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time);
        osc.detune.setValueAtTime(det, time);
        const g = this.ctx.createGain();
        g.gain.value = 0.14 * vel;
        osc.connect(g);
        g.connect(filter);
        addOsc(osc, stopAt + 0.3);
      });
      filter.frequency.setValueAtTime(fx.filterCutoff || 2200, time);
      out.gain.linearRampToValueAtTime(0.8, time + Math.min(0.25, durSec * 0.4));
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.45);
    } else {
      // disco_piano / electric_piano
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      osc1.type = inst === 'electric_piano' ? 'sine' : 'triangle';
      osc2.type = 'sawtooth';
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(freq * 2, time);
      osc2.detune.setValueAtTime(4, time);
      const g1 = this.ctx.createGain();
      const g2 = this.ctx.createGain();
      g1.gain.value = 0.34 * vel;
      g2.gain.value = (inst === 'electric_piano' ? 0.08 : 0.15) * vel;
      osc1.connect(g1);
      osc2.connect(g2);
      g1.connect(filter);
      g2.connect(filter);

      filter.frequency.setValueAtTime(fx.filterCutoff || 4800, time);
      filter.frequency.exponentialRampToValueAtTime(1400, time + Math.min(0.35, durSec));

      out.gain.linearRampToValueAtTime(0.92, time + 0.006);
      out.gain.exponentialRampToValueAtTime(0.35, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release);
      addOsc(osc1);
      addOsc(osc2);
    }

    this._registerVoice(track.name || 'synth', stopAt, out, stopCallbacks);
  }

  _triggerDrum(midi, time, vel, track, bus) {
    // Use user-loaded WAV sample first if provided (#9)
    const customBuf = this.customDrumSamples.get(midi);
    if (customBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = customBuf;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vel, time);
      src.connect(g);
      g.connect(bus.input);
      src.start(time);
      return;
    }

    const kit = String(track.fx?.drumKit || 'acoustic_disco').toLowerCase();
    const out = this.ctx.createGain();
    out.gain.value = 1.0;
    out.connect(bus.input);

    if (midi === 36) {
      // Kick tailored by drum kit (909 punch, 707 snappy, acoustic disco warm)
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const startHz = kit === '909' ? 190 : kit === '707' ? 165 : 148;
      const endHz = kit === '909' ? 46 : kit === '707' ? 54 : 44;
      const decay = kit === '909' ? 0.42 : kit === '707' ? 0.24 : 0.34;
      osc.frequency.setValueAtTime(startHz, time);
      osc.frequency.exponentialRampToValueAtTime(endHz, time + (kit === '909' ? 0.08 : 0.11));
      g.gain.setValueAtTime(vel * 1.18, time);
      g.gain.exponentialRampToValueAtTime(0.0001, time + decay);
      osc.connect(g);
      g.connect(out);
      osc.start(time);
      osc.stop(time + decay + 0.03);

      // 909 transient click
      if (kit === '909') {
        const click = this.ctx.createBufferSource();
        click.buffer = this.noiseBuffer;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.value = 2800;
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(vel * 0.32, time);
        cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.014);
        click.connect(hp);
        hp.connect(cg);
        cg.connect(out);
        click.start(time);
        click.stop(time + 0.02);
      }
    } else if (midi === 38 || midi === 39) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const freq = midi === 39 ? (kit === '909' ? 1350 : 1650) : kit === '707' ? 2800 : 2100;
      bp.frequency.setValueAtTime(freq, time);
      bp.Q.value = midi === 39 ? 1.5 : 0.9;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(vel * 0.68, time);
      ng.gain.exponentialRampToValueAtTime(0.0001, time + (midi === 39 ? 0.2 : 0.16));
      noise.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      noise.start(time);
      noise.stop(time + 0.24);

      if (midi === 38) {
        const body = this.ctx.createOscillator();
        const bg = this.ctx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(kit === '909' ? 215 : 190, time);
        body.frequency.exponentialRampToValueAtTime(110, time + 0.08);
        bg.gain.setValueAtTime(vel * 0.52, time);
        bg.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);
        body.connect(bg);
        bg.connect(out);
        body.start(time);
        body.stop(time + 0.14);
      }
    } else if (midi === 43 || midi === 45 || midi === 48) {
      // Low / Mid / High Toms for turnaround drum fills (#7)
      const tom = this.ctx.createOscillator();
      const tg = this.ctx.createGain();
      const baseHz = midi === 48 ? 220 : midi === 45 ? 165 : 118;
      tom.type = 'sine';
      tom.frequency.setValueAtTime(baseHz * 1.35, time);
      tom.frequency.exponentialRampToValueAtTime(baseHz * 0.72, time + 0.18);
      tg.gain.setValueAtTime(vel * 0.85, time);
      tg.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);
      tom.connect(tg);
      tg.connect(out);
      tom.start(time);
      tom.stop(time + 0.24);
    } else {
      // Closed (42) or Open (46) Hi-Hat
      const isOpen = midi === 46;
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(kit === '909' ? 8400 : 7200, time);
      const hg = this.ctx.createGain();
      hg.gain.setValueAtTime(vel * (isOpen ? 0.34 : 0.26), time);
      hg.gain.exponentialRampToValueAtTime(0.0001, time + (isOpen ? 0.28 : 0.055));
      noise.connect(hp);
      hp.connect(hg);
      hg.connect(out);
      noise.start(time);
      noise.stop(time + (isOpen ? 0.3 : 0.07));
    }
  }

  _createNoiseBuffer(ctx) {
    const len = ctx.sampleRate * 0.5;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  _createReverbImpulse(ctx, durationSec, decay) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const impulse = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return impulse;
  }

  getAudioMetrics() {
    const bpm = this.state?.bpm || 122;
    const now = this.ctx ? this.ctx.currentTime : performance.now() / 1000;
    const beatFloat = ((now - this.startTime) * bpm) / 60;
    const beatPhase = ((beatFloat % 1) + 1) % 1;

    if (!this.analyser) {
      return { bass: 0, mid: 0, high: 0, rms: 0, beatPhase, beatFloat, waveform: null };
    }
    this.analyser.getByteFrequencyData(this.freqData);
    this.analyser.getByteTimeDomainData(this.timeData);

    const avgRange = (start, end) => {
      let sum = 0;
      const count = Math.max(1, end - start);
      for (let i = start; i < end && i < this.freqData.length; i++) sum += this.freqData[i];
      return sum / (count * 255);
    };

    const bass = avgRange(0, 8);
    const mid = avgRange(8, 36);
    const high = avgRange(36, 96);
    const rms = bass * 0.5 + mid * 0.35 + high * 0.15;

    return { bass, mid, high, rms, beatPhase, beatFloat, waveform: this.timeData };
  }
}
