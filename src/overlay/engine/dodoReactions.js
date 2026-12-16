import { CELL } from './roofs.js';
import { INK_SCALE, groundPose, planWalk, ramp, shoe } from './dodoMotion.js';
import { ballPose, celebratePose, dodgePose } from './dodoReactionPoses.js';
import { crustY, snowSpan } from './snowSurface.js';

export const KICK_CHANCE = 0.25;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const margin = 32; // 包括耳朵、鞋尖和白边
const dust = (particles, x, y, n) => particles?.powder(x, y - 1, 0, -36, 58, n, 0, 1.3);

function passing(d, car) {
  const box = car.bodyBounds();
  const front = car.dir > 0 ? box.right : box.left;
  const rear = car.dir > 0 ? box.left : box.right;
  // 前端尚有多远、尾部还要走多远才能离开角色，两者都以行驶方向为正。
  return { gap: (d.x - front) * car.dir - margin, tail: (d.x - rear) * car.dir + margin, top: box.top };
}

// 深雪在铲刃前方就会被压低，必须赶在脚下的雪柱被削平之前离地。
function heapLead(d, car) {
  return d.ground.heightAt(d.lx) > car.heapCap ? Math.max(0, car.heapReach + 12 - margin) : 0;
}

function approaching(d, car) {
  if (!car?.active || car.abort || car.done || car.roof !== d.ground ||
      car.state !== 'drive' || car.speed <= 0 || (car.endLx - d.lx) * car.dir < 0) return false;
  const gap = (d.lx - car.frontLx) * car.dir;
  return gap >= -car.speed / 15 && gap <= margin + heapLead(d, car) + 1.06 * car.speed;
}

function dodge(d, a, dt, particles) {
  const { car } = a;
  const g = d.ground;
  if (a.u === 1) {
    a.landed += dt;
    return a.landed < 1.25;
  }
  const { gap, tail, top } = passing(d, car);
  const gone = car.done || !car.active || g.plow !== car || tail <= 0;
  if (!a.u) {
    if (gone || car.abort || car.state !== 'drive' || (car.endLx - d.lx) * car.dir < 0) return false;
    const extra = heapLead(d, car);
    const eta = (gap - extra) / Math.max(1, car.speed);
    a.ready = ramp(eta, 0.69, 0.39);
    if (eta > 0.31) return true;
    a.start = crustY(g, d.lx);
    a.rise = Math.max(1, 0.31 * car.speed + extra);
    // 车身中心会跨 Dock 台阶，提前为这次行程内可能出现的最高车顶留出净空。
    const reach = 34 * car.s + margin;
    const dock = g.dock;
    const drop = dock && d.lx + reach >= dock.start && d.lx - reach < dock.end ? dock.drop : 0;
    a.peak = Math.min(a.start - 54, g.y + drop - 43 * car.s - 10);
    dust(particles, d.x, a.start, 10);
  }
  if (!gone && a.descent == null) {
    // 车速随推雪量改变，用车身实际进度走完弧顶。卸雪还占着落点时继续避让。
    const phase = gap > 0 ? 0.32 * (1 - gap / a.rise) : 0.32 + 0.36 * -gap / (tail - gap);
    a.u = Math.max(a.u, 0.001, phase);
    a.ready = 1 - ramp(a.u, 0, 0.1);
    const lift = 4 * a.u * (1 - a.u);
    a.y = Math.min(a.start + (a.peak - a.start) * lift, crustY(g, d.lx));
    if (gap <= 0) a.y = Math.min(a.y, top - 6);
  } else {
    if (!a.u) return false;
    a.descent ??= { from: a.y, u: a.u, t: 0 };
    const fall = a.descent;
    const floor = crustY(g, d.lx);
    fall.t = Math.min(1, fall.t + dt / clamp(Math.sqrt(Math.max(0, floor - fall.from) / 680), 0.29, 0.78));
    a.y = Math.min(floor, fall.from + (floor - fall.from) * fall.t * (0.38 + 0.62 * fall.t));
    a.u = fall.u + (1 - fall.u) * fall.t;
    a.ready = 0;
    if (fall.t === 1) {
      a.y = null;
      a.u = 1;
      dust(particles, d.x, floor, 17);
    }
  }
  return true;
}

function sameSpan(d, s) {
  const [lo, hi] = snowSpan(d.ground, d.lx);
  return s.roof === d.ground && s.lx >= lo && s.lx < hi;
}

function loose(d, play, s) {
  return !play.drag && !s.fall && s.balls.length === 1 && sameSpan(d, s) &&
    Math.abs(s.foot - d.y) <= 36 + s.balls[0].r && play.visible(s, s.balls[0]);
}

