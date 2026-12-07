import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/math.js';

// Shots. The camera never moves: it sits at the origin looking down -Z, so
// world space is view space, and every chapter is a pose of the actors in
// front of it (where the Sun's centre is, how far, how it is turned, where
// the Earth is), solved from the brief's frame positions (fractions of the
// frame) for the current aspect, desktop and phone blended by aspect.
// A pose is a flat Float32Array; neighbouring chapters blend key by key, so
// a change of scale (whole disc -> limb, surface -> sunspot, wide -> night
// side) is a continuous move, never a cut. Rotations of the Sun are chosen
// so the spot group or the granulation focus lands where the brief puts it.

let n = 0;
export const K = {
  SX: n++, SY: n++, CDX: n++, CDY: n++, CDZ: n++, CLOG: n++, SR: n++, QX: n++, QY: n++, QZ: n++, QW: n++,
  SEXP: n++, GLARE: n++, CORONA: n++, SPIC: n++, PROM: n++, OCCX: n++, OCCY: n++, OCC: n++, GIANT: n++, NEB: n++, NEBS: n++,
  DISC: n++, FLOOD: n++, BOIL: n++, FAC: n++, TR: n++, TG: n++, TB: n++,
  EVIS: n++, EX: n++, EY: n++, EZ: n++, ELOG: n++, EQX: n++, EQY: n++, EQZ: n++, EQW: n++, ELX: n++, ELY: n++, ELZ: n++,
  EEXP: n++, ATMO: n++, AUR: n++, AIRG: n++, HAZE: n++,
  WIND: n++, FIELD: n++, FUNNEL: n++, WX0: n++, WX1: n++,
  STARS: n++, PLANETS: n++, ORB: n++, VR: n++, RING: n++, BURST: n++, BLOOM: n++,
  P0: n++, P1: n++, P2: n++, P3: n++, P4: n++, P5: n++, P6: n++, P7: n++, P8: n++, P9: n++, P10: n++, P11: n++, P12: n++, P13: n++, P14: n++, P15: n++,
  SUBX0: n++, SUBY0: n++, SUBX1: n++, SUBY1: n++,
};
export const SIZE = n;
export const newPose = () => new Float32Array(SIZE);

// Local (sun-frame) directions of the things the shots aim at.
export const GROUP = new THREE.Vector3(0.28, 0.24, 0.93).normalize(); // sunspot group
export const FOCUS = new THREE.Vector3(-0.55, -0.18, 0.82).normalize(); // granulation focus / dive point
export function tangentFrame(dir, east, north) {
  east.set(0, 1, 0).cross(dir).normalize();
  north.copy(dir).cross(east).normalize();
}

// ---------- scratch (no allocation per frame)
const _r = new THREE.Vector3();
const _c = new THREE.Vector3();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _e = new THREE.Vector3();
const _no = new THREE.Vector3();
const _w = new THREE.Vector3();
const _le = new THREE.Vector3();
const _ln = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _ml = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _y = new THREE.Vector3();
const _x = new THREE.Vector3();
const _z = new THREE.Vector3();

export class Shots {
  constructor(fov) {
    this.tanH = Math.tan((fov * Math.PI) / 360);
    this.aspect = 1.6;
    this.m = 0; // phone weight (0 desktop .. 1 portrait phone)
    this.textRight = [];
    this.restU = [];
    this.hH = [];
    this.textLeft = [];
  }

  setAspect(aspect) {
    this.aspect = aspect;
    this.m = smoothstep(1.15, 0.72, aspect);
  }

  mx(a, b) { return a + (b - a) * this.m; }

  // View ray through a frame point (fractions, y down), with the pose's lens shift.
  ray(o, fx, fy, out) {
    const X = fx * 2 - 1 + o[K.SX];
    const Y = 1 - fy * 2 + o[K.SY];
    return out.set(X * this.tanH * this.aspect, Y * this.tanH, -1).normalize();
  }

  // Point at view depth `depth` under a frame point.
  unproject(o, fx, fy, depth, out) {
    const X = fx * 2 - 1 + o[K.SX];
    const Y = 1 - fy * 2 + o[K.SY];
    return out.set(X * this.tanH * this.aspect * depth, Y * this.tanH * depth, -depth);
  }

  distFor(rh) {
    // centre distance (R = 1) for a projected radius of rh frame heights
    return 1 / Math.sin(Math.atan(2 * rh * this.tanH));
  }

