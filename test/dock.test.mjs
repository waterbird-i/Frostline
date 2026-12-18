import test from 'node:test';
import assert from 'node:assert/strict';
import { measureDock } from '../src/main/dock.js';
import { Ledges } from '../src/overlay/engine/roofs.js';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { Plow, groundPlows } from '../src/overlay/engine/plow.js';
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

test('三辆车同时、双向清雪，车尾和铲刃始终留在各自的台阶上', () => {
  for (const dir of [-1, 1]) {
    const { l, g, p, play } = setup();
    g.x = 12;
    for (const lx of [31, 275, 342, 620, 882, 933, 1150]) {
      const s = { roof: g, lx, balls: [13, 10, 8].map(r => ({ r, mass: Math.PI*r*r })) };
      play.stacks.push(s); play.place(s);
      assert.equal(s.foot, g.baseY(lx));
    }
    const cars = g.spans.map((span, i) => new Plow(g, {
      dir: i === 1 ? -dir : dir, span, scale: 1.3 + i * 0.5, speed: 230 + i * 40, delay: 0, fullPass: true,
    }));
    let together = false, independent = false;
    for (let i = 0; i < 360 && g.plows.length; i++) {
      for (const [k, car] of cars.entries()) {
        const prev = car.frontLx;
        car.update(1/30, p, l, play);
        if (!car.active) continue;
        const [left, right] = [[0, 301], [301, 908], [908, 1200]][k];
        for (const box of [car.bodyBounds(), car.bladeBounds()]) {
          assert(box.left >= g.x + left - 1e-6 && box.right <= g.x + right + 1e-6);
        }
        assert((car.frontLx - prev) * car.dir >= 0);
        assert(Math.abs(car.frontLx - prev) <= car.vmax / 30 + 1e-6);
        if (car.state !== 'drive') continue;
        const q = car.world(32, PLOW.GROUND, {});
        assert.equal(q.y, k === 1 ? 628 : 700);
      }
      together ||= cars.every(c => c.state === 'drive' && c.pop === 1);
      independent ||= cars.some(c => c.done) && cars.some(c => c.state === 'drive');
    }
    assert(together && independent && cars.every(c => c.done) && !g.plows.length);
    assert.deepEqual(play.stacks.map(s => s.lx), []);
  }
});

test('手动与自动派车复用原雪量门槛，忙碌区段不会重复出车，窄段按整车宽度取舍', () => {
  const { g, p, play, sync, l } = setup();
  const send = manual => groundPlows(g, play, { visible: false }, manual, 1);
  g.mass = 400;
  assert.equal(send(false).length, 0);
  g.mass++;
  g.peak = 170;
  const cars = send(false);
  assert.deepEqual(cars.map(c => c.span), [[0, 301], [301, 908], [908, 1200]]);
  assert(cars.every(c => c.delay === 1.2 && c.s === 3.4));
  assert.equal(send(true).length, 0);
  for (let i = 0; i < 200; i++) {
    for (const car of cars) {
      car.update(1/30, p, l, play);
      const box = car.bodyBounds();
      assert(box.left >= car.left - 1e-6 && box.right <= car.right + 1e-6);
    }
    if (cars.some(c => c.done)) break;
  }
  assert(cars[0].done || cars[2].done);
  assert(!cars[1].done);
  assert.equal(send(true).length, cars.filter(c => c.done).length);
  sync({ ...bottom, x0: 48, x1: 1060, y0: 625 });
  g.mass = 0;
  const next = send(true);
  assert.deepEqual(next.map(c => c.span), [[48, 1060], [1060, 1200]]);
  assert(next[1].s >= 1.3 && next[1].s * PLOW.W < 140);
  assert.equal(send(true).length, 0);
});

test('Dock 伸缩只重算前方终点，不能挤动车身或让撤车动画越界', () => {
  const { g, l, sync, p, play } = setup();
  const car = new Plow(g, { span: g.spans[0], dir: 1, scale: 1.3, delay: 0, speed: 230 });
  for (let i = 0; i < 60; i++) car.update(1/60, p, l, play);
  const x = car.frontLx;
  sync({ ...bottom, x0: 321 });
  assert.equal(car.frontLx, x);
  assert.equal(car.endLx, 321 - (PLOW.W - PLOW.BLADE_FRONT) * car.s);
  assert.equal(g.plowAt(320), car);
  sync({ ...bottom, x0: x - 2 });
  assert(car.abort && car.done && !g.plows.length);
  for (const dir of [-1, 1]) {
    const incoming = new Plow(g, { span: g.spans[1], dir, scale: 2, delay: 0, speed: 250, fullPass: true });
    incoming.update(1/60, p, l, play);
    incoming.update(1/60, p, l, play);
    incoming.abort = true;
    incoming.update(1/60, p, l, play);
    assert(!g.plows.length && !incoming.active && incoming.done);
  }
});

