import { crustY } from './snowSurface.js';

// 动作手稿 02 的 200 × 200 设计坐标。正方向朝右，鞋底 y=0，镜像在绘制时统一应用。
export const INK_SCALE = 0.345;
export const PLAY_AT = [1.46, 1.41, 1.46];
export const PERIOD = [2 / 3, 1, 2 / 3];
const strides = [18, 24, 36 / INK_SCALE / 1.5];
const TAU = Math.PI * 2;
const unit = (n) => Math.max(0, Math.min(1, n));
function smooth(n) {
  const u = unit(n);
  return u * u * (3 - 2 * u);
}
export const ramp = (x, a, b) => smooth((x - a) / (b - a));
export const wave = (n) => Math.sin(Math.PI * unit(n));
const mod = (x, n) => ((x % n) + n) % n;

// 每个角色各持有两个独立的袋。新一轮先排除上轮末项，再在剩余项中等概率选取。
export function motionBag(random = Math.random) {
  const bag = [];
  let last;
  return () => {
    if (!bag.length) {
      bag.push(0, 1, 2);
      if (last !== undefined) [bag[last], bag[2]] = [bag[2], bag[last]];
    }
    const count = bag.length === 3 && last !== undefined ? 2 : bag.length;
    const index = count === 1 ? 0 : Math.floor(random() * count);
    last = bag.splice(index, 1)[0];
    return last;
  };
}

// 头、双耳和腿根共用头部变换。根点深埋在下颌内，弯腰时仍有足够的交叠。
export function local(p, x, y) {
  const dx = x * (1 + p.squish * 0.48),
    dy = y * (1 - p.squish);
  const c = Math.cos(p.tilt),
    s = Math.sin(p.tilt);
  return { x: p.x + dx * c - dy * s, y: p.y - 96 + dx * s + dy * c };
}
export function shoe(f, x, y) {
  const dx = f.side * (x > 10 ? 10 + (x - 10) * f.width : x),
    c = Math.cos(f.angle),
    s = Math.sin(f.angle);
  return { x: f.x + dx * c - y * s, y: f.y + dx * s + y * c };
}
export function idlePose(t) {
  const feet = [-1, 1].map((side) => ({ side, x: side * 11, y: -22, width: 1, angle: 0, knee: 0, stance: true }));
  return { x: 0, y: 0, tilt: 0, squish: 0, look: 0, tipX: 0, tipY: -62, blink: t > 2.84 && t < 2.95, feet, air: 0 };
}

