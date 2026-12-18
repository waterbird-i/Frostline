import test from 'node:test';
import assert from 'node:assert/strict';
import { CELL, Ledges } from '../src/overlay/engine/roofs.js';
import { Particles, T } from '../src/overlay/engine/particles.js';
import { SnowPlay } from '../src/overlay/engine/snowplay.js';
import { Stroke } from '../src/overlay/engine/stroke.js';

function rink(onWindow = false, W = 1400) {
  const ledges = new Ledges();
  const H = 800;
  ledges.sync(onWindow ? [{ id: 1, x: 40, y: 450, w: 1320, h: 200, z: 0 }] : [], 1 / 60,
    { W, H, topLimit: 25, radius: 12, maxWindowSnow: 46, maxGroundSnow: 200, onSpill() {} });
  const play = new SnowPlay(ledges);
  play.width = W; play.height = H;
  const p = new Particles(5000), stroke = new Stroke();
  const roof = onWindow ? ledges.list[0] : ledges.ground;
  const mass = () => roof.h.reduce((m, h) => m + h * CELL, 0);
  const scoop = roof.scoop.bind(roof);
  let taken = 0;
  roof.scoop = (...args) => {
    const m = scoop(...args);
    taken += m;
    return m;
  };
  const reset = () => {
    stroke.reset(); play.clear(); p.clear(); roof.h.fill(14);
    taken = 0;
  };
  reset();
  const move = (x, dt) => stroke.sample({ x, y: roof.y - 6 }, dt, play, p);
  const verify = (before, label) => assert.ok(Math.abs(before - mass() - taken) < 1e-4, label);
  return { play, stroke, roof, p, mass, move, verify, reset };
}

test('原样回归 · 60 Hz 整数坐标 400 DIP/s 连划 45 帧，全程只扫且第一列到末列都扣雪', () => {
  const { play, stroke, roof, p, move, mass, verify } = rink();
  const before = mass();
  const changes = [];
  for (let i = 0; i <= 45; i++) {
    const wasFast = stroke.sweeping;
    move(120 + Math.round(400 * i / 60), 1 / 60);
    if (wasFast !== stroke.sweeping) changes.push(stroke.sweeping);
  }
  assert.deepEqual(changes, [true]);
  assert.equal(play.stacks.length, 0);
  assert.ok(p.counts[T.CLUMP] && p.counts[T.POWDER]);
  assert.ok(roof.h.slice(120 / CELL, 420 / CELL).every(h => h < 14));
  verify(before);
});

test('整数坐标 2016 条轨迹 · 双向、六档帧率、起点相位与不完整首帧均不串滚扫', () => {
  const { play, stroke, p, mass, move, verify, reset } = rink();
  let count = 0;
  for (const fps of [15, 30, 60, 90, 120, 144]) {
    for (const speed of [6, 150, 250, 320, 345, 360, 370, 380, 385, 390, 400, 415, 500, 800]) {
      for (const dir of [1, -1]) for (const phase of [0, 0.3, 0.6, 0.9]) for (const first of [1, 0.25, 0.03]) {
        const label = JSON.stringify({ fps, speed, dir, phase, first });
        reset();
        const before = mass();
        let swept = false;
        for (let i = 0; i <= Math.round(fps * 0.75); i++) {
          const offset = speed * (i ? i - 1 + first : 0) / fps;
          move((dir > 0 ? 120 : 1280) + dir * Math.round(offset + phase), 1 / fps);
          if (swept) assert.ok(stroke.sweeping, label);
          swept ||= stroke.sweeping;
        }
        verify(before, label);
        assert.equal(swept, speed >= 380, label);
        assert.equal(p.n > 0, speed >= 380, label);
        assert.equal(play.stacks.length, speed < 380 && speed > 18 ? 1 : 0, label);
        if (play.stacks.length) {
          const b = play.stacks[0].balls[0];
          assert.ok(Math.abs(before - mass() - b.mass) < 1e-4, label);
          assert.equal(Math.sign(b.angle), dir, label);
        }
        if (speed === 6) assert.equal(before, mass(), label);
        else assert.ok(before > mass(), label);
        count++;
      }
    }
  }
  assert.equal(count, 2016);
});

test('窗沿交替短帧与低帧 · 首帧很短时也不丢路径，停止后不再扣雪', () => {
  for (const dir of [-1, 1]) for (const speed of [150, 360, 380, 391.5, 400, 437.7]) {
    const { play, stroke, roof, p, mass, move, verify } = rink(true);
    const before = mass();
    const start = dir > 0 ? 160 : 1240;
    const times = [1 / 120, 1 / 60, 1 / 120, 0.072, 1 / 120, 1 / 60, 1 / 90];
    let t = 0, x = start;
    move(x, 1 / 60);
    for (let i = 1; i <= 36; i++) {
      const dt = times[i % times.length];
      t += dt * (i === 1 ? 0.21 : 1);
      x = start + dir * Math.round(speed * t + 0.2);
      move(x, dt);
    }
    assert.equal(play.stacks.length, speed < 380 ? 1 : 0);
    assert.equal(p.n > 0, speed >= 380);
    if (speed >= 380) {
      const a = Math.ceil((Math.min(x, start) - roof.x) / CELL);
      const b = Math.floor((Math.max(x, start) - roof.x) / CELL);
      assert.ok(roof.h.slice(a, b).every(h => h < 14));
    } else {
      assert.ok(Math.abs(before - mass() - play.stacks[0].balls[0].mass) < 1e-4);
    }
    verify(before);
    const after = mass();
    for (let i = 0; i < 30; i++) move(x, 1 / 120);
    assert.equal(after, mass());
    assert.equal(stroke.sweeping, false);
  }
});