function toeAtImpact(d, a) {
  const p = groundPose(ballPose({ ...a, strike: 0 }), d);
  const toe = shoe(p.feet[1], 36, 6);
  return { x: d.lx + toe.x * INK_SCALE * d.dir, y: d.y + toe.y * INK_SCALE };
}

// 球心沿有起伏的雪面滚动。低帧率下逐列穿过球弧，二分首个与鞋尖相切的位置。
function contactX(d, s, toe, travel) {
  const r = s.balls[0].r;
  const separation = x => Math.hypot(x - toe.x, d.ground.surfaceY(x) - 0.93 * r - toe.y) - r;
  let from = s.lx + d.dir * travel;
  if (separation(from) < -1.5) return null;
  for (let left = travel; left > 0; left -= CELL) {
    let to = s.lx + d.dir * Math.max(0, left - CELL);
    if (separation(to) <= 0) {
      for (let i = 0; i < 10; i++) {
        const mid = (from + to) / 2;
        if (separation(mid) > 0) from = mid;
        else to = mid;
      }
      return to;
    }
    from = to;
  }
  return null;
}

function trackBall(d, a, dt, play, particles, random) {
  const s = a.stack, b = s.balls[0];
  if (!play.stacks.includes(s) || play.drag || !sameSpan(d, s) || s.balls.length !== 1) return false;
  if (a.hit) {
    a.strike += dt;
    return a.strike < 1.66;
  }
  if (!loose(d, play, s)) return false;
  const dist = (s.lx - d.lx) * d.dir;
  const travel = -s.dx * d.dir;
  const sampleTime = a.still + dt;
  a.still = travel > 0 ? 0 : a.still + dt;
  if (travel < 0 && dist > 0) return false;
  a.track = 2 * ramp(dist, -43, 43) - 1;
  if (a.still > 0.14 || dist < -90) a.retire ??= a.elapsed;
  const fade = a.retire == null ? 1 : 1 - ramp(a.elapsed - a.retire, 0, 0.44);
  a.bend = ramp(a.elapsed, 0, 0.35) * fade;
  if (a.retire != null) {
    a.strike = Math.min(-0.001, a.strike - dt * 2);
    return fade > 0;
  }
  if (travel <= 0 || dist <= 0 || a.kick === false) return true;
  const toe = toeAtImpact(d, a);
  const dy = b.y - toe.y;
  // 以真实圆截面求鞋尖的切点。太小、落差大或已经越过的球只能目送。
  if (b.r < 4 || (Math.abs(dy) >= b.r && !a.kick)) return true;
  const gap = (s.lx - toe.x) * d.dir - Math.sqrt(Math.max(0, b.r ** 2 - dy ** 2));
  if ((s.lx - toe.x) * d.dir + travel <= 0) { a.kick = false; return true; }
  if (gap > 88) return true;
  a.kick ??= random() < KICK_CHANCE;
  if (!a.kick) return true;
  // 雪柱间距是 2.5 DIP，慢滚时中间的静止帧也属于本段行程。
  const speed = clamp(travel / sampleTime, 25, 380);
  a.speed = a.speed == null ? speed : a.speed * 0.75 + speed * 0.25;
  a.strike = Math.max(a.strike, Math.min(-0.001, -gap / a.speed));
  if ((s.lx - toe.x) * d.dir > b.r) return true;
  const touch = contactX(d, s, toe, travel);
  if (touch == null) return true;
  a.strike = 0;
  a.hit = play.kick(s, touch, d.dir * clamp(a.speed * 1.15, 124, 235));
  if (a.hit) dust(particles, d.ground.x + toe.x, toe.y, 7);
  return true;
}

function destination(d, s, play) {
  if (!play.stacks.includes(s) || s.balls.length !== 3 || !sameSpan(d, s) ||
      !play.visible(s, s.balls[2])) return null;
  const [lo, hi] = snowSpan(d.ground, d.lx);
  const dir = Math.sign(s.lx - d.lx) || 1;
  const space = 35 + s.balls[0].r * 1.7;
  const x = s.lx - dir * space;
  if (x < lo + margin || x > hi - margin || d.lx < lo + 24 || d.lx > hi - 24) return null;
  for (const other of play.stacks) {
    if (other === s || other.fall || other.roof !== s.roof) continue;
    const padding = 23 + other.balls[0].r;
    if (other.lx > Math.min(d.lx, x) - padding && other.lx < Math.max(d.lx, x) + padding) return null;
  }
  return x;
}

