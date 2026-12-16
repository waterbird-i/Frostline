import test from 'node:test';
import assert from 'node:assert/strict';
import { measureDock } from '../src/main/dock.js';
import { Ledges } from '../src/overlay/engine/roofs.js';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { Plow } from '../src/overlay/engine/plow.js';
import { PLOW } from '../src/overlay/engine/atlas.js';
import { Particles, T } from '../src/overlay/engine/particles.js';
import { Stroke } from '../src/overlay/engine/stroke.js';
import { SnowPlay } from '../src/overlay/engine/snowplay.js';
import { Renderer } from '../src/overlay/engine/renderer.js';

const contains = r => (x, y) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
const bounds = { x: -2132, y: -1340, width: 1913, height: 1221 };
for (const [edge, x, y, width, height] of [
  ['bottom', -1725, -178, 987, 59], ['bottom', -1943, -213, 1520, 94],
  ['left', -2132, -1101, 47, 848], ['right', -284, -1204, 65, 983],
]) {
  test('独立屏幕偏移与缩放不改变点坐标 · '+edge+' '+width+'×'+height, () => {
    const dock = { edge, x, y, width, height };
    for (const scaleFactor of [1, 1.25, 2]) {
      const workArea = { ...bounds, height: bounds.height - (edge === 'bottom' ? height : 0) };
      assert.deepEqual(measureDock({ bounds, workArea, scaleFactor }, contains(dock)), dock);
      // 自动隐藏后露出时工作区仍可能等于整屏。
      assert.deepEqual(measureDock({ bounds, workArea: bounds, scaleFactor }, contains(dock)), dock);
    }
  });
}
test('全屏、隐藏热区和同一全屏窗口编号不会抬高整条边', () => {
  const display = { bounds, workArea: bounds };
  assert.equal(measureDock(display, () => false), null);
  assert.equal(measureDock(display, () => true), null);
  assert.equal(measureDock(display, contains({ ...bounds, y: -121, height: 2 })), null);
});

const bottom = { x0: 301, y0: 628, x1: 908, y1: 700, edge: 'bottom' };
const env = { W: 1200, H: 700, topLimit: 20, radius: 12, maxWindowSnow: 46, maxGroundSnow: 220, onSpill() {} };
function setup() {
  const l = new Ledges(), play = new SnowPlay(l), p = new Particles(5000), stroke = new Stroke();
  const sync = (dock, windows = []) => l.sync(windows, 1/60, {
    ...env, clip: { x0: 0, y0: 0, x1: env.W, y1: env.H, dock },
  });
  sync(bottom);
  play.width = env.W; play.height = env.H;
  const g = l.ground;
  return { l, g, sync, play, p, stroke };
}

test('台阶内外精确承载，换位保留雪柱，侧置只避让实体，隐藏后归还底边', () => {
  const { l, g, sync, play } = setup();
  g.h.fill(7);
  assert.deepEqual([300.99, 301, 907.99, 908].map(x => g.baseY(x)), [700, 628, 628, 700]);
  assert.equal(l.hit(110, 610, 628), null);
  assert.equal(l.hit(500, 610, 628).sy, 621);
  assert.equal(l.hit(1030, 610, 700).sy, 693);
  assert(!play.inside(600, 660) && play.inside(600, 627) && play.inside(250, 660));
  const snow = g.h;
  sync({ ...bottom, x0: 210, x1: 970, y0: 642 });
  assert.equal(g.baseY(225), 642);
  assert.equal(g.y + g.drop[90], 642);
  sync({ x0: 0, x1: 59, y0: 130, y1: 569, edge: 'left' });
  assert.equal(g.baseY(225), 700);
  assert(play.inside(20, 682) && !play.inside(20, 365));
  sync(null);
  assert.equal(snow, g.h);
  assert(g.drop.every(v => !v) && g.h.every(v => v === 7));
  assert.equal(l.hit(600, 620, 680), null);
  assert(play.inside(600, 660));
  sync(bottom, [{ id: 9, x: 20, y: 465, w: 650, h: 180, z: 0 }]);
  assert.equal(l.hit(188, 460, 480).roof.id, 9);
});