test('快扫能反向并保持滞回，减速后可滚，加速后原球不再取雪，急停能重新起步', () => {
  const { play, stroke, p, move, mass, verify } = rink();
  const before = mass();
  let x = 140;
  move(x, 1 / 60);
  function leg(speed, frames) {
    const start = x;
    for (let i = 1; i <= frames; i++) {
      x = start + Math.round(speed * i / 60);
      move(x, 1 / 60);
    }
  }
  leg(400, 24);
  leg(-400, 8);
  leg(330, 19);
  assert.ok(stroke.sweeping);
  assert.equal(play.stacks.length, 0);
  leg(150, 32);
  assert.equal(stroke.sweeping, false);
  assert.equal(play.stacks.length, 1);
  const b = play.stacks[0].balls[0], ballMass = b.mass;
  const swept = p.n;
  leg(680, 15);
  assert.equal(b.mass, ballMass);
  assert.ok(p.n > swept);
  const halted = mass();
  leg(0, 15);
  assert.equal(halted, mass());
  assert.equal(stroke.sweeping, false);
  leg(150, 30);
  assert.equal(play.stacks.length, 2);
  verify(before);
});

test('已在移动时遇到单帧 120 ms 卡顿仍逐列快扫，换屏、拖动和失联会清掉未决路径', () => {
  const { stroke, play, roof, move, mass, reset } = rink();
  move(120, 1 / 60);
  move(171, 1 / 60);
  move(236, 0.12);
  assert.ok(roof.h.slice(48, 94).every(h => h < 14));
  assert.equal(play.stacks.length, 0);
  for (const reason of ['reset', 'drag', 'lost']) {
    reset();
    const before = mass();
    move(120, 1 / 60);
    move(126, 1 / 60);
    move(133, 1 / 60);
    if (reason === 'reset') stroke.reset();
    if (reason === 'lost') move(600, 0.5);
    if (reason === 'drag') {
      play.drag = {};
      move(270, 1 / 60);
      play.drag = null;
    }
    move(510, 1 / 60);
    move(510, 1 / 60);
    assert.equal(mass(), before, reason);
  }
});

test('短快划突然停下只结算一次，慢滚直接加速到临界速度能切入快扫', () => {
  for (const fps of [15, 30, 60, 120]) for (const dir of [1, -1]) {
    const { stroke, play, move, p, mass, verify, reset } = rink();
    const start = dir > 0 ? 160 : 1240;
    const before = mass();
    move(start, 1 / fps);
    let x = start;
    for (let i = 0; i <= Math.ceil(fps * 0.06); i++) {
      x = start + dir * Math.round(390 * (i + 0.15) / fps);
      move(x, 1 / fps);
    }
    move(x, 1 / fps);
    assert.equal(play.stacks.length, 0);
    assert.ok(p.n > 0);
    const halted = mass();
    for (let i = 0; i < 20; i++) move(x, 1 / fps);
    assert.equal(mass(), halted);
    verify(before);
    reset();
    for (let i = 0; i <= Math.round(fps / 2); i++) {
      x = start + dir * Math.round(150 * i / fps);
      move(x, 1 / fps);
    }
    const b = play.stacks[0].balls[0], m = b.mass;
    for (let i = 1; i <= fps / 2; i++) move(x + dir * Math.round(380 * i / fps), 1 / fps);
    assert.ok(stroke.sweeping && p.n > 0);
    assert.equal(b.mass, m);
    verify(before);
  }
});

// 渲染时钟只在帧边界读取最近一次鼠标报告。报告相位与渲染间隔抖动彼此独立。
function reportedStroke(fixture, raf, hz, v, dir = 1, phase = 0, jitter = 0) {
  const { play, stroke, roof, p, move, mass, verify, reset } = fixture;
  const label = JSON.stringify({ raf, hz, v, dir, phase, jitter });
  reset();
  const before = mass(), origin = dir > 0 ? 120 : 1280;
  let time = 0, seed = 4416, changes = 0, swept = 0, x = origin;
  for (let f = 0; f <= Math.round(0.8 * raf); f++) {
    seed = seed * 16807 % 2147483647;
    const dt = (1 + jitter * (2 * seed / 2147483647 - 1)) / raf;
    if (f) time += dt;
    const idx = Math.floor((jitter ? time : f / raf) * hz + phase + 1e-9);
    x = origin + dir * Math.round(v * idx / hz);
    const wasFast = stroke.sweeping;
    move(x, dt);
    if (stroke.sweeping) swept++;
    if (stroke.sweeping !== wasFast) changes++;
    assert.ok(stroke.trail.length <= 32, label);
  }
  // 保留划动时的计数，再检查收笔后是否漏扣末段或重复结算。
  const movingParticles = p.n;
  for (let i = 0; i < 8; i++) move(x, 1 / 120);
  assert.equal(stroke.sweeping, false, label);
  assert.equal(p.n, movingParticles, label);
  verify(before, label);
  assert.ok(before > mass(), label);
  const fast = swept > 0;
  assert.equal(changes, fast ? 1 : 0, label);
  assert.equal(play.stacks.length, fast ? 0 : 1, label);
  assert.equal(p.n > 0, fast, label);
  if (fast) {
    assert.ok(p.counts[T.CLUMP] && p.counts[T.POWDER], label);
    const a = Math.ceil((Math.min(origin, x) - roof.x) / CELL);
    const b = Math.floor((Math.max(origin, x) - roof.x) / CELL);
    assert.ok(roof.h.slice(a, b).every(h => h < 14), label);
  } else {
    const ball = play.stacks[0].balls[0];
    assert.ok(Math.abs(before - mass() - ball.mass) < 1e-4, label);
    assert.equal(Math.sign(ball.angle), dir, label);
    assert.ok(Math.abs(ball.x - x) < CELL + 1e-4, label);
  }
  if (v <= 340 || v >= 400) assert.equal(fast, v >= 400, label);
  return { swept, changes, balls: play.stacks.length, particles: p.n, lost: before - mass() };
}

