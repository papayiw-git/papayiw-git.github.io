import * as THREE from 'three';
import { damp, clamp, smoothstep } from '../core/math.js';
import { createPost } from '../core/post.js';
import { createSun } from './sun.js';
import { createEarth } from './earth.js';
import { createWind } from './wind.js';
import { createPlanets, createStars, createBurst, createFilterRing, createOrbits, bakeSunEnvironment } from './props.js';
import { Shots, K, newPose, blend, skyBasis, tangentFrame, GROUP, FOCUS } from './shots.js';

// ทางออกของแสง (The Way Out). The page follows sunlight out of the real Sun:
// a white disc in black space, its limb with the Earth at true relative size
// beside it, a dive into the glare that turns into the reading paper, a rise
// out of the paper onto boiling granulation, a sunspot near the limb, a black
// disc that slides over the Sun to show the corona, the wind reaching the
// Earth's field and the aurora on the night side, the safe view through a
// filter, the red giant and the nebula, and the sunrise over the Earth's limb
// seen from orbit.
//
// The reader holds a solar filter: press and hold and the exposure drops
// about three stops, the glare collapses and what the brightness hid shows
// (at the sunspot the filter masks the surface so the umbra's own warm light
// shows; at the wind it dims the Sun so the invisible streaks and field
// lines brighten).
//
// Actors: sun.js (ray-traced photosphere, chromosphere, prominences, corona,
// occulter, giant, nebula), earth.js (baked surface and clouds, ray-traced
// planet and air, auroral curtains), wind.js (solar-wind streaks, cusp
// funnels, field lines), props.js (Mercury and Venus, stars, the sunrise
// starburst, the printed filter rim, the environment bake), shots.js (every
// chapter's pose from the brief's frame positions, and the blends between
// them).

const PAPER = new Set([2, 6, 10]);
const WIN = [0.22, 0.18]; // crossing window before / after a chapter boundary
const WIN01 = [0.03, 0.3]; // hero -> limb: wait for the contents list to leave
const LAST = 11;
// What holding does in each chapter.
const HOLD = ['disc', 'disc', 'none', 'disc', 'spot', 'none', 'none', 'vis', 'disc', 'disc', 'none', 'disc'];

