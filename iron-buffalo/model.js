// The engine, built from primitives. No model files, no textures.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { R, L, pistonX, valveLift, INTAKE, EXHAUST, INJECT } from './sim.js';

// Everything on the +z side of this plane is cut away in the cutaway view.
export const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 50);

const std = (color, roughness, metalness, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
const MAT = {
  paint: () => std(0x3f7d68, 0.5, 0.12),
  paintDark: () => std(0x2d5c4c, 0.55, 0.12),
  cream: () => std(0xe8dcc0, 0.5, 0.05),
  steel: () => std(0xc7cacc, 0.28, 0.9),
  iron: () => std(0x4a4d50, 0.55, 0.55),
  black: () => std(0x1f2021, 0.7, 0.25),
  alu: () => std(0xd6d8d9, 0.32, 0.75),
  brass: () => std(0xbf9450, 0.32, 0.85),
  rust: () => std(0x5e4434, 0.8, 0.35),
  stand: () => std(0xdf5428, 0.55, 0.08),
  red: () => std(0xc4321c, 0.45, 0.1),
};

// Back faces of cut parts show as hatched orange: the "cut metal" of the sheet.
export const HATCH = new THREE.MeshBasicMaterial({
  color: 0xdf5428, side: THREE.BackSide, clippingPlanes: [cutPlane],
});
HATCH.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
    float st = step(0.55, fract((gl_FragCoord.x + gl_FragCoord.y) / 7.0));
    gl_FragColor.rgb = mix(vec3(0.87, 0.33, 0.16), vec3(0.97, 0.7, 0.56), st);`);
};

const v3 = (a) => new THREE.Vector3(...a);
const Y = new THREE.Vector3(0, 1, 0);

function cylGeo(r, h, axis = 'y', seg = 32, rTop = r) {
  const g = new THREE.CylinderGeometry(rTop, r, h, seg);
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  return g;
}
const rbox = (w, h, d, rad = 0.08, seg = 3) => new RoundedBoxGeometry(w, h, d, seg, rad);

function mesh(geo, mat, pos) {
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.set(...pos);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
const shells = [];
function shellMesh(geo, mat, pos) {
  mat.clippingPlanes = [cutPlane];
  const m = mesh(geo, mat, pos);
  m.userData.shell = true;
  const h = new THREE.Mesh(geo, HATCH);
  h.userData.hatch = true;
  h.visible = false;
  m.add(h);
  shells.push(m);
  return m;
}
function tubeMesh(points, r, mat) {
  const curve = new THREE.CatmullRomCurve3(points.map(v3));
  return mesh(new THREE.TubeGeometry(curve, 64, r, 12, false), mat);
}
function between(a, b, r, mat) {
  const A = v3(a), B = v3(b);
  const dir = B.clone().sub(A);
  const m = mesh(new THREE.CylinderGeometry(r, r, dir.length(), 20), mat);
  m.position.copy(A).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(Y, dir.normalize());
  return m;
}
function gearGeo(r, teeth, depth, toothH = 0.05, hole = 0.06) {
  const s = new THREE.Shape();
  const n = teeth * 4;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = i % 4 === 1 || i % 4 === 2 ? r + toothH : r;
    const x = rr * Math.cos(a), y = rr * Math.sin(a);
    i === 0 ? s.moveTo(x, y) : s.lineTo(x, y);
  }
  const h = new THREE.Path();
  h.absarc(0, 0, hole, 0, Math.PI * 2, true);
  s.holes.push(h);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 12 });
  g.translate(0, 0, -depth / 2);
  return g;
}
function camLobeGeo() {
  const s = new THREE.Shape();
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    const rr = 0.1 + 0.06 * Math.pow(Math.max(0, Math.cos(a)), 3);
    const x = rr * Math.cos(a), y = rr * Math.sin(a);
    i === 0 ? s.moveTo(x, y) : s.lineTo(x, y);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.08, bevelEnabled: false });
  g.translate(0, 0, -0.04);
  return g;
}
function lathe(profile, seg = 72) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  pts.push(pts[0].clone());
  const g = new THREE.LatheGeometry(pts, seg);
  g.rotateX(Math.PI / 2);
  return g;
}
class Helix extends THREE.Curve {
  constructor(r, len, turns) { super(); this.r = r; this.len = len; this.turns = turns; }
  getPoint(t, target = new THREE.Vector3()) {
    const a = t * this.turns * Math.PI * 2;
    return target.set(t * this.len, Math.cos(a) * this.r, Math.sin(a) * this.r);
  }
}
function dotSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.8)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function buildEngine() {
  const root = new THREE.Group();
  const parts = [];
  const grp = (pos) => {
    const g = new THREE.Group();
    g.position.set(...pos);
    return g;
  };
  // A part moves along `explode` in the exploded view and may carry a label.
  const add = (key, obj, o = {}) => {
    if (!o.fixed) root.add(obj);
    parts.push({
      key, obj, label: o.label, th: o.th, fixed: !!o.fixed,
      home: obj.position.clone(), explode: v3(o.explode || [0, 0, 0]), anchor: v3(o.anchor || [0, 0, 0]),
    });
    return obj;
  };

  // Test bench
  const stand = grp([0, 0, 0]);
  const sm = MAT.stand();
  for (const z of [-0.62, 0.62]) stand.add(mesh(new THREE.BoxGeometry(4.9, 0.12, 0.12), sm, [1.15, -1.28, z]));
  for (const x of [-1.25, 0.95, 3.55]) stand.add(mesh(new THREE.BoxGeometry(0.12, 0.12, 1.36), sm, [x, -1.28, 0]));
  for (const x of [-1.25, 3.55]) {
    for (const z of [-0.62, 0.62]) {
      const sx = Math.sign(x - 1.15), sz = Math.sign(z);
      const leg = mesh(new THREE.BoxGeometry(0.1, 1.0, 0.1), sm, [x + sx * 0.08, -1.82, z + sz * 0.08]);
      leg.rotation.z = sx * 0.16;
      leg.rotation.x = -sz * 0.16;
      stand.add(leg);
      stand.add(mesh(new THREE.BoxGeometry(0.32, 0.03, 0.32), sm, [x + sx * 0.16, -2.315, z + sz * 0.16]));
    }
  }
  for (const z of [-0.73, 0.73]) stand.add(mesh(new THREE.BoxGeometry(5.0, 0.08, 0.08), sm, [1.15, -2.0, z]));
  stand.traverse((o) => { o.userData.noBlueprint = true; });
  add('stand', stand, { label: 'Test bench', th: 'แท่นทดสอบ', anchor: [3.2, -1.28, 0.62] });

  // Crankcase
  const cc = grp([0.1, -0.1, 0]);
  cc.add(shellMesh(rbox(2.0, 1.7, 1.5, 0.14, 4), MAT.paint()));
  for (const z of [-0.78, 0.78]) cc.add(shellMesh(cylGeo(0.3, 0.1, 'z'), MAT.paint(), [-0.1, 0.1, z]));
  cc.add(mesh(cylGeo(0.09, 0.12), MAT.black(), [-0.6, 0.9, 0.4]));
  cc.add(mesh(new THREE.BoxGeometry(0.5, 0.26, 0.01), MAT.brass(), [-0.4, 0.25, -0.755]));
  for (const x of [-0.7, 0.8]) cc.add(mesh(new THREE.BoxGeometry(0.28, 0.1, 1.38), MAT.paintDark(), [x, -1.07, 0]));
  add('crankcase', cc, { label: 'Crankcase', th: 'ห้องข้อเหวี่ยง', anchor: [-0.6, 0.86, 0.2] });

  const sump = grp([0.1, -1.07, 0]);
  sump.add(shellMesh(rbox(1.7, 0.3, 1.2, 0.06, 3), MAT.paintDark()));
  sump.add(mesh(cylGeo(0.05, 0.06), MAT.steel(), [0.5, -0.17, 0.3]));
  add('sump', sump, { label: 'Oil sump', th: 'อ่างน้ำมันเครื่อง', explode: [0, -0.6, 0], anchor: [0.55, 0, 0.6] });

  // Cylinder and water jacket
  const jacket = grp([1.85, 0, 0]);
  jacket.add(shellMesh(rbox(1.7, 1.3, 1.3, 0.1, 3), MAT.paint()));
  for (const x of [-0.5, 0, 0.5]) jacket.add(shellMesh(rbox(0.06, 1.36, 1.36, 0.03, 2), MAT.paint(), [x, 0, 0]));
  add('jacket', jacket, { label: 'Cylinder & water jacket', th: 'เสื้อสูบและช่องน้ำ', explode: [0.45, 0, 0], anchor: [-0.25, 0.1, 0.68] });

  // Cylinder head, valves, injector
  const head = grp([2.93, 0, 0]);
  head.add(shellMesh(rbox(0.46, 1.3, 1.3, 0.06, 3), MAT.paintDark()));
  for (const y of [-0.55, 0.55]) for (const z of [-0.55, 0.55]) head.add(mesh(cylGeo(0.05, 0.1, 'x'), MAT.steel(), [0.26, y, z]));
  const valves = [];
  for (const [z, win] of [[-0.24, INTAKE], [0.24, EXHAUST]]) {
    const v = grp([0, -0.05, z]);
    v.add(mesh(cylGeo(0.03, 0.66, 'x'), MAT.steel(), [0.13, 0, 0]));
    v.add(mesh(cylGeo(0.13, 0.035, 'x'), MAT.steel(), [-0.212, 0, 0]));
    v.add(mesh(cylGeo(0.07, 0.02, 'x'), MAT.steel(), [0.42, 0, 0]));
    head.add(v);
    const spring = mesh(new THREE.TubeGeometry(new Helix(0.065, 0.17, 6), 96, 0.012, 6), MAT.steel(), [0.25, -0.05, z]);
    head.add(spring);
    valves.push({ v, spring, win });
  }
  head.add(between([-0.19, 0.22, 0], [0.05, 0.42, -0.6], 0.045, MAT.steel()));
  const injector = head.add(between([0.03, 0.4, -0.55], [0.08, 0.45, -0.8], 0.08, MAT.steel())).children.at(-1);
  const spray = mesh(new THREE.ConeGeometry(0.11, 0.3, 24, 1, true), new THREE.MeshBasicMaterial({
    color: 0xffd27a, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false,
  }));
  {
    const a = new THREE.Vector3(-0.2, 0.21, 0), b = new THREE.Vector3(-0.47, 0.0, 0);
    const dir = b.clone().sub(a);
    spray.position.copy(a).addScaledVector(dir, 0.5);
    spray.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
  }
  spray.castShadow = false;
  spray.userData.noBlueprint = true;
  head.add(spray);
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 16), new THREE.MeshBasicMaterial({
    color: 0xff8a3a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glow.position.set(-0.38, 0, 0);
  glow.userData.noBlueprint = true;
  head.add(glow);
  add('head', head, { label: 'Cylinder head', th: 'ฝาสูบ', explode: [1.0, 0, 0], anchor: [0, 0.45, 0.66] });
  add('valves', valves[1].v, { fixed: true, label: 'Valves', th: 'วาล์วไอดีและไอเสีย', anchor: [0.42, 0, 0] });
  add('injector', injector, { fixed: true, label: 'Injector', th: 'หัวฉีด', anchor: [0, 0, 0] });

  const rocker = grp([3.33, 0, 0]);
  rocker.add(shellMesh(rbox(0.3, 0.9, 0.9, 0.08, 3), MAT.paint()));
  rocker.add(mesh(cylGeo(0.06, 0.06, 'x'), MAT.steel(), [0.17, 0, 0]));
  rocker.add(mesh(new THREE.BoxGeometry(0.06, 0.05, 0.34), MAT.red(), [0.08, 0.47, 0.18]));
  add('rocker', rocker, { label: 'Valve cover & decompressor', th: 'ฝาครอบวาล์วและคันลดกำลังอัด', explode: [1.75, 0, 0], anchor: [0.08, 0.47, 0.3] });

  // Water hopper, radiator core and fuel tank stacked on top
  const hopper = grp([1.85, 1.0, 0]);
  hopper.add(shellMesh(rbox(2.05, 0.7, 1.4, 0.08, 3), MAT.paint()));
  hopper.add(mesh(cylGeo(0.16, 0.18), MAT.paint(), [0.78, 0.43, 0]));
  hopper.add(mesh(cylGeo(0.2, 0.06), MAT.black(), [0.78, 0.54, 0]));
  hopper.add(between([-0.9, 0.35, 0.55], [-0.9, 0.62, 0.55], 0.015, MAT.steel()));
  hopper.add(mesh(new THREE.SphereGeometry(0.05, 16, 12), MAT.red(), [-0.9, 0.64, 0.55]));
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x3a8ccc, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.6,
    clippingPlanes: [cutPlane], depthWrite: false,
  });
  const water = mesh(rbox(1.95, 0.5, 1.3, 0.05, 2), waterMat, [0, -0.05, 0]);
  water.userData.noBlueprint = true;
  water.visible = false;
  hopper.add(water);
  add('hopper', hopper, { label: 'Water hopper', th: 'ถังน้ำหล่อเย็น', explode: [0, 0.75, 0], anchor: [0.78, 0.57, 0] });

  const core = grp([1.6, 1.62, 0]);
  const fins = [];
  for (let i = 0; i < 23; i++) {
    const g = new THREE.BoxGeometry(0.014, 0.46, 1.24);
    g.translate(-0.66 + i * 0.06, 0, 0);
    fins.push(g);
  }
  const finMat = MAT.iron();
  finMat.clippingPlanes = [cutPlane];
  const finMesh = mesh(mergeGeometries(fins), finMat);
  core.add(finMesh);
  for (const y of [-0.26, 0.26]) core.add(shellMesh(new THREE.BoxGeometry(1.45, 0.04, 1.32), MAT.paint(), [0, y, 0]));
  for (const x of [-0.725, 0.725]) core.add(shellMesh(new THREE.BoxGeometry(0.04, 0.56, 1.32), MAT.paint(), [x, 0, 0]));
  add('core', core, { label: 'Radiator core', th: 'รังผึ้งระบายความร้อน', explode: [0, 1.45, 0], anchor: [0.725, 0.1, 0.4] });

  const tank = grp([1.6, 2.2, 0]);
  tank.add(shellMesh(rbox(1.75, 0.5, 1.15, 0.18, 5), MAT.cream()));
  tank.add(mesh(cylGeo(0.12, 0.08), MAT.brass(), [0.55, 0.28, 0]));
  tank.add(mesh(new THREE.BoxGeometry(0.08, 0.1, 0.08), MAT.brass(), [-0.82, -0.28, -0.3]));
  const bowl = mesh(cylGeo(0.07, 0.16), new THREE.MeshPhysicalMaterial({
    color: 0xf3e6b8, roughness: 0.08, transmission: 0.5, transparent: true, opacity: 0.7,
  }), [-0.82, -0.42, -0.3]);
  tank.add(bowl);
  tank.add(tubeMesh([[-0.82, -0.5, -0.3], [-0.86, -0.9, -0.7], [-0.85, -1.4, -0.95], [-0.85, -1.5, -0.95]], 0.018, MAT.black()));
  add('tank', tank, { label: 'Fuel tank', th: 'ถังน้ำมันโซล่า', explode: [0, 2.1, 0], anchor: [0, 0.25, 0.45] });

  // Fan shroud and duct over the flywheel
  const shroud = grp([0, 0, 0.98]);
  const sg = new THREE.CylinderGeometry(1.14, 1.14, 0.42, 48, 1, true, Math.PI / 2 + 0.35, Math.PI - 0.7);
  sg.rotateX(Math.PI / 2);
  const shroudMat = MAT.paint();
  shroudMat.side = THREE.DoubleSide;
  shroud.add(shellMesh(sg, shroudMat));
  const ring = new THREE.RingGeometry(0.35, 1.14, 48, 1, 0.35, Math.PI - 0.7);
  ring.translate(0, 0, 0.21);
  const ringMat = MAT.paint();
  ringMat.side = THREE.DoubleSide;
  shroud.add(shellMesh(ring, ringMat));
  shroud.add(shellMesh(rbox(0.5, 0.95, 0.38, 0.06, 3), MAT.paint(), [0.62, 1.2, 0]));
  shroud.add(shellMesh(rbox(1.45, 0.56, 0.22, 0.05, 3), MAT.paint(), [1.6, 1.62, -0.2]));
  add('shroud', shroud, { label: 'Fan shroud & duct', th: 'ฝาครอบพัดลมและท่อลม', explode: [0, 0.5, 1.4], anchor: [0.62, 1.4, 0.19] });

  // Flywheel with fan blades
  const fly = grp([0, 0, 0.98]);
  const fw = new THREE.Group();
  const flyMat = MAT.paintDark();
  flyMat.side = THREE.DoubleSide;
  fw.add(mesh(lathe([[0.14, -0.07], [0.86, -0.07], [0.86, -0.15], [1.02, -0.15], [1.02, 0.15], [0.86, 0.15], [0.86, 0.07], [0.22, 0.07], [0.22, 0.22], [0.14, 0.22]]), flyMat));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const b = mesh(new THREE.BoxGeometry(0.46, 0.05, 0.13), flyMat, [Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0.13]);
    b.rotation.z = a;
    b.rotation.x = 0.35;
    fw.add(b);
  }
  fw.add(mesh(new THREE.BoxGeometry(0.02, 0.07, 0.31), MAT.red(), [1.03, 0, 0]));
  fw.add(mesh(cylGeo(0.12, 0.1, 'z'), MAT.steel(), [0, 0, 0.25]));
  fly.add(fw);
  add('flywheel', fly, { label: 'Flywheel fan', th: 'ล้อช่วยแรงพร้อมใบพัด', explode: [0, 0, 1.5], anchor: [-0.7, -0.6, 0.15] });

  const pulley = grp([0, 0, -0.98]);
  const pw = new THREE.Group();
  pw.add(mesh(lathe([[0.1, -0.12], [0.42, -0.12], [0.42, -0.09], [0.33, -0.02], [0.33, 0.02], [0.42, 0.09], [0.42, 0.12], [0.1, 0.12]]), Object.assign(MAT.iron(), { side: THREE.DoubleSide })));
  pw.add(mesh(new THREE.BoxGeometry(0.06, 0.2, 0.08), MAT.steel(), [0, 0, -0.16]));
  pulley.add(pw);
  add('pulley', pulley, { label: 'Belt pulley', th: 'มู่เล่ขับสายพาน', explode: [0, 0, -1.2], anchor: [0, 0.42, 0] });

  // Crankshaft, rod, piston
  const crank = new THREE.Group();
  crank.add(mesh(cylGeo(0.13, 2.0, 'z'), MAT.steel()));
  for (const z of [-0.22, 0.22]) {
    crank.add(mesh(new THREE.BoxGeometry(0.73, 0.34, 0.1), MAT.iron(), [0.245, 0, z]));
    const cw = new THREE.CylinderGeometry(0.42, 0.42, 0.1, 32, 1, false, Math.PI, Math.PI);
    cw.rotateX(Math.PI / 2);
    crank.add(mesh(cw, MAT.iron(), [0, 0, z]));
  }
  crank.add(mesh(cylGeo(0.12, 0.34, 'z'), MAT.steel(), [R, 0, 0]));
  crank.add(mesh(gearGeo(0.2, 18, 0.1), MAT.brass(), [0, 0, -0.55]));
  add('crank', crank, { label: 'Crankshaft', th: 'เพลาข้อเหวี่ยง', anchor: [0, 0, 0.6] });

  const rod = new THREE.Group();
  rod.add(mesh(cylGeo(0.17, 0.16, 'z'), MAT.steel()));
  rod.add(mesh(new THREE.BoxGeometry(L - 0.3, 0.12, 0.09), MAT.steel(), [L / 2, 0, 0]));
  rod.add(mesh(cylGeo(0.1, 0.12, 'z'), MAT.steel(), [L, 0, 0]));
  add('rod', rod, { label: 'Connecting rod', th: 'ก้านสูบ', anchor: [L * 0.5, 0.06, 0.05] });

  const piston = new THREE.Group();
  piston.add(mesh(cylGeo(0.44, 0.66, 'x', 40), MAT.alu()));
  piston.add(mesh(cylGeo(0.2, 0.012, 'x'), MAT.iron(), [0.334, 0, 0]));
  for (const x of [0.12, 0.19, 0.26]) piston.add(mesh(cylGeo(0.445, 0.025, 'x', 40), MAT.black(), [x, 0, 0]));
  piston.add(mesh(cylGeo(0.09, 0.8, 'z'), MAT.steel()));
  add('piston', piston, { label: 'Piston', th: 'ลูกสูบ', anchor: [0.1, 0.44, 0] });

  const cam = grp([0.506, -0.424, 0]);
  const camRot = new THREE.Group();
  camRot.add(mesh(gearGeo(0.42, 36, 0.1), MAT.brass(), [0, 0, -0.55]));
  camRot.add(mesh(cylGeo(0.06, 0.9, 'z'), MAT.steel(), [0, 0, -0.15]));
  for (const z of [-0.2, 0.05]) camRot.add(mesh(camLobeGeo(), MAT.iron(), [0, 0, z]));
  cam.add(camRot);
  add('cam', cam, { label: 'Camshaft & timing gear', th: 'เพลาลูกเบี้ยวและเฟืองไทม์มิ่ง', explode: [0, -0.35, -1.0], anchor: [0.3, -0.3, -0.55] });

  // Fuel injection, intake and exhaust on the -z side
  const pump = grp([0.75, 0.45, -0.95]);
  pump.add(mesh(rbox(0.34, 0.44, 0.28, 0.04, 2), MAT.black()));
  pump.add(mesh(cylGeo(0.05, 0.12), MAT.steel(), [0, 0.28, 0]));
  pump.add(mesh(new THREE.BoxGeometry(0.3, 0.3, 0.08), MAT.black(), [0, 0, 0.17]));
  pump.add(mesh(new THREE.BoxGeometry(0.04, 0.16, 0.04), MAT.red(), [-0.19, 0.1, -0.05]));
  add('pump', pump, { label: 'Injection pump', th: 'ปั๊มหัวฉีด', explode: [0, 0.5, -0.8], anchor: [0, 0.22, -0.14] });

  const hp = tubeMesh([[0.75, 0.73, -0.95], [0.82, 0.85, -1.08], [1.3, 0.25, -1.12], [2.6, 0.15, -1.0], [3.01, 0.45, -0.8]], 0.02, MAT.steel());
  add('hpline', hp, { label: 'High-pressure line', th: 'ท่อน้ำมันแรงดันสูง', explode: [0, 0.25, -1.0], anchor: [1.9, 0.18, -1.08] });

  const cleaner = grp([0.15, 1.25, -0.5]);
  cleaner.add(mesh(cylGeo(0.27, 0.6), MAT.black()));
  cleaner.add(mesh(cylGeo(0.29, 0.18), MAT.paintDark(), [0, -0.36, 0]));
  cleaner.add(mesh(cylGeo(0.3, 0.06), MAT.black(), [0, 0.33, 0]));
  cleaner.add(mesh(new THREE.BoxGeometry(0.22, 0.05, 0.04), MAT.steel(), [0, 0.39, 0]));
  add('cleaner', cleaner, { label: 'Oil-bath air cleaner', th: 'หม้อกรองอากาศแบบอ่างน้ำมัน', explode: [-0.3, 0.9, -0.5], anchor: [0, 0.36, 0.2] });

  const intake = tubeMesh([[0.15, 0.95, -0.74], [0.35, 0.78, -0.88], [1.2, 0.66, -0.88], [2.3, 0.52, -0.84], [2.75, 0.4, -0.66]], 0.07, MAT.black());
  add('intake', intake, { label: 'Intake pipe', th: 'ท่อไอดี', explode: [0, 0.4, -0.9], anchor: [1.6, 0.66, -0.88] });

  const muffler = grp([2.0, -0.45, -1.05]);
  muffler.add(mesh(cylGeo(0.2, 1.0, 'x'), MAT.rust()));
  for (const x of [-0.5, 0.5]) muffler.add(mesh(cylGeo(0.21, 0.03, 'x'), MAT.black(), [x, 0, 0]));
  muffler.add(tubeMesh([[0.95, 0.15, 0.4], [0.95, 0.08, 0.18], [0.7, 0.02, 0.02], [0.45, 0, 0]], 0.06, MAT.rust()));
  muffler.add(between([-0.5, 0, 0], [-0.75, -0.25, -0.1], 0.06, MAT.rust()));
  add('muffler', muffler, { label: 'Muffler', th: 'หม้อพักไอเสีย', explode: [0.4, -0.35, -1.2], anchor: [0, 0.2, 0] });

  // Cooling-view particles: water loop and fan air
  const sprite = dotSprite();
  const waterCurve = new THREE.CatmullRomCurve3([
    [1.2, -0.45, 0.45], [2.4, -0.45, 0.4], [2.55, 0.3, 0.45], [2.3, 0.95, 0.3], [1.9, 1.55, 0.1],
    [1.2, 1.7, -0.1], [1.0, 1.0, -0.35], [1.15, 0.2, -0.5], [1.2, -0.45, -0.2],
  ].map(v3), true);
  const NW = 220;
  const wPos = new Float32Array(NW * 3), wCol = new Float32Array(NW * 3);
  const wJit = Array.from({ length: NW }, () => new THREE.Vector3().randomDirection().multiplyScalar(Math.random() * 0.12));
  const wGeo = new THREE.BufferGeometry();
  wGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
  wGeo.setAttribute('color', new THREE.BufferAttribute(wCol, 3));
  const waterPts = new THREE.Points(wGeo, new THREE.PointsMaterial({
    size: 0.15, map: sprite, vertexColors: true, transparent: true, depthWrite: false,
  }));
  waterPts.visible = false;
  waterPts.frustumCulled = false;
  root.add(waterPts);

  const NA = 160;
  const aPos = new Float32Array(NA * 3);
  const aSeed = Array.from({ length: NA }, () => [0.95 + Math.random() * 1.3, 1.42 + Math.random() * 0.4, Math.random()]);
  const aGeo = new THREE.BufferGeometry();
  aGeo.setAttribute('position', new THREE.BufferAttribute(aPos, 3));
  const airPts = new THREE.Points(aGeo, new THREE.PointsMaterial({
    size: 0.09, map: sprite, color: 0x6f86a0, transparent: true, opacity: 0.9, depthWrite: false,
  }));
  airPts.visible = false;
  airPts.frustumCulled = false;
  root.add(airPts);

  const NS = 40;
  const sPos = new Float32Array(NS * 3);
  const sSeed = Array.from({ length: NS }, () => [Math.random(), (Math.random() - 0.5) * 0.2, (Math.random() - 0.5) * 0.2]);
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  const steam = new THREE.Points(sGeo, new THREE.PointsMaterial({
    size: 0.3, map: sprite, color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false,
  }));
  steam.visible = false;
  steam.frustumCulled = false;
  root.add(steam);

  let waterT = 0, airT = 0, steamT = 0;
  const hot = new THREE.Color(0xe8642c), cool = new THREE.Color(0x3a8ccc), tmp = new THREE.Color();
  const P = new THREE.Vector3();
  let mode = 'painted';

  function setMode(next) {
    mode = next;
    const cut = mode === 'cutaway', ghost = mode === 'cooling';
    cutPlane.constant = cut ? 0 : 50;
    root.traverse((o) => { if (o.userData.hatch) o.visible = cut; });
    for (const m of [...shells, finMesh]) {
      m.material.transparent = ghost;
      m.material.opacity = ghost ? 0.12 : 1;
      m.material.depthWrite = !ghost;
      m.material.needsUpdate = true;
    }
    water.visible = cut || ghost;
    waterMat.opacity = ghost ? 0.3 : 0.6;
    fw.traverse((o) => {
      if (!o.isMesh) return;
      o.material.transparent = cut;
      o.material.opacity = cut ? 0.25 : 1;
      o.material.depthWrite = !cut;
      o.material.needsUpdate = true;
    });
    waterPts.visible = airPts.visible = ghost;
  }

  const ease = (t) => t * t * (3 - 2 * t);

  function update(s) {
    const { theta, phi, burn, explode, rpm, dt, boiling, temp } = s;
    const e = ease(explode);
    for (const p of parts) if (!p.fixed) p.obj.position.copy(p.home).addScaledVector(p.explode, e);

    crank.rotation.z = theta;
    fw.rotation.z = theta;
    pw.rotation.z = theta;
    camRot.rotation.z = -theta / 2;
    const xp = pistonX(theta);
    piston.position.x = xp;
    const cx = R * Math.cos(theta), cy = R * Math.sin(theta);
    rod.position.set(cx, cy, 0);
    rod.rotation.z = Math.atan2(-cy, xp - cx);
    for (const { v, spring, win } of valves) {
      const lift = valveLift(phi, win[0], win[1]);
      v.position.x = -lift;
      spring.scale.x = (0.17 - lift) / 0.17;
    }
    const injecting = burn > 0 && phi >= INJECT[0] && phi <= INJECT[1] && explode < 0.05;
    spray.visible = injecting;
    if (injecting) spray.scale.setScalar(0.6 + 0.6 * burn);
    const pulse = phi > 355 && phi < 470 ? Math.exp(-Math.pow((phi - 372) / 22, 2)) : 0;
    glow.material.opacity = explode < 0.05 ? burn * pulse * 0.9 : 0;
    glow.scale.setScalar(0.6 + burn * pulse);

    if (mode === 'cooling') {
      waterT = (waterT + dt * (0.03 + Math.max(0, temp - 24) * 0.002 + rpm * 0.00003)) % 1;
      for (let i = 0; i < NW; i++) {
        const t = (i / NW + waterT) % 1;
        waterCurve.getPointAt(t, P).add(wJit[i]);
        wPos.set([P.x, P.y, P.z], i * 3);
        const heat = t < 0.5 ? Math.min(1, t / 0.2) : Math.max(0, 1 - (t - 0.5) / 0.15);
        tmp.copy(cool).lerp(hot, heat * Math.min(1, (temp - 20) / 50));
        wCol.set([tmp.r, tmp.g, tmp.b], i * 3);
      }
      wGeo.attributes.position.needsUpdate = true;
      wGeo.attributes.color.needsUpdate = true;
      airT = (airT + dt * rpm * 0.0004) % 1;
      for (let i = 0; i < NA; i++) {
        const [x, y, off] = aSeed[i];
        const t = (off + airT) % 1;
        aPos.set([x, y + Math.sin(t * 9 + off * 20) * 0.03, 1.1 - t * 2.6], i * 3);
      }
      aGeo.attributes.position.needsUpdate = true;
      airPts.visible = rpm > 30;
    }
    steam.visible = boiling && explode < 0.05;
    if (steam.visible) {
      steamT = (steamT + dt * 0.35) % 1;
      for (let i = 0; i < NS; i++) {
        const [off, dx, dz] = sSeed[i];
        const t = (off + steamT) % 1;
        sPos.set([2.63 + dx + t * 0.3, 1.58 + t * 1.6, dz + t * 0.2], i * 3);
      }
      sGeo.attributes.position.needsUpdate = true;
    }
  }

  return { root, parts, setMode, update };
}
