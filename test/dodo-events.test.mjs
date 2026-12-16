import test from 'node:test';
import assert from 'node:assert/strict';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { DodoEvents, DODO_HIT } from '../src/overlay/engine/dodoEvents.js';
import { Roof } from '../src/overlay/engine/roofs.js';
import { crustY } from '../src/overlay/engine/snowSurface.js';
import { Particles } from '../src/overlay/engine/particles.js';

const clips = Object.fromEntries(Object.entries({ appear: 3.51, idle: 4.25, drag: 1.49, fall: 2.15, exit: 0.92 })
  .map(([name, duration]) => [name, { duration, frames: [{ until: duration / 2 }, { until: duration }] }]));

function desk(random = () => 0.5) {
  const g = new Roof('desktop', 'ground');
  g.setGeometry(1280, 0, null, { start: 282, end: 1010, drop: -70 });
  g.x = 18;
  g.y = 760;
  const d = new Dodo(g);
  d.character = 'dodo';
  d.lx = d.goal = 150;
  d.walkAt = d.next = Infinity;
  const e = d.events = new DodoEvents(d, clips, random);
  const tick = (t, snow = false) => d.step(t, null, snow, true);
  tick(0.01);
  const point = { x: d.x, y: d.y - 33 };
  return { d, g, e, point, tick };
}

test('原作登场和告别各播一遍，待机按随机间隔插入，空雪不散步或扣雪', () => {
  for (const random of [0, 0.5, 0.99]) {
    const { e, d, g, tick, point } = desk(() => random);
    d.pickWalk = d.pickPlay = () => assert.fail('原作不能消耗桌面轮次');
    e.play('appear');
    tick(2);
    assert.equal(e.frame, clips.appear.frames[1]);
    assert.equal(e.target(point).id, DODO_HIT);
    assert.equal(d.request(), 'empty');
    tick(1.52);
    assert.equal(e.current, null);
    assert.equal(e.idleAt, d.time + 1.5 + 3.5 * random);
    tick(e.idleAt - d.time + 0.001);
    assert.equal(e.current.name, 'idle');
    assert.equal(d.visible, true);
    assert.equal(e.target(point).id, DODO_HIT);
    tick(4.26);
    assert(!e.current && !d.busy && !g.h.some(Boolean));
    e.play('exit');
    tick(0.8);
    assert(!e.finished && d.visible);
    tick(0.13);
    assert(e.finished && !d.visible);
    tick(5);
    assert(!e.current && !d.visible);
  }
});

test('整身与六点余量随实际图块镜像，热区外和渡渡鸟穿透，轻点不触发起飞', () => {
  const { d, e, point } = desk();
  e.ink = { left: -82, right: 100, top: -171, bottom: 3 };
  for (const dir of [1, -1]) {
    d.dir = dir;
    const { x, y, width, height } = e.target(point);
    assert.equal(x, Math.floor(d.x - (dir > 0 ? 82 : 100) * .345) - 6);
    for (const u of [x, x + width - 1]) for (const v of [y, y + height - 1]) {
      assert.equal(e.target({ x: u, y: v }).id, DODO_HIT);
    }
    for (const u of [x - 1, x + width]) assert.equal(e.target({ ...point, x: u }), null);
    for (const v of [y - 1, y + height]) assert.equal(e.target({ ...point, y: v }), null);
  }
  e.ink = null;
  assert.equal(e.target(point), null);
  e.ink = undefined;
  d.character = 'bird';
  assert.equal(e.target(point), null);
  d.character = 'dodo';
  assert(e.begin(point));
  e.move({ x: point.x + 2, y: point.y + 1 });
  e.release(point);
  assert(!e.grab && !e.air && !e.current && d.lx === 150);
});

for (const x of [86, 281, 283, 615, 1009, 1012, 1200]) {
  test('拖拽、松手、接触真实雪面再着陆，目标横坐标 ' + x, () => {
    const { d, g, e, point, tick } = desk();
    g.h.fill(14);
    point.y = d.y - 33;
    const original = g.h.slice();
    assert(e.begin(point));
    const next = { x: g.x + x, y: point.y - 300 };
    e.move(next);
    assert.equal(e.current.name, 'drag');
    tick(1.63, true);
    assert(Math.abs(e.current.elapsed - 0.14) < 1e-6);
    assert.equal(d.request(), 'busy');
    assert.equal(d.lx, x);
    const y = d.y;
    e.release(next);
    assert.equal(d.lx, x);
    assert.equal(d.y, y);
    assert(e.air && !e.grab);
    let elapsed = 0;
    while (e.air && elapsed < 2) {
      const last = d.y;
      tick(1 / 120, true);
      elapsed += 1 / 120;
      assert(d.y >= last);
      assert.equal(e.current.name, e.air ? 'drag' : 'fall');
    }
    assert(!e.air && elapsed > 0.4 && elapsed < 0.65);
    assert.equal(g.baseY(d.lx), g.baseY(x));
    assert.equal(g.baseY(d.lx - 32), g.baseY(d.lx + 32));
    assert.equal(d.y, crustY(g, d.lx));
    tick(2.14, true);
    assert.equal(e.current.name, 'fall');
    tick(0.02, true);
    assert.equal(e.current, null);
    assert.deepEqual(g.h, original);
  });
}

