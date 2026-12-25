import * as T from './vendor/three.module.js';
import { landscape } from './landscape.js';
import { atmosphere } from './atmosphere.js';
import { terrain, span } from './terrain.js';
import { FlyerActor } from './flyer.js';
import { BloomPipeline } from './bloom.js';
import { resolveQualityConfig } from './pbr-textures.js';

export const hues = {
  drums: '#ffab65',
  bass: '#52e7ed',
  harmony: '#ff88c3',
  arp: '#ffe884',
  lead: '#c1a1ff',
  vocals: '#a4ffa9',
};
function glowMap() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d'),
    g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [f, a] of [
    [0, 1],
    [0.065, 1],
    [0.16, 0.7],
    [0.32, 0.27],
    [0.65, 0.06],
    [1, 0],
  ])
    g.addColorStop(f, 'rgba(255,255,255,' + a + ')');
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  return new T.CanvasTexture(canvas);
}

// Renderer contract: receive a description, frame clock, transport and actual notes.
// A generated-scene provider can own these methods without touching the DAW.
export class Flight {
  constructor(renderer, description, quality = resolveQualityConfig('cinematic')) {
    this.renderer = renderer;
    this.quality = quality || resolveQualityConfig('cinematic');
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(63, renderer.domElement.clientWidth / renderer.domElement.clientHeight, 0.15, 1400);
    this.camera.rotation.order = 'YXZ';
    this.p = description;
    this.land = landscape(description);
    this.air = atmosphere(this.scene, description, this.quality, renderer);
    this.terrain = terrain(description, this.land, this.quality, this.air.lighting);
    this.chunks = new Map();
    this.distance = 0;
    this.elapsed = 0;
    this.events = [];
    this.map = glowMap();
    this.ring = new T.RingGeometry(0.955, 1, 64);
    this.serial = 0;
    this.slowFrames = 0;
    this.reduced = renderer.getPixelRatio() < 0.9;
    this.flyer = null;
    this.stageScreen = null;
    this.bloom = this.quality.bloom ? new BloomPipeline(renderer, { hdr: this.quality.hdrBloom }) : null;
    this.flashLevel = 0;
    this.stardust = this.initStardust();
    this.cam = { yaw: 0, pitch: 0, dist: 1, tYaw: 0, tPitch: 0, tDist: 1, autoPan: true, panPhase: 0, dragging: false };
    this.loadSections();
  }
  initStardust() {
    const count = 84;
    const positions = new Float32Array(count * 3);
    const meta = [];
    for (let i = 0; i < count; i++) {
      const ox = (Math.random() - 0.5) * 84;
      const oy = (Math.random() - 0.25) * 34;
      const oz = Math.random() * 140;
      meta.push({ ox, oy, oz });
      positions[i * 3] = ox;
      positions[i * 3 + 1] = oy;
      positions[i * 3 + 2] = -oz;
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(positions, 3));
    const mat = new T.PointsMaterial({
      map: this.map,
      color: this.p.night ? 0xc7b8ff : 0xfff0d4,
      size: 1.35,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: T.AdditiveBlending,
      fog: false,
    });
    const points = new T.Points(geo, mat);
    points.frustumCulled = false;
    this.scene.add(points);
    return { points, geo, mat, positions, meta, count };
  }
  flash(amount = 0.42) {
    this.flashLevel = Math.max(this.flashLevel, amount);
  }
  cameraPreset(mode) {
    if (!mode || mode === 'keep') return;
    if (mode === 'chase') {
      this.cam.autoPan = false;
      this.cam.tYaw = 0;
      this.cam.tPitch = 0.04;
      this.cam.tDist = 1;
    } else if (mode === 'orbit') {
      this.cam.autoPan = false;
      this.cam.tYaw = 0.72;
      this.cam.tPitch = 0.14;
      this.cam.tDist = 0.92;
    } else if (mode === 'autopan') {
      this.cam.autoPan = true;
    } else if (mode === 'low') {
      this.cam.autoPan = false;
      this.cam.tYaw = -0.35;
      this.cam.tPitch = -0.22;
      this.cam.tDist = 0.82;
    } else if (mode === 'high') {
      this.cam.autoPan = false;
      this.cam.tYaw = 0.35;
      this.cam.tPitch = 0.48;
      this.cam.tDist = 1.25;
    }
  }
  orbit(dYaw, dPitch) {
    this.cam.tYaw += dYaw;
    this.cam.tPitch = T.MathUtils.clamp(this.cam.tPitch + dPitch, -0.95, 1.15);
  }
  dolly(factor) {
    this.cam.tDist = T.MathUtils.clamp(this.cam.tDist * factor, 0.35, 2.4);
  }
  setDragging(on) {
    this.cam.dragging = !!on;
  }
  setAutoPan(on) {
    this.cam.autoPan = !!on;
  }
  resetCamera() {
    this.cam.autoPan = false;
    this.cam.tYaw = 0;
    this.cam.tPitch = 0;
    this.cam.tDist = 1;
  }
  getCameraState() {
    return { ...this.cam };
  }
  setCameraState(s) {
    if (s) Object.assign(this.cam, s);
  }
  setFlyer(config) {
    this.flyer?.dispose();
    const hasAny = (Array.isArray(config?.prompts) && config.prompts.length > 0) || !!config?.prompt;
    this.flyer = hasAny ? new FlyerActor(this.scene, this.map, config, this.quality, this.air.lighting) : null;
  }
  triggerStunt(kind, opts) {
    return this.flyer?.triggerStunt(kind, opts) || null;
  }
  getActiveStunt() {
    return this.flyer?.getActiveStunt() || null;
  }
  setStageVideo(videoEl, enabled) {
    if (this.stageScreen) {
      this.stageScreen.group.removeFromParent();
      this.stageScreen.tex.dispose();
      this.stageScreen.group.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose();
      });
      this.stageScreen = null;
    }
    if (!enabled || !videoEl) return;
    const tex = new T.VideoTexture(videoEl);
    tex.colorSpace = T.SRGBColorSpace;
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.generateMipmaps = false;

    const group = new T.Group();
    const sw = 24;
    const sh = 13.5;

    const body = new T.Mesh(
      new T.BoxGeometry(sw + 1.1, sh + 1.1, 0.5),
      new T.MeshBasicMaterial({ color: '#110c1c', fog: false }),
    );
    body.position.z = -0.32;
    group.add(body);

    const trimMint = new T.MeshBasicMaterial({ color: '#2dd4bf', fog: false, toneMapped: false });
    const trimOrchid = new T.MeshBasicMaterial({ color: '#d946ef', fog: false, toneMapped: false });
    const topBar = new T.Mesh(new T.BoxGeometry(sw + 1.15, 0.22, 0.56), trimMint);
    topBar.position.set(0, sh / 2 + 0.56, -0.28);
    const botBar = new T.Mesh(new T.BoxGeometry(sw + 1.15, 0.22, 0.56), trimMint);
    botBar.position.set(0, -sh / 2 - 0.56, -0.28);
    const leftBar = new T.Mesh(new T.BoxGeometry(0.2, sh + 1.1, 0.56), trimOrchid);
    leftBar.position.set(-sw / 2 - 0.56, 0, -0.28);
    const rightBar = new T.Mesh(new T.BoxGeometry(0.2, sh + 1.1, 0.56), trimOrchid);
    rightBar.position.set(sw / 2 + 0.56, 0, -0.28);
    group.add(topBar, botBar, leftBar, rightBar);

    const screen = new T.Mesh(
      new T.PlaneGeometry(sw, sh),
      new T.MeshBasicMaterial({ map: tex, fog: false, toneMapped: false }),
    );
    group.add(screen);
    this.scene.add(group);
    this.stageScreen = { group, tex, videoEl, lastTime: -1 };
  }
  loadSections() {
    const current = Math.floor(this.distance / span);
    if (this.section === current) return;
    this.section = current;
    for (const [index, group] of this.chunks)
      if (index < current - 1) {
        group.release();
        this.chunks.delete(index);
      }
    for (let i = current - 1; i <= current + 8; i++)
      if (!this.chunks.has(i)) {
        const group = this.terrain.build(i);
        this.scene.add(group);
        this.chunks.set(i, group);
      }
    for (const [i, chunk] of this.chunks) chunk.detail(i - current, this.reduced);
  }
  note({ track, note, duration, at }) {
    const v = track.visual || {};
    const role = v.role || track.role || 'lead';
    const rawShape = v.shape || 'auto';
    if (rawShape === 'off') return;
    const pitch = note.midi;
    const velocity = note.velocity ?? 0.8;
    const spread = v.spread ?? 1;
    const sizeScale = v.size ?? 1;
    const driftScale = v.drift ?? 1;
    const shape =
      rawShape !== 'auto'
        ? rawShape
        : role === 'bass' || (role === 'drums' && pitch <= 42)
          ? 'ring'
          : role === 'harmony'
            ? 'pillar'
            : role === 'arp'
              ? 'spark'
              : 'orb';
    const low = shape === 'ring';
    const side = (this.serial++ % 2) * 2 - 1;
    const baseDist = v.distance ?? (low ? Math.max(76, this.p.height * 3.5) : 54);
    const s = this.distance + baseDist + (pitch % 7) * 2;
    const lane = v.lane || 'auto';
    const pitchSpread = (pitch - 64) * 0.22 * spread;
    let dx;
    if (lane === 'left') dx = -11.5 + pitchSpread;
    else if (lane === 'center') dx = pitchSpread * 0.9;
    else if (lane === 'right') dx = 11.5 + pitchSpread;
    else if (lane === 'wide') dx = side * (10 + (pitch % 5) * 1.4) * Math.max(0.35, spread);
    else if (lane === 'custom') dx = (v.x ?? 0) + pitchSpread * 0.7;
    else {
      dx =
        role === 'drums'
          ? low
            ? 0
            : side * 12 * spread
          : role === 'bass'
            ? side * 5 * spread
            : ((pitch % 24) - 11.5) * 1.25 * spread;
    }
    const x = this.land.path(s) + dx;
    const heightMode = v.height || 'auto';
    let y;
    if (heightMode === 'ground') y = Math.max(0.6, this.land.ground(x, s) + 0.7);
    else if (heightMode === 'low')
      y = this.p.height - 4.5 + T.MathUtils.clamp((pitch - 60) * 0.18 * spread, -3, 4);
    else if (heightMode === 'mid')
      y = this.p.height + 0.5 + T.MathUtils.clamp((pitch - 64) * 0.28 * spread, -5, 6);
    else if (heightMode === 'high')
      y = this.p.height + 6.5 + T.MathUtils.clamp((pitch - 64) * 0.25 * spread, -4, 6);
    else if (heightMode === 'custom')
      y = this.p.height + (v.y ?? 0) + T.MathUtils.clamp((pitch - 64) * 0.15 * spread, -3, 3);
    else {
      y = low
        ? Math.max(0.6, this.land.ground(x, s) + 0.7)
        : this.p.height + (role === 'drums' ? -4 : T.MathUtils.clamp((pitch - 65) * 0.48 * spread, -8, 10));
    }
    const color = v.color || hues[role] || hues.lead;
    const material = new T.SpriteMaterial({
      map: this.map,
      color,
      depthWrite: false,
      blending: T.AdditiveBlending,
      fog: false,
    });
    const star = new T.Sprite(material);
    const group = new T.Group();
    group.position.set(x, y, -s);
    group.add(star);
    let ring = null;
    if (low) {
      ring = new T.Mesh(
        this.ring,
        new T.MeshBasicMaterial({
          color,
          transparent: true,
          side: T.DoubleSide,
          depthWrite: false,
          fog: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      group.add(ring);
    }
    this.scene.add(group);
    this.events.push({
      group,
      star,
      ring,
      role,
      shape,
      sizeScale,
      driftScale,
      velocity,
      at,
      life: low ? 0.8 : Math.min(1.55, 0.46 + duration),
      side,
    });
    if (this.events.length > 100) this.releaseEvent(this.events.shift());
    this.flyer?.pulse(velocity, role);
  }
  releaseEvent(e) {
    e.star.material.dispose();
    e.ring?.material.dispose();
    e.group.removeFromParent();
  }
  frame({ dt, clock, playing, metrics, speed, zoom }) {
    // Reduce detail only after sustained slow frames, including CPU-only WebGL.
    if (!this.reduced && dt > 0.078 && ++this.slowFrames >= 14) {
      this.reduced = true;
      this.renderer.setPixelRatio(0.65);
      this.renderer.shadowMap.enabled = false;
      this.section = undefined;
      this.air.reduce();
    } else if (dt <= 0.078) this.slowFrames = 0;
    this.elapsed += dt;
    this.distance += dt * 16 * this.p.speed * speed;
    this.loadSections();
    this.flyer?.update({
      dt,
      elapsed: this.elapsed,
      distance: this.distance,
      land: this.land,
      p: this.p,
      metrics,
      playing,
    });
    if (this.cam.autoPan && !this.cam.dragging) {
      const rate = playing ? 0.44 : 0.28;
      this.cam.panPhase += dt * rate;
      this.cam.tYaw += dt * rate;
      this.cam.tPitch = 0.08 + Math.sin(this.cam.panPhase * 0.72) * 0.26;
      this.cam.tDist = 0.88 + Math.sin(this.cam.panPhase * 0.45) * 0.14;
    }
    const k = 1 - Math.exp(-dt * 11);
    this.cam.yaw += (this.cam.tYaw - this.cam.yaw) * k;
    this.cam.pitch += (this.cam.tPitch - this.cam.pitch) * k;
    this.cam.dist += (this.cam.tDist - this.cam.dist) * k;
    const d = this.distance,
      c = this.camera;
    const y = this.p.height + Math.sin(d * 0.025) * 1.65 + Math.sin(d * 0.009) * 1.4;
    const drop = this.p.canyon ? 3 : 9;
    const basePos = new T.Vector3(this.land.path(d), y, -d);
    const baseLook = new T.Vector3(this.land.path(d + 55), y - drop - (this.p.height - 15) * 0.22, -d - 55);
    const amount = Math.hypot(this.cam.yaw, this.cam.pitch, this.cam.dist - 1);
    let targetFov = 62 + (zoom - 1) * 14;
    if (amount > 0.0005 && this.flyer?.root) {
      const blend = T.MathUtils.clamp(amount * 3.5, 0, 1);
      const pivot = this.flyer.root.position;
      const spreadBoost = Math.min(14, Math.max(0, (this.flyer.count - 1) * 1.9));
      const r = (16 + spreadBoost) * this.cam.dist;
      const elev = T.MathUtils.clamp(0.14 + this.cam.pitch, -0.78, 1.25);
      const az = this.cam.yaw;
      const ox = pivot.x + Math.sin(az) * Math.cos(elev) * r;
      const oz = pivot.z + Math.cos(az) * Math.cos(elev) * r;
      const oy = Math.max(this.land.ground(ox, -oz) + 1.8, pivot.y + Math.sin(elev) * r);
      const orbitPos = new T.Vector3(ox, oy, oz);
      c.position.lerpVectors(basePos, orbitPos, blend);
      const look = new T.Vector3().lerpVectors(baseLook, pivot, blend);
      c.lookAt(look);
      c.rotateZ(0.028 * Math.sin(d * 0.023) * this.p.bend * (1 - blend));
    } else if (amount > 0.0005) {
      c.position.copy(basePos);
      const dir = baseLook.clone().sub(basePos).normalize();
      const basePitch = Math.asin(T.MathUtils.clamp(dir.y, -0.95, 0.95));
      const baseYaw = Math.atan2(dir.x, -dir.z);
      const yaw = baseYaw - this.cam.yaw;
      const pitch = T.MathUtils.clamp(basePitch - this.cam.pitch, -1.1, 1.15);
      const look = new T.Vector3(
        basePos.x + Math.sin(yaw) * Math.cos(pitch) * 55,
        basePos.y + Math.sin(pitch) * 55,
        basePos.z - Math.cos(yaw) * Math.cos(pitch) * 55,
      );
      c.lookAt(look);
      targetFov = T.MathUtils.clamp(62 * this.cam.dist, 34, 92);
    } else {
      c.position.copy(basePos);
      // Look nearly level in a canyon, so the walls fill the view.
      c.lookAt(baseLook);
      c.rotateZ(0.028 * Math.sin(d * 0.023) * this.p.bend);
    }
    c.aspect = this.renderer.domElement.clientWidth / this.renderer.domElement.clientHeight;
    c.fov += (targetFov - c.fov) * Math.min(1, dt * 5);
    c.updateProjectionMatrix();
    this.events = this.events.filter((e) => {
      const age = (clock - e.at) / e.life;
      if (!playing || age >= 1) {
        this.releaseEvent(e);
        return false;
      }
      const strength = (1 - age) * e.velocity;
      const base = e.ring ? 18 : e.shape === 'spark' ? 5.4 : 9;
      const size = base * (e.sizeScale ?? 1) * (0.46 + strength) * (1 + metrics.rms * 0.45);
      const sx = e.shape === 'pillar' ? size * 0.78 : size;
      const sy = e.ring ? size * 0.44 : e.shape === 'pillar' ? size * 3.1 : size * 1.65;
      e.star.scale.set(sx, sy, 1);
      e.star.material.opacity = Math.min(1, strength * 2.1);
      if (e.ring) {
        e.ring.scale.setScalar((1 + age * (e.role === 'bass' ? 11 : 17)) * (e.sizeScale ?? 1));
        e.ring.material.opacity = strength;
      } else {
        const drift = e.driftScale ?? 1;
        e.group.position.y += dt * (e.shape === 'spark' ? 8 : 2.7) * drift;
        e.group.position.x += dt * e.side * 2.2 * drift;
      }
      return true;
    });
    if (this.stageScreen) {
      const ahead = d + 46;
      const sx = this.land.path(ahead);
      const sy = y + 7.4 + Math.sin(this.elapsed * 1.35) * 0.45;
      const sz = -ahead;
      this.stageScreen.group.position.set(sx, sy, sz);
      this.stageScreen.group.lookAt(c.position.x, sy - 1.2, c.position.z);
      const pulse = 1 + (metrics.bass || 0) * 0.04;
      this.stageScreen.group.scale.setScalar(pulse);
      if (this.stageScreen.videoEl.readyState >= 2) {
        const vt = this.stageScreen.videoEl.currentTime;
        if (vt !== this.stageScreen.lastTime) {
          this.stageScreen.lastTime = vt;
          this.stageScreen.tex.needsUpdate = true;
        }
      }
    }
    this.air.draw(this.renderer, c, this.elapsed, this.flyer?.root?.position || null, metrics?.bass || 0);
    // Beat-reactive stardust / speed-lines rushing along the flight corridor
    if (this.stardust) {
      const sd = this.stardust;
      const energy = (metrics.rms || 0) * 0.75 + (metrics.high || 0) * 0.45;
      const rush = dt * (playing ? 26 + energy * 72 : 8);
      for (let i = 0; i < sd.count; i++) {
        const m = sd.meta[i];
        m.oz -= rush;
        if (m.oz < -8) {
          m.oz += 148;
          m.ox = (Math.random() - 0.5) * 84;
          m.oy = (Math.random() - 0.25) * 34;
        }
        const zWorld = -(d + m.oz);
        sd.positions[i * 3] = this.land.path(d + m.oz) + m.ox;
        sd.positions[i * 3 + 1] = y + m.oy;
        sd.positions[i * 3 + 2] = zWorld;
      }
      sd.geo.attributes.position.needsUpdate = true;
      sd.mat.opacity = playing ? T.MathUtils.clamp(0.24 + energy * 0.65, 0.2, 0.92) : 0.22;
      sd.mat.size = playing ? 1.15 + energy * 1.65 : 1.05;
    }
    this.flashLevel = Math.max(0, this.flashLevel - dt * 1.45);
    if (!this.reduced && this.quality.bloom && this.bloom) {
      const brightWorld = !this.p.night && (this.p.time === 'day' || this.p.cloudPalace);
      const bloomStrength = (this.p.night ? 0.64 : brightWorld ? 0.24 : 0.36) + (metrics.rms || 0) * 0.28;
      this.bloom.render(this.scene, c, {
        strength: bloomStrength,
        threshold: this.p.night ? 0.5 : brightWorld ? 1.05 : 0.85,
        flash: this.flashLevel,
        vignette: 0.075,
      });
    } else {
      this.renderer.render(this.scene, c);
    }
  }
  dispose() {
    this.bloom?.dispose();
    if (this.stardust) {
      this.stardust.geo.dispose();
      this.stardust.mat.dispose();
      this.stardust.points.removeFromParent();
      this.stardust = null;
    }
    this.setStageVideo(null, false);
    this.flyer?.dispose();
    this.events.forEach((e) => this.releaseEvent(e));
    for (const group of this.chunks.values()) group.release();
    this.terrain.dispose();
    this.air.dispose();
    this.map.dispose();
    this.ring.dispose();
    this.scene.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    this.scene.clear();
  }
}
export const createWorld = (renderer, description, quality) => new Flight(renderer, description, quality);
