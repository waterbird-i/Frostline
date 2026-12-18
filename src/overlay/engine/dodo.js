import { CELL } from './roofs.js';
import { crustY, snowSpan } from './snowSurface.js';
import { DodoReactions } from './dodoReactions.js';
import { dockRoute, jumpPose, jumpStep, takeOff } from './dodoJump.js';
import { INK_SCALE, PLAY_AT, motionBag, planWalk, idlePose, walkPose, playPose, groundPose, ballContact } from './dodoMotion.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
const ease = (a, b, t) => {
  const u = clamp((t - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
};
const GRAVITY = 940;
const BEND = 0.42, LIFT = 0.94, WINDUP = 1.38, RELEASE = 1.59, REST = 2.18;

export class Dodo {
  constructor(ground, { walk = motionBag(), play = motionBag(), random, dark = false } = {}) {
    this.ground = ground;
    this.dark = dark;
    this.pickWalk = walk;
    this.pickPlay = play;
    this.lx = 0;
    this.dir = dark ? -1 : 1;
    this.time = 0;
    this.next = 26;
    this.walkAt = 5;
    this.goal = 0;
    this.stride = 0;
    this.visible = false;
    this.reactions = new DodoReactions(this, random);
    this.stop();
  }

  stop() {
    this.events?.reset();
    this.reactions.reset();
    this.cancelThrow();
    this.shot = null;
    this.visible = false;
    this.jump = null;
    this.crossAfter = 0;
    this.walk = null;
    this.walking = false;
    this.goal = this.lx;
  }

  cancelThrow() {
    if (this.held) this.ground.deposit(this.source, this.held, 16);
    this.held = 0;
    this.playKind = null;
    if (!this.shot) this.birdThrow = false;
    this.throwTime = null;
  }

  get busy() { return this.throwTime != null || !!this.shot; }
  get x() { return this.ground.x + this.lx; }
  get y() {
    if (this.events?.current || this.events?.perch) return this.events.y;
    if (this.jump?.y != null) return this.jump.y;
    if (this.reactions.current?.y != null) return this.reactions.current.y;
    const g = this.ground;
    // 两脚横跨 Dock 台阶时以重心所在的基底为准，不能站在两层的平均高度。
    if (g.dock && g.baseY(this.lx - 8) !== g.baseY(this.lx + 8)) return g.surfaceY(this.lx);
    return (g.surfaceY(this.lx - 8) + g.surfaceY(this.lx + 8)) / 2;
  }

  request() {
    if (this.busy || this.jump || this.events?.locked || this.reactions.current?.kind === 'dodge') return 'busy';
    const g = this.ground;
    if (g.w < 160) return 'empty';
    if (!this.lx) this.lx = this.startX();
    const bird = this.character === 'bird';
    // 进行中的步子先落稳。手动投雪和自动投雪共用一次查找、一次取雪。
    const from = this.walk?.to ?? this.lx;
    const [left, right] = bird ? [0, g.w] : snowSpan(g, from);
    const middle = (left + right) / 2;
    const facingAt = x => (!bird && Math.abs(x - middle) <= 23 ? from : x) < middle ? 1 : -1;
    const source = from + facingAt(from) * 21;
    // 就近找雪，直接读雪柱，不读上一帧的 peak 或 mass。
    let best = Infinity;
    for (let i = 0; i < g.n; i++) {
      const x = g.colX(i);
      if (x < 48 || x > g.w - 48 || g.h[i] < 0.8) continue;
      const goal = x - facingAt(x) * 21;
      if (g.dock && g.baseY(x) !== g.baseY(goal)) continue;
      if (!bird && g.dock && (x < left || x >= right || goal < left + 26 || goal >= right - 26)) continue;
      if (Math.abs(source - x) < best) {
        this.source = x;
        best = Math.abs(source - x);
      }
    }
    if (best === Infinity) return 'empty';
    this.reactions.reset();
    this.events?.reset();
    const facing = facingAt(this.source);
    if (!this.walk) this.dir = facing;
    this.goal = this.source - facing * 21;
    if (!bird && Math.abs(this.goal - from) <= CELL / 2) this.goal = from;
    this.birdThrow = bird;
    this.playKind = null;
    this.throwTime = 0;
    this.next = this.time + 32 + Math.random() * 24;
    this.visible = true;
    return 'ready';
  }

  startX() {
    const inset = Math.max(42, this.ground.w * 0.18);
    return this.dark ? this.ground.w - inset : inset;
  }

  step(dt, particles, snowy, auto, play) {
    const g = this.ground;
    this.time += dt;
    if (g.w < 160) { this.stop(); return; }
    if (!this.lx) this.goal = this.lx = this.startX();
    this.lx = clamp(this.lx, 26, g.w - 26);
    this.goal = clamp(this.goal, 26, g.w - 26);
    const orig = this.character === 'dodo' && this.events;
    this.visible = snowy || this.busy || !!orig;
    if (this.shot) this.stepShot(dt, particles);
    if (orig && orig.step(dt)) return;
    if (this.jump) {
      this.visible = true;
      jumpStep(this, dt, particles);
      return;
    }
    if (this.character === 'dodo' && play && this.reactions.step(dt, play, particles)) {
      this.visible = true;
      return;
    }
    if (!snowy && !this.busy) {
      if (this.walk) { this.walk = null; this.walking = false; this.goal = this.lx; }
      return;
    }
    if (!this.busy && this.time >= this.next && auto) {
      this.next = this.time + 8;
      this.request();
    }
    let route;
    if (!this.busy && !this.walk && this.time >= this.walkAt) {
      this.walkAt = this.time + 7 + Math.random() * 10;
      this.dir = this.lx > g.w * 0.74 ? -1 : this.lx < g.w * 0.18 ? 1 : (Math.random() < 0.5 ? -1 : 1);
      this.goal = clamp(this.lx + this.dir * (24 + Math.random() * 45), 42, g.w - 42);
      route = dockRoute(this, play);
      if (route) {
        this.goal = route.from;
        if (Math.abs(this.goal - this.lx) <= 0.01) {
          takeOff(this, route, play);
          return;
        }
      } else if (g.dock) {
        const { start, end } = g.dock;
        if (this.lx < start) this.goal = Math.min(this.goal, Math.max(26, start - 26));
        else if (this.lx >= end) this.goal = Math.max(this.goal, Math.min(g.w - 26, end + 26));
        else if (end - start > 52) this.goal = clamp(this.goal, start + 26, end - 26);
      }
    }
    const dx = this.goal - this.lx;
    this.walking = !!this.walk || Math.abs(dx) > 0.01;
    if (this.walking && (this.walk || this.character !== 'bird')) {
      if (orig?.current) orig.reset();
      const walk = this.walk ??= planWalk(this.pickWalk(), this.lx, this.goal);
      if (route) walk.route = route;
      this.dir = Math.sign(walk.to - walk.from);
      walk.elapsed = Math.min(walk.duration, walk.elapsed + dt);
      const next = walk.from + (walk.to - walk.from) * (walk.elapsed / walk.duration);
      // Dock 位置或显示范围途中改变时，在当前雪面收步，不沿用旧终点。
      if (next < 26 || next > g.w - 26 || g.baseY(next) !== g.baseY(this.lx)) {
        this.goal = this.lx;
        this.walk = null;
        this.walking = false;
        if (this.throwTime != null) this.throwTime = null;
        return;
      }
      this.stride += Math.abs(next - this.lx) * 0.27;
      this.lx = next;
      if (walk.elapsed >= walk.duration) {
        this.walk = null;
        this.walking = false;
        if (walk.route) takeOff(this, walk.route, play);
      }
      return;
    } else if (this.walking) {
      this.dir = Math.sign(dx);
      const distance = Math.min(Math.abs(dx), dt * (this.busy ? 115 : 36));
      this.lx += this.dir * distance;
      this.stride += distance * 0.27;
      return;
    }

    if (this.throwTime == null) return;
    this.dir = Math.sign(this.source - this.lx) || 1;
    const prev = this.throwTime;
    this.throwTime += dt;
    const take = this.birdThrow ? BEND : 0.16;
    if (prev < take && this.throwTime >= take) {
      const onSurface = x => g.baseY(x) === g.baseY(this.lx);
      this.held = g.scoop(this.source - 4 * CELL, this.source + 4 * CELL, 0.72, 132,
        this.birdThrow ? null : onSurface);
      if (!this.held) { this.throwTime = null; return; }
      if (!this.birdThrow) this.playKind = this.pickPlay();
    }
    const release = PLAY_AT[this.playKind] ?? RELEASE;
    if (prev < release && this.throwTime >= release && this.held) {
      const { handX, handY } = this.pose(release);
      const x = this.x + this.dir * handX, y = this.y + handY;
      const [left, right] = this.birdThrow ? [0, g.w] : snowSpan(g, this.lx);
      const end = clamp(x + this.dir * Math.min(g.w * 0.33, 270), g.x + left + 24, g.x + right - 24);
      const targetY = this.birdThrow ? g.surfaceY(end - g.x) : crustY(g, end - g.x);
      const flight = 1.07;
      this.shot = { x, y, angle: 0, mass: this.held, r: this.ballRadius(),
        vx: (end - x) / flight, vy: (targetY - y) / flight - GRAVITY * flight / 2 };
      this.held = 0;
    }
    if (this.throwTime >= REST) {
      this.throwTime = null;
      this.playKind = null;
      this.walkAt = this.time + 3;
    }
  }

  // 已出手的雪球独立飞完，途中避车也不丢失雪量。
  stepShot(dt, particles) {
    const p = this.shot, g = this.ground;
    p.x += p.vx * dt;
    p.y += (p.vy + GRAVITY * dt * 0.5) * dt;
    p.vy += GRAVITY * dt;
    p.angle += 9 * Math.sign(p.vx) * dt;
    const u = p.x - g.x;
    const hitX = clamp(u, 0, g.w);
    const y = this.birdThrow ? g.surfaceY(hitX) : crustY(g, hitX);
    if (u < 0 || u > g.w || (p.vy > 0 && p.y + p.r >= y)) {
      particles.powder(p.x, y - 2, p.vx * 0.14, -80, 138, 28, 0, 1.9);
      particles.clump(p.x, y - 3, p.vx * 0.18, -104, p.mass, 0);
      this.shot = null;
    }
  }

  ballRadius() { return Math.min(7.5, Math.sqrt(this.held / Math.PI) * 1.18); }

  inkPose(t = this.throwTime) {
    const original = this.events?.frame;
    if (original) return { original, x: 0, y: 0, air: 0, shadowY: this.y };
    if (this.events?.perch) return { ...idlePose(0), shadowY: this.y };
    if (this.jump) return jumpPose(this);
    if (this.reactions.current) return this.reactions.pose();
    const p = this.walk ? walkPose(this.walk)
      : t != null && !this.birdThrow ? playPose(this.playKind, t)
      : idlePose(this.events ? 0 : this.time % 3.75);
    return groundPose(p, this);
  }

  contact(t) {
    const scale = INK_SCALE;
    const ball = { x: Math.abs(this.source - this.lx) / scale,
      y: (crustY(this.ground, this.source) - this.y - this.ballRadius()) / scale };
    const point = ballContact(this.inkPose(t), this.playKind, t, ball, this.ballRadius() / scale);
    return { handX: point.x * scale, handY: point.y * scale };
  }

  pose(t = this.walking ? 0 : this.throwTime || 0) {
    const bend = ease(0, BEND, t) - ease(BEND, LIFT, t);
    const wind = ease(LIFT, WINDUP, t) - ease(WINDUP, RELEASE, t);
    const swing = ease(WINDUP, RELEASE, t) - ease(RELEASE, REST, t);
    const stride = this.walking ? Math.sin(this.stride) : 0;
    const bounce = Math.abs(stride) * 2 + Math.sin(this.time * 2.8) * 0.75;
    return {
      stride, bend, wind, swing, bounce,
      blink: this.time % 3.75 < 0.12 || (t > WINDUP && t < WINDUP + 0.11),
      handX: 18 + 3 * bend - 12 * wind + 13 * swing,
      handY: -18 + 13 * bend - 2 * wind - 19 * swing,
      ...(this.playKind != null && this.held ? this.contact(t) : {}),
      reaching: this.playKind != null && this.held ? 1 : ease(0, BEND, t) - ease(RELEASE, REST, t),
    };
  }
}
