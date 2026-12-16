import test from 'node:test';
import assert from 'node:assert/strict';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { INK_SCALE, PLAY_AT, local, shoe, motionBag, planWalk, walkPose, walkDistance } from '../src/overlay/engine/dodoMotion.js';
import { Roof, CELL } from '../src/overlay/engine/roofs.js';
import { crustY } from '../src/overlay/engine/snowSurface.js';
import { Renderer } from '../src/overlay/engine/renderer.js';

function scene(x = 64, opts, dock = null) {
  const g = new Roof('desk', 'ground');
  g.setGeometry(800, 0, null, dock);
  g.h.fill(14);
  g.y = 601;
  g.x = -32;
  g.maxH = 60;
  const d = new Dodo(g, opts);
  d.lx = d.goal = x;
  d.walkAt = d.next = Infinity;
  d.character = 'dodo';
  return d;
}
const mass = g => g.h.reduce((s, h) => s + h * CELL, 0);
const close = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, a + ' != ' + b);
function rounds(seq, minimum) {
  assert(seq.length >= minimum);
  for (let i = 0; i + 2 < seq.length; i += 3) assert.deepEqual(seq.slice(i, i + 3).sort(), [0, 1, 2]);
  for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i - 1], seq[i]);
}

test('首次可抽到任一款，走路与玩雪各 100 轮，每轮齐全且边界不重', () => {
  for (const [i, n] of [0, 0.4, 0.999].entries()) {
    const walk = motionBag(() => n), play = motionBag(() => 0.999 - n);
    const w = [], p = [];
    for (let j = 0; j < 300; j++) {
      w.push(walk());
      if (j % 2) p.push(play(), play());
    }
    assert.equal(w[0], i);
    assert.equal(p[0], 2 - i);
    rounds(w, 300);
    rounds(p, 300);
  }
});

test('自动活动保留原节奏，移动中主动投雪不会重抽或打断，预览不消耗桌面轮次', () => {
  const w = [], p = [], walk = motionBag(), play = motionBag();
  const d = scene(128, { walk: () => w[w.length] = walk(), play: () => p[p.length] = play() });
  d.next = 26;
  d.walkAt = 5;
  const air = { powder() {}, clump() {} };
  for (let frame = 0; frame < 60 * 600; frame++) {
    const old = d.walk, held = d.held, kind = d.playKind;
    d.step(1 / 60, air, true, true);
    if (old && d.walk) assert.equal(old, d.walk);
    if (held && d.held) assert.equal(kind, d.playKind);
    if (d.walk) assert.equal(d.walk.kind, w.at(-1));
    if (d.held) assert.equal(d.playKind, p.at(-1));
    if (d.time < 5) assert.equal(w.length, 0);
    if (d.time < 26) assert.equal(p.length, 0);
    if (frame % 180 === 0) {
      const preview = scene(64, { walk: () => 1, play: () => 2 });
      preview.request();
      preview.step(1, air, true, false);
      assert.equal(preview.playKind, 2);
    }
  }
  rounds(w, 18);
  rounds(p, 9);
  const frame = scene(64, { walk: () => 1, play: () => 0 });
  frame.goal += 33.12;
  frame.step(0.36, air, true, false);
  const original = frame.walk;
  assert.equal(frame.request(), 'ready');
  frame.step(0.5, air, true, false);
  assert.equal(frame.walk, original);
  assert.equal(frame.throwTime, 0);
  assert.equal(frame.held, 0);
});

test('缺雪、途中被扫空、忙碌和渡渡鸟不抽黑白动作；隐藏归还已取雪量', () => {
  let draws = 0;
  const d = scene(64, { walk: () => ++draws, play: () => ++draws });
  const g = d.ground;
  g.h.fill(0);
  assert.equal(d.request(), 'empty');
  d.step(30, null, false, true);
  assert(!d.visible);
  g.h.fill(14);
  assert.equal(d.request(), 'ready');
  g.h.fill(0);
  d.step(0.2, null, true, false);
  assert(!d.busy);
  assert.equal(draws, 0);
  g.h.fill(14);
  d.character = 'bird';
  d.goal = 82;
  d.step(0.8, null, true, false);
  assert.equal(d.request(), 'ready');
  for (let i = 0; i < 90; i++) d.step(1 / 60, null, true, false);
  assert(d.held > 0);
  d.stop();
  assert.equal(draws, 0);
  g.h.fill(14);
  const before = mass(g);
  d.character = 'dodo';
  assert.equal(d.request(), 'ready');
  d.step(0.22, null, true, false);
  assert.equal(d.request(), 'busy');
  assert(d.held > 0);
  close(mass(g) + d.held, before, 1e-4);
  d.stop();
  assert.equal(draws, 1);
  close(mass(g), before, 1e-4);
  assert(!d.visible && !d.held && !d.busy);
});