test('异步原样四例 · 验证模式、雪痕、雪球质量和实际碎雪粒子', () => {
  const fixture = rink(false, 1600);
  for (const [raf, hz, v] of [[120, 90, 260], [120, 125, 300], [60, 125, 340], [60, 90, 400]]) {
    const result = reportedStroke(fixture, raf, hz, v);
    assert.ok(v === 400 ? result.swept >= 36 : result.swept === 0);
  }
});

test('异步双向 2640 条 · 60/120 Hz 渲染与不同鼠标回报率、相位、抖动和临界速度', () => {
  const fixtures = [rink(), rink(true)];
  let count = 0;
  for (const raf of [60, 120]) for (const hz of [90, 125, 240, 500, 1000]) {
    for (const v of [150, 260, 300, 340, 360, 370, 380, 390, 395, 400, 650]) {
      for (const dir of [-1, 1]) for (const phase of [0, 0.13, 0.5, 0.91]) for (const jitter of [0, 0.05, 0.12]) {
        reportedStroke(fixtures[count++ % 2], raf, hz, v, dir, phase, jitter);
      }
    }
  }
  assert.equal(count, 2640);
});

test('异步短暂空帧不结束快扫，持续停顿会结束，离开雪层和拖动不补扣', () => {
  const { stroke, play, move, mass, reset, p } = rink();
  move(120, 1 / 120);
  move(162, 1 / 120);
  const after = mass();
  for (let i = 0; i < 3; i++) move(162, 1 / 120);
  assert.ok(stroke.sweeping);
  assert.equal(mass(), after);
  move(182, 1 / 120);
  assert.ok(stroke.sweeping && mass() < after);
  const stopped = mass();
  for (let i = 0; i < 8; i++) move(182, 1 / 120);
  assert.equal(stroke.sweeping, false);
  assert.equal(mass(), stopped);
  for (const cancel of ['leave', 'drag']) {
    reset();
    const before = mass();
    for (let i = 0; i <= 7; i++) move(120 + Math.round(260 * Math.floor(i * 0.75) / 90), 1 / 120);
    if (cancel === 'leave') stroke.sample(null, 1 / 120, play, p);
    else {
      play.drag = {};
      move(300, 1 / 120);
      play.drag = null;
    }
    move(550, 1 / 120);
    assert.equal(mass(), before);
    assert.equal(p.n, 0);
    assert.equal(play.stacks.length, 0);
  }
});

// 一笔连续划过，首段 0.3 秒，中间各 0.5 秒，末段 0.7 秒。在每段最后
// 约 140 毫秒检查实际扣雪归属，允许切换时先收集有限的速度证据。
function steppedStroke(fixture, speeds, raf, hz, dir = 1, phase = 0, jitter = 0) {
  const { play, stroke, p, mass, move, verify, reset } = fixture;
  const label = JSON.stringify({ speeds, raf, hz, dir, phase, jitter });
  reset();
  const start = speeds.some(v => v < 0) ? 700 : dir > 0 ? 120 : 1280;
  const before = mass(), changes = [];
  const balls = () => play.stacks.reduce((m, s) => m + s.balls[0].mass, 0);
  let time = 0, seed = 4416, x = start, leg = 0, sample;
  const ends = speeds.map((_, i) => 0.3 + i * 0.5 + (i === speeds.length - 1 ? 0.2 : 0));
  for (let f = 0; leg < speeds.length; f++) {
    seed = seed * 16807 % 2147483647;
    const dt = (1 + jitter * (2 * seed / 2147483647 - 1)) / raf;
    if (f) time += dt;
    const tick = Math.floor((jitter ? time : f / raf) * hz + phase + 1e-9);
    let offset = 0;
    for (let i = 0; i < speeds.length; i++) {
      const from = (ends[i - 1] || 0) * hz;
      offset += Math.max(0, Math.min(tick, ends[i] * hz) - from) * speeds[i] / hz;
    }
    x = start + dir * Math.round(offset);
    const wasFast = stroke.sweeping;
    move(x, dt);
    if (stroke.sweeping !== wasFast) changes.push(stroke.sweeping);
    if (time < ends[leg] - 0.14) continue;
    const fast = Math.abs(speeds[leg]) >= 380;
    assert.equal(stroke.sweeping, fast, label);
    sample ??= { snow: mass(), balls: balls(), particles: p.n };
    if (time + 1e-8 < ends[leg]) continue;
    const taken = sample.snow - mass();
    assert.ok(taken > 0, label);
    if (fast) {
      assert.equal(balls(), sample.balls, label);
      assert.ok(p.n > sample.particles, label);
    } else {
      assert.equal(p.n, sample.particles, label);
      assert.ok(Math.abs(balls() - sample.balls - taken) < 1e-4, label);
    }
    sample = null;
    leg++;
  }
  const modes = speeds.map(v => Math.abs(v) >= 380);
  if (!modes[0]) modes.shift();
  assert.deepEqual(changes, modes, label);
  assert.ok(p.counts[T.POWDER] && p.counts[T.CLUMP] && balls() > 0, label);
  const after = mass();
  for (let i = 0; i < 12; i++) move(x, 1 / 120);
  assert.equal(mass(), after, label);
  assert.equal(stroke.sweeping, false, label);
  verify(before, label);
}