export function walkDistance(kind, seconds) {
  return (seconds / PERIOD[kind]) * (kind === 2 ? 1 : 2) * strides[kind] * INK_SCALE;
}
export function planWalk(kind, from, to) {
  const distance = Math.abs(to - from) / INK_SCALE;
  const steps = kind === 2 ? 1 : 2;
  // 只在整拍上收步。将余量分摊给每一步，使落脚点与真实行程相符。
  const cycles = Math.max(1, Math.ceil(distance / (steps * strides[kind]) - 1e-6));
  const duration = cycles * PERIOD[kind];
  return { kind, from, to, duration, elapsed: 0, stride: distance / (cycles * steps) };
}
export function walkPose({ kind: i, elapsed: t, duration, stride }) {
  const p = idlePose(mod(t, 4));
  if (i < 2) {
    const high = i === 1,
      period = PERIOD[i],
      cycle = mod(t / period, 1),
      beat = mod(cycle * 2, 1);
    const lift = wave(beat) ** 2;
    p.y = (high ? 3 : 1) - (high ? 13 : 6) * lift;
    // 抬脚时重心略移向另一侧的支撑脚，身体起伏沿用原节拍。
    p.x = 2 + (high ? 3 : 1.6) * Math.sin(TAU * beat) - (high ? 5.4 : 3.5) * Math.sin(TAU * cycle);
    p.tilt = high
      ? -0.045 + 0.077 * Math.cos(TAU * (cycle - 0.09)) - 0.037 * lift
      : 0.018 + 0.023 * Math.sin(TAU * cycle);
    p.tipX = (high ? -7 : -3) + (high ? 5 : 1.8) * Math.sin(TAU * (beat - 0.15));
    p.tipY += high ? 2.6 * Math.cos(TAU * beat) : 0.95 * Math.cos(TAU * beat);
    p.look = high ? 3 : 4;
    p.hum = high;
    for (const [j, f] of p.feet.entries()) {
      const q = mod(cycle + j * 0.5, 1) * 2,
        u = mod(q, 1);
      f.stance = q < 1;
      const z = f.stance ? 0 : wave(u) ** 2;
      const offset = f.stance ? 0.5 - u : -0.5 - u + 2 * smooth(u);
      // 首步和收步只在各自摆腿期间调回站姿，支撑脚在世界坐标中锁定。
      const half = period / 2,
        shift = j ? 0 : half;
      const start = 1 - ramp(t, shift, shift + half);
      const end = ramp(t, duration - period + shift, duration - period + shift + half);
      const settle = start + end;
      f.x = f.side * (7 + stride / 2 + 4 * settle) + stride * offset;
      f.width = j ? 1 : 0.85 + 0.15 * settle - 0.14 * z;
      f.angle = z * ((high ? 0.38 : 0.23) * Math.cos(Math.PI * u) - (high ? 0.24 : 0.12));
      f.y -= (high ? 23 : 15) * z;
      f.knee = z * ((high ? 3 : 2) + f.side * 1.8);
    }
  } else {
    const cycle = mod(t * 1.5, 1),
      u = unit((cycle - 0.22) / 0.59);
    const lift = 4 * u * (1 - u),
      squash = wave(cycle / 0.22) ** 2 + 0.85 * wave((cycle - 0.81) / 0.19) ** 2;
    p.x = (smooth(u) - cycle) * stride;
    p.air = 30 * lift;
    p.y = 9 * squash - p.air;
    p.squish = 0.066 * squash - 0.031 * lift;
    p.tilt = 0.055 * Math.sin(TAU * cycle);
    p.tipX = -lift * 7 + 3 * Math.sin(TAU * cycle);
    p.tipY += 6 * squash - 3 * lift;
    p.blink = p.blink || (cycle > 0.84 && cycle < 0.95);
    for (const f of p.feet) {
      f.stance = !lift;
      f.x += p.x + f.side * 1.5 * lift;
      f.y -= p.air + 3 * lift;
      f.knee = f.side * 3 * squash;
      f.angle = f.side * 0.15 * lift;
    }
    if (t * 1.5 >= 0.81) p.dust = mod(cycle - 0.81, 1) / 0.29;
  }
  const amount = ramp(t, 0, 0.14) * ramp(duration - t, 0, 0.14);
  if (i !== 2) {
    p.x *= amount;
    p.y *= amount;
  }
  p.tilt *= amount;
  p.tipX *= amount;
  p.tipY = -62 + (p.tipY + 62) * amount;
  p.look *= amount;
  p.hum = p.hum && amount > 0.3;
  p.clock = t;
  return p;
}
export function playPose(i, s) {
  const p = idlePose(s);
  const load = ramp(s, 0.16, 0.64),
    release = ramp(s, 1.18, 1.46),
    rest = ramp(s, 1.48, 1.98);
  const bend = load - ramp(s, 0.65, 0.94),
    wind = ramp(s, 0.74, 1.14) - release,
    hit = release - rest;
  p.y = 9 * bend + 4 * wind - 7 * hit;
  p.x = 6 * bend - 6 * wind + 6 * hit;
  p.tilt = 0.14 * bend - 0.11 * wind + 0.11 * hit;
  p.look = 4 * ramp(s, 0, 0.24) * (1 - ramp(s, 1.75, 2.12));
  p.blink = s > 1.28 && s < 1.44;
  const f = p.feet[1];
  if (i === 0) {
    const hook = ramp(s, 0.3, 0.78) - ramp(s, 1.48, 1.94);
    p.x -= 10 * hook;
    p.tilt -= 0.12 * hook;
    f.x += 13 * hook + 16 * hit;
    f.y -= 5 * hook + 14 * hit;
    f.angle = -0.13 * hook - 0.47 * hit;
    f.knee = 3 * hook;
    f.stance = hook === 0 && hit === 0;
  } else if (i === 1) {
    const kick = ramp(s, 0.29, 0.63) - ramp(s, 0.65, 1.08);
    f.x += 20 * kick;
    f.y -= 12 * kick;
    f.angle = -0.42 * kick;
    f.knee = 4 * kick;
    f.stance = kick === 0;
    p.x += 7 * hit;
    p.tilt += 0.09 * hit;
    p.y -= 3 * hit;
    p.y -= 5 * kick;
    p.x -= 4 * kick;
  } else {
    p.tilt = 0.12 * bend - 0.22 * wind + 0.17 * hit;
    p.tipX = -13 * wind + 16 * hit;
    p.tipY += 6 * wind - 6 * hit;
  }
  p.clock = s;
  if (i === 2) p.spark = ramp(s, 0.26, 0.41) - ramp(s, 1.35, 1.46);
  return p;
}
// 起点取自实际雪柱，释放时刻和画面使用同一个接触点。薄雪生成小球，仍贴紧轮廓。
export function ballContact(p, i, s, ball, r) {
  const dr = r - 16;
  if (i === 0) {
    const u = ramp(s, 0.3, 0.78);
    const toe = shoe(p.feet[1], 27, -21 - dr);
    return { x: ball.x + (toe.x - ball.x) * u + 8 * wave(u), y: ball.y + (toe.y - ball.y) * u };
  }
  if (i === 1) {
    const up = unit((s - 0.54) / 0.87),
      forehead = local(p, 32, -54 - dr);
    return {
      x: ball.x + 55 * wave((s - 0.46) / 0.54) ** 1.6 + (forehead.x - ball.x) * up,
      y: ball.y - 23 * ramp(s, 0.3, 0.54) + (forehead.y - ball.y + 23) * up - 4 * 66 * up * (1 - up),
    };
  }
  const up = ramp(s, 0.26, 1.05),
    tip = local(p, p.tipX, p.tipY - 22 - dr);
  return { x: ball.x + (tip.x - ball.x) * up + 85 * wave(up), y: ball.y + (tip.y - ball.y) * up - 22 * wave(up) };
}

// 让两只鞋分别跟随脚下雪柱。避开 Dock 断层，坡面上的腿根随重心一起升降。
export function groundPose(p, d) {
  const g = d.ground,
    base = g.baseY(d.lx),
    y = d.y;
  let height = 0;
  for (const f of p.feet) {
    const x = d.lx + d.dir * (f.x + f.side * 4.5) * INK_SCALE;
    const dy = g.baseY(x) === base ? (crustY(g, x) - y) / INK_SCALE : 0;
    f.y += dy;
    height += dy / 2;
  }
  p.y += height;
  p.shadowY = y + height * INK_SCALE;
  return p;
}