for (const [i, name] of ['小步走', '哼歌走', '并脚跳'].entries()) {
  test(name + ' · 双向 120 Hz 雪坡与平地支撑脚锁定，起止站姿一致', () => {
    for (const dir of [1, -1]) for (const slope of [0, 0.06]) for (const dist of [24, 42.7, 69, walkDistance(i, 2)]) {
      const d = scene(400, { walk: () => i });
      const g = d.ground;
      for (let j = 0; j < g.n; j++) g.h[j] = 18 + slope * (g.colX(j) - 400);
      d.goal += dir * dist;
      const plan = planWalk(i, d.lx, d.goal);
      for (const elapsed of [0, plan.duration]) {
        const pose = walkPose({ ...plan, elapsed });
        for (const f of pose.feet) {
          close(f.x, 11 * f.side);
          close(f.y, -22);
        }
        close(pose.x, 0);
        close(pose.y, 0);
      }
      let last, inAir = false;
      do {
        d.step(1 / 120, null, true, false);
        const p = d.inkPose();
        inAir ||= p.air > 0;
        const feet = p.feet.map(f => {
          const x = d.lx + dir * f.x * INK_SCALE;
          const y = d.y + (f.y + 22) * INK_SCALE;
          if (f.stance) close(y, crustY(g, x + dir * f.side * 4.5 * INK_SCALE));
          return { x, y, stance: f.stance };
        });
        if (last) {
          for (let j = 0; j < 2; j++) {
            if (last[j].stance && feet[j].stance) close(feet[j].x, last[j].x);
            assert(Math.hypot(feet[j].x - last[j].x, feet[j].y - last[j].y) < 1.4);
          }
        }
        last = feet;
      } while (d.walk);
      assert.equal(inAir, i === 2);
      close(d.lx, d.goal);
    }
  });
}

for (const [i, name] of ['脚背挑球', '脑门顶球', '天线弹球'].entries()) {
  test(name + ' · 两向、薄厚两种雪，一次取雪、接触点出手、一次落地', () => {
    for (const dir of [1, -1]) for (const depth of [0.95, 14]) {
      let count = 0, lands = 0, draws = 0;
      const d = scene(dir === 1 ? 64 : 736, { play: () => { draws++; return i; } });
      const g = d.ground;
      g.h.fill(depth);
      const before = mass(g);
      const take = g.scoop.bind(g);
      g.scoop = (...a) => { count++; return take(...a); };
      assert.equal(d.request(), 'ready');
      d.step(0.16, null, true, false);
      assert.equal(d.playKind, i);
      const r = d.ballRadius() / INK_SCALE;
      const p = d.inkPose(PLAY_AT[i]);
      const contact = i === 0 ? shoe(p.feet[1], 27, -5 - r) :
        i === 1 ? local(p, 32, -38 - r) : local(p, p.tipX, p.tipY - 6 - r);
      const held = d.held;
      d.step(PLAY_AT[i] - 0.16 + 1e-7, null, true, false);
      close(d.shot.x, d.x + dir * contact.x * INK_SCALE);
      close(d.shot.y, d.y + contact.y * INK_SCALE);
      close(d.shot.mass, held);
      close(mass(g) + held, before, 1e-4);
      assert.equal(Math.sign(d.shot.vx), dir);
      const particles = { powder() {}, clump(_x, _y, _vx, _vy, amount) { lands++; close(amount, held); } };
      for (let n = 0; n < 180; n++) d.step(1 / 60, particles, true, false);
      assert.deepEqual([draws, count, lands], [1, 1, 1]);
      assert(!d.busy);
    }
  });
}

test('Dock 台阶左右和中央只取当前支撑面，换尺寸时中止越界行走', () => {
  const dock = { start: 190, end: 610, drop: -64 };
  for (const x of [158, 246, 550, 646]) {
    const d = scene(x, { play: () => 2 }, dock);
    const g = d.ground;
    assert.equal(d.request(), 'ready');
    for (let i = 0; i < 300 && d.busy; i++) {
      d.step(1 / 60, { powder() {}, clump() {} }, true, false);
      assert.equal(g.baseY(d.lx), g.baseY(x));
      assert.equal(g.baseY(d.source), g.baseY(x));
      if (d.shot) assert.equal(g.baseY(d.shot.x - g.x), g.baseY(x));
    }
    assert(!d.busy);
  }
  const d = scene(101, { walk: () => 2 }, dock);
  d.goal = 162;
  d.step(0.25, null, true, false);
  d.ground.setGeometry(800, 0, null, { ...dock, start: d.lx + 1 });
  d.step(0.1, null, true, false);
  assert(!d.walk && !d.walking);
});

test('黑白 Dodo 鞋底落在实际三角带的起伏上，不改变物理高度场', () => {
  const d = scene(210.73);
  const g = d.ground;
  g.peak = 14;
  const before = g.h.slice();
  const renderer = Object.assign(Object.create(Renderer.prototype), {
    W: 800, pileData: new Float32Array(8192), pileRanges: [],
  });
  renderer.buildPiles([g]);
  for (const x of [52.4, 210.73, 450.2, 776.13]) {
    d.lx = x;
    for (const foot of d.inkPose().feet) {
      const at = x + (foot.x + 4.5 * foot.side) * INK_SCALE;
      const index = Math.floor(at / CELL);
      const firstColumn = (renderer.pileData[0] - g.x) / CELL;
      const offset = (index - firstColumn) * 14;
      const a = renderer.pileData[offset + 1], b = renderer.pileData[offset + 15];
      const y = a + (b - a) * (at / CELL - index) + 2.6;
      close(d.y + (foot.y + 22) * INK_SCALE, y, 0.0001);
    }
  }
  assert.deepEqual(g.h, before);
});
