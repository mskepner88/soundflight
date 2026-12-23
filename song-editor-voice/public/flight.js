import * as T from '/vendor/three.module.js';
import { landscape } from './landscape.js';
import { atmosphere } from './atmosphere.js';
import { terrain, span } from './terrain.js';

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
  constructor(renderer, description) {
    this.renderer = renderer;
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(63, renderer.domElement.clientWidth / renderer.domElement.clientHeight, 0.15, 1400);
    this.camera.rotation.order = 'YXZ';
    this.p = description;
    this.land = landscape(description);
    this.air = atmosphere(this.scene, description);
    this.terrain = terrain(description, this.land);
    this.chunks = new Map();
    this.distance = 0;
    this.elapsed = 0;
    this.events = [];
    this.map = glowMap();
    this.ring = new T.RingGeometry(0.955, 1, 64);
    this.serial = 0;
    this.slowFrames = 0;
    this.reduced = renderer.getPixelRatio() < 0.9;
    this.loadSections();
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
    const role = track.role,
      pitch = note.midi,
      velocity = note.velocity ?? 0.8;
    const low = role === 'bass' || (role === 'drums' && pitch === 36);
    const side = (this.serial++ % 2) * 2 - 1;
    const s = this.distance + (low ? Math.max(76, this.p.height * 3.5) : 54) + (pitch % 7) * 2;
    const dx =
      role === 'drums' ? (low ? 0 : side * 12) : role === 'bass' ? side * 5 : ((pitch % 24) - 11.5) * 1.25;
    const x = this.land.path(s) + dx;
    const y = low
      ? Math.max(0.6, this.land.ground(x, s) + 0.7)
      : this.p.height + (role === 'drums' ? -4 : T.MathUtils.clamp((pitch - 65) * 0.48, -8, 10));
    const color = hues[role] || hues.lead;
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
      velocity,
      at,
      life: low ? 0.8 : Math.min(1.55, 0.46 + duration),
      side,
    });
    if (this.events.length > 100) this.releaseEvent(this.events.shift());
  }
  releaseEvent(e) {
    e.star.material.dispose();
    e.ring?.material.dispose();
    e.group.removeFromParent();
  }
  frame({ dt, clock, playing, metrics, speed, zoom }) {
    // Reduce detail only after sustained slow frames, including CPU-only WebGL.
    if (!this.reduced && dt > 0.072 && ++this.slowFrames >= 10) {
      this.reduced = true;
      this.renderer.setPixelRatio(0.65);
      
      this.section = undefined;
      this.air.reduce();
    } else if (dt <= 0.072) this.slowFrames = 0;
    this.elapsed += dt;
    this.distance += dt * 16 * this.p.speed * speed;
    this.loadSections();
    const d = this.distance,
      c = this.camera;
    const y = this.p.height + Math.sin(d * 0.025) * 1.65 + Math.sin(d * 0.009) * 1.4;
    c.position.set(this.land.path(d), y, -d);
    // Look nearly level in a canyon, so the walls fill the view.
    const drop = this.p.canyon ? 3 : 9;
    c.lookAt(this.land.path(d + 55), y - drop - (this.p.height - 15) * 0.22, -d - 55);
    c.rotateZ(0.028 * Math.sin(d * 0.023) * this.p.bend);
    c.aspect = this.renderer.domElement.clientWidth / this.renderer.domElement.clientHeight;
    c.fov += (62 + (zoom - 1) * 14 - c.fov) * Math.min(1, dt * 5);
    c.updateProjectionMatrix();
    this.events = this.events.filter((e) => {
      const age = (clock - e.at) / e.life;
      if (!playing || age >= 1) {
        this.releaseEvent(e);
        return false;
      }
      const strength = (1 - age) * e.velocity;
      const size = (e.ring ? 18 : e.role === 'arp' ? 5.4 : 9) * (0.46 + strength) * (1 + metrics.rms * 0.45);
      e.star.scale.set(size, e.ring ? size * 0.44 : e.role === 'harmony' ? size * 3 : size * 1.65, 1);
      e.star.material.opacity = Math.min(1, strength * 2.1);
      if (e.ring) {
        e.ring.scale.setScalar(1 + age * (e.role === 'bass' ? 11 : 17));
        e.ring.material.opacity = strength;
      } else {
        e.group.position.y += dt * (e.role === 'arp' ? 8 : 2.7);
        e.group.position.x += dt * e.side * 2.2;
      }
      return true;
    });
    this.air.draw(this.renderer, c, this.elapsed);
    this.renderer.render(this.scene, c);
  }
  dispose() {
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
export const createWorld = (renderer, description) => new Flight(renderer, description);
