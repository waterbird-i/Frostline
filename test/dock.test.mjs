import test from 'node:test';
import assert from 'node:assert/strict';
import { measureDock } from '../src/main/dock.js';
import { CELL, Ledges } from '../src/overlay/engine/roofs.js';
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
  // 左翼、右翼、Dock 顶三段各自断开，Dock 顶最后绘制以保证两侧雪檐对称覆盖。
  assert.equal(ranges.length, 6);
  const [lStart, lCount, rStart, rCount, tStart, tCount] = ranges;
  assert.equal(renderer.pileData[(lStart + lCount - 1) * 7], bottom.x0);
  assert.equal(renderer.pileData[rStart * 7], bottom.x1);
  assert.equal(renderer.pileData[tStart * 7], bottom.x0);
  assert.equal(renderer.pileData[(tStart + tCount - 1) * 7], bottom.x1);
  // 无外伸雪檐时，Dock 顶两端在圆角切点处封口为零厚且基底精确落在圆角底端。
  assert.equal(renderer.pileData[tStart * 7 + 4], 0);
  assert.equal(renderer.pileData[(tStart + tCount - 1) * 7 + 4], 0);
  assert(Math.abs(renderer.pileData[(lStart + lCount - 1) * 7 + 1] - renderer.pileData[(tStart + 1) * 7 + 1] - (72 - g.rim.radius)) < 1e-4);
});

test('不同尺寸和分数边界的两端：薄雪贴圆弧变薄，深雪能竖直堆高，实体内不反穿', () => {
  const { l, g, sync, play } = setup();
  for (const [x0, x1, height] of [[173.5, 889.2, 42], [301, 908, 72], [33, 1161, 142], [505, 530, 65]]) {
    const y0 = g.y - height;
    sync({ ...bottom, x0, x1, y0 });
    const { radius: r, sides } = g.rim;
    g.h.fill(18);
    assert(r > 0 && r <= (x1 - x0) / 2);
    for (const { edge, dir } of sides) {
      let previous = 0;
      for (let k = 0; k <= 20; k++) {
        const d = r * k / 20, x = edge - dir * d;
        const base = g.rim.base(x), thickness = g.rim.thickness(x, 18);
        assert(Math.abs((base - y0 - r) ** 2 + (r - d) ** 2 - r ** 2) < 1e-6);
        assert(thickness >= previous - 1e-6);
        // 薄雪贴圆角柔和收边；深雪可在圆角内侧竖直堆积，不再被固定 1.35 斜率削成斜坡。
        const thin = g.rim.thickness(x, 5);
        assert(thin <= 5 + 1e-6 && (k > 0 || thin === 0));
        previous = thickness;
        if (!k) { assert.equal(thickness, 0); continue; }
        const sy = g.surfaceY(x);
        assert(Math.abs(sy - base + thickness) < 1e-6);
        assert(!l.occluded(x, base - .01, -1) && l.occluded(x, base + .01, -1));
        assert.equal(l.hit(x, y0 - 60, sy - .01), null);
        assert.equal(l.hit(x, sy - .1, sy).sy, sy);
        assert.equal(l.hit(x, base + 2, g.y + 1), null);
        if (thickness > 1) assert(play.onSnow(g, x, sy + .5));
      }
      // 暴风雪深雪（h=190）在距边 r/2 处应显著高于旧线性斜坡 (r/2)*1.35，形成接近竖直的厚雪壁。
      const deepMid = g.rim.thickness(edge - dir * (r * 0.5), 190);
      assert(deepMid > 120, `expected steep vertical pile at r/2, got ${deepMid}`);
    }
  }
  for (const dock of [null, { ...bottom, edge: 'left' }, { ...bottom, edge: 'right' }]) {
    sync(dock);
    assert(!g.rim && g.spans.length === 1);
    assert.equal(g.surfaceY(540), g.y - 18);
  }
});

function snowMass(g, span) {
  return g.h.slice(span.first, span.last + 1).reduce((m, h) => m + h, 0) * CELL;
}

