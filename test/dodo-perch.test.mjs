import test from 'node:test';
import assert from 'node:assert/strict';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { DODO_HIT, DodoEvents } from '../src/overlay/engine/dodoEvents.js';
import { Ledges } from '../src/overlay/engine/roofs.js';
import { crustY } from '../src/overlay/engine/snowSurface.js';

const clips = Object.fromEntries(['idle', 'drag', 'fall'].map(name => [name, { duration: 1, frames: [{ until: 1 }] }]));
const win = { id: 7, x: 180, y: 245, w: 600, h: 320 };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' ≠ ' + expected);

function desktop() {
  const ledges = new Ledges();
  const clip = { x0: 18, y0: 0, x1: 1218, y1: 760,
    dock: { edge: 'bottom', x0: 300, x1: 900, y0: 690, y1: 760 } };
  const sync = (windows = [win]) => ledges.sync(windows.map((w, z) => ({ ...w, z })), 1 / 60, {
    W: 1218, H: 760, topLimit: 21, workTop: 30, radius: 12, maxWindowSnow: 30, maxGroundSnow: 65,
    clip, ground: { x: 18, y: 760, w: 1200 },
  });
  sync();
  const g = ledges.ground;
  const d = new Dodo(g);
  d.character = 'dodo';
  d.events = new DodoEvents(d, clips, () => 0.9);
  d.step(0.01);
  function tick(seconds = 0.2) {
    for (let i = 0; i < Math.ceil(seconds * 60); i++) d.step(1 / 60, null, false, true);
  }
  function drop(d, x, y, dy = 33) {
    const p = { x: d.x + 9, y: d.y - dy };
    assert.ok(d.events.begin(p));
    const end = { x: x + 9, y: y - dy };
    d.events.move(end);
    d.events.release(end, ledges);
  }
  return { ledges, g, sync, tick, drop, d };
}

test('脚或指针落在窗沿均可停靠，按比例跟随移动缩放，标题栏保持穿透', () => {
  const { d, drop, tick, sync } = desktop();
  assert.equal(d.events.target({ x: d.x, y: d.y - 35 }).id, DODO_HIT);
  drop(d, 330, 230);
  near(d.y, 230);
  tick(0.05);
  assert.ok(d.y > 230 && d.y < win.y);
  tick();
  near(d.y, win.y);
  drop(d, 630, win.y + 33);
  tick(2);
  near(d.y, win.y);
  assert.ok(d.events.target({ x: d.x, y: d.y - 33 }));
  assert.equal(d.events.target({ x: d.x, y: d.y }), null);
  near(d.inkPose().shadowY, win.y);
  assert.equal(d.request(), 'busy');
  sync([{ ...win, x: 45.5, y: 172.25, w: 801 }]);
  tick(1 / 60);
  near(d.x, 45.5 + 801 * 3 / 4);
  near(d.y, 172.25);
  tick(35);
  assert.ok(!d.walk && !d.jump);
  near(d.y, 172.25);
});

test('侧边 Dock 展开后失效，回落时给耳朵和拖动热区留出余量', () => {
  const { d, drop, tick, sync, ledges } = desktop();
  const edge = { ...win, x: 0 };
  sync([edge]);
  drop(d, 55, edge.y);
  tick();
  assert.ok(d.events.perch);
  ledges.clip.dock = { edge: 'left', x0: 18, x1: 100, y0: 116, y1: 742 };
  sync([edge]);
  tick(2);
  assert.ok(!d.events.locked && d.x >= 134);
  near(d.y, 760);
});

test('轻点不解锁，换窗后独立跟随，拖到空处按原轨迹落上 Dock', () => {
  const { d, drop, sync, tick, g, ledges } = desktop();
  const second = { ...win, id: 8, x: 850, w: 280, y: 390 };
  sync([second, win]);
  drop(d, 420, win.y);
  tick();
  const grip = { x: d.x, y: d.y - 30 };
  assert.ok(d.events.begin(grip));
  d.events.release(grip, ledges);
  assert.equal(d.events.perch.roof.id, win.id);
  drop(d, 950, second.y);
  tick();
  assert.equal(d.events.perch.roof.id, second.id);
  sync([{ ...second, y: 315 }, { ...win, y: 182 }]);
  tick();
  near(d.y, 315);
  drop(d, 640, 475);
  assert.ok(!d.events.perch && d.events.air);
  tick(1.2);
  near(d.y, 690);
  near(d.y, crustY(g, d.lx));
});

