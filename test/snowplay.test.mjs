import test from 'node:test';
import assert from 'node:assert/strict';
import { CELL, Ledges } from '../src/overlay/engine/roofs.js';
import { SnowPlay } from '../src/overlay/engine/snowplay.js';
import { Stroke } from '../src/overlay/engine/stroke.js';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { Plow } from '../src/overlay/engine/plow.js';
import { Particles, T } from '../src/overlay/engine/particles.js';

const env = { W: 960, H: 540, topLimit: 25, radius: 12, maxWindowSnow: 40, maxGroundSnow: 200, onSpill() {} };
const window1 = { id: 1, x: 80, y: 230, w: 700, h: 130, z: 1 };
const cover = { id: 2, x: 230, y: 120, w: 200, h: 200, z: 0 };
const liveMass = r => r.h.reduce((sum, h) => sum + h * CELL, 0);
const close = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, a + ' ≉ ' + b);

function setup(windows = []) {
  const ledges = new Ledges();
  ledges.sync(windows, 1 / 60, env);
  const play = new SnowPlay(ledges);
  play.width = env.W; play.height = env.H;
  const p = new Particles(5000), g = ledges.ground;
  const stroke = new Stroke();
  const move = (x, y, dt = 1 / 60) => stroke.sample({ x, y }, dt, play, p);
  function trace(a, b, y, speed = 150, fps = 60) {
    const steps = Math.ceil(Math.abs(b - a) / speed * fps);
    stroke.reset();
    for (let i = 0; i <= steps; i++) move(a + (b - a) * i / steps, y, 1 / fps);
  }
  return { ledges, play, p, g, stroke, move, trace };
}

function trio(roofIndex) {
  const s = setup([window1]);
  const r = roofIndex == null ? s.g : s.ledges.list[roofIndex];
  r.h.fill(14);
  for (const from of [145, 350, 560]) s.trace(from, from + 140, r.y - 6);
  assert.equal(s.play.stacks.length, 3);
  return { ...s, r };
}

function stackOne({ play, p }, from, to, cancel = false) {
  const b = from.balls.at(-1), top = to.balls.at(-1);
  const point = { x: top.x, y: top.y - top.r - b.r };
  assert.equal(play.begin(b.id, { x: b.x, y: b.y }), true);
  play.move(point);
  assert.equal(play.drag.snap?.s, to);
  if (cancel) play.cancel();
  else play.release(point, p);
  return point;
}

function man(index) {
  const s = trio(index);
  const [a, b, c] = s.play.stacks;
  stackOne(s, a, b); stackOne(s, c, b);
  assert.equal(b.balls.length, 3);
  return { ...s, snowman: b };
}

test('慢划只扣真实雪量，15/30/60/120 帧路径一致，静止不增长', () => {
  const masses = [];
  for (const fps of [15, 30, 60, 120]) {
    const { g, trace, move, play, p } = setup();
    g.h.fill(11);
    const total = liveMass(g);
    assert.equal(g.mass, 0);
    trace(90, 390, 534, 150, fps);
    assert.equal(play.stacks.length, 1);
    const b = play.stacks[0].balls[0];
    close(total - liveMass(g), b.mass);
    close(Math.PI * b.r ** 2, b.mass);
    close(b.x, 390);
    assert.ok(b.angle > 0);
    assert.equal(p.n, 0);
    const m = b.mass;
    for (let i = 0; i < fps; i++) move(390, 534, 1 / fps);
    assert.equal(b.mass, m);
    masses.push(m);
  }
  for (const m of masses) close(m, masses[0], 2);
});

test('低速死区、短划、竖划、空地、剪裁和停帧不造球', () => {
  const { g, trace, move, play, ledges } = setup();
  trace(80, 410, 535);
  g.h.fill(9);
  const initial = liveMass(g);
  trace(110, 190, 536, 6);
  trace(100, 118, 536);
  trace(80, 320, 405);
  for (let i = 0; i < 100; i++) move(230, 400 + i);
  move(800, 535, 1);
  ledges.clip = { x0: 0, x1: 560, y0: 0, y1: 540 };
  trace(600, 850, 537);
  assert.equal(play.stacks.length, 0);
  assert.equal(liveMass(g), initial);
});