test('异步变速原样四例 · 120 Hz 渲染下快慢快，末段恢复扫雪且原球停止增长', () => {
  const fixture = rink(false, 1600);
  for (const [hz, ...speeds] of [[60, 700, 280, 600], [90, 500, 260, 420],
    [60, 500, 240, 500], [60, 500, 280, 650]]) {
    steppedStroke(fixture, speeds, 120, hz);
  }
});

test('异步连续变速 360 条 · 双向、折返、慢快慢、连续四次换档和短时重复帧', () => {
  const fixture = rink();
  for (const raf of [60, 120]) for (const hz of [60, 90, 125, 500, 1000]) {
    for (const dir of [1, -1]) for (const [phase, jitter] of [[0, 0], [0.37, 0.08]]) {
      for (const speeds of [[700, 280, 600], [500, 260, 420], [500, 240, 500], [500, 280, 650],
        [240, 620, 260], [340, 450, 240], [240, -620, -240],
        [500, 240, 600, 260, 500], [220, 500, 240, 620, 180]]) {
        steppedStroke(fixture, speeds, raf, hz, dir, phase, jitter);
      }
    }
  }
});

test('异步变速后拖叠或离开 · 清空未决路径，停顿和重新落笔不迟扣雪', () => {
  for (const action of ['stack', 'cancel', 'leave']) {
    const { play, stroke, p, mass, move, verify } = rink();
    const before = mass();
    for (const start of [120, 380]) {
      stroke.reset();
      for (let i = 0; i <= 60; i++) move(start + Math.round(150 * Math.floor(i / 2) / 60), 1 / 120);
    }
    const [a, b] = play.stacks.map(s => s.balls[0]);
    const after = mass();
    move(460, 1 / 120);
    assert.ok(stroke.trail.length);
    if (action === 'leave') stroke.sample(null, 1 / 120, play, p);
    else {
      assert.ok(play.begin(b.id, { x: b.x, y: b.y }));
      move(462, 1 / 120);
      if (action === 'stack') play.release({ x: a.x, y: a.y - a.r - b.r }, p);
      else play.cancel();
    }
    for (let i = 0; i < 18; i++) move(820, 1 / 120);
    assert.equal(stroke.trail.length, 0);
    assert.equal(play.stacks.length, action === 'stack' ? 1 : 2);
    assert.equal(play.stacks[0].balls.length, action === 'stack' ? 2 : 1);
    assert.equal(mass(), after);
    assert.equal(p.n, 0);
    verify(before);
  }
});

test('轻抖横划 · 五档低速与双向异步回报，纵向波动 1 DIP 仍只滚一球', () => {
  const { play, stroke, roof, mass, p, reset, verify } = rink(false, 1600);
  for (const raf of [60, 120]) for (const hz of [60, 90, 125, 500, 1000]) {
    for (const speed of [120, 150, 220, 260, 280]) for (const dir of [-1, 1]) {
      const label = JSON.stringify({ raf, hz, speed, dir });
      reset();
      const before = mass();
      let x;
      for (let f = 0; f <= raf; f++) {
        const t = Math.floor(f * hz / raf) / hz;
        x = (dir > 0 ? 120 : 1480) + dir * Math.round(t * speed);
        const y = roof.y - 6 + Math.round(Math.sin(t * 12));
        stroke.sample({ x, y }, 1 / raf, play, p);
        assert.equal(stroke.sweeping, false, label);
      }
      assert.equal(p.n, 0, label);
      assert.equal(play.stacks.length, 1, label);
      const b = play.stacks[0].balls[0];
      assert.equal(Math.sign(b.angle), dir, label);
      assert.ok(Math.abs(b.x - x) <= CELL, label);
      assert.ok(b.mass > 0 && Math.abs(before - mass() - b.mass) < 1e-4, label);
      verify(before, label);
    }
  }
});

test('轻抖方向对照 · 窗沿不规则偏移、静止、竖划、斜划、离开雪面和快扫', () => {
  const { play, stroke, roof, mass, p, reset, verify } = rink(true);
  const move = (x, y) => stroke.sample({ x, y: roof.y - 6 + y }, 1 / 120, play, p);
  for (const dir of [-1, 1]) {
    const start = dir > 0 ? 140 : 1250;
    reset();
    const before = mass();
    let y = 0;
    for (let i = 0; i <= 140; i++) {
      if (i % 17 === 4 || i % 17 === 11) y = y ? 0 : dir;
      move(start + dir * i, y);
    }
    assert.equal(play.stacks.length, 1);
    assert.equal(p.n, 0);
    const b = play.stacks[0].balls[0], after = mass();
    assert.ok(Math.abs(before - after - b.mass) < 1e-4);
    // 竖直离开后，在没有雪的高度继续横移，再落回雪面但不足起球距离。
    for (let i = 1; i <= 30; i++) move(start + dir * 140, y - i);
    for (let i = 141; i <= 186; i++) move(start + dir * i, y - 30);
    for (let i = 29; i >= 0; i--) move(start + dir * 186, y - i);
    for (let i = 187; i <= 200; i++) move(start + dir * i, y);
    assert.equal(mass(), after);
    verify(before);
    for (const kind of ['still', 'vertical', 'diagonal', 'fast']) {
      reset();
      roof.h.fill(160);
      const initial = mass();
      for (let i = 0; i <= 120; i++) {
        const dx = kind === 'fast' ? i * 5 : kind === 'diagonal' ? i : 0;
        const dy = kind === 'vertical' || kind === 'diagonal' ? -i : Math.round(Math.sin(i / 7));
        move(start + dir * dx, dy);
      }
      assert.equal(play.stacks.length, 0, kind);
      assert.equal(p.n > 0, kind === 'fast', kind);
      assert.equal(mass() < initial, kind === 'fast', kind);
      verify(initial, kind);
    }
  }
});

