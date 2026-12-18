// The little red snowplow. It pops onto a ledge, drives along it pushing a real heap of snow
// (mass from the height-field), sprays powder off the blade, shoves the heap over the edge and poofs away.
import { PLOW } from './atlas.js';
import { CELL } from './roofs.js';

const REAR = 3;                 // design-space x of the rear bumper
const LEN = PLOW.BLADE_FRONT - REAR;
const CX = 32, CY = PLOW.GROUND;   // pivot (ground contact, middle of the truck)
const MIN_SCALE = 1.3;
const MIN_TRAVEL = 16; // 整车展开后仍要留出一段行程，避免刚出现就卸雪。

const easeOutBack = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// 手动和定时派车沿用整屏的出车门槛与延迟，每个可通行的区段单独占位。
export function groundPlows(g, play, dodo, manual, delay) {
  const cars = [];
  if (!manual && g.mass <= 400) return cars;
  const size = Math.min(3.4, Math.max(MIN_SCALE, (g.peak || 0) / 17));
  for (const span of g.spans) {
    const [left, right] = span;
    if (g.plows.some(p => !p.span || p.span === span)) continue;
    const scale = Math.min(size, (right - left - MIN_TRAVEL) / PLOW.W);
    if (scale < MIN_SCALE) continue;
    let dir = Math.random() < 0.5 ? 1 : -1;
    const man = play.hasMan(g, span);
    const buddy = dodo.visible && dodo.character === 'dodo' && g.spanAt(dodo.lx) === span;
    const distance = dir > 0 ? dodo.lx - left : right - dodo.lx;
    const near = buddy && distance < 65 * scale + 80;
    // 台阶处不能从邻段驶入，伙伴贴着起点时从另一端来。连续底边保留屏外助跑。
    if (g.dock && near && distance < 40) dir = -dir;
    const leadIn = !g.dock && near ? Math.max(0, 145 - distance) : 0;
    cars.push(new Plow(g, { dir, scale, delay: man ? 0.15 : delay + 0.2, speed: 170 + 45 * scale,
      fullPass: man || near, leadIn, span }));
  }
  return cars;
}

export class Plow {
  constructor(roof, { dir, scale, delay, speed, fullPass = false, leadIn = 0, span }) {
    this.roof = roof;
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
    this.span = roof.dock ? span ?? roof.spanAt(dir > 0 ? 0 : roof.w) : null;
    this.startLx = dir > 0 ? this.left : this.right;
    this.endLx = this.stopAt(this.left, this.right);
    this.base = this.span ? roof.cornerDrop((this.left + this.right) / 2) : 0;
    this.enterDriving = !!this.span && fullPass;
    const offset = this.span ? PLOW.BLADE_FRONT * scale : Math.max(3, roof.radius * 0.6) + LEN * scale;
    const approach = this.span ? 0 : leadIn;
    this.frontLx = this.startLx + dir * (fullPass ? -approach : offset);
    this.rearLx = this.span ? this.startLx : this.frontLx - dir * LEN * scale;
    roof.plows.push(this);
  }

  get left() { return this.span ? this.span[0] : 0; }
  get right() { return this.span ? this.span[1] : this.roof.w; }
  get first() { return Math.ceil(this.left / CELL); }
  get last() { return this.roof.lastColumn(this.right); }

  stopAt(left, right) {
    const padding = this.span ? (PLOW.W - PLOW.BLADE_FRONT) * this.s : 0.5;
    return (this.dir > 0 ? right : left) - this.dir * padding;
  }

  finish() {
    this.done = true;
    this.active = false;
    const cars = this.roof.plows;
    const i = cars.indexOf(this);
    if (i >= 0) cars.splice(i, 1);
  }

  recheckSpan(next) {
    const g = this.roof;
    // Dock 轻微伸缩时只更新前方终点。台阶移到车身下、换层或整段消失则结束本趟。
    const [left, right] = next ?? g.spans[0];
    const end = this.stopAt(left, right);
    const start = this.dir > 0 ? left : right;
    const fits = right - left >= PLOW.W * this.s + MIN_TRAVEL &&
      (!this.span || (this.rearLx - start) * this.dir >= -1e-6) && (end - this.frontLx) * this.dir >= -1e-6;
    if (!!g.dock !== !!this.span || g.cornerDrop((left + right) / 2) !== this.base ||
        !fits || (this.state === 'dump' && end !== this.endLx)) {
      this.abort = true;
      this.finish();
      return;
    }
    if (this.span) this.span = next;
    this.endLx = end;
  }

  get bladeH() { return (PLOW.GROUND - PLOW.BLADE_TOP) * this.s; }
  get heapCap() { return this.bladeH * 1.12; }
  get heapReach() { return Math.max(12, this.heapCap * 2.4); }

