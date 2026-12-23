// Synced Stage Video controller for SoundFlight:
// Supports 3D Floating Concert Jumbotron (Three.js VideoTexture), Full-Bleed Backdrop
// (works behind Flight HUD & Jam Mode 4-lane rhythm highway), and Blended 3D+Video mode.
export function createStageVideo({ $, sky, importFiles, hasSongAudio, notice }) {
  const videoEl = $('stage-video');
  let mode = 'off'; // 'off' | '3d' | 'backdrop' | 'blend'
  let offsetSec = 0;
  let muteVideo = true;
  let sourceName = '';
  let sourceFile = null;
  let objectUrl = null;
  let lastSeekAt = 0;

  function applyDomMode() {
    const active = !!videoEl?.src && mode !== 'off';
    document.body.classList.toggle('stage-video-backdrop', active && mode === 'backdrop');
    document.body.classList.toggle('stage-video-blend', active && mode === 'blend');
    if (videoEl) {
      videoEl.hidden = !(active && (mode === 'backdrop' || mode === 'blend'));
      videoEl.muted = muteVideo;
    }
    sky.stageVideo(videoEl, active && mode === '3d');
    const btn = $('video-btn');
    if (btn) {
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('active', active);
      const tag = mode === '3d' ? '3D' : mode === 'backdrop' ? 'Backdrop' : mode === 'blend' ? 'Blend' : '';
      btn.textContent = active ? `Video (${tag})` : 'Video';
    }
    document.querySelectorAll('#video-mode-group button[data-vmode]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.vmode === mode));
    });
    const status = $('video-status');
    if (status) {
      status.textContent = sourceName
        ? `${sourceName} · ${mode === 'off' ? 'Loaded (hidden)' : mode === '3d' ? '3D Jumbotron Screen' : mode === 'backdrop' ? 'Full Backdrop (Flight + Jam Mode)' : '3D + Video Blend'}`
        : 'No video loaded yet. Drop an .mp4 or pick a local video below.';
    }
    const importBtn = $('video-import-audio');
    if (importBtn) importBtn.disabled = !sourceFile;
    const clearBtn = $('video-clear');
    if (clearBtn) clearBtn.disabled = !sourceName;
  }

  function loadUrl(url, label, file = null) {
    if (!videoEl) return;
    if (objectUrl && objectUrl !== url) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
    sourceName = label;
    sourceFile = file;
    videoEl.src = url;
    videoEl.load();
    // Auto-unmute if the current song has no audio tracks yet; otherwise mute so stems lead cleanly
    if (typeof hasSongAudio === 'function') {
      muteVideo = hasSongAudio();
      if ($('video-mute')) $('video-mute').checked = muteVideo;
    }
    if (mode === 'off') mode = '3d';
    applyDomMode();
    notice?.(`Loaded video: ${label} (${mode === '3d' ? '3D Jumbotron' : mode})`);
  }

  function clear() {
    if (videoEl) {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
    sourceName = '';
    sourceFile = null;
    mode = 'off';
    applyDomMode();
  }

  async function refreshServerVideos() {
    const wrap = $('video-local-list');
    if (!wrap) return;
    try {
      const res = await fetch('./api/stage-videos', { cache: 'no-store' });
      const data = await res.json();
      const list = Array.isArray(data.videos) ? data.videos : [];
      if (!list.length) {
        wrap.hidden = true;
        return;
      }
      wrap.hidden = false;
      const box = $('video-local-buttons');
      if (!box) return;
      box.replaceChildren(
        ...list.map((v) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'video-quick-btn';
          const mb = (v.size / (1024 * 1024)).toFixed(1);
          const nice = v.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
          b.textContent = `${nice} (${mb} MB)`;
          b.onclick = () => loadUrl(v.url.replace(/^\//, './'), v.name, null);
          return b;
        }),
      );
    } catch {
      wrap.hidden = true;
    }
  }

  function wire() {
    const dlg = $('video-dialog');
    const openBtn = $('video-btn');
    if (openBtn && dlg) {
      openBtn.onclick = () => {
        refreshServerVideos();
        applyDomMode();
        dlg.showModal();
      };
    }

    const fileInput = $('stage-video-file');
    if ($('video-pick-btn') && fileInput) {
      $('video-pick-btn').onclick = () => fileInput.click();
      fileInput.onchange = () => {
        const f = fileInput.files?.[0];
        fileInput.value = '';
        if (!f) return;
        const url = URL.createObjectURL(f);
        objectUrl = url;
        loadUrl(url, f.name, f);
      };
    }

    document.querySelectorAll('#video-mode-group button[data-vmode]').forEach((b) => {
      b.onclick = () => {
        mode = b.dataset.vmode;
        applyDomMode();
      };
    });

    const offEl = $('video-offset');
    if (offEl) {
      offEl.oninput = () => {
        offsetSec = Number(offEl.value) || 0;
        if ($('video-offset-val')) {
          $('video-offset-val').textContent = (offsetSec > 0 ? '+' : '') + offsetSec.toFixed(2) + 's';
        }
      };
    }

    const muteEl = $('video-mute');
    if (muteEl) {
      muteEl.checked = muteVideo;
      muteEl.onchange = () => {
        muteVideo = muteEl.checked;
        if (videoEl) videoEl.muted = muteVideo;
      };
    }

    if ($('video-import-audio')) {
      $('video-import-audio').onclick = async () => {
        if (!sourceFile || !importFiles) return;
        await importFiles([sourceFile]);
        muteVideo = true;
        if ($('video-mute')) $('video-mute').checked = true;
        if (videoEl) videoEl.muted = true;
        notice?.(`Imported audio track from ${sourceName}`);
      };
    }

    if ($('video-clear')) {
      $('video-clear').onclick = () => {
        clear();
        notice?.('Cleared stage video');
      };
    }

    applyDomMode();
  }

  function tick(songSec, playing) {
    if (!videoEl || !videoEl.src || mode === 'off' || videoEl.readyState < 1) return;
    const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
    const target = Math.max(0, dur > 0 ? Math.min(dur - 0.04, songSec + offsetSec) : songSec + offsetSec);
    if (playing) {
      if (videoEl.paused && (dur === 0 || target < dur - 0.08)) {
        if (Math.abs(videoEl.currentTime - target) > 0.12) videoEl.currentTime = target;
        videoEl.play().catch(() => {});
      } else if (!videoEl.paused && Math.abs(videoEl.currentTime - target) > 0.18) {
        videoEl.currentTime = target;
      }
    } else {
      if (!videoEl.paused) videoEl.pause();
      const now = performance.now();
      if (Math.abs(videoEl.currentTime - target) > 0.05 && now - lastSeekAt > 60) {
        lastSeekAt = now;
        videoEl.currentTime = target;
      }
    }
  }

  return {
    wire,
    tick,
    loadUrl,
    clear,
    get mode() {
      return mode;
    },
    setMode(next) {
      if (['off', '3d', 'backdrop', 'blend'].includes(next)) {
        mode = next;
        applyDomMode();
      }
    },
  };
}
