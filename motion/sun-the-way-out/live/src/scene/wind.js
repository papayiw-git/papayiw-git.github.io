import * as THREE from 'three';
import { mulberry32 } from '../core/math.js';

// The solar wind and Earth's field, drawn faintly because both are
// invisible (the brief: "like dust in a beam"). Frame: origin at the Earth's
// centre, x away from the Sun, units of Earth radii; the frame group is
// placed and scaled by the scene (Sun–Earth distance compressed, the Earth
// and its magnetosphere keep their proportions).
//   streaks   short fine lines moving along the streamlines of a uniform
//             flow past a Rankine half-body (nose at 10 R_E, flanks ~15.7 R_E
//             at the Earth, the familiar teardrop), solved per vertex with a
//             few Newton steps, spread round the Sun–Earth axis in 3D;
//   funnel    a few particles that slide down cusp field lines to the poles;
//   field     dipole lines compressed on the day side and stretched into a
//             tail on the night side, plus open lines from the polar caps.

const K = 10; // half-body: stagnation at x = -K, flank y = pi*K/2 at x = 0

const streakVert = /* glsl */ `
  attribute vec4 aP;       // |psi| offset, phase, azimuth, speed jitter
  attribute float aEnd;    // 0 head, 1 tail
  uniform float uTime, uX0, uX1, uLen;
  varying float vA;
  const float K = ${K.toFixed(1)};
  float solveY(float x, float psi){
    // y + K*atan(y, x) = psi, y > 0
    float y = mix(psi - 3.14159265 * K, psi, smoothstep(-3.0 * K, 3.0 * K, x));
    y = max(y, 0.05);
    for (int i = 0; i < 6; i++){
      float f = y + K * atan(y, x) - psi;
      float fp = 1.0 + K * x / (x * x + y * y);
      y -= f / max(fp, 0.15);
      y = max(y, 0.02);
    }
    return y;
  }
  void main(){
    float span = uX1 - uX0;
    float x = uX0 + mod(aP.y * span + uTime * (2.2 + 1.4 * aP.w), span);
    float xh = x;
    x -= aEnd * uLen * (0.7 + 0.6 * aP.w);
    float psi = 3.14159265 * K + aP.x;
    float r = solveY(x, psi);
    vec3 p = vec3(x, r * cos(aP.z), r * sin(aP.z));
    // fade in from the Sun, out at the far edge; brighter where the flow bends
    float u = (xh - uX0) / span;
    vA = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.85, 1.0, u)) * (1.0 - aEnd * 0.85);
    vA *= 0.6 + 0.8 * exp(-pow((x + K * 1.3) / (K * 1.4), 2.0)) * exp(-aP.x / 9.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    // keep the band where the chapter's line sits quiet
    vA *= 1.0 - 0.8 * smoothstep(0.15, 0.5, gl_Position.y / gl_Position.w);
  }`;

const funnelVert = /* glsl */ `
  attribute vec3 aB0, aB1, aB2, aB3;
  attribute vec2 aPh;      // phase, speed
  attribute float aEnd;
  uniform float uTime;
  varying float vA;
  vec3 bez(float s){ float t = 1.0 - s; return t*t*t*aB0 + 3.0*t*t*s*aB1 + 3.0*t*s*s*aB2 + s*s*s*aB3; }
  void main(){
    float s = fract(aPh.x + uTime * 0.05 * aPh.y);
    float st = clamp(s - aEnd * 0.035, 0.0, 1.0);
    vA = smoothstep(0.0, 0.1, s) * (1.0 - smoothstep(0.9, 1.0, s)) * (1.0 - aEnd * 0.8);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(bez(st), 1.0);
  }`;

const lineFrag = /* glsl */ `
  precision highp float;
  uniform vec3 uColor; uniform float uAmt;
  varying float vA;
  void main(){ gl_FragColor = vec4(uColor * vA * uAmt, 0.0); }`;

