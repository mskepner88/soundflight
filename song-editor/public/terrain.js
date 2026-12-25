import * as T from './vendor/three.module.js';
import { randomStream } from './landscape.js';
import {
  resolveQualityConfig,
  getTerrainPbrSet,
  createBuildingFacadeMaps,
  applyCinematicMaterial,
} from './pbr-textures.js';

export const span = 96;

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
function cliffMaterial(p, quality, lighting, rockPbr) {
  const mat = quality.pbr
    ? new T.MeshStandardMaterial({
        vertexColors: true,
        normalMap: quality.normalMaps ? rockPbr.normalMap : null,
        normalScale: new T.Vector2(0.85, 0.85),
        roughnessMap: quality.roughnessMaps ? rockPbr.roughnessMap : null,
        roughness: 0.9,
        metalness: 0.06,
      })
    : new T.MeshLambertMaterial({ vertexColors: true });
  const bands = (
    p.volcano
      ? [0x1c1418, 0x2c1b1d, 0x3b1f1a, 0x22181c, 0x4b241b]
      : p.desert
        ? [0x96432d, 0xc26a40, 0xdb9c66, 0xa9512f, 0xe3b583]
        : [0x5d626e, 0x7d8087, 0x969289, 0x6a6d74, 0xa7a49c]
  ).map((c) => new T.Color(c));
  const injectRock = (shader) => {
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
  stone*=1.-.34*seam*rockNoise(vec2(along*.15,floor(thin)));
  float crack=rockNoise(vec2(along*.85,rockPos.y*.07))*.6+rockNoise(vec2(along*2.6,rockPos.y*.3))*.4;
  stone*=.58+.66*crack;
  float steep=smoothstep(.86,.6,normalize(rockNormal).y);
  diffuseColor.rgb=mix(diffuseColor.rgb,stone,steep);
  // Less open sky reaches the bottom of a deep canyon (crevice ambient occlusion).
  diffuseColor.rgb*=mix(.52,1.08,smoothstep(0.,70.,rockPos.y));
}`,
      );
  };
  if (quality.pbr && lighting) {
    applyCinematicMaterial(mat, lighting, {
      volumetricFog: quality.volumetricFog,
      fresnel: quality.fresnel ? 0.16 : 0,
      extraCompile: injectRock,
      cacheTag: 'cliff',
    });
  } else {
    mat.onBeforeCompile = injectRock;
  }
  return mat;
}

export function terrain(p, land, quality = resolveQualityConfig('cinematic'), lighting = null) {
  const { ground, noise, width, path, foot, column } = land;
  const cube = new T.BoxGeometry(),
    pine = conifer(),
    farPine = conifer(2, 4);
  const cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 14),
    crown = new T.ConeGeometry(0.52, 1, 14);
  const biome =
    p.winter || p.cloudPalace
      ? 'snow'
      : p.beachFlyover || p.desert
        ? 'sand'
        : p.canyon || p.volcano
          ? 'rock'
          : p.city
            ? 'city'
            : 'grass';
  const groundPbr = quality.pbr ? getTerrainPbrSet(biome) : null;
  const rockPbr = quality.pbr ? getTerrainPbrSet('rock') : null;
  const facade = p.city ? createBuildingFacadeMaps(p.seed, p.time, { pbr: quality.pbr }) : null;

  const terrainMat = quality.pbr
    ? applyCinematicMaterial(
        new T.MeshStandardMaterial({
          vertexColors: true,
          map: groundPbr.map,
          normalMap: quality.normalMaps ? groundPbr.normalMap : null,
          normalScale: new T.Vector2(biome === 'sand' ? 0.65 : 0.72, biome === 'sand' ? 0.65 : 0.72),
          roughnessMap: quality.roughnessMaps ? groundPbr.roughnessMap : null,
          roughness: biome === 'snow' ? 0.68 : biome === 'city' ? 0.95 : 0.94,
          metalness: biome === 'city' ? 0.32 : 0.04,
        }),
        lighting,
        {
          volumetricFog: quality.volumetricFog,
          fresnel: quality.fresnel ? (biome === 'snow' ? 0.28 : biome === 'city' ? 0.22 : 0.14) : 0,
          cacheTag: `ground-${biome}`,
        },
      )
    : new T.MeshLambertMaterial({ vertexColors: true });

  const solid = quality.pbr
    ? applyCinematicMaterial(
        new T.MeshStandardMaterial({
          normalMap: quality.normalMaps && !p.cloudPalace ? rockPbr.normalMap : null,
          normalScale: new T.Vector2(0.35, 0.35),
          roughnessMap: quality.roughnessMaps && !p.cloudPalace ? rockPbr.roughnessMap : null,
          roughness: p.cloudPalace ? 0.28 : 0.72,
          metalness: p.cloudPalace ? 0.14 : 0.18,
        }),
        lighting,
        {
          volumetricFog: quality.volumetricFog,
          fresnel: quality.fresnel ? (p.cloudPalace ? 0.34 : 0.2) : 0,
          cacheTag: p.cloudPalace ? 'solid-marble' : 'solid',
        },
      )
    : new T.MeshLambertMaterial();

  const foliageMat = quality.pbr
    ? applyCinematicMaterial(
        new T.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.84,
          metalness: 0.02,
        }),
        lighting,
        {
          volumetricFog: quality.volumetricFog,
          fresnel: quality.fresnel ? 0.16 : 0,
          sss: quality.sss ? 0.58 : 0,
          cacheTag: 'foliage',
        },
      )
    : terrainMat;

  const cloudMat = quality.pbr
    ? applyCinematicMaterial(
        new T.MeshStandardMaterial({
          roughness: 0.92,
          metalness: 0.0,
        }),
        lighting,
        {
          volumetricFog: quality.volumetricFog,
          fresnel: quality.fresnel ? 0.26 : 0,
          sss: quality.sss ? 0.72 : 0,
          cacheTag: 'cloud',
        },
      )
    : solid;

  const glow = new T.MeshBasicMaterial({ toneMapped: !quality.hdrBloom });
  const nightTime = ['night', 'space', 'cyber', 'volcano', 'aurora'].includes(p.time);
  const tower = quality.pbr
    ? applyCinematicMaterial(
        new T.MeshStandardMaterial({
          map: facade?.map || null,
          emissiveMap: facade?.emissiveMap || null,
          emissive: 0xffffff,
          emissiveIntensity: nightTime ? 1.48 : 0.55,
          normalMap: quality.normalMaps ? facade?.normalMap || null : null,
          normalScale: new T.Vector2(1.05, 1.05),
          roughnessMap: quality.roughnessMaps ? facade?.roughnessMap || null : null,
          roughness: 0.92,
          metalness: 0.68,
        }),
        lighting,
        {
          volumetricFog: quality.volumetricFog,
          fresnel: quality.fresnel ? 0.32 : 0,
          cacheTag: 'tower',
        },
      )
    : new T.MeshLambertMaterial({
        map: facade?.map || null,
        emissiveMap: facade?.emissiveMap || null,
        emissive: 0xffffff,
        emissiveIntensity: p.time === 'night' ? 0.82 : 0.38,
      });
  const stone = new T.IcosahedronGeometry(1, 0);
  const puff = p.cloudPalace || p.prismHighway ? new T.IcosahedronGeometry(1, 2) : null;
  const planetRingGeo = p.prismHighway ? new T.TorusGeometry(1.75, 0.16, 8, 36) : null;
  const rrMat = p.prismHighway
    ? new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide, transparent: true, opacity: 0.92, fog: false })
    : null;
  const archGeo = p.prismHighway || p.cyberGrid ? new T.TorusGeometry(20, 0.55, 8, 36, Math.PI) : null;
  const crystalGeo = p.auroraLagoon || p.volcano ? new T.ConeGeometry(0.55, 1, 6) : null;
  const rainbowBands = p.cloudPalace
    ? [0xff5978, 0xff9f43, 0xffe66d, 0x55efc4, 0x54a0ff, 0xb983ff].map((hex, i) => ({
        geo: new T.TorusGeometry(34 + i * 1.35, 0.72, 10, 48, Math.PI),
        mat: new T.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.76, fog: false }),
      }))
    : [];
  const boulder = p.canyon ? new T.IcosahedronGeometry(1, 1) : null,
    cliff = p.canyon ? cliffMaterial(p, quality, lighting, rockPbr) : null;
  const soil = new T.Color(
    p.cloudPalace
      ? 0xfff5fb
      : p.volcano
        ? 0x1d161a
        : p.auroraLagoon
          ? 0x112030
          : p.beachFlyover
            ? 0x458b42
            : p.winter
              ? 0xe5ecfa
              : p.desert
                ? 0xc48751
                : p.autumn
                  ? 0xb99349
                  : 0x6a803e,
  );
  const rock = new T.Color(p.volcano ? 0x2b1d1e : p.desert ? 0xad5b3f : 0x666779),
    ice = new T.Color(0xf4f5ff);
  const beach = new T.Color(p.beachFlyover ? 0xf2d391 : p.auroraLagoon ? 0x143342 : p.winter ? 0xffffff : 0xb99c73);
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
      uvs = [],
      faces = [],
      cols = offsets.length;
    // One extra row at each end gives steep walls matching normals across segments.
    const rows = p.canyon ? 56 : 40,
      extra = p.canyon ? 1 : 0;
    const uvScale = biome === 'rock' ? 0.055 : 0.075;
    for (let row = -extra; row <= rows + extra; row++) {
      const s = (index + row / rows) * span;
      for (let c = 0; c < cols; c++) {
        const dx = p.canyon ? column(offsets[c], s) : offsets[c],
          x = path(s) + dx,
          y = ground(x, s);
        vertices.push(x, y, -s);
        // Include elevation y on steep canyon walls so rock normal maps follow strata cleanly instead of stretching vertically
        uvs.push((p.canyon ? s + x * 0.4 : x) * uvScale, (p.canyon ? y * 0.85 + x * 0.15 : s) * uvScale);
        const detail = noise(x * 0.34, s * 0.34);
        // Analytic terrain Ambient Occlusion: darken concave valleys, gullies, and cliff bases
        let ao = 1;
        if (quality.ao) {
          const avgNbr =
            (ground(x + 2.5, s) + ground(x - 2.5, s) + ground(x, s + 2.5) + ground(x, s - 2.5)) * 0.25;
          const cavity = Math.max(0, avgNbr - y);
          ao = T.MathUtils.clamp(1.05 - cavity * 0.22, 0.45, 1.06);
        }
        color.copy(soil);
        if (p.cloudPalace) {
          color.lerp(ice, 0.55 + detail * 0.4);
          if (noise(x * 0.04, s * 0.04) > 0.55) color.lerp(new T.Color(0xffd6f0), 0.35);
          color.multiplyScalar(ao);
          colors.push(...color.toArray());
          const i = vertices.length / 3 - 1;
          if (row > -extra && c) faces.push(i - cols - 1, i - cols, i, i - cols - 1, i, i - 1);
          continue;
        }
        if (p.beachFlyover) {
          const shore = 8 + 7 * (noise(s / 62, 5) - 0.5);
          const inland = dx - shore;
          if (inland < 2.2) color.set(0xf5fbff);
          else if (inland < 32) color.set(0xf2d391);
          else color.copy(soil).lerp(beach, Math.max(0, 1 - (inland - 32) / 14));
          color.multiplyScalar((0.84 + detail * 0.24) * ao);
          colors.push(...color.toArray());
          const i = vertices.length / 3 - 1;
          if (row > -extra && c) faces.push(i - cols - 1, i - cols, i, i - cols - 1, i, i - 1);
          continue;
        }
        if (p.auroraLagoon) {
          color.copy(y < 1.2 ? beach : soil);
          if (y < 0.8) color.lerp(new T.Color(0x22e3d4), 0.35);
          color.multiplyScalar((0.65 + detail * 0.35) * ao);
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
        color.multiplyScalar((0.61 + detail * 0.35 + noise(x * 0.07, s * 0.07) * 0.31) * ao);
        colors.push(...color.toArray());
        const i = vertices.length / 3 - 1;
        if (row > -extra && c) faces.push(i - cols - 1, i - cols, i, i - cols - 1, i, i - 1);
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geo.setIndex(faces);
    geo.computeVertexNormals();
    if (extra) {
      const strip = (cols - 1) * 6;
      geo.setIndex(faces.slice(strip, -strip));
    }
    const mesh = new T.Mesh(geo, cliff || terrainMat);
    mesh.receiveShadow = !!quality.shadows;
    return mesh;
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
    const groundMesh = p.prismHighway ? null : surface(index);
    if (groundMesh) group.add(groundMesh);

    // 1. PRISM HIGHWAY (cosmic prismatic skyway)
    if (p.prismHighway) {
      const rrCols = 14;
      const rrRows = 32;
      const halfW = 13.5;
      const stripeHex = [0xff2e63, 0xff8c24, 0xffe63b, 0x2ce878, 0x24e1ff, 0x4b7bff, 0xb84dff];
      const verts = [],
        colsArr = [],
        idxArr = [];
      for (let r = 0; r <= rrRows; r++) {
        const s = start + (r / rrRows) * span;
        const cx = path(s);
        const roadY = 2.6 + Math.sin(s * 0.025) * 1.9 + Math.sin(s * 0.009) * 1.3;
        const slope = (path(s + 4) - path(s - 4)) / 8;
        const bank = T.MathUtils.clamp(-slope * 0.22, -0.32, 0.32);
        for (let c = 0; c <= rrCols; c++) {
          const u = c / rrCols;
          const ox = (u - 0.5) * 2 * halfW;
          verts.push(cx + ox * Math.cos(bank), roadY + ox * Math.sin(bank), -s);
          const band = Math.min(6, Math.floor(u * 7));
          const col = new T.Color(stripeHex[band]);
          // Shimmering grid checker along the highway
          if ((r + c) % 4 === 0) col.lerp(new T.Color(0xffffff), 0.28);
          colsArr.push(col.r, col.g, col.b);
          const vi = r * (rrCols + 1) + c;
          if (r > 0 && c > 0) idxArr.push(vi - rrCols - 2, vi - rrCols - 1, vi, vi - rrCols - 2, vi, vi - 1);
        }
      }
      const rrGeo = new T.BufferGeometry();
      rrGeo.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
      rrGeo.setAttribute('color', new T.Float32BufferAttribute(colsArr, 3));
      rrGeo.setIndex(idxArr);
      group.add(new T.Mesh(rrGeo, rrMat));

      // Sparkling gold edge guardrails + glowing boost chevrons on the highway
      for (let k = 0; k < span; k += 6) {
        const s = start + k;
        const cx = path(s);
        const ry = 2.9 + Math.sin(s * 0.025) * 1.9 + Math.sin(s * 0.009) * 1.3;
        const yaw = -Math.atan((path(s + 3) - path(s - 3)) / 6);
        for (const side of [-1, 1]) {
          lamp(cx + side * (halfW + 0.4), ry, s, 0.42, 0.42, 5.4, k % 12 === 0 ? 0xffffff : 0xffe66d, yaw);
        }
        if (k % 24 === 0) {
          lamp(cx, ry - 0.12, s, 7.5, 0.14, 1.5, 0x38e8ff, yaw);
          lamp(cx, ry - 0.1, s + 2.2, 5.2, 0.14, 1.2, 0xffe66d, yaw);
        }
      }

      // Giant neon starlight archways spanning Prism Highway
      for (const frac of [0.25, 0.75]) {
        const s = start + span * frac;
        const ry = 2.6 + Math.sin(s * 0.025) * 1.9 + Math.sin(s * 0.009) * 1.3;
        const archMat = new T.MeshBasicMaterial({
          color: frac < 0.5 ? 0xffe66d : 0x38e8ff,
          transparent: true,
          opacity: 0.88,
          fog: false,
        });
        const arch = new T.Mesh(archGeo, archMat);
        arch.position.set(path(s), ry - 1, -s);
        arch.rotation.y = -Math.atan((path(s + 6) - path(s - 6)) / 12);
        group.add(arch);
      }

      // Ringed cosmic planets & glowing floating stars flanking the track
      for (const side of [-1, 1]) {
        if (rand() < 0.65) {
          const s = start + 18 + rand() * 64;
          const px = path(s) + side * (55 + rand() * 95);
          const py = 12 + rand() * 44;
          const pr = 9 + rand() * 14;
          const pCol = [0xff6b9d, 0x6c5ce7, 0x00d2d3, 0xff9f43, 0xa29bfe][Math.floor(rand() * 5)];
          put(puff, solid, px, py, s, pr, pr, pr, pCol, rand() * 6);
          const ring = new T.Mesh(
            planetRingGeo,
            new T.MeshBasicMaterial({ color: 0xffe680, transparent: true, opacity: 0.62, side: T.DoubleSide, fog: false }),
          );
          ring.position.set(px, py, -s);
          ring.scale.setScalar(pr);
          ring.rotation.set(1.2, rand() * 3, 0.35);
          group.add(ring);
        }
      }
      for (let i = 0; i < 36; i++) {
        const s = start + span * rand();
        const side = rand() < 0.5 ? -1 : 1;
        const x = path(s) + side * (22 + rand() * 110);
        const y = -8 + rand() * 52;
        const sc = 0.7 + rand() * 1.6;
        lamp(x, y, s, sc, sc, sc, [0xffe66d, 0xff6b9d, 0x38e8ff, 0xc084fc][i % 4]);
      }
    }

    // 2. BEACH FLYOVER (Military jet low pass along tropical coastline, palms, umbrellas, piers, naval carrier)
    if (p.beachFlyover) {
      // Leaning tropical palm trees + colorful beach umbrellas on the golden sand (right side)
      for (let i = 0; i < 38; i++) {
        const s = start + span * rand();
        const shore = 8 + 7 * (noise(s / 62, 5) - 0.5);
        const inland = 12 + rand() * 34;
        const x = path(s) + shore + inland;
        const y = ground(x, s);
        const h = 6.5 + rand() * 4.5;
        const lean = (rand() - 0.35) * 0.28;
        put(cylinder, solid, x, y + h * 0.5, s, 0.58, h, 0.58, 0x8b6239, 0, lean);
        const topX = x - Math.sin(lean) * h * 0.55;
        const topY = y + h * 0.96;
        for (let f = 0; f < 5; f++) {
          const ang = (f / 5) * Math.PI * 2 + rand() * 0.4;
          box(topX + Math.cos(ang) * 2.1, topY + 0.15, s + Math.sin(ang) * 2.1, 4.2, 0.24, 1.35, f % 2 ? 0x2d8a47 : 0x3da355, ang, -0.25);
        }
      }
      // Vibrant beach umbrellas along the sandy strip
      for (let i = 0; i < 24; i++) {
        const s = start + span * rand();
        const shore = 8 + 7 * (noise(s / 62, 5) - 0.5);
        const x = path(s) + shore + 4 + rand() * 16;
        const y = ground(x, s);
        const uCol = [0xff4d6d, 0x00b4d8, 0xffbe0b, 0xff7b00, 0x8338ec, 0xf8fafc][i % 6];
        put(cylinder, solid, x, y + 1.1, s, 0.12, 2.2, 0.12, 0xe2e8f0);
        put(crown, solid, x, y + 2.35, s, 3.6, 1.05, 3.6, uCol);
      }
      // Wooden boardwalk piers jutting into the turquoise surf
      if (index % 2 === 0) {
        const s = start + span * 0.45;
        const shore = 8 + 7 * (noise(s / 62, 5) - 0.5);
        const px = path(s) + shore - 6;
        box(px, 1.6, s, 26, 0.45, 5.2, 0x9b7148);
        for (let pIdx = -10; pIdx <= 10; pIdx += 5) {
          box(px + pIdx, 0.2, s - 2.1, 0.45, 3.0, 0.45, 0x5c4028);
          box(px + pIdx, 0.2, s + 2.1, 0.45, 3.0, 0.45, 0x5c4028);
        }
      }
      // Naval Aircraft Carrier cruising offshore on the ocean side (left)!
      if (index % 3 === 1) {
        const s = start + span * 0.5;
        const cx = path(s) - 46;
        box(cx, 2.4, s, 16, 4.8, 56, 0x5d6878);
        box(cx, 5.0, s, 21, 0.7, 62, 0x3b4454);
        box(cx + 8.2, 8.8, s - 6, 4.2, 7.2, 14, 0x6e7b8c);
        lamp(cx, 5.45, s, 0.65, 0.08, 54, 0xfff4c2);
        lamp(cx - 5.5, 5.45, s, 0.35, 0.08, 50, 0xffd166);
        lamp(cx + 8.2, 13.0, s - 6, 0.7, 0.7, 0.7, 0xff3b30);
        // White ocean wake trailing behind the carrier
        lamp(cx, 0.18, s + 38, 12, 0.08, 22, 0xe8f9ff);
      } else if (rand() < 0.75) {
        // Sleek white yachts out on the sparkling ocean
        const s = start + 24 + rand() * 52;
        const yx = path(s) - (20 + rand() * 48);
        box(yx, 0.85, s, 3.2, 1.4, 9.5, 0xf8fafc);
        box(yx, 2.0, s + 1.0, 2.2, 1.1, 4.2, 0xe2e8f0);
        lamp(yx, 0.14, s + 8.5, 2.0, 0.08, 7.0, 0xe8f9ff);
      }
    }

    // 3. CYBERPUNK SYNTHWAVE HIGHWAY (neon grid freeway + overhead laser portals)
    if (p.cyberGrid) {
      for (let k = 0; k < span; k += 6) {
        const s = start + k;
        const cx = path(s);
        const yaw = -Math.atan((path(s + 3) - path(s - 3)) / 6);
        lamp(cx, 0.16, s, 11.5, 0.06, 0.35, 0xff2ec4, yaw);
        for (const side of [-1, 1]) {
          lamp(cx + side * 6.0, 1.15, s, 0.22, 0.14, 5.6, 0x38e8ff, yaw);
        }
      }
      const sArch = start + span * 0.5;
      const cyberArch = new T.Mesh(
        archGeo,
        new T.MeshBasicMaterial({ color: index % 2 === 0 ? 0xff2ec4 : 0x38e8ff, transparent: true, opacity: 0.84, fog: false }),
      );
      cyberArch.position.set(path(sArch), 0.5, -sArch);
      cyberArch.rotation.y = -Math.atan((path(sArch + 6) - path(sArch - 6)) / 12);
      group.add(cyberArch);
    }

    // 4. VOLCANO CORE (blazing molten lava river + obsidian spires + rising embers)
    if (p.volcano) {
      for (let k = 0; k < span; k += 4) {
        const s = start + k;
        const cx = path(s);
        const yaw = -Math.atan((path(s + 3) - path(s - 3)) / 6);
        const lw = 12 + 3.5 * Math.sin(s * 0.08);
        lamp(cx, 0.45, s, lw, 0.25, 4.4, 0xff4500, yaw);
        lamp(cx + Math.sin(s * 0.15) * 2.5, 0.62, s, lw * 0.38, 0.22, 4.2, 0xffb703, yaw);
        if (k % 12 === 0) lamp(cx, 0.72, s, lw * 0.18, 0.2, 3.0, 0xfff3b0, yaw);
      }
      for (let i = 0; i < 24; i++) {
        const s = start + span * rand();
        const side = rand() < 0.5 ? -1 : 1;
        const x = path(s) + side * (foot(s, side) - 1.5);
        const y = ground(x, s);
        const h = 8 + rand() * 18;
        put(crystalGeo, solid, x, y + h * 0.45, s, 3.2, h, 3.2, 0x22161b);
        lamp(x, y + h * 0.15 + rand() * 14, s, 0.65, 0.65, 0.65, i % 2 ? 0xff6b00 : 0xffd166);
      }
    }

    // 5. AURORA LAGOON (bioluminescent crystal spires & glowing floating orbs)
    if (p.auroraLagoon) {
      for (let i = 0; i < 28; i++) {
        const s = start + span * rand();
        const side = rand() < 0.5 ? -1 : 1;
        const x = path(s) + side * (36 + rand() * 68);
        const y = ground(x, s);
        const h = 10 + rand() * 24;
        const cCol = [0x22e3d4, 0x8b5cf6, 0x38bdf8, 0x34d399][i % 4];
        put(crystalGeo, glow, x, y + h * 0.45, s, 3.4, h, 3.4, cCol, rand() * 3, (rand() - 0.5) * 0.25);
        lamp(x - side * 8, 1.4 + rand() * 10, s, 1.1, 1.1, 1.1, cCol);
      }
    }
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
        put(puff, cloudMat, x, y, s, r * 1.65, r * 0.72, r * 1.35, tint, rand() * 6);
        put(puff, cloudMat, x + r * 0.7, y + r * 0.25, s + r * 0.2, r * 1.1, r * 0.65, r * 1.0, 0xffffff, rand() * 6);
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
          put(puff, cloudMat, cx + Math.cos(a) * 10 * scale, cy - 2.5 * scale, s + Math.sin(a) * 10 * scale, 11 * scale, 5.2 * scale, 10 * scale, 0xffffff, a);
        }
        put(puff, cloudMat, cx, cy - 3.5 * scale, s, 15 * scale, 6.2 * scale, 14 * scale, 0xffedf8);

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
      put(pine, foliageMat, x, y - 0.46, s, h, h, h, tint, rand() * 6);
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
      if (quality.shadows && mat !== glow && geo !== stone) {
        batch.castShadow = true;
        batch.receiveShadow = true;
      }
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
      groundMesh?.geometry.dispose();
      const sharedGeos = new Set([cube, pine, farPine, stone, puff, boulder, cylinder, crown, planetRingGeo, archGeo, crystalGeo, ...rainbowBands.map((b) => b.geo)]);
      const sharedMats = new Set([terrainMat, solid, foliageMat, cloudMat, glow, tower, rrMat, cliff, ...rainbowBands.map((b) => b.mat)]);
      group.traverse((mesh) => {
        if (mesh === group) return;
        if (mesh !== groundMesh && mesh.geometry && !sharedGeos.has(mesh.geometry)) {
          mesh.geometry.dispose?.();
        }
        if (mesh.material && !sharedMats.has(mesh.material)) {
          mesh.material.dispose?.();
        }
        if (mesh.isInstancedMesh) mesh.dispose?.();
      });
      group.removeFromParent();
    };
    return group;
  }
  return {
    build,
    dispose() {
      const toDispose = new Set([cube, pine, farPine, stone, puff, boulder, cliff, cylinder, crown, planetRingGeo, rrMat, archGeo, crystalGeo, terrainMat, solid, foliageMat, cloudMat, glow, tower]);
      for (const obj of toDispose) obj?.dispose();
      facade?.dispose();
      for (const b of rainbowBands) {
        b.geo.dispose();
        b.mat.dispose();
      }
    },
  };
}
