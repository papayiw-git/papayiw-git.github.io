// Gauges on the right of the sheet. All read the same Sim each frame.
const NS = 'http://www.w3.org/2000/svg';

function el(parent, tag, attrs = {}, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  parent.appendChild(e);
  return e;
}
const polar = (cx, cy, r, deg) => [cx + r * Math.sin((deg * Math.PI) / 180), cy - r * Math.cos((deg * Math.PI) / 180)];
function arc(cx, cy, r1, r2, a1, a2) {
  const large = a2 - a1 > 180 ? 1 : 0;
  const [x1, y1] = polar(cx, cy, r2, a1), [x2, y2] = polar(cx, cy, r2, a2);
  const [x3, y3] = polar(cx, cy, r1, a2), [x4, y4] = polar(cx, cy, r1, a1);
  return `M${x1} ${y1}A${r2} ${r2} 0 ${large} 1 ${x2} ${y2}L${x3} ${y3}A${r1} ${r1} 0 ${large} 0 ${x4} ${y4}Z`;
}
function tokens() {
  const cs = getComputedStyle(document.documentElement);
  const g = (n) => cs.getPropertyValue(n).trim();
  return { ink: g('--ink'), ink2: g('--ink-2'), ink3: g('--ink-3'), rule: g('--rule'), accent: g('--accent'), mono: g('--mono'), serif: g('--serif') };
}
function fitCanvas(c) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [ctx, w, h];
}

export class Tach {
  constructor(svg) {
    const C = 100;
    this.v = 0;
    const ang = (v) => -120 + (240 * v) / 3000;
    el(svg, 'circle', { cx: C, cy: C, r: 94, fill: 'var(--dial)', stroke: 'var(--ink)', 'stroke-width': 1.6 });
    el(svg, 'circle', { cx: C, cy: C, r: 88, fill: 'none', stroke: 'var(--rule)', 'stroke-width': 0.8 });
    el(svg, 'path', { d: arc(C, C, 76, 84, ang(2500), ang(3000)), fill: 'var(--accent)' });
    for (let v = 0; v <= 3000; v += 100) {
      const major = v % 500 === 0;
      const [x1, y1] = polar(C, C, 86, ang(v)), [x2, y2] = polar(C, C, major ? 72 : 79, ang(v));
      el(svg, 'line', { x1, y1, x2, y2, stroke: 'var(--ink)', 'stroke-width': major ? 1.6 : 0.8 });
      if (major) {
        const [tx, ty] = polar(C, C, 60, ang(v));
        el(svg, 'text', { x: tx, y: ty + 5, 'text-anchor': 'middle', class: 'dial-num' }, v / 100);
      }
    }
    el(svg, 'text', { x: C, y: 70, 'text-anchor': 'middle', class: 'dial-cap' }, 'r/min × 100');
    el(svg, 'rect', { x: 64, y: 124, width: 72, height: 17, rx: 2, fill: 'var(--ink)' });
    el(svg, 'rect', { x: 122, y: 124, width: 14, height: 17, fill: 'var(--accent)' });
    this.hrs = el(svg, 'text', { x: 93, y: 136.5, 'text-anchor': 'middle', class: 'dial-odo' }, '01247');
    this.tenth = el(svg, 'text', { x: 129, y: 136.5, 'text-anchor': 'middle', class: 'dial-odo' }, '3');
    el(svg, 'text', { x: C, y: 154, 'text-anchor': 'middle', class: 'dial-cap' }, 'hours');
    this.needle = el(svg, 'g');
    el(this.needle, 'line', { x1: C, y1: C + 14, x2: C, y2: C - 80, stroke: 'var(--ink)', 'stroke-width': 2.4, 'stroke-linecap': 'round' });
    el(this.needle, 'line', { x1: C, y1: C - 64, x2: C, y2: C - 80, stroke: 'var(--accent)', 'stroke-width': 2.4, 'stroke-linecap': 'round' });
    el(svg, 'circle', { cx: C, cy: C, r: 7, fill: 'var(--ink)' });
    el(svg, 'circle', { cx: C, cy: C, r: 2.5, fill: 'var(--dial)' });
    this.set(0, 1247.3);
  }
  set(rpm, hours) {
    this.v += (rpm - this.v) * 0.3;
    this.needle.setAttribute('transform', `rotate(${-120 + (240 * Math.min(this.v, 3000)) / 3000} 100 100)`);
    const whole = Math.floor(hours);
    this.hrs.textContent = String(whole).padStart(5, '0');
    this.tenth.textContent = Math.floor((hours - whole) * 10);
  }
}

const STROKES = [
  ['Intake', 'ดูด'], ['Compression', 'อัด'], ['Power', 'ระเบิด'], ['Exhaust', 'คาย'],
];

