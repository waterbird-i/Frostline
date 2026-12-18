import test from 'node:test';
import assert from 'node:assert/strict';
import { Frost, THAW_SEC, FROST_FULL_MIN, FROST_CORNER_MIN, FROZEN_FPS, foregroundFullscreen } from '../src/overlay/frost.js';
import { IdleMonitor, FROST_POLL_MS, IDLE_POLL_MS } from '../src/main/idle-monitor.js';

const state = (idleSec, extra = {}) => ({
  settings: { frost: true, idleThresholdMin: 2 }, active: true, clearing: 0,
  bury: 0, buryLevel: 0, idleSec, ...extra,
});

test('离开阈值之后 2 分钟长到四角，之后 8 分钟向中央蔓延', () => {
  assert.deepEqual([FROST_CORNER_MIN, FROST_FULL_MIN, FROZEN_FPS], [2, 10, 8]);
  const ice = new Frost();
  for (const [idle, amount, spread] of [[119, 0, 0], [120, 0, 0], [180, 0.425, 0], [240, 0.85, 0],
    [420, 0.85, 0.375], [720, 0.85, 1], [1200, 0.85, 1]]) {
    ice.step(0.2, state(idle));
    assert.equal(ice.amount, amount);
    assert.equal(ice.spread, spread);
    assert.equal(ice.frozen, spread === 1);
  }
});

test('暴风雪和深积雪单独只长四角，输入后解冻，关闭开关立即清空', () => {
  for (const bury of [0, 22]) {
    const ice = new Frost();
    const storm = state(0, { bury, buryLevel: 1 });
    ice.step(600, storm);
    assert.ok(ice.visible && ice.amount <= (bury ? 0.55 : 0.3));
    assert.equal(ice.spread, 0);
    ice.step(0.1, { ...storm, input: true });
    assert.ok(ice.thaw > 0);
    ice.step(3.4, storm);
    assert.equal(ice.visible, false);
    ice.step(1, state(720));
    assert.ok(ice.frozen);
    ice.step(0.1, { ...storm, idleSec: 900, settings: { frost: false } });
    assert.equal(ice.visible, false);
    assert.equal(ice.spread, 0);
  }
});

test('持续输入不重置解冻，在 3.5 秒清空，突然再次离开时洞口平滑缩小', () => {
  assert.equal(THAW_SEC, 3.5);
  const ice = new Frost();
  ice.step(0.1, state(720));
  for (let i = 1; i <= 210; i++) {
    ice.step(1 / 60, state(0, { input: true }));
    assert.ok(!ice.frozen);
    if (i < 210) assert.ok(Math.abs(ice.thaw - i / 210) < 1e-9);
    if (i === 90) {
      const { amount, spread, thaw } = ice;
      ice.step(0, state(121));
      assert.deepEqual([ice.amount, ice.spread, ice.thaw], [amount, spread, thaw]);
      ice.step(0.02, state(122));
      assert.ok(ice.thaw < thaw && ice.thaw > thaw - 0.001);
      ice.thaw = thaw;
    }
  }
  assert.equal(ice.visible, false);
});

test('前台全屏按本屏的最前方窗口判断，最大化和相邻屏不误判', () => {
  const full = { x: 0, y: 0, w: 1536, h: 960 };
  const windowed = { ...full, y: 25, h: 935 };
  assert.equal(foregroundFullscreen([windowed, full], 1536, 960), false);
  assert.equal(foregroundFullscreen([{ ...full, x: -1536 }, full], 1536, 960), true);
  assert.equal(foregroundFullscreen([], 1536, 960), false);
});

test('显示器电源断言、全屏各自限制在四角，解除保护时不突然铺满', () => {
  for (const awake of [true, false]) {
    const ice = new Frost();
    ice.step(1, state(900, { awake }), !awake);
    assert.ok(ice.visible && !ice.spread);
    ice.step(0.2, state(900.2));
    assert.ok(ice.spread > 0 && ice.spread < 0.001);
    ice.step(0.2, state(1500));
    assert.ok(ice.frozen);
    ice.step(1, state(1501, { awake }), !awake);
    assert.ok(ice.spread < 1 && ice.spread > 0);
    ice.step(2.5, state(1503.5, { awake }), !awake);
    assert.equal(ice.spread, 0);
  }
});

test('平时 1500 ms，霜可见时 200 ms 检测一次，同一秒内输入也能触发解冻', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const received = [];
  let idle = 0.75;
  const monitor = new IdleMonitor({ seconds: () => idle, displayAwake: () => false }, () => 0, s => received.push(s));
  assert.deepEqual([IDLE_POLL_MS, FROST_POLL_MS], [1500, 200]);
  monitor.schedule(false);
  t.mock.timers.tick(1499);
  assert.equal(received.length, 0);
  t.mock.timers.tick(1);
  monitor.schedule(true);
  idle = 0.06;
  t.mock.timers.tick(199);
  assert.equal(received.length, 1);
  t.mock.timers.tick(1);
  assert.equal(received[1].input, true);
  const ice = new Frost();
  ice.step(1, state(720));
  ice.step(1 / 30, state(received[1].idle, { input: received[1].input }));
  assert.ok(ice.thaw > 0 && FROST_POLL_MS + 1000 / 30 < 500);
  monitor.schedule(false);
  idle = 2;
  t.mock.timers.tick(1499);
  assert.equal(received.length, 2);
  t.mock.timers.tick(1);
  assert.equal(received.length, 3);
});

test('快速预览只缩短离开与铺满时间', () => {
  const ice = new Frost();
  ice.step(0.2, state(4, { frostPreview: true }));
  assert.ok(!ice.visible);
  ice.step(0.2, state(20, { frostPreview: true }));
  assert.ok(ice.frozen);
  ice.step(3, state(0, { frostPreview: true }));
  assert.ok(ice.visible);
  ice.step(0.5, state(0, { frostPreview: true }));
  assert.ok(!ice.visible);
});