  // The Sun centred on the axis, placed in the frame by lens shift.
  sunAt(o, fx, fy, rh) {
    o[K.SX] = -(fx * 2 - 1);
    o[K.SY] = -(1 - fy * 2);
    o[K.CDX] = 0; o[K.CDY] = 0; o[K.CDZ] = -1;
    o[K.CLOG] = Math.log(this.distFor(rh));
    o[K.SR] = 1;
  }

  // The Sun seen along a ray (no shift), far away.
  sunAlong(o, fx, fy, rh) {
    o[K.SX] = 0; o[K.SY] = 0;
    this.ray(o, fx, fy, _r);
    o[K.CDX] = _r.x; o[K.CDY] = _r.y; o[K.CDZ] = _r.z;
    o[K.CLOG] = Math.log(this.distFor(rh));
    o[K.SR] = 1;
  }

  // The Sun aimed by direction (no lens shift): its limb passes through
  // frame point (fx, fy), its centre lies toward (dx, dy) on the frame (y up),
  // and it subtends angular radius alpha. Off-axis objects (the Earth) stay
  // undistorted this way; the limb takes the lens's natural perspective.
  sunTangent(o, fx, fy, dx, dy, alpha) {
    o[K.SX] = 0; o[K.SY] = 0;
    this.ray(o, fx, fy, _r);
    _w.set(dx, dy, 0).addScaledVector(_r, -(dx * _r.x + dy * _r.y)).normalize();
    _c.copy(_r).multiplyScalar(Math.cos(alpha)).addScaledVector(_w, Math.sin(alpha)).normalize();
    o[K.CDX] = _c.x; o[K.CDY] = _c.y; o[K.CDZ] = _c.z;
    o[K.CLOG] = Math.log(1 / Math.sin(alpha));
    o[K.SR] = 1;
  }

  // Camera `alt` (R) above the surface; the horizon crosses the frame at (0.5, yh).
  sunHorizon(o, yh, alt) {
    this.sunTangent(o, 0.5, yh, 0, -1, Math.asin(1 / (1 + alt)));
  }

  sunCentre(o, out) {
    const d = Math.exp(o[K.CLOG]);
    return out.set(o[K.CDX], o[K.CDY], o[K.CDZ]).normalize().multiplyScalar(d);
  }

  // Turn the Sun so the local direction `dir` sits under frame point (fx, fy)
  // with its local east toward frame right.
  orientSun(o, dir, fx, fy) {
    const C = this.sunCentre(o, _c);
    const R = o[K.SR];
    this.ray(o, fx, fy, _r);
    const tca = _r.dot(C);
    _p.copy(_r).multiplyScalar(tca).sub(C); // closest approach - C
    const b = _p.length();
    if (b < R) {
      const t = tca - Math.sqrt(R * R - b * b);
      _n.copy(_r).multiplyScalar(t).sub(C).normalize();
    } else _n.copy(_p).normalize();
    _e.set(1, 0, 0).addScaledVector(_n, -_n.x).normalize();
    _no.copy(_n).cross(_e).normalize();
    tangentFrame(dir, _le, _ln);
    _m.makeBasis(_e, _no, _n);
    _ml.makeBasis(_le, _ln, dir).transpose();
    _m.multiply(_ml);
    _q.setFromRotationMatrix(_m);
    o[K.QX] = _q.x; o[K.QY] = _q.y; o[K.QZ] = _q.z; o[K.QW] = _q.w;
  }

  // Position angle (sky plane, e1 = right, e2 = up) of a frame point round the Sun.
  thetaAt(o, fx, fy) {
    const C = this.sunCentre(o, _c);
    this.ray(o, fx, fy, _r);
    _p.copy(_r).multiplyScalar(Math.max(0, _r.dot(C))).sub(C);
    skyBasis(C, _x, _y);
    return Math.atan2(_p.dot(_y), _p.dot(_x));
  }

  // Earth at a frame point, `diam` frame heights across, at view depth `depth`.
  earthAt(o, fx, fy, diam, depth) {
    this.unproject(o, fx, fy, depth, _p);
    o[K.EX] = _p.x; o[K.EY] = _p.y; o[K.EZ] = _p.z;
    o[K.ELOG] = Math.log(diam * this.tanH * depth);
  }

