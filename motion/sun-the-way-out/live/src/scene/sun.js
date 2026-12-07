import * as THREE from 'three';
import { GLSL } from '../core/glsl.js';

// The Sun, ray-traced on one full-screen quad. Every pixel casts a ray from
// the camera (view space, camera at the origin) and meets a sphere of radius
// uR at uC, so the silhouette is exact at every scale, from a whole disc to a
// grazing horizon 14,000 km above the surface, and the same surface carries
// all of it:
//   photosphere  per-channel quadratic limb darkening (white centre, warmer
//                edge), granulation as boiling Voronoi cells that resolve only
//                when a cell is bigger than a few pixels (unresolved mottling
//                below that, so the whole disc stays smooth), faculae and
//                network bright toward the limb, and a sunspot group with
//                irregular umbrae, filamentary penumbrae, a light bridge and
//                pores (foreshortened for free by the geometry);
//   off the limb (impact parameter rho > 1)
//                glare halo, the pink chromosphere and a fringe of spicules,
//                up to four prominence arches with filamentary strands, and a
//                near-maximum K-corona (Baumbach falloff, helmet streamers
//                all round, fine rays);
//   modes        an occulting black disc (premultiplied alpha, covers what
//                lies behind it), a spot mask (only the spot's own light), a
//                red-giant surface with a few enormous cells and a diffuse
//                limb, and a planetary nebula around a white dwarf.
// Output is linear HDR (premultiplied); the camera finish tone-maps it.
// gl_FragDepth is written where the ray meets the sphere, so planets behind
// the limb are hidden by it.

const GRAN_F = 700.0; // granule cells per solar radius (~1,000 km each)

