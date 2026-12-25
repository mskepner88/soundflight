import * as T from './vendor/three.module.js';
import { describeFlyer } from './flyer-spec.js';
import { evalStunt, pickAutoStunt, signaturePowerForKind, stuntById } from './flyer-stunts.js';
import { resolveQualityConfig, getFlyerPbrMaps, applyCinematicMaterial } from './pbr-textures.js';

const rainbowHex = ['#ff5b7f', '#ff9f43', '#ffe66d', '#55efc4', '#54a0ff', '#b983ff'];
let activeFlyerCtx = null;

// Sharp, fog-immune material with procedural PBR maps, Fresnel rim light, and optional SSS.
function mat(
  color,
  {
    emissive = 0x000000,
    emissiveIntensity = 0.25,
    roughness = 0.34,
    metalness = 0.16,
    side = T.FrontSide,
    transparent = false,
    opacity = 1,
    surface = null,
    sss = 0,
  } = {},
) {
  const ctx = activeFlyerCtx;
  const q = ctx?.quality;
  const lighting = ctx?.lighting;
  const opts = {
    color,
    emissive,
    emissiveIntensity,
    roughness,
    metalness,
    side,
    transparent,
    opacity,
    fog: false,
  };
  let fresnel = 0;
  let sssAmt = sss;
  let cacheTag = 'flyer';
  if (q?.pbr && !transparent && emissiveIntensity < 0.95) {
    const kind = surface === 'fabric' ? 'fabric' : metalness >= 0.35 ? 'metal' : 'organic';
    const maps = getFlyerPbrMaps(kind);
    if (q.normalMaps) {
      opts.normalMap = maps.normalMap;
      const ns = kind === 'metal' ? 0.34 : kind === 'fabric' ? 0.28 : 0.16;
      opts.normalScale = new T.Vector2(ns, ns);
    }
    if (q.roughnessMaps) {
      opts.roughnessMap = maps.roughnessMap;
      // Preserve crisp chrome reflections while letting roughnessMap carve matte contrast
      opts.roughness = Math.max(0.28, Math.min(0.92, roughness * 1.25));
    }
    if (q.fresnel) fresnel = kind === 'metal' ? 0.62 : kind === 'fabric' ? 0.4 : 0.46;
    if (q.sss && surface === 'fabric' && sssAmt <= 0) sssAmt = 0.78;
    cacheTag = `flyer-${kind}`;
  }
  const material = new T.MeshStandardMaterial(opts);
  if (lighting && (fresnel > 0 || (q?.sss && sssAmt > 0))) {
    applyCinematicMaterial(material, lighting, {
      volumetricFog: false,
      fresnel,
      sss: q?.sss ? sssAmt : 0,
      cacheTag,
    });
  }
  return material;
}

// Sculpted glossy eye with pupil + crisp white catchlight so faces read sharply up close.
function makeEye(irisColor = '#18181b', { slit = false, size = 0.075 } = {}) {
  const g = new T.Group();
  const sclera = new T.Mesh(
    new T.SphereGeometry(size, 14, 12),
    mat(irisColor, { emissive: irisColor, emissiveIntensity: irisColor === '#18181b' ? 0 : 0.45, roughness: 0.08, metalness: 0.1 }),
  );
  g.add(sclera);
  if (slit) {
    const pupil = new T.Mesh(
      new T.BoxGeometry(size * 0.34, size * 1.35, size * 0.4),
      mat('#08090d', { roughness: 0.05 }),
    );
    pupil.position.set(0, 0, -size * 0.78);
    g.add(pupil);
  }
  const glint = new T.Mesh(
    new T.SphereGeometry(size * 0.32, 8, 8),
    mat('#ffffff', { emissive: '#ffffff', emissiveIntensity: 1.3, roughness: 0 }),
  );
  glint.position.set(size * 0.26, size * 0.32, -size * 0.8);
  g.add(glint);
  return g;
}

// Sculpted Bezier airfoil feathered wing (replaces boxy slabs with crisp layered swept curves).
function addSculptedWing(parent, side, primaryMat, accentMat, span = 2.8, chord = 1.15, { bat = false } = {}) {
  const root = new T.Group();
  root.position.set(side * 0.4, 0.24, -0.08);

  const shape = new T.Shape();
  shape.moveTo(0, 0);
  if (bat) {
    shape.bezierCurveTo(span * 0.35, chord * 0.32, span * 0.75, chord * 0.18, span, -chord * 0.12);
    shape.quadraticCurveTo(span * 0.82, -chord * 0.65, span * 0.66, -chord * 0.42);
    shape.quadraticCurveTo(span * 0.48, -chord * 0.85, span * 0.32, -chord * 0.55);
    shape.quadraticCurveTo(span * 0.16, -chord * 0.88, 0, -chord * 0.62);
  } else {
    shape.bezierCurveTo(span * 0.3, chord * 0.32, span * 0.72, chord * 0.2, span, -chord * 0.06);
    shape.bezierCurveTo(span * 0.88, -chord * 0.45, span * 0.62, -chord * 0.62, span * 0.38, -chord * 0.68);
    shape.bezierCurveTo(span * 0.2, -chord * 0.72, span * 0.08, -chord * 0.62, 0, -chord * 0.54);
  }
  shape.closePath();

  const geo = new T.ExtrudeGeometry(shape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.025,
    bevelThickness: 0.025,
  });
  geo.rotateX(-Math.PI / 2);
  if (side < 0) geo.scale(-1, 1, 1);

  let wingPrimary = primaryMat;
  let wingAccent = accentMat;
  if (activeFlyerCtx?.quality?.sss && activeFlyerCtx?.lighting) {
    wingPrimary = primaryMat.clone();
    wingAccent = accentMat.clone();
    applyCinematicMaterial(wingPrimary, activeFlyerCtx.lighting, {
      volumetricFog: false,
      fresnel: activeFlyerCtx.quality.fresnel ? 0.55 : 0,
      sss: bat ? 0.92 : 0.78,
      cacheTag: 'flyer-wing',
    });
    applyCinematicMaterial(wingAccent, activeFlyerCtx.lighting, {
      volumetricFog: false,
      fresnel: activeFlyerCtx.quality.fresnel ? 0.58 : 0,
      sss: bat ? 0.92 : 0.82,
      cacheTag: 'flyer-wing-accent',
    });
  }

  const innerMesh = new T.Mesh(geo, wingPrimary);
  root.add(innerMesh);

  // Articulated outer feather tip fan
  const outerPivot = new T.Group();
  outerPivot.position.set(side * span * 0.58, 0.02, -chord * 0.04);
  const featherCount = bat ? 3 : 5;
  for (let i = 0; i < featherCount; i++) {
    const fShape = new T.Shape();
    const fl = span * (0.44 - i * 0.045);
    const fw = chord * (0.14 - i * 0.01);
    fShape.moveTo(0, 0);
    fShape.quadraticCurveTo(fl * 0.55, fw, fl, 0);
    fShape.quadraticCurveTo(fl * 0.55, -fw * 0.75, 0, -fw * 0.5);
    fShape.closePath();
    const fGeo = new T.ExtrudeGeometry(fShape, { depth: 0.025, bevelEnabled: false });
    fGeo.rotateX(-Math.PI / 2);
    if (side < 0) fGeo.scale(-1, 1, 1);
    const feather = new T.Mesh(fGeo, i % 2 === 0 ? wingAccent : wingPrimary);
    feather.position.set(0, -0.01 * i, i * chord * 0.1);
    feather.rotation.y = side * (-0.08 - i * 0.14);
    outerPivot.add(feather);
  }
  root.add(outerPivot);
  parent.add(root);
  return { root, outerPivot, side };
}

// Smooth per-vertex billowing cloth cape (replaces rigid flat boxes with real flowing wind waves!).
function addClothCape(parent, color, width = 1.25, length = 3.0, y = 0.25, z = 0.36) {
  const segX = 10;
  const segZ = 16;
  const geo = new T.PlaneGeometry(width, length, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  // Shift so top edge sits at z=0 and flares gracefully outward toward hem
  const pos = geo.attributes.position;
  const base = new Float32Array(pos.array.length);
  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getZ(i) + length / 2) / length; // 0 at shoulders, 1 at hem
    const flare = 0.52 + u * 0.78;
    const x = pos.getX(i) * flare;
    const pz = u * length;
    const py = -Math.sin(u * Math.PI) * 0.08;
    pos.setXYZ(i, x, py, pz);
    base[i * 3] = x;
    base[i * 3 + 1] = py;
    base[i * 3 + 2] = pz;
  }
  geo.computeVertexNormals();

  const capeMat = mat(color, {
    emissive: color,
    emissiveIntensity: 0.14,
    roughness: 0.56,
    metalness: 0.04,
    side: T.DoubleSide,
    surface: 'fabric',
    sss: 0.85,
  });
  const mesh = new T.Mesh(geo, capeMat);
  mesh.position.set(0, y, z);
  parent.add(mesh);

  return {
    mesh,
    animate(t, energy) {
      const p = geo.attributes.position;
      // Constant phase speed on pre-accumulated animTime t so capes ripple smoothly with zero FM jitter
      for (let i = 0; i < p.count; i++) {
        const bx = base[i * 3];
        const bz = base[i * 3 + 2];
        const u = bz / length;
        const amp = u * u * (0.28 + energy * 0.16);
        const ripple = Math.sin(t * 7.8 - bz * 2.4 + bx * 1.1) * amp + Math.cos(t * 5.1 - bz * 3.6) * amp * 0.35;
        const sway = Math.sin(t * 4.2 - bz * 1.4) * u * 0.18;
        p.setXYZ(i, bx + sway, ripple - u * 0.16, bz);
      }
      p.needsUpdate = true;
      geo.computeVertexNormals();
    },
  };
}

// Smooth tapered tube tail/mane curve that ripples organically.
function makeSpiralHorn(length = 0.92, radius = 0.072, hornMat) {
  const pts = [];
  for (let i = 0; i <= 14; i++) {
    const f = i / 14;
    const r = radius * (1 - f * 0.92) * (1 + 0.12 * Math.sin(f * Math.PI * 10));
    pts.push(new T.Vector2(Math.max(0.004, r), f * length));
  }
  return new T.Mesh(new T.LatheGeometry(pts, 18), hornMat);
}

function buildUnicorn(spec) {
  const root = new T.Group();
  const bodyMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.42 : 0.1, roughness: 0.24, metalness: 0.08 });
  const wingMat = mat(spec.primary, { emissive: spec.accent, emissiveIntensity: 0.18, roughness: 0.28 });
  const hornMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.9, roughness: 0.12, metalness: 0.65 });
  const hoofMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.35, metalness: 0.55, roughness: 0.2 });

  // Sculpted equine torso (barrel chest + tapered waist + rounded hindquarters)
  const torsoPts = [
    new T.Vector2(0.01, -1.02),
    new T.Vector2(0.36, -0.84),
    new T.Vector2(0.49, -0.42),
    new T.Vector2(0.42, 0.05),
    new T.Vector2(0.47, 0.56),
    new T.Vector2(0.38, 0.88),
    new T.Vector2(0.01, 1.04),
  ];
  const torsoGeo = new T.LatheGeometry(torsoPts, 24);
  torsoGeo.rotateX(Math.PI / 2);
  root.add(new T.Mesh(torsoGeo, bodyMat));

  // Graceful arched equine neck & sculpted head
  const neckGroup = new T.Group();
  neckGroup.position.set(0, 0.26, -0.78);
  const neckCurve = new T.CatmullRomCurve3([
    new T.Vector3(0, -0.05, 0.06),
    new T.Vector3(0, 0.34, -0.18),
    new T.Vector3(0, 0.72, -0.44),
  ]);
  neckGroup.add(new T.Mesh(new T.TubeGeometry(neckCurve, 14, 0.23, 14, false), bodyMat));

  const head = new T.Mesh(new T.SphereGeometry(0.24, 18, 14), bodyMat);
  head.scale.set(0.92, 0.95, 1.35);
  head.position.set(0, 0.78, -0.56);
  const muzzle = new T.Mesh(new T.CapsuleGeometry(0.135, 0.3, 8, 14), bodyMat);
  muzzle.rotation.x = 1.32;
  muzzle.position.set(0, 0.68, -0.86);
  neckGroup.add(head, muzzle);

  for (const s of [-1, 1]) {
    const ear = new T.Mesh(new T.ConeGeometry(0.065, 0.26, 10), bodyMat);
    ear.position.set(s * 0.14, 1.02, -0.45);
    ear.rotation.z = s * -0.22;
    ear.rotation.x = -0.15;
    const eye = makeEye('#1a2138', { size: 0.058 });
    eye.position.set(s * 0.19, 0.8, -0.68);
    neckGroup.add(ear, eye);
  }

  if (spec.hasHorn) {
    const horn = makeSpiralHorn(0.95, 0.068, hornMat);
    horn.position.set(0, 0.92, -0.68);
    horn.rotation.x = -0.88;
    neckGroup.add(horn);
  }

  // Flowing sculpted mane blades
  const mane = [];
  for (let i = 0; i < 7; i++) {
    const col = spec.rainbow ? rainbowHex[i % rainbowHex.length] : spec.accent;
    const tuft = new T.Mesh(
      new T.ConeGeometry(0.11, 0.44, 8),
      mat(col, { emissive: col, emissiveIntensity: 0.45, roughness: 0.3 }),
    );
    tuft.rotation.x = 1.15;
    tuft.position.set(0, 0.92 - i * 0.11, -0.34 + i * 0.11);
    neckGroup.add(tuft);
    mane.push(tuft);
  }
  root.add(neckGroup);

  // Articulated galloping legs with tapered cannon bones and golden hooves
  const legs = [];
  for (const [sx, sz, phase] of [
    [-0.27, -0.6, 0],
    [0.27, -0.6, 0.65],
    [-0.27, 0.64, Math.PI],
    [0.27, 0.64, Math.PI + 0.65],
  ]) {
    const hip = new T.Group();
    hip.position.set(sx, -0.2, sz);
    const upper = new T.Mesh(new T.CapsuleGeometry(0.095, 0.38, 6, 12), bodyMat);
    upper.position.set(0, -0.22, 0);
    const lower = new T.Mesh(new T.CapsuleGeometry(0.068, 0.38, 6, 12), bodyMat);
    lower.position.set(0, -0.56, 0.06);
    lower.rotation.x = -0.2;
    const hoof = new T.Mesh(new T.CylinderGeometry(0.075, 0.095, 0.12, 12), hoofMat);
    hoof.position.set(0, -0.8, 0.1);
    hip.add(upper, lower, hoof);
    root.add(hip);
    legs.push({ hip, phase });
  }

  // Flowing multi-strand ribbon tail
  const tail = [];
  let tailHost = new T.Group();
  tailHost.position.set(0, 0.14, 0.96);
  root.add(tailHost);
  for (let i = 0; i < 6; i++) {
    const col = spec.rainbow ? rainbowHex[(i + 1) % rainbowHex.length] : spec.accent;
    const seg = new T.Mesh(
      new T.CapsuleGeometry(0.13 - i * 0.017, 0.36, 6, 12),
      mat(col, { emissive: col, emissiveIntensity: 0.55, roughness: 0.28 }),
    );
    seg.rotation.x = Math.PI / 2;
    seg.position.set(0, 0, 0.2);
    tailHost.add(seg);
    tail.push(tailHost);
    const next = new T.Group();
    next.position.set(0, 0, 0.38);
    tailHost.add(next);
    tailHost = next;
  }

  const wings = spec.hasWings
    ? [
        addSculptedWing(root, -1, wingMat, mat(spec.rainbow ? '#ffe66d' : spec.accent, { emissive: spec.accent, emissiveIntensity: 0.32 }), 2.85, 1.15),
        addSculptedWing(root, 1, wingMat, mat(spec.rainbow ? '#54a0ff' : spec.accent, { emissive: spec.accent, emissiveIntensity: 0.32 }), 2.85, 1.15),
      ]
    : [];

  return {
    root,
    animate(t, energy) {
      const flap = Math.sin(t * 4.8);
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.22 + flap * (0.48 + energy * 0.12));
        w.outerPivot.rotation.z = w.side * Math.sin(t * 4.8 - 0.55) * 0.36;
      }
      for (const l of legs) l.hip.rotation.x = 0.55 + Math.sin(t * 7.2 + l.phase) * 0.55;
      neckGroup.rotation.x = Math.sin(t * 3.6) * 0.07;
      tail.forEach((seg, i) => {
        seg.rotation.y = Math.sin(t * 6.5 - i * 0.6) * 0.22;
        seg.rotation.x = -0.12 + Math.cos(t * 5.2 - i * 0.5) * 0.12;
      });
      mane.forEach((tuft, i) => {
        tuft.rotation.z = Math.sin(t * 8 - i * 0.6) * 0.18;
      });
    },
  };
}

