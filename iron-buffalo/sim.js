// Engine physics for the sheet: crank kinematics, the four-stroke cycle and a
// governed single-cylinder diesel on a brake. Units: 1 scene unit = 100 mm.

export const R = 0.48;           // crank radius (96 mm stroke)
export const L = 1.6;            // connecting rod length
export const X_TDC = R + L;      // piston pin position at top dead centre
export const CR = 18;            // compression ratio
export const VD = 638;           // swept volume, cc (92 x 96 mm)
export const VC = VD / (CR - 1); // clearance volume, cc
export const VMAX = VC + VD;

export function pistonX(theta) {
  const s = R * Math.sin(theta);
  return R * Math.cos(theta) + Math.sqrt(L * L - s * s);
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// phi is crank angle over the 720 degree cycle: 0 = TDC at the start of intake,
// 360 = TDC at the end of compression (firing).
export function cylVolume(phi) {
  const th = (phi * Math.PI) / 180;
  return VC + (VD * (X_TDC - pistonX(th))) / (2 * R);
}

export function pressure(phi, burn) {
  const d = ((phi % 720) + 720) % 720;
  const p0 = 0.95;
  if (d < 180) return p0;
  if (d < 540) {
    const motored = p0 * Math.pow(VMAX / cylVolume(d), 1.35);
    let p = motored * (1 + 0.65 * burn * smooth(348, 368, d));
    const blow = smooth(500, 540, d);
    return p * (1 - blow) + 1.1 * blow;
  }
  return 1.1 - 0.12 * smooth(540, 580, d);
}

// Valve lift in scene units for a window that may wrap past 720.
export function valveLift(phi, open, close, max = 0.09) {
  const span = (close - open + 720) % 720;
  const x = (phi - open + 720) % 720;
  return x > span ? 0 : max * Math.sin((Math.PI * x) / span);
}
export const INTAKE = [710, 200];
export const EXHAUST = [500, 10];
export const INJECT = [348, 372];

const J = 0.35;                       // flywheel + crank inertia, kg m^2
const K = 60 / (2 * Math.PI * J);     // rpm per second per N m

export class Sim {
  constructor() {
    this.state = 'off';      // off | cranking | running | stopping
    this.rpm = 0;
    this.throttle = 0;       // 0..1, sets governed speed 700..2400
    this.load = 0;           // 0..1, PTO brake share of available torque
    this.burn = 0;           // fuel rack position 0..1
    this.engineTorque = 0;
    this.torque = 0;         // brake torque, N m
    this.power = 0;          // brake power, hp
    this.fuelRate = 0;       // l/h
    this.waterT = 24;
    this.exhaustT = 24;
    this.hours = 1247.3;
    this.crankT = 0;
    this.stalled = false;
  }

  tmax(rpm) {
    const x = (rpm - 1700) / 1200;
    return Math.max(0, 36 * (1 - 0.35 * x * x));
  }

  toggle() {
    if (this.state === 'off') {
      this.state = 'cranking';
      this.crankT = 0;
      this.stalled = false;
    } else if (this.state === 'cranking' || this.state === 'running') {
      this.state = 'stopping';
    }
  }

  step(dt) {
    const target = 700 + this.throttle * 1700;
    let fuel = 0;
    if (this.state === 'cranking') {
      this.crankT += dt;
      this.rpm += (300 - this.rpm) * Math.min(1, dt * 3);
      if (this.crankT > 1.4 && this.rpm > 220) this.state = 'running';
    } else if (this.state === 'running') {
      fuel = Math.min(1, Math.max(0, 0.1 + 0.004 * (target - this.rpm)));
    }
    this.burn = fuel;
    const te = fuel * this.tmax(this.rpm);
    const tl = this.state === 'running' ? this.load * 0.9 * this.tmax(this.rpm) : 0;
    let friction = this.rpm > 0.5 ? 1.8 + this.rpm * 0.0018 : 0;
    if (this.state === 'stopping') friction += 4;
    if (this.state !== 'cranking') this.rpm = Math.max(0, this.rpm + (te - tl - friction) * K * dt);

    if (this.state === 'running' && this.rpm < 280) {
      this.state = 'off';
      this.stalled = this.load > 0.05;
    }
    if (this.state === 'stopping' && this.rpm < 1) {
      this.state = 'off';
      this.rpm = 0;
    }

    const w = (this.rpm * 2 * Math.PI) / 60;
    this.engineTorque = te;
    this.torque = tl;
    this.power = (tl * w) / 745.7;
    const kw = (te * w) / 1000;
    this.fuelRate = this.state === 'running' ? (kw * 0.24 + 0.12) / 0.84 : 0;

    const running = this.state === 'running';
    const waterTarget = running ? 46 + 9 * kw : 24;
    this.waterT += (waterTarget - this.waterT) * Math.min(1, dt / (running ? 40 : 220));
    this.waterT = Math.min(100, this.waterT);
    const exTarget = running ? 120 + 430 * fuel : 24;
    this.exhaustT += (exTarget - this.exhaustT) * Math.min(1, dt / (running ? 4 : 60));
    if (running) this.hours += dt / 3600;
  }
}
