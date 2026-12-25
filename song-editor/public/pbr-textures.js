import * as T from './vendor/three.module.js';
import {
  QUALITY_MODES,
  QUALITY_STORAGE_KEY,
  normalizeQualityMode,
  resolveQualityConfig,
  periodicNoise,
  periodicFbm,
  computeHeightFieldNormals,
} from './pbr-math.js';

export {
  QUALITY_MODES,
  QUALITY_STORAGE_KEY,
  normalizeQualityMode,
  resolveQualityConfig,
  periodicNoise,
  periodicFbm,
  computeHeightFieldNormals,
};

function makeDataTexture(rgba, size, { colorSpace = T.NoColorSpace, repeat = 1 } = {}) {
  const tex = new T.DataTexture(rgba, size, size, T.RGBAFormat);
  tex.wrapS = T.RepeatWrapping;
  tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = colorSpace;
  tex.anisotropy = 4;
  if (repeat !== 1) tex.repeat.set(repeat, repeat);
  tex.needsUpdate = true;
  return tex;
}

function buildGrayscaleTexture(values, size, { repeat = 1, srgb = false } = {}) {
  const rgba = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const c = Math.max(0, Math.min(255, Math.round(values[i] * 255)));
    const idx = i * 4;
    rgba[idx] = c;
    rgba[idx + 1] = c;
    rgba[idx + 2] = c;
    rgba[idx + 3] = 255;
  }
  return makeDataTexture(rgba, size, {
    colorSpace: srgb ? T.SRGBColorSpace : T.NoColorSpace,
    repeat,
  });
}

const pbrCache = new Map();

// Generates cached tileable PBR sets (albedo grain multiplier, normal map, roughness map).
// Albedo grain is centered near bright neutral (0.84..1.0) so it enriches vertexColors without darkening.
export function getTerrainPbrSet(biome = 'grass') {
  if (pbrCache.has(`terrain:${biome}`)) return pbrCache.get(`terrain:${biome}`);
  const size = 256;
  const heights = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const grain = new Float32Array(size * size);

  let normalStrength = 2.8;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = y * size + x;
      let h = 0.5;
      let r = 0.82;
      let g = 0.92;

      if (biome === 'sand') {
        // Sculpted wind-rippled beach dunes + sparkling silica micro-grain
        const warp = periodicFbm(u, v, 4, 3, 11) * 0.36;
        const ripple = Math.sin((v * 10 + warp * 4.0) * Math.PI * 2) * 0.5 + 0.5;
        const fine = periodicNoise(u * 64, v * 64, 64, 17);
        const micro = periodicNoise(u * 128, v * 128, 128, 29);
        h = ripple * 0.5 + fine * 0.3 + micro * 0.2;
        const sparkle = micro > 0.89 ? 0.16 : 0.72 + fine * 0.2;
        r = sparkle;
        g = 0.88 + h * 0.12;
        normalStrength = 1.95;
      } else if (biome === 'rock') {
        // Sharp canyon sandstone strata + deep fracture cracks + mineral roughness split
        const strata = periodicFbm(u * 0.5, v * 2.0, 6, 4, 41);
        const crag = periodicFbm(u, v, 12, 4, 53);
        const crackRaw = Math.abs(periodicFbm(u, v, 8, 3, 71) - 0.5);
        const crack = Math.min(1, crackRaw * 7.5);
        h = (strata * 0.45 + crag * 0.55) * (0.4 + 0.6 * crack);
        r = 0.45 + (1 - crack) * 0.46 + crag * 0.12;
        g = 0.82 + h * 0.18;
        normalStrength = 3.2;
      } else if (biome === 'snow') {
        // Sculpted snow drifts + bright ice crystal glints
        const drift = periodicFbm(u, v, 4, 4, 83);
        const glint = periodicNoise(u * 128, v * 128, 128, 97);
        h = drift * 0.8 + glint * 0.2;
        r = glint > 0.84 ? 0.12 : 0.42 + drift * 0.34;
        g = 0.92 + h * 0.08;
        normalStrength = 1.65;
      } else if (biome === 'city') {
        // Wet rain-slicked urban asphalt & plaza tiles (glossy puddles vs gritty concrete!)
        const grit = periodicFbm(u, v, 16, 4, 101);
        const puddle = periodicFbm(u, v, 4, 3, 109);
        const seamX = Math.min(x % 32, 32 - (x % 32)) < 1 ? 0.3 : 1;
        const seamY = Math.min(y % 32, 32 - (y % 32)) < 1 ? 0.3 : 1;
        h = (puddle > 0.54 ? 0.52 : grit * 0.72 * Math.min(seamX, seamY) + 0.16);
        r = puddle > 0.54 ? 0.08 + grit * 0.08 : 0.78 + grit * 0.18;
        g = puddle > 0.54 ? 0.74 : 0.88 + h * 0.12;
        normalStrength = 2.0;
      } else {
        // Grass / forest / organic earth
        const clumps = periodicFbm(u, v, 8, 4, 127);
        const blades = periodicNoise(u * 64, v * 64, 64, 139);
        h = clumps * 0.62 + blades * 0.38;
        r = 0.68 + (1 - clumps) * 0.26;
        g = 0.86 + h * 0.14;
        normalStrength = 2.0;
      }

      heights[i] = h;
      rough[i] = Math.max(0.08, Math.min(0.98, r));
      grain[i] = Math.max(0.65, Math.min(1.0, g));
    }
  }

  const normalRgba = computeHeightFieldNormals(heights, size, normalStrength);
  const set = {
    map: buildGrayscaleTexture(grain, size, { srgb: true }),
    normalMap: makeDataTexture(normalRgba, size),
    roughnessMap: buildGrayscaleTexture(rough, size),
  };
  pbrCache.set(`terrain:${biome}`, set);
  return set;
}