function buildKid(spec) {
  const root = new T.Group();
  const suitMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.42 : 0.16, roughness: 0.32 });
  const bootMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: 0.18, roughness: 0.34 });
  const accentMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.78, roughness: 0.2, metalness: 0.55 });
  const skinMat = mat('#f7cfb0', { roughness: 0.44 });
  const cheekMat = mat('#ff9bb3', { roughness: 0.5, transparent: true, opacity: 0.72 });
  const hairMat = mat(spec.hairColor || '#6b4226', { roughness: 0.48 });

  const body = new T.Group();
  root.add(body);

  // Cute child-proportioned flying torso & flared tunic/shirt
  const torso = new T.Mesh(new T.CapsuleGeometry(0.32, 0.54, 10, 18), suitMat);
  torso.rotation.x = Math.PI / 2;
  torso.scale.set(1.05, 0.85, 1.0);
  body.add(torso);

  // Gleaming golden star emblem on chest/back
  const star = new T.Mesh(new T.OctahedronGeometry(0.16, 0), accentMat);
  star.scale.set(1.15, 0.3, 1.15);
  star.position.set(0, -0.24, -0.06);
  body.add(star);

  // Expressive child head (proportionally larger & warmer than adult hero!)
  const headSize = spec.isToddler ? 0.35 : 0.32;
  const headGroup = new T.Group();
  headGroup.position.set(0, 0.14, -0.68);
  const head = new T.Mesh(new T.SphereGeometry(headSize, 20, 16), skinMat);
  headGroup.add(head);

  // Glossy bright eyes + rosy cheeks + happy smile
  for (const s of [-1, 1]) {
    const eye = makeEye(spec.hairColor === '#f4d36a' ? '#3b82f6' : '#4a2e1b', { size: 0.056 });
    eye.position.set(s * headSize * 0.36, 0.03, -headSize * 0.88);
    const cheek = new T.Mesh(new T.SphereGeometry(0.055, 10, 8), cheekMat);
    cheek.scale.set(1.2, 0.75, 0.45);
    cheek.position.set(s * headSize * 0.54, -0.06, -headSize * 0.74);
    headGroup.add(eye, cheek);
  }

  // Sculpted wind-swept hair (long, medium, or short locks fluttering in flight)
  const crown = new T.Mesh(new T.SphereGeometry(headSize * 1.06, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat);
  crown.position.set(0, 0.04, 0.03);
  crown.rotation.x = 0.25;
  headGroup.add(crown);

  // Swept bangs across forehead
  for (let i = -2; i <= 2; i++) {
    const bang = new T.Mesh(new T.CapsuleGeometry(0.055, spec.hairLength === 'long' ? 0.18 : 0.12, 6, 10), hairMat);
    bang.position.set(i * 0.09, headSize * 0.46, -headSize * 0.74);
    bang.rotation.z = i * -0.18 + 0.12;
    bang.rotation.x = 0.4;
    headGroup.add(bang);
  }

  // Flowing side & back hair locks fluttering in the flight breeze
  const hairStrands = [];
  const strandLen = spec.hairLength === 'long' ? 0.58 : spec.hairLength === 'short' ? 0.22 : 0.48;
  for (let i = -3; i <= 3; i++) {
    const pivot = new T.Group();
    const angle = i * 0.34;
    pivot.position.set(Math.sin(angle) * headSize * 0.86, 0.04 + (3 - Math.abs(i)) * 0.04, Math.cos(angle) * headSize * 0.74);
    const lock = new T.Mesh(new T.CapsuleGeometry(0.068, strandLen, 6, 10), hairMat);
    lock.rotation.x = Math.PI / 2 - 0.12;
    lock.position.set(0, -0.04, strandLen * 0.52);
    pivot.add(lock);
    headGroup.add(pivot);
    hairStrands.push({ pivot, i });
  }
  body.add(headGroup);

  // Joyful outstretched flying arms (airplane/superhero arms!)
  const arms = [];
  for (const s of [-1, 1]) {
    const pivot = new T.Group();
    pivot.position.set(s * 0.34, 0.04, -0.22);
    const arm = new T.Mesh(new T.CapsuleGeometry(0.078, 0.54, 6, 12), suitMat);
    arm.rotation.z = s * -1.1;
    arm.rotation.y = s * 0.45;
    arm.position.set(s * 0.26, 0.02, -0.2);
    const hand = new T.Mesh(new T.SphereGeometry(0.088, 10, 10), skinMat);
    hand.position.set(s * 0.52, 0.05, -0.4);
    pivot.add(arm, hand);
    body.add(pivot);
    arms.push({ pivot, s });
  }

  // Cute kicking flying legs + boots
  const legs = [];
  for (const [sx, phase] of [
    [-0.14, 0],
    [0.14, Math.PI],
  ]) {
    const legGroup = new T.Group();
    legGroup.position.set(sx, -0.02, 0.42);
    const thigh = new T.Mesh(new T.CapsuleGeometry(0.095, 0.38, 6, 12), suitMat);
    thigh.rotation.x = Math.PI / 2;
    thigh.position.set(0, 0, 0.22);
    const boot = new T.Mesh(new T.CapsuleGeometry(0.092, 0.32, 6, 12), bootMat);
    boot.rotation.x = Math.PI / 2;
    boot.position.set(0, -0.02, 0.58);
    legGroup.add(thigh, boot);
    body.add(legGroup);
    legs.push({ legGroup, phase });
  }

  const cape = spec.hasCape ? addClothCape(body, spec.secondary, 0.95, 2.2, 0.22, -0.25) : null;
  const wings = spec.hasWings
    ? [
        addSculptedWing(body, -1, mat('#ffffff', { emissive: spec.accent, emissiveIntensity: 0.3 }), accentMat, 2.1, 0.85),
        addSculptedWing(body, 1, mat('#ffffff', { emissive: spec.accent, emissiveIntensity: 0.3 }), accentMat, 2.1, 0.85),
      ]
    : [];

  return {
    root,
    animate(t, energy) {
      cape?.animate(t, energy);
      for (const { pivot, s } of arms) pivot.rotation.z = s * Math.sin(t * 3.8) * 0.1;
      for (const { legGroup, phase } of legs) legGroup.rotation.x = Math.sin(t * 4.8 + phase) * 0.12;
      for (const { pivot, i } of hairStrands) {
        pivot.rotation.y = Math.sin(t * 6.8 - i * 0.55) * (0.14 + energy * 0.06);
        pivot.rotation.x = Math.cos(t * 6.5 - i * 0.4) * 0.1;
      }
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.2 + Math.sin(t * 5.6) * 0.54);
        w.outerPivot.rotation.z = w.side * Math.sin(t * 5.6 - 0.5) * 0.38;
      }
    },
  };
}

