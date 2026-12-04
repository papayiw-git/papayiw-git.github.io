import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildEngine } from './model.js';
import { Sim, pressure, cylVolume } from './sim.js';
import { Tach, CycleDial, IndicatorDiagram, Recorder } from './instruments.js';
import { Blueprints } from './blueprint.js';
import { Sound } from './sound.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const canvas = $('gl');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.localClippingEnabled = true;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;

const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.7;

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
const HOME = { pos: new THREE.Vector3(7.4, 3.9, 8.6), target: new THREE.Vector3(1.05, 0.05, 0) };
camera.position.copy(HOME.pos);
const controls = new OrbitControls(camera, canvas);
controls.target.copy(HOME.target);
controls.enableDamping = true;
controls.minDistance = 4;
controls.maxDistance = 24;
controls.maxPolarAngle = Math.PI * 0.53;

scene.add(new THREE.HemisphereLight(0xfff8ee, 0x8a8070, 0.7));
const key = new THREE.DirectionalLight(0xffffff, 2.1);
key.position.set(5, 10, 7);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
scene.add(key);
const rim = new THREE.DirectionalLight(0xdfe8ff, 0.6);
rim.position.set(-6, 3, -4);
scene.add(rim);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.16 }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = -2.33;
ground.receiveShadow = true;
scene.add(ground);

const engine = buildEngine();
scene.add(engine.root);

const sim = new Sim();
const sound = new Sound();
const tach = new Tach($('tach'));
const cycle = new CycleDial($('cycle'));
const pv = new IndicatorDiagram($('pv'), pressure, cylVolume);
const recorder = new Recorder($('rec'));
const blueprints = new Blueprints(engine.root, [...document.querySelectorAll('.bp canvas')].map((c) => ({ canvas: c, view: c.dataset.view })));

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = camera.aspect < 1 ? Math.min(58, 30 / camera.aspect) : 30;
  camera.updateProjectionMatrix();
  pv.draw();
  recorder.draw();
  blueprints.render();
}
new ResizeObserver(resize).observe(stage);

// Exploded-view labels with leader lines
const labelLayer = $('labels');
const leaders = $('leaders');
const labelled = engine.parts.filter((p) => p.label);
for (const p of labelled) {
  const d = document.createElement('div');
  d.className = 'lbl';
  d.innerHTML = `<b>${p.label}</b><span class="th">${p.th}</span>`;
  labelLayer.appendChild(d);
  p.el = d;
  p.line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  p.dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  p.dot.setAttribute('r', 2.5);
  leaders.append(p.line, p.dot);
}
const tmpV = new THREE.Vector3();
function placeLabels(alpha) {
  labelLayer.style.opacity = alpha;
  leaders.style.opacity = alpha;
  if (alpha < 0.01) return;
  const w = stage.clientWidth, h = stage.clientHeight;
  const ctr = camera.position.clone().sub(controls.target);
  for (const p of labelled) {
    p.obj.localToWorld(tmpV.copy(p.anchor));
    const facing = tmpV.clone().sub(controls.target).dot(ctr) > -2;
    tmpV.project(camera);
    const x = (tmpV.x * 0.5 + 0.5) * w, y = (-tmpV.y * 0.5 + 0.5) * h;
    let dx = x - w / 2, dy = y - h / 2;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    const lx = Math.min(w - 8, Math.max(8, x + dx * 46)), ly = Math.min(h - 14, Math.max(14, y + dy * 30));
    p.el.style.left = `${lx}px`;
    p.el.style.top = `${ly}px`;
    p.el.classList.toggle('l', dx < 0);
    p.el.style.visibility = facing ? 'visible' : 'hidden';
    p.line.setAttribute('x1', x); p.line.setAttribute('y1', y);
    p.line.setAttribute('x2', lx); p.line.setAttribute('y2', ly);
    p.dot.setAttribute('cx', x); p.dot.setAttribute('cy', y);
    p.line.style.visibility = p.dot.style.visibility = facing ? 'visible' : 'hidden';
  }
}

// Controls
let mode = 'painted';
let slow = false;
const NOTES = {
  painted: ['Cold and still. Press CRANK and swing it over by hand.',
    'Running. Only every second turn of the crank is a power stroke; the heavy flywheel carries it through the other three.'],
  cutaway: ['Cut through the cylinder axis; orange marks cut iron. Start it to watch the valves and the piston.',
    'Cut through the cylinder axis. Diesel sprays into the bowl in the piston crown just before top dead centre.'],
  cooling: ['No water pump. Hot water rises out of the jacket into the hopper and sinks back as it cools.',
    'Orange is hot water, blue is cooled. The flywheel fan pushes air through the core; in the field the hopper is topped up from the paddy.'],
  exploded: ['Each part pulled straight back along the way it is fitted.',
    'Each part pulled straight back along the way it is fitted. The crank, rod and piston keep turning in place.'],
};
function noteText() {
  if (sim.state === 'off' && sim.stalled) return 'Stalled. The brake asked for more torque than one cylinder can give. Ease the brake and crank it again.';
  if (sim.state === 'cranking') return 'Swinging it over by hand with the decompression lever held. It catches once the flywheel has speed.';
  if (sim.state === 'stopping') return 'Fuel cut. The flywheel runs down against compression and friction.';
  if (sim.state === 'running' && sim.waterT >= 99.5) return 'The hopper is boiling. That is how this engine sheds heat under load; keep it topped up.';
  return NOTES[mode][sim.state === 'running' ? 1 : 0];
}

