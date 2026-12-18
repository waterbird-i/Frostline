// The little red snowplow. It pops onto a ledge, drives along it pushing a real heap of snow
// (mass from the height-field), sprays powder off the blade, shoves the heap over the edge and poofs away.
import { PLOW } from './atlas.js';
import { CELL } from './roofs.js';

const REAR = 3;                 // design-space x of the rear bumper
const LEN = PLOW.BLADE_FRONT - REAR;
const CX = 32, CY = PLOW.GROUND;   // pivot (ground contact, middle of the truck)

const easeOutBack = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function groundPlows(g, play, dodo, manual, delay, partner) {
  const cars = [];
  for (const span of g.spans) {
    if (span.plow) continue;
    const { start, end, first, last } = span;
    const width = end - start;
    const maxScale = g.dock ? Math.min(3.4, (width - 40) / 80) : 3.4;
    if (width <= 0 || maxScale < 1.3) continue;
    const man = play.hasMan(g, span);
    let mass = g.mass, peak = g.peak || 0;
    if (g.dock) {
      mass = peak = 0;
      for (let i = first; i <= last; i++) {
        mass += g.h[i] * CELL;
        peak = Math.max(peak, g.h[i]);
      }
    }
    if (manual && g.dock && !man && !mass) continue;
    if (!manual && mass <= 400 * width / g.w) continue;
    const scale = Math.min(maxScale, Math.max(1.3, peak / 17));
    // 已经离地时给落点留出避让时间，避免新车正好从脚下弹出。
    const feet = [dodo, partner].filter(d => d?.visible && d.character === 'dodo' && !d.events?.perch)
      .map(d => d.jump?.to ?? d.lx).filter(x => g.spanAt(x) === span);
    // Dock 顶从离伙伴较远的一端出现；两翼可以从屏幕外驶入。
    let dir = Math.random() < 0.5 ? 1 : -1;
    if (g.dock && feet.length) {
      if (span.onDock) dir = Math.min(...feet) - start < end - Math.max(...feet) ? -1 : 1;
      else dir = start === 0 ? 1 : -1;
    }
    const distance = dir > 0 ? Math.min(...feet) - start : end - Math.max(...feet);
    const near = distance < 65 * scale + 80;
    cars.push(new Plow(g, { span, dir, scale, delay: man ? 0.15 : delay, speed: 170 + 45 * scale,
      fullPass: man || near, leadIn: near ? Math.max(0, 145 - distance) : 0 }));
  }
  return cars;
}

export class Plow {
  constructor(roof, { dir, scale, delay, speed, fullPass = false, leadIn = 0,
    span = roof.spanAt(dir > 0 ? 0 : roof.w) }) {
    this.roof = roof;
    this.span = span;
    this.dir = dir;
    this.s = scale;
    this.delay = delay;
    this.state = 'wait';
    this.t = 0;
    this.time = 0;
    this.speed = 0;
    this.vmax = speed;
    this.active = false;
    this.wheelRot = 0;
    this.pop = 0;
    this.hop = 0;
    this.smokeT = 0;
    this.sprayT = 0;
    this.done = false;
    this.abort = false;
    this.seed = Math.random() * 100;
    this.load = 0;
    this.tilt = 0;
    const margin = Math.max(3, roof.radius * 0.6);
    this.startLx = dir > 0 ? span.start : span.end;
    this.endLx = (dir > 0 ? span.end : span.start) - dir * (roof.dock ? 0.5 * scale : 0.5);
    this.fromStep = span.onDock || (this.startLx > 0 && this.startLx < roof.w);
    this.intoStep = !!roof.dock && !span.onDock && !this.fromStep;
    this.frontLx = this.startLx + dir * (fullPass ? -leadIn : margin + LEN * scale);
    this.rearLx = this.frontLx - dir * LEN * scale;
    if (this.fromStep) this.frontLx = this.rearLx = this.startLx;
    span.plow = this;
  }

  finish() {
    this.done = true;
    this.active = false;
    this.pop = 0;
    if (this.span.plow === this) this.span.plow = null;
  }