function buildHero(spec) {
  const root = new T.Group();
  const suitMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.42 : 0.14, roughness: 0.28, metalness: 0.26 });
  const bootMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: 0.18, roughness: 0.3, metalness: 0.22 });
  const accentMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.72, roughness: 0.18, metalness: 0.68 });
  const skinMat = mat(spec.hasHelmet ? spec.primary : spec.skinColor || '#f3c6a2', { roughness: 0.42, metalness: spec.hasHelmet ? 0.58 : 0.04 });

  const body = new T.Group();
  root.add(body);

  // V-tapered athletic heroic torso (LatheGeometry)
  const torsoPts = [
    new T.Vector2(0.01, -0.58),
    new T.Vector2(0.42, -0.44),
    new T.Vector2(0.44, -0.18),
    new T.Vector2(0.32, 0.28),
    new T.Vector2(0.35, 0.54),
    new T.Vector2(0.01, 0.64),
  ];
  const torsoGeo = new T.LatheGeometry(torsoPts, 22);
  torsoGeo.rotateX(Math.PI / 2);
  torsoGeo.scale(1.06, 0.66, 1.0);
  body.add(new T.Mesh(torsoGeo, suitMat));

  // Belt with buckle
  const belt = new T.Mesh(new T.CylinderGeometry(0.32, 0.33, 0.16, 18), accentMat);
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1.06, 1, 0.68);
  belt.position.set(0, 0, 0.38);
  body.add(belt);

  // Crisp extruded diamond chest shield crest
  const crestShape = new T.Shape();
  crestShape.moveTo(0, 0.24);
  crestShape.lineTo(0.24, 0.08);
  crestShape.lineTo(0.16, -0.22);
  crestShape.lineTo(-0.16, -0.22);
  crestShape.lineTo(-0.24, 0.08);
  crestShape.closePath();
  const crestGeo = new T.ExtrudeGeometry(crestShape, { depth: 0.06, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015 });
  crestGeo.rotateX(Math.PI / 2);
  const crest = new T.Mesh(crestGeo, accentMat);
  crest.position.set(0, -0.25, -0.22);
  body.add(crest);

  // Sculpted shoulders
  for (const s of [-1, 1]) {
    const sh = new T.Mesh(new T.SphereGeometry(0.18, 14, 12), suitMat);
    sh.position.set(s * 0.44, 0.04, -0.42);
    body.add(sh);
  }

  // Sculpted head + jawline + hair/helmet
  const head = new T.Mesh(new T.SphereGeometry(0.26, 20, 16), skinMat);
  head.scale.set(0.94, 1.0, 1.08);
  head.position.set(0, 0.14, -0.84);
  body.add(head);

  const dreads = [];
  if (spec.hasHelmet) {
    const visor = new T.Mesh(new T.SphereGeometry(0.22, 16, 12), accentMat);
    visor.scale.set(1.12, 0.72, 0.85);
    visor.position.set(0, 0.14, -0.99);
    body.add(visor);
  } else if (spec.hasBroom) {
    const brim = new T.Mesh(new T.CylinderGeometry(0.48, 0.48, 0.045, 22), bootMat);
    brim.position.set(0, 0.34, -0.78);
    const cone = new T.Mesh(new T.ConeGeometry(0.24, 0.68, 16), bootMat);
    cone.position.set(0, 0.68, -0.74);
    cone.rotation.x = 0.22;
    body.add(brim, cone);
  } else if (spec.hasDreads) {
    // Signature full voluminous freeform dreadlocks/locs halo streaming back in the wind!
    const locDark = mat('#241813', { roughness: 0.72 });
    const locWarm = mat('#36241b', { roughness: 0.68 });
    const crownBase = new T.Mesh(new T.IcosahedronGeometry(0.31, 2), locDark);
    crownBase.scale.set(1.16, 1.04, 1.06);
    crownBase.position.set(0, 0.24, -0.77);
    body.add(crownBase);

    // 26 sculpted articulated locs radiating from top, temples, sides, and back
    const locDefs = [
      // Top-crown voluminous burst
      [-0.22, 0.44, -0.84, -0.45, 0.58],
      [-0.1, 0.48, -0.86, -0.22, 0.62],
      [0.02, 0.5, -0.86, 0.05, 0.64],
      [0.14, 0.48, -0.85, 0.28, 0.6],
      [0.24, 0.42, -0.82, 0.48, 0.58],
      // Wide left & right temple/side freeform halo locs (key recognizable silhouette!)
      [-0.32, 0.32, -0.84, -0.75, 0.68],
      [-0.36, 0.2, -0.82, -0.95, 0.72],
      [-0.34, 0.08, -0.78, -0.82, 0.66],
      [-0.28, -0.02, -0.74, -0.62, 0.56],
      [0.32, 0.32, -0.84, 0.75, 0.68],
      [0.36, 0.2, -0.82, 0.95, 0.72],
      [0.34, 0.08, -0.78, 0.82, 0.66],
      [0.28, -0.02, -0.74, 0.62, 0.56],
      // Upper-back streaming locs
      [-0.24, 0.36, -0.68, -0.48, 0.74],
      [-0.12, 0.4, -0.66, -0.2, 0.78],
      [0.0, 0.42, -0.65, 0.0, 0.8],
      [0.12, 0.4, -0.66, 0.2, 0.78],
      [0.24, 0.36, -0.68, 0.48, 0.74],
      // Mid-back shoulder-length locs
      [-0.26, 0.22, -0.62, -0.52, 0.72],
      [-0.14, 0.26, -0.6, -0.25, 0.76],
      [0.0, 0.28, -0.59, 0.0, 0.78],
      [0.14, 0.26, -0.6, 0.25, 0.76],
      [0.26, 0.22, -0.62, 0.52, 0.72],
      // Lower-nape locs
      [-0.16, 0.1, -0.6, -0.3, 0.62],
      [0.0, 0.12, -0.58, 0.0, 0.65],
      [0.16, 0.1, -0.6, 0.3, 0.62],
    ];
    locDefs.forEach(([lx, ly, lz, splay, len], idx) => {
      const pivot = new T.Group();
      pivot.position.set(lx, ly, lz);
      const locMat = idx % 3 === 0 ? locWarm : locDark;
      const seg1 = new T.Mesh(new T.CapsuleGeometry(0.052, len * 0.58, 5, 8), locMat);
      seg1.rotation.x = Math.PI / 2 - 0.18;
      seg1.rotation.z = -splay * 0.42;
      seg1.position.set(splay * 0.14, 0.03, len * 0.28);
      const seg2 = new T.Mesh(new T.CapsuleGeometry(0.044, len * 0.48, 5, 8), locMat);
      seg2.rotation.x = Math.PI / 2 + 0.08;
      seg2.rotation.z = -splay * 0.52;
      seg2.position.set(splay * 0.28, -0.02, len * 0.7);
      pivot.add(seg1, seg2);
      body.add(pivot);
      dreads.push({ pivot, idx });
    });

    // Expressive eyes + dark brows
    for (const s of [-1, 1]) {
      const eye = makeEye('#4d3822', { size: 0.046 });
      eye.position.set(s * 0.098, 0.16, -1.07);
      const brow = new T.Mesh(new T.BoxGeometry(0.11, 0.028, 0.03), locDark);
      brow.position.set(s * 0.1, 0.225, -1.07);
      brow.rotation.z = s * -0.08;
      body.add(eye, brow);
    }
  } else if (spec.hasLongHair) {
    // Graceful long flowing blonde (or custom) hair streaming back past shoulders!
    const hairMat = mat(spec.hairColor || '#f5d778', { emissive: spec.hairColor || '#f5d778', emissiveIntensity: 0.08, roughness: 0.36 });
    const crown = new T.Mesh(new T.SphereGeometry(0.275, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.65), hairMat);
    crown.position.set(0, 0.19, -0.8);
    crown.rotation.x = 0.25;
    body.add(crown);
    for (let i = -4; i <= 4; i++) {
      const pivot = new T.Group();
      const angle = i * 0.28;
      pivot.position.set(Math.sin(angle) * 0.24, 0.18 + (4 - Math.abs(i)) * 0.025, -0.78 + Math.cos(angle) * 0.2);
      const len = 1.05 + (4 - Math.abs(i)) * 0.06;
      const lock = new T.Mesh(new T.CapsuleGeometry(0.062, len, 6, 12), hairMat);
      lock.rotation.x = Math.PI / 2 - 0.1;
      lock.position.set(Math.sin(angle) * 0.08, -0.04, len * 0.5);
      pivot.add(lock);
      body.add(pivot);
      dreads.push({ pivot, idx: i + 5 });
    }
    const cheekMat = mat('#ff9bb3', { roughness: 0.5, transparent: true, opacity: 0.55 });
    for (const s of [-1, 1]) {
      const eye = makeEye('#2563eb', { size: 0.045 });
      eye.position.set(s * 0.092, 0.15, -1.07);
      const cheek = new T.Mesh(new T.SphereGeometry(0.045, 8, 8), cheekMat);
      cheek.scale.set(1.2, 0.7, 0.4);
      cheek.position.set(s * 0.145, 0.09, -1.03);
      body.add(eye, cheek);
    }
  } else {
    const hair = new T.Mesh(new T.SphereGeometry(0.265, 18, 14), mat('#151720', { roughness: 0.55 }));
    hair.position.set(0, 0.2, -0.78);
    body.add(hair);
    for (const s of [-1, 1]) {
      const eye = makeEye('#1e3a5f', { size: 0.042 });
      eye.position.set(s * 0.095, 0.13, -1.07);
      body.add(eye);
    }
  }

  // Close-cropped, neat sculpted beard, trimmed mustache & natural smile
  if (spec.hasBeard && !spec.hasHelmet) {
    const beardMat = mat('#2a1e18', { roughness: 0.72 });
    const jaw = new T.Mesh(new T.SphereGeometry(0.256, 18, 14, 0, Math.PI * 2, Math.PI * 0.57, Math.PI * 0.43), beardMat);
    jaw.scale.set(0.95, 0.96, 1.07);
    jaw.position.set(0, 0.125, -0.845);
    const stache = new T.Mesh(new T.CapsuleGeometry(0.02, 0.11, 4, 8), beardMat);
    stache.rotation.z = Math.PI / 2;
    stache.position.set(0, 0.06, -1.095);
    const smile = new T.Mesh(
      new T.BoxGeometry(0.105, 0.03, 0.024),
      mat('#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.2, roughness: 0.18 }),
    );
    smile.position.set(0, 0.028, -1.1);
    body.add(jaw, stache, smile);
  }

  // Right arm stretched forward heroically + clenched fist
  const rightArm = new T.Mesh(new T.CapsuleGeometry(0.105, 0.96, 8, 14), suitMat);
  rightArm.rotation.x = Math.PI / 2;
  rightArm.position.set(0.42, 0.06, -1.0);
  const fist = new T.Mesh(new T.SphereGeometry(0.13, 12, 12), spec.hasHelmet ? accentMat : skinMat);
  fist.position.set(0.42, 0.06, -1.56);
  body.add(rightArm, fist);

  const leftArm = new T.Mesh(new T.CapsuleGeometry(0.105, 0.82, 8, 14), suitMat);
  leftArm.rotation.x = Math.PI / 2 - 0.14;
  leftArm.rotation.z = 0.24;
  leftArm.position.set(-0.48, -0.02, 0.02);
  body.add(leftArm);

  // Legs + sculpted boots
  const legs = [];
  for (const [sx, dy] of [
    [-0.19, -0.02],
    [0.19, 0.06],
  ]) {
    const legGroup = new T.Group();
    legGroup.position.set(sx, dy, 0.56);
    const thigh = new T.Mesh(new T.CapsuleGeometry(0.125, 0.62, 8, 14), suitMat);
    thigh.rotation.x = Math.PI / 2;
    thigh.position.set(0, 0, 0.36);
    const boot = new T.Mesh(new T.CapsuleGeometry(0.115, 0.54, 8, 14), bootMat);
    boot.rotation.x = Math.PI / 2;
    boot.position.set(0, -0.02, 0.96);
    legGroup.add(thigh, boot);
    body.add(legGroup);
    legs.push(legGroup);
  }

  if (spec.hasHalo) {
    const halo = new T.Mesh(new T.TorusGeometry(0.32, 0.042, 12, 32), accentMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 0.58, -0.82);
    body.add(halo);
  }
  if (spec.hasBroom) {
    const stick = new T.Mesh(new T.CylinderGeometry(0.048, 0.048, 3.2, 12), mat('#784c2b', { roughness: 0.72 }));
    stick.rotation.x = Math.PI / 2;
    stick.position.set(0, -0.26, 0.1);
    const bristles = new T.Mesh(new T.ConeGeometry(0.28, 0.95, 16), mat('#d4a359', { roughness: 0.85 }));
    bristles.rotation.x = -Math.PI / 2;
    bristles.position.set(0, -0.26, 1.85);
    body.add(stick, bristles);
  }
  if (spec.hasBoard) {
    const board = new T.Mesh(new T.CapsuleGeometry(0.42, 1.8, 8, 16), accentMat);
    board.rotation.x = Math.PI / 2;
    board.scale.set(1.15, 0.14, 1);
    board.position.set(0, -0.36, 0.1);
    body.add(board);
  }

  const flames = [];
  if (spec.hasJetpack) {
    for (const sx of [-0.22, 0.22]) {
      const pack = new T.Mesh(new T.CylinderGeometry(0.11, 0.13, 0.65, 14), bootMat);
      pack.rotation.x = Math.PI / 2;
      pack.position.set(sx, 0.28, 0.15);
      const flame = new T.Mesh(
        new T.ConeGeometry(0.13, 0.88, 14),
        mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 1.4, transparent: true, opacity: 0.86 }),
      );
      flame.rotation.x = Math.PI / 2;
      flame.position.set(sx, 0.28, 0.9);
      body.add(pack, flame);
      flames.push(flame);
    }
  }

  const cape = spec.hasCape ? addClothCape(body, spec.secondary, 1.25, 3.1, 0.22, -0.32) : null;
  const wings = spec.hasWings
    ? [
        addSculptedWing(body, -1, mat(spec.primary, { emissive: spec.accent, emissiveIntensity: 0.22 }), accentMat, 2.55, 1.05),
        addSculptedWing(body, 1, mat(spec.primary, { emissive: spec.accent, emissiveIntensity: 0.22 }), accentMat, 2.55, 1.05),
      ]
    : [];

  return {
    root,
    animate(t, energy) {
      cape?.animate(t, energy);
      for (const { pivot, idx } of dreads) {
        pivot.rotation.y = Math.sin(t * 6.4 - idx * 0.48) * (0.13 + energy * 0.05);
        pivot.rotation.x = Math.cos(t * 5.6 - idx * 0.35) * (0.1 + energy * 0.04);
      }
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.2 + Math.sin(t * 5.2) * 0.55);
        w.outerPivot.rotation.z = w.side * Math.sin(t * 5.2 - 0.5) * 0.38;
      }
      legs[0].rotation.x = Math.sin(t * 2.6) * 0.06;
      legs[1].rotation.x = -Math.sin(t * 2.6) * 0.06;
      for (const f of flames) f.scale.set(1, 0.85 + Math.sin(t * 32) * 0.25 + energy * 1.1, 1);
    },
  };
}

function buildCat(spec) {
  const root = new T.Group();
  const furMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.42 : 0.12, roughness: 0.44 });
  const stripeMat = mat(spec.primary, { emissive: '#000000', roughness: 0.58 });
  stripeMat.color.multiplyScalar(0.68);
  const bellyMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.1, roughness: 0.48 });
  const noseMat = mat('#ff8fab', { emissive: '#ff8fab', emissiveIntensity: 0.22, roughness: 0.3 });
  const whiskerMat = mat('#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.35 });

  // Sleek sculpted feline torso
  const torso = new T.Mesh(new T.CapsuleGeometry(0.39, 1.08, 12, 20), furMat);
  torso.rotation.x = Math.PI / 2;
  root.add(torso);

  const belly = new T.Mesh(new T.CapsuleGeometry(0.31, 0.85, 10, 16), bellyMat);
  belly.rotation.x = Math.PI / 2;
  belly.position.set(0, -0.14, 0.02);
  root.add(belly);

  // Subtle dorsal tabby stripes for crisp silhouette definition
  for (let i = -1; i <= 1; i++) {
    const band = new T.Mesh(new T.TorusGeometry(0.36, 0.035, 8, 20, Math.PI), stripeMat);
    band.position.set(0, 0.05, i * 0.3);
    root.add(band);
  }

  // Sculpted cat head + cheeks + pointed ears + slit-pupil catchlight eyes + whiskers
  const headGroup = new T.Group();
  headGroup.position.set(0, 0.18, -0.84);
  const head = new T.Mesh(new T.SphereGeometry(0.41, 20, 16), furMat);
  head.scale.set(1.08, 0.94, 0.96);
  headGroup.add(head);

  const muzzle = new T.Mesh(new T.SphereGeometry(0.17, 14, 12), bellyMat);
  muzzle.scale.set(1.24, 0.78, 0.82);
  muzzle.position.set(0, -0.09, -0.36);
  const nose = new T.Mesh(new T.ConeGeometry(0.065, 0.08, 3), noseMat);
  nose.rotation.x = Math.PI / 2;
  nose.rotation.z = Math.PI;
  nose.position.set(0, -0.04, -0.48);
  headGroup.add(muzzle, nose);

  for (const s of [-1, 1]) {
    const ear = new T.Mesh(new T.ConeGeometry(0.16, 0.4, 10), furMat);
    ear.position.set(s * 0.24, 0.36, -0.02);
    ear.rotation.z = s * -0.26;
    const innerEar = new T.Mesh(new T.ConeGeometry(0.095, 0.26, 10), noseMat);
    innerEar.position.set(s * 0.24, 0.35, -0.09);
    innerEar.rotation.z = s * -0.26;
    const eye = makeEye('#5ee87d', { slit: true, size: 0.082 });
    eye.position.set(s * 0.165, 0.06, -0.36);
    headGroup.add(ear, innerEar, eye);

    for (let i = -1; i <= 1; i++) {
      const w = new T.Mesh(new T.CylinderGeometry(0.008, 0.004, 0.38, 6), whiskerMat);
      w.rotation.z = Math.PI / 2 + s * i * 0.15;
      w.rotation.y = s * -0.22;
      w.position.set(s * 0.29, -0.07 + i * 0.04, -0.37);
      headGroup.add(w);
    }
  }
  root.add(headGroup);

  // Stretched flying paws
  const paws = [];
  for (const [sx, sy, sz, rotX, phase] of [
    [-0.24, -0.04, -0.92, Math.PI / 2 - 0.12, 0],
    [0.24, -0.04, -0.92, Math.PI / 2 - 0.12, 0.6],
    [-0.25, -0.08, 0.92, Math.PI / 2 + 0.15, Math.PI],
    [0.25, -0.08, 0.92, Math.PI / 2 + 0.15, Math.PI + 0.6],
  ]) {
    const pivot = new T.Group();
    pivot.position.set(sx, sy, sz * 0.62);
    const limb = new T.Mesh(new T.CapsuleGeometry(0.088, 0.56, 8, 12), furMat);
    limb.rotation.x = rotX;
    limb.position.set(0, 0, Math.sign(sz) * 0.3);
    const tip = new T.Mesh(new T.SphereGeometry(0.108, 12, 10), bellyMat);
    tip.position.set(0, 0, Math.sign(sz) * 0.62);
    pivot.add(limb, tip);
    root.add(pivot);
    paws.push({ pivot, phase });
  }

  // Smooth sinuous swishing cat tail
  const tail = [];
  let host = new T.Group();
  host.position.set(0, 0.16, 0.82);
  root.add(host);
  for (let i = 0; i < 6; i++) {
    const seg = new T.Mesh(new T.CapsuleGeometry(0.082 - i * 0.007, 0.3, 8, 12), i === 5 ? bellyMat : furMat);
    seg.rotation.x = Math.PI / 2;
    seg.position.set(0, 0, 0.18);
    host.add(seg);
    tail.push(host);
    const next = new T.Group();
    next.position.set(0, 0, 0.34);
    host.add(next);
    host = next;
  }

  const cape = spec.hasCape ? addClothCape(root, spec.secondary, 1.05, 2.55, 0.28, -0.35) : null;
  const wings = spec.hasWings
    ? [
        addSculptedWing(root, -1, furMat, bellyMat, 2.35, 0.95),
        addSculptedWing(root, 1, furMat, bellyMat, 2.35, 0.95),
      ]
    : [];

  return {
    root,
    animate(t, energy) {
      headGroup.rotation.z = Math.sin(t * 2.2) * 0.07;
      for (const p of paws) p.pivot.rotation.x = Math.sin(t * 5.0 + p.phase) * 0.15;
      tail.forEach((seg, i) => {
        seg.rotation.y = Math.sin(t * 4.5 - i * 0.65) * 0.28;
        seg.rotation.x = 0.14 + Math.cos(t * 3.8 - i * 0.55) * 0.14;
      });
      cape?.animate(t, energy);
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.2 + Math.sin(t * 5.6) * 0.55);
        w.outerPivot.rotation.z = w.side * Math.sin(t * 5.6 - 0.5) * 0.38;
      }
    },
  };
}

