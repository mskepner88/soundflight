// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
// Local hum pitch analysis and user-triggered loop capture.
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function hzToMidi(hz) {
  return Math.round(69 + 12 * Math.log2(hz / 440));
}

function midiToName(midi) {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

function durationMsToBeatLabel(ms, bpm) {
  const beats = (ms / 1000) * (bpm / 60);
  if (beats >= 1.5) return '1/2';
  if (beats >= 0.75) return '1/4';
  if (beats >= 0.375) return '1/8';
  return '1/16';
}

// Robust autocorrelation pitch detector for vocals & humming (85 Hz .. 1100 Hz)
export function detectPitchHz(buffer, sampleRate) {
  const size = buffer.length;
  let rms = 0;
  for (let i = 0; i < size; i++) rms += buffer[i] * buffer[i];
  rms = Math.sqrt(rms / size);
  if (rms < 0.018) return null;

  const minLag = Math.max(1, Math.floor(sampleRate / 1100));
  const maxLag = Math.min(size - 64, Math.ceil(sampleRate / 85));
  if (maxLag < minLag) return null;
  const scores = new Float32Array(maxLag + 2);
  let strongest = 0;
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let corr = 0;
    let energy = 0;
    for (let i = 0; i < size - lag; i++) {
      const a = buffer[i];
      const b = buffer[i + lag];
      corr += a * b;
      energy += a * a + b * b;
    }
    scores[lag] = energy > 0 ? (2 * corr) / energy : 0;
    if (lag > minLag && scores[lag - 1] > scores[lag - 2] && scores[lag - 1] >= scores[lag]) {
      strongest = Math.max(strongest, scores[lag - 1]);
    }
  }

  // A multiple of the period can land closer to an integer sample than the
  // fundamental. Prefer the first comparable peak and refine its lag locally.
  if (strongest < 0.62) return null;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const left = scores[lag - 1];
    const peak = scores[lag];
    const right = scores[lag + 1];
    if (peak < 0.95 * strongest || peak <= left || peak < right) continue;
    const offset = (right - left) / (2 * (2 * peak - left - right));
    const hz = sampleRate / (lag + offset);
    return hz >= 85 && hz <= 1100 ? hz : null;
  }
  return null;
}

function pickSupportedRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
    'audio/mp4',
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return '';
}

// A broken device or cleanup hook must not prevent releasing other resources.
function attempt(fn) {
  try { fn(); } catch {}
}

function release(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) attempt(() => track.stop());
}

export class StudioEars {
  constructor({ onHumNote, onHumFinished, onVocalStatus, onVocalFinished, getBpm, onError = () => {} } = {}) {
    this.onError = onError;
    this.humRequest = null;
    this.vocalRequest = null;
    this.micSource = null;
    this.onHumNote = onHumNote || (() => {});
    this.onHumFinished = onHumFinished || (() => {});
    this.onVocalStatus = onVocalStatus || (() => {});
    this.onVocalFinished = onVocalFinished || (() => {});
    this.getBpm = getBpm || (() => 122);

    // Live vocal take recording state (#10)
    this.vocalActive = false;
    this.vocalStream = null;
    this.vocalRecorder = null;
    this.vocalTimer = null;

    // Hum pitch capture state
    this.humActive = false;
    this.micStream = null;
    this.micCtx = null;
    this.micAnalyser = null;
    this.humRaf = null;
    this.capturedNotes = [];
    this.currentMidi = null;
    this.currentNoteStart = 0;
    this.humStartTime = 0;
    this.stableCounter = 0;
    this.candidateMidi = null;
  }

  cancelCapture() {
    // This also invalidates permission requests that have not resolved.
    this.stopHum(false);
    this.stopVocalCapture(false);
  }

  async toggleHum() {
    if (this.humActive) {
      this.stopHum();
    } else {
      await this.startHum();
    }
    return this.humActive;
  }

