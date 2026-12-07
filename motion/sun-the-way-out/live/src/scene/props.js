import * as THREE from 'three';
import { mulberry32, noise3, clamp } from '../core/math.js';

// The supporting cast: the lit inner planets of the red-giant shot, a few
// stars for the night side, the six-ray starburst of the last sunrise, the
// printed rim of a solar filter (type sharing the frame with the disc), and
// the environment light baked from a black sky plus the Sun's emissive disc.

/** scene.environment: PMREM of a tiny scene, black sky and one emissive disc. */
export function bakeSunEnvironment(ctx) {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x000000);
  const disc = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.96, 0.9).multiplyScalar(40) }));
  disc.position.set(18, 2, -6);
  env.add(disc);
  const pmrem = new THREE.PMREMGenerator(ctx.renderer.gl);
  const rt = pmrem.fromScene(env, 0.02);
  pmrem.dispose();
  disc.geometry.dispose();
  disc.material.dispose();
  return rt;
}

// Equirect surface maps for the rocky planets (CPU noise, small).
function planetMaps(kind, w = 256, h = 128) {
  const col = new Uint8Array(w * h * 4);
  const bump = new Uint8Array(w * h * 4);
  const rnd = mulberry32(kind === 'mercury' ? 5 : 9);
  const craters = [];
  if (kind === 'mercury') for (let i = 0; i < 90; i++) craters.push([rnd() * w, rnd() * h, 1.5 + Math.pow(rnd(), 3) * 14]);
  for (let y = 0; y < h; y++) {
    const lat = (y / (h - 1) - 0.5) * Math.PI;
    for (let x = 0; x < w; x++) {
      const lon = (x / w) * Math.PI * 2;
      const px = Math.cos(lat) * Math.cos(lon), py = Math.sin(lat), pz = Math.cos(lat) * Math.sin(lon);
      let c, b;
      if (kind === 'mercury') {
        const n = noise3(px * 3, py * 3, pz * 3) * 0.6 + noise3(px * 9, py * 9, pz * 9) * 0.3 + noise3(px * 24, py * 24, pz * 24) * 0.15;
        let cr = 0;
        for (const [cx, cy, r] of craters) {
          let dx = Math.abs(x - cx); dx = Math.min(dx, w - dx);
          const d = Math.hypot(dx, y - cy) / r;
          if (d < 1.4) cr += d < 1 ? -0.5 * (1 - d * d) : 0.35 * (1.4 - d) / 0.4 * (d - 1) / 0.4;
        }
        c = clamp(0.42 + n * 0.25 + cr * 0.15, 0.1, 0.8);
        b = clamp(0.5 + n * 0.3 + cr * 0.5, 0, 1);
        col.set([c * 175, c * 160, c * 148, 255], (y * w + x) * 4);
      } else {
        const n = noise3(px * 2 + py * 6, py * 9, pz * 2) * 0.5 + noise3(px * 6, py * 22, pz * 6) * 0.25;
        c = clamp(0.78 + n * 0.12, 0.5, 1);
        b = clamp(0.5 + n * 0.2, 0, 1);
        col.set([c * 238, c * 214, c * 168, 255], (y * w + x) * 4);
      }
      bump.set([b * 255, b * 255, b * 255, 255], (y * w + x) * 4);
    }
  }
  const map = new THREE.DataTexture(col, w, h);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.needsUpdate = true;
  const bm = new THREE.DataTexture(bump, w, h);
  bm.wrapS = THREE.RepeatWrapping;
  bm.needsUpdate = true;
  [map, bm].forEach((t) => { t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; });
  return { map, bm };
}

export function createPlanets(ctx) {
  const group = new THREE.Group();
  const m = planetMaps('mercury');
  const v = planetMaps('venus');
  const mercury = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.MeshStandardMaterial({ map: m.map, bumpMap: m.bm, bumpScale: 2.5, roughness: 0.95, metalness: 0, envMapIntensity: 0.4 }));
  const venus = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.MeshStandardMaterial({ map: v.map, bumpMap: v.bm, bumpScale: 0.6, roughness: 0.75, metalness: 0, envMapIntensity: 0.4 }));
  mercury.renderOrder = venus.renderOrder = 4;
  group.add(mercury, venus);
  // The giant is the only light: one directional key from its direction.
  const light = new THREE.DirectionalLight(0xfff1de, 3);
  light.position.set(1, 0.1, 0.4);
  group.add(light, light.target);
  return {
    group, mercury, venus, light,
    dispose() {
      [m.map, m.bm, v.map, v.bm].forEach((t) => t.dispose());
      [mercury, venus].forEach((p) => { p.geometry.dispose(); p.material.dispose(); });
    },
  };
}