function buildDog(spec) {
  const root = new T.Group();
  const furMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.42 : 0.12, roughness: 0.46 });
  const earMat = mat(spec.primary, { roughness: 0.54 });
  earMat.color.multiplyScalar(0.8);
  const muzzleMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.08, roughness: 0.5 });
  const collarMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: 0.28, roughness: 0.3 });
  const tagMat = mat('#fbbf24', { emissive: '#fbbf24', emissiveIntensity: 0.72, metalness: 0.75, roughness: 0.18 });
  const noseMat = mat('#15171e', { roughness: 0.16, metalness: 0.25 });

  // Athletic canine torso
  const torso = new T.Mesh(new T.CapsuleGeometry(0.45, 1.22, 12, 20), furMat);
  torso.rotation.x = Math.PI / 2;
  root.add(torso);

  // Collar + gleaming gold tag
  const collar = new T.Mesh(new T.TorusGeometry(0.37, 0.065, 12, 24), collarMat);
  collar.position.set(0, 0.08, -0.62);
  const tag = new T.Mesh(new T.CylinderGeometry(0.11, 0.11, 0.04, 18), tagMat);
  tag.rotation.x = Math.PI / 2;
  tag.position.set(0, -0.34, -0.66);
  root.add(collar, tag);

  // Sculpted canine head + smooth snout + glossy catchlight eyes + curved floppy ears
  const headGroup = new T.Group();
  headGroup.position.set(0, 0.24, -0.94);
  const cranium = new T.Mesh(new T.SphereGeometry(0.4, 20, 16), furMat);
  const snout = new T.Mesh(new T.CapsuleGeometry(0.17, 0.34, 10, 16), muzzleMat);
  snout.rotation.x = Math.PI / 2;
  snout.scale.set(1.15, 1, 0.85);
  snout.position.set(0, -0.09, -0.44);
  const nose = new T.Mesh(new T.SphereGeometry(0.1, 14, 12), noseMat);
  nose.scale.set(1.25, 0.82, 0.9);
  nose.position.set(0, -0.02, -0.7);
  const tongue = new T.Mesh(new T.CapsuleGeometry(0.065, 0.16, 6, 10), mat('#ff6b8a', { roughness: 0.32 }));
  tongue.rotation.x = 0.72;
  tongue.position.set(0.05, -0.22, -0.54);
  headGroup.add(cranium, snout, nose, tongue);

  // Curved teardrop floppy ears (ExtrudeGeometry)
  const earShape = new T.Shape();
  earShape.moveTo(0, 0);
  earShape.bezierCurveTo(0.18, -0.05, 0.24, -0.38, 0.08, -0.54);
  earShape.bezierCurveTo(-0.08, -0.58, -0.14, -0.28, 0, 0);
  const earGeo = new T.ExtrudeGeometry(earShape, { depth: 0.06, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02 });
  const ears = [];
  for (const s of [-1, 1]) {
    const eye = makeEye('#1a1b24', { size: 0.072 });
    eye.position.set(s * 0.18, 0.1, -0.35);
    headGroup.add(eye);

    const earPivot = new T.Group();
    earPivot.position.set(s * 0.34, 0.18, -0.02);
    const ear = new T.Mesh(earGeo, earMat);
    ear.rotation.y = s * (Math.PI / 2 - 0.35);
    earPivot.add(ear);
    headGroup.add(earPivot);
    ears.push({ earPivot, s });
  }
  root.add(headGroup);

  const legs = [];
  for (const [sx, sy, sz, phase] of [
    [-0.28, -0.08, -0.96, 0],
    [0.28, -0.08, -0.96, 0.5],
    [-0.28, -0.1, 0.98, Math.PI],
    [0.28, -0.1, 0.98, Math.PI + 0.5],
  ]) {
    const pivot = new T.Group();
    pivot.position.set(sx, sy, sz * 0.62);
    const limb = new T.Mesh(new T.CapsuleGeometry(0.105, 0.62, 8, 12), furMat);
    limb.rotation.x = Math.PI / 2;
    limb.position.set(0, 0, Math.sign(sz) * 0.34);
    const paw = new T.Mesh(new T.SphereGeometry(0.13, 12, 10), muzzleMat);
    paw.position.set(0, -0.02, Math.sign(sz) * 0.68);
    pivot.add(limb, paw);
    root.add(pivot);
    legs.push({ pivot, phase });
  }

  const tailPivot = new T.Group();
  tailPivot.position.set(0, 0.22, 0.92);
  const tailCurve = new T.CatmullRomCurve3([
    new T.Vector3(0, 0, 0),
    new T.Vector3(0, 0.28, 0.28),
    new T.Vector3(0, 0.52, 0.56),
  ]);
  tailPivot.add(new T.Mesh(new T.TubeGeometry(tailCurve, 12, 0.085, 10, false), furMat));
  root.add(tailPivot);

  const cape = spec.hasCape ? addClothCape(root, spec.secondary, 1.15, 2.75, 0.3, -0.35) : null;
  const wings = spec.hasWings
    ? [
        addSculptedWing(root, -1, furMat, muzzleMat, 2.6, 1.05),
        addSculptedWing(root, 1, furMat, muzzleMat, 2.6, 1.05),
      ]
    : [];

  return {
    root,
    animate(t, energy) {
      tailPivot.rotation.z = Math.sin(t * 10.5) * (0.44 + energy * 0.14);
      for (const { earPivot, s } of ears) {
        earPivot.rotation.z = s * (0.45 + Math.sin(t * 8.5 + s) * (0.2 + energy * 0.08));
        earPivot.rotation.x = 0.35 + Math.cos(t * 7.2) * 0.12;
      }
      for (const l of legs) l.pivot.rotation.x = Math.sin(t * 4.5 + l.phase) * 0.14;
      cape?.animate(t, energy);
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.2 + Math.sin(t * 5.2) * 0.55);
        w.outerPivot.rotation.z = w.side * Math.sin(t * 5.2 - 0.5) * 0.38;
      }
    },
  };
}

function buildDragon(spec) {
  const root = new T.Group();
  const scaleMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.42 : 0.14, roughness: 0.32, metalness: 0.32 });
  const wingMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: 0.32, roughness: 0.38, side: T.DoubleSide });
  const hornMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.88, roughness: 0.18, metalness: 0.5 });

  const torso = new T.Mesh(new T.CapsuleGeometry(0.48, 1.5, 12, 20), scaleMat);
  torso.rotation.x = Math.PI / 2;
  root.add(torso);

  const neck = new T.Group();
  neck.position.set(0, 0.2, -0.9);
  const neckCurve = new T.CatmullRomCurve3([
    new T.Vector3(0, 0, 0),
    new T.Vector3(0, 0.28, -0.45),
    new T.Vector3(0, 0.46, -0.92),
  ]);
  neck.add(new T.Mesh(new T.TubeGeometry(neckCurve, 14, 0.22, 14, false), scaleMat));

  const snout = new T.Mesh(new T.CapsuleGeometry(0.18, 0.52, 8, 12), scaleMat);
  snout.rotation.x = Math.PI / 2;
  snout.scale.set(1.2, 0.85, 1);
  snout.position.set(0, 0.46, -1.16);
  neck.add(snout);
  for (const s of [-1, 1]) {
    const horn = makeSpiralHorn(0.65, 0.06, hornMat);
    horn.position.set(s * 0.18, 0.58, -0.82);
    horn.rotation.x = 0.85;
    horn.rotation.z = s * -0.32;
    const eye = makeEye(spec.accent, { slit: true, size: 0.065 });
    eye.position.set(s * 0.2, 0.52, -1.2);
    neck.add(horn, eye);
  }
  root.add(neck);

  const wings = [
    addSculptedWing(root, -1, scaleMat, wingMat, 3.7, 1.55, { bat: true }),
    addSculptedWing(root, 1, scaleMat, wingMat, 3.7, 1.55, { bat: true }),
  ];

  const tail = [];
  let host = new T.Group();
  host.position.set(0, 0.05, 1.05);
  root.add(host);
  for (let i = 0; i < 6; i++) {
    const seg = new T.Mesh(new T.CapsuleGeometry(0.24 - i * 0.032, 0.48, 8, 12), scaleMat);
    seg.rotation.x = Math.PI / 2;
    seg.position.set(0, 0, 0.28);
    const spike = new T.Mesh(new T.ConeGeometry(0.05, 0.26, 8), hornMat);
    spike.position.set(0, 0.22 - i * 0.02, 0.28);
    host.add(seg, spike);
    tail.push(host);
    const next = new T.Group();
    next.position.set(0, 0, 0.52);
    host.add(next);
    host = next;
  }

  return {
    root,
    animate(t, energy) {
      const f = Math.sin(t * 3.8);
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.18 + f * (0.54 + energy * 0.12));
        w.outerPivot.rotation.z = w.side * Math.sin(t * 3.8 - 0.6) * 0.42;
      }
      neck.rotation.y = Math.sin(t * 2.4) * 0.14;
      tail.forEach((seg, i) => {
        seg.rotation.y = Math.sin(t * 4.8 - i * 0.65) * 0.26;
      });
    },
  };
}

function buildBird(spec) {
  const root = new T.Group();
  const bodyMat = mat(spec.primary, { emissive: spec.fire || spec.neon ? spec.primary : 0x000000, emissiveIntensity: spec.fire || spec.neon ? 0.55 : 0.15, roughness: 0.3 });
  const wingMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: spec.fire ? 0.72 : 0.28, roughness: 0.3 });
  const accentMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.85, roughness: 0.2 });

  const body = new T.Mesh(new T.CapsuleGeometry(0.32, 1.15, 12, 18), bodyMat);
  body.rotation.x = Math.PI / 2;
  root.add(body);

  const head = new T.Mesh(new T.SphereGeometry(0.24, 16, 14), bodyMat);
  head.position.set(0, 0.18, -0.78);
  const beak = new T.Mesh(new T.ConeGeometry(0.09, 0.38, 10), accentMat);
  beak.rotation.x = -Math.PI / 2;
  beak.position.set(0, 0.14, -1.08);
  root.add(head, beak);

  const tailFan = new T.Group();
  tailFan.position.set(0, 0.04, 0.78);
  for (let i = -2; i <= 2; i++) {
    const fShape = new T.Shape();
    const fl = 1.25 + (2 - Math.abs(i)) * 0.28;
    fShape.moveTo(0, 0);
    fShape.quadraticCurveTo(0.14, fl * 0.5, 0, fl);
    fShape.quadraticCurveTo(-0.14, fl * 0.5, 0, 0);
    const fGeo = new T.ExtrudeGeometry(fShape, { depth: 0.03, bevelEnabled: false });
    fGeo.rotateX(Math.PI / 2);
    const feather = new T.Mesh(fGeo, i % 2 === 0 ? accentMat : wingMat);
    feather.position.set(i * 0.16, 0, 0);
    feather.rotation.y = i * 0.16;
    tailFan.add(feather);
  }
  root.add(tailFan);

  const wings = [
    addSculptedWing(root, -1, bodyMat, wingMat, 3.2, 1.2),
    addSculptedWing(root, 1, bodyMat, wingMat, 3.2, 1.2),
  ];

  return {
    root,
    animate(t, energy) {
      const f = Math.sin(t * 4.6);
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.12 + f * (0.52 + energy * 0.12));
        w.outerPivot.rotation.z = w.side * Math.sin(t * 4.6 - 0.55) * 0.38;
      }
      tailFan.rotation.x = Math.sin(t * 3.5) * 0.14;
    },
  };
}

function buildCraft(spec) {
  const root = new T.Group();
  const hullMat = mat(spec.primary, { roughness: 0.2, metalness: 0.8, emissive: spec.neon ? spec.primary : 0x000000, emissiveIntensity: 0.35 });
  const trimMat = mat(spec.secondary, { roughness: 0.3, metalness: 0.65 });
  const glowMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 1.4, roughness: 0.12 });

  const thrusters = [];
  if (spec.isCar) {
    const chassis = new T.Mesh(new T.BoxGeometry(1.5, 0.45, 3.0), hullMat);
    const cabin = new T.Mesh(new T.BoxGeometry(1.18, 0.42, 1.35), trimMat);
    cabin.position.set(0, 0.42, 0.05);
    root.add(chassis, cabin);
    for (const [wx, wz] of [
      [-0.82, -0.95],
      [0.82, -0.95],
      [-0.82, 0.95],
      [0.82, 0.95],
    ]) {
      const wheel = new T.Mesh(new T.CylinderGeometry(0.28, 0.28, 0.16, 18), glowMat);
      wheel.position.set(wx, -0.18, wz);
      root.add(wheel);
    }
    for (const sx of [-0.42, 0.42]) {
      const jet = new T.Mesh(new T.ConeGeometry(0.18, 0.95, 14), glowMat);
      jet.rotation.x = Math.PI / 2;
      jet.position.set(sx, -0.02, 1.95);
      root.add(jet);
      thrusters.push(jet);
    }
  } else if (spec.isRocket) {
    const body = new T.Mesh(new T.CylinderGeometry(0.36, 0.44, 2.4, 22), hullMat);
    body.rotation.x = Math.PI / 2;
    const nose = new T.Mesh(new T.ConeGeometry(0.36, 1.05, 22), trimMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 0, -1.7);
    root.add(body, nose);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const fin = new T.Mesh(new T.BoxGeometry(0.08, 0.72, 0.85), trimMat);
      fin.position.set(Math.cos(a) * 0.56, Math.sin(a) * 0.56, 0.85);
      fin.rotation.z = a;
      root.add(fin);
    }
    const jet = new T.Mesh(new T.ConeGeometry(0.32, 1.5, 18), glowMat);
    jet.rotation.x = Math.PI / 2;
    jet.position.set(0, 0, 1.95);
    root.add(jet);
    thrusters.push(jet);
  } else {
    // Sleek beveled delta starfighter
    const nose = new T.Mesh(new T.ConeGeometry(0.4, 3.1, 12), hullMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 0, -0.4);
    const canopy = new T.Mesh(new T.CapsuleGeometry(0.2, 0.78, 10, 16), glowMat);
    canopy.rotation.x = Math.PI / 2;
    canopy.position.set(0, 0.25, -0.2);
    const delta = new T.Shape();
    delta.moveTo(0, 0.9);
    delta.lineTo(2.15, -0.65);
    delta.lineTo(2.15, -0.95);
    delta.lineTo(0, -0.45);
    delta.lineTo(-2.15, -0.95);
    delta.lineTo(-2.15, -0.65);
    delta.closePath();
    const wingGeo = new T.ExtrudeGeometry(delta, { depth: 0.08, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.025 });
    wingGeo.rotateX(-Math.PI / 2);
    const wing = new T.Mesh(wingGeo, hullMat);
    wing.position.set(0, -0.04, 0.15);
    const fin = new T.Mesh(new T.BoxGeometry(0.07, 0.88, 1.05), trimMat);
    fin.position.set(0, 0.44, 0.72);
    root.add(nose, canopy, wing, fin);
    for (const sx of [-0.52, 0.52]) {
      const pod = new T.Mesh(new T.CylinderGeometry(0.16, 0.19, 0.92, 16), trimMat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(sx, -0.04, 0.95);
      const jet = new T.Mesh(new T.ConeGeometry(0.16, 1.3, 16), glowMat);
      jet.rotation.x = Math.PI / 2;
      jet.position.set(sx, -0.04, 1.98);
      root.add(pod, jet);
      thrusters.push(jet);
    }
  }

  return {
    root,
    animate(t, energy) {
      for (const j of thrusters) j.scale.set(1, 0.8 + Math.sin(t * 36) * 0.22 + energy * 1.4, 1);
    },
  };
}