// Cached brushed-metal, organic scales/feathers, and woven cloth PBR maps for Flyers!
export function getFlyerPbrMaps(kind = 'metal') {
  if (pbrCache.has(`flyer:${kind}`)) return pbrCache.get(`flyer:${kind}`);
  const size = 128;
  const heights = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  let strength = 2.4;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = y * size + x;
      if (kind === 'metal') {
        // Anisotropic brushed streaks + fuselage panel seams + weathered matte patches
        const brush = periodicNoise(u * 8, v * 64, 64, 211);
        const wear = periodicFbm(u, v, 6, 3, 223);
        const seam = x % 32 === 0 || y % 64 === 0 ? 0.15 : 1.0;
        const rivet = x % 32 === 3 && y % 16 === 0 ? 1.15 : 1.0;
        heights[i] = Math.min(1, (0.55 + brush * 0.35) * seam * rivet);
        rough[i] = seam < 0.5 ? 0.85 : wear > 0.64 ? 0.58 : 0.18 + brush * 0.16;
        strength = 2.8;
      } else if (kind === 'fabric') {
        // Fine woven textile warp/weft for capes and sails
        const warp = Math.sin(x * 1.1) * 0.5 + 0.5;
        const weft = Math.sin(y * 1.1) * 0.5 + 0.5;
        const fold = periodicFbm(u, v, 6, 3, 251);
        heights[i] = warp * 0.32 + weft * 0.32 + fold * 0.36;
        rough[i] = 0.68 + fold * 0.24;
        strength = 1.9;
      } else {
        // Fine satin organic sheen & subtle micro-grain (sleek on creatures, never blotchy!)
        const grain = periodicFbm(u, v, 16, 3, 271);
        const fine = periodicNoise(u * 64, v * 64, 64, 283);
        heights[i] = grain * 0.65 + fine * 0.35;
        rough[i] = 0.32 + grain * 0.26;
        strength = 0.75;
      }
    }
  }

  const normalRgba = computeHeightFieldNormals(heights, size, strength);
  const set = {
    normalMap: makeDataTexture(normalRgba, size),
    roughnessMap: buildGrayscaleTexture(rough, size),
  };
  pbrCache.set(`flyer:${kind}`, set);
  return set;
}