test('零横移轻抖 · 两组共 2128 次低速与非整速度重放，含第 38 和 90 帧的原样输入', () => {
  const { stroke, play, p, mass, reset, verify } = rink(false, 1600);
  let count = 0, pauses = 0;
  const cases = [
    [[100.25, 110.75, 119.5, 120, 120.25, 120.5, 125.3, 135.7, 149.75, 150.25, 180.15,
      220.25, 260.25, 279.75], [0, 0.2, 0.41, 0.63, 0.82], [60, 90, 125, 240, 500, 1000]],
    [[40, 50, 60, 80, 100, 120, 120.25], [0, 0.05, 0.2, 0.5], [125, 240, 500, 1000]],
  ];
  for (const [speeds, phases, rates] of cases) for (const speed of speeds) for (const phase of phases) {
    for (const raf of [60, 120]) for (const hz of rates) for (const dir of [1, -1]) {
      reset();
      const before = mass(), label = JSON.stringify({ speed, phase, raf, hz, dir });
      const move = point => stroke.sample(point, 1 / raf, play, p);
      let point;
      for (let f = 0; f <= raf; f++) {
        const t = Math.floor(f * hz / raf) / hz;
        const x = (dir > 0 ? 120 : 1480) + dir * Math.round(phase + speed * t);
        const y = 794 + Math.round(Math.sin(12 * t));
        const pause = point?.x === x && point.y !== y && stroke.run;
        const snow = pause && mass();
        point = { x, y };
        move(point);
        if (pause) {
          assert.equal(stroke.run, pause, label);
          assert.equal(mass(), snow, label);
          pauses++;
        }
        assert.equal(stroke.sweeping, false, label);
      }
      for (let i = 0; i < 12; i++) move(point);
      assert.equal(play.stacks.length, 1, label);
      assert.equal(p.n, 0, label);
      const ball = play.stacks[0].balls[0];
      assert.equal(Math.sign(ball.angle), dir, label);
      assert.ok(Math.abs(ball.x - point.x) <= CELL, label);
      assert.ok(ball.mass > 0 && Math.abs(before - mass() - ball.mass) < 1e-4, label);
      verify(before, label);
      count++;
    }
  }
  assert.equal(count, 2128);
  assert.ok(pauses > 0);
});

test('零横移轻抖 · 竖移、遮挡、离开雪面、静止和带抖动的折返不能串接行程', () => {
  for (const action of ['vertical', 'covered', 'leave', 'idle', 'reverse']) for (const dir of [-1, 1]) {
    const { play, stroke, p, mass } = rink(true);
    const before = mass(), start = dir > 0 ? 120 : 1280;
    const y = action === 'leave' ? 433 : 444;
    const move = (dx, dy = 0) => stroke.sample({ x: start + dir * dx, y: y + dy }, 1 / 120, play, p);
    for (let i = 0; i <= 20; i++) move(i);
    assert.ok(stroke.run && !play.stacks.length, action);
    if (action === 'covered') {
      const visible = play.snowVisible;
      play.snowVisible = () => false;
      move(20, 1);
      play.snowVisible = visible;
    }
    if (action === 'leave') move(20, -1);
    if (action === 'vertical') {
      move(20, 1);
      move(20, 2);
    }
    if (action === 'idle') for (let i = 0; i < 24; i++) move(20, i % 2);
    if (action === 'reverse') {
      move(20, 1);
      for (let i = 19; i >= 0; i--) move(i, i % 2);
    } else {
      assert.equal(stroke.run, null, action);
      for (let i = 21; i <= 36; i++) move(i);
    }
    for (let i = 0; i < 16; i++) move(action === 'reverse' ? 0 : 36);
    assert.equal(play.stacks.length, 0, action);
    assert.equal(p.n, 0, action);
    assert.equal(mass(), before, action);
  }
});

