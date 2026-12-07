import * as THREE from 'three';
import { GLSL } from '../core/glsl.js';

// Earth: no real geography (the brief asks for none), so continents, ice
// and clouds are grown from noise once at load into two cube maps (no seams,
// no pole pinch), then a full-screen ray-traced pass draws the planet with
// an exact limb at any distance:
//   day side      albedo + clouds with their shadows, a sun glint on the
//                 ocean, sunlight reddened by the long air path near the
//                 terminator (the sunrise band), aerial haze toward the limb;
//   atmosphere    an exponential shell: Rayleigh blue on the day side, a red
//                 to orange twilight band, Mie forward glow toward the Sun;
//   night side    faint green airglow along the limb and the aurora's own
//                 light on the clouds beneath the oval.
// The auroral curtains are a ribbon mesh in the Earth's frame (green 557.7 nm
// below with a sharp lower edge, faint red 630 nm tops, vertical rays, a slow
// noise-driven fold), depth-tested against the planet so the far side hides.

const bakeVert = /* glsl */ `
  varying vec3 vDir;
  void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const bakeFrag = /* glsl */ `
  precision highp float;
  uniform float uMode;
  varying vec3 vDir;
  ${GLSL.simplex3}
  float fbm(vec3 p, int o){ float a = 0.5, s = 0.0; for (int i = 0; i < 8; i++){ if (i >= o) break; s += a * snoise(p); p = p * 2.03 + 7.31; a *= 0.5; } return s; }
  float ridged(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * (1.0 - abs(snoise(p))); p = p * 2.1 + 3.3; a *= 0.5; } return s; }
  void main(){
    vec3 p = normalize(vDir);
    float lat = abs(p.y);
    if (uMode < 0.5){
      vec3 w = vec3(fbm(p * 2.0 + 1.7, 4), fbm(p * 2.0 + 9.2, 4), fbm(p * 2.0 + 4.4, 4));
      float c = fbm(p * 1.3 + w * 0.6, 8) + 0.05;
      float land = smoothstep(0.035, 0.055, c);
      float shelf = smoothstep(-0.07, 0.04, c);
      float m = ridged(p * 5.0 + w) * smoothstep(0.1, 0.3, c);
      float moist = fbm(p * 3.0 + 20.0, 5);
      float desert = exp(-pow((lat - 0.42) / 0.13, 2.0)) * smoothstep(-0.2, 0.25, -moist + 0.1);
      float tropic = exp(-pow(lat / 0.22, 2.0));
      float boreal = smoothstep(0.62, 0.78, lat);
      vec3 forest = mix(vec3(0.035, 0.062, 0.024), vec3(0.03, 0.048, 0.03), boreal);
      vec3 grass = vec3(0.11, 0.11, 0.05);
      vec3 sand = vec3(0.36, 0.25, 0.13);
      vec3 rock = vec3(0.14, 0.12, 0.1);
      vec3 lc = mix(grass, forest, clamp(tropic + 0.5 * moist + boreal * 0.7, 0.0, 1.0));
      lc = mix(lc, sand, clamp(desert * 1.4, 0.0, 1.0));
      lc = mix(lc, rock, smoothstep(0.55, 0.85, m));
      lc *= 0.85 + 0.3 * fbm(p * 18.0, 4);
      vec3 ocean = mix(vec3(0.004, 0.011, 0.03), vec3(0.012, 0.05, 0.065), shelf * (1.0 - land));
      float ice = smoothstep(0.86, 0.93, lat + 0.04 * fbm(p * 9.0, 3));
      vec3 alb = mix(ocean, lc, land);
      alb = mix(alb, vec3(0.72, 0.76, 0.8), ice);
      gl_FragColor = vec4(pow(alb, vec3(1.0 / 2.2)), (1.0 - land) * (1.0 - ice));
    } else {
      vec3 w = vec3(fbm(p * 3.0 + 2.0, 4), fbm(p * 3.0 + 5.0, 4), fbm(p * 3.0 + 8.0, 4));
      float d = fbm(p * 2.4 + w * 0.95, 7);
      float band = 0.14 * exp(-pow(p.y / 0.1, 2.0)) - 0.2 * exp(-pow((lat - 0.42) / 0.12, 2.0)) + 0.14 * exp(-pow((lat - 0.74) / 0.14, 2.0));
      float cov = smoothstep(0.04, 0.4, d + band - 0.03);
      float fine = 0.5 + 0.5 * fbm(p * 22.0 + w * 2.0, 4);
      gl_FragColor = vec4(cov, fine, 0.0, 1.0);
    }
  }`;

/** Bake surface and cloud cube maps once (GPU, a few ms). */
function bake(ctx) {
  const tier = ctx.device.tier;
  const size = tier === 'high' ? 1024 : tier === 'mid' ? 512 : 256;
  const gl = ctx.renderer.gl;
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({ uniforms: { uMode: { value: 0 } }, vertexShader: bakeVert, fragmentShader: bakeFrag, side: THREE.BackSide, depthTest: false, depthWrite: false });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), mat);
  scene.add(ball);
  const make = () => new THREE.WebGLCubeRenderTarget(size, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const surf = make();
  const cloud = make();
  const prevTM = gl.toneMapping;
  const prevTarget = gl.getRenderTarget();
  gl.toneMapping = THREE.NoToneMapping;
  const cam = new THREE.CubeCamera(0.1, 10, surf);
  cam.update(gl, scene);
  mat.uniforms.uMode.value = 1;
  cam.renderTarget = cloud;
  cam.update(gl, scene);
  gl.toneMapping = prevTM;
  gl.setRenderTarget(prevTarget);
  ball.geometry.dispose();
  mat.dispose();
  return { surf, cloud };
}

const earthVert = /* glsl */ `
  uniform mat4 uProjInv;
  varying vec3 vRay;
  void main(){
    vec4 p = uProjInv * vec4(position.xy, 1.0, 1.0);
    vRay = p.xyz / p.w;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const earthFrag = /* glsl */ `
  precision highp float;
  uniform mat4 uProj;
  uniform vec3 uEC; uniform float uER;
  uniform mat3 uERot;      // view -> earth-local
  uniform mat3 uCloudRot;  // local cloud drift
  uniform vec3 uL;         // direction to the Sun (view)
  uniform float uExposure, uAtmo, uAurora, uAirglow, uVis, uTime, uHaze;
  uniform samplerCube uSurf, uCloud;
  varying vec3 vRay;
  ${GLSL.simplex3}
  float lod(float feat, float px){ return smoothstep(1.0, 3.0, feat / max(px, 1e-9)); }
  vec3 decode(vec3 c){ return pow(c, vec3(2.2)); }

  // Atmosphere colour for a lit column whose tangent point has sun-elevation cosine s.
  vec3 skyColor(float s, float fwd){
    float day = smoothstep(-0.12, 0.25, s);
    float tw = exp(-pow((s - 0.02) / 0.11, 2.0));
    vec3 ray = vec3(0.16, 0.38, 1.0) * day;
    vec3 twi = vec3(1.0, 0.36, 0.1) * tw;
    vec3 mie = vec3(1.0, 0.72, 0.45) * (pow(fwd, 10.0) * 0.6 + pow(fwd, 120.0) * 2.5) * smoothstep(-0.2, 0.1, s);
    return ray * 0.55 + twi * 0.75 + mie;
  }

  void main(){
    if (uVis <= 0.001) discard;
    vec3 rd = normalize(vRay);
    float tca = dot(uEC, rd);
    if (tca <= 0.0) discard;
    vec3 dv = rd * tca - uEC;
    float b = length(dv);
    float H = 0.022;                    // visible top of the air, ER
    if (b > uER * (1.0 + H)) discard;
    float bpx = fwidth(b);
    float aa = max(bpx, 1e-7) * 0.85;
    float cover = 1.0 - smoothstep(uER - aa, uER + aa, b);
    vec3 L = normalize(uL);
    vec3 col = vec3(0.0);
    float depth = 1.0;
    float fwd = max(dot(rd, L), 0.0);

    if (cover > 0.0){
      float bb = min(b, uER * 0.99999);
      vec3 P = rd * (tca - sqrt(uER * uER - bb * bb));
      vec3 N = (P - uEC) / uER;
      vec3 V = -rd;
      vec3 pl = uERot * N;
      vec3 Ll = uERot * L;
      float px = length(fwidth(pl));
      vec4 s = textureCube(uSurf, pl);
      vec3 alb = decode(s.rgb);
      float ocean = s.a;
      vec3 pc = uCloudRot * pl;
      vec2 cl = textureCube(uCloud, pc).rg;
      float cd = cl.r;
      // close-up detail the cube map cannot hold
      float det = snoise(pc * 60.0) * 0.5 + snoise(pc * 170.0) * 0.25;
      cd = clamp(cd + det * 0.5 * smoothstep(0.02, 0.5, cd) * (1.0 - cd * 0.6) * lod(1.0 / 60.0, px), 0.0, 1.0);
      alb *= 0.9 + 0.2 * snoise(pl * 140.0) * lod(1.0 / 140.0, px);
      float shadow = textureCube(uCloud, uCloudRot * normalize(pl + Ll * 0.006)).r;
      float ndl = dot(N, L);
      float mu = max(dot(N, V), 0.0);
      // sunlight after its path through the air: reddens toward the terminator
      float path = 1.0 / max(ndl + 0.09, 0.03);
      vec3 trans = exp(-vec3(0.012, 0.03, 0.075) * path);
      float lit = smoothstep(-0.06, 0.12, ndl) * max(ndl + 0.04, 0.0);
      vec3 cloudCol = vec3(0.92) * (0.82 + 0.18 * cl.g);
      vec3 ground = alb * (1.0 - 0.55 * shadow * (1.0 - cd));
      vec3 surf = mix(ground, cloudCol, cd);
      vec3 day = surf * lit * trans * 1.6;
      // sun glint on open water
      vec3 Hh = normalize(L + V);
      float spec = pow(max(dot(N, Hh), 0.0), 160.0) * 2.8 + pow(max(dot(N, Hh), 0.0), 18.0) * 0.06;
      day += vec3(1.0, 0.85, 0.7) * trans * spec * ocean * (1.0 - cd) * smoothstep(0.0, 0.1, ndl);
      // aerial haze, stronger toward the limb
      float haze = clamp(0.02 / max(mu, 0.03), 0.0, 1.0) * uHaze;
      day = mix(day, skyColor(ndl, fwd) * 0.35, haze * smoothstep(-0.15, 0.2, ndl));
      // night: aurora light on the clouds below the oval, a faint floor
      float colat = acos(clamp(pl.y, -1.0, 1.0));
      float aur = exp(-pow((colat - 0.38) / 0.09, 2.0)) * uAurora;
      vec3 night = surf * (vec3(0.08, 0.5, 0.2) * aur * 0.012 + vec3(0.0004, 0.0005, 0.0008));
      col = (day + night) * cover;
      vec4 clip = uProj * vec4(P, 1.0);
      if (cover > 0.5) depth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
    }

    // air: limb band and haze over the disc
    if (uAtmo > 0.001){
      float hb = (b - uER) / uER;
      vec3 Pt = rd * tca;                     // tangent point of the ray
      vec3 nt = normalize(Pt - uEC);
      float s = dot(nt, L);
      float tau = 0.0;
      if (b > uER) tau = exp(-hb / 0.0042) * (1.0 - smoothstep(H * 0.7, H, hb));
      vec3 air = skyColor(s, fwd) * tau * 1.35;
      // near the terminator the band is layered: red-orange low, blue above
      float twz = exp(-pow((s - 0.0) / 0.22, 2.0));
      vec3 layered = mix(vec3(1.0, 0.3, 0.07), vec3(0.2, 0.42, 1.0), smoothstep(0.002, 0.011, hb));
      air = mix(air, layered * tau * 1.6 * (0.4 + 0.6 * smoothstep(-0.25, 0.1, s)), twz * 0.8);
      // where the Sun's light grazes the thick air: the orange-red line of sunrise
      air += vec3(1.0, 0.32, 0.08) * tau * pow(fwd, 22.0) * 3.0 * smoothstep(-0.3, 0.15, s);
      // airglow on the night side
      float ag = exp(-pow((hb - 0.0145) / 0.0022, 2.0)) * (1.0 - smoothstep(-0.25, 0.05, s)) * uAirglow;
      air += vec3(0.12, 0.55, 0.22) * ag * 0.06;
      col += air * uAtmo * (1.0 - cover * 0.6);
    }
    col *= uExposure * uVis;
    gl_FragDepth = depth;
    gl_FragColor = vec4(col, cover * uVis);
  }`;

const auroraVert = /* glsl */ `
  attribute vec2 aPV;          // phi (0..2pi), v (0 bottom .. 1 top)
  uniform float uTime, uLayer;
  varying vec2 vPV;
  ${GLSL.simplex3}
  void main(){
    float phi = aPV.x, v = aPV.y;
    float colat = 0.37 + uLayer * 0.035 + 0.03 * sin(3.0 * phi + 1.0) + 0.016 * sin(7.0 * phi + 2.0)
      + 0.013 * snoise(vec3(cos(phi) * 3.0, sin(phi) * 3.0, uTime * 0.025 + uLayer * 4.0))
      + 0.004 * snoise(vec3(cos(phi) * 14.0, sin(phi) * 14.0, uTime * 0.06));
    float r = 1.0 + mix(0.0165, 0.05, v);
    vec3 p = vec3(sin(colat) * cos(phi), cos(colat), sin(colat) * sin(phi)) * r;
    vPV = aPV;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;

const auroraFrag = /* glsl */ `
  precision highp float;
  uniform float uTime, uAmt, uExposure, uLayer;
  uniform vec3 uGreen, uRed;
  varying vec2 vPV;
  ${GLSL.simplex3}
  void main(){
    float phi = vPV.x, v = vPV.y;
    vec3 ring = vec3(cos(phi), sin(phi), 0.0);
    float rays = 0.45 + 0.55 * smoothstep(-0.4, 0.9, snoise(vec3(ring.xy * 90.0, v * 0.7 + uTime * 0.08 + uLayer * 3.0)));
    rays *= 0.75 + 0.25 * snoise(vec3(ring.xy * 260.0, uTime * 0.12));
    float big = 0.25 + 0.75 * smoothstep(-0.35, 0.55, snoise(vec3(ring.xy * 2.6, uTime * 0.02 + uLayer * 7.0)));
    float edge = smoothstep(0.0, 0.05, v) * exp(-v * 3.4);
    float red = smoothstep(0.3, 0.62, v) * (1.0 - smoothstep(0.72, 1.0, v)) * 0.1;
    float top = 1.0 - smoothstep(0.85, 1.0, v);
    vec3 c = (uGreen * edge * 1.15 + uRed * red) * rays * big * top;
    gl_FragColor = vec4(c * uAmt * uExposure * (1.0 - uLayer * 0.45), 0.0);
  }`;

export function createEarth(ctx) {
  const maps = bake(ctx);
  const uniforms = {
    uProjInv: { value: new THREE.Matrix4() },
    uProj: { value: new THREE.Matrix4() },
    uEC: { value: new THREE.Vector3(0, 0, -50) },
    uER: { value: 1 },
    uERot: { value: new THREE.Matrix3() },
    uCloudRot: { value: new THREE.Matrix3() },
    uL: { value: new THREE.Vector3(-1, 0, 0) },
    uExposure: { value: 1 },
    uAtmo: { value: 1 },
    uAurora: { value: 0 },
    uAirglow: { value: 0 },
    uVis: { value: 0 },
    uTime: { value: 0 },
    uHaze: { value: 1 },
    uSurf: { value: maps.surf.texture },
    uCloud: { value: maps.cloud.texture },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: earthVert, fragmentShader: earthFrag,
    depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;

  // The Earth's frame: position, scale = ER, rotation = local -> view.
  const frame = new THREE.Group();

  // Auroral curtains (two layers), children of the Earth's frame.
  const segs = Math.max(240, Math.round(720 * ctx.device.scale));
  const pv = new Float32Array((segs + 1) * 2 * 2);
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const phi = (i / segs) * Math.PI * 2;
    pv.set([phi, 0, phi, 1], i * 4);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const auroraGeo = new THREE.BufferGeometry();
  auroraGeo.setAttribute('aPV', new THREE.BufferAttribute(pv, 2));
  auroraGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segs + 1) * 2 * 3), 3));
  auroraGeo.setIndex(idx);
  auroraGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.2);
  const auroraUniforms = {
    uTime: { value: 0 }, uAmt: { value: 0 }, uExposure: { value: 1 },
    uGreen: { value: new THREE.Color(ctx.brief.scene?.aurora?.green || '#7dff9e') },
    uRed: { value: new THREE.Color(ctx.brief.scene?.aurora?.red || '#ff5a5a') },
  };
  const curtains = [];
  for (let layer = 0; layer < 2; layer++) {
    const m = new THREE.ShaderMaterial({
      uniforms: { ...auroraUniforms, uLayer: { value: layer } },
      vertexShader: auroraVert, fragmentShader: auroraFrag,
      transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      toneMapped: false,
    });
    const c = new THREE.Mesh(auroraGeo, m);
    c.renderOrder = 6;
    c.frustumCulled = false;
    frame.add(c);
    curtains.push(c);
  }

  return {
    mesh, material, uniforms, frame, curtains, auroraUniforms,
    dispose: () => {
      maps.surf.dispose();
      maps.cloud.dispose();
      material.dispose();
      mesh.geometry.dispose();
      auroraGeo.dispose();
      curtains.forEach((c) => c.material.dispose());
    },
  };
}