  retry(play) {
    if (!this.checkAgain || this.abort || this.span.plow || !play.hasMan(this.roof, this.span)) return null;
    return new Plow(this.roof, { span: this.span, dir: -this.dir, scale: this.s, delay: 0.15, speed: this.vmax, fullPass: true });
  }

  get bladeH() { return (PLOW.GROUND - PLOW.BLADE_TOP) * this.s; }
  get heapCap() { return this.bladeH * 1.12; }
  get heapReach() { return Math.max(12, this.heapCap * 2.4); }
  get sweeping() { return this.state === 'drive' || (this.fromStep && this.state === 'enter'); }

  /** design-space point → world (DIP, display-local) */
  world(dx, dy, out) {
    const r = this.roof;
    const s = this.s * this.pop;
    const entering = this.fromStep && this.state === 'enter';
    let anchorLx = this.frontLx - this.dir * (PLOW.BLADE_FRONT - CX) * (entering ? s : this.s);
    if (r.dock) {
      // 俯仰和弹出动画也要留在台阶内，屏幕外侧仍可正常驶入。
      const half = (CX * Math.cos(this.tilt) + PLOW.H / 2 * Math.abs(Math.sin(this.tilt))) * s;
      if (this.span.start > 0) anchorLx = Math.max(anchorLx, this.span.start + half);
      if (this.span.end < r.w) anchorLx = Math.min(anchorLx, this.span.end - half);
    }
    const ax = r.x + anchorLx;
    const ay = r.dock ? r.baseY(this.span.start) : r.baseY(anchorLx) - this.hop;
    out.x = ax + (dx - CX) * s * this.dir;
    out.y = ay + (dy - CY) * s;
    return out;
  }

  burst(P, big) {
    const p = this.world(33, 20, { x: 0, y: 0 });
    const z = this.roof.kind === 'ground' ? 0 : this.roof.depth;
    P.powder(p.x, p.y, 0, -30, (big ? 170 : 120) * Math.sqrt(this.s), big ? 26 : 16, z, Math.max(1, this.s));
    for (let k = 0; k < 9; k++) {
      const a = Math.random() * Math.PI * 2;
      const v = 60 + Math.random() * 140;
      P.spark(p.x, p.y, Math.cos(a) * v, Math.sin(a) * v - 40, (5 + Math.random() * 7) * Math.max(1, this.s * 0.8), 0.45 + Math.random() * 0.4, z);
    }
  }

  get bob() {
    const moving = this.state === 'drive' ? Math.min(1, this.speed / 60) : 0.3;
    return (Math.sin(this.time * 17 + this.seed) * 0.28 + Math.sin(this.time * 29 + this.seed * 2) * 0.14) * this.s * moving
      + (this.load > 30 ? Math.sin(this.time * 83 + this.seed) * 0.175 * this.s : 0);
  }

  bladeBounds() {
    return this.bounds(56.6, PLOW.BLADE_FRONT, PLOW.BLADE_TOP, PLOW.GROUND);
  }

  // 伙伴按整车的实际贴图避让，雪人仍只判定铲刃。
  bodyBounds() {
    return this.bounds(0, PLOW.W, 0, PLOW.H);
  }

  bounds(x0, x1, y0, y1) {
    const center = this.world(CX, PLOW.H / 2, {});
    const sin = Math.sin(this.tilt), cos = Math.cos(this.tilt), scale = this.s * this.pop;
    const bob = this.bob;
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    // 与车身贴图同一中心、镜像、俯仰和颠簸。56.6 是铲背，不含车身。
    for (const x of [x0, x1]) for (const y of [y0, y1]) {
      const dx = (x - CX) * scale * this.dir, dy = (y - PLOW.H / 2) * scale;
      const px = center.x + dx * cos - dy * sin;
      const py = center.y + bob + dx * sin + dy * cos;
      left = Math.min(left, px); right = Math.max(right, px);
      top = Math.min(top, py); bottom = Math.max(bottom, py);
    }
    return { left, right, top, bottom };
  }