function celebrate(d, a, dt, play, particles) {
  const goal = destination(d, a.stack, play);
  if (goal == null || Math.abs(goal - a.goal) > 0.1) return false;
  if (a.arrived >= 0) {
    a.arrived += dt;
    return a.arrived < 2.34;
  }
  if (a.elapsed < 0.38) return true;
  if (Math.abs(a.goal - d.lx) < 0.01) {
    a.arrived = 0;
    return true;
  }
  const walk = a.walk;
  walk.elapsed = Math.min(walk.duration, walk.elapsed + dt * 1.3);
  const next = walk.from + (walk.to - walk.from) * walk.elapsed / walk.duration;
  const g = d.ground;
  if (g.baseY(next) !== g.baseY(d.lx) || Math.abs(crustY(g, next) - crustY(g, d.lx)) > 2 * CELL) return false;
  d.dir = Math.sign(walk.to - walk.from) || a.face;
  d.lx = d.goal = next;
  const beat = Math.floor(walk.elapsed * 3);
  if (beat > a.beat) {
    a.beat = beat;
    const x = next + d.dir * (beat % 2 ? 1 : -1) * 6;
    a.prints.push(x);
    if (a.prints.length > 8) a.prints.shift();
    dust(particles, g.x + x, crustY(g, x), 3);
  }
  if (walk.elapsed >= walk.duration) {
    d.dir = a.face;
    a.arrived = 0;
  }
  return true;
}

export class DodoReactions {
  constructor(d, random = Math.random) {
    this.d = d;
    this.random = random;
    this.reset();
  }

  reset() {
    this.current = this.invitation = null;
  }

  start(kind, dir, state) {
    const d = this.d;
    const from = d.walk || this.current ? { pose: d.inkPose(), dir: d.dir } : null;
    d.events?.reset();
    d.walking = false;
    d.walk = null;
    d.goal = d.lx;
    d.dir = dir;
    this.current = { kind, elapsed: 0, from, ...state };
  }

  step(dt, play, particles) {
    const d = this.d, car = d.ground.plow;
    const man = this.invitation;
    this.invitation = null;
    if (this.current?.kind !== 'dodge' && approaching(d, car) && this.lastCar !== car) {
      this.lastCar = car;
      d.cancelThrow();
      this.start('dodge', car.dir, { car, u: 0, ready: 0, landed: 0 });
    }
    if (this.current?.kind === 'dodge') {
      const a = this.current;
      a.elapsed += dt;
      if (dodge(d, a, dt, particles)) return true;
    } else if (d.busy || play.drag) {
      this.reset();
      return false;
    } else {
      const goal = man && destination(d, man, play);
      if (goal != null) {
        const face = Math.sign(man.lx - d.lx) || 1;
        this.start('celebrate', face, { stack: man, goal, face, beat: 0, prints: [], arrived: -1,
          walk: planWalk(0, d.lx, goal) });
      }
      if (!this.current) {
        const stack = play.stacks.find(s => s.dx && (d.lx - s.lx) * s.dx > 0 &&
          Math.abs(d.lx - s.lx) < 147 && loose(d, play, s));
        if (stack) this.start('ball', -Math.sign(stack.dx), { stack, still: 0, strike: -1 });
      }
      const a = this.current;
      if (!a) return false;
      a.elapsed += dt;
      if (a.kind === 'celebrate' ? celebrate(d, a, dt, play, particles)
        : trackBall(d, a, dt, play, particles, this.random)) return true;
    }
    this.reset();
    d.walkAt = Math.max(d.walkAt, d.time + 1);
    return false;
  }

  pose() {
    const a = this.current, d = this.d;
    const p = a.kind === 'dodge' ? dodgePose(a) : a.kind === 'ball' ? ballPose(a) : celebratePose(a);
    if (a.y != null) p.shadowY = crustY(d.ground, d.lx);
    else groundPose(p, d);
    // 让正在抬起的脚收回雪面，转身时保持两只脚的屏幕位置连续。
    if (a.from && a.elapsed < 0.15 && a.y == null && !a.hit) {
      const k = 1 - ramp(a.elapsed, 0, 0.15);
      const prev = a.from.pose, sign = d.dir * a.from.dir;
      for (const key of ['x', 'tilt', 'look', 'tipX']) p[key] += (prev[key] * sign - p[key]) * k;
      for (const key of ['y', 'squish', 'tipY']) p[key] += (prev[key] - p[key]) * k;
      for (const [i, f] of p.feet.entries()) {
        const old = prev.feet[sign > 0 ? i : 1 - i];
        for (const key of ['x', 'angle', 'knee']) f[key] += (old[key] * sign - f[key]) * k;
        for (const key of ['y', 'width']) f[key] += (old[key] - f[key]) * k;
        f.stance = false;
      }
    }
    return p;
  }
}
