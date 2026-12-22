import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StudioEars } from '../public/ears.js';
import { StudioAudioEngine } from '../public/audioEngine.js';

// This file runs in an isolated Node test process. No device or browser is opened.
function rig(t, failure = '') {
  const hit = name => { if (failure === name) throw Error(name); };
  const calls = { stops: [0,0], close: 0, disconnect: 0, callbacks: [], takes: [], errors: [] };
  const stream = { getTracks: () => calls.stops.map((_,i) => ({
    stop() { calls.stops[i]++; if (i === 0) hit('track'); },
  })) };
  const device = { getUserMedia: async () => stream };
  const globals = {
    navigator: { mediaDevices: device },
    window: { AudioContext: class {
      constructor() {
        hit('context');
        this.sampleRate = 48000;
        this.state = ['resume','suspended'].includes(failure) ? 'suspended' : 'running';
      }
      async resume() { hit('resume'); }
      createMediaStreamSource() {
        hit('source');
        return { connect() { hit('connect'); }, disconnect() { calls.disconnect++; hit('disconnect'); } };
      }
      createAnalyser() {
        hit('analyser');
        return {
          get fftSize() { return 2048; },
          set fftSize(n) { hit('fft'); },
          getFloatTimeDomainData(buf) { hit('read'); buf.fill(0); },
          disconnect() { calls.disconnect++; },
        };
      }
      close() { calls.close++; hit('close'); if (failure === 'close rejection') return Promise.reject(Error()); }
    } },
    requestAnimationFrame(cb) { hit('frame'); calls.callbacks.push(cb); return 0; },
    cancelAnimationFrame() { calls.cancelled = true; hit('cancel'); },
    MediaRecorder: class {
      static isTypeSupported() { hit('mime'); return true; }
      constructor() { hit('recorder'); this.state = 'inactive'; calls.rec = this; }
      set ondataavailable(fn) { hit('handler'); this.data = fn; }
      start() { this.state = 'recording'; hit('start'); }
      stop() { this.state = 'inactive'; hit('stop'); }
    },
  };
  for (const [k,v] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { configurable: true, value: v });
    t.after(() => old ? Object.defineProperty(globalThis,k,old) : delete globalThis[k]);
  }
  const ears = new StudioEars({
    onVocalStatus(active) { hit(active ? 'status' : 'status off'); },
    onVocalFinished(blob) { calls.takes.push(blob.size); },
    onError(err) { calls.errors.push(err.message); },
    onHumNote() { hit('note'); },
    onHumFinished(notes) { calls.notes = notes; },
  });
  const released = () => {
    assert.deepEqual(calls.stops,[1,1]);
    for (const key of ['micStream','micSource','micCtx','micAnalyser','humRaf','humRequest',
      'vocalTimer','vocalRecorder','vocalStream','vocalRequest']) assert.equal(ears[key], null, key);
    assert.ok(!ears.vocalActive && !ears.humActive);
  };
  return { ears, calls, stream, device, released };
}