const vert = /* glsl */ `
  uniform mat4 uProjInv;
  varying vec3 vRay;
  void main(){
    vec4 p = uProjInv * vec4(position.xy, 1.0, 1.0);
    vRay = p.xyz / p.w;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const frag = /* glsl */ `
  precision highp float;
  uniform mat4 uProj;
  uniform vec3 uC; uniform float uR;
  uniform mat3 uRot;                 // view -> sun-local
  uniform vec3 uE1, uE2;             // sky-plane basis around the sun centre (view space)
  uniform vec3 uT0, uT1, uT2;        // granulation focus point and tangent frame (local)
  uniform vec3 uG0, uGE, uGN;        // sunspot group centre, east, north (local)
  uniform float uExposure, uTime, uBoil, uGlare, uCorona, uSpic, uPromAmt, uSpotMask, uFac;
  uniform vec4 uProm[4];             // theta, half-width (R arc), height (R), intensity
  uniform vec4 uOcc;                 // occulter offset x, y (R, sky plane), radius (R), on
  uniform float uGiant, uNebula, uNebScale, uDwarf, uDisc, uFlood;
  uniform vec3 uTint;
  uniform float uLowQ;
  varying vec3 vRay;

  ${GLSL.simplex3}
  float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
  float fbm3(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++){ s += a * snoise(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
  float fbm5(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * snoise(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
  // Fade a feature of size 'feat' (surface units) by how many pixels it spans.
  float lod(float feat, float px, float lo, float hi){ return smoothstep(lo, hi, feat / max(px, 1e-9)); }

  // Voronoi with animated feature points: F1, F2 and the cell id.
  vec3 cells(vec2 x, float t){
    vec2 n = floor(x), f = fract(x);
    float F1 = 8.0, F2 = 8.0, id = 0.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
      vec2 g = vec2(float(i), float(j));
      vec2 h = hash22(n + g);
      vec2 o = 0.5 + 0.36 * sin(t * (0.55 + 0.5 * h.yx) + 6.2831 * h);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < F1){ F2 = F1; F1 = d; id = hash21(n + g + 0.37); } else if (d < F2) F2 = d;
    }
    return vec3(sqrt(F1), sqrt(F2), id);
  }

  // Granulation brightness at a local surface point (mean ~1).
  float granulation(vec3 pl, float px, float t){
    // Unresolved mottling (mesogranulation), each octave faded by its pixel size.
    float m = 1.0;
    m += 0.022 * snoise(pl * 38.0 + vec3(0.0, 0.0, t * 0.004)) * lod(1.0 / 38.0, px, 0.7, 2.5);
    m += 0.030 * snoise(pl * 140.0 + vec3(t * 0.01)) * lod(1.0 / 140.0, px, 0.8, 2.5);
    m += 0.035 * snoise(pl * 420.0 + vec3(t * 0.03)) * lod(1.0 / 420.0, px, 0.8, 2.5);
    // Resolved cells near the focus point (tangent-plane coordinates).
    float cellPx = (1.0 / ${GRAN_F.toFixed(1)}) / max(px, 1e-9);
    float w = smoothstep(2.6, 6.0, cellPx) * smoothstep(0.32, 0.18, distance(pl, uT0));
    if (w > 0.001){
      vec2 uv = vec2(dot(pl, uT1), dot(pl, uT2)) * ${GRAN_F.toFixed(1)};
      vec2 warp = vec2(snoise(vec3(uv * 0.45, t * 0.05)), snoise(vec3(uv * 0.45 + 17.0, t * 0.05)));
      vec2 warp2 = vec2(snoise(vec3(uv * 1.9, t * 0.08 + 3.0)), snoise(vec3(uv * 1.9 + 9.0, t * 0.08)));
      vec3 c = cells(uv + warp * 0.42 + warp2 * 0.13, t * 0.9);
      float e2 = c.y - c.x;
      float rr = c.x / max(c.y, 1e-4);                 // 0 at a granule's heart, 1 at its edge
      float life = 0.5 + 0.5 * sin(t * 0.7 + c.z * 6.2831);
      // rounded granules of uneven brightness; lanes darken toward a narrow seam
      // soft wide lanes at about half a granule's brightness, no dark seams
      float dome = pow(clamp(1.0 - rr, 0.0, 1.0), 0.7 + 0.2 * life);
      float g = mix(0.4, 1.25, dome) * (0.78 + 0.34 * (c.z - 0.5) + 0.12 * life);
      g *= 0.88 + 0.24 * snoise(vec3(uv * 2.7, t * 0.12 + c.z * 9.0));                 // texture inside a granule
      g += 0.18 * smoothstep(0.55, 0.95, snoise(vec3(uv * 4.2, t * 0.2))) * (1.0 - dome); // bright points in the lanes
      // Exploding granules: a dark core opens in a few old cells.
      g *= 1.0 - 0.28 * smoothstep(0.86, 1.0, c.z) * smoothstep(0.35, 0.0, c.x) * life;
      g += 0.05 * snoise(vec3(uv * 3.1, t * 0.2));
      m = mix(m, g / 0.9, w);
    }
    return m;
  }

  // Sunspot group: returns (intensity factor, spot-region mask, umbra mask).
  vec3 spots(vec3 pl, float px){
    float cg = dot(pl, uG0);
    if (cg < 0.88) return vec3(1.0, 0.0, 0.0);
    vec2 q = vec2(dot(pl, uGE), dot(pl, uGN)) / 0.135;  // 1 unit = 0.135 R
    float pxu = px / 0.135;
    float I = 1.0, region = 0.0, um = 0.0;
    for (int k = 0; k < 7; k++){
      vec4 s;
      if (k == 0) s = vec4(-0.46, 0.04, 0.115, 0.27);
      else if (k == 1) s = vec4(0.56, -0.09, 0.075, 0.19);
      else if (k == 2) s = vec4(0.14, 0.15, 0.032, 0.075);
      else if (k == 3) s = vec4(0.31, -0.21, 0.02, 0.045);
      else if (k == 4) s = vec4(0.86, 0.04, 0.016, 0.0);
      else if (k == 5) s = vec4(-0.04, -0.13, 0.013, 0.0);
      else s = vec4(0.72, 0.17, 0.011, 0.0);
      vec2 d = q - s.xy;
      float r = length(d);
      if (r > s.w * 1.5 + s.z * 1.6 + 0.05) continue;
      float a = atan(d.y, d.x);
      float fk = float(k);
      float irr = 1.0 + 0.16 * snoise(vec3(cos(a) * 1.4, sin(a) * 1.4, fk * 3.1)) + 0.06 * snoise(vec3(cos(a) * 4.0, sin(a) * 4.0, fk * 1.7));
      float irr2 = 1.0 + 0.2 * snoise(vec3(cos(a) * 1.2, sin(a) * 1.2, fk * 5.3 + 2.0)) + 0.05 * snoise(vec3(cos(a) * 6.0, sin(a) * 6.0, fk));
      float aa = max(pxu * 1.2, 0.004);
      float u = 1.0 - smoothstep(s.z * irr - aa, s.z * irr + aa, r);
      float pen = s.w > 0.0 ? 1.0 - smoothstep(s.w * irr2 - aa * 1.5, s.w * irr2 + aa * 1.5, r) : 0.0;
      // Penumbral filaments: radial streaks (angle at high frequency, radius slow).
      float rn = r / max(s.w, 1e-3);
      float filf = 13.0;
      float fil = snoise(vec3(cos(a) * filf, sin(a) * filf, rn * 1.7 + fk * 4.0)) * 0.6
                + snoise(vec3(cos(a) * filf * 2.3, sin(a) * filf * 2.3, rn * 2.4 - fk)) * 0.4;
      float filVis = lod(6.2831 * r * 0.135 / (filf * 1.7), px, 0.8, 2.2);
      float penI = 0.6 + 0.22 * fil * filVis + 0.1 * (rn - 0.6);
      // Light bridge across the leader's umbra.
      float lb = 0.0;
      if (k == 0){
        float across = dot(d, normalize(vec2(0.55, 1.0)));
        lb = exp(-pow((across + 0.012 * snoise(vec3(d * 30.0, 1.0))) / 0.011, 2.0)) * smoothstep(s.z * 1.1, s.z * 0.5, r);
      }
      float umI = 0.07 + 0.03 * snoise(vec3(q * 40.0, fk)) * lod(0.025 * 0.135, px, 0.8, 2.0);
      umI = mix(umI, 0.5, lb);
      float here = mix(1.0, penI, pen);
      here = mix(here, umI, u);
      I = min(I, here);
      region = max(region, max(pen, u));
      um = max(um, u * (1.0 - lb * 0.7));
    }
    return vec3(I, region, um);
  }

  void main(){
    vec3 rd = normalize(vRay);
    vec3 C = uC; float R = uR;
    float tca = dot(C, rd);
    vec3 dv = rd * max(tca, 0.0) - C;            // closest approach, relative to the centre
    float b = length(dv);
    float rho = b / R;
    float bpx = fwidth(b);
    vec2 sky = vec2(dot(dv, uE1), dot(dv, uE2)) / R;
    float theta = atan(sky.y, sky.x);
    vec3 col = vec3(0.0);
    float depth = 1.0;

    // ---------- occulter (a black disc in front of everything) ----------
    float occ = 0.0;
    if (uOcc.w > 0.5){
      float od = length(sky - uOcc.xy);
      float oaa = max(bpx / R, 1e-4) * 1.2;
      occ = 1.0 - smoothstep(uOcc.z - oaa, uOcc.z + oaa, od);
    }

    // ---------- the disc ----------
    float cover = 0.0;
    if (tca > 0.0 && rho < 1.0 + 4.0 * bpx / R){
      float aa = max(bpx, 1e-6) * 0.85;
      cover = 1.0 - smoothstep(R - aa, R + aa, b);
      float bb = min(b, R * 0.99999);
      float thc = sqrt(R * R - bb * bb);
      vec3 P = rd * (tca - thc);
      vec3 N = (P - C) / R;
      float mu = clamp(dot(N, -rd), 0.0, 1.0);
      vec3 pl = uRot * N;
      float px = length(fwidth(pl));
      float t = uBoil;                      // integrated time-lapse clock
      // Per-channel quadratic limb darkening: blue darkens most, so the edge warms.
      float om = 1.0 - mu;
      vec3 ld = vec3(1.0) - vec3(0.50, 0.55, 0.60) * om - vec3(0.15, 0.156, 0.16) * om * om;
      vec3 surf;
      if (uGiant < 0.999){
        float g = granulation(pl, px, t);
        vec3 sp = spots(pl, px);
        // Faculae and the bright network, strongest toward the limb and round the group.
        float net = pow(1.0 - abs(snoise(pl * 23.0 + 3.0)), 4.0) * smoothstep(0.05, 0.6, fbm3(pl * 31.0 + 5.0)) * 0.6;
        float plage = exp(-pow(distance(pl, uG0) / 0.2, 2.0));
        float fac = (net * (0.25 + 1.6 * plage) + 0.35 * plage * smoothstep(0.2, 0.7, fbm3(pl * 60.0))) * pow(om, 1.6) * 0.55 * uFac;
        float I = g * sp.x + fac * (1.0 - sp.y);
        vec3 spotTint = mix(vec3(1.0), mix(vec3(1.0, 0.86, 0.74), vec3(1.0, 0.62, 0.36), uSpotMask), sp.z);
        surf = uTint * ld * I * spotTint;
        // Spot mask (hold on the spot): only the spot's own light remains.
        surf *= mix(1.0, smoothstep(0.0, 0.6, sp.y) * (0.22 + 0.78 * sp.z) + 0.02, uSpotMask);
      } else surf = vec3(0.0);
      if (uGiant > 0.001){
        // Red giant: a few enormous convection cells, deep and soft limb darkening.
        float big = 0.5 + 0.5 * snoise(pl * 1.9 + vec3(0.0, 0.0, uTime * 0.02));
        float big2 = 0.5 + 0.5 * snoise(pl * 4.3 + 7.0 + vec3(uTime * 0.03));
        float cellI = 0.45 + 0.85 * pow(big, 1.8) + 0.25 * big2 + 0.08 * snoise(pl * 14.0);
        vec3 gl = pow(vec3(mu), vec3(0.55, 0.85, 1.25)) * 0.9 + 0.1;
        vec3 gcol = vec3(1.0, 0.3, 0.08) * gl * cellI;
        surf = mix(surf, gcol, uGiant);
      }
      col = surf * uExposure * uDisc;
      // depth of the visible surface
      vec4 clip = uProj * vec4(P, 1.0);
      if (cover * uDisc > 0.5) depth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
      col *= cover;
    }

    // ---------- off the limb ----------
    if ((rho > 0.98 || uDisc < 0.999) && tca > -R){
      float h = max(rho - 1.0, 0.0);              // height above the surface, R
      float off = 1.0 - cover * uDisc;
      vec3 e = vec3(0.0);
      // glare halo (an optical effect; kept inside ~1.25 R)
      float gl = 0.55 * exp(-h / 0.022) + 0.12 * exp(-h / 0.055) + 0.012 * exp(-h / 0.3);   // inside ~1.15 R
      e += uTint * gl * uGlare;
      // chromosphere and spicules (H-alpha pink)
      if (uSpic > 0.001){
        vec3 su = vec3(cos(theta), sin(theta), 0.0);
        float colF = 1500.0;
        float spc = snoise(su * colF) * 0.6 + snoise(su * colF * 2.1 + 5.0) * 0.4;
        float spVis = lod(1.0 / colF, bpx / R * 6.0, 0.6, 2.0);
        float jets = smoothstep(-0.2, 0.7, spc) * spVis + 0.45 * (1.0 - spVis);
        float tall = 0.0012 + 0.0022 * (0.5 + 0.5 * snoise(su * colF * 0.35 + 9.0));
        float chrom = exp(-h / 0.0006) * 0.28 + jets * exp(-h / tall) * 0.55;
        e += vec3(0.62, 0.3, 0.33) * 0.5 * chrom * uSpic * (1.0 + 4.0 * uCorona) * (1.0 - smoothstep(0.004, 0.009, h));
      }
      // prominences (kept apart: they sit in front of the corona's glow)
      vec3 pe = vec3(0.0);
      if (uPromAmt > 0.001){
        for (int k = 0; k < 4; k++){
          vec4 pr = uProm[k];
          if (pr.w <= 0.0) continue;
          float dth = theta - pr.x;
          dth = atan(sin(dth), cos(dth));
          float tt = dth * rho;
          vec2 q = vec2(tt / pr.y, h / pr.z);
          if (abs(q.x) > 1.8 || q.y > 1.6) continue;
          float fk = float(k);
          float n1 = fbm3(vec3(q.x * 3.5, q.y * 5.0, fk * 3.3 + uTime * 0.01));
          float ell = length(q) - 1.0 + 0.16 * n1;
          float ang = atan(q.y, q.x);
          // a loose arch of threads that run along it, frayed at the edges
          float band = exp(-pow((ell + 0.05) / 0.2, 2.0));
          // dense fine threads running along the arch over a soft filled body
          float thr = 0.5 + 0.5 * snoise(vec3(ell * 24.0 + n1 * 2.0, ang * 0.7, fk * 2.3 + uTime * 0.01));
          thr = pow(thr, 1.5) * (0.7 + 0.3 * (0.5 + 0.5 * snoise(vec3(ell * 40.0, ang * 0.5, fk + 7.0))));
          float body = smoothstep(0.3, -0.25, ell) * (0.45 + 0.55 * smoothstep(-0.4, 0.5, n1));
          float soft = 0.8 + 0.2 * snoise(vec3(q * 4.0, fk + uTime * 0.012));
          float glow = (band * (0.4 + 0.8 * thr) + body * 0.4) * soft;
          float foot = smoothstep(-0.02, 0.04, q.y) * (0.75 + 0.25 * smoothstep(0.0, 0.5, q.y));
          pe += vec3(1.0, 0.16, 0.24) * glow * foot * pr.w * uPromAmt * 1.3 * (1.0 + 1.2 * uCorona);
        }
      }
      // K-corona: Baumbach falloff, helmet streamers on all sides, fine rays.
      if (uCorona > 0.001){
        float r = max(rho, 1.0);
        float base = 0.03 * pow(r, -3.0) + 1.45 * pow(r, -7.0);
        float st = 0.0;
        float narrow = mix(1.0, 0.32, smoothstep(1.1, 3.2, r));
        for (int k = 0; k < 9; k++){
          float fk = float(k);
          float a = fk * 0.698 + 0.31 * sin(fk * 2.7) + 0.06 * (r - 1.0) * sin(fk * 1.3);
          float w = (0.16 + 0.1 * fract(fk * 0.618)) * narrow;
          float d = atan(sin(theta - a), cos(theta - a));
          st += (0.55 + 0.45 * fract(fk * 0.37 + 0.2)) * exp(-pow(d / w, 2.0));
        }
        vec3 su = vec3(cos(theta), sin(theta), 0.0);
        float lr = log(r);
        float rays = 0.8 + 0.28 * snoise(vec3(su.xy * 18.0, lr * 0.9 + uTime * 0.004))
                   + 0.14 * snoise(vec3(su.xy * 64.0, lr * 0.6 - uTime * 0.003));
        float cor = base * (0.14 + 1.7 * st) * max(rays, 0.2);
        // the eye/film rolls the bright inner corona off, so what sits in it (pink prominences) still reads
        float ci = cor * uCorona * uExposure;
        ci = 1.25 * ci / (ci + 0.75);
        e += vec3(0.93, 0.95, 1.0) * ci / max(uExposure, 1e-4);
      }
      e = e * (1.0 - min(0.8, dot(pe, vec3(0.3, 0.6, 0.1)) * 6.0 * uCorona)) + pe;
      e *= smoothstep(0.985, 1.0, rho);            // none of it inside a faded disc
      // planetary nebula (around the dwarf at the centre)
      if (uNebula > 0.001){
        vec2 qn = sky * R / uNebScale;
        float ca = cos(0.45), sa = sin(0.45);
        vec2 qe = vec2(ca * qn.x - sa * qn.y, sa * qn.x + ca * qn.y) * vec2(1.0, 1.22);
        float re = length(qe);
        float an = atan(qe.y, qe.x);
        vec3 nn = vec3(cos(an) * 2.0, sin(an) * 2.0, re * 3.0);
        float f1 = fbm5(vec3(qe * 3.2, 1.3));
        float f2 = fbm3(nn + 4.0);
        float f3 = fbm3(vec3(qe * 7.0, 4.0));
        float fill = smoothstep(0.95, 0.45, re + 0.08 * f1) * smoothstep(0.1, 0.6, re) * (0.35 + 0.4 * f1 + 0.3 * f3) * 0.6;   // mostly hollow
        float ring = exp(-pow((re - 0.78 + 0.04 * f2) / 0.07, 2.0)) * (0.55 + 0.6 * f3) * (0.7 + 0.5 * smoothstep(0.2, 0.8, fbm3(nn * 3.0)));
        float rim = exp(-pow((re - 0.89 + 0.03 * f1) / 0.035, 2.0)) * (0.7 + 0.5 * f2);
        float halo = exp(-pow((re - 1.25) / 0.35, 2.0)) * (0.5 + 0.5 * f2);
        float knots = smoothstep(0.3, 0.8, fbm3(vec3(qe * 14.0, 2.0))) * (ring + rim * 0.6);
        vec3 teal = vec3(0.1, 0.6, 0.55), red = vec3(0.9, 0.14, 0.1);
        vec3 neb = teal * (fill * 0.38 + ring * 0.55) + red * (rim * 0.8 + halo * 0.06) + vec3(0.6, 0.55, 0.5) * ring * 0.08;
        neb *= 1.0 - knots * 0.7;
        e += neb * uNebula;
      }
      // rays turning away from the sun (close to the surface) carry none of it
      col += e * uExposure * off * smoothstep(0.0, 0.06 * R, tca);
    }

    // occulter: black, and it hides whatever lies behind it
    col *= 1.0 - occ;
    // veiling glare: the frame whitening as the eye falls into the light
    col += uTint * uFlood;
    if (occ > 0.5) depth = 0.0;
    gl_FragDepth = depth;
    gl_FragColor = vec4(col, occ);
  }`;

export function createSun(ctx) {
  const uniforms = {
    uProjInv: { value: new THREE.Matrix4() },
    uProj: { value: new THREE.Matrix4() },
    uC: { value: new THREE.Vector3(0, 0, -6) },
    uR: { value: 1 },
    uRot: { value: new THREE.Matrix3() },
    uE1: { value: new THREE.Vector3(1, 0, 0) },
    uE2: { value: new THREE.Vector3(0, 1, 0) },
    uT0: { value: new THREE.Vector3(0, 0, 1) },
    uT1: { value: new THREE.Vector3(1, 0, 0) },
    uT2: { value: new THREE.Vector3(0, 1, 0) },
    uG0: { value: new THREE.Vector3(0, 0, 1) },
    uGE: { value: new THREE.Vector3(1, 0, 0) },
    uGN: { value: new THREE.Vector3(0, 1, 0) },
    uExposure: { value: 3 },
    uTime: { value: 0 },
    uBoil: { value: 1 },
    uGlare: { value: 1 },
    uCorona: { value: 0 },
    uSpic: { value: 0 },
    uPromAmt: { value: 0 },
    uSpotMask: { value: 0 },
    uFac: { value: 1 },
    uProm: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uOcc: { value: new THREE.Vector4(0, 0, 1.012, 0) },
    uGiant: { value: 0 },
    uNebula: { value: 0 },
    uNebScale: { value: 1 },
    uDwarf: { value: 0 },
    uDisc: { value: 1 },
    uFlood: { value: 0 },
    uTint: { value: new THREE.Color(1, 0.955, 0.9) },
    uLowQ: { value: ctx.device.tier === 'low' ? 1 : 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: vert, fragmentShader: frag,
    depthTest: true, depthWrite: true, depthFunc: THREE.LessEqualDepth,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    transparent: false, toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return { mesh, material, uniforms, GRAN_F };
}
