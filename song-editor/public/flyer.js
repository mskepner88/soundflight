import * as T from '/vendor/three.module.js';
import { describeFlyer } from './flyer-spec.js';

const rainbowHex = ['#ff5b7f', '#ff9f43', '#ffe66d', '#55efc4', '#54a0ff', '#b983ff'];

function mat(color, { emissive = 0x000000, emissiveIntensity = 0.35, roughness = 0.42, metalness = 0.15, side = T.FrontSide, transparent = false, opacity = 1 } = {}) {
  return new T.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity,
    roughness,
    metalness,
    side,
    transparent,
    opacity,
  });
}

function addFeatheredWing(parent, side, primaryMat, accentMat, span = 2.6, depth = 1.05) {
  const root = new T.Group();
  root.position.set(side * 0.42, 0.25, -0.05);
  const inner = new T.Mesh(new T.BoxGeometry(span * 0.55, 0.08, depth * 0.85), primaryMat);
  inner.position.set(side * span * 0.27, 0, 0.08);
  root.add(inner);

  const outerPivot = new T.Group();
  outerPivot.position.set(side * span * 0.52, 0, 0.05);
  const outer = new T.Mesh(new T.BoxGeometry(span * 0.52, 0.06, depth * 0.65), accentMat);
  outer.position.set(side * span * 0.25, 0, 0.12);
  outer.rotation.y = side * -0.18;
  outerPivot.add(outer);

  // Layered trailing feathers for unmistakable silhouette
  for (let i = 0; i < 4; i++) {
    const f = new T.Mesh(new T.BoxGeometry(span * 0.22, 0.04, depth * (0.55 - i * 0.08)), i % 2 ? accentMat : primaryMat);
    f.position.set(side * (span * 0.12 + i * span * 0.11), -0.02, depth * 0.35 + i * 0.06);
    f.rotation.y = side * (-0.25 - i * 0.08);
    outerPivot.add(f);
  }
  root.add(outerPivot);
  parent.add(root);
  return { root, outerPivot, side };
}

function addCape(parent, color, width = 1.15) {
  const capeMat = mat(color, { emissive: color, emissiveIntensity: 0.16, roughness: 0.65, side: T.DoubleSide });
  const segments = [];
  let host = new T.Group();
  host.position.set(0, 0.24, 0.45);
  parent.add(host);
  for (let i = 0; i < 6; i++) {
    const w = width * (0.72 + i * 0.13);
    const len = 0.52;
    const mesh = new T.Mesh(new T.BoxGeometry(w, 0.045, len), capeMat);
    mesh.position.set(0, 0, len * 0.5);
    host.add(mesh);
    segments.push(host);
    const next = new T.Group();
    next.position.set(0, 0, len * 0.94);
    host.add(next);
    host = next;
  }
  return segments;
}

function buildUnicorn(spec) {
  const root = new T.Group();
  const bodyMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.5 : 0.14, roughness: 0.3 });
  const wingMat = mat(spec.primary, { emissive: spec.accent, emissiveIntensity: 0.22, roughness: 0.35 });
  const hornMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.85, roughness: 0.15, metalness: 0.5 });
  const hoofMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.35, metalness: 0.4 });

  // Sculpted torso
  const torso = new T.Mesh(new T.CapsuleGeometry(0.46, 1.25, 8, 14), bodyMat);
  torso.rotation.x = Math.PI / 2;
  root.add(torso);

  // Arched neck & head
  const neckGroup = new T.Group();
  neckGroup.position.set(0, 0.28, -0.78);
  const neck = new T.Mesh(new T.CapsuleGeometry(0.24, 0.72, 6, 10), bodyMat);
  neck.position.set(0, 0.35, -0.22);
  neck.rotation.x = 0.55;
  neckGroup.add(neck);

  const head = new T.Mesh(new T.CapsuleGeometry(0.2, 0.48, 6, 10), bodyMat);
  head.position.set(0, 0.74, -0.58);
  head.rotation.x = 1.25;
  neckGroup.add(head);

  // Ears
  for (const s of [-1, 1]) {
    const ear = new T.Mesh(new T.ConeGeometry(0.07, 0.24, 6), bodyMat);
    ear.position.set(s * 0.14, 0.95, -0.42);
    ear.rotation.z = s * -0.25;
    neckGroup.add(ear);
  }

  // Glowing spiral horn
  if (spec.hasHorn) {
    const horn = new T.Mesh(new T.ConeGeometry(0.065, 0.85, 8), hornMat);
    horn.position.set(0, 1.05, -0.78);
    horn.rotation.x = -0.82;
    neckGroup.add(horn);
  }

  // Flowing mane tufts
  const mane = [];
  for (let i = 0; i < 6; i++) {
    const col = spec.rainbow ? rainbowHex[i % rainbowHex.length] : spec.accent;
    const tuft = new T.Mesh(
      new T.BoxGeometry(0.14, 0.28, 0.34),
      mat(col, { emissive: col, emissiveIntensity: 0.48, roughness: 0.4 }),
    );
    tuft.position.set(0, 0.88 - i * 0.12, -0.35 + i * 0.12);
    neckGroup.add(tuft);
    mane.push(tuft);
  }
  root.add(neckGroup);

  // Articulated galloping legs
  const legs = [];
  for (const [sx, sz, phase] of [
    [-0.28, -0.62, 0],
    [0.28, -0.62, 0.7],
    [-0.28, 0.62, Math.PI],
    [0.28, 0.62, Math.PI + 0.7],
  ]) {
    const hip = new T.Group();
    hip.position.set(sx, -0.22, sz);
    const leg = new T.Mesh(new T.CapsuleGeometry(0.085, 0.68, 4, 8), bodyMat);
    leg.position.set(0, -0.36, 0);
    const hoof = new T.Mesh(new T.CylinderGeometry(0.09, 0.1, 0.12, 8), hoofMat);
    hoof.position.set(0, -0.74, 0);
    hip.add(leg, hoof);
    root.add(hip);
    legs.push({ hip, phase });
  }

  // Flowing tail ribbons
  const tail = [];
  let tailHost = new T.Group();
  tailHost.position.set(0, 0.12, 0.96);
  root.add(tailHost);
  for (let i = 0; i < 5; i++) {
    const col = spec.rainbow ? rainbowHex[(i + 1) % rainbowHex.length] : spec.accent;
    const seg = new T.Mesh(
      new T.CapsuleGeometry(0.14 - i * 0.02, 0.38, 4, 8),
      mat(col, { emissive: col, emissiveIntensity: 0.55, roughness: 0.35 }),
    );
    seg.rotation.x = Math.PI / 2;
    seg.position.set(0, 0, 0.22);
    tailHost.add(seg);
    tail.push(tailHost);
    const next = new T.Group();
    next.position.set(0, 0, 0.42);
    tailHost.add(next);
    tailHost = next;
  }

  // Sweeping wings
  const wings = spec.hasWings
    ? [
        addFeatheredWing(root, -1, wingMat, mat(spec.rainbow ? '#ffe66d' : spec.accent, { emissive: spec.accent, emissiveIntensity: 0.3 }), 2.7, 1.05),
        addFeatheredWing(root, 1, wingMat, mat(spec.rainbow ? '#54a0ff' : spec.accent, { emissive: spec.accent, emissiveIntensity: 0.3 }), 2.7, 1.05),
      ]
    : [];

  return {
    root,
    animate(t, energy) {
      const flap = Math.sin(t * (5.2 + energy * 2.5));
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.25 + flap * 0.62);
        w.outerPivot.rotation.z = w.side * (Math.sin(t * (5.2 + energy * 2.5) - 0.55) * 0.45);
      }
      for (const l of legs) l.hip.rotation.x = 0.55 + Math.sin(t * 7.2 + l.phase) * 0.58;
      neckGroup.rotation.x = Math.sin(t * 3.6) * 0.08;
      tail.forEach((seg, i) => {
        seg.rotation.y = Math.sin(t * 6.5 - i * 0.65) * 0.24;
        seg.rotation.x = -0.15 + Math.cos(t * 5.2 - i * 0.5) * 0.14;
      });
      mane.forEach((tuft, i) => {
        tuft.rotation.z = Math.sin(t * 8 - i * 0.6) * 0.18;
      });
    },
  };
}

