import * as T from './vendor/three.module.js';

const FULLSCREEN_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const BRIGHT_FRAG = `
uniform sampler2D tDiffuse;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 col = texture2D(tDiffuse, vUv).rgb;
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float knee = max(0.18, uThreshold * 0.28);
  float soft = smoothstep(uThreshold - knee, uThreshold + knee * 1.4, lum);
  // Preserve vivid emissive highlights above 1.0 without washing out flat midtones
  vec3 excess = max(col - vec3(uThreshold * 0.65), vec3(0.0));
  gl_FragColor = vec4(mix(col * soft, excess * 1.25, 0.45) * soft, 1.0);
}`;

const BLUR_FRAG = `
uniform sampler2D tDiffuse;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
  sum += texture2D(tDiffuse, vUv + uDir * 1.384615).rgb * 0.316216;
  sum += texture2D(tDiffuse, vUv - uDir * 1.384615).rgb * 0.316216;
  sum += texture2D(tDiffuse, vUv + uDir * 3.230769).rgb * 0.070270;
  sum += texture2D(tDiffuse, vUv - uDir * 3.230769).rgb * 0.070270;
  gl_FragColor = vec4(sum, 1.0);
}`;

const COMP_FRAG = `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uStrength;
uniform float uFlash;
uniform float uVignette;
varying vec2 vUv;
void main() {
  vec3 base = texture2D(tScene, vUv).rgb;
  vec3 bloom = texture2D(tBloom, vUv).rgb;
  vec3 col = base + bloom * uStrength;
  // Subtle cinematic vibrance + warm-highlight / cool-shadow split grade (pre-ACES linear!)
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(lum), col, 1.14);
  col *= mix(vec3(0.95, 0.98, 1.05), vec3(1.05, 1.01, 0.96), smoothstep(0.08, 0.75, lum));
  if (uVignette > 0.001) {
    vec2 centered = (vUv - 0.5) * 2.0;
    float vig = 1.0 - dot(centered, centered) * uVignette;
    col *= clamp(vig, 0.78, 1.0);
  }
  col = mix(col, vec3(0.92, 0.88, 1.0), clamp(uFlash, 0.0, 0.72));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Lightweight, zero-dependency half-res separable Gaussian bloom pipeline with HDR HalfFloat support.
export class BloomPipeline {
  constructor(renderer, { hdr = true } = {}) {
    this.renderer = renderer;
    this.hdr = !!hdr && !!renderer?.capabilities?.isWebGL2;
    this.width = 0;
    this.height = 0;
    this.sceneRT = null;
    this.blurA = null;
    this.blurB = null;
    this.ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geo = new T.PlaneGeometry(2, 2);
    this.quad = new T.Mesh(geo, null);
    this.postScene = new T.Scene();
    this.postScene.add(this.quad);

    this.brightMat = new T.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BRIGHT_FRAG,
      uniforms: { tDiffuse: { value: null }, uThreshold: { value: 0.68 } },
      depthTest: false,
      depthWrite: false,
    });
    this.blurMat = new T.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: { tDiffuse: { value: null }, uDir: { value: new T.Vector2() } },
      depthTest: false,
      depthWrite: false,
    });
    this.compMat = new T.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMP_FRAG,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        uStrength: { value: 0.42 },
        uFlash: { value: 0.0 },
        uVignette: { value: 0.04 },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
    });
  }

  ensureTargets() {
    const size = new T.Vector2();
    this.renderer.getDrawingBufferSize(size);
    const w = Math.max(2, Math.floor(size.x));
    const h = Math.max(2, Math.floor(size.y));
    if (w === this.width && h === this.height && this.sceneRT) return;
    this.width = w;
    this.height = h;
    this.sceneRT?.dispose();
    this.blurA?.dispose();
    this.blurB?.dispose();
    const type = this.hdr ? T.HalfFloatType : T.UnsignedByteType;
    const opts = { minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, type };
    this.sceneRT = new T.WebGLRenderTarget(w, h, { ...opts, depthBuffer: true, stencilBuffer: false });
    const bw = Math.max(2, Math.floor(w * 0.5));
    const bh = Math.max(2, Math.floor(h * 0.5));
    this.blurA = new T.WebGLRenderTarget(bw, bh, { ...opts, depthBuffer: false });
    this.blurB = new T.WebGLRenderTarget(bw, bh, { ...opts, depthBuffer: false });
  }

  render(scene, camera, { strength = 0.42, threshold = 0.68, flash = 0.0, vignette = 0.055 } = {}) {
    this.ensureTargets();
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();

    // 1. Render main 3D scene
    r.setRenderTarget(this.sceneRT);
    r.clear();
    r.render(scene, camera);

    // 2. Extract bright regions at half resolution
    this.brightMat.uniforms.tDiffuse.value = this.sceneRT.texture;
    this.brightMat.uniforms.uThreshold.value = threshold;
    this.quad.material = this.brightMat;
    r.setRenderTarget(this.blurA);
    r.render(this.postScene, this.ortho);

    // 3. Separable 2-pass blur (2 iterations for wide soft emissive glow)
    const tx = 1.5 / this.blurA.width;
    const ty = 1.5 / this.blurA.height;
    this.quad.material = this.blurMat;
    for (let pass = 0; pass < 2; pass++) {
      const mul = pass === 0 ? 1.0 : 1.9;
      this.blurMat.uniforms.tDiffuse.value = this.blurA.texture;
      this.blurMat.uniforms.uDir.value.set(tx * mul, 0);
      r.setRenderTarget(this.blurB);
      r.render(this.postScene, this.ortho);

      this.blurMat.uniforms.tDiffuse.value = this.blurB.texture;
      this.blurMat.uniforms.uDir.value.set(0, ty * mul);
      r.setRenderTarget(this.blurA);
      r.render(this.postScene, this.ortho);
    }

    // 4. Composite scene + bloom to screen
    this.compMat.uniforms.tScene.value = this.sceneRT.texture;
    this.compMat.uniforms.tBloom.value = this.blurA.texture;
    this.compMat.uniforms.uStrength.value = strength;
    this.compMat.uniforms.uFlash.value = flash;
    this.compMat.uniforms.uVignette.value = vignette;
    this.quad.material = this.compMat;
    r.setRenderTarget(prevTarget);
    r.render(this.postScene, this.ortho);
  }

  dispose() {
    this.sceneRT?.dispose();
    this.blurA?.dispose();
    this.blurB?.dispose();
    this.quad.geometry.dispose();
    this.brightMat.dispose();
    this.blurMat.dispose();
    this.compMat.dispose();
  }
}