  // Earth of radius er (view units) at a frame point, at view depth `depth`.
  earthAtR(o, fx, fy, er, depth) {
    this.unproject(o, fx, fy, depth, _p);
    o[K.EX] = _p.x; o[K.EY] = _p.y; o[K.EZ] = _p.z;
    o[K.ELOG] = Math.log(er);
  }

  // Earth below a horizon through frame point (fx, fy); (dx, dy) is "down"
  // on the frame (toward the planet); camera alt (Earth radii) above it.
  // Returns the tangent point's normal in _n (for the pole choice).
  earthHorizon(o, fx, fy, dx, dy, alt) {
    this.ray(o, fx, fy, _r);
    _w.set(dx, dy, 0).addScaledVector(_r, -(dx * _r.x + dy * _r.y)).normalize();
    const sg = 1 / (1 + alt);
    const cg = Math.sqrt(1 - sg * sg);
    _c.copy(_r).multiplyScalar(cg).addScaledVector(_w, sg).normalize().multiplyScalar(1 + alt);
    o[K.EX] = _c.x; o[K.EY] = _c.y; o[K.EZ] = _c.z;
    o[K.ELOG] = 0;
    // tangent point and its normal
    _p.copy(_r).multiplyScalar(_c.length() * cg);
    _n.copy(_p).sub(_c).normalize();
    return _n;
  }

  // Earth rotation: local +Y (north pole) to `pole`, local +X toward `ref`.
  orientEarth(o, pole, ref) {
    _y.copy(pole).normalize();
    _x.copy(ref).addScaledVector(_y, -ref.dot(_y)).normalize();
    _z.copy(_x).cross(_y);
    _m.makeBasis(_x, _y, _z);
    _q.setFromRotationMatrix(_m);
    o[K.EQX] = _q.x; o[K.EQY] = _q.y; o[K.EQZ] = _q.z; o[K.EQW] = _q.w;
  }

  setL(o, x, y, z) {
    const l = Math.hypot(x, y, z) || 1;
    o[K.ELX] = x / l; o[K.ELY] = y / l; o[K.ELZ] = z / l;
  }

  prom(o, k, theta, w, h, amt) {
    const i = K.P0 + k * 4;
    o[i] = theta; o[i + 1] = w; o[i + 2] = h; o[i + 3] = amt;
  }

  subject(o, x0, y0, x1, y1) {
    o[K.SUBX0] = x0; o[K.SUBY0] = y0; o[K.SUBX1] = x1; o[K.SUBY1] = y1;
  }

  base(o) {
    o.fill(0);
    o[K.CDZ] = -1; o[K.CLOG] = Math.log(6); o[K.SR] = 1; o[K.QW] = 1; o[K.EQW] = 1;
    o[K.SEXP] = 1; o[K.DISC] = 1; o[K.BOIL] = 1; o[K.FAC] = 1; o[K.TR] = 1; o[K.TG] = 0.955; o[K.TB] = 0.9;
    o[K.EZ] = -60; o[K.ELOG] = 0; o[K.ELX] = -1; o[K.EEXP] = 0; o[K.ATMO] = 1; o[K.HAZE] = 1;
    o[K.WX0] = -70; o[K.WX1] = 60; o[K.BLOOM] = 0.3; o[K.NEBS] = 1;
  }