for (const failure of ['context','resume','source','analyser','fft','connect','read','frame']) {
  test('hum releases every track after ' + failure + ' failure', async t => {
    const { ears, calls, released } = rig(t, failure);
    await assert.rejects(ears.startHum(), { message: failure });
    ears.stopHum();
    released();
    assert.equal(calls.close, failure === 'context' ? 0 : 1);
    assert.equal(calls.notes, undefined);
  });
}
for (const failure of ['track','disconnect','cancel','close','close rejection','note','normal']) {
  test('hum finalization and cleanup with ' + failure, async t => {
    const { ears, calls, released } = rig(t, failure);
    await ears.startHum();
    assert.ok(ears.humActive);
    ears.currentMidi = 60;
    ears.currentNoteStart = performance.now() - 200;
    if (failure === 'note') assert.throws(() => ears.stopHum(), /note/);
    else { ears.stopHum(); assert.equal(calls.notes[0].midi,60); }
    calls.callbacks[0]();
    assert.equal(calls.callbacks.length,1);
    assert.equal(calls.close,1);
    assert.equal(calls.disconnect,2);
    assert.ok(calls.cancelled);
    released();
  });
}
test('later analyser failure discards the partial melody', async t => {
  const { ears, calls, released } = rig(t);
  await ears.startHum();
  ears.micAnalyser.getFloatTimeDomainData = () => { throw Error('frame lost'); };
  calls.callbacks[0]();
  released();
  assert.deepEqual(calls.errors,['frame lost']);
  assert.equal(calls.notes, undefined);
});
for (const mode of ['hum','vocal','count-in']) {
  test(mode + ' grant arriving after leaving cannot reopen capture', async t => {
    const { ears, calls, device, stream, released } = rig(t);
    let grant;
    device.getUserMedia = () => new Promise(resolve => grant = resolve);
    const controller = new AbortController();
    const opening = mode === 'hum' ? ears.startHum() :
      mode === 'vocal' ? ears.startVocalCapture() : ears.prepareVocalStream(controller.signal);
    if (mode === 'count-in') controller.abort();
    else ears.cancelCapture();
    grant(stream);
    await opening;
    released();
    assert.equal(calls.rec, undefined);
    assert.equal(calls.callbacks.length,0);
  });
}
test('superseded permission cannot stop a newer stream', async t => {
  const { ears, device, stream, released } = rig(t);
  let grant, freshStops = 0;
  device.getUserMedia = () => new Promise(resolve => grant = resolve);
  const opening = ears.startHum();
  ears.stopHum(false);
  device.getUserMedia = async () => ({ getTracks: () => [{ stop() { freshStops++; } }] });
  await ears.startHum();
  grant(stream);
  await opening;
  assert.ok(ears.humActive);
  assert.equal(freshStops,0);
  ears.stopHum(false);
  assert.equal(freshStops,1);
  released();
});
for (const failure of ['mime','recorder','handler','start','status','timer']) {
  test('vocal setup releases every track on ' + failure + ' failure', async t => {
    const { ears, calls, released } = rig(t, failure);
    await ears.prepareVocalStream();
    if (failure === 'timer') t.mock.method(globalThis,'setTimeout', () => { throw Error('timer'); });
    await assert.rejects(ears.startVocalCapture(), { message: failure });
    ears.stopVocalCapture();
    released();
    assert.deepEqual(calls.takes,[]);
  });
}
for (const failure of ['error','unexpected end','no event','stop','status off','normal','abort']) {
  test('recorder finalization with ' + failure, async t => {
    const { ears, calls, released } = rig(t, failure);
    const ctrl = new AbortController();
    await ears.prepareVocalStream(ctrl.signal);
    await ears.startVocalCapture();
    const rec = calls.rec;
    rec.data({ data: new Blob([new Uint8Array(500)]) });
    if (failure === 'error') rec.onerror();
    else if (failure === 'unexpected end') { rec.state = 'inactive'; rec.onstop(); }
    else if (failure === 'abort') ctrl.abort();
    else ears.stopVocalCapture(true);
    released(); // Even if onstop is delayed or never comes.
    if (failure !== 'no event') { rec.onstop(); rec.onstop(); }
    assert.deepEqual(calls.takes,['normal','status off'].includes(failure) ? [500] : []);
  });
}
test('abort during count-in releases a prepared stream before recording', async t => {
  const { ears, released } = rig(t);
  const controller = new AbortController();
  await ears.prepareVocalStream(controller.signal);
  controller.abort();
  released();
});
test('count-in click setup failure cancels pending capture and earlier clicks', async t => {
  const { ears, released } = rig(t);
  await ears.prepareVocalStream();
  const engine = new StudioAudioEngine();
  engine.state = { bpm: 120, bars: 4, playing: true, tracks: {}, progression: [] };
  engine.ctx = { currentTime: 0 };
  engine.nextStepTime = 0;
  engine.scheduleAheadSec = 0.01;
  let disconnected = 0;
  engine._playCountInClick = (_,first) => {
    if (first) return { disconnect() { disconnected++; } };
    throw Error('click');
  };
  engine.scheduleCountInAndRecord(() => assert.fail('unexpected capture'), err => {
    assert.equal(err.message,'click');
    ears.stopVocalCapture(false);
  });
  engine._schedulerTick();
  assert.equal(disconnected,1);
  assert.equal(engine.pendingCountInCallback,null);
  released();
});
test('a context that remains suspended after resume is released',async t=>{
  const { ears, released } = rig(t,'suspended');
  await assert.rejects(ears.startHum(),/Audio input unavailable/);
  released();
});
test('a faulty data event discards the recording and releases the device',async t=>{
  const { ears, calls, released } = rig(t);
  await ears.startVocalCapture();
  calls.rec.data({get data(){throw Error('read failed');}});
  calls.rec.onstop();
  assert.deepEqual(calls.takes,[]);
  assert.equal(calls.errors.length,1);
  released();
});
test('normal timed completion accepts the final chunk after the device is released',async t=>{
  const { ears,calls,released } = rig(t);
  let fire;
  t.mock.method(globalThis,'setTimeout',fn=>{fire=fn;return 0;});
  await ears.startVocalCapture();
  fire();
  released();
  calls.rec.data({data:new Blob([new Uint8Array(640)])});
  calls.rec.onstop();
  assert.deepEqual(calls.takes,[640]);
});