  update(dt, P, ledges, play) {
    if (this.done) return;
    const before = play && !this.abort && this.sweeping && play.hasMan(this.roof, this.span) ? this.bladeBounds() : null;
    this.integrate(dt, P, ledges);
    // 到达终点这一帧已经切换至 dump，必须按移动前的状态判断。
    if (before) {
      const after = this.bladeBounds();
      play.collide(this.roof, {
        left: Math.min(before.left, after.left), right: Math.max(before.right, after.right),
        top: Math.min(before.top, after.top), bottom: Math.max(before.bottom, after.bottom), dir: this.dir, span: this.span,
      }, P);
    }
  }

  integrate(dt, P, ledges) {
    this.time += dt;
    if (this.abort && this.state !== 'exit') { this.state = 'exit'; this.t = 0.35; }
    switch (this.state) {
      case 'wait':
        this.t += dt;
        if (this.t >= this.delay) {
          this.state = 'enter'; this.t = 0; this.active = true;
          this.pop = this.fromStep ? 0 : 0.01;
          this.burst(P, false);
        }
        return;
      case 'enter': {
        this.t += dt;
        const k = clamp01(this.t / 0.55);
        if (this.fromStep) {
          // 台阶内侧没有驶入空间。车尾固定在边缘，铲刃随车身展开，扫过出生点。
          this.pop = k;
          this.speed = Math.min(this.vmax, PLOW.BLADE_FRONT * this.s / 0.55);
          this.advance(this.startLx + this.dir * PLOW.BLADE_FRONT * this.s * k, P, ledges, dt);
        } else this.pop = Math.max(0.01, easeOutBack(k));
        this.hop = Math.sin(k * Math.PI) * 6 * this.s;
        this.exhaust(dt, P, 2.2);
        if (k >= 1) { this.state = 'drive'; this.t = 0; this.pop = 1; this.hop = 0; }
        return;
      }
      case 'drive': {
        this.t += dt;
        const target = this.vmax / (1 + this.load / (900 * this.s * this.s));
        const prev = this.speed;
        this.speed += (target - this.speed) * (1 - Math.exp(-dt * 2.6));
        this.tilt += ((this.speed - prev) / Math.max(dt, 1e-3) * -0.00035 * this.dir - this.tilt) * (1 - Math.exp(-dt * 8));
        let nf = this.frontLx + this.dir * this.speed * dt;
        const reached = this.dir > 0 ? nf >= this.endLx : nf <= this.endLx;
        if (reached) nf = this.endLx;
        this.advance(nf, P, ledges, dt);
        this.wheelRot += (this.speed * dt) / (PLOW.WHEEL_R * this.s);
        this.exhaust(dt, P, 1);
        if (reached) { this.state = 'dump'; this.t = 0; }
        return;
      }
      case 'dump': {
        this.t += dt;
        // nudge forward and back, shoving whatever is left over the edge
        this.speed *= Math.exp(-dt * 6);
        this.advance(this.endLx, P, ledges, dt, true);
        this.tilt *= Math.exp(-dt * 6);
        this.hop = Math.max(0, Math.sin(this.t * 14) * 1.2 * this.s);
        this.exhaust(dt, P, 1.6);
        if (this.t > 0.85 || (this.load < 2 && this.t > 0.35)) { this.state = 'exit'; this.t = 0; }
        return;
      }
      case 'exit': {
        if (this.t === 0) this.burst(P, true);
        this.t += dt;
        const k = clamp01(this.t / 0.38);
        this.hop = Math.sin(Math.min(1, k * 1.4) * Math.PI) * 9 * this.s;
        this.pop = Math.max(0, 1 - k * k * k) * (1 + 0.15 * Math.sin(k * Math.PI));
        if (k >= 1) this.finish();
        return;
      }
      default:
    }
  }