  // ---------------------------------------------------------------- chapters
  compose(i, u, o) {
    this.base(o);
    const a = this.aspect;
    const m = this.m;
    switch (i) {
      case 0: { // the whole white disc
        // phone: the disc rides above the hero text and scrolls away with it
        const lift = Math.max(0, u - (this.restU[0] ?? 0.2)) * (this.hH[0] ?? 2.5);
        const fx = this.mx(0.72, 0.5), fy = this.mx(0.42, 0.23 - lift), rh = this.mx(0.33, 0.33 * a);
        this.sunAt(o, fx, fy, rh);
        this.orientSun(o, GROUP, fx - (0.5 * rh) / a, fy + 0.42 * rh);
        o[K.SEXP] = 0.75; o[K.GLARE] = 0.75; o[K.CORONA] = 0.004; o[K.BOIL] = 0.6; o[K.BLOOM] = 0.32;
        this.subject(o, fx - rh / a, fy - rh, fx + rh / a, fy + rh);
        break;
      }
      case 1: case 2: { // the limb with Earth, then the dive into the glare
        const al = this.mx(0.7, 0.62);
        this.sunTangent(o, this.mx(0.4, 0.5), this.mx(0.55, 0.38), this.mx(-1, 0), this.mx(0, 1), al);
        const dfx = this.mx(0.2, 0.5), dfy = this.mx(0.62, 0.2);
        this.orientSun(o, FOCUS, dfx, dfy);
        o[K.SEXP] = 0.35; o[K.GLARE] = 0.45; o[K.SPIC] = 0.3; o[K.PROM] = 1; o[K.BOIL] = 0.5; o[K.BLOOM] = 0.28;
        const pth = this.thetaAt(o, this.mx(0.37, 0.62), this.mx(0.26, 0.37));
        this.prom(o, 0, pth, 0.032, 0.026, 1);
        this.prom(o, 1, pth + this.mx(0.2, 0.12), 0.012, 0.011, 0.5);
        // Earth at true relative size (R/109), as far away as the limb beside it
        const efx = this.mx(0.47, 0.5), efy = this.mx(0.42, 0.43);
        const C = this.sunCentre(o, _c);
        const dist = Math.sqrt(Math.max(0.01, C.lengthSq() - 1));
        this.earthAtR(o, efx, efy, 1 / 109, dist);
        o[K.EVIS] = 1; o[K.EEXP] = 1.4;
        this.setL(o, C.x - o[K.EX], C.y - o[K.EY], C.z - o[K.EZ]);
        _y.set(0, 1, 0.25); _x.set(1, 0, 0);
        this.orientEarth(o, _y, _x);
        const er = (1 / 109 / dist) / (2 * this.tanH);
        this.subject(o, efx - (er * 1.3) / a, efy - er * 1.3, efx + (er * 1.3) / a, efy + er * 1.3);
        // the dive: fall toward the focus point, exposure climbing into white
        const d = i === 2 ? 1 : smoothstep(0.66, 1.0, u);
        if (d > 0) {
          const dive = this._tmp || (this._tmp = newPose());
          dive.set(o);
          this.sunAt(dive, 0.5, 0.5, 6);
          dive[K.CLOG] = Math.log(1.006);
          this.orientSun(dive, FOCUS, 0.5, 0.5);
          dive[K.SEXP] = 4.2; dive[K.GLARE] = 2.5; dive[K.EVIS] = 0; dive[K.PROM] = 0; dive[K.SPIC] = 0;
          dive[K.BLOOM] = 0.9; dive[K.FLOOD] = 1.0;
          blend(o, o, dive, d * d);
        }
        break;
      }
      case 3: { // the granulation horizon, rising out of the glare
        const yh = this.mx(0.52, 0.58);
        const rise = smoothstep(0.0, 0.3, u);
        this.sunHorizon(o, lerp(yh + 0.3, yh, rise), lerp(0.004, 0.02, rise));
        this.orientSun(o, FOCUS, 0.5, 0.92);
        o[K.SEXP] = lerp(3.5, 0.45, rise); o[K.GLARE] = lerp(2.2, 0.02, rise); o[K.SPIC] = 0.8; o[K.PROM] = rise;
        o[K.BOIL] = 0.35; o[K.FAC] = 0.6; o[K.BLOOM] = lerp(0.8, 0.22, rise); o[K.FLOOD] = 0.8 * (1 - smoothstep(0.0, 0.14, u));
        const pfx = this.mx(0.76, 0.72);
        this.prom(o, 0, this.thetaAt(o, pfx, yh - 0.004), 0.016, 0.006, 1.15);
        this.prom(o, 1, this.thetaAt(o, this.mx(0.22, 0.2), yh - 0.004), 0.008, 0.0025, 0.45);
        this.subject(o, 0, yh + 0.02, 1, 1);
        break;
      }
      case 4: { // a sunspot group near the limb
        this.sunTangent(o, this.mx(0.56, 0.5), this.mx(0.5, 0.4), this.mx(1, 0), this.mx(0, 1), this.mx(0.5, 0.52));
        const gx = this.mx(0.68, 0.55), gy = this.mx(0.46, 0.22);
        this.orientSun(o, GROUP, gx, gy);
        o[K.SEXP] = 0.0; o[K.GLARE] = 0.3; o[K.BOIL] = 0.4; o[K.FAC] = 1.25; o[K.BLOOM] = 0.24;
        this.subject(o, gx - this.mx(0.055, 0.13), gy - 0.05, gx + this.mx(0.06, 0.14), gy + 0.05);
        break;
      }
      case 5: case 6: { // covering the disc: the corona; then the flood into paper
        const fx = 0.5, fy = this.mx(0.64, 0.62), rh = this.mx(0.15, 0.2 * a);
        this.sunAt(o, fx, fy, rh);
        this.orientSun(o, GROUP, 0.5 + (0.35 * rh) / a, fy - 0.1 * rh);
        const inP = i === 6 ? 1 : smoothstep(0.0, 0.42, u);
        const outP = i === 6 ? 1 : smoothstep(0.62, 0.95, u);
        const ox = lerp(-2.6, 0, inP) + 2.6 * outP;
        o[K.OCC] = 1; o[K.OCCX] = ox; o[K.OCCY] = 0.0;
        const cov = discCover(ox, 1.005);
        o[K.SEXP] = lerp(1.9, 4.0, outP * outP);
        o[K.GLARE] = 1.1 * (1 - cov) + 0.02 + outP * 1.5;
        o[K.CORONA] = 3.2 * smoothstep(0.75, 1.0, cov) + 0.02;
        o[K.SPIC] = 1.0 * smoothstep(0.9, 1.0, cov); o[K.PROM] = smoothstep(0.85, 1.0, cov);
        o[K.BOIL] = 0; o[K.BLOOM] = lerp(0.12, 0.9, outP); o[K.FLOOD] = 1.8 * outP * outP;
        this.prom(o, 0, 2.45, 0.09, 0.075, 1.0);
        this.prom(o, 1, -0.62, 0.05, 0.11, 0.9);
        this.prom(o, 2, 0.95, 0.04, 0.035, 0.7);
        this.prom(o, 3, -2.2, 0.06, 0.04, 0.6);
        const cr = 1.8 * rh;
        this.subject(o, fx - cr / a, fy - cr, fx + cr / a, fy + cr);
        break;
      }
      case 7: { // wind to aurora: wide, descent, night side
        // wide
        this.sunTangent(o, this.mx(0.12, 0.14), 0.5, -1, 0, 0.62);
        o[K.SEXP] = 1.0; o[K.GLARE] = 0.16; o[K.CORONA] = 0.05; o[K.SPIC] = 0.5; o[K.BOIL] = 0.4; o[K.BLOOM] = 0.25;
        this.orientSun(o, GROUP, -0.6, 0.5);
        const efx = this.mx(0.72, 0.62), efy = this.mx(0.62, 0.66);
        this.earthAt(o, efx, efy, this.mx(0.12, 0.09), 40);
        o[K.EVIS] = 1; o[K.EEXP] = 1.2; o[K.AUR] = 0.6;
        this.setL(o, -1, 0.05, 0.12);
        _y.set(0, 1, 0.35); _x.set(1, 0, 0);
        this.orientEarth(o, _y, _x);
        // the wind frame's x range: from the Sun's limb to past the right edge
        const er = Math.exp(o[K.ELOG]);
        this.unproject(o, this.mx(0.09, 0.11), efy, 40, _p);
        o[K.WX0] = (_p.x - o[K.EX]) / er;
        this.unproject(o, 1.15, efy, 40, _p);
        o[K.WX1] = (_p.x - o[K.EX]) / er;
        o[K.WIND] = 1; o[K.FIELD] = 1; o[K.FUNNEL] = 1; o[K.FLOOD] = 0.8 * (1 - smoothstep(0.0, 0.08, u));
        const ew = this.mx(0.06, 0.045);
        this.subject(o, efx - ew / a, efy - ew, efx + ew / a, efy + ew);
        const go = smoothstep(0.4, 0.66, u);
        if (go > 0) {
          const c = this._tmp || (this._tmp = newPose());
          this.closeNight(c, this.mx(0.56, 0.62));
          blend(o, o, c, go);
        }
        break;
      }
      case 8: { // through a proper filter: crisp, still
        const fx = this.mx(0.3, 0.5), fy = this.mx(0.5, 0.24), rh = this.mx(0.36, 0.34 * a);
        this.sunAt(o, fx, fy, rh);
        this.orientSun(o, GROUP, fx - (0.6 * rh) / a, fy + 0.5 * rh);
        o[K.SEXP] = this.mx(-0.25, 0.2); o[K.GLARE] = 0; o[K.BOIL] = 0; o[K.FAC] = 0.9; o[K.RING] = 1; o[K.BLOOM] = 0.12;
        // the Earth of the last shot, lowered out of frame
        this.earthHorizon(o, 0.5, 1.45, 0, -1, 0.3);
        o[K.EVIS] = 0;
        this.subject(o, fx - rh / a, fy - rh, fx + rh / a, fy + rh);
        break;
      }
      case 9: case 10: { // today's Sun inside the inner orbits -> red giant -> nebula round a white dwarf
        const t = i === 10 ? 1 : u;
        const cx = this.mx(0.68, 0.5), cy = this.mx(0.5, 0.25);
        // true ratios: Venus orbit 155 R_sun, Mercury 83 R_sun; the giant reaches past Venus
        const vr = this.mx(0.4, 0.21);
        const r0 = vr / 155;
        const grow = smoothstep(0.02, 0.32, t);
        const rg = Math.exp(lerp(Math.log(r0), Math.log(vr * 1.12), grow));
        this.sunAt(o, cx, cy, rg);
        o[K.GIANT] = smoothstep(0.05, 0.2, t);
        o[K.TR] = 1; o[K.TG] = lerp(0.955, 0.48, o[K.GIANT]); o[K.TB] = lerp(0.9, 0.22, o[K.GIANT]);
        o[K.SEXP] = lerp(0.6, 1.0, o[K.GIANT]); o[K.GLARE] = lerp(1.6, 0.35, smoothstep(0.0, 0.15, t));
        o[K.BOIL] = 0.5; o[K.BLOOM] = 0.3;
        o[K.PLANETS] = 1 - smoothstep(0.34, 0.42, t);
        this.orientSun(o, GROUP, cx, cy);
        // the envelope lifts away; a white dwarf remains at the centre
        const nb = smoothstep(0.36, 0.52, t);
        if (nb > 0) {
          o[K.DISC] = 1 - smoothstep(0.36, 0.46, t) + smoothstep(0.52, 0.6, t);
          const dw = smoothstep(0.46, 0.52, t);
          if (dw > 0) {
            const rd = 0.004;
            o[K.CLOG] = lerp(o[K.CLOG], Math.log(this.distFor(rd)), dw);
          }
          o[K.GIANT] *= 1 - dw;
          o[K.TR] = lerp(o[K.TR], 0.82, dw); o[K.TG] = lerp(o[K.TG], 0.9, dw); o[K.TB] = lerp(o[K.TB], 1.0, dw);
          o[K.NEB] = nb * 1.25;
          const nr = this.mx(0.44, 0.22) * lerp(0.75, 1, smoothstep(0.36, 0.72, t));
          o[K.NEBS] = 2 * nr * this.tanH * Math.exp(o[K.CLOG]);
          o[K.SEXP] = lerp(o[K.SEXP], 1.4, dw);
          o[K.GLARE] = lerp(o[K.GLARE], 0.9, dw);
          o[K.STARS] = nb * 0.6;
          o[K.BLOOM] = lerp(0.3, 0.5, nb);
        }
        const rs = nb < 0.5 ? Math.max(rg, vr * 1.05) : this.mx(0.44, 0.22);
        this.subject(o, cx - rs / a, Math.max(0, cy - rs), cx + rs / a, Math.min(1, cy + rs));
        o[K.ORB] = 1 - smoothstep(0.34, 0.44, t);
        o[K.VR] = vr;
        break;
      }
      case 11: default: { // sunrise over Earth's limb from orbit
        const sfx = this.mx(0.3, 0.35), sfy = this.mx(0.52, 0.62) + 0.03 * (1 - smoothstep(0.0, 0.7, u));
        this.sunAlong(o, sfx, sfy, 0.035);
        o[K.SEXP] = 1.8; o[K.GLARE] = 1.1; o[K.BOIL] = 0.3; o[K.BURST] = 1.5; o[K.BLOOM] = 0.8;
        this.orientSun(o, GROUP, sfx, sfy);
        this.earthHorizon(o, this.mx(0.31, 0.5), this.mx(0.65, 0.7), this.mx(-0.577, -0.25), this.mx(-0.817, -0.97), 0.32);
        o[K.EVIS] = 1; o[K.EEXP] = this.mx(3.25, 2.5); o[K.AUR] = 0; o[K.HAZE] = 1; o[K.AIRG] = 0.5;
        // the camera is on the night side, just short of the terminator: the
        // Sun's light grazes the limb, and daylight creeps toward us as it rises
        this.ray(o, sfx, sfy, _r);
        _w.set(o[K.EX], o[K.EY], o[K.EZ]).normalize().negate();
        const k = lerp(0.16, 0.42, smoothstep(0.0, 0.85, u));
        this.setL(o, _r.x + _w.x * k, _r.y + _w.y * k, _r.z + _w.z * k);
        _x.set(1, 0, 0);
        this.orientEarth(o, _w.set(0.2, 0.9, 0.3), _x);
        this.subject(o, 0, this.mx(0.3, 0.55), this.mx(0.62, 1), 1);
        break;
      }
    }
    return o;
  }