function buildWhale(spec) {
  const root = new T.Group();
  const bodyMat = mat(spec.primary, { emissive: spec.secondary, emissiveIntensity: 0.3, roughness: 0.26, metalness: 0.14 });
  const glowMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.95, roughness: 0.18 });

  const body = new T.Mesh(new T.CapsuleGeometry(0.75, 2.0, 14, 24), bodyMat);
  body.rotation.x = Math.PI / 2;
  body.scale.set(1.0, 0.9, 1.0);
  root.add(body);

  for (const s of [-1, 1]) {
    const stripe = new T.Mesh(new T.BoxGeometry(0.08, 0.12, 2.2), glowMat);
    stripe.position.set(s * 0.74, -0.08, -0.1);
    root.add(stripe);
  }

  const fins = [
    addSculptedWing(root, -1, bodyMat, glowMat, 2.1, 0.85),
    addSculptedWing(root, 1, bodyMat, glowMat, 2.1, 0.85),
  ];

  const tailPivot = new T.Group();
  tailPivot.position.set(0, 0, 1.45);
  const stalk = new T.Mesh(new T.CapsuleGeometry(0.32, 0.95, 10, 16), bodyMat);
  stalk.rotation.x = Math.PI / 2;
  stalk.position.set(0, 0, 0.55);
  const flukeShape = new T.Shape();
  flukeShape.moveTo(0, 0.25);
  flukeShape.bezierCurveTo(0.6, 0.2, 1.1, -0.1, 1.25, -0.45);
  flukeShape.quadraticCurveTo(0.5, -0.25, 0, -0.08);
  flukeShape.quadraticCurveTo(-0.5, -0.25, -1.25, -0.45);
  flukeShape.bezierCurveTo(-1.1, -0.1, -0.6, 0.2, 0, 0.25);
  const flukeGeo = new T.ExtrudeGeometry(flukeShape, { depth: 0.08, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02 });
  flukeGeo.rotateX(-Math.PI / 2);
  const fluke = new T.Mesh(flukeGeo, glowMat);
  fluke.position.set(0, 0, 1.15);
  tailPivot.add(stalk, fluke);
  root.add(tailPivot);

  return {
    root,
    animate(t, energy) {
      tailPivot.rotation.x = Math.sin(t * 2.6) * (0.28 + energy * 0.1);
      for (const w of fins) w.root.rotation.z = w.side * (-0.12 + Math.sin(t * 2.6 - 0.8) * 0.2);
    },
  };
}

function buildButterfly(spec) {
  const root = new T.Group();
  const bodyMat = mat('#1c1828', { roughness: 0.4 });
  const foreMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: 0.65, side: T.DoubleSide, transparent: true, opacity: 0.92 });
  const hindMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: 0.6, side: T.DoubleSide, transparent: true, opacity: 0.9 });
  const spotMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 1.0 });

  const body = new T.Mesh(new T.CapsuleGeometry(0.13, 1.15, 10, 14), bodyMat);
  body.rotation.x = Math.PI / 2;
  root.add(body);

  const foreShape = new T.Shape();
  foreShape.moveTo(0, 0);
  foreShape.bezierCurveTo(0.5, 0.95, 2.2, 1.15, 2.45, 0.35);
  foreShape.bezierCurveTo(2.55, -0.35, 1.2, -0.65, 0, -0.2);
  const hindShape = new T.Shape();
  hindShape.moveTo(0, -0.15);
  hindShape.bezierCurveTo(1.2, -0.25, 1.75, -0.95, 1.15, -1.45);
  hindShape.bezierCurveTo(0.5, -1.75, 0.1, -1.0, 0, -0.5);

  const wings = [];
  for (const s of [-1, 1]) {
    const pivot = new T.Group();
    pivot.position.set(s * 0.12, 0.06, -0.05);
    const fGeo = new T.ShapeGeometry(foreShape, 18);
    fGeo.rotateX(-Math.PI / 2);
    if (s < 0) fGeo.scale(-1, 1, 1);
    const hGeo = new T.ShapeGeometry(hindShape, 18);
    hGeo.rotateX(-Math.PI / 2);
    if (s < 0) hGeo.scale(-1, 1, 1);
    const spot = new T.Mesh(new T.CircleGeometry(0.32, 18), spotMat);
    spot.rotation.x = -Math.PI / 2;
    spot.position.set(s * 1.45, 0.02, -0.45);
    pivot.add(new T.Mesh(fGeo, foreMat), new T.Mesh(hGeo, hindMat), spot);
    root.add(pivot);
    wings.push({ pivot, s });
  }

  return {
    root,
    animate(t, energy) {
      const f = Math.sin(t * 7.2);
      for (const { pivot, s } of wings) pivot.rotation.z = s * (0.28 + f * (0.64 + energy * 0.12));
    },
  };
}

function buildUfo(spec) {
  const root = new T.Group();
  const discMat = mat(spec.primary, { roughness: 0.14, metalness: 0.9 });
  const domeMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.55, transparent: true, opacity: 0.74, roughness: 0.08 });
  const rimMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 1.4 });

  const spin = new T.Group();
  const disc = new T.Mesh(new T.CylinderGeometry(1.2, 2.05, 0.34, 32), discMat);
  const bottom = new T.Mesh(new T.CylinderGeometry(2.05, 0.9, 0.24, 32), discMat);
  bottom.position.y = -0.28;
  const dome = new T.Mesh(new T.SphereGeometry(0.95, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
  dome.position.y = 0.12;
  spin.add(disc, bottom, dome);

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const bulb = new T.Mesh(new T.SphereGeometry(0.11, 12, 10), rimMat);
    bulb.position.set(Math.cos(a) * 1.92, -0.05, Math.sin(a) * 1.92);
    spin.add(bulb);
  }
  root.add(spin);

  const beam = new T.Mesh(
    new T.ConeGeometry(1.5, 4.2, 24, 1, true),
    mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.9, transparent: true, opacity: 0.22, side: T.DoubleSide }),
  );
  beam.position.y = -2.4;
  root.add(beam);

  return {
    root,
    animate(t, energy) {
      spin.rotation.y = t * 2.4;
      beam.material.opacity = 0.16 + Math.min(0.38, energy * 0.9);
      beam.scale.set(1 + energy * 0.4, 1, 1 + energy * 0.4);
    },
  };
}

function buildSolarWarrior(spec) {
  const root = new T.Group();
  const body = new T.Group();
  root.add(body);

  const giMat = mat(spec.primary || '#f46a1f', { emissive: '#ff7a1a', emissiveIntensity: 0.16, roughness: 0.42, metalness: 0.08 });
  const blueMat = mat(spec.secondary || '#1d4ed8', { emissive: '#1e40af', emissiveIntensity: 0.18, roughness: 0.38, metalness: 0.12 });
  const goldHairMat = mat(spec.accent || '#ffd84d', { emissive: '#ffcf33', emissiveIntensity: 0.72, roughness: 0.22, metalness: 0.32 });
  const skinMat = mat('#f3c49b', { roughness: 0.44, metalness: 0.04 });
  const eyeMat = mat('#2dd4bf', { emissive: '#2dd4bf', emissiveIntensity: 0.9, roughness: 0.15 });
  const goldTrimMat = mat('#fde047', { emissive: '#fbbf24', emissiveIntensity: 0.55, roughness: 0.25, metalness: 0.5 });

  // Muscular martial-arts torso in orange gi + blue undershirt collar
  const torsoPts = [
    new T.Vector2(0.01, -0.56),
    new T.Vector2(0.4, -0.42),
    new T.Vector2(0.43, -0.15),
    new T.Vector2(0.32, 0.25),
    new T.Vector2(0.35, 0.52),
    new T.Vector2(0.01, 0.58),
  ];
  const torso = new T.Mesh(new T.LatheGeometry(torsoPts, 16), giMat);
  torso.rotation.x = Math.PI / 2;
  torso.scale.set(1.06, 1, 0.72);
  body.add(torso);

  // Blue undershirt chest V & shoulder straps
  const under = new T.Mesh(new T.CylinderGeometry(0.3, 0.26, 0.45, 14), blueMat);
  under.rotation.x = Math.PI / 2;
  under.position.set(0, 0.05, -0.26);
  under.scale.set(1.02, 1, 0.72);
  body.add(under);

  // Tied blue obi sash + two fluttering sash tails
  const sash = new T.Mesh(new T.TorusGeometry(0.31, 0.075, 10, 20), blueMat);
  sash.position.set(0, 0, 0.28);
  sash.scale.set(1.04, 0.75, 1);
  body.add(sash);
  const sashTails = [];
  for (const sx of [-0.12, 0.12]) {
    const piv = new T.Group();
    piv.position.set(sx, -0.12, 0.34);
    const tail = new T.Mesh(new T.BoxGeometry(0.11, 0.035, 0.78), blueMat);
    tail.position.set(0, 0, 0.39);
    piv.add(tail);
    body.add(piv);
    sashTails.push({ piv, sx });
  }

  // Head + determined Solar Warrior face + iconic 15-spike golden hair crown
  const headGroup = new T.Group();
  headGroup.position.set(0, 0.14, -0.78);
  const head = new T.Mesh(new T.SphereGeometry(0.31, 18, 16), skinMat);
  head.scale.set(0.95, 1.0, 1.02);
  headGroup.add(head);

  // Sharp Solar Warrior teal eyes + golden brows
  for (const s of [-1, 1]) {
    const eye = new T.Mesh(new T.SphereGeometry(0.044, 8, 8), eyeMat);
    eye.position.set(s * 0.11, 0.02, -0.28);
    eye.scale.set(1.25, 0.72, 0.5);
    headGroup.add(eye);
    const brow = new T.Mesh(new T.BoxGeometry(0.12, 0.028, 0.04), goldHairMat);
    brow.position.set(s * 0.11, 0.085, -0.28);
    brow.rotation.z = s * -0.22;
    headGroup.add(brow);
  }

  // Layered multi-spike golden Solar Warrior hair flaring upward and back
  const spikeSpecs = [
    [0, 0.34, -0.02, -0.35, 0, 0, 0.14, 0.62],
    [-0.14, 0.32, -0.05, -0.28, 0, 0.32, 0.13, 0.56],
    [0.14, 0.32, -0.05, -0.28, 0, -0.32, 0.13, 0.56],
    [-0.24, 0.24, 0.02, -0.45, 0, 0.62, 0.12, 0.52],
    [0.24, 0.24, 0.02, -0.45, 0, -0.62, 0.12, 0.52],
    [0, 0.26, 0.16, -0.95, 0, 0, 0.15, 0.64],
    [-0.18, 0.22, 0.16, -0.88, 0, 0.42, 0.13, 0.56],
    [0.18, 0.22, 0.16, -0.88, 0, -0.42, 0.13, 0.56],
    [-0.28, 0.1, 0.14, -0.92, 0, 0.85, 0.11, 0.48],
    [0.28, 0.1, 0.14, -0.92, 0, -0.85, 0.11, 0.48],
    [0, 0.12, 0.24, -1.32, 0, 0, 0.14, 0.58],
    [-0.14, 0.08, 0.22, -1.25, 0, 0.35, 0.12, 0.5],
    [0.14, 0.08, 0.22, -1.25, 0, -0.35, 0.12, 0.5],
    [-0.12, 0.18, -0.22, 0.42, 0, 0.25, 0.07, 0.26],
    [0.12, 0.18, -0.22, 0.42, 0, -0.25, 0.07, 0.26],
  ];
  const hairSpikes = new T.Group();
  for (const [x, y, z, rx, ry, rz, rad, len] of spikeSpecs) {
    const spike = new T.Mesh(new T.ConeGeometry(rad, len, 6), goldHairMat);
    spike.position.set(x, y, z);
    spike.rotation.set(rx, ry, rz);
    hairSpikes.add(spike);
  }
  headGroup.add(hairSpikes);
  body.add(headGroup);

  // Arms: right fist soaring forward, left fist pulled back in martial-arts flight pose
  const rArm = new T.Group();
  rArm.position.set(0.42, 0.02, -0.34);
  const rUpper = new T.Mesh(new T.CapsuleGeometry(0.11, 0.58, 6, 12), skinMat);
  rUpper.rotation.x = Math.PI / 2;
  rUpper.position.set(0.02, 0.02, -0.36);
  const rBand = new T.Mesh(new T.CylinderGeometry(0.118, 0.112, 0.2, 12), blueMat);
  rBand.rotation.x = Math.PI / 2;
  rBand.position.set(0.02, 0.02, -0.62);
  const rFist = new T.Mesh(new T.SphereGeometry(0.125, 10, 10), skinMat);
  rFist.position.set(0.02, 0.02, -0.8);
  rArm.add(rUpper, rBand, rFist);
  body.add(rArm);

  const lArm = new T.Group();
  lArm.position.set(-0.42, 0.0, -0.28);
  const lUpper = new T.Mesh(new T.CapsuleGeometry(0.11, 0.48, 6, 12), skinMat);
  lUpper.rotation.x = Math.PI / 2 + 0.35;
  lUpper.position.set(-0.1, -0.08, 0.18);
  const lBand = new T.Mesh(new T.CylinderGeometry(0.116, 0.11, 0.18, 12), blueMat);
  lBand.rotation.x = Math.PI / 2 + 0.35;
  lBand.position.set(-0.14, -0.14, 0.38);
  const lFist = new T.Mesh(new T.SphereGeometry(0.12, 10, 10), skinMat);
  lFist.position.set(-0.16, -0.18, 0.52);
  lArm.add(lUpper, lBand, lFist);
  body.add(lArm);

  // Baggy orange gi pants + blue boots with gold tie stripes
  const legs = [];
  for (const [sx, bent] of [
    [-0.17, 0.25],
    [0.17, 0],
  ]) {
    const lg = new T.Group();
    lg.position.set(sx, -0.04, 0.52);
    const thigh = new T.Mesh(new T.CapsuleGeometry(0.145, 0.56, 6, 12), giMat);
    thigh.rotation.x = Math.PI / 2 + bent * 0.4;
    thigh.position.set(0, -bent * 0.1, 0.32);
    const boot = new T.Mesh(new T.CapsuleGeometry(0.115, 0.46, 6, 12), blueMat);
    boot.rotation.x = Math.PI / 2 - bent * 0.2;
    boot.position.set(0, -bent * 0.22, 0.84);
    const stripe = new T.Mesh(new T.TorusGeometry(0.115, 0.022, 8, 14), goldTrimMat);
    stripe.position.set(0, -bent * 0.2, 0.68);
    lg.add(thigh, boot, stripe);
    body.add(lg);
    legs.push({ lg, sx });
  }

  // Translucent pulsing Solar Warrior golden solar aura shell + orbiting solar flare spikes
  const auraShell = new T.Mesh(
    new T.SphereGeometry(1.15, 16, 14),
    new T.MeshBasicMaterial({
      color: '#ffd84d',
      transparent: true,
      opacity: 0.18,
      blending: T.AdditiveBlending,
      depthWrite: false,
      side: T.BackSide,
    }),
  );
  auraShell.scale.set(0.85, 0.78, 1.45);
  body.add(auraShell);

  const kiSparks = [];
  for (let i = 0; i < 8; i++) {
    const sp = new T.Mesh(
      new T.ConeGeometry(0.055, 0.42, 5),
      new T.MeshBasicMaterial({ color: '#fff199', transparent: true, opacity: 0.85, blending: T.AdditiveBlending, depthWrite: false }),
    );
    sp.rotation.x = -Math.PI / 2;
    body.add(sp);
    kiSparks.push({ sp, a: (i / 8) * Math.PI * 2, r: 0.68 + (i % 3) * 0.18 });
  }

  return {
    root,
    animate(t, energy) {
      hairSpikes.scale.setScalar(1 + energy * 0.08 + Math.sin(t * 14) * 0.02);
      auraShell.scale.set(0.82 + energy * 0.26, 0.74 + energy * 0.22, 1.4 + energy * 0.35);
      auraShell.material.opacity = 0.14 + energy * 0.22 + Math.sin(t * 12) * 0.04;
      for (const { piv, sx } of sashTails) {
        piv.rotation.y = Math.sin(t * 9 + sx * 5) * 0.28;
        piv.rotation.x = Math.cos(t * 7.5 + sx * 4) * 0.16;
      }
      for (const { lg, sx } of legs) lg.rotation.x = Math.sin(t * 3.5 + sx * 4) * 0.06;
      for (const k of kiSparks) {
        const ang = k.a + t * 3.8;
        k.sp.position.set(Math.cos(ang) * k.r, Math.sin(ang) * k.r * 0.65, -0.4 + ((t * 3.6 + k.a) % 1.9));
        k.sp.material.opacity = 0.45 + energy * 0.5;
      }
    },
  };
}