function buildHero(spec) {
  const root = new T.Group();
  const suitMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.48 : 0.16, roughness: 0.32, metalness: 0.25 });
  const bootMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: 0.22, roughness: 0.35, metalness: 0.2 });
  const accentMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.72, roughness: 0.2, metalness: 0.6 });
  const skinMat = mat(spec.hasHelmet ? spec.primary : '#f2c6a0', { roughness: 0.5, metalness: spec.hasHelmet ? 0.55 : 0.05 });

  // Horizontal heroic flying pose (facing -Z)
  const body = new T.Group();
  root.add(body);

  // Chest & waist
  const chest = new T.Mesh(new T.BoxGeometry(0.76, 0.42, 0.92), suitMat);
  chest.position.set(0, 0.05, -0.15);
  body.add(chest);

  const belt = new T.Mesh(new T.BoxGeometry(0.68, 0.38, 0.22), accentMat);
  belt.position.set(0, 0.02, 0.4);
  body.add(belt);

  // Iconic chest crest (visible from below/front & glows softly)
  const emblem = new T.Mesh(new T.OctahedronGeometry(0.22, 0), accentMat);
  emblem.scale.set(1.2, 0.3, 1.3);
  emblem.position.set(0, -0.15, -0.22);
  body.add(emblem);

  // Head + hair or helmet visor
  const head = new T.Mesh(new T.SphereGeometry(0.27, 14, 12), skinMat);
  head.position.set(0, 0.16, -0.82);
  body.add(head);

  if (spec.hasHelmet) {
    const visor = new T.Mesh(new T.SphereGeometry(0.22, 12, 10), accentMat);
    visor.scale.set(1.15, 0.75, 0.8);
    visor.position.set(0, 0.15, -0.98);
    body.add(visor);
  } else if (spec.hasBroom) {
    const brim = new T.Mesh(new T.CylinderGeometry(0.45, 0.45, 0.05, 14), bootMat);
    brim.position.set(0, 0.36, -0.78);
    const cone = new T.Mesh(new T.ConeGeometry(0.24, 0.65, 10), bootMat);
    cone.position.set(0, 0.68, -0.74);
    cone.rotation.x = 0.2;
    body.add(brim, cone);
  } else {
    const hair = new T.Mesh(new T.SphereGeometry(0.275, 12, 10), mat('#1b1924', { roughness: 0.7 }));
    hair.scale.set(1, 0.9, 1);
    hair.position.set(0, 0.22, -0.76);
    body.add(hair);
  }

  // Right arm stretched forward (classic Superman fist!), left arm angled back
  const rightArm = new T.Mesh(new T.CapsuleGeometry(0.11, 0.95, 4, 8), suitMat);
  rightArm.rotation.x = Math.PI / 2;
  rightArm.position.set(0.42, 0.08, -1.02);
  const fist = new T.Mesh(new T.SphereGeometry(0.13, 8, 8), spec.hasHelmet ? accentMat : skinMat);
  fist.position.set(0.42, 0.08, -1.56);
  body.add(rightArm, fist);

  const leftArm = new T.Mesh(new T.CapsuleGeometry(0.11, 0.8, 4, 8), suitMat);
  leftArm.rotation.x = Math.PI / 2 - 0.15;
  leftArm.rotation.z = 0.25;
  leftArm.position.set(-0.48, -0.02, 0.05);
  body.add(leftArm);

  // Legs + heroic boots
  const legs = [];
  for (const [sx, dy, dz] of [
    [-0.19, -0.02, 1.05],
    [0.19, 0.06, 1.15],
  ]) {
    const legGroup = new T.Group();
    legGroup.position.set(sx, dy, 0.55);
    const thigh = new T.Mesh(new T.CapsuleGeometry(0.125, 0.62, 4, 8), suitMat);
    thigh.rotation.x = Math.PI / 2;
    thigh.position.set(0, 0, 0.36);
    const boot = new T.Mesh(new T.CapsuleGeometry(0.12, 0.52, 4, 8), bootMat);
    boot.rotation.x = Math.PI / 2;
    boot.position.set(0, -0.02, 0.96);
    legGroup.add(thigh, boot);
    body.add(legGroup);
    legs.push(legGroup);
  }

  // Optional halo
  if (spec.hasHalo) {
    const halo = new T.Mesh(new T.TorusGeometry(0.32, 0.045, 8, 24), accentMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 0.58, -0.82);
    body.add(halo);
  }

  // Optional broomstick
  if (spec.hasBroom) {
    const stick = new T.Mesh(new T.CylinderGeometry(0.05, 0.05, 3.2, 8), mat('#784c2b', { roughness: 0.8 }));
    stick.rotation.x = Math.PI / 2;
    stick.position.set(0, -0.26, 0.1);
    const bristles = new T.Mesh(new T.ConeGeometry(0.28, 0.95, 10), mat('#d4a359', { roughness: 0.9 }));
    bristles.rotation.x = -Math.PI / 2;
    bristles.position.set(0, -0.26, 1.85);
    body.add(stick, bristles);
  }

  // Optional hoverboard
  if (spec.hasBoard) {
    const board = new T.Mesh(new T.BoxGeometry(0.95, 0.08, 2.4), accentMat);
    board.position.set(0, -0.35, 0.1);
    body.add(board);
  }

  // Optional jetpack / thrusters
  const flames = [];
  if (spec.hasJetpack) {
    for (const sx of [-0.22, 0.22]) {
      const pack = new T.Mesh(new T.CylinderGeometry(0.11, 0.13, 0.65, 8), bootMat);
      pack.rotation.x = Math.PI / 2;
      pack.position.set(sx, 0.28, 0.15);
      const flame = new T.Mesh(
        new T.ConeGeometry(0.13, 0.85, 8),
        mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 1.4, transparent: true, opacity: 0.85 }),
      );
      flame.rotation.x = Math.PI / 2;
      flame.position.set(sx, 0.28, 0.88);
      body.add(pack, flame);
      flames.push(flame);
    }
  }

  const cape = spec.hasCape ? addCape(body, spec.secondary, 1.15) : [];
  const wings = spec.hasWings
    ? [
        addFeatheredWing(body, -1, mat(spec.primary, { emissive: spec.accent, emissiveIntensity: 0.25 }), accentMat, 2.4, 0.95),
        addFeatheredWing(body, 1, mat(spec.primary, { emissive: spec.accent, emissiveIntensity: 0.25 }), accentMat, 2.4, 0.95),
      ]
    : [];

  return {
    root,
    animate(t, energy) {
      cape.forEach((seg, i) => {
        seg.rotation.x = 0.08 + Math.sin(t * (9.5 + energy * 4) - i * 0.85) * (0.14 + i * 0.025);
        seg.rotation.z = Math.cos(t * 6.2 - i * 0.7) * 0.06;
      });
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.2 + Math.sin(t * 5.2) * 0.55);
        w.outerPivot.rotation.z = w.side * Math.sin(t * 5.2 - 0.5) * 0.4;
      }
      legs[0].rotation.x = Math.sin(t * 2.6) * 0.06;
      legs[1].rotation.x = -Math.sin(t * 2.6) * 0.06;
      for (const f of flames) f.scale.set(1, 0.85 + Math.sin(t * 32) * 0.25 + energy * 1.1, 1);
    },
  };
}