// Upgraded city skyscraper facade: glossy recessed glass panes, matte structural mullions,
// warm/cool lit interiors, subtle vertical curtains, and grounded base ambient occlusion.
export function createBuildingFacadeMaps(seed, time, { pbr = true } = {}) {
  const w = 256;
  const h = 512;
  const rand = (() => {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  })();

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = w;
  albedoCanvas.height = h;
  const actx = albedoCanvas.getContext('2d');

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = w;
  emissiveCanvas.height = h;
  const ectx = emissiveCanvas.getContext('2d');

  // Concrete / steel frame base
  actx.fillStyle = '#384658';
  actx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  const heights = pbr ? new Float32Array(w * h) : null;
  const rough = pbr ? new Float32Array(w * h) : null;
  if (pbr) {
    heights.fill(0.84);
    rough.fill(0.86);
  }

  const night = ['night', 'space', 'cyber', 'volcano', 'aurora'].includes(time);
  for (let y = 0; y < h; y += 16) {
    // Street-level ambient occlusion darkens the lowest floors naturally.
    const floorFrac = 1 - y / h; // 0 at bottom, 1 at top
    const aoMult = pbr ? 0.56 + 0.44 * Math.min(1, floorFrac * 3.2) : 1;
    for (let x = 0; x < w; x += 16) {
      const lit = rand() < (night ? 0.34 : 0.14);
      const warm = rand() < 0.72;
      const paneHex = lit
        ? warm
          ? '#ffe094'
          : '#bfe9ff'
        : rand() < 0.55
          ? '#152033'
          : '#23354b';
      actx.fillStyle = paneHex;
      actx.fillRect(x + 2, y + 2, 12, 10);

      // Subtle architectural blind / interior silhouette detail inside lit windows
      if (lit) {
        ectx.fillStyle = warm ? '#ffd87a' : '#a8e2ff';
        ectx.fillRect(x + 2, y + 2, 12, 10);
        if (rand() < 0.4) {
          ectx.fillStyle = 'rgba(0,0,0,0.34)';
          ectx.fillRect(x + 2, y + 2, 12, 3);
        }
      }

      if (pbr) {
        // Recessed mirror-glossy glass panes vs raised matte concrete mullions
        const glassRough = lit ? 0.18 : 0.06 + rand() * 0.06;
        for (let py = y + 2; py < Math.min(h, y + 12); py++) {
          for (let px = x + 2; px < Math.min(w, x + 14); px++) {
            const idx = py * w + px;
            heights[idx] = 0.14;
            rough[idx] = glassRough;
          }
        }
      }
    }
    if (pbr && aoMult < 0.99) {
      actx.fillStyle = `rgba(4, 7, 14, ${(1 - aoMult) * 0.88})`;
      actx.fillRect(0, y, w, 16);
    }
  }

  const map = new T.CanvasTexture(albedoCanvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;

  const emissiveMap = new T.CanvasTexture(emissiveCanvas);
  emissiveMap.colorSpace = T.SRGBColorSpace;

  if (!pbr) {
    return {
      map,
      emissiveMap,
      normalMap: null,
      roughnessMap: null,
      dispose() {
        map.dispose();
        emissiveMap.dispose();
      },
    };
  }

  // Compute rectangular Sobel normals for 256x512 facade
  const normalRgba = new Uint8Array(w * h * 4);
  const roughRgba = new Uint8Array(w * h * 4);
  const at = (x, y) => heights[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2.4;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 2.4;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      const idx = (y * w + x) * 4;
      normalRgba[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      normalRgba[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      normalRgba[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      normalRgba[idx + 3] = 255;

      const rc = Math.round(rough[y * w + x] * 255);
      roughRgba[idx] = rc;
      roughRgba[idx + 1] = rc;
      roughRgba[idx + 2] = rc;
      roughRgba[idx + 3] = 255;
    }
  }

  const normalMap = new T.DataTexture(normalRgba, w, h, T.RGBAFormat);
  normalMap.wrapS = normalMap.wrapT = T.RepeatWrapping;
  normalMap.magFilter = T.LinearFilter;
  normalMap.minFilter = T.LinearMipmapLinearFilter;
  normalMap.generateMipmaps = true;
  normalMap.needsUpdate = true;

  const roughnessMap = new T.DataTexture(roughRgba, w, h, T.RGBAFormat);
  roughnessMap.wrapS = roughnessMap.wrapT = T.RepeatWrapping;
  roughnessMap.magFilter = T.LinearFilter;
  roughnessMap.minFilter = T.LinearMipmapLinearFilter;
  roughnessMap.generateMipmaps = true;
  roughnessMap.needsUpdate = true;

  return {
    map,
    emissiveMap,
    normalMap,
    roughnessMap,
    dispose() {
      map.dispose();
      emissiveMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

// Injects Height-Based Volumetric Fog + Directional Mie Sun Scatter, Fresnel Rim Light,
// and/or Subsurface Scattering (SSS) into any MeshStandardMaterial cleanly without breaking Three.js caching.
export function applyCinematicMaterial(
  mat,
  lighting,
  {
    volumetricFog = false,
    fresnel = 0,
    sss = 0,
    sssColor = null,
    rimTint = null,
    extraCompile = null,
    cacheTag = 'base',
  } = {},
) {
  if (!lighting || (!volumetricFog && fresnel <= 0 && sss <= 0 && !extraCompile)) return mat;

  const key = `sf-cin-${cacheTag}-vf${+volumetricFog}-fr${fresnel.toFixed(2)}-ss${sss.toFixed(2)}`;
  mat.customProgramCacheKey = () => key;

  const uSssCol = sssColor ? new T.Color(sssColor) : null;
  const uRimCol = rimTint ? new T.Color(rimTint) : null;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSfSunDir = lighting.sunDir;
    shader.uniforms.uSfSunColor = lighting.sunColor;
    shader.uniforms.uSfRimColor = uRimCol ? { value: uRimCol } : lighting.rimColor;
    shader.uniforms.uSfFogColor = lighting.fogColor;
    shader.uniforms.uSfFogDensity = lighting.fogDensity;
    shader.uniforms.uSfFogBase = lighting.fogBase;
    shader.uniforms.uSfFogFalloff = lighting.fogFalloff;
    shader.uniforms.uSfSunScatter = lighting.sunScatter;
    shader.uniforms.uSfFresnel = { value: fresnel };
    shader.uniforms.uSfSss = { value: sss };
    shader.uniforms.uSfSssColor = uSssCol ? { value: uSssCol } : lighting.sunColor;

    shader.vertexShader =
      'varying vec3 vSfWorldPos;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 sfWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  sfWp = instanceMatrix * sfWp;
#endif
sfWp = modelMatrix * sfWp;
vSfWorldPos = sfWp.xyz;`,
      );

    shader.fragmentShader =
      `varying vec3 vSfWorldPos;
uniform vec3 uSfSunDir;
uniform vec3 uSfSunColor;
uniform vec3 uSfRimColor;
uniform vec3 uSfFogColor;
uniform float uSfFogDensity;
uniform float uSfFogBase;
uniform float uSfFogFalloff;
uniform float uSfSunScatter;
uniform float uSfFresnel;
uniform float uSfSss;
uniform vec3 uSfSssColor;
` + shader.fragmentShader;

    if (fresnel > 0 || sss > 0) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 sfV = normalize( geometryViewDir );
  vec3 sfN = normalize( geometryNormal );
  if ( uSfFresnel > 0.001 ) {
    float sfRim = pow( 1.0 - clamp( abs( dot( sfN, sfV ) ), 0.0, 1.0 ), 2.6 );
    reflectedLight.directSpecular += uSfRimColor * sfRim * uSfFresnel * 1.45;
  }
  if ( uSfSss > 0.001 ) {
    vec3 sfL = normalize( ( viewMatrix * vec4( uSfSunDir, 0.0 ) ).xyz );
    vec3 sfBack = normalize( -sfL + sfN * 0.35 );
    float sfTrans = pow( clamp( dot( sfV, sfBack ), 0.0, 1.0 ), 2.2 );
    float sfWrap = clamp( ( dot( sfN, sfL ) + 0.6 ) / 1.6, 0.0, 1.0 );
    reflectedLight.directDiffuse += diffuseColor.rgb * uSfSssColor * ( sfTrans * 1.35 + sfWrap * 0.32 ) * uSfSss;
  }
}`,
      );
    }

    if (volumetricFog) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
{
  vec3 sfDelta = vSfWorldPos - cameraPosition;
  float sfDist = length( sfDelta );
  vec3 sfRay = sfDelta / max( sfDist, 0.0001 );
  float sfH = max( 0.0, vSfWorldPos.y - uSfFogBase );
  float sfHeightWeight = 0.34 + 0.92 * exp( -sfH * uSfFogFalloff );
  float sfD = sfDist * uSfFogDensity * sfHeightWeight;
  float sfFogFactor = 1.0 - exp( -( sfD * sfD ) );
  float sfSunAmt = pow( max( dot( sfRay, normalize( uSfSunDir ) ), 0.0 ), 4.5 );
  vec3 sfHaze = mix( uSfFogColor, uSfSunColor * 1.15, clamp( sfSunAmt * uSfSunScatter, 0.0, 0.92 ) );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, sfHaze, clamp( sfFogFactor, 0.0, 0.95 ) );
}
#endif`,
      );
    }

    if (extraCompile) extraCompile(shader);
  };

  return mat;
}