function buildPsychic(spec) {
  const root = new T.Group();
  const body = new T.Group();
  root.add(body);

  const paleMat = mat(spec.primary || '#e4dff2', { emissive: '#c4b5fd', emissiveIntensity: 0.14, roughness: 0.26, metalness: 0.14 });
  const purpleMat = mat(spec.secondary || '#7e3af2', { emissive: '#6d28d9', emissiveIntensity: 0.28, roughness: 0.28, metalness: 0.16 });
  const orbMat = mat(spec.accent || '#e879f9', { emissive: '#d946ef', emissiveIntensity: 1.0, roughness: 0.1, metalness: 0.2 });
  const eyeMat = mat('#c084fc', { emissive: '#a855f7', emissiveIntensity: 0.95 });

  // Sleek lavender chest + sculpted armor-like pectoral contour
  const chest = new T.Mesh(new T.SphereGeometry(0.36, 18, 16), paleMat);
  chest.scale.set(1.02, 0.84, 1.18);
  chest.position.set(0, 0.06, -0.22);
  body.add(chest);

  const waist = new T.Mesh(new T.CylinderGeometry(0.18, 0.26, 0.42, 14), paleMat);
  waist.rotation.x = Math.PI / 2;
  waist.position.set(0, 0.02, 0.12);
  body.add(waist);

  // Iconic royal-purple lower torso & abdomen
  const belly = new T.Mesh(new T.SphereGeometry(0.32, 16, 14), purpleMat);
  belly.scale.set(0.96, 0.92, 1.15);
  belly.position.set(0, -0.02, 0.42);
  body.add(belly);

  // Sculpted feline-psychic head + twin upright rounded horns/ears + rear neck tube ridge
  const headGroup = new T.Group();
  headGroup.position.set(0, 0.24, -0.74);
  const cranium = new T.Mesh(new T.SphereGeometry(0.28, 18, 16), paleMat);
  cranium.scale.set(0.9, 0.96, 1.14);
  headGroup.add(cranium);
  const muzzle = new T.Mesh(new T.SphereGeometry(0.17, 14, 12), paleMat);
  muzzle.position.set(0, -0.06, -0.2);
  muzzle.scale.set(0.95, 0.72, 0.9);
  headGroup.add(muzzle);

  // Twin rounded psychic ears/horns
  for (const s of [-1, 1]) {
    const ear = new T.Mesh(new T.CapsuleGeometry(0.055, 0.24, 6, 10), paleMat);
    ear.position.set(s * 0.14, 0.26, 0.02);
    ear.rotation.z = s * -0.24;
    ear.rotation.x = -0.18;
    headGroup.add(ear);
    const eye = new T.Mesh(new T.SphereGeometry(0.048, 8, 8), eyeMat);
    eye.position.set(s * 0.11, 0.03, -0.24);
    eye.scale.set(1.25, 0.72, 0.55);
    headGroup.add(eye);
  }

  // Iconic rear psychic neck tube curving from skull back to upper spine
  const tubeCurve = new T.CatmullRomCurve3([
    new T.Vector3(0, 0.08, 0.22),
    new T.Vector3(0, 0.02, 0.42),
    new T.Vector3(0, -0.14, 0.46),
  ]);
  const neckTube = new T.Mesh(new T.TubeGeometry(tubeCurve, 12, 0.055, 8, false), paleMat);
  headGroup.add(neckTube);
  body.add(headGroup);

  // Slender psychic arms reaching forward channeling an orbiting plasma orb
  const arms = [];
  for (const s of [-1, 1]) {
    const piv = new T.Group();
    piv.position.set(s * 0.34, 0.04, -0.3);
    const arm = new T.Mesh(new T.CapsuleGeometry(0.075, 0.62, 6, 12), paleMat);
    arm.rotation.x = Math.PI / 2;
    arm.rotation.z = s * 0.18;
    arm.position.set(s * -0.04, -0.02, -0.34);
    const hand = new T.Mesh(new T.SphereGeometry(0.095, 10, 10), paleMat);
    hand.position.set(s * -0.08, -0.02, -0.7);
    piv.add(arm, hand);
    body.add(piv);
    arms.push({ piv, s });
  }

  // Sculpted muscular lavender thighs tapering to sleek psychic feet
  for (const s of [-1, 1]) {
    const thigh = new T.Mesh(new T.SphereGeometry(0.2, 14, 12), paleMat);
    thigh.scale.set(0.88, 0.85, 1.55);
    thigh.position.set(s * 0.24, -0.08, 0.66);
    const shin = new T.Mesh(new T.CapsuleGeometry(0.085, 0.48, 6, 10), paleMat);
    shin.rotation.x = Math.PI / 2 + 0.25;
    shin.position.set(s * 0.22, -0.2, 1.06);
    body.add(thigh, shin);
  }

  // Iconic long articulated purple tail with rounded tip
  const tailSegs = [];
  let parent = body;
  for (let i = 0; i < 10; i++) {
    const seg = new T.Group();
    seg.position.set(0, i === 0 ? -0.14 : 0, i === 0 ? 0.62 : 0.28);
    const r = i === 9 ? 0.13 : 0.12 - i * 0.006;
    const mesh = new T.Mesh(
      i === 9 ? new T.SphereGeometry(r, 12, 12) : new T.CapsuleGeometry(r, 0.24, 6, 10),
      purpleMat,
    );
    if (i < 9) mesh.rotation.x = Math.PI / 2;
    mesh.position.z = 0.14;
    seg.add(mesh);
    parent.add(seg);
    tailSegs.push(seg);
    parent = seg;
  }

  // Glowing plasma orb energy sphere hovering in front of hands + spinning psychic rings
  const psiOrb = new T.Mesh(new T.SphereGeometry(0.24, 16, 16), orbMat);
  psiOrb.position.set(0, 0.02, -1.24);
  body.add(psiOrb);

  const psiRing = new T.Mesh(
    new T.TorusGeometry(0.86, 0.028, 8, 36),
    new T.MeshBasicMaterial({ color: '#e879f9', transparent: true, opacity: 0.62, blending: T.AdditiveBlending, depthWrite: false }),
  );
  psiRing.position.set(0, 0.02, -0.15);
  body.add(psiRing);

  return {
    root,
    animate(t, energy) {
      const orbScale = 0.85 + energy * 0.72 + Math.sin(t * 9) * 0.1;
      psiOrb.scale.setScalar(orbScale);
      psiOrb.position.y = 0.02 + Math.sin(t * 5.2) * 0.08;
      psiRing.rotation.z = t * 2.2;
      psiRing.rotation.x = Math.sin(t * 1.4) * 0.55;
      psiRing.scale.setScalar(0.95 + energy * 0.35);
      for (const { piv, s } of arms) piv.rotation.y = s * (0.08 + Math.sin(t * 4.5) * 0.08);
      for (let i = 0; i < tailSegs.length; i++) {
        tailSegs[i].rotation.y = Math.sin(t * 4.8 - i * 0.45) * 0.2;
        tailSegs[i].rotation.x = Math.cos(t * 3.4 - i * 0.38) * 0.12 + (i === 0 ? 0.18 : 0);
      }
    },
  };
}

function buildThunder(spec) {
  const root = new T.Group();
  const body = new T.Group();
  root.add(body);

  const armorMat = mat(spec.primary || '#334155', { emissive: '#1e293b', emissiveIntensity: 0.18, roughness: 0.26, metalness: 0.62 });
  const silverMat = mat('#dce4f0', { emissive: '#94a3b8', emissiveIntensity: 0.24, roughness: 0.18, metalness: 0.85 });
  const skinMat = mat('#f3c6a2', { roughness: 0.44, metalness: 0.04 });
  const hairMat = mat('#f4d26a', { emissive: '#ca8a04', emissiveIntensity: 0.12, roughness: 0.4 });
  const boltMat = mat(spec.accent || '#38e8ff', { emissive: '#38e8ff', emissiveIntensity: 1.0, roughness: 0.1 });
  const leatherMat = mat('#6b3f23', { roughness: 0.68, metalness: 0.08 });

  // Broad-shouldered Asgardian plated armor torso
  const torsoPts = [
    new T.Vector2(0.01, -0.6),
    new T.Vector2(0.46, -0.44),
    new T.Vector2(0.48, -0.16),
    new T.Vector2(0.35, 0.26),
    new T.Vector2(0.38, 0.54),
    new T.Vector2(0.01, 0.6),
  ];
  const torso = new T.Mesh(new T.LatheGeometry(torsoPts, 16), armorMat);
  torso.rotation.x = Math.PI / 2;
  torso.scale.set(1.12, 1, 0.74);
  body.add(torso);

  // Iconic 6 metallic silver circular chest discs
  for (const sx of [-0.18, 0.18]) {
    for (const pz of [-0.28, -0.06, 0.16]) {
      const disc = new T.Mesh(new T.CylinderGeometry(0.085, 0.085, 0.04, 14), silverMat);
      disc.position.set(sx, -0.29, pz);
      body.add(disc);
      const topDisc = disc.clone();
      topDisc.position.set(sx, 0.29, pz);
      body.add(topDisc);
    }
  }

  // Head + golden blonde hair + short beard + winged silver Norse helmet
  const headGroup = new T.Group();
  headGroup.position.set(0, 0.15, -0.82);
  const head = new T.Mesh(new T.SphereGeometry(0.31, 18, 16), skinMat);
  headGroup.add(head);

  const beard = new T.Mesh(new T.SphereGeometry(0.24, 14, 12), hairMat);
  beard.position.set(0, -0.12, -0.14);
  beard.scale.set(0.95, 0.65, 0.82);
  headGroup.add(beard);

  // Silver Norse helmet dome + brow guard + twin sweeping silver helmet wings
  const helm = new T.Mesh(new T.SphereGeometry(0.33, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.58), silverMat);
  helm.position.set(0, 0.04, 0);
  headGroup.add(helm);
  for (const s of [-1, 1]) {
    const wing = new T.Group();
    wing.position.set(s * 0.31, 0.14, 0.02);
    for (let f = 0; f < 3; f++) {
      const feather = new T.Mesh(new T.ConeGeometry(0.055, 0.38 - f * 0.05, 5), silverMat);
      feather.position.set(s * (0.1 + f * 0.04), 0.08 - f * 0.05, 0.06 + f * 0.06);
      feather.rotation.z = s * (-0.9 - f * 0.18);
      feather.rotation.x = -0.35;
      wing.add(feather);
    }
    headGroup.add(wing);
  }
  // Flowing golden hair strands streaming behind helmet
  const hairStrands = [];
  for (let i = -2; i <= 2; i++) {
    const piv = new T.Group();
    piv.position.set(i * 0.11, -0.02, 0.24);
    const lock = new T.Mesh(new T.CapsuleGeometry(0.055, 0.52, 6, 8), hairMat);
    lock.rotation.x = Math.PI / 2;
    lock.position.z = 0.26;
    piv.add(lock);
    headGroup.add(piv);
    hairStrands.push({ piv, i });
  }
  body.add(headGroup);

  // Lead right arm gripping runic storm hammer stretched out in front
  const rArm = new T.Group();
  rArm.position.set(0.46, 0.04, -0.36);
  const rUpper = new T.Mesh(new T.CapsuleGeometry(0.12, 0.62, 6, 12), armorMat);
  rUpper.rotation.x = Math.PI / 2;
  rUpper.position.set(0, 0, -0.38);
  const rFist = new T.Mesh(new T.SphereGeometry(0.125, 10, 10), skinMat);
  rFist.position.set(0, 0, -0.78);
  rArm.add(rUpper, rFist);

  // runic storm hammer hammer (beveled silver block + glowing cyan rune bands + leather grip + lightning halo)
  const hammer = new T.Group();
  hammer.position.set(0, 0.02, -0.94);
  const handle = new T.Mesh(new T.CylinderGeometry(0.045, 0.052, 0.55, 10), leatherMat);
  handle.rotation.x = Math.PI / 2;
  handle.position.z = 0.16;
  const hammerHead = new T.Mesh(new T.BoxGeometry(0.56, 0.34, 0.36), silverMat);
  hammerHead.position.z = -0.18;
  const runeBand = new T.Mesh(new T.BoxGeometry(0.58, 0.06, 0.38), boltMat);
  runeBand.position.z = -0.18;
  const lightningRing = new T.Mesh(
    new T.TorusGeometry(0.52, 0.026, 8, 28),
    new T.MeshBasicMaterial({ color: '#38e8ff', transparent: true, opacity: 0.78, blending: T.AdditiveBlending, depthWrite: false }),
  );
  lightningRing.position.z = -0.18;
  hammer.add(handle, hammerHead, runeBand, lightningRing);
  rArm.add(hammer);
  body.add(rArm);

  // Trailing left arm
  const lArm = new T.Group();
  lArm.position.set(-0.46, 0.0, -0.28);
  const lUpper = new T.Mesh(new T.CapsuleGeometry(0.115, 0.54, 6, 12), armorMat);
  lUpper.rotation.x = Math.PI / 2 + 0.25;
  lUpper.position.set(-0.08, -0.06, 0.22);
  lArm.add(lUpper);
  body.add(lArm);

  // Armored legs + silver greaves
  for (const sx of [-0.19, 0.19]) {
    const leg = new T.Mesh(new T.CapsuleGeometry(0.13, 0.62, 6, 12), armorMat);
    leg.rotation.x = Math.PI / 2;
    leg.position.set(sx, -0.04, 0.82);
    const boot = new T.Mesh(new T.CapsuleGeometry(0.125, 0.44, 6, 12), silverMat);
    boot.rotation.x = Math.PI / 2;
    boot.position.set(sx, -0.06, 1.32);
    body.add(leg, boot);
  }

  // Flowing crimson Asgardian cape
  const cape = addClothCape(body, spec.secondary || '#c81e2b', 1.32, 3.0, 0.3, -0.32);

  // Crackling electric cyan lightning arcs orbiting Thunder Knight + storm hammer
  const arcs = [];
  for (let i = 0; i < 6; i++) {
    const bolt = new T.Mesh(
      new T.BoxGeometry(0.035, 0.035, 0.75),
      new T.MeshBasicMaterial({ color: '#7df9ff', transparent: true, opacity: 0.85, blending: T.AdditiveBlending, depthWrite: false }),
    );
    body.add(bolt);
    arcs.push({ bolt, a: (i / 6) * Math.PI * 2 });
  }

  return {
    root,
    animate(t, energy) {
      cape.animate(t, energy);
      lightningRing.rotation.z = t * 5.2;
      lightningRing.rotation.y = Math.sin(t * 4.2) * 0.55;
      lightningRing.scale.setScalar(0.9 + energy * 0.45);
      for (const { piv, i } of hairStrands) {
        piv.rotation.y = Math.sin(t * 6.8 - i * 0.6) * 0.18;
      }
      for (const ar of arcs) {
        const ang = ar.a + t * 6.0;
        const rad = 0.65 + Math.sin(t * 11 + ar.a) * 0.2;
        ar.bolt.position.set(Math.cos(ang) * rad, Math.sin(ang) * rad * 0.7, -0.6 + Math.sin(t * 8 + ar.a) * 0.65);
        ar.bolt.rotation.set(Math.sin(t * 12 + ar.a) * 0.5, Math.cos(t * 10 + ar.a) * 0.5, ang);
        ar.bolt.material.opacity = 0.35 + energy * 0.65;
      }
    },
  };
}