test('低帧快扫跨过的每列都扣雪，快慢互斥，换屏重置速度', () => {
  const { g, move, play, p, stroke } = setup();
  g.h.fill(15);
  move(100, 530); move(610, 530, 0.12);
  assert.ok([...g.h.slice(42, 240)].every(h => h < 15));
  assert.ok(p.counts[T.POWDER] > 0 && p.counts[T.CLUMP] > 0);
  assert.equal(play.stacks.length, 0);
  move(621, 530, 1 / 30);
  assert.equal(stroke.sweeping, true);
  stroke.sample(null, 0.01, play, p);
  assert.deepEqual(move(30, 530), { x: 30, y: 530, vx: 0, vy: 0 });
  assert.equal(stroke.sweeping, false);
});

test('重复划过会复用已有球，耗尽或到达上限后不会多扣', () => {
  const { g, trace, play } = setup();
  g.h.fill(35);
  const initial = liveMass(g);
  trace(100, 255, 536);
  const b = play.stacks[0].balls[0];
  close(b.r, 32);
  trace(235, 450, 537);
  assert.equal(play.stacks.length, 1);
  close(initial - liveMass(g), b.mass);
  g.h.fill(0); g.mass = 1e8;
  const old = b.mass;
  trace(400, 720, 539);
  assert.equal(b.mass, old);
  assert.equal(play.stacks.length, 1);
});

test('窗沿扣雪与命中均避开遮挡，随窗口移动，切换空间时撤销拖动', () => {
  const { ledges, trace, play } = setup([cover, window1]);
  const roof = ledges.roofs.get(1);
  roof.h.fill(14);
  trace(260, 410, 226); trace(250, 415, 224, 1100, 15);
  assert.ok(roof.h.every(v => v === 14));
  trace(490, 645, 223);
  const s = play.stacks[0], b = s.balls[0];
  assert.equal(s.roof, roof);
  ledges.sync([{ ...window1, x: 100, y: 260 }], 1 / 60, env);
  play.step(1 / 60);
  close(b.x, 665);
  assert.equal(play.target(b).id, b.id);
  ledges.sync([{ ...cover, x: b.x - 1 }, window1], 1 / 60, env);
  play.step(1 / 60);
  ledges.sync([{ ...cover, x: b.x - 1 }, window1], 1 / 60, env);
  assert.equal(play.target(b), null);
  ledges.sync([window1], 1 / 60, env);
  play.step(1 / 60);
  assert.ok(play.begin(b.id, { x: b.x, y: b.y }));
  ledges.sync([], 1 / 60, env);
  play.move({ x: 110, y: 165 });
  assert.equal(play.drag, null);
  assert.equal(play.target(b), null);
  ledges.sync([window1], 1 / 60, env);
  play.step(1 / 60);
  assert.equal(play.target(b).id, b.id);
});

test('两球能拆放、取消恢复，第三颗只在正常松手时合成一次', () => {
  const s = trio(), { play, p } = s;
  const [a, b, c] = play.stacks;
  const mass = [a, b, c].reduce((m, t) => m + t.balls[0].mass, 0);
  stackOne(s, a, b);
  assert.equal(b.balls.length, 2);
  const top = b.balls[1];
  assert.ok(play.begin(top.id, { x: top.x, y: top.y }));
  play.release({ x: 180, y: 100 }, p);
  assert.equal(b.balls.length, 1);
  for (let i = 0; i < 90; i++) play.step(1 / 60);
  const split = play.stacks.find(t => t.balls.includes(top));
  close(top.x, 180); assert.equal(split.fall, null);
  assert.equal(split.roof, s.ledges.list[0]);
  stackOne(s, split, b);
  stackOne(s, c, b, true);
  assert.equal(b.balls.length, 2);
  assert.equal(c.balls.length, 1);
  const point = stackOne(s, c, b);
  const n = p.n;
  play.release(point, p);
  assert.equal(play.stacks.length, 1);
  assert.equal(b.balls.length, 3);
  assert.equal(p.n, n);
  assert.equal(play.target(b.balls[0]), null);
  close(b.balls.reduce((m, t) => m + Math.PI * t.r ** 2, 0), mass);
});

