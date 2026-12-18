import test from 'node:test';
import assert from 'node:assert/strict';
import { panelPlayback } from '../src/panel/playback.mjs';

function panel(t) {
  const frames = new Map(), timers = new Map();
  const records = { sky: [], hero: [], visible: [], stats: 0, book: false };
  let id = 0, change;
  const mocks = {
    document: { hidden: false, addEventListener: (_name, fn) => { change = fn; } },
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(key) { frames.delete(key); },
    setInterval(fn) { timers.set(++id, fn); return id; },
    clearInterval(key) { timers.delete(key); },
  };
  for (const [key, value] of Object.entries(mocks)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, key, saved);
      else delete globalThis[key];
    });
  }
  const player = panelPlayback({
    sky: { draw: (_time, dt) => records.sky.push(dt) },
    heroSky: { draw: (_time, dt) => records.hero.push(dt) },
    book: { show: visible => { records.book = visible; } },
    onVisible: visible => records.visible.push(visible),
    poll: () => records.stats++,
  });
  return {
    ...player, records,
    occlude(hidden) { document.hidden = hidden; change(); },
    tick(now) {
      for (const [key, fn] of [...frames]) { frames.delete(key); fn(now); }
    },
    check(n) { assert.equal(frames.size, n); assert.equal(timers.size, n); },
  };
}

test('隐藏加载不启动，窗口事件优先于迟到的初始快照，显隐和遮挡幂等', t => {
  const p = panel(t);
  p.show(true);
  p.show(false);
  p.init(true);
  p.check(0);
  assert.equal(p.records.stats, 0);
  for (let i = 0; i < 10; i++) p.show(true);
  p.check(1);
  p.tick(100);
  p.tick(120);
  p.occlude(true);
  p.show(true);
  p.check(0);
  p.occlude(false);
  p.tick(30000);
  p.check(1);
  assert.deepEqual(p.records.sky, [0, 0.02, 0]);
  assert.equal(p.records.stats, 2);
  p.show(false);
  p.occlude(false);
  p.check(0);
  assert.deepEqual(p.records.visible, [true, false, true, false]);
});

test('加载中打开图鉴可恢复，切出图鉴停预览，只有天气页绘制卡片', t => {
  const p = panel(t);
  p.select('book');
  p.show(true);
  p.check(0);
  p.init(false);
  p.check(1);
  assert.ok(p.records.book);
  p.tick(100);
  p.show(false);
  p.check(0);
  assert.ok(!p.records.book);
  p.show(true);
  assert.ok(p.records.book);
  for (const tab of ['settings', 'folders', 'snow', 'snow']) {
    p.select(tab);
    p.check(1);
    assert.ok(!p.records.book);
    p.tick(100 + 10 * p.records.sky.length);
  }
  assert.equal(p.records.sky.length, 5);
  assert.equal(p.records.hero.length, 2);
});
