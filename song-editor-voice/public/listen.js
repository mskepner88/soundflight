// Click to talk. Returns 16 kHz mono samples and releases the microphone every time.
export async function record({ onLevel, onStart, limit = 60, pause = 2.6 }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  let ctx;
  const release = () => {
    stream.getTracks().forEach((t) => t.stop());
    if (ctx && ctx.state !== 'closed') ctx.close();
  };
  try {
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule('/mic.js');
    await ctx.resume();
    const chunks = [],
      node = new AudioWorkletNode(ctx, 'mic', { numberOfInputs: 1, numberOfOutputs: 1 });
    const silent = ctx.createGain();
    silent.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(node);
    // Connected only so the browser keeps the node running. Nothing is audible.
    node.connect(silent).connect(ctx.destination);
    let finish;
    const ended = new Promise((resolve) => (finish = resolve));
    let count = 0,
      floor = 0.004,
      spoke = false,
      quiet = 0,
      smooth = 0;
    node.port.onmessage = ({ data }) => {
      chunks.push(data);
      count += data.length;
      let sum = 0;
      for (const v of data) sum += v * v;
      const rms = Math.sqrt(sum / data.length),
        seconds = data.length / ctx.sampleRate;
      smooth = Math.max(rms, smooth * Math.exp(-seconds * 9));
      onLevel(Math.min(1, smooth * 9), count / ctx.sampleRate);
      if (smooth < floor * 2) floor += (rms - floor) * 0.02;
      if (smooth > Math.max(0.012, floor * 3.5)) {
        spoke = true;
        quiet = 0;
      } else quiet += seconds;
      if ((spoke && quiet > pause) || count / ctx.sampleRate > limit) finish(true);
    };
    stream.getTracks()[0].onended = () => finish(true);
    onStart({ done: () => finish(true), cancel: () => finish(false) });
    const keep = await ended;
    node.port.onmessage = null;
    const rate = ctx.sampleRate;
    release();
    if (!keep || !count) return null;
    const all = new Float32Array(count);
    let at = 0;
    for (const c of chunks) {
      all.set(c, at);
      at += c.length;
    }
    return await resample(all, rate);
  } catch (error) {
    release();
    throw error;
  }
}
async function resample(samples, rate) {
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil((samples.length * 16000) / rate)), 16000);
  const buffer = offline.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(samples, 0);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  const data = (await offline.startRendering()).getChannelData(0);
  const pcm = new DataView(new ArrayBuffer(data.length * 2));
  data.forEach((v, i) => pcm.setInt16(i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
  return pcm.buffer;
}