  /** design-space point → world (DIP, display-local) */
  world(dx, dy, out) {
    const r = this.roof;
    const s = this.s * this.pop;
    const anchorLx = this.frontLx - this.dir * (PLOW.BLADE_FRONT - CX) * (this.enterDriving ? s : this.s);
    const ax = r.x + anchorLx;
    const ay = r.y + (this.span ? this.base : r.cornerDrop(anchorLx)) - this.hop;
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
    const before = play && !this.abort && this.state === 'drive' && play.hasMan(this.roof, this.span) ? this.bladeBounds() : null;
    this.integrate(dt, P, ledges);
    // 到达终点这一帧已经切换至 dump，必须按移动前的状态判断。
    if (before) {
      const after = this.bladeBounds();
      play.collide(this.roof, {
        left: Math.min(before.left, after.left), right: Math.max(before.right, after.right),
        top: Math.min(before.top, after.top), bottom: Math.max(before.bottom, after.bottom), dir: this.dir,
      }, P, this.span);
    }
  }

  integrate(dt, P, ledges) {
    this.time += dt;
    if (this.abort && (!this.active || this.enterDriving)) return this.finish();
    if (this.abort && this.state !== 'exit') { this.state = 'exit'; this.t = 0.35; }
    switch (this.state) {
      case 'wait':
        this.t += dt;
        if (this.t >= this.delay) {
          this.state = this.enterDriving ? 'drive' : 'enter'; this.t = 0; this.active = true;
          this.pop = this.enterDriving ? 0 : 0.01;
          this.burst(P, false);
        }
        return;
      case 'enter': {
        this.t += dt;
        const k = clamp01(this.t / 0.55);
        this.pop = Math.max(0.01, easeOutBack(k));
        if (this.span) this.pop = Math.min(1, this.pop);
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
        if (this.span) {
          // 全程清扫从铲尖贴边开始，随车前进展开车身，整车始终留在段内。
          if (this.enterDriving) {
            const travel = (nf - this.startLx) * this.dir;
            this.pop = Math.min(1, travel / (PLOW.BLADE_FRONT * this.s));
            if (this.pop === 1) this.enterDriving = false;
          }
          // 贴近边缘时收敛俯仰角，旋转后的贴图也不越过台阶。
          const start = this.dir > 0 ? this.left : this.right;
          const clearance = Math.min((nf - start) * this.dir - PLOW.BLADE_FRONT * this.s, Math.abs(this.endLx - nf));
          const limit = Math.max(0, clearance) / (PLOW.H / 2 * this.s);
          this.tilt = Math.max(-limit, Math.min(limit, this.tilt));
        }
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
        if (this.span) this.pop = Math.min(1, this.pop);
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

  /** move the blade to local x `nf`, bulldozing the height-field */
  advance(nf, P, ledges, dt, dumping = false) {
    const r = this.roof;
    const h = r.h;
    const dir = this.dir;
    const s = this.s;
    const prevRear = this.rearLx;
    this.frontLx = nf;
    this.rearLx = nf - dir * (this.span ? PLOW.BLADE_FRONT : LEN) * s * this.pop;
    const z = r.kind === 'ground' ? 0 : r.depth;

    // 1) scoop everything under the truck
    // 从上帧车尾扫到本帧铲尖，起步时也覆盖段内第一列。
    const tail = this.span ? prevRear : this.rearLx;
    const lo = Math.min(tail, nf), hi = Math.max(tail, nf);
    const first = this.first, last = this.last;
    const i0 = Math.max(first, Math.floor(lo / CELL)), i1 = Math.min(last, Math.ceil(hi / CELL));
    let m = 0;
    for (let i = i0; i <= i1; i++) { m += h[i] * CELL; h[i] = 0; }

    // 2) push it just ahead of the blade (or off the edge)
    const span = 4 * CELL;
    const aheadStart = nf + dir * CELL;
    const offEdge = dir > 0 ? aheadStart + span > this.right : aheadStart - span < this.left;
    const edgeX = dir > 0 ? this.right : this.left;
    const edgeY = this.span ? r.y + this.base : r.baseY(edgeX);
    if (m > 0.01) {
      if (offEdge || dumping) {
        const wx = r.x + edgeX;
        const wy = edgeY - Math.min(this.bladeH, 4 + Math.sqrt(m) * 0.6);
        P.clump(wx + dir * 2, wy, dir * (this.speed * 0.9 + 70), -70 - Math.random() * 60, m, 0);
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
      const a = dir > 0 ? this.right - reach : this.left, b = dir > 0 ? this.right : this.left + reach;
      const ja = Math.max(first, Math.floor(a / CELL)), jb = Math.min(last, Math.ceil(b / CELL));
      let mm = 0;
      const frac = 1 - Math.exp(-dt * 7);
      for (let j = ja; j <= jb; j++) { const take = h[j] * frac; h[j] -= take; mm += take * CELL; }
      if (mm > 0.3) {
        const wx = r.x + edgeX;
        P.clump(wx + dir * 2, edgeY - 3, dir * (60 + Math.random() * 60), -40 - Math.random() * 50, mm, 0);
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
      P.clump(bt.x + dir * 3, bt.y - 2, dir * (this.speed * 1.3 + 40 + Math.random() * 90), -150 - Math.random() * 170, excess, z);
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
    if (this.done || this.state === 'wait' || this.pop <= 0.001) return;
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