export class CycleDial {
  constructor(svg) {
    const C = 100;
    const defs = el(svg, 'defs');
    const pat = el(defs, 'pattern', { id: 'comp-hatch', width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
    el(pat, 'rect', { width: 5, height: 5, fill: 'var(--dial)' });
    el(pat, 'line', { x1: 0, y1: 0, x2: 0, y2: 5, stroke: 'var(--ink-3)', 'stroke-width': 1.4 });
    const fills = ['var(--water)', 'url(#comp-hatch)', 'var(--accent)', 'var(--ink-2)'];
    fills.forEach((f, i) => el(svg, 'path', { d: arc(C, C, 66, 84, i * 90 + 0.8, i * 90 + 89.2), fill: f }));
    for (let a = 0; a < 360; a += 15) {
      const [x1, y1] = polar(C, C, 86, a), [x2, y2] = polar(C, C, a % 45 === 0 ? 93 : 90, a);
      el(svg, 'line', { x1, y1, x2, y2, stroke: 'var(--ink)', 'stroke-width': 0.8 });
    }
    // Valve windows (inner ring) and the injection mark
    el(svg, 'path', { d: arc(C, C, 56, 61, -5, 100), fill: 'var(--water)', opacity: 0.55 });
    el(svg, 'path', { d: arc(C, C, 56, 61, 250, 365), fill: 'var(--ink-2)', opacity: 0.55 });
    const [ix1, iy1] = polar(C, C, 50, 174), [ix2, iy2] = polar(C, C, 64, 174);
    el(svg, 'line', { x1: ix1, y1: iy1, x2: ix2, y2: iy2, stroke: 'var(--accent)', 'stroke-width': 2.2 });
    el(svg, 'text', { x: C, y: 2, 'text-anchor': 'middle', class: 'dial-cap' }, 'TDC');
    el(svg, 'text', { x: C, y: 205, 'text-anchor': 'middle', class: 'dial-cap' }, 'TDC · fire');
    el(svg, 'text', { x: -4, y: 103, 'text-anchor': 'start', class: 'dial-cap' }, 'BDC');
    el(svg, 'text', { x: 204, y: 103, 'text-anchor': 'end', class: 'dial-cap' }, 'BDC');
    this.ptr = el(svg, 'g');
    el(this.ptr, 'line', { x1: C, y1: C, x2: C, y2: C - 92, stroke: 'var(--ink)', 'stroke-width': 1.6 });
    el(this.ptr, 'circle', { cx: C, cy: C - 92, r: 3, fill: 'var(--ink)' });
    el(svg, 'circle', { cx: C, cy: C, r: 34, fill: 'var(--dial)', stroke: 'var(--rule)', 'stroke-width': 0.8 });
    this.deg = el(svg, 'text', { x: C, y: 99, 'text-anchor': 'middle', class: 'dial-odo2' }, '0°');
    this.name = el(svg, 'text', { x: C, y: 111, 'text-anchor': 'middle', class: 'dial-cap' }, '');
    this.nameTh = el(svg, 'text', { x: C, y: 123, 'text-anchor': 'middle', class: 'dial-th' }, '');
    this.set(0);
  }
  set(phi) {
    this.ptr.setAttribute('transform', `rotate(${phi / 2} 100 100)`);
    this.deg.textContent = `${Math.floor(phi)}°`;
    const [en, th] = STROKES[Math.floor(phi / 180) % 4];
    this.name.textContent = en;
    this.nameTh.textContent = th;
  }
}

// Pressure against cylinder volume over the last cycle, with the full-load loop dashed.
export class IndicatorDiagram {
  constructor(canvas, pressureFn, volumeFn) {
    this.c = canvas;
    this.P = pressureFn;
    this.V = volumeFn;
    this.live = new Array(360).fill(null);
    this.ref = [];
    for (let d = 0; d <= 720; d += 2) this.ref.push([this.V(d), this.P(d, 1)]);
    this.cur = [this.V(0), this.P(0, 0)];
    this.t = null;
  }
  push(phi, burn) {
    const pt = [this.V(phi), this.P(phi, burn)];
    this.live[Math.floor(phi / 2) % 360] = pt;
    this.cur = pt;
  }
  draw() {
    const t = (this.t ??= tokens());
    const [ctx, w, h] = fitCanvas(this.c);
    ctx.clearRect(0, 0, w, h);
    const m = { l: 30, r: 12, t: 12, b: 24 };
    const X = (v) => m.l + (v / 720) * (w - m.l - m.r);
    const Y = (p) => h - m.b - (p / 90) * (h - m.t - m.b);
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = t.rule;
    ctx.fillStyle = t.ink3;
    ctx.font = `9px ${t.mono}`;
    ctx.textAlign = 'right';
    for (let p = 0; p <= 80; p += 20) {
      ctx.beginPath(); ctx.moveTo(X(0), Y(p)); ctx.lineTo(X(720), Y(p)); ctx.stroke();
      ctx.fillText(p, m.l - 6, Y(p) + 3);
    }
    ctx.textAlign = 'center';
    for (let v = 0; v <= 700; v += 100) {
      ctx.beginPath(); ctx.moveTo(X(v), Y(0)); ctx.lineTo(X(v), Y(90)); ctx.stroke();
      if (v % 200 === 0) ctx.fillText(v, X(v), h - m.b + 13);
    }
    ctx.textAlign = 'left';
    ctx.fillText('bar', 4, m.t + 2);
    ctx.textAlign = 'right';
    ctx.fillText('cylinder volume, cc', w - m.r, h - 2);

    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = t.ink3;
    ctx.lineWidth = 1;
    ctx.beginPath();
    this.ref.forEach(([v, p], i) => (i ? ctx.lineTo(X(v), Y(p)) : ctx.moveTo(X(v), Y(p))));
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = t.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let open = false, peak = null;
    for (let i = 0; i <= 360; i++) {
      const pt = this.live[i % 360];
      if (!pt) { open = false; continue; }
      if (!peak || pt[1] > peak[1]) peak = pt;
      open ? ctx.lineTo(X(pt[0]), Y(pt[1])) : ctx.moveTo(X(pt[0]), Y(pt[1]));
      open = true;
    }
    ctx.stroke();

    const refPeak = this.ref.reduce((a, b) => (b[1] > a[1] ? b : a));
    ctx.font = `italic 11px ${t.serif}`;
    ctx.fillStyle = t.ink3;
    ctx.textAlign = 'left';
    ctx.fillText('full load', X(refPeak[0]) + 46, Y(refPeak[1]) + 22);
    if (peak && peak[1] > 5) {
      ctx.fillStyle = t.ink;
      ctx.fillText(`peak ${Math.round(peak[1])} bar`, X(peak[0]) + 12, Y(peak[1]) + 6);
    }
    ctx.fillStyle = t.accent;
    ctx.beginPath();
    ctx.arc(X(this.cur[0]), Y(this.cur[1]), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Scrolling paper chart of speed (ink) and brake power (orange), 30 seconds wide.
export class Recorder {
  constructor(canvas) {
    this.c = canvas;
    this.n = 300;
    this.rpm = [];
    this.hp = [];
    this.count = 0;
    this.t = null;
  }
  push(rpm, hp) {
    this.rpm.push(rpm);
    this.hp.push(hp);
    if (this.rpm.length > this.n) { this.rpm.shift(); this.hp.shift(); }
    this.count++;
    this.draw();
  }
  draw() {
    const t = (this.t ??= tokens());
    const [ctx, w, h] = fitCanvas(this.c);
    ctx.clearRect(0, 0, w, h);
    const m = { l: 4, r: 44, t: 8, b: 16 };
    const iw = w - m.l - m.r, ih = h - m.t - m.b;
    ctx.strokeStyle = t.rule;
    ctx.lineWidth = 0.6;
    for (let i = 0; i <= 6; i++) {
      const y = m.t + (ih * i) / 6;
      ctx.beginPath(); ctx.moveTo(m.l, y); ctx.lineTo(m.l + iw, y); ctx.stroke();
    }
    const step = iw / this.n;
    for (let k = -(this.count % 30); k <= this.n; k += 30) {
      const x = m.l + iw - k * step;
      if (x < m.l || x > m.l + iw) continue;
      ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ih); ctx.stroke();
    }
    const trace = (arr, max, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      arr.forEach((v, i) => {
        const x = m.l + iw - (arr.length - 1 - i) * step;
        const y = m.t + ih - (Math.min(v, max) / max) * ih;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      });
      ctx.stroke();
    };
    trace(this.rpm, 3000, t.ink);
    trace(this.hp, 12, t.accent);
    ctx.font = `9px ${t.mono}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = t.ink;
    ctx.fillText('3000', m.l + iw + 6, m.t + 4);
    ctx.fillText('r/min', m.l + iw + 6, m.t + 14);
    ctx.fillStyle = t.accent;
    ctx.fillText('12 hp', m.l + iw + 6, m.t + 28);
    ctx.fillStyle = t.ink3;
    ctx.fillText('0', m.l + iw + 6, m.t + ih + 3);
    ctx.textAlign = 'right';
    ctx.fillText('← 30 s', m.l + iw, h - 3);
  }
}