  async startHum() {
    if (this.humRequest) return;
    this.stopVocalCapture(false);
    const request = this.humRequest = {};
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      });
      if (request !== this.humRequest) return release(stream);
      this.micStream = stream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.micCtx = new AudioCtx();
      if (this.micCtx.state === 'suspended') {
        await this.micCtx.resume();
        if (request !== this.humRequest) return;
      }
      if (this.micCtx.state && this.micCtx.state !== 'running') throw Error('Audio input unavailable.');
      this.micSource = this.micCtx.createMediaStreamSource(stream);
      this.micAnalyser = this.micCtx.createAnalyser();
      this.micAnalyser.fftSize = 2048;
      this.micSource.connect(this.micAnalyser);
      this.humActive = true;
      this.humStartTime = performance.now();
      const buf = new Float32Array(this.micAnalyser.fftSize);
      const loop = (initial = false) => {
        if (request !== this.humRequest) return;
        try {
          this.micAnalyser.getFloatTimeDomainData(buf);
          const hz = detectPitchHz(buf, this.micCtx.sampleRate);
          const now = performance.now();

          if (hz) {
            const midi = hzToMidi(hz);
            if (midi === this.candidateMidi) {
              this.stableCounter++;
            } else {
              this.candidateMidi = midi;
              this.stableCounter = 1;
            }

            if (this.stableCounter >= 3 && midi !== this.currentMidi) {
              this._commitCurrentNote(now);
              this.currentMidi = midi;
              this.currentNoteStart = now;
            }
          } else {
            this.stableCounter = 0;
            if (this.currentMidi !== null && now - this.currentNoteStart > 90) {
              this._commitCurrentNote(now);
              this.currentMidi = null;
            }
          }
          if (request === this.humRequest) this.humRaf = requestAnimationFrame(() => loop());
        } catch (err) {
          if (initial) throw err;
          this.stopHum(false);
          this.onError(err);
        }
      };
      loop(true);
    } catch (err) {
      if (request !== this.humRequest) return;
      this.stopHum(false);
      throw err;
    }
  }

  _commitCurrentNote(now) {
    if (this.currentMidi === null) return;
    const durationMs = Math.round(now - this.currentNoteStart);
    if (durationMs < 85) return;

    const bpm = this.getBpm();
    const startSec = Math.max(0, (this.currentNoteStart - this.humStartTime) / 1000);
    const startBeat = Math.round(startSec * (bpm / 60) * 4) / 4;
    const hz = Number((440 * Math.pow(2, (this.currentMidi - 69) / 12)).toFixed(1));
    const noteObj = {
      note: midiToName(this.currentMidi),
      midi: this.currentMidi,
      hz,
      startBeat,
      durationMs,
      beat: durationMsToBeatLabel(durationMs, bpm),
      dur: `${(durationMs / 1000).toFixed(2)}s (${durationMs}ms)`,
    };
    this.capturedNotes.push(noteObj);
    this.onHumNote(noteObj);
  }

  stopHum(commit = true) {
    this.humRequest = null;
    const active = this.humActive;
    this.humActive = false;
    const { micStream, micSource, micAnalyser, micCtx, humRaf } = this;
    this.micStream = this.micSource = this.micAnalyser = this.micCtx = this.humRaf = null;
    release(micStream);
    if (humRaf !== null) attempt(() => cancelAnimationFrame(humRaf));
    attempt(() => micSource?.disconnect());
    attempt(() => micAnalyser?.disconnect());
    if (micCtx) attempt(() => Promise.resolve(micCtx.close()).catch(() => {}));
    const notes = this.capturedNotes;
    try {
      if (active && commit) this._commitCurrentNote(performance.now());
    } finally {
      this.capturedNotes = [];
      this.currentMidi = this.candidateMidi = null;
      this.stableCounter = 0;
    }
    if (active && commit && notes.length) this.onHumFinished(notes);
  }

  async prepareVocalStream(signal) {
    if (signal?.aborted) return null;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
      throw Error('Microphone recording is unavailable in this browser.');
    this.stopHum(false);
    if (this.vocalStream) return this.vocalStream;
    this.stopVocalCapture(false);
    const request = this.vocalRequest = { signal };
    request.abort = () => {
      if (this.vocalRequest === request) this.stopVocalCapture(false);
    };
    try {
      signal?.addEventListener('abort', request.abort, { once: true });
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
      });
      if (request !== this.vocalRequest || signal?.aborted) {
        release(stream);
        return null;
      }
      this.vocalStream = stream;
      return stream;
    } catch (err) {
      if (this.vocalRequest !== request) return null;
      this.stopVocalCapture(false);
      throw err;
    }
  }

  async startVocalCapture({ bars = 4, bpm = 122 } = {}) {
    if (this.vocalActive) return;
    const stream = this.vocalStream || await this.prepareVocalStream();
    if (!stream || stream !== this.vocalStream) return;
    const request = this.vocalRequest;
    try {
      const mimeType = pickSupportedRecorderMime();
      const recorder = this.vocalRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      // Data may arrive after stop. Keep each take independent of future recordings.
      const chunks = [];
      recorder.ondataavailable = (e) => {
        try {
          if (e.data?.size) chunks.push(e.data);
        } catch {
          recorder.onerror();
        }
      };
      recorder.onerror = () => {
        request.failed = true;
        if (request !== this.vocalRequest) return;
        this.stopVocalCapture(false);
        this.onError(Error('Recorder failed.'));
      };
      recorder.onstop = () => {
        if (request === this.vocalRequest) this.stopVocalCapture(false);
        if (!request.commit || request.failed) return;
        request.commit = false;
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size > 400) this.onVocalFinished(blob, { bars });
      };
      recorder.start(100);
      if (request !== this.vocalRequest) return;
      this.vocalActive = true;
      const targetMs = Math.round(bars * 4 * (60 / Math.max(50, bpm)) * 1000) + 120;
      this.vocalTimer = setTimeout(() => {
        if (request === this.vocalRequest) this.stopVocalCapture(true);
      }, targetMs);
      this.onVocalStatus(true, `Recording ${bars}-bar vocal take…`);
    } catch (err) {
      if (request === this.vocalRequest) this.stopVocalCapture(false);
      throw err;
    }
  }

  stopVocalCapture(commit = true) {
    const { vocalRequest: request, vocalRecorder: recorder, vocalStream: stream,
      vocalTimer: timer, vocalActive: active } = this;
    this.vocalRequest = this.vocalRecorder = this.vocalStream = this.vocalTimer = null;
    this.vocalActive = false;
    if (timer !== null) attempt(() => clearTimeout(timer));
    if (request) attempt(() => request.signal?.removeEventListener('abort', request.abort));
    try {
      if (recorder && recorder.state !== 'inactive') {
        request.commit = active && commit;
        recorder.stop();
      }
    } catch {
      if (request) request.commit = false;
    } finally {
      // Never wait for a possibly missing recorder stop event to release the mic.
      release(stream);
      if (active) attempt(() => this.onVocalStatus(false, ''));
    }
  }
}