const crankBtn = $('crank');
// Pull the camera back (and back in) along its current line when the parts fly apart.
let camTween = null;
function frameFor(exploded) {
  const dir = camera.position.clone().sub(controls.target).normalize();
  const target = exploded ? HOME.target.clone().add(new THREE.Vector3(0.6, 0.7, 0)) : HOME.target.clone();
  const dist = HOME.pos.distanceTo(HOME.target) * (exploded ? 1.55 : 1);
  camTween = { t: 0, p0: camera.position.clone(), t0: controls.target.clone(), p1: target.clone().addScaledVector(dir, dist), t1: target };
}
function stepCamera(dt) {
  if (!camTween) return;
  camTween.t = Math.min(1, camTween.t + dt / 0.9);
  const k = camTween.t * camTween.t * (3 - 2 * camTween.t);
  camera.position.lerpVectors(camTween.p0, camTween.p1, k);
  controls.target.lerpVectors(camTween.t0, camTween.t1, k);
  if (camTween.t >= 1) camTween = null;
}
controls.addEventListener('start', () => { camTween = null; });

function setMode(next) {
  if ((next === 'exploded') !== (mode === 'exploded')) frameFor(next === 'exploded');
  mode = next;
  engine.setMode(next);
  for (const b of document.querySelectorAll('.modes button')) b.setAttribute('aria-pressed', b.dataset.mode === next);
}
for (const b of document.querySelectorAll('.modes button')) b.addEventListener('click', () => setMode(b.dataset.mode));

function toggleEngine() {
  sound.ensure();
  sim.toggle();
}
crankBtn.addEventListener('click', toggleEngine);

const throttle = $('throttle'), load = $('load');
const showThrottle = () => { sim.throttle = throttle.value / 100; $('throttle-v').textContent = `${Math.round(700 + sim.throttle * 1700)} rpm`; };
const showLoad = () => { sim.load = load.value / 100; $('load-v').textContent = `${load.value}%`; };
throttle.addEventListener('input', showThrottle);
load.addEventListener('input', showLoad);
showThrottle();
showLoad();

const slowBtn = $('slow'), soundBtn = $('sound');
function setSlow(v) { slow = v; slowBtn.setAttribute('aria-pressed', v); }
slowBtn.addEventListener('click', () => setSlow(!slow));
soundBtn.addEventListener('click', () => {
  sound.ensure();
  sound.on = !sound.on;
  soundBtn.setAttribute('aria-pressed', sound.on);
  soundBtn.querySelector('em').textContent = sound.on ? 'on' : 'off';
});
$('reset').addEventListener('click', () => {
  camera.position.copy(HOME.pos);
  controls.target.copy(HOME.target);
  if (mode === 'exploded') frameFor(true);
});
window.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return;
  if (e.code === 'Space') { e.preventDefault(); toggleEngine(); }
  const modes = ['painted', 'cutaway', 'cooling', 'exploded'];
  if (e.key >= '1' && e.key <= '4') setMode(modes[+e.key - 1]);
  if (e.key === 's' || e.key === 'S') setSlow(!slow);
});

const out = {
  rpm: $('r-rpm'), torque: $('r-torque'), power: $('r-power'), fuel: $('r-fuel'), water: $('r-water'), exhaust: $('r-exhaust'),
};
const note = $('note');
let lastNote = '';
let lastState = '';

// Main loop
let last = performance.now();
let theta = 0, prevPhi = 0, explode = 0, bpTimer = 0, recTimer = 0;
const crossed = (a, b, x) => (b >= a ? a < x && b >= x : a < x || b >= x);

function frame(now) {
  const dtReal = Math.min(0.05, (now - last) / 1000);
  last = now;
  const dt = dtReal * (slow ? 1 / 25 : 1);
  sim.step(dt);
  theta = (theta + ((sim.rpm / 60) * 2 * Math.PI * dt)) % (4 * Math.PI);
  const phi = (theta * 180) / Math.PI;
  if (sim.rpm > 30 && crossed(prevPhi, phi, 360)) {
    if (sim.burn > 0) sound.thump(Math.min(1, sim.burn * 1.6), sim.rpm);
    else sound.puff(sim.rpm);
  }
  prevPhi = phi;
  explode += ((mode === 'exploded' ? 1 : 0) - explode) * Math.min(1, dtReal * 3.5);
  if (Math.abs(explode - Math.round(explode)) < 0.001) explode = Math.round(explode);

  engine.update({ theta, phi, burn: sim.burn, explode, rpm: sim.rpm, dt, temp: sim.waterT, boiling: sim.state === 'running' && sim.waterT >= 99.5 });
  stepCamera(dtReal);
  controls.update();
  renderer.render(scene, camera);
  placeLabels(Math.max(0, explode * 1.4 - 0.4));

  tach.set(sim.rpm, sim.hours);
  cycle.set(phi);
  if (sim.rpm > 0.5) pv.push(phi, sim.burn);
  pv.draw();
  recTimer += dtReal;
  if (recTimer >= 0.1) { recorder.push(sim.rpm, sim.power); recTimer = 0; }
  bpTimer += dtReal;
  if (bpTimer >= 0.25) { blueprints.render(); bpTimer = 0; }

  out.rpm.textContent = Math.round(sim.rpm);
  out.torque.textContent = sim.torque.toFixed(1);
  out.power.textContent = sim.power.toFixed(1);
  out.fuel.textContent = sim.fuelRate.toFixed(2);
  out.water.textContent = Math.round(sim.waterT);
  out.exhaust.textContent = Math.round(sim.exhaustT);

  const text = noteText();
  if (text !== lastNote) { note.textContent = text; lastNote = text; }
  if (sim.state !== lastState) {
    lastState = sim.state;
    const on = sim.state === 'running' || sim.state === 'cranking';
    crankBtn.setAttribute('aria-pressed', on);
    $('crank-label').textContent = on ? 'Stop' : 'Crank';
  }
  requestAnimationFrame(frame);
}

setMode('painted');
resize();
requestAnimationFrame(frame);