test('自然积雪只在新增积累时脱落，沿弧滑出后下坠，两侧落地与途中雪量逐帧守恒', () => {
  for (const fps of [15, 60, 120]) {
    const { g } = setup();
    const [left, top, right] = g.spans;
    g.h.fill(6, top.first, top.last + 1);
    g.relax(1/fps);
    assert(g.rim.sides.every(s => !s.slide));
    g.h.fill(18, top.first, top.last + 1);
    const before = snowMass(g, top), counts = [0, 0], fallen = [0, 0];
    const xs = [Infinity, -Infinity];
    for (let i = 0; i < fps * 12; i++) {
      g.relax(1/fps);
      let moving = 0;
      for (const [j, { dir, edge, slide }] of g.rim.sides.entries()) {
        if (!slide) continue;
        if (!slide.age) counts[j]++;
        moving += slide.mass;
        assert(slide.mass > 0 && slide.mass <= 24.001);
        assert((slide.x - xs[j]) * dir >= 0);
        xs[j] = slide.x;
        if (slide.vy) {
          assert((slide.x - edge) * dir >= slide.radius - 1e-6);
          assert(slide.y >= g.rim.base(edge));
          fallen[j]++;
        } else if (g.spanAt(slide.x) === top) {
          assert(slide.y < g.rim.base(slide.x));
        }
      }
      assert(Math.abs(g.mass + moving - before) < .002);
    }
    assert.deepEqual(counts, [1, 1]);
    assert(fallen.every(n => n > 0));
    for (const span of [left, right]) assert(Math.abs(snowMass(g, span) - 24) < .002);
    assert(Math.abs(before - snowMass(g, top) - 48) < .002);
    g.h.fill(28, top.first, top.last + 1);
    g.relax(1/fps);
    assert(g.rim.sides.every(s => s.slide));
  }
});

test('一侧积雪只落向本侧，途中隐藏 Dock 只结算一次，下方淹没或无余地时不滑落', () => {
  for (const dir of [-1, 1]) {
    const { g, sync } = setup();
    const [left, top, right] = g.spans;
    const wing = dir < 0 ? left : right, opposite = dir < 0 ? right : left;
    const first = dir < 0 ? top.first : top.last - 24;
    g.h.fill(26, first, first + 25);
    const before = snowMass(g, top);
    g.relax(1/60);
    assert.deepEqual(g.rim.sides.map(s => !!s.slide), [dir < 0, dir > 0]);
    sync(null);
    sync(null);
    assert(Math.abs(snowMass(g, wing) - 24) < .001 && snowMass(g, opposite) === 0);
    assert(Math.abs(snowMass(g, g.spans[0]) - before) < .001);
    sync({ ...bottom, x0: 6, x1: g.w - 6 });
    g.h.fill(28); g.relax(1/60);
    assert(!g.rim.sides.some(s => s.slide));
    sync(bottom);
    g.h.fill(90); g.relax(1/60);
    assert(!g.rim.sides.some(s => s.slide));
    g.maxH = 18;
    g.h.fill(18); g.relax(1/60);
    assert(!g.rim.sides.some(s => s.slide));
  }
});