function buildCat(spec) {
  const root = new T.Group();
  const furMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.45 : 0.14, roughness: 0.55 });
  const bellyMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.12, roughness: 0.6 });
  const noseMat = mat('#ff8fab', { emissive: '#ff8fab', emissiveIntensity: 0.25, roughness: 0.4 });
  const eyeMat = mat('#7dff9b', { emissive: '#7dff9b', emissiveIntensity: 0.95, roughness: 0.15 });
  const whiskerMat = mat('#f8fafc', { emissive: '#ffffff', emissiveIntensity: 0.2 });

  // Streamlined supercat torso
  const torso = new T.Mesh(new T.CapsuleGeometry(0.4, 1.05, 8, 14), furMat);
  torso.rotation.x = Math.PI / 2;
  root.add(torso);

  const belly = new T.Mesh(new T.CapsuleGeometry(0.32, 0.82, 6, 10), bellyMat);
  belly.rotation.x = Math.PI / 2;
  belly.position.set(0, -0.14, 0.02);
  root.add(belly);

  // Cute round cat head + pointed ears + glowing eyes + whiskers
  const headGroup = new T.Group();
  headGroup.position.set(0, 0.18, -0.82);
  const head = new T.Mesh(new T.SphereGeometry(0.42, 14, 12), furMat);
  head.scale.set(1.06, 0.95, 0.95);
  headGroup.add(head);

  const muzzle = new T.Mesh(new T.SphereGeometry(0.17, 10, 8), bellyMat);
  muzzle.scale.set(1.2, 0.78, 0.8);
  muzzle.position.set(0, -0.08, -0.35);
  const nose = new T.Mesh(new T.SphereGeometry(0.06, 8, 8), noseMat);
  nose.position.set(0, -0.04, -0.46);
  headGroup.add(muzzle, nose);

  for (const s of [-1, 1]) {
    const ear = new T.Mesh(new T.ConeGeometry(0.16, 0.38, 4), furMat);
    ear.position.set(s * 0.24, 0.36, -0.02);
    ear.rotation.z = s * -0.26;
    ear.rotation.y = s * 0.25;
    const innerEar = new T.Mesh(new T.ConeGeometry(0.09, 0.24, 4), noseMat);
    innerEar.position.set(s * 0.24, 0.35, -0.08);
    innerEar.rotation.z = s * -0.26;
    const eye = new T.Mesh(new T.SphereGeometry(0.07, 8, 8), eyeMat);
    eye.position.set(s * 0.16, 0.06, -0.36);
    headGroup.add(ear, innerEar, eye);

    // 3 whiskers per cheek
    for (let i = -1; i <= 1; i++) {
      const w = new T.Mesh(new T.BoxGeometry(0.36, 0.014, 0.014), whiskerMat);
      w.position.set(s * 0.28, -0.07 + i * 0.04, -0.36);
      w.rotation.z = s * i * 0.14;
      w.rotation.y = s * -0.18;
      headGroup.add(w);
    }
  }
  root.add(headGroup);

  // Stretched front & back paws
  const paws = [];
  for (const [sx, sy, sz, rotX, phase] of [
    [-0.24, -0.04, -0.92, Math.PI / 2 - 0.12, 0],
    [0.24, -0.04, -0.92, Math.PI / 2 - 0.12, 0.6],
    [-0.25, -0.08, 0.92, Math.PI / 2 + 0.15, Math.PI],
    [0.25, -0.08, 0.92, Math.PI / 2 + 0.15, Math.PI + 0.6],
  ]) {
    const pivot = new T.Group();
    pivot.position.set(sx, sy, sz * 0.62);
    const limb = new T.Mesh(new T.CapsuleGeometry(0.09, 0.56, 4, 8), furMat);
    limb.rotation.x = rotX;
    limb.position.set(0, 0, Math.sign(sz) * 0.3);
    const tip = new T.Mesh(new T.SphereGeometry(0.105, 8, 8), bellyMat);
    tip.position.set(0, 0, Math.sign(sz) * 0.62);
    pivot.add(limb, tip);
    root.add(pivot);
    paws.push({ pivot, phase });
  }

  // Articulated sinuous swishing cat tail
  const tail = [];
  let host = new T.Group();
  host.position.set(0, 0.16, 0.82);
  root.add(host);
  for (let i = 0; i < 6; i++) {
    const seg = new T.Mesh(new T.CapsuleGeometry(0.085 - i * 0.008, 0.3, 4, 8), i === 5 ? bellyMat : furMat);
    seg.rotation.x = Math.PI / 2;
    seg.position.set(0, 0, 0.18);
    host.add(seg);
    tail.push(host);
    const next = new T.Group();
    next.position.set(0, 0, 0.34);
    host.add(next);
    host = next;
  }

  const cape = spec.hasCape ? addCape(root, spec.secondary, 0.95) : [];
  const wings = spec.hasWings
    ? [
        addFeatheredWing(root, -1, furMat, bellyMat, 2.2, 0.9),
        addFeatheredWing(root, 1, furMat, bellyMat, 2.2, 0.9),
      ]
    : [];

  return {
    root,
    animate(t, energy) {
      headGroup.rotation.z = Math.sin(t * 2.2) * 0.08;
      for (const p of paws) p.pivot.rotation.x = Math.sin(t * 5.0 + p.phase) * 0.16;
      tail.forEach((seg, i) => {
        seg.rotation.y = Math.sin(t * 4.5 - i * 0.65) * 0.3;
        seg.rotation.x = 0.14 + Math.cos(t * 3.8 - i * 0.55) * 0.16;
      });
      cape.forEach((seg, i) => {
        seg.rotation.x = 0.08 + Math.sin(t * (9.0 + energy * 4) - i * 0.85) * (0.14 + i * 0.025);
      });
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.2 + Math.sin(t * 5.6) * 0.58);
        w.outerPivot.rotation.z = w.side * Math.sin(t * 5.6 - 0.5) * 0.4;
      }
    },
  };
}