// 采用覆盖层每帧的实际次序，计入窗沿自然溢雪，单独核对每次 scoop 的真实返回量。
function rollingTrace({ win = false, depth = 40, above = 30, raf = 60, hz = 60, speed = 300,
  dir = 1, jitter = 0, phase = 0 } = {}) {
  const { stroke, play, roof, p, mass } = rink(win, 1600);
  const label = JSON.stringify({ win, depth, above, raf, hz, speed, dir, jitter, phase });
  roof.h.fill(depth);
  const before = mass(), scoop = roof.scoop.bind(roof);
  let taken = 0, spilled = 0, full, firstBall, x;
  const frames = [];
  roof.scoop = (a, b, ...rest) => {
    assert.ok(!full && (x - roof.x - a) * dir > 0 && (x - roof.x - b) * dir > 0, label);
    const value = scoop(a, b, ...rest);
    taken += value;
    return value;
  };
  for (let f = 0; f <= 2 * raf; f++) {
    const t = Math.floor(f * hz / raf + 1e-8) / hz;
    x = (dir > 0 ? 120 : win ? 1280 : 1480) + dir * Math.round(t * speed + phase);
    const y = roof.y - above + Math.round(Math.sin(12 * t) * jitter);
    stroke.sample({ x, y }, 1 / raf, play, p);
    roof.relax(1 / raf, (_r, _lx, amount) => { spilled += amount; });
    play.step(1 / raf);
    assert.ok(!stroke.sweeping && !p.n && play.stacks.length <= 1, label);
    const ball = play.stacks[0]?.balls[0];
    if (!ball) {
      assert.ok(!firstBall && f < raf, label);
      continue;
    }
    firstBall ??= ball;
    assert.equal(ball, firstBall, label);
    assert.equal(ball.mass, taken, label);
    assert.ok(ball.mass > 0 && ball.r <= 32 && Math.abs(Math.PI * ball.r ** 2 - taken) < 1e-4, label);
    if (ball.r === 32) full ??= { f, taken };
    if (full) assert.equal(taken, full.taken, label);
    if (f === raf || f === 2 * raf) {
      assert.equal(Math.sign(ball.angle), dir, label);
      assert.ok(Math.abs(ball.x - x) <= CELL + 1e-4, label);
      const loss = before - mass() - spilled - roof.spillL - roof.spillR;
      // Float32 自然沉降会累积舍入误差，取雪量和球质量在上面仍按精确相等检查。
      assert.ok(Math.abs(loss - taken) < 0.003, label);
      frames.push({ x: ball.x, angle: ball.angle, r: ball.r, mass: taken });
    }
  }
  assert.equal(frames.length, 2, label);
  assert.ok(dir * (frames[1].angle - frames[0].angle) > 0, label);
  return { frames, full };
}

test('深雪原样 · 40 DIP 积雪，60 Hz 每帧 5 DIP 及 125 Hz 异步慢划，满球后只滚动', () => {
  for (const dir of [-1, 1]) {
    const { frames, full } = rollingTrace({ dir });
    assert.ok(full.f < 120 && frames[1].r === 32);
    assert.ok(frames[1].mass >= frames[0].mass);
    rollingTrace({ dir, speed: 150, hz: 125, above: 24 });
  }
});

test('深雪和浅雪 · 840 次真实沉降，地面及窗沿的雪顶、雪内、近底和轻抖均保持单球', () => {
  let count = 0;
  for (const win of [false, true]) for (const depth of win ? [4, 8, 14, 24, 40, 46] : [4, 8, 14, 24, 40, 60, 120, 200]) {
    for (const dir of [-1, 1]) for (const [raf, hz, speed, phase] of [
      [60, 60, 300, 0], [60, 125, 150, 0], [120, 125, 120.25, 0],
      [120, 125, 40, 0.2], [120, 500, 80, 0.05], [60, 90, 260, 0.4],
    ]) {
      for (const [above, jitter] of [[depth, 0], [depth - 1, 1], [depth * 0.75, 0], [depth * 0.5, 1], [2, 1]]) {
        rollingTrace({ win, depth, above, raf, hz, speed, phase, dir, jitter });
        count++;
      }
    }
  }
  assert.equal(count, 840);
});

test('深雪断面 · 真实窄空隙、局部遮挡和不同窗沿都不能把上一颗球带过边界', () => {
  for (const mode of ['gap', 'cover', 'ledge']) for (const dir of [-1, 1]) {
    const { play, stroke, p } = rink(true);
    const ledges = play.ledges;
    if (mode === 'ledge') {
      ledges.sync([{ id: 1, x: 40, y: 450, w: 660, h: 200, z: 0 },
        { id: 2, x: 700, y: 450, w: 660, h: 200, z: 1 }], 1 / 60,
      { W: 1400, H: 800, topLimit: 25, radius: 12, maxWindowSnow: 46, maxGroundSnow: 200, onSpill() {} });
    }
    for (const r of ledges.list) r.h.fill(40);
    const r = ledges.list[0], i = (700 - r.x) / CELL;
    if (mode === 'gap') r.h.fill(0, i - 1, i + 2);
    if (mode === 'cover') {
      r.z = 1;
      ledges.windows.unshift({ id: 3, x: 697.5, y: 330, w: 5, h: 160, z: 0 });
    }
    // 固定断面，不让松雪流回这条只有两格宽的缝。
    for (let frame = 0; frame <= 400; frame++) {
      stroke.sample({ x: 700 + dir * (frame * CELL - 500), y: 444 }, 1 / 60, play, p);
    }
    assert.equal(play.stacks.length, 2, mode);
    const [first, second] = play.stacks;
    assert.ok((first.balls[0].x - 700) * dir < 0 && (second.balls[0].x - 700) * dir > 0, mode);
    assert.equal(first.roof !== second.roof, mode === 'ledge');
    if (mode !== 'ledge') assert.equal(r.h[i], mode === 'gap' ? 0 : 40);
  }
});

test('深雪离开再落下 · 雪面上方移动不再取雪，换三处仍可各做一球', () => {
  const { play, stroke, p, roof } = rink(false, 1600);
  roof.h.fill(40);
  const move = (x, y) => {
    stroke.sample({ x, y }, 1 / 60, play, p);
    roof.relax(1 / 60, () => {});
    play.step(1 / 60);
  };
  let x = 120;
  move(x, 770);
  for (let n = 1; n <= 3; n++) {
    for (let i = 0; i < 60; i++) move(x += 2.5, 770);
    assert.equal(play.stacks.length, n);
    const b = play.stacks.at(-1).balls[0], mass = b.mass;
    for (let i = 1; i <= 15; i++) move(x, 770 - 2 * i);
    for (let i = 0; i < 40; i++) move(x += 2.5, 740);
    assert.equal(b.mass, mass);
    assert.equal(stroke.run, null);
    for (let i = 1; i <= 15; i++) move(x, 740 + 2 * i);
  }
  assert.equal(play.stacks.length, 3);
  assert.equal(p.n, 0);
});