test('异平面、垂直近失、水平近失均不碎，真实碰撞后雪粒受重力下落', () => {
  const { play, p, snowman, g, ledges } = man();
  const b = snowman.balls[0];
  const blade = { left: b.x - 3, right: b.x + 2, top: b.y - 5, bottom: b.y, dir: 1 };
  play.collide(ledges.list[0], blade, p);
  play.collide(g, { ...blade, top: b.y + b.r + 1, bottom: b.y + b.r + 10 }, p);
  play.collide(g, { ...blade, left: b.x + b.r + 1, right: b.x + b.r + 4 }, p);
  assert.equal(play.stacks.length, 1);
  play.collide(g, blade, p);
  assert.equal(play.stacks.length, 0);
  assert.ok(p.counts[T.POWDER] >= 100 && p.counts[T.CLUMP] > 0);
  const k = p.type.indexOf(T.CLUMP), v = p.vy[k];
  p.step(1 / 120, { ledges, W: 960, H: 540, t: 0, wind: 0 });
  assert.ok(p.vy[k] > v);
});

test('铲刃双向低帧末步跨过雪人，等待、入场、取消不误判', () => {
  for (const dir of [-1, 1]) {
    const { play, p, snowman, r, ledges } = man(0);
    r.h.fill(0);
    const car = new Plow(r, { dir, scale: 1, speed: 1600, delay: 0.2, fullPass: true });
    car.update(0.1, p, ledges, play);
    car.update(0.1, p, ledges, play);
    assert.equal(play.stacks.length, 1);
    car.update(0.6, p, ledges, play);
    car.frontLx = snowman.lx - dir * 60;
    car.endLx = snowman.lx + dir * 30;
    car.speed = 1600;
    car.update(1 / 15, p, ledges, play);
    assert.equal(car.state, 'dump');
    assert.equal(play.stacks.length, 0);
  }
  const { play, p, r, ledges } = man();
  const car = new Plow(r, { dir: 1, scale: 1, speed: 500, delay: 0 });
  car.abort = true;
  car.update(0.1, p, ledges, play);
  assert.equal(play.stacks.length, 1);
});

test('厚雪和边缘上的雪人都在铲刃到达后才被清掉', () => {
  for (const dir of [-1, 1]) for (const depth of [0, 14, 125]) {
    const { play, p, snowman, r, ledges } = man();
    r.h.fill(depth);
    snowman.lx = dir > 0 ? 45 : 915;
    play.step(1 / 30);
    const car = new Plow(r, { dir, scale: 1.3, speed: 240, delay: 0.2, fullPass: true });
    for (let i = 0; i < 100 && play.stacks.length; i++) {
      car.update(1 / 30, p, ledges, play); play.step(1 / 30);
      if (i < 21) assert.equal(play.stacks.length, 1);
    }
    assert.equal(play.stacks.length, 0, 'depth ' + depth);
  }
});

test('dodo 没雪时拒绝、取真实积雪、蓄力、抛物线、落地溅雪、关闭', () => {
  const { g, p } = setup();
  const d = new Dodo(g);
  assert.equal(d.request(), 'empty');
  g.h.fill(12);
  const initial = liveMass(g);
  assert.equal(d.request(), 'ready');
  assert.equal(d.request(), 'busy');
  for (let i = 0; i < 50; i++) d.step(1 / 60, p, true, false);
  assert.ok(d.held > 0); close(d.held, initial - liveMass(g));
  for (let i = 0; i < 60; i++) d.step(1 / 60, p, false, false);
  assert.ok(d.visible && d.shot?.vy < 0);
  for (let i = 0; i < 33; i++) d.step(1 / 60, p, false, false);
  assert.ok(d.shot?.vy > 0);
  for (let i = 0; i < 60; i++) d.step(1 / 60, p, false, false);
  assert.equal(d.busy, false);
  assert.ok(p.counts[T.POWDER] > 0 && p.counts[T.CLUMP] > 0);
  assert.equal(d.request(), 'ready');
  for (let i = 0; i < 40; i++) d.step(1 / 60, p, true, false);
  d.stop();
  assert.equal(d.busy || d.visible || !!d.held, false);
});

