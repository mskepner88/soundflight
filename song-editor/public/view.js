import * as THREE from './vendor/three.module.js';
import { describe } from './landscape.js';
import { createWorld, hues } from './flight.js';
import { patches, clamp, resolveVisual } from './song.js';
import {
  QUALITY_STORAGE_KEY,
  normalizeQualityMode,
  resolveQualityConfig,
} from './pbr-textures.js';

export const tone = (t) => {
  const v = resolveVisual(t);
  return v.color || hues[v.role] || hues.lead;
};
export const $ = (id) => document.getElementById(id);
export function el(tag, cls = '', text = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
export function btn(text, click, cls = '') {
  const b = el('button', cls, text);
  b.onclick = click;
  return b;
}
export function view() {
  const canvas = $('scene');
  let world,
    worldName,
    flyerKey = '',
    flyerConfig = null,
    stageVideoEl = null,
    stageVideoOn = false,
    renderer,
    drag = null,
    last = performance.now();
  let qualityMode = 'cinematic';
  try {
    const qp = new URLSearchParams(location.search).get('quality');
    if (qp === 'classic' || qp === 'cinematic') qualityMode = qp;
    else {
      const saved = localStorage.getItem(QUALITY_STORAGE_KEY);
      if (saved === 'classic' || saved === 'cinematic') qualityMode = saved;
    }
  } catch {
    /* ignore storage errors */
  }
  const activeQuality = () => resolveQualityConfig(qualityMode);
  const applyRendererQuality = (q) => {
    if (!renderer) return;
    renderer.setPixelRatio(Math.min(q.pixelRatioCap, devicePixelRatio));
    renderer.shadowMap.enabled = !!q.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  };
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    applyRendererQuality(activeQuality());
    new ResizeObserver(() => renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)).observe(
      canvas,
    );
  } catch {
    const landEl = $('land');
    landEl.classList.remove('sr-only');
    landEl.classList.add('webgl-error');
    landEl.textContent = 'WebGL 2 unavailable · editor remains usable';
  }
  const syncQualityBtn = () => {
    const qb = $('quality-btn');
    if (!qb) return;
    const isCin = qualityMode === 'cinematic';
    qb.setAttribute('aria-pressed', String(isCin));
    qb.classList.toggle('active', isCin);
    qb.textContent = isCin ? 'Cinematic' : 'Classic';
    qb.title = isCin
      ? 'Cinematic PBR graphics active — click for Classic fast mode (G)'
      : 'Classic fast mode active — click for Cinematic PBR graphics (G)';
  };
  const syncResetBtn = () => {
    const b = $('reset-view');
    const ap = $('auto-pan');
    const apCheck = $('flyer-autopan');
    const tb = $('trick-bar');
    syncQualityBtn();
    if (!world) return;
    const s = world.getCameraState();
    const hasFlyer =
      (Array.isArray(flyerConfig?.prompts) && flyerConfig.prompts.length > 0) || !!flyerConfig?.prompt?.trim();
    if (b)
      b.hidden =
        !s.autoPan && Math.abs(s.tYaw) < 0.01 && Math.abs(s.tPitch) < 0.01 && Math.abs(s.tDist - 1) < 0.02;
    if (ap) {
      ap.hidden = false;
      ap.setAttribute('aria-pressed', !!s.autoPan);
      ap.classList.toggle('active', !!s.autoPan);
    }
    if (tb) tb.hidden = !hasFlyer;
    if (apCheck) apCheck.checked = !!s.autoPan;
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !world) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    world.setDragging(true);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id || !world) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    world.orbit(-dx * 0.0085, dy * 0.0065);
    syncResetBtn();
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    world?.setDragging(false);
    canvas.classList.remove('dragging');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!world) return;
      e.preventDefault();
      world.dolly(Math.exp(e.deltaY * 0.0012));
      syncResetBtn();
    },
    { passive: false },
  );
  canvas.addEventListener('dblclick', () => {
    world?.resetCamera();
    syncResetBtn();
  });
  const buildWorld = (text, { flash = false } = {}) => {
    const prevCam = world?.getCameraState();
    const prevDist = world?.distance || 0;
    const prevElapsed = world?.elapsed || 0;
    const d = describe(text);
    const q = activeQuality();
    applyRendererQuality(q);
    $('land').textContent = d.label;
    world?.dispose();
    world = createWorld(renderer, d, q);
    if (prevDist > 0) {
      world.distance = prevDist;
      world.elapsed = prevElapsed;
      world.section = undefined;
      world.loadSections();
    }
    if (flyerConfig) world.setFlyer(flyerConfig);
    if (stageVideoOn && stageVideoEl) world.setStageVideo(stageVideoEl, true);
    if (prevCam) world.setCameraState(prevCam);
    if (flash) world.flash(0.45);
    syncResetBtn();
  };
  return {
    change(text, { flash = false } = {}) {
      if (!renderer || text === worldName) return;
      worldName = text;
      buildWorld(text, { flash });
    },
    setQuality(mode) {
      const next =
        mode === undefined
          ? qualityMode === 'cinematic'
            ? 'classic'
            : 'cinematic'
          : normalizeQualityMode(mode);
      if (next === qualityMode) return qualityMode;
      qualityMode = next;
      try {
        localStorage.setItem(QUALITY_STORAGE_KEY, qualityMode);
      } catch {
        /* Session only */
      }
      if (renderer && worldName) buildWorld(worldName, { flash: false });
      else syncQualityBtn();
      return qualityMode;
    },
    getQuality() {
      return qualityMode;
    },
    cameraPreset(mode) {
      if (!world || !mode || mode === 'keep') return;
      world.cameraPreset(mode);
      syncResetBtn();
    },
    flyer(config) {
      const key = JSON.stringify(config || {});
      if (key === flyerKey) return;
      flyerKey = key;
      flyerConfig = config;
      world?.setFlyer(config);
      syncResetBtn();
    },
    triggerStunt(kind, opts) {
      return world?.triggerStunt(kind, opts) || null;
    },
    getActiveStunt() {
      return world?.getActiveStunt() || null;
    },
    stageVideo(videoEl, enabled) {
      stageVideoEl = videoEl || null;
      stageVideoOn = !!enabled && !!stageVideoEl;
      world?.setStageVideo(stageVideoEl, stageVideoOn);
    },
    autoPan(on) {
      if (!world) return;
      const next = on === undefined ? !world.getCameraState().autoPan : !!on;
      world.setAutoPan(next);
      syncResetBtn();
      return next;
    },
    resetCamera() {
      world?.resetCamera();
      syncResetBtn();
    },
    note(e) {
      world?.note(e);
    },
    clear() {
      if (world) {
        world.events.forEach((e) => world.releaseEvent(e));
        world.events = [];
      }
    },
    draw(clock, playing, metrics, speed) {
      const now = performance.now(),
        dt = Math.min(0.12, (now - last) / 1000);
      last = now;
      world?.frame({ clock, playing, dt, metrics, speed, zoom: 1 });
    },
  };
}
export function paintNotes(canvas, notes, beats, min, span, color) {
  const w = canvas.width,
    h = canvas.height,
    c = canvas.getContext('2d');
  c.fillStyle = color;
  for (const n of notes)
    c.fillRect(
      (n.at * w) / beats,
      4 + (1 - (n.midi - min + 1) / span) * (h - 10),
      Math.max(2, (n.len * w) / beats - 1),
      3,
    );
}
const peaks = new WeakMap();
export function waveform(canvas, buffer, start = 0, length = buffer.duration, selection = null, color = hues.vocals) {
  const ctx = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  let cache = peaks.get(buffer);
  if (!cache) {
    const size = 128;
    cache = new Float32Array(Math.ceil(buffer.length / size));
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < data.length; i += size) {
        let max = 0;
        for (let j = i; j < Math.min(i + size, data.length); j++) max = Math.max(max, Math.abs(data[j]));
        cache[i / size] = Math.max(cache[i / size], max);
      }
    }
    peaks.set(buffer, cache);
  }
  const left = (start / buffer.duration) * cache.length,
    step = ((length / buffer.duration) * cache.length) / w;
  ctx.fillStyle = color;
  for (let i = 0; i < w; i++) {
    let max = 0;
    for (let j = Math.floor(left + i * step); j < Math.min(cache.length, left + (i + 1) * step); j++)
      max = Math.max(max, cache[j]);
    const v = clamp(max * 1.7, 0.02, 1);
    ctx.fillRect(i, ((1 - v) * h) / 2, 1, Math.max(1, v * h));
  }
  if (selection) {
    ctx.fillStyle = '#0b0f1ab8';
    ctx.fillRect(0, 0, (selection.offset / buffer.duration) * w, h);
    ctx.fillRect(((selection.offset + selection.length) / buffer.duration) * w, 0, w, h);
  }
}