function maxSlope(h) {
  return h.reduce((max, v, i) => i ? Math.max(max, Math.abs(v - h[i - 1]) / CELL) : 0, 0);
}

// 与 Rust 版共用 1400×800 地面，60 Hz、1500 DIP/s，每笔后沉降 60 帧。
function sweepPass({ stroke, play, p, roof }, width, pass, settle = true) {
  const dt = 1 / 60, frames = width / 25;
  let peak = 0;
  for (let i = 0; i <= frames + 60; i++) {
    const x = 600 + (pass % 2 ? 1 : -1) * (i * 25 - width / 2);
    stroke.sample(i <= frames ? { x, y: 795 } : null, dt, play, p);
    peak = Math.max(peak, maxSlope(roof.h));
    p.step(dt, { W: play.width, H: play.height, wind: 0, ledges: play.ledges });
    if (settle) roof.relax(dt, () => {});
  }
  assert.equal(play.stacks.length, 0);
  assert.equal(p.counts[T.CLUMP], 0);
  return { peak, center: roof.heightAt(600) };
}

test('600 点长划保持首笔剖面，薄雪一笔扫净，厚雪按六成、八成、整列分笔扫开', () => {
  for (const [depth, expected] of [[4, [0]], [8, [0]], [40, [16, 3.2, 0]], [80, [32, 6.4, 0]]]) {
    for (const settle of [false, true]) {
      const scene = rink();
      scene.roof.h.fill(depth);
      for (const [index, remaining] of expected.entries()) {
        const label = JSON.stringify({ depth, index, settle });
        const { peak, center } = sweepPass(scene, 600, index + 1, settle);
        if (index < 2) assert.ok(peak <= (index + 1) * 0.5 + 1e-5, label);
        if (settle && !index && depth >= 40) {
          assert.ok(Math.abs(center - (depth === 40 ? 16.006 : 32.011)) < 0.001, label);
          assert.equal(peak, 0.5, label);
        }
        const middle = scene.roof.h.slice(480 / CELL, 720 / CELL + 1);
        assert.ok(middle.every(h => Math.abs(h - remaining) < (settle ? 0.15 : 0.001)), label);
      }
    }
  }
});

test('150 和 200 点短划往返三笔能扫开厚雪，第三笔只保留自然沉降', () => {
  for (const depth of [40, 80]) for (const width of [150, 200]) {
    const scene = rink();
    scene.roof.h.fill(depth);
    const first = sweepPass(scene, width, 1);
    const second = sweepPass(scene, width, 2);
    const third = sweepPass(scene, width, 3);
    assert.ok(first.peak <= 0.50001 && first.center >= depth * 0.4);
    assert.ok(second.peak <= 1.00001 && second.center <= depth * 0.2);
    assert.ok(third.peak > 1 && maxSlope(scene.roof.h) < 1);
    assert.ok(third.center <= (depth === 40 ? 3 : 8));
  }
});

test('连击按列升级，同一笔中三级之间平滑过渡，空帧超过三秒后重置', () => {
  const { stroke, play, p, roof, move } = rink();
  function pass(end, gap) {
    stroke.sample(null, gap, play, p);
    // 还原平地，单独观察各列连击等级的影响。
    roof.h.fill(80);
    for (let x = 200; x <= end; x += 25) move(x, 1 / 60);
    return [400, 700, 1000].map(x => roof.heightAt(x));
  }
  assert.deepEqual(pass(550, 1), [32, 80, 80]);
  assert.deepEqual(pass(850, 1), [16, 32, 80]);
  assert.deepEqual(pass(1200, 1), [0, 16, 32]);
  for (const edge of [572.5, 872.5]) {
    const span = roof.h.slice((edge - 30) / CELL, (edge + 5) / CELL);
    assert.ok(span.at(-1) - span[0] > 15 && maxSlope(span) < 0.81);
  }
  assert.deepEqual(pass(1200, 3.1), [32, 32, 32]);
});

test('连击从每列最后一次触达计时，恰好三秒仍有效', () => {
  for (const gap of [3, 3.001]) {
    const { stroke, play, p, roof, move } = rink();
    roof.h.fill(80);
    move(300, 0.2);
    move(900, 0.2);
    move(300, 0.2);
    stroke.sample(null, gap - 0.4, play, p);
    roof.h.fill(80);
    move(300, 0.2);
    move(900, 0.2);
    assert.equal(roof.heightAt(600), gap === 3 ? 16 : 32);
  }
});

test('暂停交互时没有采样，恢复后的首笔仍按帧时间判断连击是否过期', () => {
  const { stroke, play, p, roof } = rink();
  for (const [time, expected] of [[1, 32], [2, 16], [6, 32]]) {
    stroke.reset();
    roof.h.fill(80);
    for (let i = 0; i <= 24; i++) {
      stroke.sample({ x: 300 + 25 * i, y: 795 }, 1 / 60, play, p, time + i / 60);
    }
    assert.equal(roof.heightAt(600), expected);
  }
});

