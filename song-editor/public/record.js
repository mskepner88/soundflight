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

export function createVideoRecorder({
  sourceCanvas,
  audioStream,
  title = '',
  aspect = '16:9',
  showTitle = true,
  getLyric = null,
  onDone,
  onError,
}) {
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
      const pad = Math.round(Math.min(w, h) * 0.036);
      const fontSize = Math.max(20, Math.round(Math.min(w, h) * 0.026));
      ctx.save();
      ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
      const text = title.slice(0, 56);
      const tw = ctx.measureText(text).width;
      const bh = Math.round(fontSize * 1.65);
      const bw = Math.round(tw + fontSize * 1.3);
      const bx = pad;
      const by = pad;
      ctx.fillStyle = 'rgba(10, 14, 24, 0.56)';
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 12);
      ctx.fill();
      ctx.fillStyle = '#f5f7ff';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + fontSize * 0.65, by + bh * 0.52);
      ctx.restore();
    }

    const lyr = getLyric?.();
    if (lyr?.text) {
      const baseUnit = Math.min(w, h);
      const mult = lyr.size === 'lg' ? 1.28 : lyr.size === 'sm' ? 0.8 : 1;
      const fontSize = Math.max(26, Math.round(baseUnit * 0.044 * mult));
      const padX = Math.round(w * 0.07);
      const maxW = w - padX * 2;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;

      // Simple word wrap into up to 2 crisp lines
      const words = lyr.text.split(/\s+/);
      const lines = [];
      let cur = '';
      for (const word of words) {
        const test = cur ? cur + ' ' + word : word;
        if (ctx.measureText(test).width > maxW && cur) {
          lines.push(cur);
          cur = word;
        } else cur = test;
      }
      if (cur) lines.push(cur);

      const lineH = Math.round(fontSize * 1.24);
      const blockH = lines.length * lineH + (lyr.next ? Math.round(fontSize * 0.9) : 0);
      let cy =
        lyr.position === 'top'
          ? Math.round(h * 0.16)
          : lyr.position === 'center'
            ? Math.round(h * 0.5 - blockH * 0.35)
            : Math.round(h * 0.84 - blockH * 0.5);

      if (lyr.style === 'cinema' || lyr.style === 'karaoke') {
        const widest = Math.min(maxW, Math.max(...lines.map((l) => ctx.measureText(l).width)));
        const bx = Math.round(w / 2 - widest / 2 - fontSize * 0.7);
        const by = Math.round(cy - lineH * 0.6);
        const bw = Math.round(widest + fontSize * 1.4);
        const bh = Math.round(blockH + fontSize * 0.55);
        ctx.fillStyle = lyr.style === 'karaoke' ? 'rgba(10, 12, 24, 0.66)' : 'rgba(10, 14, 24, 0.62)';
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 16);
        ctx.fill();
      }

      if (lyr.style === 'glow') {
        ctx.shadowColor = 'rgba(167, 139, 250, 0.95)';
        ctx.shadowBlur = 22;
      } else {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
        ctx.shadowBlur = 10;
      }

      if (lyr.style === 'karaoke' && lyr.words?.length) {
        let wordCursor = 0;
        const spaceW = ctx.measureText(' ').width;
        lines.forEach((line, idx) => {
          const y = cy + idx * lineH;
          const lineWords = line.split(/\s+/);
          const totalW = ctx.measureText(line).width;
          let x = w / 2 - Math.min(maxW, totalW) / 2;
          ctx.textAlign = 'left';
          for (const lw of lineWords) {
            const wi = wordCursor++;
            if (wi < lyr.wordIndex) {
              ctx.fillStyle = '#ffe599';
              ctx.shadowColor = 'rgba(255, 214, 102, 0.65)';
              ctx.shadowBlur = 12;
            } else if (wi === lyr.wordIndex) {
              ctx.fillStyle = '#ffffff';
              ctx.shadowColor = 'rgba(167, 139, 250, 0.95)';
              ctx.shadowBlur = 20;
            } else {
              ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
              ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
              ctx.shadowBlur = 6;
            }
            ctx.fillText(lw, x, y);
            x += ctx.measureText(lw).width + spaceW;
          }
        });
        ctx.textAlign = 'center';
      } else {
        lines.forEach((line, idx) => {
          const y = cy + idx * lineH;
          ctx.fillStyle = lyr.style === 'karaoke' ? '#ffe599' : '#ffffff';
          ctx.fillText(line, w / 2, y, maxW);
        });
      }

      if (lyr.next) {
        ctx.shadowBlur = 6;
        ctx.font = `500 ${Math.round(fontSize * 0.58)}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = 'rgba(235, 240, 255, 0.68)';
        ctx.fillText(lyr.next, w / 2, cy + lines.length * lineH + Math.round(fontSize * 0.25), maxW);
      }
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