export default class Scene {
  constructor(ctx) {
    this.ctx = ctx;
    this.brief = ctx.brief || {};
    this.words = this.brief.scene?.tags || {};
    this.hints = this.brief.scene?.hints || {};
    const fov = this.brief.look?.camera?.fov ?? 30;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#000000');
    this.camera = new THREE.PerspectiveCamera(fov, ctx.size.aspect, 0.001, 5000);
    this.shots = new Shots(fov);
    this.shots.setAspect(ctx.size.aspect);

    this.cur = newPose();
    this.tgt = newPose();
    this.A = newPose();
    this.B = newPose();
    this.started = false;
    this.paperSide = { 2: -1, 6: -1, 10: -1 };
    this.filt = 0;
    this.arrive = 1;
    this.clock = 0;
    this.boil = 0;
    this.time = 0;
    this.glare = -1;

    // Scratch (no allocation in update)
    this._C = new THREE.Vector3();
    this._E = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._e1 = new THREE.Vector3();
    this._e2 = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._m4 = new THREE.Matrix4();
    this._ndc = new THREE.Vector2();
    this._ray = new THREE.Raycaster();
    this._hit = new THREE.Vector3();
    this.sunSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -6), 1);
    this.earthSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -50), 1);
    this.planetSphere = new THREE.Sphere();
    this.tagAnchor = new THREE.Vector3();
    this.hovered = null;
    this.subjectBox = new THREE.Box3(new THREE.Vector3(-1, -1, -10), new THREE.Vector3(1, 1, -10));
    ctx.layout.subject(this.subjectBox);
    this.atmos = document.querySelector('.ox-atmos');
    // world chapters' text columns (faded only while their frame is white)
    this.cols = (ctx.sections || []).map((sec, k) => (PAPER.has(k) ? null : sec.querySelector('.ox-chapter__inner')));
    this.colOp = new Float32Array(this.cols.length);
    this.colPrev = new Float32Array(this.cols.length).fill(1);
    this.twA = 0; this.twB = 0; this.twW = -1;
    const pc = new THREE.Color(this.brief.scene?.glare_to_paper?.color || this.brief.palette?.paper || '#f2f0ea');
    this.paperRGB = `${Math.round(pc.r * 255)},${Math.round(pc.g * 255)},${Math.round(pc.b * 255)}`;
  }

  async load(progress) {
    const ctx = this.ctx;
    const post = this.brief.look?.post || {};
    this.post = createPost(ctx, this.scene, this.camera, {
      bloom: { strength: post.bloom?.strength ?? 0.35, radius: 0.32, threshold: post.bloom?.threshold ?? 0.92 },
      grain: post.grain ?? 0.035, vignette: post.vignette ?? 0.22, grade: { warmth: post.grade?.warmth ?? 0 },
    });
    progress(0.1);

    // Light: the black sky plus the Sun's emissive disc, baked once.
    this.envRT = bakeSunEnvironment(ctx);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.5;
    progress(0.2);
    await ctx.yieldTask();

    this.sun = createSun(ctx);
    this.scene.add(this.sun.mesh);
    const su = this.sun.uniforms;
    su.uProjInv.value = this.camera.projectionMatrixInverse;
    su.uProj.value = this.camera.projectionMatrix;
    su.uT0.value.copy(FOCUS);
    tangentFrame(FOCUS, su.uT1.value, su.uT2.value);
    su.uG0.value.copy(GROUP);
    tangentFrame(GROUP, su.uGE.value, su.uGN.value);
    progress(0.35);
    await ctx.yieldTask();

    this.earth = createEarth(ctx);
    this.scene.add(this.earth.mesh, this.earth.frame);
    this.earth.uniforms.uProjInv.value = this.camera.projectionMatrixInverse;
    this.earth.uniforms.uProj.value = this.camera.projectionMatrix;
    progress(0.6);
    await ctx.yieldTask();

    this.wind = createWind(ctx);
    this.scene.add(this.wind.group);
    this.planets = createPlanets(ctx);
    this.scene.add(this.planets.group);
    this.orbits = createOrbits();
    this.scene.add(this.orbits.group);
    this.stars = createStars(ctx);
    this.scene.add(this.stars.points);
    this.burst = createBurst();
    this.scene.add(this.burst.mesh);
    this.ring = createFilterRing(ctx, 'แผ่นกรองแสงดวงอาทิตย์ · ISO 12312-2');
    this.scene.add(this.ring.mesh);
    progress(0.85);
    await ctx.yieldTask();

    this._offQuality = ctx.bus.on('quality', () => this.wind.setCount(Math.round(this.wind.count * 0.6)));
    this._offChapter = ctx.bus.on('chapter', () => (this.hovered = null));
    this.measureText();
    this.ready = true;
    progress(1);
  }

  onReady() {
    this.measureText();
    // Interlude lines break at their phrase boundary, never mid-clause: each
    // space-separated phrase becomes an inline block (the text is unchanged).
    for (const p of document.querySelectorAll('.ox-chapter--interlude .ox-display')) {
      if (p.dataset.phrased || p.children.length) continue;
      const parts = p.textContent.split(' ');
      if (parts.length < 2) continue;
      p.textContent = '';
      parts.forEach((t, k) => {
        if (k) p.append(' ');
        const span = document.createElement('span');
        span.className = 'ox-phrase';
        span.textContent = t;
        p.append(span);
      });
      p.dataset.phrased = '1';
    }
    if (this.ctx.motion.reduced) this.arrive = 0;
  }

  measureText() {
    const H = innerHeight || 1;
    (this.ctx.sections || []).forEach((sec, k) => {
      const h = sec.offsetHeight || H;
      this.shots.restU[k] = Math.min(1, (0.5 * H) / h);
      this.shots.hH[k] = h / H;
    });
    const sec = this.ctx.sections?.[9];
    const inner = sec?.querySelector('.ox-chapter__inner');
    if (inner) {
      const r = inner.getBoundingClientRect();
      if (r.width) this.shots.textRight[9] = r.right / innerWidth;
    }
  }

  resize(size) {
    this.camera.aspect = size.aspect;
    this.camera.updateProjectionMatrix();
    this.shots.setAspect(size.aspect);
    this.post?.resize(size);
    if (this.stars) this.stars.uniforms.uDpr.value = size.dpr;
    this.measureText();
  }

  // ---------------------------------------------------------------- story -> pose
  composeStory(s, out, reduced) {
    const sh = this.shots;
    const i = Math.min(LAST, Math.floor(s));
    let u = s - i;
    this.twW = -1;
    if (PAPER.has(i)) {
      if (this.ctx.layout.paused) this.paperSide[i] = u < 0.5 ? -1 : 1;
      const side = this.paperSide[i];
      return side < 0 ? sh.compose(i - 1, 1, out) : sh.compose(Math.min(LAST, i + 1), 0, out);
    }
    // Reduced motion: scroll-driven beats become plateaus (cuts), not glides.
    if (reduced) {
      if (i === 1) u = u < 0.9 ? 0.5 : 1;
      else if (i === 3) u = Math.max(u, 0.5);
      else if (i === 5) u = u < 0.85 ? 0.5 : 1;
      else if (i === 7) u = u < 0.5 ? 0.2 : 0.9;
      else if (i === 9) u = u < 0.4 ? 0.28 : 0.7;
    }
    // Crossing windows (story units before / after the boundary). The hero
    // turns only once its contents list has scrolled away.
    const [b0, b1] = i === 0 || i === 1 ? WIN01 : WIN;
    if (u < b1 && i > 0 && !PAPER.has(i - 1) && !reduced) {
      const w = smoothstep(-b0, b1, u);
      this.twA = i - 1; this.twB = i; this.twW = w;
      sh.compose(i - 1, 1, this.A);
      sh.compose(i, u, this.B);
      return blend(out, this.A, this.B, w);
    }
    if (u > 1 - (i === 0 ? WIN01[0] : WIN[0]) && i < LAST && !PAPER.has(i + 1) && !reduced) {
      const [c0, c1] = i === 0 ? WIN01 : WIN;
      const w = smoothstep(1 - c0, 1 + c1, u);
      this.twA = i; this.twB = i + 1; this.twW = w;
      sh.compose(i, u, this.A);
      sh.compose(i + 1, 0, this.B);
      return blend(out, this.A, this.B, w);
    }
    return sh.compose(i, u, out);
  }

  // A faded column needs no quiet zone (it would be a grey box on a white
  // frame): drop its rect from this frame's list before the finish renders.
  dropQuiet(op) {
    const L = this.ctx.layout;
    const st = L.stage;
    if (!L.quietCount || !st.w) return;
    for (let k = 0; k < this.cols.length; k++) {
      const el = this.cols[k];
      if (!el || op[k] > 0.6) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= innerHeight) continue;
      const x0 = (Math.max(0, r.left) - st.x) / st.w;
      const x1 = (Math.min(innerWidth, r.right) - st.x) / st.w;
      const q = L.quietRects;
      for (let j = 0; j < L.quietCount; j++) {
        if (Math.abs(q[j * 4] - x0) < 0.004 && Math.abs(q[j * 4 + 2] - x1) < 0.004) {
          for (let m = j; m < L.quietCount - 1; m++) for (let c = 0; c < 4; c++) q[m * 4 + c] = q[(m + 1) * 4 + c];
          L.quietCount--;
          j--;
        }
      }
    }
  }

  // Light ink must never sit on a white frame: a text column leaves before
  // its frame turns bright and the next one waits until the frame settles.
  updateColumns(s, reduced) {
    const op = this.colOp;
    op.fill(1);
    const i = Math.min(LAST, Math.floor(s));
    const u = s - i;
    if (this.twW >= 0) {
      op[this.twA] = Math.min(op[this.twA], 1 - smoothstep(0.0, 0.35, this.twW));
      op[this.twB] = Math.min(op[this.twB], smoothstep(0.65, 1.0, this.twW));
    }
    // outside a crossing, the neighbours' columns stay out of the current frame
    if (!(this.twW >= 0 && this.twB === i + 1) && i < LAST && this.cols[i + 1]) op[i + 1] = 0;
    if (!(this.twW >= 0 && this.twA === i - 1) && i > 0 && this.cols[i - 1]) op[i - 1] = 0;
    const g = this.overlayG || 0;
    if (i === 1) op[1] = Math.min(op[1], 1 - smoothstep(0.0, 0.3, smoothstep(0.66, 1.0, u)));
    if (i === 2) op[1] = 0;
    if (i === 3) op[3] = Math.min(op[3], smoothstep(0.4, 0.7, smoothstep(0.0, 0.3, u))) * (1 - g);
    if (i === 2) op[3] = 0;
    if (i === 5) op[5] = Math.min(op[5], 1 - smoothstep(0.5, 0.64, u));
    if (i === 7) op[7] = Math.min(op[7], smoothstep(0.05, 0.11, u)) * (1 - g);
    if (i === 6) op[7] = 0;
    if (reduced) for (let k = 0; k < op.length; k++) op[k] = op[k] > 0.5 ? 1 : 0;
    if (this.remeasure) {
      this.remeasure = false;
      this.ctx.layout.measure();
    }
    this.dropQuiet(op);
    for (let k = 0; k < this.cols.length; k++) {
      const el = this.cols[k];
      if (!el) continue;
      const v = Math.round(op[k] * 100) / 100;
      if (v !== this.colPrev[k]) {
        if (v > 0.6 && this.colPrev[k] <= 0.6) this.remeasure = true; // its quiet zone comes back
        this.colPrev[k] = v;
        if (v >= 1) el.style.removeProperty('opacity');
        else el.style.opacity = String(v);
      }
    }
  }

  update({ time, dt, scroll, pointer, reduced }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const s = clamp(scroll.story, 0, LAST + 0.999);
    const chapter = Math.min(LAST, scroll.chapter);
    this.composeStory(s, this.tgt, reduced);
    if (!this.started || reduced) {
      this.cur.set(this.tgt);
      this.started = true;
    } else blend(this.cur, this.cur, this.tgt, 1 - Math.exp(-7 * dt));
    const P = this.cur;

    // clocks: everything stops under reduced motion
    if (!reduced) {
      this.clock += dt;
      this.boil += dt * P[K.BOIL];
    }

    // the filter in the reader's hand
    const kind = HOLD[chapter];
    const want = pointer.down && kind !== 'none' ? 1 : 0;
    this.filt = reduced ? want : damp(this.filt, want, want > this.filt ? 5.5 : this.brief.scene?.filter?.out_damping ?? 2.2, dt);
    const fDisc = kind === 'disc' ? this.filt : 0;
    const fSpot = kind === 'spot' ? this.filt : 0;
    const fVis = kind === 'vis' ? this.filt : 0;
    this.arrive = reduced ? 0 : damp(this.arrive, 0, 1.15, dt);
    const arr = this.arrive;

    // ---------- the Sun
    const su = this.sun.uniforms;
    const C = this._C.set(P[K.CDX], P[K.CDY], P[K.CDZ]).normalize().multiplyScalar(Math.exp(P[K.CLOG]));
    const R = P[K.SR];
    su.uC.value.copy(C);
    su.uR.value = R;
    this.sunSphere.center.copy(C);
    this.sunSphere.radius = R;
    this._q.set(P[K.QX], P[K.QY], P[K.QZ], P[K.QW]).normalize();
    this._m4.makeRotationFromQuaternion(this._q);
    su.uRot.value.setFromMatrix4(this._m4).transpose();
    skyBasis(C, su.uE1.value, su.uE2.value);
    const ev = P[K.SEXP] + arr * 2.4 - 3 * fDisc + 1.5 * fSpot - 2.6 * fVis;
    su.uExposure.value = Math.pow(2, ev);
    su.uGlare.value = P[K.GLARE] * (1 + 3 * arr) * (1 - 0.88 * fDisc) * (1 - 0.92 * fSpot);
    su.uCorona.value = P[K.CORONA];
    su.uSpic.value = P[K.SPIC];
    su.uPromAmt.value = P[K.PROM];
    for (let k = 0; k < 4; k++) {
      const b = K.P0 + k * 4;
      su.uProm.value[k].set(P[b], P[b + 1], P[b + 2], P[b + 3]);
    }
    su.uOcc.value.set(P[K.OCCX], P[K.OCCY], 1.005, P[K.OCC] > 0.5 ? 1 : 0);
    su.uGiant.value = P[K.GIANT];
    su.uNebula.value = P[K.NEB];
    su.uNebScale.value = P[K.NEBS];
    su.uDisc.value = P[K.DISC];
    su.uFlood.value = reduced ? 0 : P[K.FLOOD];
    su.uSpotMask.value = fSpot;
    su.uFac.value = P[K.FAC];
    su.uTint.value.setRGB(P[K.TR], P[K.TG], P[K.TB]);
    su.uTime.value = this.clock;
    su.uBoil.value = this.boil;

    // ---------- the Earth
    const eu = this.earth.uniforms;
    const ER = Math.exp(P[K.ELOG]);
    const E = this._E.set(P[K.EX], P[K.EY], P[K.EZ]);
    eu.uVis.value = P[K.EVIS];
    eu.uEC.value.copy(E);
    eu.uER.value = ER;
    this.earthSphere.center.copy(E);
    this.earthSphere.radius = ER;
    this._q.set(P[K.EQX], P[K.EQY], P[K.EQZ], P[K.EQW]).normalize();
    this._m4.makeRotationFromQuaternion(this._q);
    eu.uERot.value.setFromMatrix4(this._m4).transpose();
    this.earth.frame.position.copy(E);
    this.earth.frame.scale.setScalar(ER);
    this.earth.frame.quaternion.copy(this._q);
    this.earth.frame.visible = P[K.AUR] > 0.002 && P[K.EVIS] > 0.01;
    this._m4.makeRotationY(this.clock * 0.004);
    eu.uCloudRot.value.setFromMatrix4(this._m4);
    eu.uL.value.set(P[K.ELX], P[K.ELY], P[K.ELZ]);
    const eexp = Math.pow(2, P[K.EEXP] - 3 * fDisc);
    eu.uExposure.value = eexp;
    eu.uAtmo.value = P[K.ATMO];
    eu.uAurora.value = P[K.AUR];
    eu.uAirglow.value = P[K.AIRG];
    eu.uHaze.value = P[K.HAZE];
    eu.uTime.value = this.clock;
    const au = this.earth.auroraUniforms;
    au.uAmt.value = P[K.AUR] * P[K.EVIS];
    au.uExposure.value = eexp * 0.7;
    au.uTime.value = this.clock;

    // ---------- wind and field (Earth radii, x away from the Sun)
    const wv = P[K.WIND];
    this.wind.group.visible = wv > 0.003;
    this.wind.group.position.copy(E);
    this.wind.group.scale.setScalar(ER);
    this.wind.streakU.uTime.value = this.clock;
    this.wind.streakU.uX0.value = P[K.WX0];
    this.wind.streakU.uX1.value = P[K.WX1];
    this.wind.streakU.uAmt.value = wv * (0.07 + 0.1 * fVis);
    this.wind.funnelU.uAmt.value = P[K.FUNNEL] * (0.25 + 0.45 * fVis);
    this.wind.fieldU.uAmt.value = P[K.FIELD] * (0.06 + 0.2 * fVis);

    // ---------- stars, planets, starburst, filter rim
    this.stars.uniforms.uAmt.value = P[K.STARS];
    this.stars.points.visible = P[K.STARS] > 0.003;
    this.placePlanets(P, C);
    const bu = this.burst.uniforms;
    bu.uAmt.value = P[K.BURST] * (1 - 0.85 * fDisc) * (1 + arr);
    this.burst.mesh.visible = bu.uAmt.value > 0.003;
    if (this.burst.mesh.visible) {
      this._v.copy(C).normalize().multiplyScalar(2);
      this.burst.mesh.position.copy(this._v);
      const z = -this._v.z;
      this.burst.mesh.scale.setScalar(0.62 * 2 * this.shots.tanH * z);
    }
    const ru = this.ring.uniforms;
    ru.uAmt.value = P[K.RING];
    this.ring.mesh.visible = ru.uAmt.value > 0.003;
    if (this.ring.mesh.visible) {
      this.ring.mesh.position.copy(C).addScaledVector(this._v.copy(C).normalize(), -R * 1.02);
      const k = this.ring.mesh.position.length() / C.length();
      this.ring.mesh.scale.setScalar(2.72 * R * k);
    }

    // ---------- camera: lens shift (+ a breath of parallax)
    const par = reduced ? 0 : 1;
    const e = this.camera.projectionMatrix.elements;
    e[8] = P[K.SX] + pointer.sx * 0.006 * par;
    e[9] = P[K.SY] + pointer.sy * 0.004 * par;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();

    // ---------- camera finish
    if (this.post.bloom) this.post.bloom.strength = 0.4 * P[K.BLOOM] * (1 + 2 * arr) * (1 - 0.55 * fDisc);

    // ---------- subject for the framing probe
    this.placeSubject(P);

    // ---------- tags
    this.updateTags(P, pointer, chapter, C, R, E, ER, s);

    // ---------- the glare that becomes the paper
    this.updateGlare(reduced, s);
    this.updateColumns(s, reduced);
    this.time = time;
  }

  // Mercury and Venus as lit points on their orbits, at true ratio to the
  // Sun (83 and 155 solar radii); the giant's limb swallows them in turn.
  placePlanets(P, C) {
    const pv = P[K.PLANETS];
    const ov = P[K.ORB];
    const g = this.planets.group;
    g.visible = pv > 0.01;
    this.orbits.group.visible = ov > 0.01;
    if (!g.visible && !this.orbits.group.visible) return;
    const sh = this.shots;
    const depth = -C.z;
    const k = 2 * sh.tanH * depth; // frame heights -> view units at the Sun's depth
    const vr = P[K.VR] * k;
    const mr = vr * (83 / 155);
    const tilt = 0.36;
    this.orbits.uniforms.uAmt.value = ov;
    const ring = (l, r) => {
      l.position.copy(C);
      l.rotation.set(tilt, 0, 0.12);
      l.scale.setScalar(r);
    };
    ring(this.orbits.mercury, mr);
    ring(this.orbits.venus, vr);
    const put = (mesh, r, ang, size) => {
      this._v.set(Math.cos(ang) * r, Math.sin(ang) * r, 0).applyEuler(this.orbits.venus.rotation);
      mesh.position.copy(C).add(this._v);
      mesh.scale.setScalar(size * k);
    };
    put(this.planets.mercury, mr, 3.55, 0.0032);
    put(this.planets.venus, vr, 2.75, 0.0042);
    const L = this.planets.light;
    L.position.copy(C);
    L.target.position.copy(this.planets.venus.position);
    L.intensity = 3.2 * pv;
  }

  placeSubject(P) {
    const sh = this.shots;
    const b = this.subjectBox;
    sh.unproject(P, P[K.SUBX0], P[K.SUBY1], 10, b.min);
    sh.unproject(P, P[K.SUBX1], P[K.SUBY0], 10, b.max);
    b.min.z = b.max.z = -10;
  }

  // Name what the reader points at (tap on touch), beside the thing itself.
  updateTags(P, pointer, chapter, C, R, E, ER, s) {
    const tags = this.ctx.tags;
    const w = this.words;
    let text = null;
    let kind = 'target';
    let avoid = null;
    const A = this.tagAnchor;
    if (pointer.inside && !PAPER.has(chapter)) {
      this._ndc.set(pointer.x, pointer.y);
      this._ray.setFromCamera(this._ndc, this.camera);
      const ray = this._ray.ray;
      const hitSun = P[K.DISC] > 0.5 && ray.intersectSphere(this.sunSphere, this._hit);
      skyBasis(C, this._e1, this._e2);
      const d = ray.direction;
      const tca = Math.max(0, d.dot(C));
      this._v.copy(d).multiplyScalar(tca).sub(C);
      const rho = this._v.length() / R;
      const theta = Math.atan2(this._v.dot(this._e2), this._v.dot(this._e1));
      const nearEarth = P[K.EVIS] > 0.5 ? ray.distanceToPoint(E) : Infinity;
      const pxWorld = (z) => (2 * this.shots.tanH * z) / Math.max(1, this.ctx.size.height);
      const limbAnchor = (sx, sy, k) => A.copy(C).addScaledVector(this._e1, sx * R * k).addScaledVector(this._e2, sy * R * k);
      const promAt = () => {
        if (P[K.PROM] < 0.3) return false;
        for (let k = 0; k < 4; k++) {
          const b = K.P0 + k * 4;
          if (P[b + 3] < 0.4) continue;
          const dth = Math.atan2(Math.sin(theta - P[b]), Math.cos(theta - P[b])) * rho;
          if (Math.abs(dth) < P[b + 1] * 1.3 && rho > 1 && rho - 1 < P[b + 2] * 1.4) {
            A.copy(C).addScaledVector(this._e1, Math.cos(P[b]) * R * (1 + P[b + 2] * 1.6)).addScaledVector(this._e2, Math.sin(P[b]) * R * (1 + P[b + 2] * 1.6));
            return true;
          }
        }
        return false;
      };
      switch (chapter) {
        case 0: case 8:
          if (hitSun) {
            this._v2.copy(this._hit).sub(C).normalize();
            const local = this._v2.applyMatrix3(this.sun.uniforms.uRot.value);
            if (local.dot(GROUP) > Math.cos(0.1)) {
              text = w.sunspot;
              this.groupAnchor(C, R);
            } else if (chapter === 0) {
              text = this.hints.hold_filter;
              kind = 'hint';
              limbAnchor(-0.62, 0.86, 1.06);
            } else {
              text = w.photosphere;
              limbAnchor(0.62, 0.86, 1.06);
            }
            avoid = this.sunSphere;
          }
          break;
        case 1:
          if (nearEarth < Math.max(ER * 3, pxWorld(-E.z) * 22)) {
            text = w.earth;
            A.copy(E).addScaledVector(this._e1, ER * 2.2);
            avoid = this.earthSphere;
          } else if (promAt()) text = w.prominence;
          break;
        case 3:
          if (promAt()) text = w.prominence;
          else if (hitSun) {
            text = w.granule;
            this._v2.copy(this._hit).sub(C).normalize();
            A.copy(this._hit).addScaledVector(this._v2, 0.0016 * R);
          }
          break;
        case 4:
          if (hitSun) {
            this._v2.copy(this._hit).sub(C).normalize();
            const local = this._v2.applyMatrix3(this.sun.uniforms.uRot.value);
            const onSpot = local.dot(GROUP) > Math.cos(0.075);
            text = onSpot ? w.sunspot : this.hints.hold_spot;
            kind = onSpot ? 'target' : 'hint';
            this.groupAnchor(C, R);
          }
          break;
        case 5:
          if (promAt()) text = w.prominence;
          else if (rho > 1.04 && rho < 2.8) {
            text = w.corona;
            limbAnchor(Math.cos(theta), Math.sin(theta), 2.0);
          }
          break;
        case 7: {
          const close = P[K.AUR] > 0.8;
          if (!close && nearEarth < Math.max(ER * 2.2, pxWorld(-E.z) * 18)) {
            text = w.earth;
            A.copy(E).addScaledVector(this._e2, ER * 2.4);
            avoid = this.earthSphere;
          } else if (!close && P[K.WIND] > 0.5) {
            // within the magnetosphere's bubble -> the field, outside -> the wind
            const frameDist = nearEarth / ER;
            if (frameDist < 13) {
              text = w.field;
              A.copy(E).addScaledVector(this._e2, ER * 9);
            } else if (pointer.x < 0.6) {
              text = w.wind;
              A.copy(E).addScaledVector(this._e1, -ER * 18).addScaledVector(this._e2, ER * 6);
            }
          } else if (close && ray.intersectSphere(this.earthSphere, this._hit)) {
            this._v2.copy(this._hit).sub(E).normalize();
            const local = this._v2.applyMatrix3(this.earth.uniforms.uERot.value);
            const colat = Math.acos(clamp(local.y, -1, 1));
            const onOval = Math.abs(colat - 0.39) < 0.12;
            text = onOval ? w.aurora : w.earth;
            A.copy(this._hit).addScaledVector(this._v2, ER * (onOval ? 0.09 : 0.02));
          }
          break;
        }
        case 9: {
          if (this.planets.group.visible) {
            for (let k = 0; k < 2; k++) {
              const mesh = k ? this.planets.venus : this.planets.mercury;
              const word = k ? w.venus : w.mercury;
              this.planetSphere.center.copy(mesh.position);
              this.planetSphere.radius = mesh.scale.x;
              if (ray.distanceToPoint(mesh.position) < Math.max(mesh.scale.x * 2.6, pxWorld(-mesh.position.z) * 16)) {
                text = word;
                A.copy(mesh.position).addScaledVector(this._e2, mesh.scale.x * 2.2);
                avoid = this.planetSphere;
              }
            }
          }
          if (!text && P[K.NEB] > 0.6) {
            const dd = ray.distanceToPoint(C);
            if (dd < pxWorld(-C.z) * 18) {
              text = w.white_dwarf;
              A.copy(C).addScaledVector(this._e2, pxWorld(-C.z) * 26);
            } else if (dd < P[K.NEBS] * 1.15) {
              text = w.nebula;
              A.copy(C).addScaledVector(this._e2, P[K.NEBS] * 1.08);
            }
          }
          break;
        }
        case 11:
          if (P[K.EVIS] > 0.5 && ray.intersectSphere(this.earthSphere, this._hit)) {
            text = w.earth;
            this._v2.copy(this._hit).sub(E).normalize();
            A.copy(this._hit).addScaledVector(this._v2, ER * 0.01);
          }
          break;
        default:
          break;
      }
    }
    if (text && text !== this.hovered) this.ctx.sound.cue('touch');
    this.hovered = text;
    tags.set(text || null, A, { kind, avoid });
  }

  groupAnchor(C, R) {
    // just above the group, outside its silhouette
    const m = (this._m3t ||= new THREE.Matrix3());
    m.copy(this.sun.uniforms.uRot.value).transpose();
    this._v2.copy(GROUP).applyMatrix3(m);
    this.tagAnchor.copy(C).addScaledVector(this._v2, R).addScaledVector(this._e2, R * 0.07);
  }

  // Paper chapters 2 and 6 arrive as the glare itself: the frame whitens to
  // exactly the paper colour as the paper's edge reaches it, and leaving the
  // paper the world comes up out of that white.
  updateGlare(reduced, s) {
    const el = this.atmos;
    if (!el) return;
    const H = innerHeight;
    let g = 0;
    let edge = 0;
    let below = true; // the paper lies below its edge (approach) or above it (leaving)
    for (const p of [2, 6]) {
      if (s < p - 1.2 || s > p + 1.8) continue;
      const r = this.ctx.sections[p]?.getBoundingClientRect();
      if (!r || r.bottom <= 0 || r.top >= H) continue;
      let gp, e, b;
      if (r.top > 0) {
        gp = reduced ? (r.top < H * 0.3 ? 1 : 0) : smoothstep(H * 0.95, H * 0.18, r.top);
        e = r.top; b = true;
      } else if (r.bottom < H) {
        gp = reduced ? (r.bottom > H * 0.7 ? 1 : 0) : smoothstep(H * 0.42, H * 1.0, r.bottom);
        e = r.bottom; b = false;
      } else { gp = 1; e = 0; b = true; }
      if (gp > g) { g = gp; edge = e; below = b; }
    }
    // The glare spreads out of the paper's edge: solid paper colour next to
    // it, fading into the world further away, widening as it builds.
    const key = Math.round(g * 400) + (g > 0 ? Math.round(edge) * 1000 + (below ? 1 : 2) * 1e9 : 0);
    this.overlayG = g;
    if (key === this.glare) return;
    this.glare = key;
    if (g <= 0.001) { el.style.removeProperty('background'); return; }
    const c = this.paperRGB;
    const span = H * (0.3 + 1.3 * g);
    const a = g.toFixed(3);
    const solid = `rgba(${c},${a})`;
    const clear = `rgba(${c},0)`;
    el.style.background = below
      ? `linear-gradient(to bottom, ${clear} ${Math.round(edge - span)}px, ${solid} ${Math.round(edge - span * 0.3)}px, ${solid} ${Math.round(edge)}px), var(--ox-atmos)`
      : `linear-gradient(to bottom, ${solid} ${Math.round(edge)}px, ${solid} ${Math.round(edge + span * 0.3)}px, ${clear} ${Math.round(edge + span)}px), var(--ox-atmos)`;
  }

  render() {
    this.post?.render(this.time);
  }

  dispose() {
    this._offQuality?.();
    this._offChapter?.();
    this.atmos?.style.removeProperty('background');
    this.cols?.forEach((el) => el?.style.removeProperty('opacity'));
    this.post?.dispose();
    this.envRT?.dispose();
    this.sun?.material.dispose();
    this.sun?.mesh.geometry.dispose();
    this.earth?.dispose();
    this.wind?.dispose();
    this.planets?.dispose();
    this.orbits?.dispose();
    this.stars?.dispose();
    this.burst?.dispose();
    this.ring?.dispose();
  }
}