function buildDog(spec) {
  const root = new T.Group();
  const furMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.45 : 0.14, roughness: 0.58 });
  const earMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: 0.06, roughness: 0.68 });
  const muzzleMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.1, roughness: 0.6 });
  const collarMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: 0.3, roughness: 0.35 });
  const tagMat = mat('#fbbf24', { emissive: '#fbbf24', emissiveIntensity: 0.7, metalness: 0.7, roughness: 0.2 });
  const noseMat = mat('#18181b', { roughness: 0.25, metalness: 0.2 });

  // Athletic flying dog torso
  const torso = new T.Mesh(new T.CapsuleGeometry(0.45, 1.2, 8, 14), furMat);
  torso.rotation.x = Math.PI / 2;
  root.add(torso);

  // Collar + gold dog tag
  const collar = new T.Mesh(new T.TorusGeometry(0.37, 0.065, 8, 18), collarMat);
  collar.position.set(0, 0.08, -0.62);
  const tag = new T.Mesh(new T.CylinderGeometry(0.11, 0.11, 0.04, 12), tagMat);
  tag.rotation.x = Math.PI / 2;
  tag.position.set(0, -0.34, -0.66);
  root.add(collar, tag);

  // Expressive canine head + boxy snout + floppy wind-blown ears
  const headGroup = new T.Group();
  headGroup.position.set(0, 0.24, -0.92);
  const cranium = new T.Mesh(new T.SphereGeometry(0.4, 14, 12), furMat);
  const snout = new T.Mesh(new T.BoxGeometry(0.38, 0.28, 0.52), muzzleMat);
  snout.position.set(0, -0.08, -0.42);
  const nose = new T.Mesh(new T.SphereGeometry(0.095, 10, 8), noseMat);
  nose.scale.set(1.25, 0.85, 0.9);
  nose.position.set(0, -0.02, -0.69);
  const tongue = new T.Mesh(new T.BoxGeometry(0.14, 0.04, 0.22), mat('#ff6b8a', { roughness: 0.4 }));
  tongue.position.set(0.06, -0.22, -0.52);
  tongue.rotation.x = 0.45;
  headGroup.add(cranium, snout, nose, tongue);

  const ears = [];
  for (const s of [-1, 1]) {
    const eye = new T.Mesh(new T.SphereGeometry(0.065, 8, 8), noseMat);
    eye.position.set(s * 0.18, 0.1, -0.34);
    headGroup.add(eye);

    const earPivot = new T.Group();
    earPivot.position.set(s * 0.34, 0.16, -0.02);
    const ear = new T.Mesh(new T.BoxGeometry(0.14, 0.48, 0.3), earMat);
    ear.position.set(s * 0.08, -0.2, 0.06);
    ear.rotation.z = s * 0.35;
    earPivot.add(ear);
    headGroup.add(earPivot);
    ears.push({ earPivot, s });
  }
  root.add(headGroup);

  // Heroic flying front & back legs
  const legs = [];
  for (const [sx, sy, sz, phase] of [
    [-0.28, -0.08, -0.96, 0],
    [0.28, -0.08, -0.96, 0.5],
    [-0.28, -0.1, 0.98, Math.PI],
    [0.28, -0.1, 0.98, Math.PI + 0.5],
  ]) {
    const pivot = new T.Group();
    pivot.position.set(sx, sy, sz * 0.62);
    const limb = new T.Mesh(new T.CapsuleGeometry(0.11, 0.62, 4, 8), furMat);
    limb.rotation.x = Math.PI / 2;
    limb.position.set(0, 0, Math.sign(sz) * 0.34);
    const paw = new T.Mesh(new T.SphereGeometry(0.13, 8, 8), muzzleMat);
    paw.position.set(0, -0.02, Math.sign(sz) * 0.68);
    pivot.add(limb, paw);
    root.add(pivot);
    legs.push({ pivot, phase });
  }

  // Happy fast-wagging dog tail
  const tailPivot = new T.Group();
  tailPivot.position.set(0, 0.22, 0.92);
  const tailMesh = new T.Mesh(new T.CapsuleGeometry(0.095, 0.72, 4, 8), furMat);
  tailMesh.rotation.x = 0.75;
  tailMesh.position.set(0, 0.26, 0.32);
  tailPivot.add(tailMesh);
  root.add(tailPivot);

  const cape = spec.hasCape ? addCape(root, spec.secondary, 1.05) : [];
  const wings = spec.hasWings
    ? [
        addFeatheredWing(root, -1, furMat, muzzleMat, 2.5, 1.0),
        addFeatheredWing(root, 1, furMat, muzzleMat, 2.5, 1.0),
      ]
    : [];

  return {
    root,
    animate(t, energy) {
      // Wag faster with music energy!
      tailPivot.rotation.z = Math.sin(t * (12 + energy * 8)) * 0.58;
      for (const { earPivot, s } of ears) {
        earPivot.rotation.z = s * (0.45 + Math.sin(t * (10 + energy * 5) + s) * 0.28);
        earPivot.rotation.x = 0.35 + Math.cos(t * 8) * 0.14;
      }
      for (const l of legs) l.pivot.rotation.x = Math.sin(t * 4.5 + l.phase) * 0.14;
      cape.forEach((seg, i) => {
        seg.rotation.x = 0.08 + Math.sin(t * (9.5 + energy * 4) - i * 0.85) * (0.14 + i * 0.025);
      });
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.2 + Math.sin(t * 5.2) * 0.58);
        w.outerPivot.rotation.z = w.side * Math.sin(t * 5.2 - 0.5) * 0.4;
      }
    },
  };
}

