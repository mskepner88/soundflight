import * as T from './vendor/three.module.js';
import { randomStream } from './landscape.js';
import { resolveQualityConfig } from './pbr-textures.js';

const palettes = {
  // Zenith, horizon, sun, directional light, skylight, bounce, ground fog
  sunset: ['#435687', '#ffb281', '#fff3bf', '#ffbb7a', '#b7b8e3', '#b0796c', '#efae90'],
  dawn: ['#5374bb', '#ffc3ab', '#fff9e0', '#ffc6b4', '#dedfff', '#b7a29d', '#f1bcb0'],
  day: ['#1b74d1', '#bdefff', '#fffde8', '#fff5de', '#e2f4ff', '#d4be98', '#bfe6f5'],
  magic: ['#564cc4', '#ffc2e8', '#fff6c8', '#ffe7bd', '#edd8ff', '#ffd9f2', '#f7ddff'],
  night: ['#070e26', '#38487a', '#e7f6ff', '#799bf2', '#7681b3', '#463b64', '#27325b'],
  space: ['#02030e', '#140b38', '#ffe8a8', '#d6c8ff', '#6a5acd', '#2b1954', '#08051c'],
  cyber: ['#08031c', '#61135e', '#ff64c8', '#a855f7', '#38e8ff', '#581c87', '#1a0836'],
  volcano: ['#24090c', '#c93b14', '#ffb84d', '#ff8533', '#e0582c', '#992812', '#59180c'],
  aurora: ['#030b1c', '#0c354c', '#80ffdb', '#6ee7ff', '#38bdf8', '#1e1b4b', '#071c2c'],
};

const vertexShader = `
varying vec3 pos;
void main(){
  vec4 world=modelMatrix*vec4(position,1.);
  pos=world.xyz;
  gl_Position=projectionMatrix*viewMatrix*world;
}`;
const common = `
uniform sampler2D tex;
uniform vec3 top,horizon,sun,lightDir;
uniform float night,t;
varying vec3 pos;
float noise(vec2 p){return texture2D(tex,p/256.).r;}
float fbm(vec2 p){
  return noise(p)*.52+noise(2.04*p)*.26+noise(4.3*p)*.13+noise(8.6*p)*.06+noise(18.*p)*.03;
}
`;

// Generates a real HDR procedural sky environment cubemap via PMREMGenerator so every
// MeshStandardMaterial (skyscraper glass, wet streets, metallic jets, roughness maps) reflects the live sky!
function buildSkyEnvironment(renderer, domeMesh) {
  if (!renderer) return null;
  try {
    const pmrem = new T.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new T.Scene();
    const probeDome = new T.Mesh(new T.SphereGeometry(60, 24, 14), domeMesh.material);
    envScene.add(probeDome);
    const rt = pmrem.fromScene(envScene, 0.03, 0.1, 120);
    probeDome.geometry.dispose();
    pmrem.dispose();
    return rt;
  } catch {
    return null;
  }
}