const fieldVert = /* glsl */ `
  attribute float aS;
  varying float vA;
  void main(){
    vA = smoothstep(0.0, 0.06, aS) * (1.0 - smoothstep(0.88, 1.0, aS)) * 0.8 + 0.2;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

function additive(uniforms, vertexShader) {
  return new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader: lineFrag,
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false,
  });
}

function dipoleLine(L, side, out, s) {
  // side -1 day, +1 night; returns points in the x-y plane
  const th0 = Math.asin(Math.min(1, Math.sqrt(1 / L)));
  const n = 72;
  for (let i = 0; i <= n; i++) {
    const th = th0 + ((Math.PI - 2 * th0) * i) / n;
    const r = L * Math.sin(th) ** 2;
    let x = r * Math.sin(th) * side;
    const y = r * Math.cos(th);
    const eq = Math.sin(th) ** 6;
    // day side pressed toward a ~10 R_E standoff, night side drawn out into the tail
    if (side < 0) x *= 1 - 0.4 * Math.min(1, Math.max(0, (L - 2.4) / 6)) * eq;
    else x *= 1 + 0.075 * L * L * Math.pow(Math.sin(th), 4);
    out.push(x, y);
    s.push(i / n);
  }
}

function openLine(th0, side, yEnd, out, s) {
  // From the polar cap up and back into the tail (quadratic Bezier).
  const p0 = [Math.sin(th0) * -0.4, Math.cos(th0) * side];
  const p1 = [-1.5, 7.5 * side];
  const p2 = [62, yEnd * side];
  const n = 60;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
    out.push(a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]);
    s.push(t);
  }
}

export function createWind(ctx) {
  const rnd = mulberry32(7);
  const group = new THREE.Group();
  const count = Math.round((ctx.brief.scene?.wind?.streaks || 6000) * ctx.device.scale);
  const color = new THREE.Color(ctx.brief.scene?.wind?.color || '#cfe0ff');

  // --- streaks
  const aP = new Float32Array(count * 2 * 4);
  const aEnd = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const near = rnd() < 0.55;
    const off = near ? 0.25 + Math.pow(rnd(), 1.6) * 14 : 4 + rnd() * 46;
    let az = (rnd() * 2 - 1) * 0.38;
    if (rnd() < 0.5) az += Math.PI;
    const ph = rnd(), sp = rnd();
    for (let e = 0; e < 2; e++) {
      aP.set([off, ph, az, sp], (i * 2 + e) * 4);
      aEnd[i * 2 + e] = e;
    }
  }
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('aP', new THREE.BufferAttribute(aP, 4));
  sGeo.setAttribute('aEnd', new THREE.BufferAttribute(aEnd, 1));
  sGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 2 * 3), 3));
  const streakU = {
    uTime: { value: 0 }, uX0: { value: -70 }, uX1: { value: 60 }, uLen: { value: 3.2 },
    uColor: { value: color.clone() }, uAmt: { value: 0 },
  };
  const streaks = new THREE.LineSegments(sGeo, additive(streakU, streakVert));
  streaks.frustumCulled = false;
  streaks.renderOrder = 7;
  group.add(streaks);

  // --- funnel particles into the cusps
  const fn = Math.max(40, Math.round(180 * ctx.device.scale));
  const B = [new Float32Array(fn * 2 * 3), new Float32Array(fn * 2 * 3), new Float32Array(fn * 2 * 3), new Float32Array(fn * 2 * 3)];
  const aPh = new Float32Array(fn * 2 * 2);
  const fEnd = new Float32Array(fn * 2);
  for (let i = 0; i < fn; i++) {
    const side = i % 2 ? 1 : -1;
    const az = (rnd() * 2 - 1) * 0.5 + (side < 0 ? Math.PI : 0);
    const lift = 2 + rnd() * 5;
    const th = 0.18 + rnd() * 0.12;
    const pts = [
      [-62, lift, 0], [-16, lift + 3 + rnd() * 3, 0], [-5.5 + rnd(), 8 + rnd() * 2, 0], [-Math.sin(th) * 1.02, Math.cos(th) * 1.02, 0],
    ];
    const ph = rnd(), sp = 0.7 + rnd() * 0.6;
    for (let e = 0; e < 2; e++) {
      const v = i * 2 + e;
      pts.forEach((p, k) => {
        const y = p[1], x = p[0];
        B[k].set([x, y * Math.cos(az), y * Math.sin(az)], v * 3);
      });
      aPh.set([ph, sp], v * 2);
      fEnd[v] = e;
    }
  }
  const fGeo = new THREE.BufferGeometry();
  ['aB0', 'aB1', 'aB2', 'aB3'].forEach((n, k) => fGeo.setAttribute(n, new THREE.BufferAttribute(B[k], 3)));
  fGeo.setAttribute('aPh', new THREE.BufferAttribute(aPh, 2));
  fGeo.setAttribute('aEnd', new THREE.BufferAttribute(fEnd, 1));
  fGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fn * 2 * 3), 3));
  const funnelU = { uTime: streakU.uTime, uColor: { value: new THREE.Color('#bfffd6') }, uAmt: { value: 0 } };
  const funnel = new THREE.LineSegments(fGeo, additive(funnelU, funnelVert));
  funnel.frustumCulled = false;
  funnel.renderOrder = 7;
  group.add(funnel);

  // --- field lines (static), a few meridians round the Sun–Earth axis
  const pos = [];
  const sArr = [];
  const meridians = [0, 0.7, -0.7];
  for (const az of meridians) {
    const ca = Math.cos(az), sa = Math.sin(az);
    const lines = [];
    for (const L of [2.4, 3.4, 4.8, 6.6, 8.6]) {
      lines.push((o, s) => dipoleLine(L, -1, o, s), (o, s) => dipoleLine(L, 1, o, s));
    }
    for (const th of [0.16, 0.24]) {
      lines.push((o, s) => openLine(th, 1, 11 + th * 20, o, s), (o, s) => openLine(th, -1, 11 + th * 20, o, s));
    }
    for (const make of lines) {
      const xy = [];
      const s = [];
      make(xy, s);
      for (let i = 0; i < s.length - 1; i++) {
        for (const j of [i, i + 1]) {
          const x = xy[j * 2], y = xy[j * 2 + 1];
          pos.push(x, y * ca, y * sa);
          sArr.push(s[j]);
        }
      }
    }
  }
  // the magnetopause: the half-body's dividing streamline, a faint shell
  for (const az of [0, Math.PI, 0.6, Math.PI - 0.6, -0.6, Math.PI + 0.6]) {
    const ca = Math.cos(az), sa = Math.sin(az);
    let prevX = 0, prevY = 0, prevS = 0;
    const n = 90;
    for (let i = 0; i <= n; i++) {
      const x = -K + 0.001 + (i / n) ** 1.6 * 70;
      let y = Math.max(0.3, Math.PI * K - K * Math.atan2(1, x) * 0 - K);
      for (let it = 0; it < 30; it++) {
        const f = y + K * Math.atan2(y, x) - Math.PI * K;
        const fp = 1 + (K * x) / (x * x + y * y);
        y = Math.max(0.01, y - f / Math.max(fp, 0.2));
      }
      const sv = i / n;
      if (i) {
        pos.push(prevX, prevY * ca, prevY * sa, x, y * ca, y * sa);
        sArr.push(prevS * 0.9 + 0.05, sv * 0.9 + 0.05);
      }
      prevX = x; prevY = y; prevS = sv;
    }
  }
  const lGeo = new THREE.BufferGeometry();
  lGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  lGeo.setAttribute('aS', new THREE.BufferAttribute(new Float32Array(sArr), 1));
  const fieldU = { uColor: { value: new THREE.Color('#a9c4ff') }, uAmt: { value: 0 } };
  const field = new THREE.LineSegments(lGeo, additive(fieldU, fieldVert));
  field.frustumCulled = false;
  field.renderOrder = 7;
  group.add(field);

  return {
    group, streaks, funnel, field, streakU, funnelU, fieldU, count,
    setCount(n) { sGeo.setDrawRange(0, Math.max(2, Math.min(count, n)) * 2); },
    dispose() {
      [sGeo, fGeo, lGeo].forEach((g) => g.dispose());
      [streaks, funnel, field].forEach((m) => m.material.dispose());
    },
  };
}