test('遮挡按局部可见范围和前后顺序判断，未露出的窗沿及遮住身体的位置不能放置', () => {
  const { d, sync, tick, drop } = desktop();
  const front = { ...win, id: 9, x: 350, y: 114, w: 200 };
  sync([front, win]);
  drop(d, 440, win.y);
  assert.ok(!d.events.perch);
  drop(d, 620, win.y);
  tick();
  assert.equal(d.events.perch.roof.id, win.id);
  sync([{ ...front, x: 646, h: 100 }, win]);
  tick();
  assert.ok(!d.events.perch && d.events.air);
  sync([{ ...front, y: win.y }, win]);
  drop(d, 440, win.y);
  tick();
  assert.equal(d.events.perch.roof.id, front.id);
});

for (const [cause, windows] of [
  ['关闭或最小化', []],
  ['原位置换窗', [{ ...win, id: 92 }]],
  ['移出屏幕', [{ ...win, x: -590 }]],
  ['移入菜单栏', [{ ...win, y: 92 }]],
  ['移入 Dock', [{ ...win, y: 705 }]],
  ['前窗遮住', [{ ...win, id: 3, y: 168 }, win]],
]) {
  test(cause + '后从最后可见位置脱离，恢复窗口也不自动吸回', () => {
    const { d, sync, drop, tick } = desktop();
    drop(d, 410, win.y);
    tick();
    sync(windows);
    tick(1 / 60);
    assert.ok(!d.events.perch && d.events.air);
    assert.ok(d.y > win.y && d.y < win.y + 1);
    sync();
    tick(2);
    near(d.x, 410);
    near(d.y, 690);
    assert.ok(d.visible && !d.events.locked);
  });
}

test('局部离屏时收进可见区，空间不足时安全分离', () => {
  const { d, sync, drop, tick } = desktop();
  drop(d, 280, win.y);
  tick();
  sync([{ ...win, x: -500 }]);
  tick();
  assert.ok(d.x >= 48 && d.x <= 81 && d.events.perch);
  sync([{ ...win, x: -550 }]);
  tick(2);
  near(d.y, 760);
  assert.ok(d.events.target({ x: d.x, y: d.y - 30 }));
});

test('拖动经过、取消、上方或侧方窗口、顶部空间不足均不停靠', () => {
  const { d, sync, drop, tick } = desktop();
  const e = d.events;
  assert.ok(e.begin({ x: d.x, y: d.y - 31 }));
  e.move({ x: 510, y: win.y - 31 });
  tick();
  assert.ok(!e.perch && e.grab);
  e.cancel();
  tick(1);
  assert.ok(!e.perch);
  for (const [x, y] of [[410, 360], [1070, win.y], [win.x - 1, win.y]]) {
    drop(d, x, y);
    tick(1);
    assert.ok(!e.perch && !e.air);
  }
  sync([{ ...win, y: 91 }]);
  drop(d, 420, 91);
  assert.equal(e.perch, null);
});

test('停靠跟随实际窗沿雪面，地面积雪变化不移动角色，清场会丢弃停靠状态', () => {
  const { ledges, g, d, drop, tick } = desktop();
  const roof = ledges.list[0];
  roof.h.fill(19);
  drop(d, 386, win.y);
  tick(1.5);
  near(d.y, crustY(roof, 206));
  g.h.fill(23);
  d.walkAt = d.next = 0;
  for (let i = 0; i < 100; i++) d.step(1 / 60, null, true, true);
  near(d.y, crustY(roof, 206));
  assert.ok(!d.walk && !d.busy);
  roof.h.fill(0);
  tick();
  near(d.y, win.y);
  d.stop();
  assert.ok(!d.events.perch && !d.visible);
});

const upper = { ...win, y: 420, h: 85 };
const lower = { ...win, id: 8, y: 570, h: 110 };

