import * as T from '/vendor/three.module.js';
import { randomStream } from './landscape.js';

export const span = 96;
function windows(p) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d'),
    rand = randomStream(p.seed);
  ctx.fillStyle = '#405061';
  ctx.fillRect(0, 0, 256, 512);
  for (let y = 0; y < 512; y += 16)
    for (let x = 0; x < 256; x += 16) {
      const lit = rand() < (p.time === 'night' ? 0.31 : 0.12);
      ctx.fillStyle = lit ? (rand() < 0.7 ? '#ffdc8a' : '#bce8ff') : rand() < 0.6 ? '#192336' : '#293b51';
      ctx.fillRect(x + 2, y + 2, 12, 10);
    }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

// Several uneven whorls, with dark undersides and a lighter crown.
function conifer(layers = 5, sides = 10) {
  const xyz = [],
    colors = [],
    rand = randomStream(782);
  function vertex(x, y, z, v) {
    xyz.push(x, y, z);
    colors.push(v, v, v);
  }
  for (let layer = 0; layer < layers; layer++) {
    const base = (layer * 0.85) / layers + 0.065,
      r = 0.208 - (layer * 0.145) / layers;
    const ring = [];
    for (let j = 0; j < sides; j++) {
      const a = j * ((2 * Math.PI) / sides) + layer;
      const radius = r * (0.58 + rand() * 0.58);
      ring.push([Math.cos(a) * radius, base + rand() * 0.112, Math.sin(a) * radius, 0.27 + rand() * 0.52]);
    }
    for (let j = 0; j < sides; j++) {
      vertex(...ring[j]);
      vertex(0, base + 1.45 / layers + 0.12 - layer * 0.027, 0, 1.26);
      vertex(...ring[(j + 1) % sides]);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

// Rock layers are drawn per pixel by height. Vertex colors would smear down a cliff,
// where neighboring vertices are many meters apart.
function cliffMaterial(p) {
  const mat = new T.MeshLambertMaterial({ vertexColors: true });
  const bands = (
    p.desert
      ? [0x96432d, 0xc26a40, 0xdb9c66, 0xa9512f, 0xe3b583]
      : [0x5d626e, 0x7d8087, 0x969289, 0x6a6d74, 0xa7a49c]
  ).map((c) => new T.Color(c));
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.bands = { value: bands };
    shader.vertexShader =
      'varying vec3 rockPos;\nvarying vec3 rockNormal;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nrockPos = position;\nrockNormal = normal;',
      );
    shader.fragmentShader =
      `
varying vec3 rockPos;
varying vec3 rockNormal;
uniform vec3 bands[5];
float rockHash(vec2 p){
  p=fract(mod(p,vec2(1024.))*vec2(.1031,.1030));
  p+=dot(p,p.yx+33.33);
  return fract((p.x+p.y)*p.x);
}
float rockNoise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(rockHash(i),rockHash(i+vec2(1.,0.)),f.x),mix(rockHash(i+vec2(0.,1.)),rockHash(i+vec2(1.,1.)),f.x),f.y);
}
vec3 band(float i){return bands[int(rockHash(vec2(i,7.))*4.99)];}
` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  float along=rockPos.z+rockPos.x*.4;
  float level=rockPos.y+4.*rockNoise(vec2(along*.03,2.))+rockNoise(vec2(along*.23,rockPos.y*.2));
  // Uneven layer thickness and grainy edges, closer to weathered rock than stripes.
  level+=1.6*rockNoise(vec2(rockPos.y*.11,5.))+.5*rockNoise(vec2(along*.9,rockPos.y*1.3));
  float layer=level/2.7;
  vec3 stone=mix(band(floor(layer)),band(floor(layer)+1.),smoothstep(.72,1.,fract(layer)));
  stone=mix(stone,(bands[0]+bands[1]+bands[2]+bands[3]+bands[4])*.2,.42);
  // Fade thin lines before they are too fine for the screen, which would shimmer.
  float thin=level*1.35;
  float seam=smoothstep(.16,.0,abs(fract(thin)-.5))*(1.-smoothstep(.25,.7,fwidth(thin)));
  stone*=1.-.3*seam*rockNoise(vec2(along*.15,floor(thin)));
  float crack=rockNoise(vec2(along*.85,rockPos.y*.07))*.6+rockNoise(vec2(along*2.6,rockPos.y*.3))*.4;
  stone*=.62+.62*crack;
  float steep=smoothstep(.86,.6,normalize(rockNormal).y);
  diffuseColor.rgb=mix(diffuseColor.rgb,stone,steep);
  // Less open sky reaches the bottom of a deep canyon.
  diffuseColor.rgb*=mix(.56,1.08,smoothstep(0.,70.,rockPos.y));
}`,
      );
  };
  return mat;
}

export function terrain(p, land) {
  const { ground, noise, width, path, foot, column } = land;
  const cube = new T.BoxGeometry(),
    pine = conifer(),
    farPine = conifer(2, 4);
  const cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 14),
    crown = new T.ConeGeometry(0.52, 1, 14);
  const facade = p.city ? windows(p) : null;
  const terrainMat = new T.MeshLambertMaterial({ vertexColors: true });
  const solid = new T.MeshLambertMaterial(),
    glow = new T.MeshBasicMaterial();
  const tower = new T.MeshLambertMaterial({
    map: facade,
    emissiveMap: facade,
    emissive: 0xffffff,
    emissiveIntensity: p.time === 'night' ? 0.82 : 0.38,
  });
  const stone = new T.IcosahedronGeometry(1, 0);
  const puff = p.cloudPalace ? new T.IcosahedronGeometry(1, 2) : null;
  const rainbowBands = p.cloudPalace
    ? [0xff5978, 0xff9f43, 0xffe66d, 0x55efc4, 0x54a0ff, 0xb983ff].map((hex, i) => ({
        geo: new T.TorusGeometry(34 + i * 1.35, 0.72, 10, 48, Math.PI),
        mat: new T.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.76, fog: false }),
      }))
    : [];
  const boulder = p.canyon ? new T.IcosahedronGeometry(1, 1) : null,
    cliff = p.canyon ? cliffMaterial(p) : null;
  const soil = new T.Color(
    p.cloudPalace ? 0xfff5fb : p.winter ? 0xe5ecfa : p.desert ? 0xc48751 : p.autumn ? 0xb99349 : 0x6a803e,
  );
  const rock = new T.Color(p.desert ? 0xad5b3f : 0x666779),
    ice = new T.Color(0xf4f5ff);
  const beach = new T.Color(p.winter ? 0xffffff : 0xb99c73);
  const color = new T.Color(),
    dummy = new T.Object3D();
  const offsets = [0];
  if (p.canyon) for (let x = 2; x < 420; x += x < 20 ? 2 : x < 50 ? 1 : x < 100 ? 5 : 20) offsets.push(x);
  else for (let x = 2; x < 580; x += x < 62 ? 2 : x < 160 ? 3.5 : x < 320 ? 6 : 13) offsets.push(x);
  offsets.unshift(
    ...offsets
      .slice(1)
      .reverse()
      .map((x) => -x),
  );

  function surface(index) {
    const vertices = [],
      colors = [],
      faces = [],
      cols = offsets.length;
    // One extra row at each end gives steep walls matching normals across segments.
    const rows = p.canyon ? 56 : 40,
      extra = p.canyon ? 1 : 0;
    for (let row = -extra; row <= rows + extra; row++) {
      const s = (index + row / rows) * span;
      for (let c = 0; c < cols; c++) {
        const dx = p.canyon ? column(offsets[c], s) : offsets[c],
          x = path(s) + dx,
          y = ground(x, s);
        vertices.push(x, y, -s);
        const detail = noise(x * 0.34, s * 0.34);
        color.copy(soil);
        if (p.cloudPalace) {
          color.lerp(ice, 0.55 + detail * 0.4);
          if (noise(x * 0.04, s * 0.04) > 0.55) color.lerp(new T.Color(0xffd6f0), 0.35);
          colors.push(...color.toArray());
          const i = vertices.length / 3 - 1;
          if (row > -extra && c) faces.push(i - cols - 1, i - cols, i, i - cols - 1, i, i - 1);
          continue;
        }
        if (p.river && y < 1.6) color.lerp(beach, Math.max(0, Math.min(1, 1 - y * 0.63)));
        const edge = Math.abs(dx) - width(s);
        if (p.farm && edge > 5 && edge < 132) {
          const j = Math.floor((edge - 5) / 32);
          const k = Math.floor(s / 48);
          color.set([0x8fa83a, 0xcd9b3e, 0x9fbb51, 0xe0bf59, 0x856739][Math.floor(noise(j * 7, k) * 4.99)]);
          if (Math.floor(edge / 2) % 2) color.multiplyScalar(0.67);
        }
        if (p.city && edge < 133) color.set(0x444951);
        if (y > 13 && !p.canyon) color.lerp(rock, Math.min(1, (y - 13) / 19));
        if (p.snow) color.lerp(ice, T.MathUtils.clamp((y + detail * 14 - 54) / 11, 0, 1));
        if (!p.river && edge <= (p.city ? 6 : p.farm ? 2.5 : 1.9)) color.set(p.city ? 0x262b38 : 0xa77e53);
        color.multiplyScalar(0.61 + detail * 0.35 + noise(x * 0.07, s * 0.07) * 0.31);
        colors.push(...color.toArray());
        const i = vertices.length / 3 - 1;
        if (row > -extra && c) faces.push(i - cols - 1, i - cols, i, i - cols - 1, i, i - 1);
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geo.setIndex(faces);
    geo.computeVertexNormals();
    if (extra) {
      const strip = (cols - 1) * 6;
      geo.setIndex(faces.slice(strip, -strip));
    }
    return new T.Mesh(geo, cliff || terrainMat);
  }

  function build(index) {
    const group = new T.Group(),
      start = index * span,
      rand = randomStream(p.seed + Math.imul(index, 7919));
    const batches = new Map();
    function put(geo, mat, x, y, s, w, h, d, tint, ry = 0, rz = 0) {
      const key = geo.id + '-' + mat.id;
      if (!batches.has(key)) batches.set(key, { geo, mat, items: [] });
      batches.get(key).items.push([x, y, -s, w, h, d, tint, ry, rz]);
    }
    const box = (...a) => put(cube, solid, ...a);
    const lamp = (...a) => put(cube, glow, ...a);
    const groundMesh = surface(index);
    group.add(groundMesh);
    if (p.cloudPalace) {
      // Billowing sunlit cloud banks floating along both sides and underneath the sky road
      for (let i = 0; i < 65; i++) {
        const s = start + span * rand();
        const side = rand() < 0.5 ? -1 : 1;
        const dist = 14 + Math.pow(rand(), 1.35) * 165;
        const x = path(s) + side * dist;
        const y = 1 + rand() * 24;
        const r = 4 + rand() * 11;
        const tint = rand() < 0.55 ? 0xffffff : rand() < 0.7 ? 0xffe8f6 : 0xebe4ff;
        put(puff, solid, x, y, s, r * 1.65, r * 0.72, r * 1.35, tint, rand() * 6);
        put(puff, solid, x + r * 0.7, y + r * 0.25, s + r * 0.2, r * 1.1, r * 0.65, r * 1.0, 0xffffff, rand() * 6);
      }

      // Giant glowing 6-band rainbow arch spanning overhead so flyers soar right through it!
      if (index % 2 === 0 || index === 1) {
        const s = start + span * 0.55;
        const arch = new T.Group();
        arch.position.set(path(s), 2, -s);
        arch.rotation.y = -Math.atan((path(s + 6) - path(s - 6)) / 12);
        for (const band of rainbowBands) arch.add(new T.Mesh(band.geo, band.mat));
        group.add(arch);
      }

      // Floating Unicorn Crystal Castles on cloud islands flanking the sky path!
      for (const side of [-1, 1]) {
        if (rand() > 0.72 && index !== 0 && index !== 1) continue;
        const s = start + 24 + rand() * 54;
        const dist = 34 + rand() * 52;
        const cx = path(s) + side * dist;
        const cy = 9 + rand() * 14;
        const scale = 0.85 + rand() * 0.7;

        // Fluffy cloud island foundation
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          put(puff, solid, cx + Math.cos(a) * 10 * scale, cy - 2.5 * scale, s + Math.sin(a) * 10 * scale, 11 * scale, 5.2 * scale, 10 * scale, 0xffffff, a);
        }
        put(puff, solid, cx, cy - 3.5 * scale, s, 15 * scale, 6.2 * scale, 14 * scale, 0xffedf8);

        // Pearlescent castle keep & courtyard walls
        const wallTint = rand() < 0.5 ? 0xf8f4ff : 0xfff5fc;
        const roofTint = rand() < 0.34 ? 0xf472b6 : rand() < 0.67 ? 0xa78bfa : 0x38bdf8;
        box(cx, cy + 5.5 * scale, s, 14 * scale, 11 * scale, 14 * scale, wallTint);
        box(cx, cy + 12.5 * scale, s, 9 * scale, 8 * scale, 9 * scale, 0xffffff);

        // Tall central Unicorn Crystal Spire + golden glowing star finial
        put(cylinder, solid, cx, cy + 21 * scale, s, 4.4 * scale, 14 * scale, 4.4 * scale, 0xffffff);
        put(crown, solid, cx, cy + 32 * scale, s, 5.8 * scale, 9.5 * scale, 5.8 * scale, roofTint);
        lamp(cx, cy + 37.5 * scale, s, 1.3 * scale, 1.3 * scale, 1.3 * scale, 0xffe66d);

        // 4 corner fairy-tale towers with pastel pointed roofs & glowing crystal windows
        for (const [ox, oz] of [
          [-7.5, -7.5],
          [7.5, -7.5],
          [-7.5, 7.5],
          [7.5, 7.5],
        ]) {
          const tx = cx + ox * scale;
          const tz = s + oz * scale;
          put(cylinder, solid, tx, cy + 9.5 * scale, tz, 3.6 * scale, 17 * scale, 3.6 * scale, wallTint);
          put(crown, solid, tx, cy + 21 * scale, tz, 4.8 * scale, 7.2 * scale, 4.8 * scale, roofTint);
          lamp(tx, cy + 25.2 * scale, tz, 0.85 * scale, 0.85 * scale, 0.85 * scale, 0xfff29c);
          lamp(tx, cy + 11 * scale, tz - 1.9 * scale, 1.0 * scale, 2.2 * scale, 0.35 * scale, 0xffe680);
        }

        // Sparkling floating stardust motes around each sky castle
        for (let m = 0; m < 8; m++) {
          const a = rand() * Math.PI * 2;
          const r = (12 + rand() * 14) * scale;
          lamp(
            cx + Math.cos(a) * r,
            cy + (6 + rand() * 28) * scale,
            s + Math.sin(a) * r,
            0.7,
            0.7,
            0.7,
            m % 2 === 0 ? 0xffe66d : 0xff9de2,
          );
        }
      }
    }
    if (p.river && !p.city) {
      for (let i = 0; i < 130; i++) {
        const s = start + span * rand(),
          x = path(s) + (rand() > 0.5 ? 1 : -1) * (width(s) + rand() * 3 - 1);
        const r = rand() ** 3 * 0.76 + 0.08;
        put(
          stone,
          solid,
          x,
          ground(x, s) - 0.04,
          s,
          r * 1.5,
          r * 0.85,
          r,
          rand() > 0.5 ? 0x716864 : 0x49484b,
          rand() * 6,
        );
      }
    }
    if (p.canyon)
      for (let i = 0; i < 34; i++) {
        // Fallen rock along the foot of both walls, clear of the flight path.
        const s = start + span * rand(),
          side = rand() < 0.5 ? -1 : 1;
        const r = 0.5 + 2.3 * rand() ** 3,
          x = path(s) + side * (foot(s, side) - rand() * 3.5);
        const tint = p.desert ? (rand() < 0.5 ? 0x8c4a33 : 0xa9683f) : rand() < 0.5 ? 0x5c5f66 : 0x75757a;
        put(boulder, solid, x, ground(x, s) + r * 0.2, s, r * 1.3, r * 0.85, r, tint, rand() * 6, rand());
      }
    for (let i = 0; i < Math.round(850 * p.trees); i++) {
      const s = start + span * rand(),
        side = rand() < 0.5 ? -1 : 1;
      const edge = 1.6 + Math.pow(rand(), 1.52) * 147;
      if ((p.city || p.farm) && edge > 4 && edge < 132 && !p.forest) continue;
      if (p.city && edge < 132 && edge > 6) continue;
      const x = path(s) + side * (edge + width(s)),
        y = ground(x, s);
      // Trees keep to the canyon floor, ledges and rim.
      if (p.canyon && Math.abs(ground(x + 1, s) - ground(x - 1, s)) > 3) continue;
      if ((y > 42 && !p.canyon) || y < 0.45 || (!p.river && Math.abs(x - path(s)) < 9) || noise(x * 0.055, s * 0.055) < 0.26)
        continue;
      const h = (2.8 + rand() * 8) * (y > 26 ? 0.62 : 1);
      const tint = p.winter
        ? 0x95b7b3
        : p.autumn
          ? rand() < 0.5
            ? 0xe58628
            : 0xa53c1a
          : rand() < 0.5
            ? 0x244e39
            : 0x3d6636;
      put(pine, terrainMat, x, y - 0.46, s, h, h, h, tint, rand() * 6);
      if (edge < 40) box(x, y + 0.6, s, h * 0.033, 2, h * 0.033, 0x553d27);
    }
    if (p.city && !p.river)
      for (let k = 0; k < span; k += 6) {
        const a = start + k,
          mid = path(a + 1);
        lamp(mid, 0.14, a + 1, 0.15, 0.035, 2, 0xffde91);
        for (const side of [-1, 1]) lamp(mid + side * 5.5, 1.22, a + 1, 0.19, 0.08, 2.8, 0xff985e);
      }
    for (const side of [-1, 1]) {
      const citySide = p.city && (!p.farm || side === 1);
      if (citySide)
        for (let j = 0; j < 4; j++) {
          for (let k = 0; k < 4; k++) {
            if (rand() > 0.89 * p.density) continue;
            const s = start + 12 + k * 24;
            const x = path(s) + side * (width(s) + 20 + j * 30);
            const h = (10 + rand() ** 2 * 83) * (p.tall ? 1.55 : 1) * (j === 0 ? 0.72 : 1);
            const w = 11 + rand() * 9,
              d = 13 + rand() * 7;
            put(cube, tower, x, 1 + h / 2, s, w, h, d, rand() < 0.5 ? 0xe0eaff : 0xffead4);
            box(x, 1.5 + h, s, w + 1, 1, d + 1, 0x444655);
            box(x, h + 3, s, w * 0.58, 3, d * 0.55, 0x59637a);
            if (rand() < 0.42) {
              box(x, h + 8, s, 0.3, 10, 0.3, 0x332f3c);
              lamp(x, h + 13, s, 0.65, 0.7, 0.65, 0xff4433);
            }
            if (rand() < 0.55)
              lamp(x, h + 0.8, s, w + 0.25, 0.37, d + 0.25, rand() < 0.5 ? 0x77ddff : 0xff9265);
            if (j === 0) {
              const poleX = x - side * 12;
              box(poleX, 3.4, s, 0.14, 5, 0.14, 0x323239);
              lamp(poleX, 6, s, 0.65, 0.54, 0.65, 0xffeb9c);
            }
          }
        }
      if (p.farm && !citySide) {
        const s = start + 26 + rand() * 40,
          x = path(s) + side * (width(s) + 20 + rand() * 43),
          y = ground(x, s);
        if (rand() < 0.64 || (index === 0 && side === 1)) {
          const paint = rand() < 0.7 ? 0xab3930 : 0xd8b78a;
          box(x, y + 2.1, s, 11, 5.6, 16, paint);
          for (const sign of [-1, 1]) {
            box(x + sign * 3, y + 6.1, s, 7, 0.5, 17, 0x373846, 0, -sign * 0.49);
            box(x + sign * 5.4, y + 2.4, s - 8, 0.3, 5, 0.3, 0xf8ead4);
            box(x + sign * 1.55, y + 1.9, s - 8.1, 3, 4, 0.2, 0x66302c);
            box(x + sign * 1.5, y + 1.9, s - 8.3, 0.18, 4.9, 0.2, 0xffeacb, 0, sign * 0.65);
            box(x, y + 4.8, s + sign * 8, 7.5, 3.2, 0.2, paint);
            box(x + sign * 5.53, y + 3, s, 0.1, 1.4, 2.3, 0x413933);
          }
          box(x, y + 4, s - 8.35, 6.5, 0.3, 0.26, 0xffedda);
          put(cylinder, solid, x + side * 10, y + 5, s, 5, 11, 5, 0xadb1ab);
          put(crown, solid, x + side * 10, y + 11.6, s, 5, 2.4, 5, 0x794636);
        }
        for (let k = 0; k < 96; k += 4) {
          const z = start + k,
            u = path(z) + side * (width(z) + 6),
            v = ground(u, z);
          box(u, v + 0.65, z, 0.19, 1.8, 0.19, 0x80512d);
          for (const h of [0.5, 1.2])
            box(u, v + h, z, 0.14, 0.14, 4.18, 0xe3c595, -Math.atan((path(z + 2) - path(z - 2)) / 4));
        }
      }
    }
    for (const { geo, mat, items } of batches.values()) {
      const batch = new T.InstancedMesh(geo, mat, items.length);
      items.forEach(([x, y, z, w, h, d, tint, ry, rz], i) => {
        dummy.position.set(x, y, z);
        dummy.scale.set(w, h, d);
        dummy.rotation.set(0, ry, rz);
        dummy.updateMatrix();
        batch.setMatrixAt(i, dummy.matrix);
        batch.setColorAt(i, color.set(tint));
      });
      group.add(batch);
    }
    group.detail = (distance, reduced) => {
      const near = distance < 2 && !reduced;
      for (const mesh of group.children) {
        if (mesh.geometry === pine || mesh.geometry === farPine) {
          mesh.geometry = near ? pine : farPine;
          mesh.visible = distance < (reduced ? 3 : 6);
        } else if (mesh.geometry === stone || (mesh.geometry === cube && mesh.count > 130))
          mesh.visible = near;
      }
    };
    group.release = () => {
      groundMesh.geometry.dispose();
      group.children.forEach((mesh) => mesh.dispose?.());
      group.removeFromParent();
    };
    return group;
  }
  return {
    build,
    dispose() {
      for (const obj of [cube, pine, farPine, stone, puff, boulder, cliff, cylinder, crown, terrainMat, solid, glow, tower, facade])
        obj?.dispose();
      for (const b of rainbowBands) {
        b.geo.dispose();
        b.mat.dispose();
      }
    },
  };
}