test('刚超过快扫阈值也不会先滚出小球，慢速反向会重新累计路径', () => {
  const { g, trace, move, play, p, stroke } = setup();
  g.h.fill(12);
  trace(50, 450, 537, 400, 120);
  assert.equal(play.stacks.length, 0);
  assert.ok(p.counts[T.POWDER] > 0);
  stroke.reset();
  for (let i = 0; i < 60; i++) move(630 + 5 * Math.sin(i * 0.55), 537);
  assert.equal(play.stacks.length, 0);
});

test('小鸟遮挡时球心不拦截，清空和关闭都不会生成新球', () => {
  const { play, g, trace } = setup();
  g.h.fill(14);
  trace(150, 340, 535);
  const b = play.stacks[0].balls[0];
  play.blockers({ x: b.x, y: b.y + 31, visible: true }, []);
  assert.equal(play.target(b), null);
  play.blockers({ visible: false }, []);
  assert.equal(play.target(b).id, b.id);
  assert.ok(play.begin(b.id, { x: b.x, y: b.y }));
  play.clear();
  play.cancel();
  assert.equal(play.drag, null);
  assert.equal(play.stacks.length, 0);
});

test('dodo 会自动取雪，但拖动等忙碌期间不主动发起', () => {
  const { g, p } = setup();
  g.h.fill(14);
  const d = new Dodo(g);
  d.next = 0;
  d.step(1 / 60, p, true, false);
  assert.equal(d.busy, false);
  d.step(1 / 60, p, true, true);
  assert.equal(d.busy, true);
  for (let i = 0; i < 120; i++) d.step(1 / 60, p, true, true);
  assert.ok(d.shot);
  d.stop();
  assert.equal(d.shot, null);
  assert.equal(d.visible, false);
});

test('仅剩很薄的积雪时按可见雪柱计量，完全耗尽时返回零', () => {
  const { g } = setup();
  g.h.fill(0);
  g.h[50] = 0.4;
  const before = liveMass(g);
  const taken = g.scoop(110, 140, 1);
  close(taken, before);
  assert.equal(g.scoop(110, 140, 1), 0);
  assert.equal(liveMass(g), 0);
});

test('按住后离开本屏恢复原位，迟到的松手不会触发合成', () => {
  const s = trio(), { play, p } = s;
  const [a, b, c] = play.stacks;
  stackOne(s, a, b);
  const top = b.balls.at(-1), last = c.balls[0];
  const point = { x: top.x, y: top.y - top.r - last.r };
  assert.ok(play.begin(last.id, { x: last.x, y: last.y }));
  play.move(point);
  assert.ok(play.drag.snap);
  play.move({ x: -1, y: 150 });
  play.release(point, p);
  assert.equal(play.drag, null);
  assert.equal(b.balls.length, 2);
  assert.equal(c.balls.length, 1);
});

test('两向铲刃跨帧扫过地面和窗沿的三颗独立球，球不平移，热区同步消失', () => {
  for (const index of [undefined, 0]) for (const dir of [-1, 1]) {
    const { play, p, ledges, r, stroke } = trio(index);
    stroke.reset();
    r.h.fill(0);
    play.step(1 / 60);
    const balls = play.stacks.map(s => s.balls[0]);
    const xs = balls.map(b => b.x);
    assert.ok(play.target(balls[1]));
    const car = new Plow(r, { dir, scale: 1, speed: 9000, delay: 0, fullPass: true });
    car.update(0.1, p, ledges, play);
    car.update(0.6, p, ledges, play);
    assert.equal(play.stacks.length, 3);
    car.speed = 9000;
    car.frontLx = balls[1].x - r.x - dir * 275;
    car.endLx = car.frontLx + dir * 550;
    car.update(1 / 15, p, ledges, play);
    assert.equal(car.state, 'dump');
    assert.deepEqual(balls.map(b => b.x), xs);
    assert.equal(play.stacks.length, 0);
    assert.equal(play.hover, null);
    assert.equal(play.target(balls[1]), null);
    assert.equal(play.begin(balls[1].id, balls[1]), false);
    assert.ok(p.counts[T.CLUMP] >= 27);
    assert.ok(p.counts[T.POWDER] >= 108);
  }
});