test('失去捕获从当前位置落下，取雪时拖动归还手中雪并中断投掷，隐藏释放临时状态', () => {
  const { d, g, e, point, tick } = desk();
  e.begin(point);
  e.move({ x: point.x + 82, y: point.y - 88 });
  e.cancel();
  assert.equal(d.lx, 232);
  assert(!e.grab && e.air);
  for (let i = 0; i < 170; i++) tick(1/60);
  assert(!e.air && !e.current);
  g.h.fill(12);
  assert.equal(d.request(), 'ready');
  tick(0.22, true);
  assert(d.held > 0);
  const grip = { x: d.x + 20, y: d.y - 31 };
  assert(e.begin(grip));
  e.move({ x: grip.x + 140, y: grip.y - 190 });
  assert(!d.held && !d.busy && !d.walk && !d.reactions.current);
  assert(Math.abs(g.h.reduce((m, h) => m + h, 0) - g.n * 12) < .001);
  d.stop();
  assert(!d.visible && !e.grab && !e.current);
});

test('登场、待机、着陆、下降和合影都能接手，连续拖放不被旧动画拉回', () => {
  const { d, e, tick } = desk();
  for (const name of ['appear', 'idle', 'fall', 'exit', 'celebrate']) {
    e.reset();
    if (name === 'celebrate') d.reactions.current = { kind: name, elapsed: 1, arrived: 0.7 };
    else e.play(name);
    const from = d.lx, foot = d.y;
    const p = { x: d.x + 19, y: foot - 25 };
    assert(e.begin(p));
    tick(.12, true);
    e.move({ x: p.x + 91, y: p.y - 165 });
    assert.equal(d.lx, from + 91);
    assert.equal(d.y, foot - 165);
    assert(!d.reactions.current && !d.walk);
    e.release();
    tick(.1, true);
    const air = { x: d.x, y: d.y - 31 };
    assert(e.begin(air));
    e.move({ x: air.x + 51, y: air.y - 20 });
    e.release();
    for (let i = 0; i < 220; i++) tick(1/60, true);
    assert(!e.locked && !d.walk && !e.finished);
    assert.equal(d.lx, d.goal);
    assert(Math.abs(d.lx - from - 142) <= 34);
  }
});

test('散步遇到用户拖动能让位，下一次走路和玩雪仍由原调度决定', () => {
  const { d, e, g, tick } = desk();
  g.h.fill(18);
  let drawn = 0;
  d.pickWalk = () => drawn++;
  d.goal = 202;
  tick(0.12, true);
  const p = d.inkPose();
  const point = { x: d.x + p.x * 0.345, y: d.y + (p.y - 96) * 0.345 };
  assert(e.begin(point));
  e.move({ x: point.x + 60, y: point.y - 132 });
  assert(!d.walk && !d.walking && drawn === 1);
  e.release();
  for (let i = 0; i < 180; i++) tick(1 / 60, true);
  assert(!e.locked && drawn === 1);
  d.walkAt = d.time;
  tick(0.03, true);
  assert.equal(d.walk.kind, 1);
});

test('抓取点不必在中心，横穿左右台阶时不跳高，离开原始热区仍逐点跟手', () => {
  const { d, e, g, point, tick } = desk();
  const grip = { x: point.x + 22, y: point.y + 20 };
  assert(e.begin(grip));
  for (let x = 154; x < 1120; x++) {
    const last = d.y;
    e.move({ x: g.x + x + 22, y: grip.y });
    tick(1/60, true);
    assert.equal(d.lx, x);
    assert(Math.abs(d.y - last) < 8);
  }
  e.move({ x: grip.x + 602, y: grip.y - 310 });
  assert.equal(d.lx, 752);
  assert.equal(d.y, g.y - 310);
  e.cancel();
  for (let i = 0; i < 180; i++) tick(1/60, true);
  assert.equal(d.lx, 752);
  assert.equal(d.y, g.y + g.dock.drop);
});

test('已经离手的雪球在抓起期间继续落地，不会把旧投掷动作带回来', () => {
  const { d, g, e } = desk();
  const particles = new Particles(500);
  g.h.fill(17);
  assert.equal(d.request(), 'ready');
  for (let i = 0; i < 240 && !d.shot; i++) d.step(1/60, particles, true, false);
  assert(d.shot && !d.held);
  const start = d.lx, grip = { x: d.x - 19, y: d.y - 40 };
  assert(e.begin(grip));
  e.move({ x: grip.x + 350, y: grip.y - 180 });
  for (let i = 0; i < 240; i++) d.step(1/60, particles, true, false);
  assert.equal(d.lx, start + 350);
  assert(!d.shot && !d.busy && particles.n > 0);
  assert(e.grab && e.current.name === 'drag');
});