test('Dock 车双向卸雪只把已扣的一小团送到同侧底面，不产生第二份实心抛射物', () => {
  for (const dir of [-1, 1]) {
    const { g, l, play, p } = setup();
    const [left, top, right] = g.spans;
    g.h.fill(18, top.first, top.last + 1);
    const car = new Plow(g, { span: top, dir, scale: 1.5, speed: 240, delay: 0, fullPass: true });
    let carried = 0;
    for (let i = 0; i < 360; i++) {
      g.relax(1/60);
      car.update(1/60, p, l, play);
      const slide = g.rim.sides.find(s => s.dir === dir).slide;
      if (slide?.age === 0) carried += slide.mass;
      assert.equal(p.counts[T.CLUMP], 0);
    }
    assert(car.done && carried > 0 && carried <= 32);
    assert(Math.abs(snowMass(g, dir < 0 ? left : right) - carried) < .002);
    assert.equal(snowMass(g, dir < 0 ? right : left), 0);
    assert(snowMass(g, top) < .1);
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
    assert.equal(d.y, g.surfaceY(x));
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

function snowman(play, g, lx) {
  const s = { roof: g, lx, balls: [13, 10, 8].map(r => ({ r, mass: Math.PI * r * r })) };
  play.stacks.push(s);
  play.place(s);
  return s;
}

test('左右屏底与 Dock 顶三车双向清扫，入场、行驶、卸雪和退场都不越阶', () => {
  for (const dir of [-1, 1]) {
    const { l, g, p, play } = setup();
    g.h.fill(12);
    assert.deepEqual(g.spans.map(s => [s.start, s.end]), [[0, 301], [301, 908], [908, 1200]]);
    const cars = g.spans.map(span => new Plow(g, { span, dir, scale: 1.9, speed: 410, delay: 0, fullPass: true }));
    const men = [110, dir > 0 ? 330 : 879, 1050].map(x => snowman(play, g, x));
    let together = false;
    for (let i = 0; i < 550 && cars.some(c => !c.done); i++) {
      for (const [j, car] of cars.entries()) {
        const others = play.stacks.filter(s => s !== men[j]);
        car.update(1/60, p, l, play);
        assert(others.every(s => play.stacks.includes(s)));
        if (!car.active) continue;
        const { start, end } = car.span, box = car.bodyBounds();
        assert.equal(car.world(32, PLOW.GROUND, {}).y, j === 1 ? 628 : 700);
        if (start > 0) assert(box.left >= start - 1e-6);
        if (end < g.w) assert(box.right <= end + 1e-6);
      }
      together ||= cars.every(c => c.state === 'drive');
    }
    assert(together && cars.every(c => c.done && !c.span.plow));
    assert.equal(play.stacks.length, 0);
    assert(g.h.every(h => h < 0.1));
  }
});

test('单车只读写本段雪柱，分数列边界按本段高度卸雪，邻段雪人不受影响', () => {
  for (const dir of [-1, 1]) for (const j of [0, 1, 2]) {
    const { l, g, p, play, sync } = setup();
    sync({ ...bottom, y0: 692 });
    g.h.fill(125);
    const span = g.spans[j], edge = dir > 0 ? span.end : span.start;
    const car = new Plow(g, { span, dir, scale: 1.3, speed: 350, delay: 0, fullPass: true });
    const other = edge > 0 && edge < g.w ? snowman(play, g, edge + dir) : null;
    snowman(play, g, span.start + 0.1);
    snowman(play, g, span.end - 0.1);
    const dumped = [];
    car.eject = (_p, x, y) => { if (x === edge + dir * 2) dumped.push(y); };
    for (let i = 0; i < 450 && !car.done; i++) {
      g.relax(1/60);
      car.update(1/60, p, l, play);
    }
    assert(car.done && dumped.length > 0);
    const base = g.baseY(span.start);
    assert(dumped.every(y => y >= base - car.bladeH && y < base));
    assert.deepEqual(play.stacks, other ? [other] : []);
    assert(g.h.every((h, i) => i < span.first || i > span.last ? h === 125 : h < 0.1));
  }
});

test('两翼朝侧壁卸雪时雪粉散开，真实粒子不会从 Dock 下方回填到顶面', () => {
  const { g, l, p, play } = setup();
  const [left, top, right] = g.spans;
  g.h.fill(16);
  g.h.fill(0, top.first, top.last + 1);
  const cars = [left, right].map(span => new Plow(g, {
    span, dir: span === left ? 1 : -1, scale: 1.3, speed: 230, delay: 0, fullPass: true,
  }));
  let sprayed = false;
  for (let i = 0; i < 360; i++) {
    p.step(1/60, { ...env, t: i/60, wind: 0, ledges: l, depositMul: 1 });
    g.relax(1/60);
    for (const car of cars) car.update(1/60, p, l, play);
    if (cars.some(c => c.state === 'dump') && p.counts[T.POWDER]) sprayed = true;
  }
  assert(sprayed && cars.every(c => c.done));
  assert(g.h.slice(top.first, top.last + 1).every(h => h === 0));
});

test('自动按各段宽度分摊雪量阈值，只给达标且空闲的区间派车', () => {
  const { g, play } = setup();
  const dispatch = () => groundPlows(g, play, {}, false, 0);
  g.h.fill(0.3);
  assert.equal(dispatch().length, 0);
  const [left, top, right] = g.spans;
  g.h.fill(0.4, left.first, left.last + 1);
  assert.deepEqual(dispatch().map(c => c.span), [left]);
  g.h.fill(0.4);
  assert.deepEqual(dispatch().map(c => c.span), [top, right]);
  assert.equal(dispatch().length, 0);
  for (const span of g.spans) span.plow.finish();
  assert.equal(dispatch().length, 3);
});

test('手动派车覆盖薄雪和无雪的雪人，滚球、脚底和反向补铲只看本段', () => {
  const { g, play, p, l } = setup();
  const [left, top, right] = g.spans;
  const man = snowman(play, g, 307);
  g.h[left.first + 10] = 0.01;
  const cars = groundPlows(g, play, {}, true, 0);
  assert.deepEqual(cars.map(c => c.span), [left, top]);
  for (const c of cars) c.update(0.2, p, l, play);
  const other = snowman(play, g, 960);
  g.h.fill(10);
  play.step(1/60);
  assert.equal(man.foot, g.rim.base(man.lx));
  assert.equal(other.foot, 690);
  assert.equal(play.roll(g, 410, 1, null, 624), null);
  assert(play.roll(g, 1070, 1, null, 696));
  for (const c of cars) { c.checkAgain = true; c.finish(); }
  assert.equal(cars[0].retry(play), null);
  const retry = cars[1].retry(play);
  assert.equal(retry.span, top);
  assert.equal(retry.dir, -cars[1].dir);
  assert(!left.plow && !right.plow);
});

test('窄段跳过，切换 Dock 立即撤掉旧车，隐藏、侧置和无 Dock 仍是整段单车', () => {
  const { g, play, sync } = setup();
  sync({ ...bottom, x0: 90, x1: 1090 });
  g.h.fill(12);
  const dispatch = () => groundPlows(g, play, {}, true, 0);
  const cars = dispatch();
  assert.deepEqual(cars.map(c => c.span), [g.spans[1]]);
  sync(null);
  assert(cars[0].done && cars[0].abort);
  for (const dock of [null, { ...bottom, edge: 'left' }, { ...bottom, edge: 'right' }]) {
    sync(dock);
    const [car] = dispatch();
    assert.equal(g.plow, car);
    assert.equal(car.span.end - car.span.start, g.w);
    assert.equal(dispatch().length, 0);
    car.finish();
    assert.equal(g.plow, null);
  }
});

test('暴风雪边缘竖直堆积与黏性雪檐：生长、超限成块崩落守恒、停止后静止不抖动', () => {
  const { l, g } = setup();
  const [left, top, right] = g.spans;
  const r = g.rim.radius;
  const beforeTotal = () => snowMass(g, left) + snowMass(g, top) + snowMass(g, right)
    + g.rim.sides.reduce((s, side) => s + side.chunks.reduce((a, c) => a + c.mass, 0), 0);

  let added = 0;
  let calved = [0, 0];
  let maxOv = [0, 0];
  let powderCalls = 0;
  const onPowder = () => { powderCalls++; };

  // 模拟暴风雪向 Dock 顶面持续大量沉积（两翼保持低雪以便持续观察雪檐崩落）
  for (let frame = 0; frame < 600; frame++) {
    if (frame < 360) {
      // 每帧给 Dock 顶均匀增雪，同时记录精确增雪质量
      const pre = beforeTotal();
      for (let i = top.first; i <= top.last; i++) {
        g.h[i] = Math.min(g.maxH, g.h[i] + 0.35);
      }
      added += beforeTotal() - pre;
    }
    const prevOv = g.rim.sides.map(s => s.overhang);
    g.relax(1 / 60, () => {}, { wind: 90, onPowder });
    for (let j = 0; j < 2; j++) {
      const s = g.rim.sides[j];
      maxOv[j] = Math.max(maxOv[j], s.overhang);
      if (s.overhang < prevOv[j] - 0.5) calved[j]++;
    }
    // 全程逐帧质量严格守恒
    assert(Math.abs(beforeTotal() - added) < 0.05, `mass drift at frame ${frame}: ${beforeTotal()} vs ${added}`);
  }

  // 1) 两侧均长出了明显的黏性雪檐，且顺风侧(右侧 wind=+90)可达较大外伸且不超过物理上限
  assert(maxOv[0] > 4 && maxOv[1] > 4, `overhang too small: ${maxOv}`);
  assert(g.rim.sides.every(s => s.overhang <= Math.min(11, r * 0.55) * 1.15));
  // 2) 暴风雪增厚期间两侧都触发了成块崩落、产生碎雪粉并真实落到同侧两翼
  assert(calved[0] >= 1 && calved[1] >= 1, `expected calving on both sides: ${calved}`);
  assert(powderCalls > 0);
  assert(snowMass(g, left) > 40 && snowMass(g, right) > 40);
  // 3) 边缘仍能竖直堆高（距边 5 DIP 处的可见高度远高于旧 5*1.35=6.75 的干沙斜坡）
  const y0 = g.y + g.dock.drop;
  const visLeft = y0 - g.surfaceY(g.dock.start + 5);
  const visRight = y0 - g.surfaceY(g.dock.end - 5);
  assert(visLeft > 60 && visRight > 60, `expected vertical edge pile, got L=${visLeft}, R=${visRight}`);
  // 4) 外伸雪檐顶面能承接下落雪花，而雪檐下方空间仍保持穿透
  const rightSide = g.rim.sides[1];
  const probeX = g.dock.end + rightSide.overhang * 0.5;
  const hitTop = l.hit(probeX, y0 - 200, y0 + 50);
  assert(hitTop && hitTop.roof === g && hitTop.lx < g.dock.end);
  assert.equal(l.hit(probeX, g.rim.base(g.dock.end) + 2, g.rim.base(g.dock.end) + 10), null);

  // 5) 停止降雪后，再模拟 300 帧静止观察：无新崩落、雪檐与边缘高度平滑收敛且无抖动
  const snapOv = g.rim.sides.map(s => s.overhang);
  let prevFrameOv = [...snapOv];
  let prevEdgeH = [g.heightAt(g.dock.start + 6), g.heightAt(g.dock.end - 6)];
  for (let frame = 0; frame < 300; frame++) {
    g.relax(1 / 60, () => {}, { wind: 0 });
    assert(g.rim.sides.every(s => s.chunks.length === 0));
    const curEdgeH = [g.heightAt(g.dock.start + 6), g.heightAt(g.dock.end - 6)];
    for (let j = 0; j < 2; j++) {
      // 无回弹/闪烁抖动，单帧变化微乎其微
      assert(Math.abs(g.rim.sides[j].overhang - prevFrameOv[j]) < 0.02);
      assert(Math.abs(curEdgeH[j] - prevEdgeH[j]) < 0.05);
      prevFrameOv[j] = g.rim.sides[j].overhang;
      prevEdgeH[j] = curEdgeH[j];
    }
  }
  for (let j = 0; j < 2; j++) assert(Math.abs(g.rim.sides[j].overhang - snapOv[j]) < 0.25);

  // 6) 渲染三角带包含外伸雪檐且最外端精准归零封口，清空积雪后雪檐立即归零不悬空
  const renderer = Object.assign(Object.create(Renderer.prototype), {
    W: 1200, H: 700, canvas: { width: 1200, height: 700 }, dpr: 1,
    pileData: new Float32Array(8192), pileRanges: [],
  });
  renderer.buildPiles([g]);
  const [, , , , tStart, tCount] = renderer.pileRanges;
  assert(renderer.pileData[tStart * 7] < bottom.x0);
  assert(renderer.pileData[(tStart + tCount - 1) * 7] > bottom.x1);
  assert(renderer.pileData[tStart * 7 + 4] < 1e-4);
  assert(renderer.pileData[(tStart + tCount - 1) * 7 + 4] < 1e-4);

  g.h.fill(0);
  g.relax(1 / 60);
  assert(g.rim.sides.every(s => s.overhang === 0 && s.chunks.length === 0));
});

test('同层连续性：两翼高于或低于 Dock 顶面融合时合成单一连续三角带，接缝无叠层与明暗跳变', () => {
  const { g } = setup();
  const [left, top, right] = g.spans;
  const renderer = Object.assign(Object.create(Renderer.prototype), {
    W: 1200, H: 700, canvas: { width: 1200, height: 700 }, dpr: 1,
    pileData: new Float32Array(8192), pileRanges: [],
  });

  // 1) 双侧融合：左翼(h=180)高于 Dock 顶(h=70 -> y=558)，右翼(h=95 -> y=605)低于 Dock 顶(y=558)但已没过 Dock 圆角
  g.h.fill(180, left.first, left.last + 1);
  g.h.fill(70, top.first, top.last + 1);
  g.h.fill(95, right.first, right.last + 1);
  g.peak = 180;
  renderer.buildPiles([g]);
  assert.equal(renderer.pileRanges.length, 2, '两侧均接触融合时应合并为单条连续 TRIANGLE_STRIP');
  const [start, count] = renderer.pileRanges;
  const cols = count / 2;
  let prevX = -Infinity;
  let prevTopY = null;
  for (let k = 0; k < cols; k++) {
    const o = (start + k * 2) * 7;
    const x = renderer.pileData[o];
    const topY = renderer.pileData[o + 1] + 2.6;
    const th = renderer.pileData[o + 4];
    const botY = renderer.pileData[o + 7 + 1] - 6;
    // x 严格递增，零重叠 overdraw
    assert(x > prevX, `non-monotonic x at col ${k}: ${x} <= ${prevX}`);
    // 整条融合带统一使用屏底 botY = g.y，确保接缝处 t = d/h 与 v_anchor 零明暗跳变
    assert(Math.abs(botY - g.y) < 1e-4, `botY discontinuity at x=${x}: ${botY}`);
    assert(Math.abs(th - (g.y - topY)) < 1e-3);
    // 接缝两侧顶面连续过渡，无深 V 断崖或 0 厚凹口
    if (prevTopY !== null && (Math.abs(x - bottom.x0) < 25 || Math.abs(x - bottom.x1) < 25)) {
      assert(Math.abs(topY - prevTopY) < 25, `steep seam discontinuity at x=${x}: ${prevTopY} -> ${topY}`);
      assert(th > 50, `unexpected seam dip at x=${x}: th=${th}`);
    }
    prevX = x;
    prevTopY = topY;
  }

  // 2) 单侧融合：左翼高(h=180)与 Dock 顶(h=50)融合，右翼低(h=25)保持分离不重叠
  g.h.fill(180, left.first, left.last + 1);
  g.h.fill(50, top.first, top.last + 1);
  g.h.fill(25, right.first, right.last + 1);
  g.peak = 180;
  renderer.buildPiles([g]);
  assert.equal(renderer.pileRanges.length, 4, '单侧融合应为 2 条三角带（右翼独立 + 左翼与 Dock 顶融合）');
  const [, , mStart, mCount] = renderer.pileRanges;
  assert.equal(renderer.pileData[mStart * 7], 0);
  assert(renderer.pileData[(mStart + mCount - 1) * 7] >= bottom.x1);

  // 3) Dock 顶清空(h=0)而两翼仍高(h=180)时：不融合、不在空 Dock 画雪，高出部分收成圆肩
  g.h.fill(180, left.first, left.last + 1);
  g.h.fill(0, top.first, top.last + 1);
  g.h.fill(25, right.first, right.last + 1);
  g.peak = 180;
  renderer.buildPiles([g]);
  assert.equal(renderer.pileRanges.length, 6);
  const [lStart, lCount] = renderer.pileRanges;
  const leftLastTopY = renderer.pileData[(lStart + lCount - 2) * 7 + 1] + 2.6;
  const leftInnerTopY = renderer.pileData[(lStart + lCount - 16) * 7 + 1] + 2.6;
  assert(leftLastTopY > leftInnerTopY + 30, `expected rounded shoulder beside empty Dock: edge=${leftLastTopY}, inner=${leftInnerTopY}`);
});