function buildDragon(spec) {
  const root = new T.Group();
  const scaleMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: spec.neon ? 0.45 : 0.16, roughness: 0.4, metalness: 0.25 });
  const wingMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: 0.32, roughness: 0.45, side: T.DoubleSide });
  const hornMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.85, roughness: 0.2 });

  const torso = new T.Mesh(new T.CapsuleGeometry(0.48, 1.5, 8, 12), scaleMat);
  torso.rotation.x = Math.PI / 2;
  root.add(torso);

  // Sinuous neck + horned dragon head
  const neck = new T.Group();
  neck.position.set(0, 0.2, -0.9);
  const n1 = new T.Mesh(new T.CapsuleGeometry(0.24, 0.85, 6, 10), scaleMat);
  n1.rotation.x = 1.15;
  n1.position.set(0, 0.24, -0.45);
  const snout = new T.Mesh(new T.BoxGeometry(0.42, 0.3, 0.78), scaleMat);
  snout.position.set(0, 0.44, -1.05);
  neck.add(n1, snout);
  for (const s of [-1, 1]) {
    const horn = new T.Mesh(new T.ConeGeometry(0.06, 0.55, 6), hornMat);
    horn.position.set(s * 0.18, 0.65, -0.78);
    horn.rotation.x = 0.75;
    horn.rotation.z = s * -0.35;
    const eye = new T.Mesh(new T.SphereGeometry(0.055, 6, 6), hornMat);
    eye.position.set(s * 0.19, 0.5, -1.16);
    neck.add(horn, eye);
  }
  root.add(neck);

  // Huge sweeping bat-like wings
  const wings = [
    addFeatheredWing(root, -1, scaleMat, wingMat, 3.6, 1.45),
    addFeatheredWing(root, 1, scaleMat, wingMat, 3.6, 1.45),
  ];

  // Undulating spiked tail
  const tail = [];
  let host = new T.Group();
  host.position.set(0, 0.05, 1.05);
  root.add(host);
  for (let i = 0; i < 6; i++) {
    const seg = new T.Mesh(new T.CapsuleGeometry(0.24 - i * 0.032, 0.48, 4, 8), scaleMat);
    seg.rotation.x = Math.PI / 2;
    seg.position.set(0, 0, 0.28);
    const spike = new T.Mesh(new T.ConeGeometry(0.05, 0.24, 5), hornMat);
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
      const f = Math.sin(t * (4.1 + energy * 1.8));
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.18 + f * 0.68);
        w.outerPivot.rotation.z = w.side * Math.sin(t * (4.1 + energy * 1.8) - 0.6) * 0.5;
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
  const bodyMat = mat(spec.primary, { emissive: spec.fire || spec.neon ? spec.primary : 0x000000, emissiveIntensity: spec.fire || spec.neon ? 0.55 : 0.15 });
  const wingMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: spec.fire ? 0.72 : 0.28 });
  const accentMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.85 });

  const body = new T.Mesh(new T.CapsuleGeometry(0.32, 1.15, 8, 12), bodyMat);
  body.rotation.x = Math.PI / 2;
  root.add(body);

  const head = new T.Mesh(new T.SphereGeometry(0.24, 10, 10), bodyMat);
  head.position.set(0, 0.18, -0.78);
  const beak = new T.Mesh(new T.ConeGeometry(0.09, 0.36, 6), accentMat);
  beak.rotation.x = -Math.PI / 2;
  beak.position.set(0, 0.14, -1.08);
  root.add(head, beak);

  // Fan tail feathers
  const tailFan = new T.Group();
  tailFan.position.set(0, 0.04, 0.78);
  for (let i = -2; i <= 2; i++) {
    const feather = new T.Mesh(new T.BoxGeometry(0.18, 0.04, 1.15 + (2 - Math.abs(i)) * 0.25), i % 2 === 0 ? accentMat : wingMat);
    feather.position.set(i * 0.18, 0, 0.55);
    feather.rotation.y = i * 0.16;
    tailFan.add(feather);
  }
  root.add(tailFan);

  const wings = [
    addFeatheredWing(root, -1, bodyMat, wingMat, 3.1, 1.15),
    addFeatheredWing(root, 1, bodyMat, wingMat, 3.1, 1.15),
  ];

  return {
    root,
    animate(t, energy) {
      const f = Math.sin(t * (5.6 + energy * 2.2));
      for (const w of wings) {
        w.root.rotation.z = w.side * (0.12 + f * 0.64);
        w.outerPivot.rotation.z = w.side * Math.sin(t * (5.6 + energy * 2.2) - 0.55) * 0.45;
      }
      tailFan.rotation.x = Math.sin(t * 3.5) * 0.14;
    },
  };
}

