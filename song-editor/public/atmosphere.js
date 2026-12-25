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

export function atmosphere(scene, p, quality = resolveQualityConfig('cinematic')) {
  const [top, horizon, sun, key, sky, bounce, mist] = (palettes[p.time] || palettes.day).map((c) => new T.Color(c));
  const night = ['night', 'space', 'cyber', 'volcano', 'aurora'].includes(p.time);
  const sunDir = new T.Vector3(0.32, p.time === 'day' ? 0.59 : night ? 0.29 : 0.145, -1).normalize();
  const light = new T.DirectionalLight(key, p.time === 'space' ? 1.55 : night ? 1.18 : 2.45);
  light.position.copy(sunDir).multiplyScalar(170);

  // Soft Directional Shadows with camera-following frustum snapped to texels (zero shimmer!)
  if (quality.shadows && quality.shadowMapSize > 0) {
    light.castShadow = true;
    light.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    light.shadow.camera.near = 12;
    light.shadow.camera.far = 380;
    const ext = 78;
    light.shadow.camera.left = -ext;
    light.shadow.camera.right = ext;
    light.shadow.camera.top = ext;
    light.shadow.camera.bottom = -ext;
    light.shadow.bias = -0.0005;
    light.shadow.normalBias = 0.055;
    light.shadow.radius = 2.6;
  }

  scene.add(light, light.target, new T.HemisphereLight(sky, bounce, p.time === 'space' ? 0.95 : night ? 0.68 : 1.55));
  const fogDensity = p.prismHighway ? 0.00055 : p.fog ? 0.006 : 0.00235;
  scene.fog = new T.FogExp2(mist, fogDensity);

  // Shared lighting uniforms consumed by terrain PBR, volumetric fog, Fresnel rim, and SSS shaders
  const rimColor = sun.clone().lerp(sky, night ? 0.55 : 0.22);
  const lighting = {
    sunDir: { value: sunDir.clone() },
    sunColor: { value: sun.clone() },
    rimColor: { value: rimColor },
    fogColor: { value: mist.clone() },
    fogDensity: { value: fogDensity },
    fogBase: { value: p.canyon ? 4.0 : 0.0 },
    fogFalloff: { value: p.canyon ? 0.022 : p.city ? 0.018 : 0.028 },
    sunScatter: { value: p.time === 'space' ? 0.12 : night ? 0.34 : 0.68 },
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
      // Directional Mie atmospheric sun-haze band near the horizon in Cinematic mode
      float mie=pow(max(dot(d,lightDir),0.),5.0);
      col+=sun*(exp(-r*5.)*mix(.5,.05,night) + uVolumetric*mie*exp(-h*5.5)*mix(.34,.12,night));
      vec2 uv=d.xz/(h+.045)*vec2(1.8,4.3)+vec2(.012*t,11.);
      float cl=fbm(uv+fbm(uv*.65)*1.9);
      // Warm backlit cloud rim scatter when looking toward the sun
      vec3 tint=mix(horizon*.65,vec3(1.,.94,.94),smoothstep(.42,.86,cl)*(1.-night));
      tint+=sun*uVolumetric*mie*smoothstep(.35,.78,cl)*.28*(1.-night*.6);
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
      col+=sun*(exp(-r*29.)*.72+exp(-r*110.)*.5)*(1.-isSpace*.75);
      col=mix(col,sun*1.35,(1.-smoothstep(.026,.028,r))*(1.-isSpace*.85));
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`,
    }),
  );
  dome.renderOrder = -10;
  scene.add(dome);

  let target, water, mirror;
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

      // Dual-layer animated interference water caustics (zero texture fetches needed)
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
          ? vec3(.02, .36, .47)
          : isAurora > .5
            ? vec3(.01, .14, .24)
            : vec3(.014, .115, .145) * (1. - night * .9);

        // Physically motivated Schlick Fresnel with strong grazing & night-city river reflections
        float ndotv = clamp(-d.y, 0.0, 1.0);
        float fresnel = uVolumetric > .5
          ? mix(0.22, 0.94, pow(1.0 - ndotv, 2.6))
          : 1.0 - clamp(-d.y * .95, .05, .82);
        vec3 col = mix(deep, reflected, fresnel);

        // Fine shimmering underwater refraction caustics visible when looking down into shallow water
        if (uCaustics > .5) {
          float nearFade = exp(-dist * 0.0085) * smoothstep(0.06, 0.44, ndotv);
          vec2 cp = pos.xz * 0.29;
          float c1 = causticLayer(cp, t * 0.95);
          float c2 = causticLayer(cp * 1.53 + vec2(3.1, -1.9), -t * 0.82);
          float net = (c1 * 0.6 + c2 * 0.55) * nearFade * (1.0 + uBass * 0.35);
          vec3 caustCol = isBeach > .5
            ? vec3(.58, .98, 1.0)
            : isAurora > .5
              ? vec3(.22, 1.0, .86)
              : mix(sun * 0.85, vec3(.45, .82, 1.0), night * 0.65);
          float caustGain = isBeach > .5 ? 0.32 : isAurora > .5 ? 0.36 : (night > .5 ? 0.12 : 0.22);
          col += caustCol * net * caustGain;
        }

        vec3 slope = normalize(vec3(fine * .08, 1., wave * .5));
        float s = dot(reflect(d, slope), lightDir);
        col += sun * (pow(max(s, 0.), 700.) * 1.65 + pow(max(s, 0.), 80.) * .15);
        col += vec3(.07) * max(0., wave) * (1. - night);
        if (isBeach > .5) {
          float foam = smoothstep(.18, .42, wave + fine * .5);
          col += vec3(.24, .28, .3) * foam;
        }
        if (isAurora > .5) {
          float bio = smoothstep(.26, .48, wave + fine * .6);
          col += vec3(.06, .85, .78) * bio * .75;
        }

        // Height-matched volumetric fog + sun scatter so river blends cleanly into the horizon
        if (uVolumetric > .5) {
          float fd = dist * uFogDensity * 0.92;
          float fogAmt = 1.0 - exp(-(fd * fd));
          float sunAmt = pow(max(dot(d, lightDir), 0.0), 6.0);
          vec3 haze = mix(uFogColor, sun, clamp(sunAmt * uSunScatter, 0.0, 0.82));
          col = mix(col, haze, clamp(fogAmt, 0.0, 1.0));
        }
        gl_FragColor = vec4(col, 1.);
        #include <colorspace_fragment>
      }`,
      }),
    );
    water.rotation.x = -Math.PI / 2;
    scene.add(water);
  }

  const dir = new T.Vector3();
  const focus = new T.Vector3();

  return {
    lighting,
    light,
    reduce() {
      target?.setSize(240, 144);
      light.castShadow = false;
    },
    draw(renderer, camera, t, focusPos = null, bass = 0) {
      uniforms.t.value = t;
      uniforms.uBass.value = bass;
      lighting.bass.value = bass;
      dome.position.copy(camera.position);

      // Keep directional shadow frustum tightly centered on the active flight corridor (texel-snapped)
      if (light.castShadow) {
        if (focusPos) {
          focus.copy(focusPos);
        } else {
          camera.getWorldDirection(dir);
          focus.copy(camera.position).addScaledVector(dir, 36);
        }
        const snap = 4.0;
        focus.x = Math.round(focus.x / snap) * snap;
        focus.y = Math.round(Math.max(0, focus.y * 0.5) / snap) * snap;
        focus.z = Math.round(focus.z / snap) * snap;
        light.target.position.copy(focus);
        light.position.copy(focus).addScaledVector(sunDir, 165);
        light.target.updateMatrixWorld();
      }

      if (water) {
        water.position.z = camera.position.z - 400;
        renderer.getDrawingBufferSize(uniforms.resolution.value);
        // Mirror the camera through the river surface.
        mirror.copy(camera);
        mirror.position.y *= -1;
        camera.getWorldDirection(dir);
        dir.y *= -1;
        mirror.lookAt(dir.add(mirror.position));
        mirror.rotateZ(-camera.rotation.z);
        water.visible = false;
        dome.position.copy(mirror.position);
        const prevShadow = renderer.shadowMap.enabled;
        renderer.shadowMap.enabled = false;
        renderer.setRenderTarget(target);
        renderer.render(scene, mirror);
        renderer.setRenderTarget(null);
        renderer.shadowMap.enabled = prevShadow;
        dome.position.copy(camera.position);
        water.visible = true;
      }
    },
    dispose() {
      tex.dispose();
      target?.dispose();
    },
  };
}