export class FlyerActor {
  constructor(scene, glowTexture, config, quality = resolveQualityConfig('cinematic'), lighting = null) {
    this.scene = scene;
    this.map = glowTexture;
    this.quality = quality;
    this.lighting = lighting;
    this.config = config || { prompt: '', prompts: [], scale: 1, formation: 'center', trail: 'auto' };
    const list =
      Array.isArray(this.config.prompts) && this.config.prompts.length
        ? this.config.prompts
        : this.config.prompt
          ? [this.config.prompt]
          : [];
    this.members = [];
    this.trails = [];
    this.trailAcc = 0;
    this.trailStep = 0;
    this.pulseBoost = 0;
    this.smoothEnergy = 0.12;
    this.animTime = 0;
    this.stemEnergy = { vocals: 0, drums: 0, bass: 0, lead: 0, harmony: 0, arp: 0 };
    this.stuntKind = null;
    this.stuntTime = -1;
    this.stuntCooldown = 3.2;
    this.stuntDir = 1;
    this.stuntSerial = 0;
    this.lastStunt = '';
    this.vfxList = [];
    this.pivot = new T.Vector3();
    if (!list.length) return;

    const builders = {
      solar: buildSolarWarrior,
      psychic: buildPsychic,
      thunder: buildThunder,
      kid: buildKid,
      unicorn: buildUnicorn,
      hero: buildHero,
      cat: buildCat,
      dog: buildDog,
      dragon: buildDragon,
      bird: buildBird,
      craft: buildCraft,
      whale: buildWhale,
      butterfly: buildButterfly,
      ufo: buildUfo,
    };

    const count = list.length;
    activeFlyerCtx = { quality: this.quality, lighting: this.lighting };
    try {
      for (let i = 0; i < count; i++) {
        const spec = describeFlyer(list[i]);
        if (!spec) continue;
        const built = (builders[spec.kind] || buildHero)(spec);
        const sc = spec.scale * (this.config.scale ?? 1) * (count >= 6 ? 0.9 : 1);
        built.root.scale.setScalar(sc);
        if (this.quality?.shadows) {
          built.root.traverse((o) => {
            if (o.isMesh && o.material && !o.material.transparent) {
              o.castShadow = true;
              o.receiveShadow = true;
            }
          });
        }
        this.scene.add(built.root);
        this.members.push({
          spec,
          root: built.root,
          animatePart: built.animate,
          index: i,
          phase: i * 1.15,
          fxFired: false,
        });
      }
    } finally {
      activeFlyerCtx = null;
    }
    if (!this.members.length) return;

    // Shared 3-point studio hero light rig (key + accent rim + soft front fill) so faces & dark hair read clearly day or night
    this.lightRig = new T.Group();
    this.keyLight = new T.PointLight(0xfff7eb, 8.5, 48, 1.1);
    this.keyLight.position.set(5.5, 6.2, -7.2);
    this.rimLight = new T.PointLight(this.members[0].spec.accent, 6.2, 42, 1.18);
    this.rimLight.position.set(-5.2, 4.0, 7.8);
    this.fillLight = new T.PointLight(0xdcd4ff, 4.2, 40, 1.25);
    this.fillLight.position.set(-3.2, -1.8, -6.5);
    this.lightRig.add(this.keyLight, this.rimLight, this.fillLight);
    this.scene.add(this.lightRig);

    // Subtle energy-reactive superhero aura halo behind the squadron center
    this.aura = new T.Sprite(
      new T.SpriteMaterial({
        map: this.map,
        color: this.members[0].spec.accent,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: T.AdditiveBlending,
        fog: false,
      }),
    );
    this.scene.add(this.aura);
    this.root = { position: this.pivot };
  }

  get count() {
    return this.members.length;
  }

  pulse(strength = 0.5, role = 'rms') {
    this.pulseBoost = Math.min(1, this.pulseBoost + strength * 0.45);
    if (role && Object.hasOwn(this.stemEnergy, role)) {
      this.stemEnergy[role] = Math.min(1.2, this.stemEnergy[role] + strength * 0.65);
    }
  }

  triggerStunt(kind, { manual = false } = {}) {
    if (!this.members.length) return null;
    const chosen = kind && stuntById[kind] ? kind : pickAutoStunt({ count: this.members.length, lastStunt: this.lastStunt, serial: this.stuntSerial });
    this.stuntKind = chosen;
    this.stuntTime = 0;
    this.stuntDir = -this.stuntDir;
    this.stuntSerial += 1;
    this.lastStunt = chosen;
    this.stuntCooldown = manual ? 6.0 : 6.8;
    for (const m of this.members) m.fxFired = false;
    return stuntById[chosen] || null;
  }

  getActiveStunt() {
    if (this.stuntTime < 0 || !this.stuntKind) return null;
    return stuntById[this.stuntKind] || null;
  }