function buildCraft(spec) {
  const root = new T.Group();
  const hullMat = mat(spec.primary, { roughness: 0.25, metalness: 0.72, emissive: spec.neon ? spec.primary : 0x000000, emissiveIntensity: 0.35 });
  const trimMat = mat(spec.secondary, { roughness: 0.35, metalness: 0.55 });
  const glowMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 1.4, roughness: 0.15 });

  const thrusters = [];
  if (spec.isCar) {
    const chassis = new T.Mesh(new T.BoxGeometry(1.5, 0.48, 3.0), hullMat);
    const cabin = new T.Mesh(new T.BoxGeometry(1.18, 0.42, 1.35), trimMat);
    cabin.position.set(0, 0.42, 0.05);
    root.add(chassis, cabin);
    for (const [wx, wz] of [
      [-0.82, -0.95],
      [0.82, -0.95],
      [-0.82, 0.95],
      [0.82, 0.95],
    ]) {
      const wheel = new T.Mesh(new T.CylinderGeometry(0.28, 0.28, 0.16, 12), glowMat);
      wheel.position.set(wx, -0.18, wz);
      root.add(wheel);
    }
    for (const sx of [-0.42, 0.42]) {
      const jet = new T.Mesh(new T.ConeGeometry(0.18, 0.95, 10), glowMat);
      jet.rotation.x = Math.PI / 2;
      jet.position.set(sx, -0.02, 1.95);
      root.add(jet);
      thrusters.push(jet);
    }
  } else if (spec.isRocket) {
    const body = new T.Mesh(new T.CylinderGeometry(0.36, 0.44, 2.4, 14), hullMat);
    body.rotation.x = Math.PI / 2;
    const nose = new T.Mesh(new T.ConeGeometry(0.36, 1.05, 14), trimMat);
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
    const jet = new T.Mesh(new T.ConeGeometry(0.32, 1.5, 12), glowMat);
    jet.rotation.x = Math.PI / 2;
    jet.position.set(0, 0, 1.95);
    root.add(jet);
    thrusters.push(jet);
  } else {
    // Sleek delta starfighter
    const nose = new T.Mesh(new T.ConeGeometry(0.38, 2.9, 6), hullMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 0, -0.35);
    const canopy = new T.Mesh(new T.CapsuleGeometry(0.2, 0.72, 6, 10), glowMat);
    canopy.rotation.x = Math.PI / 2;
    canopy.position.set(0, 0.25, -0.2);
    const wing = new T.Mesh(new T.BoxGeometry(3.8, 0.08, 1.15), hullMat);
    wing.position.set(0, -0.02, 0.45);
    const fin = new T.Mesh(new T.BoxGeometry(0.08, 0.85, 0.95), trimMat);
    fin.position.set(0, 0.44, 0.72);
    root.add(nose, canopy, wing, fin);
    for (const sx of [-0.52, 0.52]) {
      const pod = new T.Mesh(new T.CylinderGeometry(0.16, 0.19, 0.9, 10), trimMat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(sx, -0.04, 0.95);
      const jet = new T.Mesh(new T.ConeGeometry(0.16, 1.25, 10), glowMat);
      jet.rotation.x = Math.PI / 2;
      jet.position.set(sx, -0.04, 1.95);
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
  const bodyMat = mat(spec.primary, { emissive: spec.secondary, emissiveIntensity: 0.32, roughness: 0.35 });
  const glowMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.95, roughness: 0.2 });

  const body = new T.Mesh(new T.CapsuleGeometry(0.75, 2.0, 10, 16), bodyMat);
  body.rotation.x = Math.PI / 2;
  body.scale.set(1.0, 1.0, 0.86);
  root.add(body);

  // Glowing side stripes
  for (const s of [-1, 1]) {
    const stripe = new T.Mesh(new T.BoxGeometry(0.08, 0.14, 2.2), glowMat);
    stripe.position.set(s * 0.74, -0.08, -0.1);
    root.add(stripe);
  }

  // Sweeping pectoral fins
  const fins = [];
  for (const s of [-1, 1]) {
    const fin = new T.Mesh(new T.BoxGeometry(1.9, 0.08, 0.72), glowMat);
    fin.position.set(s * 1.35, -0.15, -0.2);
    fin.rotation.y = s * -0.3;
    root.add(fin);
    fins.push({ fin, s });
  }

  // Undulating tail fluke
  const tailPivot = new T.Group();
  tailPivot.position.set(0, 0, 1.45);
  const stalk = new T.Mesh(new T.CapsuleGeometry(0.32, 0.95, 6, 10), bodyMat);
  stalk.rotation.x = Math.PI / 2;
  stalk.position.set(0, 0, 0.55);
  const fluke = new T.Mesh(new T.BoxGeometry(2.1, 0.09, 0.72), glowMat);
  fluke.position.set(0, 0, 1.25);
  tailPivot.add(stalk, fluke);
  root.add(tailPivot);

  return {
    root,
    animate(t, energy) {
      tailPivot.rotation.x = Math.sin(t * (2.6 + energy * 1.4)) * 0.34;
      for (const { fin, s } of fins) fin.rotation.z = s * (-0.12 + Math.sin(t * 2.6 - 0.8) * 0.22);
    },
  };
}

