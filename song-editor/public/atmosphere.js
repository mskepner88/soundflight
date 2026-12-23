import * as T from './vendor/three.module.js';
import { randomStream } from './landscape.js';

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
export function atmosphere(scene, p) {
  const [top, horizon, sun, key, sky, bounce, mist] = (palettes[p.time] || palettes.day).map((c) => new T.Color(c));
  const night = ['night', 'space', 'cyber', 'volcano', 'aurora'].includes(p.time);
  const sunDir = new T.Vector3(0.32, p.time === 'day' ? 0.59 : night ? 0.29 : 0.145, -1).normalize();
  const light = new T.DirectionalLight(key, p.time === 'space' ? 1.55 : night ? 1.05 : 2.35);
  light.position.set(360, 240, -180);
  scene.add(light, new T.HemisphereLight(sky, bounce, p.time === 'space' ? 0.95 : night ? 0.62 : 1.52));
  scene.fog = new T.FogExp2(mist, p.prismHighway ? 0.00055 : p.fog ? 0.006 : 0.00235);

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
    uniform float isSpace, isAurora;
    void main(){
      vec3 d=normalize(pos-cameraPosition);
      float h=max(0.,d.y);
      float r=distance(d,lightDir);
      vec3 col=mix(horizon,top,1.-exp(-h*4.3));
      col+=sun*exp(-r*5.)*mix(.5,.05,night);
      vec2 uv=d.xz/(h+.045)*vec2(1.8,4.3)+vec2(.012*t,11.);
      float cl=fbm(uv+fbm(uv*.65)*1.9);
      vec3 tint=mix(horizon*.65,vec3(1.,.94,.94),smoothstep(.42,.86,cl)*(1.-night));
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
      col=mix(col,sun*1.3,(1.-smoothstep(.026,.028,r))*(1.-isSpace*.85));
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`,
    }),
  );
  dome.renderOrder = -10;
  scene.add(dome);
  let target, water, mirror;
  if (p.river) {
    target = new T.WebGLRenderTarget(512, 320);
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
      uniform float isAurora, isBeach;
      void main(){
        vec3 d=normalize(pos-cameraPosition);
        vec2 q=pos.xz*vec2(.54,3.9);
        float wave=fbm(q+vec2(.5*t,-.76*t))-.5;
        float fine=noise(q*2.5+t*.4)-.5;
        vec2 uv=gl_FragCoord.xy/resolution;
        uv.y=1.-uv.y;
        uv+=vec2(fine*.012,(wave+.25*fine)*.12)*min(1.,-d.y*5.);
        vec3 reflected=texture2D(reflection,clamp(uv,.002,.998)).rgb;
        vec3 deep=isBeach>.5 ? vec3(.02,.34,.44) : isAurora>.5 ? vec3(.01,.14,.22) : vec3(.012,.115,.14)*(1.-night*.92);
        vec3 col=mix(reflected,deep,clamp(-d.y*.95,.05,.82));
        vec3 slope=normalize(vec3(fine*.08,1.,wave*.5));
        float s=dot(reflect(d,slope),lightDir);
        col+=sun*(pow(max(s,0.),700.)*1.6+pow(max(s,0.),80.)*.13);
        col+=vec3(.07)*max(0.,wave)*(1.-night);
        if(isBeach>.5){
          float foam=smoothstep(.18,.42,wave+fine*.5);
          col+=vec3(.24,.28,.3)*foam;
        }
        if(isAurora>.5){
          float bio=smoothstep(.26,.48,wave+fine*.6);
          col+=vec3(.06,.85,.78)*bio*.75;
        }
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
      }),
    );
    water.rotation.x = -Math.PI / 2;
    scene.add(water);
  }
  const dir = new T.Vector3();
  return {
    reduce() {
      target?.setSize(240, 144);
    },
    draw(renderer, camera, t) {
      uniforms.t.value = t;
      dome.position.copy(camera.position);
      if (water) {
        water.position.z = camera.position.z - 400;
        renderer.getDrawingBufferSize(uniforms.resolution.value);
        // Mirror the camera through the river surface. A lower resolution suffices under ripples.
        mirror.copy(camera);
        mirror.position.y *= -1;
        camera.getWorldDirection(dir);
        dir.y *= -1;
        mirror.lookAt(dir.add(mirror.position));
        mirror.rotateZ(-camera.rotation.z);
        water.visible = false;
        dome.position.copy(mirror.position);
        renderer.setRenderTarget(target);
        renderer.render(scene, mirror);
        renderer.setRenderTarget(null);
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