export function createStars(ctx) {
  const rnd = mulberry32(21);
  const n = Math.max(120, Math.round((ctx.brief.chapters?.[7]?.params?.close?.stars || 400) * Math.max(0.5, ctx.device.scale)));
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const tmp = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    // keep them in front of the camera's general direction
    pos.set([s * Math.cos(a) * 600, u * 600, -Math.abs(s * Math.sin(a)) * 600 - 120], i * 3);
    const t = rnd();
    tmp.setHSL(t < 0.25 ? 0.08 : t < 0.7 ? 0.6 : 0.58, t < 0.25 ? 0.5 : 0.25, 0.85);
    const mag = Math.pow(rnd(), 3.5);
    col.set([tmp.r, tmp.g, tmp.b], i * 3);
    size[i] = 0.6 + mag * 2.4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const uniforms = { uAmt: { value: 0 }, uDpr: { value: ctx.size.dpr } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aCol; attribute float aSize; uniform float uDpr; varying vec3 vCol; varying float vS;
      void main(){ vCol = aCol; vS = aSize; gl_PointSize = (1.2 + aSize) * uDpr; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      precision highp float; uniform float uAmt; varying vec3 vCol; varying float vS;
      void main(){ float d = length(gl_PointCoord - 0.5); float a = exp(-d * d * 18.0); gl_FragColor = vec4(vCol * a * uAmt * (0.12 + vS * 0.28), 0.0); }`,
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 2;
  return { points, uniforms, dispose() { geo.dispose(); mat.dispose(); } };
}

/** Six-ray starburst for the small rising Sun (an optical effect: drawn last, no depth). */
export function createBurst() {
  const uniforms = { uAmt: { value: 0 }, uRot: { value: 0.3 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      precision highp float; uniform float uAmt, uRot; varying vec2 vUv;
      void main(){
        float r = length(vUv); float a = atan(vUv.y, vUv.x) + uRot;
        float rays = pow(abs(cos(a * 3.0)), 140.0) * exp(-r * 8.5) * 0.45 + pow(abs(cos(a * 3.0 + 1.5708)), 300.0) * exp(-r * 12.0) * 0.12;
        float core = exp(-r * r * 140.0) * 2.0 + exp(-r * 9.0) * 0.12;
        float fade = 1.0 - smoothstep(0.75, 1.0, r);
        vec3 c = vec3(1.0, 0.96, 0.9) * (rays + core) * fade * uAmt;
        gl_FragColor = vec4(c, 0.0);
      }`,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.renderOrder = 20;
  mesh.frustumCulled = false;
  return { mesh, uniforms, dispose() { mesh.geometry.dispose(); mat.dispose(); } };
}

/** The printed rim of a solar filter: words from the content set round a ring. */
export function createFilterRing(ctx, text) {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  // thin printed circles (drawn grey on black: alphaMap reads the green channel)
  g.strokeStyle = 'rgb(150,150,150)';
  g.lineWidth = 2;
  g.beginPath(); g.arc(0, 0, S * 0.455, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 1.2;
  g.beginPath(); g.arc(0, 0, S * 0.395, 0, Math.PI * 2); g.stroke();
  const mono = getComputedStyle(document.documentElement).getPropertyValue('--ox-font-mono') || 'monospace';
  g.font = `400 ${Math.round(S * 0.026)}px ${mono}`;
  g.fillStyle = 'rgb(255,255,255)';
  g.textBaseline = 'middle';
  const radius = S * 0.425;
  const unit = `${text}   ·   `;
  let s = '';
  while (g.measureText(s + unit).width < Math.PI * 2 * radius * 0.98) s += unit;
  const total = g.measureText(s).width;
  const scale = (Math.PI * 2 * radius) / total;
  let a = -Math.PI / 2;
  for (const ch of s) {
    const w = g.measureText(ch).width * scale;
    g.save();
    g.rotate(a + w / radius / 2);
    g.translate(0, -radius);
    g.fillText(ch, -g.measureText(ch).width / 2, 0);
    g.restore();
    a += w / radius;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  const uniforms = { uMap: { value: tex }, uAmt: { value: 0 }, uCol: { value: new THREE.Color('#9b978d') } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      precision highp float; uniform sampler2D uMap; uniform float uAmt; uniform vec3 uCol; varying vec2 vUv;
      void main(){ float a = texture2D(uMap, vUv).g; gl_FragColor = vec4(uCol * a * uAmt * 0.06, 0.0); }`,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.renderOrder = 19;
  mesh.frustumCulled = false;
  return { mesh, uniforms, dispose() { tex.dispose(); mesh.geometry.dispose(); mat.dispose(); } };
}

/** The inner planets' orbits (unit circles, scaled by the scene), drawn faint. */
export function createOrbits() {
  const n = 256;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pos.set([Math.cos(a), Math.sin(a), 0], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const uniforms = { uAmt: { value: 0 }, uCol: { value: new THREE.Color('#9b978d') } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `precision highp float; uniform float uAmt; uniform vec3 uCol; void main(){ gl_FragColor = vec4(uCol * 0.32 * uAmt, 0.0); }`,
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false,
  });
  const mercury = new THREE.LineLoop(geo, mat);
  const venus = new THREE.LineLoop(geo, mat);
  const group = new THREE.Group();
  group.add(mercury, venus);
  [mercury, venus].forEach((l) => { l.renderOrder = 3; l.frustumCulled = false; });
  return { group, mercury, venus, uniforms, dispose() { geo.dispose(); mat.dispose(); } };
}
