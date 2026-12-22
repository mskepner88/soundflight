// Soundflight modified the Helium visualizer. See NOTICES.md at the project root.
// Full-screen Three.js 3D Neon Tunnel Visualizer for Helium · 3D Composer Studio
// Supports user customization for camera zoom (zoom out / zoom in), tunnel speed,
// color palettes + custom accent colors + color cycling, ring/note/core 3D shapes,
// wireframe mode, and individual scene layer toggles.

import * as THREE from '/vendor/three.module.js';

export const VISUAL_PALETTES = {
  magenta_cyan: {
    label: 'Magenta / Cyan',
    bg: 0x05020f,
    fog: 0x070316,
    ringA: 0xff2bd6,
    ringB: 0x3b82ff,
    highway: 0x00f0ff,
    slab: 0xa855f7,
    core: 0xff66f0,
  },
  disco_gold: {
    label: 'Disco Gold',
    bg: 0x070312,
    fog: 0x090418,
    ringA: 0xff2bb5,
    ringB: 0x38bdf8,
    highway: 0x00f7ff,
    slab: 0xffd166,
    core: 0xffe066,
  },
  purple_blue: {
    label: 'Midnight Synthwave',
    bg: 0x040312,
    fog: 0x06051c,
    ringA: 0x8b5cf6,
    ringB: 0x2563eb,
    highway: 0x38bdf8,
    slab: 0xc084fc,
    core: 0x818cf8,
  },
  neon_emerald: {
    label: 'Neon Emerald',
    bg: 0x020d0c,
    fog: 0x041614,
    ringA: 0x10b981,
    ringB: 0x06b6d4,
    highway: 0x34d399,
    slab: 0x22d3ee,
    core: 0x6ee7b7,
  },
  sunset_vapor: {
    label: 'Sunset Vaporwave',
    bg: 0x120416,
    fog: 0x1a0620,
    ringA: 0xff5e7e,
    ringB: 0xff9f43,
    highway: 0xfeca57,
    slab: 0xff6b9d,
    core: 0xffb142,
  },
  solar_flare: {
    label: 'Solar Flare',
    bg: 0x120503,
    fog: 0x1c0804,
    ringA: 0xff4500,
    ringB: 0xffb703,
    highway: 0xffd166,
    slab: 0xfb8500,
    core: 0xffe66d,
  },
  arctic_ice: {
    label: 'Arctic Ice',
    bg: 0x020914,
    fog: 0x041124,
    ringA: 0x7dd3fc,
    ringB: 0xe0f2fe,
    highway: 0x38bdf8,
    slab: 0x93c5fd,
    core: 0xf0f9ff,
  },
  mono_chrome: {
    label: 'Monochrome Noir',
    bg: 0x050507,
    fog: 0x09090d,
    ringA: 0xf8fafc,
    ringB: 0x64748b,
    highway: 0xe2e8f0,
    slab: 0x94a3b8,
    core: 0xffffff,
  },
};

export const RING_SHAPES = ['torus', 'hexagon', 'triangle', 'square', 'octagon'];
export const NOTE_SHAPES = ['box', 'sphere', 'octahedron', 'pyramid', 'torus'];
export const CORE_SHAPES = ['sphere', 'icosahedron', 'torus_knot', 'octahedron'];

function isValidHexColor(val) {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());
}

function buildRingGeometry(shape) {
  switch (shape) {
    case 'triangle':
      return new THREE.TorusGeometry(8.5, 0.095, 10, 3);
    case 'square':
      return new THREE.TorusGeometry(8.4, 0.095, 10, 4);
    case 'hexagon':
      return new THREE.TorusGeometry(8.3, 0.09, 10, 6);
    case 'octagon':
      return new THREE.TorusGeometry(8.25, 0.088, 10, 8);
    case 'torus':
    default:
      return new THREE.TorusGeometry(8.2, 0.085, 12, 72);
  }
}

