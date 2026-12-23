// Stem- & spatial-aware Philips Hue Entertainment lightshow choreographer.

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function hsvToRgb(h, s, v) {
  const hh = ((h % 1) + 1) % 1;
  const i = Math.floor(hh * 6);
  const f = hh * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

function hexToRgb(hex) {
  const clean = String(hex || '#7c5cff').replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  if (!Number.isFinite(n)) return [0.5, 0.35, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function mixRgb(a, b, t) {
  const k = clamp01(t);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function addRgb(a, b, scale = 1) {
  return [clamp01(a[0] + b[0] * scale), clamp01(a[1] + b[1] * scale), clamp01(a[2] + b[2] * scale)];
}

export const HUE_MODES = [
  ['edm', 'EDM Club (stems + drops)'],
  ['world', 'World Palette (matches 3D sky)'],
  ['chill', 'Chill Glow (smooth waves)'],
  ['rave', 'Rave Strobe (beat flips)'],
];

export const WORLD_PALETTES = {
  'Cloud Palace': ['#6366f1', '#f59e0b', '#ec4899'],
  'Rainbow Road': ['#38bdf8', '#a855f7', '#fb7185'],
  'Aurora Lagoon': ['#10b981', '#06b6d4', '#8b5cf6'],
  Volcano: ['#ef4444', '#f97316', '#facc15'],
  Cyberpunk: ['#ec4899', '#22d3ee', '#7c3aed'],
  'Beach Flyover': ['#0ea5e9', '#fbbf24', '#fb7185'],
  City: ['#3b82f6', '#f59e0b', '#a855f7'],
  Canyon: ['#f97316', '#ef4444', '#eab308'],
  Farm: ['#f59e0b', '#84cc16', '#38bdf8'],
  River: ['#06b6d4', '#3b82f6', '#a78bfa'],
};

export function createLightState() {
  return {
    kick: 0,
    snare: 0,
    bass: 0,
    vocals: 0,
    lead: 0,
    harmony: 0,
    leadHue: 0.76,
    sectionFlash: 0,
    sectionIndex: 0,
    phase: 0,
    beatPhase: 0,
  };
}

export function applyHitToState(state, event) {
  if (!event?.track) return;
  const role = event.track.visual?.role || event.track.role || 'lead';
  const vel = clamp01(event.note?.velocity ?? 0.75);
  const midi = Number(event.note?.midi ?? 60);
  if (role === 'drums') {
    if (midi <= 42) state.kick = Math.max(state.kick, vel);
    else state.snare = Math.max(state.snare, vel);
  } else if (role === 'bass') {
    state.bass = Math.max(state.bass, vel);
  } else if (role === 'vocals') {
    state.vocals = Math.max(state.vocals, vel);
  } else if (role === 'harmony') {
    state.harmony = Math.max(state.harmony, vel);
  } else {
    state.lead = Math.max(state.lead, vel);
    state.leadHue = ((midi - 48) * 0.045 + 0.72) % 1;
  }
}

export function computeLightFrame(
  channels,
  state,
  {
    dt = 0.033,
    playing = false,
    metrics = {},
    bpm = 128,
    worldKey = 'Cloud Palace',
    mode = 'edm',
    brightness = 0.85,
    reactivity = 1.0,
  } = {},
) {
  const step = Math.min(0.12, Math.max(0.005, dt));
  // Exponential decay tuned per musical element
  state.kick *= Math.exp(-step * 9.5);
  state.snare *= Math.exp(-step * 8.0);
  state.bass *= Math.exp(-step * 4.5);
  state.vocals *= Math.exp(-step * 3.6);
  state.lead *= Math.exp(-step * 5.2);
  state.harmony *= Math.exp(-step * 2.8);
  state.sectionFlash *= Math.exp(-step * 3.2);

  const beatsPerSec = Math.max(0.5, bpm / 60);
  state.phase = (state.phase + step * (playing ? 0.35 : 0.09)) % 1;
  state.beatPhase = (state.beatPhase + step * beatsPerSec * (playing ? 1 : 0.25)) % 4;

  const rms = clamp01((metrics.rms || 0) * 2.4 * reactivity);
  const bassLive = Math.max(state.bass, clamp01((metrics.bass || rms * 0.9) * 1.4 * reactivity));
  const kickLive = clamp01(state.kick * reactivity);
  const snareLive = clamp01(state.snare * reactivity);
  const vocalLive = clamp01(state.vocals * reactivity);
  const leadLive = clamp01(state.lead * reactivity);
  const harmonyLive = clamp01(state.harmony * reactivity);
  const maxB = clamp01(brightness);

  const palHex = WORLD_PALETTES[worldKey] || WORLD_PALETTES['Cloud Palace'];
  const [pA, pB, pC] = palHex.map(hexToRgb);

  const list = Array.isArray(channels) ? channels : [];
  const count = Math.max(1, list.length);

  return list.map((ch, idx) => {
    const normX = count > 1 ? idx / (count - 1) : 0.5;
    const isOuter = idx === 0 || idx === count - 1;
    const isCenter = Math.abs(normX - 0.5) < 0.3;
    const wave = 0.5 + 0.5 * Math.sin(state.phase * Math.PI * 2 + normX * Math.PI * 1.6);

    let rgb;
    if (!playing) {
      // Gentle ambient breathing while paused with Hue Sync enabled
      const base = mixRgb(pA, pC, wave);
      const dim = 0.14 + 0.06 * wave;
      rgb = [base[0] * dim * maxB, base[1] * dim * maxB, base[2] * dim * maxB];
    } else if (mode === 'chill') {
      const c1 = mixRgb(pA, pB, wave);
      const c2 = mixRgb(c1, pC, vocalLive * 0.65 + harmonyLive * 0.45);
      const level = clamp01(0.18 + rms * 0.58 + bassLive * 0.22 + state.sectionFlash * 0.2) * maxB;
      rgb = [c2[0] * level, c2[1] * level, c2[2] * level];
    } else if (mode === 'rave') {
      const beatIdx = Math.floor(state.beatPhase * 2);
      const side = (idx + beatIdx) % 2 === 0;
      const hue = (state.phase * 1.4 + (side ? 0.0 : 0.52) + state.sectionIndex * 0.19) % 1;
      const pulse = clamp01(0.12 + kickLive * 0.95 + (side ? 0.55 * rms : 0.2 * rms) + snareLive * 0.65);
      rgb = hsvToRgb(hue, 0.95 - kickLive * 0.45, pulse * maxB);
      if (state.sectionFlash > 0.15) rgb = mixRgb(rgb, [maxB, maxB, maxB], state.sectionFlash * 0.85);
    } else if (mode === 'world') {
      const base = mixRgb(pA, pC, wave);
      let c = [base[0] * (0.2 + bassLive * 0.55), base[1] * (0.2 + bassLive * 0.55), base[2] * (0.2 + bassLive * 0.55)];
      if (vocalLive > 0.05) c = addRgb(c, pB, vocalLive * (isCenter ? 0.85 : 0.4));
      if (leadLive > 0.05) c = addRgb(c, pC, leadLive * (0.35 + 0.65 * wave));
      if (kickLive > 0.08) c = addRgb(c, [1, 0.96, 0.9], kickLive * (isOuter ? 0.85 : 0.45));
      if (state.sectionFlash > 0.08) c = mixRgb(c, [1, 0.98, 0.92], state.sectionFlash * 0.7);
      rgb = [clamp01(c[0]) * maxB, clamp01(c[1]) * maxB, clamp01(c[2]) * maxB];
    } else {
      // EDM Club: purple/cyan bass floor, electric lead sweep, crisp gold-white kick punch, warm vocal glow
      const bassHue = (0.76 + state.sectionIndex * 0.11 + wave * 0.08) % 1;
      let c = hsvToRgb(bassHue, 0.92, clamp01(0.14 + bassLive * 0.68 + rms * 0.28));
      const leadWave = 0.5 + 0.5 * Math.cos((state.beatPhase * 0.5 - normX) * Math.PI * 2);
      if (leadLive > 0.04 || harmonyLive > 0.04) {
        const accent = hsvToRgb(state.leadHue, 0.88, clamp01(leadLive * 0.9 + harmonyLive * 0.55));
        c = addRgb(c, accent, 0.35 + 0.65 * leadWave);
      }
      if (vocalLive > 0.04) {
        const vocalRgb = [1.0, 0.48, 0.78];
        c = addRgb(c, vocalRgb, vocalLive * (isCenter ? 0.8 : 0.35));
      }
      if (snareLive > 0.08) {
        c = addRgb(c, [0.35, 0.92, 1.0], snareLive * (isCenter ? 0.65 : 0.35));
      }
      if (kickLive > 0.08) {
        const kickPunch = isOuter ? 0.92 : 0.52;
        c = addRgb(c, [1.0, 0.92, 0.74], kickLive * kickPunch);
      }
      if (state.sectionFlash > 0.08) {
        c = mixRgb(c, [1, 0.97, 1], state.sectionFlash * 0.75);
      }
      rgb = [clamp01(c[0]) * maxB, clamp01(c[1]) * maxB, clamp01(c[2]) * maxB];
    }

    return {
      id: ch.id,
      r: Number(clamp01(rgb[0]).toFixed(4)),
      g: Number(clamp01(rgb[1]).toFixed(4)),
      b: Number(clamp01(rgb[2]).toFixed(4)),
    };
  });
}

export function createHueSync({ $, getBpm, getWorldKey, notice }) {
  const state = createLightState();
  const prefsKey = 'soundflight-hue-prefs-v1';
  let prefs = { mode: 'edm', brightness: 0.85, reactivity: 1.0 };
  try {
    const saved = JSON.parse(localStorage.getItem(prefsKey) || '{}');
    if (saved && typeof saved === 'object') prefs = { ...prefs, ...saved };
  } catch {
    /* ignore */
  }
  const savePrefs = () => {
    try {
      localStorage.setItem(prefsKey, JSON.stringify(prefs));
    } catch {
      /* ignore */
    }
  };

  let info = {
    paired: false,
    bridgeIp: '',
    bridgeName: '',
    selectedAreaId: '',
    areas: [],
    streaming: false,
    lastError: '',
  };
  let enabled = false;
  let playingNow = false;
  let lastSend = 0;
  let inFlight = false;
  let lastFrame = [];

  async function post(url, payload = {}) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(data.error || 'Hue request failed.');
    return data;
  }

  function activeArea() {
    return info.areas.find((a) => a.id === info.selectedAreaId) || info.areas[0] || null;
  }

  function renderPreview(frame) {
    const el = $('hue-preview');
    if (!el) return;
    if (!frame.length) {
      el.replaceChildren();
      return;
    }
    if (el.children.length !== frame.length) {
      el.replaceChildren(
        ...frame.map((ch) => {
          const d = document.createElement('span');
          d.className = 'hue-bulb';
          d.title = 'Light ' + (ch.id + 1);
          return d;
        }),
      );
    }
    frame.forEach((ch, idx) => {
      const r = Math.round(ch.r * 255);
      const g = Math.round(ch.g * 255);
      const b = Math.round(ch.b * 255);
      const dot = el.children[idx];
      dot.style.background = `rgb(${r}, ${g}, ${b})`;
      dot.style.boxShadow = `0 0 14px rgba(${r}, ${g}, ${b}, 0.75)`;
    });
  }

  function syncUi(message = '') {
    const btn = $('hue-btn');
    if (btn) {
      btn.setAttribute('aria-pressed', String(enabled && info.streaming));
      btn.classList.toggle('hue-live', Boolean(enabled && info.streaming));
    }
    const statusEl = $('hue-status');
    if (statusEl) {
      if (message) statusEl.textContent = message;
      else if (enabled && info.streaming)
        statusEl.textContent = 'Streaming live to ' + (activeArea()?.name || 'Hue') + ' (30 Hz DTLS)';
      else if (info.paired)
        statusEl.textContent =
          'Paired with ' + (info.bridgeName || 'Hue Bridge') + ' (' + info.bridgeIp + ')';
      else statusEl.textContent = info.bridgeIp ? 'Found bridge at ' + info.bridgeIp + ' — ready to pair' : 'Not connected';
    }
    const ipInput = $('hue-ip');
    if (ipInput && !ipInput.value && info.bridgeIp) ipInput.value = info.bridgeIp;

    const areaSel = $('hue-area');
    if (areaSel) {
      const prev = info.selectedAreaId;
      areaSel.replaceChildren(
        ...(info.areas.length
          ? info.areas.map(
              (a) => new Option(`${a.name} (${a.channels.length} lights)`, a.id, false, a.id === prev),
            )
          : [new Option('No Entertainment Areas found', '')]),
      );
      areaSel.disabled = !info.paired || !info.areas.length;
    }
    const toggleBtn = $('hue-toggle');
    if (toggleBtn) {
      toggleBtn.disabled = !info.paired || !info.areas.length;
      toggleBtn.textContent = enabled && info.streaming ? 'Stop Hue Sync' : 'Start Hue Sync';
      toggleBtn.classList.toggle('gold', !(enabled && info.streaming));
      toggleBtn.classList.toggle('danger', Boolean(enabled && info.streaming));
    }
    const testBtn = $('hue-test');
    if (testBtn) testBtn.disabled = !info.paired || !info.areas.length;
    const refreshBtn = $('hue-refresh');
    if (refreshBtn) refreshBtn.disabled = !info.paired;
    const forgetBtn = $('hue-forget');
    if (forgetBtn) forgetBtn.hidden = !info.paired;
    const helpEl = $('hue-area-hint');
    if (helpEl) helpEl.hidden = !info.paired || info.areas.length > 0;
  }

  async function loadStatus() {
    try {
      const res = await fetch('/api/hue/status');
      if (res.ok) {
        info = await res.json();
        enabled = Boolean(info.streaming);
      }
      if (!info.paired && !info.bridgeIp) {
        const disc = await post('/api/hue/discover');
        if (disc.bridges?.length) info.bridgeIp = disc.bridges[0].ip;
      }
    } catch {
      /* Hue backend unavailable in offline/static test mode. */
    }
    syncUi();
  }

  async function startStreaming() {
    const areaId = $('hue-area')?.value || info.selectedAreaId;
    info = await post('/api/hue/start', { areaId });
    enabled = Boolean(info.streaming);
    syncUi();
  }

  async function stopStreaming() {
    enabled = false;
    try {
      info = await post('/api/hue/stop');
    } catch {
      info.streaming = false;
    }
    syncUi();
  }

  function wire() {
    const modeSel = $('hue-mode');
    if (modeSel) {
      modeSel.replaceChildren(...HUE_MODES.map(([k, label]) => new Option(label, k)));
      modeSel.value = prefs.mode;
      modeSel.onchange = () => {
        prefs.mode = modeSel.value;
        savePrefs();
      };
    }
    const bInput = $('hue-brightness');
    if (bInput) {
      bInput.value = String(Math.round(prefs.brightness * 100));
      $('hue-brightness-val').textContent = bInput.value + '%';
      bInput.oninput = () => {
        prefs.brightness = Number(bInput.value) / 100;
        $('hue-brightness-val').textContent = bInput.value + '%';
        savePrefs();
      };
    }
    const rInput = $('hue-reactivity');
    if (rInput) {
      rInput.value = String(prefs.reactivity);
      $('hue-reactivity-val').textContent = Number(rInput.value).toFixed(1) + 'x';
      rInput.oninput = () => {
        prefs.reactivity = Number(rInput.value);
        $('hue-reactivity-val').textContent = Number(rInput.value).toFixed(1) + 'x';
        savePrefs();
      };
    }

    $('hue-btn').onclick = () => {
      $('hue-dialog').showModal();
      loadStatus();
    };
    $('hue-discover').onclick = async () => {
      syncUi('Searching local network for Hue Bridge…');
      try {
        const data = await post('/api/hue/discover');
        if (data.bridges?.length) {
          info.bridgeIp = data.bridges[0].ip;
          $('hue-ip').value = info.bridgeIp;
          syncUi('Found ' + data.bridges[0].name + ' at ' + info.bridgeIp);
        } else {
          syncUi('No bridge found automatically — enter its IP address.');
        }
      } catch (err) {
        syncUi(err.message);
      }
    };
    $('hue-pair').onclick = async () => {
      const bridgeIp = $('hue-ip').value.trim();
      syncUi('Connecting to Hue Bridge…');
      try {
        const res = await post('/api/hue/pair', { bridgeIp });
        if (res.linkButtonRequired) {
          syncUi(res.message);
          notice(res.message);
          return;
        }
        info = res;
        syncUi('Paired! Select your Basement Entertainment Area and click Start Hue Sync.');
        notice('Paired with Hue Bridge.');
      } catch (err) {
        syncUi(err.message);
        notice(err.message);
      }
    };
    $('hue-refresh').onclick = async () => {
      try {
        info = await post('/api/hue/areas');
        syncUi('Refreshed Entertainment Areas.');
      } catch (err) {
        syncUi(err.message);
      }
    };
    $('hue-area').onchange = async () => {
      info.selectedAreaId = $('hue-area').value;
      if (enabled && info.streaming) {
        try {
          await startStreaming();
        } catch (err) {
          syncUi(err.message);
        }
      }
    };
    $('hue-toggle').onclick = async () => {
      try {
        if (enabled && info.streaming) {
          await stopStreaming();
          notice('Hue Sync stopped — lights returned to normal.');
        } else {
          await startStreaming();
          notice('Hue Sync live! Press Play to make your lights dance.');
        }
      } catch (err) {
        syncUi(err.message);
        notice(err.message);
      }
    };
    $('hue-test').onclick = async () => {
      const areaId = $('hue-area').value || info.selectedAreaId;
      syncUi('Sending rainbow wave to your lights…');
      try {
        info = await post('/api/hue/test', { areaId });
        syncUi('Test wave complete!');
      } catch (err) {
        syncUi(err.message);
        notice(err.message);
      }
    };
    $('hue-forget').onclick = async () => {
      try {
        info = await post('/api/hue/forget');
        enabled = false;
        syncUi('Bridge disconnected and credentials removed.');
      } catch (err) {
        syncUi(err.message);
      }
    };
    window.addEventListener('beforeunload', () => {
      if (enabled && info.streaming && navigator.sendBeacon) {
        navigator.sendBeacon('/api/hue/stop', '{}');
      }
    });
    loadStatus();
  }

  return {
    wire,
    onHit(e) {
      applyHitToState(state, e);
    },
    onSectionChange(index) {
      if (index !== state.sectionIndex) {
        state.sectionIndex = index;
        state.sectionFlash = 0.95;
      }
    },
    setPlaying(playing) {
      playingNow = Boolean(playing);
    },
    tick(nowMs, playing, metrics) {
      const area = activeArea();
      const previewOpen = Boolean($('hue-dialog')?.open);
      if ((!enabled || !info.streaming) && !previewOpen) return;
      const interval = playing ? 33 : 120; // ~30 Hz during playback, ~8 Hz idle
      if (nowMs - lastSend < interval) return;
      const dt = lastSend ? (nowMs - lastSend) / 1000 : 0.033;
      lastSend = nowMs;

      const channels =
        area?.channels?.length
          ? area.channels
          : [
              { id: 0, x: -0.8, y: 0, z: 0 },
              { id: 1, x: -0.25, y: 0.4, z: 0 },
              { id: 2, x: 0.25, y: 0.4, z: 0 },
              { id: 3, x: 0.8, y: 0, z: 0 },
            ];
      lastFrame = computeLightFrame(channels, state, {
        dt,
        playing: playing && playingNow,
        metrics,
        bpm: getBpm(),
        worldKey: getWorldKey(),
        mode: prefs.mode,
        brightness: prefs.brightness,
        reactivity: prefs.reactivity,
      });
      if (previewOpen) renderPreview(lastFrame);
      if (enabled && info.streaming && area?.channels?.length && !inFlight) {
        inFlight = true;
        fetch('/api/hue/frame', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channels: lastFrame }),
        })
          .catch(() => {})
          .finally(() => {
            inFlight = false;
          });
      }
    },
  };
}