function buildButterfly(spec) {
  const root = new T.Group();
  const bodyMat = mat('#221c2e', { roughness: 0.5 });
  const foreMat = mat(spec.primary, { emissive: spec.primary, emissiveIntensity: 0.65, side: T.DoubleSide, transparent: true, opacity: 0.9 });
  const hindMat = mat(spec.secondary, { emissive: spec.secondary, emissiveIntensity: 0.6, side: T.DoubleSide, transparent: true, opacity: 0.88 });
  const spotMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.95 });

  const body = new T.Mesh(new T.CapsuleGeometry(0.14, 1.1, 6, 8), bodyMat);
  body.rotation.x = Math.PI / 2;
  root.add(body);

  const wings = [];
  for (const s of [-1, 1]) {
    const pivot = new T.Group();
    pivot.position.set(s * 0.14, 0.06, -0.05);
    const fore = new T.Mesh(new T.CircleGeometry(1.35, 16), foreMat);
    fore.rotation.x = -Math.PI / 2;
    fore.scale.set(1.15, 0.82, 1);
    fore.position.set(s * 1.25, 0, -0.35);
    const hind = new T.Mesh(new T.CircleGeometry(0.92, 16), hindMat);
    hind.rotation.x = -Math.PI / 2;
    hind.position.set(s * 0.88, -0.02, 0.68);
    const spot = new T.Mesh(new T.CircleGeometry(0.34, 12), spotMat);
    spot.rotation.x = -Math.PI / 2;
    spot.position.set(s * 1.45, 0.03, -0.35);
    pivot.add(fore, hind, spot);
    root.add(pivot);
    wings.push({ pivot, s });
  }

  return {
    root,
    animate(t, energy) {
      const f = Math.sin(t * (8.5 + energy * 3.5));
      for (const { pivot, s } of wings) pivot.rotation.z = s * (0.28 + f * 0.72);
    },
  };
}