test('分数缩放用实际帧缓冲大小裁剪，雪面三角带在两处台阶各自断开', () => {
  const { g } = setup();
  g.h.fill(12); g.peak = 12;
  const renderer = Object.assign(Object.create(Renderer.prototype), {
    W: 1611, H: 989, canvas: { width: 2014, height: 1236 }, dpr: 1.25,
    pileData: new Float32Array(8192), pileRanges: [],
  });
  assert.deepEqual(renderer.clipPixels({ x0: 0, y0: 0, x1: 1611, y1: 989 }), { x: 0, y: 0, w: 2014, h: 1236 });
  renderer.buildPiles([g]);
  const ranges = renderer.pileRanges;
  assert.equal(ranges.length, 6);
  for (const [i, x] of [[2, bottom.x0], [4, bottom.x1]]) {
    assert.equal(renderer.pileData[(ranges[i]-1)*7], x);
    assert.equal(renderer.pileData[ranges[i]*7], x);
    assert.equal(Math.abs(renderer.pileData[(ranges[i]-1)*7+1] - renderer.pileData[(ranges[i]+1)*7+1]), 72);
  }
});

test('落雪穿过两侧旧基线，分别在屏底和 Dock 顶沉积', () => {
  const { l, g, p } = setup();
  for (const x of [145, 585, 995]) {
    const i = p.spawn(T.MID);
    p.x[i] = x; p.y[i] = 625; p.vy[i] = 90; p.seed[i] = 0; p.mass[i] = 15;
  }
  const step = () => p.step(1/15, { ...env, t: 0, wind: 0, ledges: l, depositMul: 1 });
  step();
  assert.equal(p.n, 2);
  assert(g.heightAt(585) > 0 && g.heightAt(145) === 0);
  assert(p.y[0] > bottom.y0 && p.y[1] > bottom.y0);
  for (let i = 0; i < 14; i++) step();
  assert.equal(p.n, 0);
  assert(g.h.slice(50, 72).some(v => v > 0) && g.h.slice(388, 413).some(v => v > 0));
});

test('双角色脚下不取跨台阶的平均值，中央与两侧投球都能落地', () => {
  const { g, p } = setup();
  for (const character of ['dodo', 'bird']) for (const x of [140, 299, 303, 590, 907, 911, 1050]) {
    const d = new Dodo(g);
    g.h.fill(11);
    d.character = character; d.lx = d.goal = x; d.walkAt = Infinity;
    assert.equal(d.y, g.baseY(x) - 11);
    assert.equal(d.request(), 'ready');
    assert.equal(g.baseY(d.source), g.baseY(d.goal));
    let held = false, flying = false;
    for (let i = 0; i < 300 && d.busy; i++) {
      d.step(1/60, p, true, false);
      held ||= d.held > 0; flying ||= !!d.shot;
    }
    assert(held && flying && !d.busy);
  }
});

for (const [region, from] of [['左侧', 45], ['中央', 460], ['右侧', 955]]) {
  test(region+'支撑面慢滚、快扫和落球，局部命中避开 Dock', () => {
    const { g, p, play, stroke } = setup();
    g.h.fill(14);
    const y = g.baseY(from) - 5;
    for (let i = 0; i <= 60; i++) stroke.sample({ x: from + i * 2.5, y }, 1/60, play, p);
    assert.equal(play.stacks.length, 1);
    const s = play.stacks[0], ball = s.balls[0];
    assert.equal(s.foot, g.surfaceY(s.lx));
    assert.equal(play.target(ball)?.id, ball.id);
    assert.equal(play.target({ x: 600, y: 671 }), null);
    assert(play.begin(ball.id, { x: ball.x, y: ball.y }));
    play.release({ x: from + 75, y: 400 }, p);
    for (let i = 0; i < 70; i++) play.step(1/60);
    assert.equal(play.stacks[0].foot, g.surfaceY(from + 75));
    stroke.reset();
    const before = g.h.reduce((s, h) => s + h, 0);
    stroke.sample({ x: from, y }, 1/60, play, p);
    stroke.sample({ x: from + 180, y }, .05, play, p);
    assert(g.h.reduce((s, h) => s + h, 0) < before && p.counts[T.CLUMP] > 0);
  });
}

test('铲车双向越过两处台阶，车轮与三处雪人的承载随同一基底变化', () => {
  for (const dir of [-1, 1]) {
    const { l, g, p, play } = setup();
    for (const lx of [110, 620, 1050]) {
      const s = { roof: g, lx, balls: [13, 10, 8].map(r => ({ r, mass: Math.PI*r*r })) };
      play.stacks.push(s); play.place(s);
      assert.equal(s.foot, g.baseY(lx));
    }
    const car = new Plow(g, { dir, scale: 1.3, speed: 410, delay: 0, fullPass: true });
    const bases = new Set();
    for (let i = 0; i < 550 && !car.done; i++) {
      car.update(1/60, p, l, play);
      if (car.state !== 'drive') continue;
      const q = car.world(32, PLOW.GROUND, {});
      assert.equal(q.y, g.baseY(q.x)); bases.add(q.y);
    }
    assert.deepEqual([...bases].sort(), [628, 700]);
    assert(car.done && !play.stacks.length);
  }
});
