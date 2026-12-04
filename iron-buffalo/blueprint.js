// Four orthographic drawings of the live model: front, side, plan and a section.
// One offscreen renderer draws each view and copies it into that figure's canvas.
import * as THREE from 'three';

const INK = 0x2346a0;

const FILL = new THREE.MeshBasicMaterial({ color: 0xd7e3f4, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
FILL.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
    vec2 q = mod(gl_FragCoord.xy, 4.0);
    float d = step(q.x, 1.2) * step(q.y, 1.2);
    gl_FragColor.rgb = mix(vec3(0.86, 0.9, 0.97), vec3(0.2, 0.33, 0.68), d * 0.5);`);
};
const HULL = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
HULL.onBeforeCompile = (s) => {
  s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    transformed += normalize(normal) * 0.018;`);
};
const LINE = new THREE.LineBasicMaterial({ color: INK });
const CUT = new THREE.MeshBasicMaterial({ color: 0xdf5428, side: THREE.BackSide });
CUT.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
    float st = step(0.72, fract((gl_FragCoord.x + gl_FragCoord.y) / 6.0));
    gl_FragColor.rgb = mix(vec3(0.99, 0.88, 0.82), vec3(0.87, 0.33, 0.16), st);`);
};

const VIEWS = {
  front: { dir: [1, 0, 0], up: [0, 1, 0], span: (s) => [s.z, s.y] },
  side: { dir: [0, 0, 1], up: [0, 1, 0], span: (s) => [s.x, s.y] },
  plan: { dir: [0, 1, 0], up: [0, 0, -1], span: (s) => [s.x, s.z] },
  section: { dir: [0, 0, 1], up: [0, 1, 0], span: (s) => [s.x, s.y] },
};

function worldVisible(o) {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

export class Blueprints {
  constructor(root, figures) {
    this.figures = figures; // [{ canvas, view }]
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(1);
    this.scene = new THREE.Scene();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
    this.pairs = [];
    this.box = new THREE.Box3();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || o.userData.hatch || o.userData.noBlueprint) return;
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.add(new THREE.Mesh(o.geometry, FILL));
      g.add(new THREE.Mesh(o.geometry, HULL));
      g.add(new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 35), LINE));
      const cut = new THREE.Mesh(o.geometry, CUT);
      cut.visible = false;
      g.add(cut);
      this.scene.add(g);
      this.pairs.push({ o, g, cut });
    });
  }

  render() {
    const first = this.figures[0].canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(first.clientWidth * dpr), H = Math.round(first.clientHeight * dpr);
    if (!W || !H) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== W || size.y !== H) this.renderer.setSize(W, H, false);

    this.box.makeEmpty();
    for (const p of this.pairs) {
      p.g.matrix.copy(p.o.matrixWorld);
      p.g.matrixWorldNeedsUpdate = true;
      p.g.visible = worldVisible(p.o);
      if (p.g.visible) this.box.expandByObject(p.o, false);
    }
    const c = this.box.getCenter(new THREE.Vector3());
    const s = this.box.getSize(new THREE.Vector3());
    const aspect = W / H;

    for (const { canvas, view } of this.figures) {
      const v = VIEWS[view];
      const [sw, sh] = v.span(s);
      const halfH = (Math.max(sw / aspect, sh) * 1.14) / 2;
      const cam = new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, 0.1, 60);
      cam.position.copy(c).addScaledVector(new THREE.Vector3(...v.dir), 25);
      cam.up.set(...v.up);
      cam.lookAt(c);
      const section = view === 'section';
      this.renderer.clippingPlanes = section ? [this.plane] : [];
      for (const p of this.pairs) p.cut.visible = section;
      this.renderer.render(this.scene, cam);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(this.renderer.domElement, 0, 0);
    }
  }
}