  spawnVfx(kind, member, accentColor) {
    const g = new T.Group();
    g.position.copy(member.root.position);
    g.quaternion.copy(member.root.quaternion);
    const meshes = [];
    const makeRing = (rIn, rOut, col, opacity = 0.58) => {
      const geo = new T.RingGeometry(rIn, rOut, 32);
      const m = new T.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity,
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const mesh = new T.Mesh(geo, m);
      g.add(mesh);
      meshes.push(mesh);
      return mesh;
    };

    let life = 0.95;
    let updateFn = (u) => {
      g.scale.setScalar(1 + u * 3.5);
      for (const m of meshes) m.material.opacity = (1 - u) * 0.9;
    };

    if (kind === 'mach_cone') {
      life = 0.72;
      const coneGeo = new T.ConeGeometry(2.6, 5.2, 24, 1, true);
      coneGeo.rotateX(-Math.PI / 2);
      const coneMat = new T.MeshBasicMaterial({
        color: '#b8f3ff',
        transparent: true,
        opacity: 0.44,
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const cone = new T.Mesh(coneGeo, coneMat);
      cone.position.set(0, 0, -0.8);
      g.add(cone);
      meshes.push(cone);
      const ring = makeRing(1.5, 1.82, accentColor || '#38e8ff', 0.56);
      ring.position.set(0, 0, 1.5);
      updateFn = (u) => {
        const sc = 0.65 + u * 1.65;
        cone.scale.set(sc, sc, 0.9 + u * 1.1);
        ring.scale.setScalar(0.85 + u * 2.1);
        cone.material.opacity = (1 - u) * 0.42;
        ring.material.opacity = (1 - u) * 0.54;
      };
    } else if (kind === 'solar_beam') {
      life = 1.25;
      const beamLen = 24;
      const coreGeo = new T.CylinderGeometry(0.42, 0.58, beamLen, 16, 1, true);
      coreGeo.rotateX(Math.PI / 2);
      const coreMat = new T.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.95,
        blending: T.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const core = new T.Mesh(coreGeo, coreMat);
      core.position.set(0, 0, -beamLen / 2 - 1.2);
      const haloGeo = new T.CylinderGeometry(0.95, 1.45, beamLen, 18, 1, true);
      haloGeo.rotateX(Math.PI / 2);
      const haloMat = new T.MeshBasicMaterial({
        color: '#38e8ff',
        transparent: true,
        opacity: 0.65,
        blending: T.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const halo = new T.Mesh(haloGeo, haloMat);
      halo.position.set(0, 0, -beamLen / 2 - 1.2);
      const r1 = makeRing(0.85, 1.08, '#fde047', 0.6);
      const r2 = makeRing(1.15, 1.4, '#38e8ff', 0.54);
      r1.position.z = -1.6;
      r2.position.z = -5.5;
      g.add(core, halo);
      meshes.push(core, halo);
      updateFn = (u) => {
        g.position.copy(member.root.position);
        const fade = u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85;
        const pulse = 0.85 + Math.sin(u * Math.PI * 10) * 0.15;
        core.scale.set(pulse * 0.75, pulse * 0.75, Math.min(1, u * 4.5));
        halo.scale.set(pulse * 0.9, pulse * 0.9, Math.min(1, u * 4.2));
        core.material.opacity = fade * 0.78;
        halo.material.opacity = fade * 0.44;
        r1.scale.setScalar(1 + u * 2.4);
        r2.scale.setScalar(0.8 + u * 2.9);
        r1.material.opacity = fade * 0.56;
        r2.material.opacity = fade * 0.48;
      };
    } else if (kind === 'thunder_strike') {
      life = 1.05;
      for (let b = 0; b < 5; b++) {
        const pts = [];
        const spreadX = (b - 2) * 1.4;
        const spreadY = ((b % 2) * 2 - 1) * 1.1;
        for (let k = 0; k <= 7; k++) {
          const f = k / 7;
          const jit = k === 0 ? 0 : 0.85;
          pts.push(
            new T.Vector3(
              spreadX * f + (Math.random() - 0.5) * jit,
              spreadY * f + (Math.random() - 0.5) * jit,
              -1.2 - f * 16.5,
            ),
          );
        }
        const curve = new T.CatmullRomCurve3(pts);
        const boltGeo = new T.TubeGeometry(curve, 14, b === 2 ? 0.14 : 0.085, 6, false);
        const boltMat = new T.MeshBasicMaterial({
          color: b % 2 === 0 ? '#7df9ff' : '#ffffff',
          transparent: true,
          opacity: 0.95,
          blending: T.AdditiveBlending,
          depthWrite: false,
          fog: false,
        });
        const bolt = new T.Mesh(boltGeo, boltMat);
        g.add(bolt);
        meshes.push(bolt);
      }
      const r1 = makeRing(0.9, 1.5, '#38e8ff', 0.9);
      updateFn = (u) => {
        g.position.copy(member.root.position);
        const flicker = Math.sin(u * Math.PI * 18) > -0.35 ? 1 : 0.3;
        const fade = (1 - u) * flicker;
        for (const m of meshes) m.material.opacity = fade * 0.92;
        r1.scale.setScalar(1 + u * 5.2);
      };
    } else if (kind === 'psychic_nova') {
      life = 1.2;
      const orbGeo = new T.SphereGeometry(0.95, 18, 14);
      const orbMat = new T.MeshBasicMaterial({
        color: '#e879f9',
        transparent: true,
        opacity: 0.95,
        blending: T.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const orb = new T.Mesh(orbGeo, orbMat);
      g.add(orb);
      meshes.push(orb);
      const r1 = makeRing(1.1, 1.48, '#c084fc', 0.9);
      const r2 = makeRing(1.5, 1.85, '#f0abfc', 0.8);
      r2.rotation.x = Math.PI / 3;
      updateFn = (u) => {
        orb.position.set(0, 0, -1.8 - u * 18);
        const sc = 0.7 + Math.sin(u * Math.PI) * 1.4;
        orb.scale.setScalar(sc);
        r1.position.copy(orb.position);
        r2.position.copy(orb.position);
        r1.scale.setScalar(1 + u * 3.4);
        r2.scale.setScalar(1 + u * 4.2);
        r1.rotation.z = u * 6;
        r2.rotation.y = u * 8;
        const fade = 1 - u * u;
        orb.material.opacity = fade * 0.95;
        r1.material.opacity = fade * 0.88;
        r2.material.opacity = fade * 0.78;
      };
    } else if (kind === 'flame_burst') {
      life = 1.15;
      const coneGeo = new T.ConeGeometry(2.1, 14, 18, 1, true);
      coneGeo.rotateX(Math.PI / 2);
      const coneMat = new T.MeshBasicMaterial({
        color: '#ff7a29',
        transparent: true,
        opacity: 0.82,
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const cone = new T.Mesh(coneGeo, coneMat);
      cone.position.set(0, 0, -8.2);
      const innerGeo = new T.ConeGeometry(1.1, 11, 14, 1, true);
      innerGeo.rotateX(Math.PI / 2);
      const innerMat = new T.MeshBasicMaterial({
        color: '#fde047',
        transparent: true,
        opacity: 0.92,
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const inner = new T.Mesh(innerGeo, innerMat);
      inner.position.set(0, 0, -6.8);
      g.add(cone, inner);
      meshes.push(cone, inner);
      const r1 = makeRing(0.8, 1.45, '#ff5a1f', 0.88);
      updateFn = (u) => {
        g.position.copy(member.root.position);
        const fade = u < 0.18 ? u / 0.18 : 1 - (u - 0.18) / 0.82;
        const flick = 0.9 + Math.sin(u * Math.PI * 14) * 0.15;
        cone.scale.set(flick * (0.7 + u * 0.7), flick * (0.7 + u * 0.7), Math.min(1, u * 3.8));
        inner.scale.set(flick, flick, Math.min(1, u * 4.2));
        r1.scale.setScalar(1 + u * 4.2);
        cone.material.opacity = fade * 0.8;
        inner.material.opacity = fade * 0.92;
        r1.material.opacity = fade * 0.85;
      };
    } else if (kind === 'prism_wave') {
      life = 1.25;
      const rings = rainbowHex.slice(0, 5).map((col, idx) => {
        const r = makeRing(0.8 + idx * 0.18, 0.96 + idx * 0.18, col, 0.62);
        r.position.z = -1.2 - idx * 0.6;
        return r;
      });
      updateFn = (u) => {
        rings.forEach((r, idx) => {
          const lu = Math.max(0, Math.min(1, u * 1.25 - idx * 0.08));
          r.scale.setScalar(0.65 + lu * 3.1);
          r.position.z = -1.4 - lu * (9 + idx * 2.2);
          r.material.opacity = Math.sin(lu * Math.PI) * 0.58;
        });
      };
    } else {
      // hyper_pulse / burst / apex ring
      life = 1.0;
      const r1 = makeRing(0.95, 1.18, accentColor || '#e879f9', 0.58);
      const r2 = makeRing(1.25, 1.44, '#ffffff', 0.48);
      r2.rotation.x = Math.PI / 2;
      updateFn = (u) => {
        const sc = 0.8 + u * 3.3;
        r1.scale.setScalar(sc);
        r2.scale.setScalar(sc * 0.82);
        const fade = 1 - u * u;
        r1.material.opacity = fade * 0.55;
        r2.material.opacity = fade * 0.44;
      };
    }

    this.scene.add(g);
    this.vfxList.push({ group: g, meshes, age: 0, life, updateFn });
  }

  trailColor(spec) {
    const mode = this.config.trail && this.config.trail !== 'auto' ? this.config.trail : spec.trail;
    if (mode === 'none') return null;
    if (mode === 'rainbow') return rainbowHex[this.trailStep++ % rainbowHex.length];
    if (mode === 'fire') return ['#ff5a1f', '#ff9f1c', '#ffe66d'][this.trailStep++ % 3];
    if (mode === 'neon') return spec.accent;
    return this.trailStep++ % 2 === 0 ? spec.accent : '#ffffff';
  }

  slotOffset(i, count, elapsed, form) {
    if (count === 1) return { dx: 0, dy: 0, dz: 0 };
    if (form === 'circle') {
      const r = Math.max(5.5, count * 1.45);
      const a = (i / count) * Math.PI * 2 + elapsed * 0.55;
      return {
        dx: Math.cos(a) * r,
        dy: Math.sin(a * 2) * 1.6,
        dz: Math.sin(a) * r * 0.65,
      };
    }
    if (form === 'line') {
      const mid = (count - 1) / 2;
      return {
        dx: (i - mid) * 4.2,
        dy: Math.sin(elapsed * 1.4 + i * 0.8) * 0.9,
        dz: Math.abs(i - mid) * 0.4,
      };
    }
    if (form === 'echelon') {
      const mid = (count - 1) / 2;
      return {
        dx: (i - mid) * 3.6,
        dy: (i - mid) * 0.85 + Math.sin(elapsed * 1.3 + i) * 0.4,
        dz: (i - mid) * 3.4,
      };
    }
    if (form === 'swarm') {
      const spreadX = Math.min(13, 4.5 + count * 0.95);
      return {
        dx: Math.sin(elapsed * (0.72 + (i % 3) * 0.14) + i * 1.9) * spreadX,
        dy: Math.cos(elapsed * (0.95 + (i % 4) * 0.12) + i * 2.3) * 3.6,
        dz: Math.sin(elapsed * 0.58 + i * 1.4) * 7.5,
      };
    }
    if (count === 2) {
      const side = i === 0 ? -1 : 1;
      return { dx: side * 3.8, dy: side * 0.45, dz: i * 1.8 };
    }
    // Classic 3D V-formation / tiered sky squadron (v, center, weave, left, right)
    if (i === 0) return { dx: 0, dy: 0.4, dz: -2.2 };
    const row = Math.ceil(i / 2);
    const side = i % 2 === 1 ? -1 : 1;
    const dx = side * (row * 4.3 + Math.sin(elapsed * 0.9 + i) * 0.45);
    const dy = (row % 2 === 1 ? -0.9 : 1.55) + Math.cos(elapsed * 1.1 + i * 1.3) * 0.4;
    const dz = row * 4.4 - 2.0;
    return { dx, dy, dz };
  }

  update({ dt, elapsed, distance, land, p, metrics, playing }) {
    if (!this.members.length) return;
    this.pulseBoost = Math.max(0, this.pulseBoost - dt * 2.2);
    const rawEnergy = playing ? Math.min(1, (metrics?.rms || 0) * 3.2 + this.pulseBoost * 0.5) : 0.12;
    this.smoothEnergy += (rawEnergy - this.smoothEnergy) * Math.min(1, dt * 6.0);
    const energy = this.smoothEnergy;
    this.animTime += dt * (1 + energy * 0.32);
    const form = this.config.formation || 'v';
    const baseLead = 16 + Math.min(6, (this.members.length - 1) * 0.7);
    const camY = p.height + Math.sin(distance * 0.025) * 1.65 + Math.sin(distance * 0.009) * 1.4;

    let formDx = Math.sin(elapsed * 0.85) * 1.3;
    if (form === 'left') formDx = -5.5 + Math.sin(elapsed * 0.9) * 0.8;
    else if (form === 'right') formDx = 5.5 + Math.sin(elapsed * 0.9) * 0.8;
    else if (form === 'weave') formDx = Math.sin(elapsed * 1.15) * 6.5;

    let sumX = 0,
      sumY = 0,
      sumZ = 0;

    // Decay stem energies smoothly
    for (const k of Object.keys(this.stemEnergy)) {
      this.stemEnergy[k] = Math.max(0, this.stemEnergy[k] - dt * 1.9);
    }
    if (playing && metrics) {
      if (metrics.bass > 0.35) this.stemEnergy.bass = Math.max(this.stemEnergy.bass, metrics.bass);
      if (metrics.high > 0.35) this.stemEnergy.drums = Math.max(this.stemEnergy.drums, metrics.high);
    }

    // Stem-triggered Auto-Choreography: cycles full aerobatics, squadron formations, and signature powers!
    this.stuntCooldown = Math.max(0, this.stuntCooldown - dt);
    if (playing && this.config.autoStunts !== false && this.stuntTime < 0 && this.stuntCooldown <= 0) {
      const topRole =
        this.stemEnergy.vocals > 0.68
          ? 'vocals'
          : this.stemEnergy.bass > 0.68
            ? 'bass'
            : this.stemEnergy.drums > 0.68
              ? 'drums'
              : energy > 0.66
                ? 'rms'
                : null;
      if (topRole) {
        const nextKind = pickAutoStunt({
          role: topRole,
          count: this.members.length,
          lastStunt: this.lastStunt,
          serial: this.stuntSerial,
        });
        this.triggerStunt(nextKind, { manual: false });
      }
    }

    let stuntAnyActive = false;
    let maxBoost = 0;
    if (this.stuntTime >= 0) {
      this.stuntTime += dt;
    }

    for (const m of this.members) {
      const slot = this.slotOffset(m.index, this.members.length, elapsed, form);
      const st =
        this.stuntTime >= 0 && this.stuntKind
          ? evalStunt(this.stuntKind, this.stuntTime, {
              dir: this.stuntDir,
              index: m.index,
              count: this.members.length,
            })
          : { active: false, dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, boost: 0, fxProgress: -1 };
      if (st.active) stuntAnyActive = true;
      if (st.boost > maxBoost) maxBoost = st.boost;

      const s = distance + baseLead + slot.dz - st.dz;
      const x = land.path(s) + formDx + slot.dx + st.dx;
      const aheadX = land.path(s + 5) + formDx + slot.dx;
      const slope = aheadX - x;
      const hoverY =
        camY -
        (p.canyon ? 1.1 : 2.2) +
        slot.dy +
        st.dy +
        Math.sin(elapsed * 2.1 + m.phase) * 0.6 +
        energy * 1.35;
      const groundClear = this.stuntKind === 'skim' && st.active ? 1.35 : 2.2;
      const minGround = land.ground(x, s) + groundClear;
      const y = Math.max(minGround, hoverY);

      m.root.position.set(x, y, -s);
      m.root.rotation.y = Math.atan2(-(aheadX - x), 5) * 0.6 + st.ry;
      const baseRoll = T.MathUtils.clamp(
        -slope * 0.24 - (form === 'weave' ? Math.cos(elapsed * 1.15) * 0.35 : 0),
        -0.6,
        0.6,
      );
      m.root.rotation.z = baseRoll + st.rz;
      const basePitch = T.MathUtils.clamp(Math.cos(elapsed * 2.1 + m.phase) * 0.08 + energy * 0.14, -0.25, 0.38);
      m.root.rotation.x = basePitch + st.rx;
      m.animatePart(this.animTime + m.phase, Math.min(1, energy + st.boost * 0.45));

      // Trigger bespoke 3D VFX once per member when stunt reaches its FX apex!
      if (st.fxProgress >= 0 && !m.fxFired) {
        m.fxFired = true;
        if (this.stuntKind === 'dash') {
          this.spawnVfx('mach_cone', m, m.spec.accent);
        } else if (this.stuntKind === 'power') {
          this.spawnVfx(signaturePowerForKind(m.spec.kind), m, m.spec.accent);
        } else if (this.stuntKind === 'burst' || this.stuntKind === 'loop' || this.stuntKind === 'skim') {
          if (m.index < 5) this.spawnVfx('hyper_pulse', m, m.spec.accent);
        }
      }

      sumX += x;
      sumY += y;
      sumZ += -s;
    }

    if (this.stuntTime >= 0 && !stuntAnyActive) {
      this.stuntTime = -1;
      this.stuntKind = null;
    }

    // Update & clean up active 3D stunt VFX meshes
    this.vfxList = this.vfxList.filter((fx) => {
      fx.age += dt;
      if (fx.age >= fx.life) {
        for (const mesh of fx.meshes) {
          mesh.geometry?.dispose();
          mesh.material?.dispose();
        }
        fx.group.removeFromParent();
        return false;
      }
      fx.updateFn(fx.age / fx.life);
      return true;
    });

    const n = this.members.length;
    this.pivot.set(sumX / n, sumY / n, sumZ / n);
    this.lightRig.position.copy(this.pivot);
    if (this.rimLight) this.rimLight.intensity = 5.4 + energy * 5.2 + maxBoost * 4.5;
    if (this.aura) {
      this.aura.position.copy(this.pivot);
      const auraScale = (3.4 + energy * 4.2 + maxBoost * 2.8) * (this.config.scale ?? 1);
      this.aura.scale.setScalar(auraScale);
      this.aura.material.opacity = playing || maxBoost > 0.05 ? T.MathUtils.clamp((energy - 0.18) * 0.62 + maxBoost * 0.35, 0.06, 0.68) : 0.08;
    }

    // Emit shared budget of glowing world-space trail particles distributed across the squadron
    const maxTrails = Math.min(96, 40 + n * 8);
    this.trailAcc += dt;
    const step = playing ? Math.max(0.025, 0.055 / Math.sqrt(n)) : Math.max(0.045, 0.095 / Math.sqrt(n));
    if (this.trailAcc >= step) {
      this.trailAcc = 0;
      const m = this.members[this.trailStep % n];
      const col = this.trailColor(m.spec);
      if (col) {
        const sprite = new T.Sprite(
          new T.SpriteMaterial({
            map: this.map,
            color: col,
            transparent: true,
            opacity: 0.8,
            depthWrite: false,
            blending: T.AdditiveBlending,
            fog: false,
          }),
        );
        const sc = (1.05 + energy * 1.45) * (this.config.scale ?? 1);
        sprite.position.set(
          m.root.position.x + (Math.random() - 0.5) * 0.65,
          m.root.position.y + (Math.random() - 0.5) * 0.4,
          m.root.position.z + 1.1,
        );
        sprite.scale.setScalar(sc);
        this.scene.add(sprite);
        this.trails.push({ sprite, age: 0, life: 0.72 + energy * 0.36, base: sc });
        if (this.trails.length > maxTrails) {
          const old = this.trails.shift();
          old.sprite.material.dispose();
          old.sprite.removeFromParent();
        }
      }
    }

    this.trails = this.trails.filter((tr) => {
      tr.age += dt;
      if (tr.age >= tr.life) {
        tr.sprite.material.dispose();
        tr.sprite.removeFromParent();
        return false;
      }
      const k = 1 - tr.age / tr.life;
      tr.sprite.material.opacity = k * 0.85;
      tr.sprite.scale.setScalar(tr.base * (0.45 + k * 0.8));
      return true;
    });
  }

  dispose() {
    for (const fx of this.vfxList) {
      for (const mesh of fx.meshes) {
        mesh.geometry?.dispose();
        mesh.material?.dispose();
      }
      fx.group.removeFromParent();
    }
    this.vfxList = [];
    for (const tr of this.trails) {
      tr.sprite.material.dispose();
      tr.sprite.removeFromParent();
    }
    this.trails = [];
    const disposedGeos = new Set();
    const disposedMats = new Set();
    for (const m of this.members) {
      m.root.traverse((o) => {
        if (o.geometry && !disposedGeos.has(o.geometry)) {
          disposedGeos.add(o.geometry);
          o.geometry.dispose();
        }
        if (o.material && !disposedMats.has(o.material)) {
          disposedMats.add(o.material);
          o.material.dispose();
        }
      });
      m.root.removeFromParent();
    }
    this.members = [];
    if (this.lightRig) {
      this.lightRig.removeFromParent();
      this.lightRig = null;
    }
    if (this.aura) {
      this.aura.material.dispose();
      this.aura.removeFromParent();
      this.aura = null;
    }
    this.root = null;
  }
}