  // Night side of the Earth, the polar horizon at frame height yh.
  closeNight(o, yh) {
    this.base(o);
    this.sunTangent(o, -0.3, 0.5, -1, 0, 0.62);
    o[K.SEXP] = -9; o[K.GLARE] = 0; o[K.BLOOM] = 0.35;
    const nt = this.earthHorizon(o, 0.5, yh, 0, -1, 0.3);
    _p.set(o[K.EX], o[K.EY], o[K.EZ]).normalize().negate(); // toward the camera
    _y.copy(nt).multiplyScalar(Math.cos(0.2)).addScaledVector(_p, -Math.sin(0.2)); // pole just past the horizon
    _x.set(1, 0, 0);
    this.orientEarth(o, _y, _x);
    o[K.EVIS] = 1; o[K.EEXP] = 1.3; o[K.AUR] = 1; o[K.AIRG] = 1; o[K.STARS] = 1; o[K.HAZE] = 0.25;
    this.setL(o, -1, -0.05, 0.05);
    this.subject(o, 0.02, yh - 0.06, 0.98, 1);
  }
}

// Sky-plane basis round the Sun's centre direction: e1 ~ frame right, e2 ~ up.
export function skyBasis(C, e1, e2) {
  _z.copy(C).normalize();
  e2.set(0, 1, 0).addScaledVector(_z, -_z.y).normalize();
  e1.copy(_z).cross(e2).normalize();
  return e1;
}