test('速度决定削深，达到单笔上限后不再增加，左右扫和采样率一致', () => {
  for (const win of [false, true]) for (const fps of [15, 60, 120]) for (const dir of [-1, 1]) {
    for (const speed of [400, 600, 800, 1000, 1200, 1500, 2400]) {
      const { roof, move, mass, verify } = rink(win);
      roof.h.fill(40);
      const before = mass(), frames = Math.round(600 * fps / speed);
      for (let i = 0; i <= frames; i++) move(600 + dir * (600 * i / frames - 300), 600 / frames / speed);
      const cut = Math.min(24, 40 * (speed - 310) / 1550);
      const label = JSON.stringify({ win, fps, dir, speed });
      assert.ok(Math.abs(40 - roof.heightAt(600 - roof.x) - cut) < 1e-4, label);
      assert.ok(maxSlope(roof.h) <= 0.50001, label);
      verify(before, label);
    }
  }
});

test('同笔折返和沉降不会重置额度，抬手后按新雪深计算', () => {
  const { roof, move, stroke } = rink();
  roof.h.fill(40);
  for (let i = 0; i <= 24; i++) move(300 + 25 * i, 1 / 60);
  assert.equal(roof.heightAt(600), 16);
  roof.h.fill(24, 200, 280);
  for (let i = 1; i <= 24; i++) move(900 - 25 * i, 1 / 60);
  assert.equal(roof.heightAt(600), 24);
  stroke.reset();
  for (let i = 0; i <= 24; i++) move(300 + 25 * i, 1 / 60);
  assert.ok(Math.abs(roof.heightAt(600) - 4.8) < 1e-4);
});

test('短快划两端渐浅，扫过厚雪上部时不会断成多个深坑', () => {
  for (const above of [5, 40, 79]) {
    const { roof, stroke, play, p } = rink();
    roof.h.fill(80);
    for (let i = 0; i <= 6; i++) stroke.sample({ x: 525 + i * 25, y: 800 - above }, 1 / 60, play, p);
    assert.ok(maxSlope(roof.h) <= 0.50001);
    assert.ok(Math.min(...roof.h) >= 32 && Math.min(...roof.h) < 40);
    assert.ok(roof.heightAt(510) > roof.heightAt(525) && roof.heightAt(525) > roof.heightAt(575));
    assert.ok(roof.heightAt(690) > roof.heightAt(675) && roof.heightAt(675) > roof.heightAt(625));
  }
});

test('只有快扫碎雪落地扬粉而不回填，普通雪团仍按质量堆积', () => {
  const { play, roof, p, move, mass } = rink(true);
  const land = () => {
    for (let i = 0; i < 60 && p.counts[T.CLUMP]; i++) {
      p.step(1 / 60, { W: play.width, H: play.height, wind: 0, ledges: play.ledges });
    }
    assert.equal(p.counts[T.CLUMP], 0);
  };
  move(300, 1 / 60);
  move(500, 0.1);
  const swept = mass(), powder = p.counts[T.POWDER];
  assert.ok(p.counts[T.CLUMP] > 0 && powder > 0);
  for (let i = 0; i < p.n; i++) if (p.type[i] === T.CLUMP) assert.equal(p.mass[i], 0);
  land();
  assert.ok(p.counts[T.POWDER] > powder);
  assert.equal(mass(), swept);

  p.clump(900, roof.y - 40, 0, 0, 8);
  land();
  assert.ok(Math.abs(mass() - swept - 8) < 1e-4);
});

test('扫过前窗两侧时，重叠笔刷不能挖掉遮挡内的雪柱', () => {
  const { play, roof, move } = rink(true);
  roof.z = 1;
  play.ledges.windows.unshift({ id: 2, x: 500, y: 330, w: 100, h: 200, z: 0 });
  roof.h.fill(40);
  for (let i = 0; i <= 20; i++) move(300 + i * 25, 1 / 60);
  const first = (500 - roof.x) / CELL, last = (600 - roof.x) / CELL;
  assert.ok(roof.h[first - 2] < 40 && roof.h[last + 2] < 40);
  assert.ok(roof.h.slice(first - 1, last + 2).every(h => h === 40));
});

test('前窗比笔刷窄时，收笔和前方接续都不越过遮挡', () => {
  for (const dir of [-1, 1]) {
    const { play, roof, move } = rink(true);
    roof.z = 1;
    play.ledges.windows.unshift({ id: 2, x: 699, y: 350, w: 2, h: 200, z: 0 });
    roof.h.fill(40);
    for (let i = 0; i <= 8; i++) move(700 - dir * (202.5 - i * 25), 1 / 60);
    const boundary = 700 - roof.x;
    assert.ok(roof.heightAt(boundary - 2 * dir * CELL) < 40);
    assert.equal(roof.heightAt(boundary), 40);
    assert.equal(roof.heightAt(boundary + dir * CELL), 40);
  }
});

test('在 Dock 顶两端收笔时，笔刷不跨台阶取雪', () => {
  for (const dir of [-1, 1]) {
    const { play, roof, stroke, p } = rink();
    roof.setGeometry(roof.w, 0, null, { start: 500, end: 900, drop: -60 });
    roof.h.fill(100);
    for (let i = 0; i <= 8; i++) {
      stroke.sample({ x: 700 + dir * i * 24.5, y: 730 }, 1 / 60, play, p);
    }
    const { first, last } = roof.spans[1];
    assert.equal(roof.h[dir > 0 ? last : first], 100);
    assert.ok(roof.h[dir > 0 ? last - 1 : first + 1] < 100);
    assert.ok(roof.h.slice(0, first).every(h => h === 100));
    assert.ok(roof.h.slice(last + 1).every(h => h === 100));
  }
});
