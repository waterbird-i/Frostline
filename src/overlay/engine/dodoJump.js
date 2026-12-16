import { groundPose, idlePose, ramp, wave } from './dodoMotion.js';
import { safeFootX } from './dodoEvents.js';
import { crustY } from './snowSurface.js';

const GRAVITY = 1340;
const PREP = 0.19, LAND = 0.26;
const mix = (a, b, t) => a + (b - a) * t;

function clear(g, x, play) {
  const span = g.spanAt(x);
  return !span.plow && x >= span.start + 34 && x <= span.end - 34 &&
    Math.abs(crustY(g, x - 9) - crustY(g, x + 9)) <= 10 &&
    !play?.stacks.some(s => s.roof === g && !s.fall && Math.abs(s.lx - x) < 32 + s.balls[0].r);
}

// 靠近台阶时把本次散步的终点选成起跳点。下层需要更长的助跑和落地空间。
export function dockRoute(d, play) {
  const g = d.ground;
  if (!g.rim || d.character !== 'dodo' || d.time < d.crossAfter || play?.drag) return null;
  const up = !g.spanAt(d.lx).onDock;
  const [left, right] = g.rim.sides;
  const { edge, dir } = d.lx - left.edge < right.edge - d.lx ? left : right;
  const room = dir < 0 ? edge : g.w - edge;
  const lo = edge + dir * Math.min(room - 34, 57 - g.dock.drop * 0.24);
  const hi = edge - dir * Math.max(41, g.rim.radius + 16);
  const from = up ? lo : hi, to = up ? hi : lo;
  if ((lo - edge) * dir < 52 || Math.abs(d.lx - from) > 74 || !g.spanAt(hi).onDock ||
      !clear(g, lo, play) || !clear(g, hi, play) || crustY(g, lo) - crustY(g, hi) < 8) return null;
  return { rim: g.rim, edge, up, from, to };
}

export function takeOff(d, route, play) {
  const g = d.ground;
  if (g.rim !== route.rim || d.busy || play?.drag || !clear(g, route.from, play) || !clear(g, route.to, play)) return;
  const { from, to, edge } = route;
  const start = crustY(g, from), end = crustY(g, to);
  // 匀速前进、恒定重力。鞋尖和后脚经过台阶时都须高于上层，深雪会相应提高弧顶。
  const upper = Math.min(start, end), peak = upper - 34;
  const cross = (edge - from) / (to - from);
  const u = cross + (route.up ? -1 : 1) * 22 / Math.abs(to - from);
  const clearance = (mix(start, end, u) - upper + 11) / (u * (1 - u));
  const arc = Math.max(clearance, (Math.sqrt(start - peak) + Math.sqrt(end - peak)) ** 2);
  if (start - (arc + start - end) ** 2 / (4 * arc) < 70) return;
  d.events?.reset();
  d.dir = Math.sign(to - from);
  d.jump = { ...route, start, arc, duration: Math.sqrt(2 * arc / GRAVITY), t: -PREP, u: 0 };
}

export function jumpStep(d, dt, particles) {
  const a = d.jump, g = d.ground;
  if (g.rim !== a.rim) {
    // 隐藏、换边或尺寸变化时取消旧轨迹，从当前高度就近落地。
    if (a.y == null) { d.jump = null; return; }
    a.rim = g.rim;
    a.from = d.lx;
    a.to = safeFootX(g, d.lx);
    a.start = a.y;
    a.t = 0;
    a.duration = Math.max(.18, Math.sqrt(2 * Math.abs(crustY(g, a.to) - a.start) / GRAVITY));
    a.arc = Math.max(0, crustY(g, a.to) - a.start);
  }
  const prev = a.t;
  a.t += dt;
  if (a.t < 0) {
    if (g.spanAt(a.from).plow || g.spanAt(a.to).plow) d.jump = null;
    return;
  }
  const dust = n => particles?.powder(d.x, crustY(g, d.lx) - 1, 0, -35, 55, n, 0, 1.2);
  if (prev < 0) dust(5);
  a.u = Math.min(1, a.t / a.duration);
  d.goal = d.lx = mix(a.from, a.to, a.u);
  a.y = mix(a.start, crustY(g, a.to), a.u) - a.arc * a.u * (1 - a.u);
  if (a.u < 1) return;
  a.y = null;
  if (prev < a.duration) {
    dust(9);
    d.crossAfter = d.time + 20;
    d.walkAt = Math.max(d.walkAt, d.time + 4);
  }
  if (a.t >= a.duration + LAND || g.spanAt(d.lx).plow) d.jump = null;
}

export function jumpPose(d) {
  const { t, u, duration, up } = d.jump;
  const p = idlePose(0), lift = wave(u);
  const press = wave((t + PREP) / PREP) + wave((t - duration) / LAND);
  p.clock = t;
  p.squish = .105 * press - .025 * lift;
  p.y = 14 * press - 2 * lift;
  p.tilt = .12 * press + .09 * lift;
  p.tipX = -11 * lift;
  p.tipY += 8 * press - 3 * lift;
  p.look = 5 * lift;
  p.down = (up ? -6 : 6) * lift;
  p.blink = t > duration && press > .7;
  p.air = 50 * lift;
  for (const f of p.feet) {
    f.stance = !u || u === 1;
    f.x += f.side * 8 * lift;
    f.y -= (f.side > 0 ? 19 : 10) * lift;
    f.angle = -f.side * .3 * lift;
    f.knee = f.side * (3 * press + 4 * lift);
  }
  if (u > 0 && u < 1) {
    p.shadowY = crustY(d.ground, d.lx);
    p.air = Math.max(p.air, 50 * ramp(p.shadowY - d.y, 8, 65));
    return p;
  }
  return groundPose(p, d);
}
