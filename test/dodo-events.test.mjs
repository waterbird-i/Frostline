import test from 'node:test';
import assert from 'node:assert/strict';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { DodoEvents, DODO_HIT } from '../src/overlay/engine/dodoEvents.js';
import { Roof } from '../src/overlay/engine/roofs.js';
import { crustY } from '../src/overlay/engine/snowSurface.js';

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
    assert.equal(e.target(point), null);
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

test('脸心可拖，周边与渡渡鸟穿透，轻点和小幅抖动不触发起飞', () => {
  const { d, e, point } = desk();
  assert.equal(e.target({ ...point, x: point.x + 13 }), null);
  assert.equal(e.target({ ...point, y: point.y - 15 }), null);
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

test('拖动取消回到原处，已取雪时不会误触脸部，隐藏时释放临时状态', () => {
  const { d, g, e, point, tick } = desk();
  e.begin(point);
  e.move({ x: point.x + 82, y: point.y - 88 });
  e.cancel();
  assert.equal(d.lx, 150);
  assert(!e.grab && !e.air && !e.current);
  g.h.fill(12);
  assert.equal(d.request(), 'ready');
  tick(0.22, true);
  assert(d.held > 0);
  assert.equal(e.target(point), null);
  d.stop();
  assert(!d.visible && !e.grab && !e.current);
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