  exhaust(dt, P, rate) {
    this.smokeT -= dt * rate;
    if (this.smokeT > 0) return;
    this.smokeT = 0.11 + Math.random() * 0.08;
    const p = this.world(PLOW.exhaust.x, PLOW.exhaust.y, { x: 0, y: 0 });
    const z = this.roof.kind === 'ground' ? 0 : this.roof.depth;
    P.smoke(p.x, p.y, -this.dir * (14 + Math.random() * 16), -30 - Math.random() * 18, 2.6 * this.s, z);
  }

  eject(P, x, y, vx, vy, mass, z) {
    // 侧壁挡住抛出的雪，改为飞散的雪粉，避免雪团从 Dock 下方重新落到顶面。
    if (this.span.onDock) {
      const rim = this.roof.rim, side = rim.sides[this.dir < 0 ? 0 : 1];
      if ((x - this.roof.x - side.edge) * this.dir > 0) rim.shed(side, mass);
      P.powder(x, y, vx * 0.3, vy * 0.5, 65, Math.min(5, Math.ceil(mass / 14)), z, this.s);
    } else if (this.intoStep) {
      const edge = this.roof.x + (this.dir > 0 ? this.span.end : this.span.start);
      const atWall = (edge - x) * this.dir < 3;
      P.powder(atWall ? edge - this.dir * 3 : x, y, atWall ? 0 : vx, vy, 90, Math.min(8, Math.ceil(mass / 10)), z, this.s);
    } else P.clump(x, y, vx, vy, mass, z);
  }

  /** move the blade to local x `nf`, bulldozing the height-field */
  advance(nf, P, ledges, dt, dumping = false) {
    const r = this.roof;
    const h = r.h;
    const { start, end, first, last } = this.span;
    const dir = this.dir;
    const s = this.s;
    this.frontLx = nf;
    this.rearLx = nf - dir * LEN * s * (this.state === 'enter' ? this.pop : 1);
    const z = r.kind === 'ground' ? 0 : r.depth;

    // 1) scoop everything under the truck
    let lo = Math.min(this.rearLx, nf), hi = Math.max(this.rearLx, nf);
    let i0 = Math.max(first, Math.floor(lo / CELL)), i1 = Math.min(last, Math.ceil(hi / CELL));
    let m = 0;
    for (let i = i0; i <= i1; i++) { m += h[i] * CELL; h[i] = 0; }

    // 2) push it just ahead of the blade (or off the edge)
    const edgeX = dir > 0 ? end : start;
    const edgeY = r.baseY(r.dock ? start : edgeX);
    const offEdge = (edgeX - nf) * dir < 5 * CELL;
    if (m > 0.01) {
      if (offEdge || dumping) {
        const wx = r.x + edgeX;
        const wy = edgeY - Math.min(this.bladeH, 4 + Math.sqrt(m) * 0.6);
        this.eject(P, wx + dir * 2, wy, dir * (this.speed * 0.9 + 70), -70 - Math.random() * 60, m, 0);
      } else {
        let wsum = 0;
        for (let k = 1; k <= 4; k++) wsum += 5 - k;
        for (let k = 1; k <= 4; k++) {
          const j = Math.round((nf + dir * k * CELL) / CELL);
          if (j >= first && j <= last) h[j] += (m / CELL) * ((5 - k) / wsum);
        }
      }
    }
    // in dump mode, also push the remaining heap near the edge over it
    if (dumping) {
      const reach = Math.max(10, this.bladeH * 2.2);
      const a = dir > 0 ? end - reach : start, b = dir > 0 ? end : start + reach;
      const ja = Math.max(first, Math.floor(a / CELL)), jb = Math.min(last, Math.ceil(b / CELL));
      let mm = 0;
      const frac = 1 - Math.exp(-dt * 7);
      for (let j = ja; j <= jb; j++) { const take = h[j] * frac; h[j] -= take; mm += take * CELL; }
      if (mm > 0.3) {
        const wx = r.x + edgeX;
        this.eject(P, wx + dir * 2, edgeY - 3, dir * (60 + Math.random() * 60), -40 - Math.random() * 50, mm, 0);
      }
    }

    // 3) heap: measure load, cap it at blade height and throw the excess as spray
    const cap = this.heapCap;
    const zone = this.heapReach;
    const za = dir > 0 ? nf : nf - zone, zb = dir > 0 ? nf + zone : nf;
    const ja = Math.max(first, Math.floor(za / CELL)), jb = Math.min(last, Math.ceil(zb / CELL));
    let load = 0, excess = 0;
    const leak = 1 - Math.exp(-dt * 0.22); // snow escaping sideways off the blade (out of the 2D plane)
    let leaked = 0;
    for (let j = ja; j <= jb; j++) {
      if (h[j] > cap) { excess += (h[j] - cap) * CELL; h[j] = cap; }
      const l = h[j] * leak; h[j] -= l; leaked += l * CELL;
      load += h[j] * CELL;
    }
    this.load = load;
    const bt = this.world(PLOW.BLADE_FRONT, PLOW.BLADE_TOP + 2, { x: 0, y: 0 });
    if (excess > 0.5) {
      this.eject(P, bt.x + dir * 3, bt.y - 2, dir * (this.speed * 1.3 + 40 + Math.random() * 90), -150 - Math.random() * 170, excess, z);
    }
    // continuous powder spray from the blade lip
    this.sprayT -= dt * Math.min(70, 8 + load * 0.06 * (this.speed / 120)) ;
    if (load > 4) {
      while (this.sprayT < 0) {
        this.sprayT += 1;
        P.powder(bt.x + dir * 2, bt.y, dir * (this.speed * 0.8 + 40), -110 - Math.random() * 80, 60, 1, z, Math.max(0.9, s));
      }
    }
    if (leaked > 3 && Math.random() < 0.5) {
      P.powder(bt.x, bt.y + this.bladeH * 0.4, dir * 30, -60, 40, 1, z, Math.max(0.9, s));
    }
  }

