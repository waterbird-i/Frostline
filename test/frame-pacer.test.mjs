import test from 'node:test';
import assert from 'node:assert/strict';
import { FramePacer, windowsChanged } from '../src/overlay/framePacer.js';

test('75 Hz 不丢相位，30/60 帧的调度余量不重复计入模拟或采样时间', () => {
  for (const hz of [60, 75, 90, 120, 144, 165, 240]) for (const cap of [30, 60]) {
    const clock = new FramePacer();
    clock.reset(0, cap);
    let last = 0, frames = 0, elapsed = 0;
    for (let i = 1; i <= hz * 20; i++) {
      const now = Math.round(i * 10000 / hz) / 10;
      if (!clock.due(now)) continue;
      const dt = now - last;
      assert.ok(dt > 0 && dt <= 1000 / cap + 1000 / hz + 0.1);
      frames++;
      elapsed += dt;
      last = now;
    }
    assert.equal(frames, cap * 20, hz + '/' + cap);
    assert.ok(Math.abs(elapsed - 20000) < 1e-6);
  }
});

test('截止点两侧的时间戳抖动不会积累或在整数倍刷新率下造成长短帧交替', () => {
  for (const hz of [60, 75, 90, 120, 144]) for (const cap of [30, 60]) {
    const clock = new FramePacer();
    clock.reset(0, cap);
    let frames = 0;
    for (let i = 1; i <= hz * 60; i++) {
      const jitter = i % 8 < 4 ? -0.9 : 0.9;
      const now = Math.round((i * 1000 / hz + jitter) * 10) / 10;
      const due = clock.due(now);
      if (hz % cap === 0) assert.equal(due, i % (hz / cap) === 0);
      if (due) frames++;
      assert.ok(frames * 1000 / cap <= now + 1.25);
    }
    assert.equal(frames, cap * 60);
  }
});

test('长帧不补发，暂停恢复和换档清理相位，慢屏每次回调至多提交一帧', () => {
  const clock = new FramePacer();
  clock.reset(0, 60);
  for (let i = 1; i <= 24; i++) assert.ok(clock.due(i * 1000 / 24));
  assert.ok(clock.due(100000));
  for (const t of [0, 1, 8, 12, 15]) assert.ok(!clock.due(100000 + t));
  assert.ok(clock.due(100017));
  assert.ok(clock.due(100020, true));
  clock.reset(100022, 30);
  assert.ok(!clock.due(100038));
  assert.ok(clock.due(100055.3));
});

test('独立屏幕只在本屏交互当帧提频，连续拖动和短停不掉速，结束后回落', () => {
  const a = new FramePacer(), b = new FramePacer();
  a.reset(0, 60);
  b.reset(0, 60);
  let moved = 0, quiet = 0, after = 0;
  for (let i = 1; i <= 240; i++) {
    const now = i * 1000 / 120;
    if (a.due(now, i <= 120 && i % 8 === 1)) {
      if (i <= 120) moved++;
      if (i > 180) after++;
    }
    if (b.due(now)) quiet++;
  }
  assert.equal(moved, 120);
  assert.equal(quiet, 120);
  assert.equal(after, 30);
});

test('增删、平移、改变大小与遮挡顺序会触发本屏刷新，静止快照不触发', () => {
  const list = [{ id: 1, x: -100, y: 45, w: 500, h: 900, z: 2 }, { id: 2, x: 0, y: 32, w: 450, h: 600, z: 5 }];
  assert.equal(windowsChanged(list, structuredClone(list)), false);
  assert.equal(windowsChanged(list, list.slice(1)), true);
  assert.equal(windowsChanged(list.slice(1), list), true);
  assert.equal(windowsChanged(list, list.toReversed()), true);
  for (const field of Object.keys(list[0])) {
    const next = structuredClone(list);
    next[0][field]++;
    assert.ok(windowsChanged(list, next), field);
  }
});

function jitterClock(hz, amplitude, k, shift) {
  // 起点和回调都量化，保留两个端点可能反向偏移的情形。
  return i => Math.round(10 * (1000 + i * 1000 / hz +
    (Math.floor((i + shift) / k) % 2 ? -amplitude : amplitude))) / 10;
}

test('双端抖动在每种起相下都不会锁成半频，整数倍屏幕按节拍提交', () => {
  for (const hz of [30, 60, 90, 120, 240]) for (const cap of [30, 60]) {
    if (hz % cap) continue;
    for (const amplitude of [0.8, 0.9]) for (const k of [1, 2, 3, 4, 6, 8]) for (let shift = 0; shift < 2 * k; shift++) {
      const clock = new FramePacer(), t = jitterClock(hz, amplitude, k, shift);
      let last = t(0), frames = 0;
      clock.reset(last, cap);
      for (let i = 1; i <= hz * 10; i++) {
        const now = t(i), due = clock.due(now);
        assert.equal(due, i % (hz / cap) === 0);
        if (!due) continue;
        frames++;
        // 两个端点各偏移最多 0.9 ms，再加上 0.1 ms 时间戳量化。
        assert.ok(Math.abs(now - last - 1000 / cap) <= 1.901);
        last = now;
      }
      assert.equal(frames, cap * 10);
    }
  }
});

test('非整数比不累计漂移，超出普通容差的抖动不会持续丢帧或跨过断笔阈值', () => {
  for (const hz of [30, 60, 75, 90, 120, 144, 165, 240]) for (const cap of [30, 60]) {
    if (hz < cap) continue;
    for (const k of [1, 2, 4, 5]) for (const shift of [0, 1, k, k + 1]) {
      const clock = new FramePacer(), t = jitterClock(hz, 1.5, k, shift);
      let last = t(0), frames = 0;
      clock.reset(last, cap);
      for (let i = 1; i <= hz * 20; i++) {
        const now = t(i);
        if (!clock.due(now)) continue;
        assert.ok(now > last && now - last < 1000 / 18);
        last = now;
        frames++;
        assert.ok(frames * 1000 / cap - (now - t(0)) <= 3.101);
      }
      assert.ok(Math.abs(frames - cap * 20) <= 1);
    }
  }
});

test('变频不丢余量，9.3 秒停顿后不会在下一周期前抢跑，交互仍可立即打断等待', () => {
  for (const cap of [30, 60]) {
    const clock = new FramePacer();
    let now = 1000;
    clock.reset(now, cap);
    for (const hz of [75, 120, 60, 240, 144, 90, 165, 75]) {
      let frames = 0;
      const start = now;
      for (let i = 1; i <= hz * 3; i++) {
        now = start + Math.round(10000 * i / hz) / 10;
        if (clock.due(now)) frames++;
      }
      assert.equal(frames, cap * 3);
    }
    now += 9300;
    assert.ok(clock.due(now));
    for (const t of [0, 1, 8, 12, 15, 16]) assert.ok(!clock.due(now + t));
    if (cap === 30) assert.ok(!clock.due(now + 32));
    const resume = now + 1000 / cap;
    assert.ok(clock.due(resume));
    assert.ok(!clock.due(resume + 1));
    assert.ok(clock.due(resume + 2, true));
    assert.ok(clock.due(resume + 3));
    clock.reset(resume + 4, cap);
    assert.ok(!clock.due(resume + 5));
  }
});
