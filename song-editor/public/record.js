// Browser-local HD Video + Audio recorder for Soundflight (zero server upload).
// Synchronously copies each WebGL frame into an aspect-matched compositor canvas
// and muxes it with the live Web Audio master MediaStream via MediaRecorder.

export const videoAspects = [
  ['16:9', '16:9 Landscape (YouTube / X · 1920×1080)', 1920, 1080],
  ['9:16', '9:16 Vertical (Reels / Shorts / TikTok · 1080×1920)', 1080, 1920],
  ['1:1', '1:1 Square (1080×1080)', 1080, 1080],
  ['screen', 'Match current sky window', 0, 0],
];

export function pickVideoMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'mp4'],
    ['video/mp4;codecs=avc1,mp4a.40.2', 'mp4'],
    ['video/mp4', 'mp4'],
    ['video/webm;codecs=vp9,opus', 'webm'],
    ['video/webm;codecs=vp8,opus', 'webm'],
    ['video/webm', 'webm'],
  ];
  for (const [mime, ext] of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
    } catch {
      /* ignore unsupported codec probes */
    }
  }
  return { mime: '', ext: 'webm' };
}

export function createVideoRecorder({ sourceCanvas, audioStream, title = '', aspect = '16:9', showTitle = true, onDone, onError }) {
  const picked = pickVideoMime();
  if (!picked) throw Error('Video recording is not supported in this browser.');

  const preset = videoAspects.find(([k]) => k === aspect) || videoAspects[0];
  let w = preset[2];
  let h = preset[3];
  if (!w || !h) {
    w = Math.max(640, Math.min(1920, sourceCanvas.width || 1280));
    h = Math.max(360, Math.min(1920, sourceCanvas.height || 720));
    w -= w % 2;
    h -= h % 2;
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false });

  function drawFrame() {
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;
    if (!sw || !sh) return;
    const srcRatio = sw / sh;
    const dstRatio = w / h;
    let sx = 0,
      sy = 0,
      cropW = sw,
      cropH = sh;
    if (srcRatio > dstRatio) {
      cropW = sh * dstRatio;
      sx = (sw - cropW) * 0.5;
    } else {
      cropH = sw / dstRatio;
      sy = (sh - cropH) * 0.5;
    }
    ctx.drawImage(sourceCanvas, sx, sy, cropW, cropH, 0, 0, w, h);

    if (showTitle && title) {
      const pad = Math.round(Math.min(w, h) * 0.038);
      const fontSize = Math.max(22, Math.round(Math.min(w, h) * 0.03));
      ctx.save();
      ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
      const text = title.slice(0, 56);
      const tw = ctx.measureText(text).width;
      const bh = Math.round(fontSize * 1.7);
      const bw = Math.round(tw + fontSize * 1.4);
      const bx = pad;
      const by = h - pad - bh;
      ctx.fillStyle = 'rgba(10, 14, 24, 0.58)';
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 12);
      ctx.fill();
      ctx.fillStyle = '#f5f7ff';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + fontSize * 0.7, by + bh * 0.52);
      ctx.restore();
    }
  }

  // Paint initial frame immediately so stream never starts blank
  drawFrame();

  const videoStream = canvas.captureStream(30);
  const tracks = [...videoStream.getVideoTracks()];
  if (audioStream) tracks.push(...audioStream.getAudioTracks());
  const mixed = new MediaStream(tracks);

  const chunks = [];
  const opts = { videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 192_000 };
  if (picked.mime) opts.mimeType = picked.mime;

  const recorder = new MediaRecorder(mixed, opts);
  const startedAt = performance.now();
  let stopped = false;

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  recorder.onerror = (e) => {
    stopped = true;
    onError?.(e.error || Error('Video recorder failed.'));
  };
  recorder.onstop = () => {
    stopped = true;
    for (const tr of videoStream.getTracks()) tr.stop();
    const blob = new Blob(chunks, { type: picked.mime || 'video/webm' });
    onDone?.(blob, picked.ext);
  };

  recorder.start(250);

  return {
    ext: picked.ext,
    get active() {
      return !stopped && recorder.state === 'recording';
    },
    get elapsed() {
      return (performance.now() - startedAt) / 1000;
    },
    drawFrame,
    stop() {
      if (!stopped && recorder.state !== 'inactive') {
        stopped = true;
        recorder.stop();
      }
    },
  };
}