  /** emit sprites. nb: normal batch, ab: additive batch */
  draw(nb, ab, reg) {
    if (this.state === 'wait' || this.pop <= 0.001) return;
    const r = this.roof;
    const z = r.kind === 'ground' ? 0 : r.depth;
    const s = this.s * this.pop;
    const dir = this.dir;
    const p = { x: 0, y: 0 };
    const bob = this.bob;

    // contact shadow
    this.world(33, PLOW.GROUND + 0.4, p);
    nb.push(p.x, p.y, 70 * s, 7 * s, 0, z, reg.shadow, 0, 0, 0, 0.30);
    // headlight beam (under the body so the blade sits on top of it)
    this.world(PLOW.headlight.x + 15, PLOW.headlight.y + 1.5, p);
    ab.push(p.x, p.y + bob, 32 * s * dir, 15 * s, 0, z, reg.beam, 1, 0.97, 0.86, 0.20);
    // body
    this.world(CX, PLOW.H / 2, p);
    nb.push(p.x, p.y + bob, PLOW.W * s * dir, PLOW.H * s, this.tilt, z, reg.plow, 1, 1, 1, 1);
    // wheels
    for (const w of PLOW.wheels) {
      this.world(w.x, w.y, p);
      nb.push(p.x, p.y, 14 * s, 14 * s, this.wheelRot * dir, z, reg.wheel, 1, 1, 1, 1);
    }
    // rotating beacon: two flashes per rotation
    const ph = this.time * 7.5 + this.seed;
    const flash = Math.pow(Math.max(0, Math.sin(ph)), 6) + 0.6 * Math.pow(Math.max(0, Math.sin(ph + 2.2)), 10);
    this.world(PLOW.beacon.x, PLOW.beacon.y, p);
    ab.push(p.x, p.y + bob, 9 * s, 9 * s, 0, z, reg.glow, 1, 0.72, 0.2, 0.55 + 0.45 * flash);
    ab.push(p.x, p.y + bob, 40 * s, 40 * s, 0, z, reg.glow, 1, 0.62, 0.12, 0.45 * flash);
    // headlight bulb
    this.world(PLOW.headlight.x, PLOW.headlight.y, p);
    ab.push(p.x, p.y + bob, 8 * s, 8 * s, 0, z, reg.glow, 1, 0.95, 0.75, 0.7);
  }
}
