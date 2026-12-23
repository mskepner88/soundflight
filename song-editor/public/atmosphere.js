import * as T from '/vendor/three.module.js';
import { randomStream } from './landscape.js';

const palettes = {
  // Zenith, horizon, sun, directional light, skylight, bounce, ground fog
  sunset: ['#435687', '#ffb281', '#fff3bf', '#ffbb7a', '#b7b8e3', '#b0796c', '#efae90'],
  dawn: ['#5374bb', '#ffc3ab', '#fff9e0', '#ffc6b4', '#dedfff', '#b7a29d', '#f1bcb0'],
  day: ['#2369af', '#d7f1ff', '#fffcee', '#fff2db', '#e2f2ff', '#c7b698', '#c4dbed'],
  magic: ['#564cc4', '#ffc2e8', '#fff6c8', '#ffe7bd', '#edd8ff', '#ffd9f2', '#f7ddff'],
  night: ['#070e26', '#38487a', '#e7f6ff', '#799bf2', '#7681b3', '#463b64', '#27325b'],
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
  const [top, horizon, sun, key, sky, bounce, mist] = palettes[p.time].map((c) => new T.Color(c));
  const night = p.time === 'night';
  const sunDir = new T.Vector3(0.32, p.time === 'day' ? 0.59 : night ? 0.29 : 0.145, -1).normalize();
  const light = new T.DirectionalLight(key, night ? 0.9 : 2.35);
  light.position.set(360, 240, -180);
  scene.add(light, new T.HemisphereLight(sky, bounce, night ? 0.54 : 1.52));
  scene.fog = new T.FogExp2(mist, p.fog ? 0.006 : 0.00245);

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
  const uniforms = { top, horizon, sun, tex, lightDir: sunDir, t: 0, night: +night };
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
    void main(){
      vec3 d=normalize(pos-cameraPosition);
      float h=max(0.,d.y);
      float r=distance(d,lightDir);
      vec3 col=mix(horizon,top,1.-exp(-h*4.3));
      col+=sun*exp(-r*5.)*mix(.5,.05,night);
      vec2 uv=d.xz/(h+.045)*vec2(1.8,4.3)+vec2(.012*t,11.);
      float cl=fbm(uv+fbm(uv*.65)*1.9);
      vec3 tint=mix(horizon*.65,vec3(1.,.94,.94),smoothstep(.42,.86,cl)*(1.-night));
      col=mix(col,tint,smoothstep(.46,.75,cl)*smoothstep(.015,.16,h)*.85);
      vec2 star=d.xy*475.;
      float point=step(.99,noise(floor(star)+.5))*(1.-smoothstep(.02,.38,length(fract(star)-.5)));
      col+=night*point*smoothstep(.06,.32,h)*.9;
      col+=sun*(exp(-r*29.)*.72+exp(-r*110.)*.5);
      col=mix(col,sun*1.3,1.-smoothstep(.026,.028,r));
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
      void main(){
        vec3 d=normalize(pos-cameraPosition);
        vec2 q=pos.xz*vec2(.54,3.9);
        float wave=fbm(q+vec2(.5*t,-.76*t))-.5;
        float fine=noise(q*2.5+t*.4)-.5;
        vec2 uv=gl_FragCoord.xy/resolution;
        uv.y=1.-uv.y;
        uv+=vec2(fine*.012,(wave+.25*fine)*.12)*min(1.,-d.y*5.);
        vec3 reflected=texture2D(reflection,clamp(uv,.002,.998)).rgb;
        vec3 deep=vec3(.012,.115,.14)*(1.-night*.92);
        vec3 col=mix(reflected,deep,clamp(-d.y*.95,.05,.82));
        vec3 slope=normalize(vec3(fine*.08,1.,wave*.5));
        float s=dot(reflect(d,slope),lightDir);
        col+=sun*(pow(max(s,0.),700.)*1.6+pow(max(s,0.),80.)*.13);
        col+=vec3(.07)*max(0.,wave)*(1.-night);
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