function buildCoreGeometry(shape) {
  switch (shape) {
    case 'icosahedron':
      return new THREE.IcosahedronGeometry(3.0, 0);
    case 'torus_knot':
      return new THREE.TorusKnotGeometry(2.1, 0.55, 84, 14);
    case 'octahedron':
      return new THREE.OctahedronGeometry(3.1, 0);
    case 'sphere':
    default:
      return new THREE.SphereGeometry(2.8, 28, 28);
  }
}

function buildNoteGeometry(shape, w, h, d) {
  const radius = Math.max(0.24, Math.min(1.1, (w + h) * 0.42));
  switch (shape) {
    case 'sphere':
      return new THREE.SphereGeometry(radius, 14, 12);
    case 'octahedron':
      return new THREE.OctahedronGeometry(radius * 1.15, 0);
    case 'pyramid':
      return new THREE.ConeGeometry(radius * 1.1, Math.max(0.55, h * 2.2), 4);
    case 'torus':
      return new THREE.TorusGeometry(radius * 0.9, Math.max(0.08, radius * 0.25), 8, 20);
    case 'box':
    default:
      return new THREE.BoxGeometry(w, h, d);
  }
}

export class StudioVisualizer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(VISUAL_PALETTES.magenta_cyan.bg);
    this.scene.fog = new THREE.FogExp2(VISUAL_PALETTES.magenta_cyan.fog, 0.0155);

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 260);
    this.camera.position.set(0, 1.35, 9.5);
    this.currentZoom = 1.0;

    // Lighting
    this.ambientLight = new THREE.AmbientLight(0x8866ff, 0.8);
    this.scene.add(this.ambientLight);
    this.pointLightA = new THREE.PointLight(0xff2bd6, 45, 70);
    this.pointLightA.position.set(-8, 6, -10);
    this.scene.add(this.pointLightA);
    this.pointLightB = new THREE.PointLight(0x00f0ff, 45, 70);
    this.pointLightB.position.set(8, -2, -24);
    this.scene.add(this.pointLightB);

    this.visualState = {
      palette: 'magenta_cyan',
      intensity: 0.72,
      showGoldDiscs: false,
      showBlockClusters: false,
      showSlabs: true,
      showWaveform: true,
      showStarfield: true,
      tunnelSpeed: 1.0,
      cameraZoom: 1.0,
      coreGlow: 0.65,
      ringShape: 'torus',
      noteShape: 'box',
      coreShape: 'sphere',
      wireframe: false,
      colorCycle: false,
      customPrimaryColor: '',
      customSecondaryColor: '',
    };

    this.activeRingShape = 'torus';
    this.activeCoreShape = 'sphere';
    this.activeWireframe = false;

    this.targetPalette = VISUAL_PALETTES.magenta_cyan;
    this.currentRingA = new THREE.Color(VISUAL_PALETTES.magenta_cyan.ringA);
    this.currentRingB = new THREE.Color(VISUAL_PALETTES.magenta_cyan.ringB);
    this.currentHighway = new THREE.Color(VISUAL_PALETTES.magenta_cyan.highway);
    this._tmpColorA = new THREE.Color();
    this._tmpColorB = new THREE.Color();
    this._tmpHighway = new THREE.Color();
    this._tmpSlab = new THREE.Color();
    this._tmpCore = new THREE.Color();
    this._tmpBg = new THREE.Color();
    this._tmpFog = new THREE.Color();

    this.rings = [];
    this.ringGeometry = null;
    this.highwayRails = [];
    this.slabs = [];
    this.goldDiscs = [];
    this.blockClusters = [];
    this.waveDashes = [];
    this.highwayBlocks = [];
    this.starfield = null;
    this.coreGroup = null;

    this._buildTunnelRings();
    this._buildHighwayRails();
    this._buildFloatingSlabs();
    this._buildWaveformDashes();
    this._buildGoldDiscs();
    this._buildBlockClusters();
    this._buildBrightCore();
    this._buildStarfield();

    this.clock = new THREE.Clock();
    this._onResize = () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', this._onResize);
  }

  _buildTunnelRings() {
    const count = 28;
    const spacing = 4.2;
    this.ringGeometry = buildRingGeometry(this.activeRingShape);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xff2bd6 : 0x3b82ff,
        transparent: true,
        opacity: 0.72,
        wireframe: this.activeWireframe,
      });
      const mesh = new THREE.Mesh(this.ringGeometry, mat);
      mesh.position.z = -i * spacing;
      mesh.userData = { index: i, baseScale: 1 + (i % 3) * 0.03 };
      this.scene.add(mesh);
      this.rings.push(mesh);
    }
    this.ringSpan = count * spacing;
  }

  _applyRingShape(shape) {
    const clean = RING_SHAPES.includes(shape) ? shape : 'torus';
    if (clean === this.activeRingShape) return;
    this.activeRingShape = clean;
    const nextGeo = buildRingGeometry(clean);
    const prevGeo = this.ringGeometry;
    this.ringGeometry = nextGeo;
    for (const ring of this.rings) {
      ring.geometry = nextGeo;
    }
    if (prevGeo) prevGeo.dispose();
  }

  _applyCoreShape(shape) {
    const clean = CORE_SHAPES.includes(shape) ? shape : 'sphere';
    if (clean === this.activeCoreShape || !this.coreSphere) return;
    this.activeCoreShape = clean;
    const nextGeo = buildCoreGeometry(clean);
    const prevGeo = this.coreSphere.geometry;
    this.coreSphere.geometry = nextGeo;
    if (prevGeo) prevGeo.dispose();
  }

  _applyWireframe(enabled) {
    const wf = Boolean(enabled);
    if (wf === this.activeWireframe) return;
    this.activeWireframe = wf;
    for (const ring of this.rings) ring.material.wireframe = wf;
    for (const slab of this.slabs) slab.material.wireframe = wf;
    for (const disc of this.goldDiscs) disc.material.wireframe = wf;
    for (const cube of this.blockClusters) cube.material.wireframe = wf;
    for (const block of this.highwayBlocks) block.material.wireframe = wf;
    if (this.coreSphere) this.coreSphere.material.wireframe = wf;
    if (this.coreHalo) this.coreHalo.material.wireframe = wf;
  }

  _buildHighwayRails() {
    const railGeo = new THREE.BoxGeometry(0.08, 0.04, 130);
    const railMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.45,
    });
    this.railMat = railMat;
    [-3.6, -1.8, 0, 1.8, 3.6].forEach((x) => {
      const rail = new THREE.Mesh(railGeo, railMat);
      rail.position.set(x, -2.55, -55);
      this.scene.add(rail);
      this.highwayRails.push(rail);
    });
  }

  _buildFloatingSlabs() {
    const geo = new THREE.BoxGeometry(2.6, 0.16, 4.4);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xa855f7,
        emissive: 0x4c1d95,
        emissiveIntensity: 0.7,
        roughness: 0.25,
        metalness: 0.65,
        transparent: true,
        opacity: 0.75,
      });
      const slab = new THREE.Mesh(geo, mat);
      const side = i % 2 === 0 ? -1 : 1;
      slab.position.set(
        side * (5.2 + (i % 3) * 1.4),
        -1.5 + ((i * 1.7) % 6.2),
        -i * 6.5 - 6,
      );
      slab.rotation.z = side * 0.22;
      slab.userData = { side, phase: i * 0.7 };
      this.scene.add(slab);
      this.slabs.push(slab);
    }
  }

  _buildWaveformDashes() {
    const count = 32;
    const geo = new THREE.CapsuleGeometry(0.08, 0.42, 4, 8);
    geo.rotateZ(Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x00f7ff : 0xff5ce6,
        transparent: true,
        opacity: 0.85,
      });
      const dash = new THREE.Mesh(geo, mat);
      const x = ((i / (count - 1)) - 0.5) * 11.5;
      dash.position.set(x, 2.2, -16 - Math.sin(i * 0.4) * 3.5);
      dash.userData = { baseX: x, idx: i };
      this.scene.add(dash);
      this.waveDashes.push(dash);
    }
  }

  _buildGoldDiscs() {
    const geo = new THREE.CylinderGeometry(1.15, 1.15, 0.1, 32);
    geo.rotateX(Math.PI / 2);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffd166,
        emissive: 0xd97706,
        emissiveIntensity: 0.9,
        metalness: 0.9,
        roughness: 0.15,
        transparent: true,
        opacity: 0.0,
      });
      const disc = new THREE.Mesh(geo, mat);
      const angle = (i / 14) * Math.PI * 2;
      disc.position.set(Math.cos(angle) * 5.6, Math.sin(angle) * 4.2 + 0.5, -18 - i * 6.5);
      disc.userData = { angle, radius: 5.2 + (i % 3) * 0.8, speed: 0.4 + (i % 4) * 0.15 };
      this.scene.add(disc);
      this.goldDiscs.push(disc);
    }
  }

  _buildBlockClusters() {
    const geo = new THREE.BoxGeometry(0.55, 0.55, 0.55);
    for (let i = 0; i < 36; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xbae6fd,
        emissiveIntensity: 0.85,
        roughness: 0.2,
        transparent: true,
        opacity: 0.0,
      });
      const cube = new THREE.Mesh(geo, mat);
      const angle = (i / 36) * Math.PI * 4;
      const r = 3.2 + (i % 5) * 0.95;
      cube.position.set(Math.cos(angle) * r, Math.sin(angle) * r + 0.5, -14 - i * 2.8);
      cube.userData = { angle, r, rotSpeed: 0.6 + (i % 4) * 0.35 };
      this.scene.add(cube);
      this.blockClusters.push(cube);
    }
  }

  _buildBrightCore() {
    this.coreGroup = new THREE.Group();
    this.coreGroup.position.set(0, 0.4, -78);

    const sphereGeo = buildCoreGeometry(this.activeCoreShape);
    const sphereMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      wireframe: this.activeWireframe,
    });
    this.coreSphere = new THREE.Mesh(sphereGeo, sphereMat);
    this.coreGroup.add(this.coreSphere);

    const haloGeo = new THREE.TorusGeometry(4.5, 0.22, 16, 64);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xff66f0,
      transparent: true,
      opacity: 0.72,
      wireframe: this.activeWireframe,
    });
    this.coreHalo = new THREE.Mesh(haloGeo, haloMat);
    this.coreGroup.add(this.coreHalo);

    this.scene.add(this.coreGroup);
  }

  _buildStarfield() {
    const count = 420;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 48;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 36;
      positions[i * 3 + 2] = -Math.random() * 130;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x93c5fd,
      size: 0.14,
      transparent: true,
      opacity: 0.65,
    });
    this.starfield = new THREE.Points(geo, mat);
    this.scene.add(this.starfield);
  }

  updateVisualState(visuals) {
    if (!visuals) return;
    this.visualState = { ...this.visualState, ...visuals };
    this.targetPalette = VISUAL_PALETTES[this.visualState.palette] || VISUAL_PALETTES.magenta_cyan;
    if (visuals.ringShape) this._applyRingShape(visuals.ringShape);
    if (visuals.coreShape) this._applyCoreShape(visuals.coreShape);
    if (typeof visuals.wireframe === 'boolean') this._applyWireframe(visuals.wireframe);
  }

  spawnNoteBlock(track, note) {
    const role = track?.role || 'harmony';
    const midi = note?.midi ?? 62;
    const normPitch = Math.max(0, Math.min(1, (midi - 36) / 52));

    let x = (normPitch - 0.5) * 6.4;
    let y = -2.25;
    let w = 0.85;
    let h = 0.34;
    let d = Math.max(0.7, (note?.durationBeats || 0.25) * 2.2);
    let color = this.currentHighway.getHex();

    if (role === 'drums') {
      if (midi === 36) {
        x = 0;
        w = 3.2;
        h = 0.16;
        d = 0.9;
        color = this.currentRingA.getHex();
      } else {
        x = midi === 46 ? 3.1 : -3.1;
        w = 0.55;
        h = 0.22;
        d = 0.5;
        color = 0xffffff;
      }
    } else if (role === 'bass') {
      x = ((midi % 5) - 2) * 1.1;
      y = -2.32;
      w = 1.35;
      h = 0.42;
      color = this.currentRingA.getHex();
    } else if (role === 'arp') {
      y = -0.3 + normPitch * 2.4;
      w = 0.45;
      h = 0.45;
      d = 0.45;
      color = 0xffe066;
    } else if (role === 'lead') {
      y = 0.6 + normPitch * 2.2;
      w = 0.68;
      h = 0.32;
      d = Math.max(1.2, (note?.durationBeats || 0.5) * 2.8);
      color = this.currentHighway.getHex();
    }

    const shape = NOTE_SHAPES.includes(this.visualState.noteShape) ? this.visualState.noteShape : 'box';
    const geo = buildNoteGeometry(shape, w, h, d);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      wireframe: this.activeWireframe,
    });
    const block = new THREE.Mesh(geo, mat);
    block.position.set(x, y, -74);
    block.userData = { spin: shape !== 'box' ? 1.4 : 0 };
    this.scene.add(block);
    this.highwayBlocks.push(block);

    if (this.highwayBlocks.length > 90) {
      const oldest = this.highwayBlocks.shift();
      this.scene.remove(oldest);
      oldest.geometry.dispose();
      oldest.material.dispose();
    }
  }

  _resolveTargetColors(t) {
    this._tmpColorA.setHex(this.targetPalette.ringA);
    this._tmpColorB.setHex(this.targetPalette.ringB);
    this._tmpHighway.setHex(this.targetPalette.highway);
    this._tmpSlab.setHex(this.targetPalette.slab);
    this._tmpCore.setHex(this.targetPalette.core);
    this._tmpBg.setHex(this.targetPalette.bg);
    this._tmpFog.setHex(this.targetPalette.fog);

    if (isValidHexColor(this.visualState.customPrimaryColor)) {
      this._tmpColorA.set(this.visualState.customPrimaryColor);
      this._tmpCore.set(this.visualState.customPrimaryColor);
    }
    if (isValidHexColor(this.visualState.customSecondaryColor)) {
      this._tmpColorB.set(this.visualState.customSecondaryColor);
      this._tmpHighway.set(this.visualState.customSecondaryColor);
      this._tmpSlab.set(this.visualState.customSecondaryColor);
    }

    if (this.visualState.colorCycle) {
      const shift = (t * 0.06) % 1;
      this._tmpColorA.offsetHSL(shift, 0, 0);
      this._tmpColorB.offsetHSL(shift, 0, 0);
      this._tmpHighway.offsetHSL(shift, 0, 0);
      this._tmpCore.offsetHSL(shift, 0, 0);
    }
  }

  // A single instanced mesh for the upcoming two bars, anchored to transport
  // time. Each part has its own lane, with note lengths drawn along depth.
  projectScore(state, beat) {
    if (!state) {
      if (this.score) this.score.visible = false;
      return;
    }
    if (!this.score) {
      this.score = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 512);
      this.score.frustumCulled = false;
      this.scoreMatrix = new THREE.Matrix4();
      this.scoreColor = new THREE.Color();
      this.scene.add(this.score);
    }
    const mesh = this.score;
    const tracks = Object.values(state.tracks);
    const solo = tracks.some(t => t.solo);
    const parts = tracks.filter(t => !t.muted && (!solo || t.solo) && t.notes?.length);
    const length = state.bars * 4;
    let count = 0;
    for (const [lane, track] of parts.entries()) {
      const x = (lane - (parts.length - 1) / 2) * 2.4;
      this.scoreColor.setHSL((0.5 + lane * 0.19) % 1, 0.9, 0.65);
      for (const note of track.notes) {
        const distance = (note.startBeat - beat + length) % length;
        if (distance > 8 || count >= mesh.instanceMatrix.count) continue;
        const depth = Math.max(0.2, note.durationBeats * 5.8);
        const offset = (note.midi % 12 - 5.5) * 0.15;
        this.scoreMatrix.makeScale(0.15, 0.1 + note.velocity * 0.24, depth);
        this.scoreMatrix.setPosition(x + offset, -2 + (note.midi - 48) * 0.045, 2 - distance * 6 - depth / 2);
        mesh.setMatrixAt(count, this.scoreMatrix);
        mesh.setColorAt(count++, this.scoreColor);
      }
    }
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  render(metrics) {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    const bass = metrics?.bass || 0;
    const mid = metrics?.mid || 0;
    const high = metrics?.high || 0;
    const beatPulse = Math.pow(1 - (metrics?.beatPhase || 0), 3);

    this._resolveTargetColors(t);

    // Smooth palette & custom color transitions
    this.currentRingA.lerp(this._tmpColorA, dt * 3.0);
    this.currentRingB.lerp(this._tmpColorB, dt * 3.0);
    this.currentHighway.lerp(this._tmpHighway, dt * 3.0);
    this.scene.background.lerp(this._tmpBg, dt * 2.2);
    this.scene.fog.color.lerp(this._tmpFog, dt * 2.2);
    if (this.railMat) this.railMat.color.copy(this.currentHighway);

    // Speed control (0.0x frozen .. 3.0x warp)
    const speedMult = Math.max(0, Math.min(3.0, Number(this.visualState.tunnelSpeed ?? 1.0)));
    const speed = (16 + bass * 14) * speedMult;

    // Smooth camera zoom control (0.5x zoomed in .. 1.0x default .. 2.5x zoomed out panorama)
    const targetZoom = Math.max(0.5, Math.min(2.5, Number(this.visualState.cameraZoom ?? 1.0)));
    this.currentZoom += (targetZoom - this.currentZoom) * Math.min(1, dt * 5.0);
    const camZ = 9.5 + (this.currentZoom - 1.0) * 11.5;
    const camYBase = 1.35 + Math.max(0, this.currentZoom - 1.0) * 2.1;
    const targetFov = 68 + (this.currentZoom - 1.0) * 11;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
    // Ease fog density slightly when zoomed out so distant tunnel rings stay crisp and luminous
    this.scene.fog.density = Math.max(0.0085, 0.0155 - Math.max(0, this.currentZoom - 1.0) * 0.0042);

    // Subtle floating camera sway
    this.camera.position.x = Math.sin(t * 0.42) * 0.65;
    this.camera.position.y = camYBase + Math.cos(t * 0.65) * 0.28 + bass * 0.25;
    this.camera.position.z = camZ;
    this.camera.lookAt(0, 0.15, -35);

    const despawnZ = Math.max(12, camZ + 3.5);

    // Tunnel rings rushing forward
    for (const ring of this.rings) {
      ring.position.z += speed * dt;
      if (ring.position.z > despawnZ) {
        ring.position.z -= this.ringSpan;
      }
      const idx = ring.userData.index;
      ring.material.color.copy(idx % 2 === 0 ? this.currentRingA : this.currentRingB);
      const s = ring.userData.baseScale + bass * 0.18 + beatPulse * 0.06;
      ring.scale.set(s, s, 1);
      ring.rotation.z = t * (0.12 + 0.08 * speedMult) * (idx % 2 === 0 ? 1 : -1);
    }

    // Receding MIDI note highway blocks
    for (let i = this.highwayBlocks.length - 1; i >= 0; i--) {
      const b = this.highwayBlocks[i];
      b.position.z += speed * 1.45 * dt;
      if (b.userData.spin) {
        b.rotation.x += dt * b.userData.spin;
        b.rotation.y += dt * b.userData.spin * 0.9;
      }
      if (b.position.z > despawnZ + 2) {
        this.scene.remove(b);
        b.geometry.dispose();
        b.material.dispose();
        this.highwayBlocks.splice(i, 1);
      }
    }

    // Floating side slabs
    const showSlabs = this.visualState.showSlabs !== false;
    for (const slab of this.slabs) {
      slab.visible = showSlabs;
      if (!showSlabs) continue;
      slab.position.z += speed * 0.72 * dt;
      if (slab.position.z > despawnZ) slab.position.z -= 118;
      slab.position.y += Math.sin(t * 1.3 + slab.userData.phase) * 0.008;
      slab.material.color.lerp(this._tmpSlab, dt * 2.5);
      slab.material.emissiveIntensity = 0.5 + mid * 1.4;
    }

    // Melody waveform dashes
    const showWave = this.visualState.showWaveform !== false;
    const wf = metrics?.waveform;
    for (const dash of this.waveDashes) {
      dash.visible = showWave;
      if (!showWave) continue;
      const idx = dash.userData.idx;
      const sample = wf ? (wf[(idx * 3) % wf.length] - 128) / 128 : Math.sin(t * 3 + idx * 0.4) * 0.18;
      dash.position.y = 2.0 + sample * 2.6 + Math.sin(t * 2.2 + idx * 0.3) * 0.22;
      const sc = 0.8 + Math.abs(sample) * 1.6 + high * 0.8;
      dash.scale.set(sc, 0.85 + high * 0.7, 1);
      dash.material.color.copy(idx % 2 === 0 ? this.currentHighway : this.currentRingA);
    }

    // Gold discs (disco / climax layer)
    const targetGoldOpacity = this.visualState.showGoldDiscs ? 0.92 : 0.0;
    for (const disc of this.goldDiscs) {
      disc.material.opacity += (targetGoldOpacity - disc.material.opacity) * dt * 2.2;
      if (disc.material.opacity > 0.01) {
        disc.position.z += speed * 0.55 * dt;
        if (disc.position.z > despawnZ) disc.position.z -= 94;
        disc.rotation.y += dt * (1.2 + high * 2.5);
        disc.rotation.z += dt * 0.5;
        const a = disc.userData.angle + t * disc.userData.speed * 0.35;
        disc.position.x = Math.cos(a) * disc.userData.radius;
        disc.position.y = Math.sin(a) * (disc.userData.radius * 0.68) + 0.4;
      }
    }

    // White block clusters
    const targetClusterOpacity = this.visualState.showBlockClusters ? 0.88 : 0.0;
    for (const cube of this.blockClusters) {
      cube.material.opacity += (targetClusterOpacity - cube.material.opacity) * dt * 2.2;
      if (cube.material.opacity > 0.01) {
        cube.position.z += speed * 0.65 * dt;
        if (cube.position.z > despawnZ) cube.position.z -= 104;
        cube.rotation.x += dt * cube.userData.rotSpeed;
        cube.rotation.y += dt * cube.userData.rotSpeed * 0.8;
        const scale = 0.75 + high * 1.1;
        cube.scale.setScalar(scale);
      }
    }

    // Bright pulsing core at tunnel vanishing point
    const coreScale = (0.9 + bass * 0.85 + beatPulse * 0.35) * (0.65 + (this.visualState.coreGlow ?? 0.65) * 0.6);
    this.coreSphere.scale.setScalar(coreScale);
    this.coreSphere.rotation.y = t * (0.35 + speedMult * 0.25);
    this.coreSphere.rotation.x = t * 0.18;
    this.coreHalo.scale.setScalar(coreScale * 1.12);
    this.coreHalo.rotation.z = t * (0.5 + speedMult * 0.4);
    this.coreHalo.material.color.lerp(this._tmpCore, dt * 2.8);

    // Subtle starfield drift
    if (this.starfield) {
      this.starfield.visible = this.visualState.showStarfield !== false;
      this.starfield.rotation.z = t * (0.015 + 0.025 * speedMult);
    }

    this.pointLightA.color.copy(this.currentRingA);
    this.pointLightB.color.copy(this.currentHighway);

    this.renderer.render(this.scene, this.camera);
  }
}