export function atmosphere(scene, p, quality = resolveQualityConfig('cinematic'), renderer = null) {
  const [top, horizon, sun, key, sky, bounce, mist] = (palettes[p.time] || palettes.day).map((c) => new T.Color(c));
  const night = ['night', 'space', 'cyber', 'volcano', 'aurora'].includes(p.time);

  // Lower cinematic sun angle so directional shadows carve dramatic depth across sand, streets, cliffs, and clouds!
  const sunElev = quality.shadows
    ? p.time === 'day'
      ? 0.42
      : night
        ? 0.28
        : 0.165
    : p.time === 'day'
      ? 0.59
      : night
        ? 0.29
        : 0.145;
  const sunDir = new T.Vector3(quality.shadows ? 0.52 : 0.32, sunElev, -1).normalize();

  // Dramatic key-to-fill ratio in Cinematic mode: rich contrast without blowing out white clouds or beach sand!
  const isBright = p.time === 'day' || p.cloudPalace;
  const keyIntensity = quality.pbr
    ? p.time === 'space'
      ? 2.2
      : night
        ? 1.85
        : isBright
          ? 2.25
          : 2.75
    : p.time === 'space'
      ? 1.55
      : night
        ? 1.05
        : 2.35;
  const hemiIntensity = quality.pbr
    ? p.time === 'space'
      ? 0.42
      : night
        ? 0.34
        : isBright
          ? 0.48
          : 0.44
    : p.time === 'space'
      ? 0.95
      : night
        ? 0.62
        : 1.52;

  const light = new T.DirectionalLight(key, keyIntensity);
  light.position.copy(sunDir).multiplyScalar(170);

  // Soft Directional Shadows with camera-following frustum snapped to texels (zero shimmer!)
  if (quality.shadows && quality.shadowMapSize > 0) {
    light.castShadow = true;
    light.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    light.shadow.camera.near = 10;
    light.shadow.camera.far = 360;
    const ext = 72;
    light.shadow.camera.left = -ext;
    light.shadow.camera.right = ext;
    light.shadow.camera.top = ext;
    light.shadow.camera.bottom = -ext;
    light.shadow.bias = -0.00045;
    light.shadow.normalBias = 0.05;
    light.shadow.radius = 2.8;
  }

  scene.add(light, light.target, new T.HemisphereLight(sky, bounce, hemiIntensity));
  const fogDensity = p.prismHighway
    ? 0.00055
    : p.fog
      ? 0.0068
      : quality.volumetricFog
        ? night
          ? 0.0031
          : isBright
            ? 0.00185
            : 0.00245
        : 0.00235;
  scene.fog = new T.FogExp2(mist, fogDensity);

  // Shared lighting uniforms consumed by terrain PBR, volumetric fog, Fresnel rim, and SSS shaders
  const rimColor = sun.clone().lerp(sky, night ? 0.5 : 0.18);
  const lighting = {
    sunDir: { value: sunDir.clone() },
    sunColor: { value: sun.clone() },
    rimColor: { value: rimColor },
    fogColor: { value: mist.clone() },
    fogDensity: { value: fogDensity },
    fogBase: { value: p.canyon ? 6.0 : 0.0 },
    fogFalloff: { value: p.canyon ? 0.018 : p.city ? 0.016 : 0.024 },
    sunScatter: { value: p.time === 'space' ? 0.15 : night ? 0.48 : 0.85 },
    bass: { value: 0 },
  };

  const rand = randomStream(42);
  const tex = new T.DataTexture(
    Uint8Array.from({ length: 65536 }, () => rand() * 256),
    256,
    256,
    T.RedFormat,
  );
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = tex.minFilter = T.LinearFilter;
  tex.needsUpdate = true;

  const uniforms = {
    top,
    horizon,
    sun,
    tex,
    lightDir: sunDir,
    t: 0,
    night: +night,
    isSpace: +(p.time === 'space'),
    isAurora: +(p.time === 'aurora'),
    isBeach: +!!p.beachFlyover,
    uCaustics: +!!quality.caustics,
    uVolumetric: +!!quality.volumetricFog,
    uFogColor: mist,
    uFogDensity: fogDensity,
    uSunScatter: lighting.sunScatter.value,
    uBass: 0,
  };
  for (const k in uniforms) uniforms[k] = { value: uniforms[k] };

  const dome = new T.Mesh(
    new T.SphereGeometry(1050, 32, 20),
    new T.ShaderMaterial({
      uniforms,
      vertexShader,
      side: T.BackSide,
      depthWrite: false,
      fragmentShader:
        common +
        `
    uniform float isSpace, isAurora, uVolumetric;
    void main(){
      vec3 d=normalize(pos-cameraPosition);
      float h=max(0.,d.y);
      float r=distance(d,lightDir);
      vec3 col=mix(horizon,top,1.-exp(-h*4.3));
      // Rich volumetric Mie atmospheric sun-haze band near the horizon in Cinematic mode
      float mie=pow(max(dot(d,lightDir),0.),4.0);
      col+=sun*(exp(-r*4.5)*mix(.55,.12,night) + uVolumetric*mie*exp(-h*4.5)*mix(.58,.24,night));
      vec2 uv=d.xz/(h+.045)*vec2(1.8,4.3)+vec2(.012*t,11.);
      float cl=fbm(uv+fbm(uv*.65)*1.9);
      // Warm backlit cloud silver-lining scatter when looking toward the sun
      vec3 tint=mix(horizon*.65,vec3(1.,.94,.94),smoothstep(.42,.86,cl)*(1.-night));
      tint+=sun*uVolumetric*mie*smoothstep(.3,.74,cl)*.46*(1.-night*.55);
      col=mix(col,tint,smoothstep(.46,.75,cl)*smoothstep(.015,.16,h)*.85*(1.-isSpace));
      // Cosmic nebulae & dense twinkling starfield for Space / Prism Highway & Night
      vec2 star=d.xy*475.;
      float point=step(.985,noise(floor(star)+.5))*(1.-smoothstep(.02,.38,length(fract(star)-.5)));
      vec2 star2=d.zy*320.+17.;
      float point2=step(.982,noise(floor(star2)+.5))*(1.-smoothstep(.02,.36,length(fract(star2)-.5)));
      col+=night*point*smoothstep(.04,.28,h)*.95;
      if(isSpace>.5){
        float neb=fbm(d.xz*2.6+vec2(t*.015,d.y*3.1));
        vec3 nebCol=mix(vec3(.22,.06,.48),vec3(.04,.38,.55),fbm(d.xy*3.4+4.));
        col+=nebCol*smoothstep(.42,.82,neb)*.65;
        col+=(point+point2)*1.15;
      }
      // Dancing Northern Lights Aurora ribbons for Aurora Lagoon
      if(isAurora>.5 && h>.03){
        float wave=sin(d.x*6.5+t*.45)*cos(d.z*3.2-t*.25);
        float ribbon=exp(-pow((h-.26-wave*.11)*9.5,2.))+exp(-pow((h-.42+wave*.09)*11.,2.))*.7;
        float curtain=smoothstep(.28,.78,fbm(vec2(d.x*7.5+t*.12,h*2.5)));
        vec3 aurCol=mix(vec3(.12,1.,.68),vec3(.68,.32,1.),smoothstep(.18,.48,h));
        col+=aurCol*ribbon*curtain*1.1;
      }
      col+=sun*(exp(-r*26.)*.85+exp(-r*105.)*.75)*(1.-isSpace*.75);
      col=mix(col,sun*1.55,(1.-smoothstep(.026,.028,r))*(1.-isSpace*.85));
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`,
    }),
  );
  dome.renderOrder = -10;
  scene.add(dome);

  // Build real procedural sky IBL environment map so glossy glass, wet streets, and chrome jets shine!
  let envRT = null;
  if (quality.pbr && renderer) {
    envRT = buildSkyEnvironment(renderer, dome);
    if (envRT) {
      scene.environment = envRT.texture;
      scene.environmentIntensity = night ? 0.85 : isBright ? 0.46 : 0.65;
    }
  } else {
    scene.environment = null;
  }

  // Atmospheric volumetric sun shafts (god-rays) drifting subtly down from the sun direction
  let raysGroup = null;
  const rayMeshes = [];
  if (quality.volumetricFog && p.time !== 'space' && !p.cloudPalace) {
    raysGroup = new T.Group();
    const rayGeo = new T.PlaneGeometry(36, 150);
    const rayMat = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      uniforms: {
        uColor: { value: sun.clone().lerp(horizon, 0.35) },
        uOpacity: { value: night ? 0.048 : p.time === 'day' ? 0.045 : 0.075 },
        uTime: uniforms.t,
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity, uTime;
        varying vec2 vUv;
        void main() {
          float beam = pow(sin(vUv.x * 3.14159265), 2.4);
          float streak = 0.65 + 0.35 * sin(vUv.x * 18.0 + uTime * 0.45);
          float vert = smoothstep(0.0, 0.38, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
          float alpha = beam * streak * vert * uOpacity;
          gl_FragColor = vec4(uColor, alpha);
        }`,
    });
    for (let i = 0; i < 4; i++) {
      const m = new T.Mesh(rayGeo, rayMat);
      m.position.set((i - 1.5) * 34, 42, -55 - i * 38);
      m.rotation.z = -0.36;
      m.rotation.y = (i - 1.5) * 0.16;
      m.renderOrder = 4;
      raysGroup.add(m);
      rayMeshes.push(m);
    }
    scene.add(raysGroup);
  }

  let target, water, mirror, waterShadow;
  if (p.river) {
    const [rw, rh] = quality.reflectionSize || [512, 320];
    target = new T.WebGLRenderTarget(rw, rh);
    mirror = new T.PerspectiveCamera();
    uniforms.reflection = { value: target.texture };
    uniforms.resolution = { value: new T.Vector2() };
    water = new T.Mesh(
      new T.PlaneGeometry(740, 1700),
      new T.ShaderMaterial({
        uniforms,
        vertexShader,
        fragmentShader:
          common +
          `
      uniform sampler2D reflection;
      uniform vec2 resolution;
      uniform float isAurora, isBeach, uCaustics, uVolumetric, uFogDensity, uSunScatter, uBass;
      uniform vec3 uFogColor;

      // Dual-layer animated interference water caustics
      float causticLayer(vec2 p, float time){
        vec2 a = p + vec2(sin(p.y * 1.4 + time * 1.15), cos(p.x * 1.3 - time * 0.95)) * 0.45;
        float w1 = sin(a.x * 2.1 + time * 1.35) * cos(a.y * 2.0 - time * 1.1);
        float w2 = sin((a.x + a.y) * 1.6 - time * 1.25) * cos((a.x - a.y) * 1.5 + time * 0.85);
        float ridge = 1.0 - abs(w1 + w2) * 0.52;
        return pow(clamp(ridge, 0.0, 1.0), 5.0);
      }

      void main(){
        vec3 toFrag = pos - cameraPosition;
        float dist = length(toFrag);
        vec3 d = toFrag / max(dist, 0.0001);
        vec2 q = pos.xz * vec2(.54, 3.9);
        float wave = fbm(q + vec2(.5 * t, -.76 * t)) - .5;
        float fine = noise(q * 2.5 + t * .4) - .5;
        vec2 uv = gl_FragCoord.xy / resolution;
        uv.y = 1. - uv.y;
        uv += vec2(fine * .012, (wave + .25 * fine) * .11) * min(1., -d.y * 5.);
        vec3 reflected = texture2D(reflection, clamp(uv, .002, .998)).rgb;
        vec3 deep = isBeach > .5
          ? vec3(.018, .38, .50)
          : isAurora > .5
            ? vec3(.01, .16, .28)
            : vec3(.014, .115, .145) * (1. - night * .88);

        // Physically motivated Schlick Fresnel for mirror-bright grazing reflections
        float ndotv = clamp(-d.y, 0.0, 1.0);
        float fresnel = uVolumetric > .5
          ? mix(0.24, 0.96, pow(1.0 - ndotv, 2.5))
          : 1.0 - clamp(-d.y * .95, .05, .82);
        vec3 col = mix(deep, reflected, fresnel);

        // Shimmering underwater refraction caustics visible when looking down into shallow water
        if (uCaustics > .5) {
          float nearFade = exp(-dist * 0.0075) * smoothstep(0.05, 0.42, ndotv);
          vec2 cp = pos.xz * 0.27;
          float c1 = causticLayer(cp, t * 0.98);
          float c2 = causticLayer(cp * 1.53 + vec2(3.1, -1.9), -t * 0.84);
          float net = (c1 * 0.62 + c2 * 0.56) * nearFade * (1.0 + uBass * 0.4);
          vec3 caustCol = isBeach > .5
            ? vec3(.58, .99, 1.0)
            : isAurora > .5
              ? vec3(.22, 1.0, .88)
              : mix(sun * 0.9, vec3(.48, .84, 1.0), night * 0.65);
          float caustGain = isBeach > .5 ? 0.38 : isAurora > .5 ? 0.42 : (night > .5 ? 0.15 : 0.26);
          col += caustCol * net * caustGain;
        }

        vec3 slope = normalize(vec3(fine * .08, 1., wave * .5));
        float s = dot(reflect(d, slope), lightDir);
        col += sun * (pow(max(s, 0.), 640.) * 2.1 + pow(max(s, 0.), 72.) * .22);
        col += vec3(.08) * max(0., wave) * (1. - night);
        if (isBeach > .5) {
          float foam = smoothstep(.18, .42, wave + fine * .5);
          col += vec3(.26, .3, .32) * foam;
        }
        if (isAurora > .5) {
          float bio = smoothstep(.26, .48, wave + fine * .6);
          col += vec3(.06, .88, .8) * bio * .85;
        }

        // Height-matched volumetric fog + sun scatter so river blends cleanly into the horizon
        if (uVolumetric > .5) {
          float fd = dist * uFogDensity * 0.98;
          float fogAmt = 1.0 - exp(-(fd * fd));
          float sunAmt = pow(max(dot(d, lightDir), 0.0), 4.5);
          vec3 haze = mix(uFogColor, sun * 1.15, clamp(sunAmt * uSunScatter, 0.0, 0.88));
          col = mix(col, haze, clamp(fogAmt, 0.0, 0.94));
        }
        gl_FragColor = vec4(col, 1.);
        #include <colorspace_fragment>
      }`,
      }),
    );
    water.rotation.x = -Math.PI / 2;
    scene.add(water);

    // Shadow-catcher plane hovering 0.04 units above the water so flyers & piers cast real moving shadows onto rivers & ocean!
    if (quality.shadows) {
      waterShadow = new T.Mesh(
        new T.PlaneGeometry(540, 720),
        new T.ShadowMaterial({ opacity: night ? 0.34 : 0.32, depthWrite: false }),
      );
      waterShadow.rotation.x = -Math.PI / 2;
      waterShadow.position.y = 0.04;
      waterShadow.receiveShadow = true;
      scene.add(waterShadow);
    }
  }

  const dir = new T.Vector3();
  const focus = new T.Vector3();

  return {
    lighting,
    light,
    reduce() {
      target?.setSize(240, 144);
      light.castShadow = false;
      if (raysGroup) raysGroup.visible = false;
    },
    draw(renderer, camera, t, focusPos = null, bass = 0) {
      uniforms.t.value = t;
      uniforms.uBass.value = bass;
      lighting.bass.value = bass;
      dome.position.copy(camera.position);

      if (raysGroup) {
        raysGroup.position.set(camera.position.x, 0, camera.position.z - 25);
      }

      // Keep directional shadow frustum tightly centered on the active flight corridor (texel-snapped)
      if (light.castShadow) {
        if (focusPos) {
          focus.copy(focusPos);
        } else {
          camera.getWorldDirection(dir);
          focus.copy(camera.position).addScaledVector(dir, 34);
        }
        const snap = 4.0;
        focus.x = Math.round(focus.x / snap) * snap;
        focus.y = Math.round(Math.max(0, focus.y * 0.4) / snap) * snap;
        focus.z = Math.round(focus.z / snap) * snap;
        light.target.position.copy(focus);
        light.position.copy(focus).addScaledVector(sunDir, 155);
        light.target.updateMatrixWorld();
      }

      if (waterShadow) {
        waterShadow.position.set(camera.position.x, 0.04, camera.position.z - 55);
      }

      if (water) {
        water.position.z = camera.position.z - 400;
        renderer.getDrawingBufferSize(uniforms.resolution.value);
        mirror.copy(camera);
        mirror.position.y *= -1;
        camera.getWorldDirection(dir);
        dir.y *= -1;
        mirror.lookAt(dir.add(mirror.position));
        mirror.rotateZ(-camera.rotation.z);
        water.visible = false;
        if (waterShadow) waterShadow.visible = false;
        if (raysGroup) raysGroup.visible = false;
        dome.position.copy(mirror.position);
        const prevShadow = renderer.shadowMap.enabled;
        renderer.shadowMap.enabled = false;
        renderer.setRenderTarget(target);
        renderer.render(scene, mirror);
        renderer.setRenderTarget(null);
        renderer.shadowMap.enabled = prevShadow;
        dome.position.copy(camera.position);
        water.visible = true;
        if (waterShadow) waterShadow.visible = true;
        if (raysGroup) raysGroup.visible = true;
      }
    },
    dispose() {
      tex.dispose();
      target?.dispose();
      envRT?.dispose();
      if (scene.environment === envRT?.texture) scene.environment = null;
      if (raysGroup) {
        rayMeshes[0]?.geometry?.dispose();
        rayMeshes[0]?.material?.dispose();
        raysGroup.removeFromParent();
      }
      if (waterShadow) {
        waterShadow.geometry.dispose();
        waterShadow.material.dispose();
        waterShadow.removeFromParent();
      }
    },
  };
}