test('单球铲刃相切即碎，近失、异平面、正在滚动或空中越过不碎', () => {
  const { g, play, p, ledges, trace, stroke } = setup([window1]);
  g.h.fill(14);
  trace(300, 470, 535);
  const s = play.stacks[0], b = s.balls[0];
  const sweep = { left: 390, right: 550, top: 470, bottom: 540, dir: -1 };
  play.collide(g, sweep, p);
  assert.equal(play.stacks.length, 1);
  stroke.reset();
  play.step(1 / 60);
  play.collide(ledges.list[0], sweep, p);
  play.collide(g, { ...sweep, right: b.x - b.r - 0.01 }, p);
  play.collide(g, { ...sweep, bottom: b.y - b.r - 0.01 }, p);
  play.collide(g, { ...sweep, right: b.x - b.r * 0.8, bottom: b.y - b.r * 0.8 }, p);
  assert.equal(play.stacks.length, 1);
  assert.ok(play.kick(s, s.lx, 5));
  play.step(0.1, p);
  play.collide(g, sweep, p);
  assert.equal(play.stacks.length, 1);
  for (let i = 0; i < 100; i++) play.step(1 / 60, p);
  assert.ok(!s.fall);
  play.collide(g, { ...sweep, right: b.x - b.r }, p);
  assert.equal(play.stacks.length, 0);
});

test('保留两层堆和手中的球，铲掉吸附目标后取消拖动不复活已碎的球', () => {
  const s = trio(), { play, p, g } = s;
  const [a, b, c] = play.stacks;
  play.step(1 / 60);
  stackOne(s, a, b);
  const blade = { left: 100, right: 800, top: 400, bottom: 540, dir: 1 };
  play.collide(g, { ...blade, right: 550 }, p);
  assert.equal(b.balls.length, 2);
  const top = b.balls[1], dest = c.balls[0];
  assert.ok(play.begin(top.id, { x: top.x, y: top.y }));
  play.move({ x: dest.x, y: dest.y - dest.r - top.r });
  assert.equal(play.drag.snap.s, c);
  play.collide(g, blade, p);
  assert.equal(play.drag.ball, top);
  assert.ok(!play.drag.snap);
  assert.equal(play.stacks.length, 0);
  play.cancel();
  assert.deepEqual(play.stacks.map(t => t.balls), [[top]]);
});

test('拖起再松手的球只在落地后参与清雪，重复扫过不再散雪', () => {
  const { g, play, trace, p } = setup();
  g.h.fill(12);
  trace(120, 285, 535);
  play.step(1 / 60);
  const b = play.stacks[0].balls[0];
  const blade = { left: 240, right: 530, top: 480, bottom: 540, dir: 1 };
  assert.ok(play.begin(b.id, { x: b.x, y: b.y }));
  play.collide(g, blade, p);
  assert.equal(play.drag.ball, b);
  play.release({ x: 460, y: 485 }, p);
  play.step(1 / 60);
  assert.ok(play.stacks[0].fall);
  assert.ok(!play.hasPlowTarget(g));
  play.collide(g, blade, p);
  assert.equal(play.stacks.length, 1);
  for (let i = 0; i < 30; i++) play.step(1 / 60);
  assert.ok(play.hasPlowTarget(g));
  play.collide(g, blade, p);
  assert.equal(play.stacks.length, 0);
  const total = p.n;
  assert.ok(total > 0);
  play.collide(g, blade, p);
  assert.equal(p.n, total);
});
