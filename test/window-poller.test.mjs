import test from 'node:test';
import assert from 'node:assert/strict';
import { WindowPoller } from '../src/overlay/framePacer.js';
import { Ledges } from '../src/overlay/engine/roofs.js';

const env = { W: 960, H: 540, topLimit: 25, radius: 12, maxWindowSnow: 40, maxGroundSnow: 200, onSpill() {} };

test('窗口枚举在 60–240 Hz 回调节奏下都不超过 60 次/秒，且不低于 30 次/秒', () => {
  for (const hz of [60, 75, 90, 120, 144, 165, 240]) {
    const poller = new WindowPoller();
    let last = 0, calls = 0, lastMotion = null, since = 0;
    for (let i = 1; i <= hz * 3; i++) {
      const now = Math.round(i * 10000 / hz) / 10;
      const elapsed = (now - last) / 1000;
      last = now;
      since += elapsed;
      const refreshed = poller.sample(elapsed, () => {
        calls++;
        if (lastMotion !== null) assert.ok(Math.abs(poller.motionDt - since) < 1e-9, `motionDt ${poller.motionDt} ≉ ${since}`);
        return [];
      });
      if (refreshed) { lastMotion = true; since = 0; } else assert.equal(poller.motionDt, 0);
    }
    const rate = calls / 3;
    assert.ok(rate <= 60.001, `${hz} Hz → ${rate}/s 超过 60`);
    assert.ok(rate >= 30, `${hz} Hz → ${rate}/s 低于 30`);
  }
});

test('reset 后第一次采样立即刷新且不把旧运动时间带入', () => {
  const poller = new WindowPoller();
  let n = 0;
  for (let i = 0; i < 3; i++) poller.sample(1 / 240, () => ++n);
  assert.equal(n, 1);
  assert.equal(poller.motionDt, 0);
  poller.sample(1 / 240, () => ++n);
  assert.equal(n, 1);
  poller.reset();
  assert.equal(poller.sample(1 / 240, () => ++n), true);
  assert.equal(n, 2);
  assert.equal(poller.motionDt, 0);
  assert.equal(poller.age, 0);
});

test('复用缓存窗口列表时，按累计时间估计的窗速与逐帧采样一致，传送判定仍生效', () => {
  const freq = 120, step = 1 / freq;
  const free = new Ledges(), throttled = new Ledges(), poller = new WindowPoller();
  let x = 100, t = 0;
  for (let i = 0; i < freq * 2; i++) {
    // 前 0.25 s 匀速右移 600 DIP/s，随后静止
    if (t >= 0.05 && t < 0.30) x = 100 + 600 * (t - 0.05);
    const win = { id: 1, x, y: 200, w: 300, h: 120, z: 0 };
    free.sync([win], step, env);
    poller.sample(step, () => [win]);
    throttled.sync(poller.list, step, env, poller.motionDt);
    if (t > 0.15 && t < 0.20) {
      assert.ok(Math.abs(throttled.list[0].vx - free.list[0].vx) < 30, `${throttled.list[0].vx} vs ${free.list[0].vx}`);
      assert.ok(Math.abs(throttled.list[0].svx - free.list[0].svx) < 30, `${throttled.list[0].svx} vs ${free.list[0].svx}`);
    }
    t += step;
  }
  assert.ok(Math.abs(throttled.list[0].vx - free.list[0].vx) < 15, `${throttled.list[0].vx} vs ${free.list[0].vx}`);
  assert.ok(Math.abs(throttled.list[0].svx - free.list[0].svx) < 15, `${throttled.list[0].svx} vs ${free.list[0].svx}`);

  // 单次大位移仍判为传送，速度清零
  for (const l of [free, throttled]) l.sync([{ id: 1, x: 1000, y: 200, w: 300, h: 120, z: 0 }], step, env, step);
  assert.ok(Math.abs(free.list[0].vx) < 1e-6);
  assert.ok(Math.abs(throttled.list[0].vx) < 1e-6);
  assert.ok(Math.abs(free.list[0].svx) < 1e-6, String(free.list[0].svx));
  assert.ok(Math.abs(throttled.list[0].svx) < 1e-6, String(throttled.list[0].svx));
});