function buildUfo(spec) {
  const root = new T.Group();
  const discMat = mat(spec.primary, { roughness: 0.18, metalness: 0.85 });
  const domeMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 0.55, transparent: true, opacity: 0.72, roughness: 0.1 });
  const rimMat = mat(spec.accent, { emissive: spec.accent, emissiveIntensity: 1.4 });

  const spin = new T.Group();
  const disc = new T.Mesh(new T.CylinderGeometry(1.2, 2.0, 0.34, 24), discMat);
  const bottom = new T.Mesh(new T.CylinderGeometry(2.0, 0.9, 0.24, 24), discMat);
  bottom.position.y = -0.28;
  const dome = new T.Mesh(new T.SphereGeometry(0.95, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
  dome.position.y = 0.12;
  spin.add(disc, bottom, dome);

  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const bulb = new T.Mesh(new T.SphereGeometry(0.11, 8, 8), rimMat);
    bulb.position.set(Math.cos(a) * 1.88, -0.05, Math.sin(a) * 1.88);
    spin.add(bulb);
  }
  root.add(spin);

  const beam = new T.Mesh(
    new T.ConeGeometry(1.5, 4.2, 18, 1, true),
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

export class FlyerActor {
  constructor(scene, glowTexture, config) {
    this.scene = scene;
    this.map = glowTexture;
    this.config = config || { prompt: '', scale: 1, formation: 'center', trail: 'auto' };
    this.spec = describeFlyer(this.config.prompt);
    this.trails = [];
    this.trailAcc = 0;
    this.trailStep = 0;
    this.pulseBoost = 0;
    if (!this.spec) return;

    const builders = {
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
    const built = (builders[this.spec.kind] || buildHero)(this.spec);
    this.root = built.root;
    this.animatePart = built.animate;
    const sc = this.spec.scale * (this.config.scale ?? 1);
    this.root.scale.setScalar(sc);
    this.scene.add(this.root);
  }

  pulse(strength = 0.5) {
    this.pulseBoost = Math.min(1, this.pulseBoost + strength * 0.45);
  }

  trailColor() {
    const mode = this.config.trail && this.config.trail !== 'auto' ? this.config.trail : this.spec.trail;
    if (mode === 'none') return null;
    if (mode === 'rainbow') return rainbowHex[this.trailStep++ % rainbowHex.length];
    if (mode === 'fire') return ['#ff5a1f', '#ff9f1c', '#ffe66d'][this.trailStep++ % 3];
    if (mode === 'neon') return this.spec.accent;
    return this.trailStep++ % 2 === 0 ? this.spec.accent : '#ffffff';
  }

  update({ dt, elapsed, distance, land, p, metrics, playing }) {
    if (!this.root) return;
    this.pulseBoost = Math.max(0, this.pulseBoost - dt * 2.2);
    const energy = playing ? Math.min(1, (metrics?.rms || 0) * 3.2 + this.pulseBoost * 0.5) : 0.12;
    const form = this.config.formation || 'center';
    const lead = 16;
    const s = distance + lead;

    let laneOffset = Math.sin(elapsed * 0.85) * 1.4;
    if (form === 'left') laneOffset = -5.5 + Math.sin(elapsed * 0.9) * 0.8;
    else if (form === 'right') laneOffset = 5.5 + Math.sin(elapsed * 0.9) * 0.8;
    else if (form === 'weave') laneOffset = Math.sin(elapsed * 1.15) * 6.5;

    const x = land.path(s) + laneOffset;
    const aheadX = land.path(s + 5) + laneOffset;
    const slope = aheadX - x;
    const camY = p.height + Math.sin(distance * 0.025) * 1.65 + Math.sin(distance * 0.009) * 1.4;
    const hoverY = camY - (p.canyon ? 1.2 : 2.3) + Math.sin(elapsed * 2.2) * 0.65 + energy * 1.3;
    const minGround = land.ground(x, s) + 2.2;

    this.root.position.set(x, Math.max(minGround, hoverY), -s);
    this.root.rotation.y = Math.atan2(-(aheadX - x), 5) * 0.6;
    this.root.rotation.z = T.MathUtils.clamp(-slope * 0.24 - (form === 'weave' ? Math.cos(elapsed * 1.15) * 0.35 : 0), -0.6, 0.6);
    this.root.rotation.x = T.MathUtils.clamp(Math.cos(elapsed * 2.2) * 0.08 + energy * 0.12, -0.25, 0.32);

    this.animatePart(elapsed, energy);

    // Emit glowing world-space wake particles behind the flyer
    const trailMode = this.config.trail && this.config.trail !== 'auto' ? this.config.trail : this.spec.trail;
    if (trailMode !== 'none') {
      this.trailAcc += dt;
      const step = playing ? 0.045 : 0.09;
      if (this.trailAcc >= step) {
        this.trailAcc = 0;
        const col = this.trailColor();
        if (col) {
          const sprite = new T.Sprite(
            new T.SpriteMaterial({
              map: this.map,
              color: col,
              transparent: true,
              opacity: 0.82,
              depthWrite: false,
              blending: T.AdditiveBlending,
              fog: false,
            }),
          );
          const sc = (1.2 + energy * 1.6) * (this.config.scale ?? 1);
          sprite.position.set(
            this.root.position.x + (Math.random() - 0.5) * 0.7,
            this.root.position.y + (Math.random() - 0.5) * 0.45,
            this.root.position.z + 1.1,
          );
          sprite.scale.setScalar(sc);
          this.scene.add(sprite);
          this.trails.push({ sprite, age: 0, life: 0.75 + energy * 0.4, base: sc });
          if (this.trails.length > 48) {
            const old = this.trails.shift();
            old.sprite.material.dispose();
            old.sprite.removeFromParent();
          }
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
    for (const tr of this.trails) {
      tr.sprite.material.dispose();
      tr.sprite.removeFromParent();
    }
    this.trails = [];
    if (!this.root) return;
    this.root.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    this.root.removeFromParent();
    this.root = null;
  }
}