test('台阶改变时不搬动车辆，隐藏、侧置与无 Dock 的副屏沿连续底边行驶', () => {
  const { g, p, play, sync, l } = setup();
  const send = () => groundPlows(g, play, { visible: false }, true, 0);
  const [left, top, right] = send();
  for (let i = 0; i < 60; i++) for (const c of g.plows) c.update(1/60, p, l, play);
  sync({ ...bottom, y0: 610 });
  assert(top.done && top.abort && !top.active && left.active && right.active);
  assert.equal(g.plowAt(35), left);
  assert.equal(g.plowAt(998), right);
  assert.equal(send().length, 1);
  sync(null);
  assert(g.plows.length === 0 && left.done && right.done);
  for (const dock of [null, { edge: 'left', x0: 0, y0: 150, x1: 60, y1: 550 }]) {
    sync(dock);
    const cars = send();
    assert.equal(cars.length, 1);
    const [car] = cars;
    assert.deepEqual([car.left, car.right], [0, 1200]);
    for (let i = 0; i < 300 && !car.done; i++) {
      car.update(1/30, p, l, play);
      if (car.state === 'drive') assert.equal(car.world(32, PLOW.GROUND, {}).y, 700);
    }
    assert(car.done);
  }
  const [single] = send();
  sync(bottom);
  assert(single.done && single.abort && send().length === 3);
});

test('铲刃、雪堆、卸雪和落雪都遵守同一侧的非整列边界，雪人跨层相交也不碎', () => {
  for (const [index, dir, lx] of [[0, 1, 302], [1, -1, 300], [1, 1, 909], [2, -1, 907]]) {
    const { g, p, play, l, sync } = setup();
    sync({ ...bottom, y0: 690 });
    const span = g.spans[index];
    const car = new Plow(g, { span, dir, scale: 1.5, speed: 270, delay: 0 });
    const other = { roof: g, lx, balls: [13, 10, 8].map(r => ({ r, mass: Math.PI*r*r })) };
    play.stacks.push(other);
    const inLane = i => g.spanAt(g.colX(i)) === span;
    g.h.fill(8);
    play.place(other);
    assert(!play.hasMan(g, span));
    // 直接送入一个几何上确实相交的铲刃，检验碰撞函数本身也拒绝隔层命中。
    play.collide(g, { left: lx - 3, right: lx + 3, top: 600, bottom: 700, dir }, p, span);
    for (let i = 0; i < 300 && !car.done; i++) car.update(1/30, p, l, play);
    assert(car.done && play.stacks.includes(other));
    assert(g.h.every((h, i) => inLane(i) ? h === 0 : h === 8));
    assert(p.counts[T.CLUMP] && p.counts[T.POWDER]);
    g.h.fill(0);
    g.deposit((dir > 0 ? car.right : car.left) - dir, 20, 8);
    g.relax(1/30, () => {});
    assert(g.h.every((h, i) => inLane(i) || !h));
    assert.equal(l.hit(500, 696, 699), null);
  }
});

test('满宽 Dock 只有顶面一辆，极窄 Dock 两侧独立，屏外矩形不分段', () => {
  const { g, sync, play } = setup();
  const send = () => groundPlows(g, play, { visible: false }, true, 0);
  sync({ ...bottom, x0: -10, x1: 1210 });
  assert.deepEqual(send().map(c => c.span), [[0, 1200]]);
  assert.equal(g.baseY(1200), 628);
  assert(g.drop.every(d => d === -72));
  sync({ ...bottom, x0: 589, x1: 621 });
  assert.deepEqual(send().map(c => c.span), [[0, 589], [621, 1200]]);
  assert.equal(g.plows.length, 2);
  sync({ ...bottom, x0: 1250, x1: 1600 });
  assert.equal(g.dock, null);
  assert.deepEqual(send().map(c => c.span), [null]);
});