// Fraction of a unit disc covered by a disc of radius r offset by d (sky plane, R).
export function discCover(d, r) {
  d = Math.abs(d);
  if (d >= 1 + r) return 0;
  if (d <= r - 1) return 1;
  const a = Math.acos(clamp((d * d + 1 - r * r) / (2 * d), -1, 1));
  const b = Math.acos(clamp((d * d + r * r - 1) / (2 * d * r), -1, 1));
  const area = a + r * r * b - 0.5 * Math.sqrt(Math.max(0, (-d + 1 + r) * (d + 1 - r) * (d - 1 + r) * (d + 1 + r)));
  return clamp(area / Math.PI);
}

// out = lerp(a, b, t) key by key (quaternions and directions renormalised).
export function blend(out, a, b, t) {
  if (t <= 0) { if (out !== a) out.set(a); return out; }
  if (t >= 1) { out.set(b); return out; }
  // prominences: geometry from the stronger side, amount blended
  for (let k = 0; k < 4; k++) {
    const i = K.P0 + k * 4;
    const useB = b[i + 3] > 0.001;
    const amt = lerp(a[i + 3], b[i + 3], t);
    if (useB) { out[i] = b[i]; out[i + 1] = b[i + 1]; out[i + 2] = b[i + 2]; }
    else { out[i] = a[i]; out[i + 1] = a[i + 1]; out[i + 2] = a[i + 2]; }
    out[i + 3] = amt;
  }
  // quaternions: shortest path
  const dq = a[K.QX] * b[K.QX] + a[K.QY] * b[K.QY] + a[K.QZ] * b[K.QZ] + a[K.QW] * b[K.QW];
  const de = a[K.EQX] * b[K.EQX] + a[K.EQY] * b[K.EQY] + a[K.EQZ] * b[K.EQZ] + a[K.EQW] * b[K.EQW];
  for (let i = 0; i < K.P0; i++) {
    let bv = b[i];
    if (dq < 0 && i >= K.QX && i <= K.QW) bv = -bv;
    if (de < 0 && i >= K.EQX && i <= K.EQW) bv = -bv;
    out[i] = a[i] + (bv - a[i]) * t;
  }
  for (let i = K.SUBX0; i <= K.SUBY1; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}