for (const fps of [15, 60, 120]) {
  test('高处松手自然下落，先遇到的窗沿拦住脚底并随窗移动 · ' + fps + ' Hz', () => {
    const { d, sync, drop } = desktop();
    sync([lower, upper]);
    drop(d, 380, 80);
    assert.ok(d.events.air && !d.events.perch);
    near(d.y, 80);
    for (let i = 1; i <= fps; i++) {
      d.step(1 / fps);
      const y = 80 + 925 * (i / fps) ** 2;
      near(d.x, 380);
      near(d.y, Math.min(y, upper.y));
      assert.equal(!!d.events.air, y < upper.y);
    }
    assert.equal(d.events.perch.roof.id, upper.id);
    assert.equal(d.events.target({ x: 380, y: upper.y }), null);
    sync([lower, { ...upper, x: 300, w: 420, y: 360 }]);
    d.step(1 / fps);
    near(d.x, 440);
    near(d.y, 360);
  });
}

test('一帧跨越两个窗沿和地面，按可见积雪表面高度先后落脚', () => {
  const { d, ledges, sync, drop } = desktop();
  sync([lower, upper]);
  const roof = ledges.roofs.get(upper.id);
  roof.h.fill(16);
  drop(d, 420, 145);
  d.step(1);
  near(d.y, crustY(roof, 240));
  assert.equal(d.events.perch.roof, roof);
  assert.equal(d.events.current.name, 'fall');
});

test('下落中重新抓起、换列和再次松开，旧轨迹不再生效', () => {
  const { d, tick, sync, drop, ledges } = desktop();
  sync([{ ...upper, w: 300 }, { ...lower, x: 600, w: 300 }]);
  drop(d, 380, 80);
  tick(0.25);
  const grip = { x: d.x, y: d.y - 33 };
  assert.ok(d.events.begin(grip));
  const end = { x: 725, y: 90 };
  d.events.move(end);
  tick(1);
  assert.ok(!d.events.perch && d.events.grab);
  near(d.y, 123);
  d.events.release(end, ledges);
  tick(1);
  assert.equal(d.events.perch.roof.id, lower.id);
  drop(d, 540, 150);
  tick(1);
  near(d.y, 690);
  assert.ok(!d.events.perch);
});

for (const [cause, windows] of [
  ['关闭或最小化', [lower]],
  ['水平移走', [{ ...upper, x: 700 }, lower]],
  ['移到脚上方', [{ ...upper, y: 125 }, lower]],
  ['只露出不足以站立的角', [{ ...upper, x: 405 }, lower]],
  ['被侧方前窗挡住', [{ ...upper, id: 9, x: 432, y: 350, h: 95 }, upper, lower]],
]) {
  test('下落途中上窗' + cause + '，继续落在下窗', () => {
    const { d, sync, drop, tick } = desktop();
    sync([upper, lower]);
    drop(d, 410, 80);
    tick(0.3);
    sync(windows);
    tick(1);
    assert.equal(d.events.perch?.roof.id, lower.id);
    near(d.y, lower.y);
    near(d.x, 410);
  });
}

test('下落时窗口移入能接住，停靠后失去支撑继续找下一扇窗，最后落地', () => {
  const { d, sync, drop, tick } = desktop();
  sync([]);
  drop(d, 230, 80);
  tick(0.25);
  sync([upper, lower]);
  tick(0.5);
  near(d.y, upper.y);
  sync([lower]);
  tick(0.5);
  near(d.y, lower.y);
  sync([]);
  tick(1);
  near(d.y, 760);
  assert.ok(!d.events.perch && !d.events.air);
});

test('下落靠近 Dock 台阶时按脚底途中横坐标碰撞，不按起点或地面落点吸附', () => {
  const { d, sync, drop, tick } = desktop();
  // x=302 在 Dock 内侧，回落时会逐渐移向 334，上窗左边缘距落脚点不足 19。
  sync([{ ...upper, x: 310, y: 210 }, { ...lower, x: 305 }]);
  drop(d, 302, 80);
  tick(1);
  assert.equal(d.events.perch?.roof.id, lower.id);
  assert.ok(d.x > 324 && d.x < 334);
});
