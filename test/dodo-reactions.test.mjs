import test from 'node:test';
import assert from 'node:assert/strict';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { DodoEvents } from '../src/overlay/engine/dodoEvents.js';
import { KICK_CHANCE } from '../src/overlay/engine/dodoReactions.js';
import { INK_SCALE, shoe, local } from '../src/overlay/engine/dodoMotion.js';
import { Ledges, Roof } from '../src/overlay/engine/roofs.js';
import { Plow } from '../src/overlay/engine/plow.js';
import { SnowPlay } from '../src/overlay/engine/snowplay.js';
import { Stroke } from '../src/overlay/engine/stroke.js';
import { Particles } from '../src/overlay/engine/particles.js';
import { crustY } from '../src/overlay/engine/snowSurface.js';

const close = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) < eps, a + ' ≠ ' + b);

function desk({ fps = 60, depth = 14, x = 500, random, dock = null } = {}) {
  const ledges = new Ledges(), g = ledges.ground;
  g.setGeometry(1000, 0, null, dock);
  g.x = 10;
  g.y = 600;
  g.h.fill(depth);
  g.lumps.fill(0);
  const play = new SnowPlay(ledges);
  play.width = 1100;
  play.height = 600;
  const d = new Dodo(g, { random });
  d.character = 'dodo';
  d.lx = d.goal = x;
  d.next = d.walkAt = Infinity;
  const stroke = new Stroke(), particles = new Particles(2000);
  const dt = 1 / fps;
  const tick = lx => {
    if (lx != null) stroke.sample({ x: g.x + lx, y: g.baseY(lx) - Math.min(5, depth / 2) }, dt, play, particles);
    g.relax(dt, () => {});
    for (const car of [...g.plows]) car.update(dt, particles, ledges, play);
    play.step(dt, particles);
    d.step(dt, particles, true, false, play);
    return d.reactions.current;
  };
  function stack(lx, ...radii) {
    const balls = radii.map(r => ({ r, id: ++play.serial, angle: 0, mass: Math.PI * r * r }));
    const s = { balls, lx, roof: g };
    play.stacks.push(s);
    play.place(s);
    return s;
  }
  function build(lx) {
    const man = stack(lx, 18, 13), last = stack(80, 11).balls[0];
    assert(play.begin(last.id, { ...last }));
    const top = man.balls[1];
    const point = { x: top.x, y: top.y - 21 };
    d.reactions.invitation = play.release(point, particles);
    assert.equal(d.reactions.invitation, man);
    return man;
  }
  return { g, d, ledges, play, tick, stack, build, particles, dt };
}

function checkLimbs(d, pose) {
  for (const f of pose.feet) {
    const root = local(pose, f.side * 10.5, 35), inside = shoe(f, 0, 10);
    assert(Number.isFinite(root.y) && inside.y > root.y && Math.abs(inside.x - root.x) < 70);
    if (f.stance) {
      const x = d.lx + d.dir * (f.x + f.side * 4.5) * INK_SCALE;
      close(d.y + (f.y + 22) * INK_SCALE, crustY(d.ground, x));
    }
  }
}

for (const dir of [-1, 1]) {
  test('整车净空、惊讶短蹲、仅一次离地、车尾通过后着地回看，方向 ' + dir, () => {
    for (const [fps, scale, speed, depth] of [[15, 1.3, 228, 8], [60, 3.4, 323, 90], [120, 1.8, 288, 27]]) {
      const { d, g, tick } = desk({ fps, depth });
      const car = new Plow(g, { dir, scale, speed, delay: 0.12, fullPass: true });
      let jumps = 0, lands = 0, air = false, bang = false, ready = false, back = false;
      for (let i = 0; i < fps * 19; i++) {
        const a = tick();
        if (!a) {
          if (car.done) break;
          continue;
        }
        assert.equal(a.kind, 'dodge');
        const p = d.inkPose();
        checkLimbs(d, p);
        bang ||= p.startle && p.bang > 0.5;
        ready ||= p.squish > 0.08 && !air;
        back ||= lands > 0 && p.look > 4;
        if (!air && a.y != null) jumps++;
        if (air && a.y == null) {
          lands++;
          assert.ok(!car.active || (car.rearLx - d.lx) * dir > 26);
        }
        air = a.y != null;
        const box = car.bodyBounds();
        if (car.active && box.left < d.x + 26 && box.right > d.x - 26) {
          assert(air && p.feet.every(f => d.y + (f.y + 23) * INK_SCALE < box.top));
        }
      }
      assert.deepEqual([jumps, lands, bang, ready, back], [1, 1, true, true, true]);
      assert.equal(d.reactions.current, null);
      close(d.y, g.surfaceY(d.lx), 0.01);
    }
  });

  test('真实慢滚两种分支，冲量只在鞋尖触球时产生一次，方向 ' + dir, () => {
    for (const [fps, speed] of [[15, 240], [30, 365], [60, 145], [120, 50]]) {
      for (const roll of [KICK_CHANCE - 0.001, KICK_CHANCE]) {
        let draws = 0;
        const { d, play, tick, dt } = desk({ fps, random: () => { draws++; return roll; } });
        let hits = 0, b, mass, away = false, bent = false, follow = false, flying = false;
        for (let i = 0; i < fps * (450 / speed + 2); i++) {
          const a = tick(i * speed * dt < 450 ? 500 + dir * (232 - i * speed * dt) : null);
          if (a) {
            const pose = d.inkPose();
            checkLimbs(d, pose);
            bent ||= pose.down > 5;
            away ||= pose.look < -4;
            follow ||= pose.feet[1].angle < -0.25 && pose.blink === false;
          }
          const s = play.stacks[0];
          if (s?.fall && !flying) {
            hits++;
            assert(a.hit && s.fall.vx * dir > 0 && s.fall.vy < 0);
            b = s.balls[0];
            mass = b.mass;
            const pt = shoe(d.inkPose().feet[1], 36, 6);
            close(Math.hypot(d.x + dir * pt.x * INK_SCALE - b.x, d.y + pt.y * INK_SCALE - b.y), b.r, 1.51);
            assert.equal(play.target(b), null);
          }
          flying = !!s?.fall;
        }
        assert.equal(play.stacks.length, 1);
        assert.equal(draws, 1);
        assert.ok(bent && !flying && !d.reactions.current);
        if (roll < KICK_CHANCE) {
          assert.equal(hits, 1);
          assert(follow);
          assert.equal(play.stacks[0].balls[0], b);
          close(b.mass, mass);
          close(b.y, play.stacks[0].foot - 0.93 * b.r);
        } else assert(away && !hits && !follow);
      }
    }
  });

  test('第三球放稳才走近，实际脚底贴雪，停步后仰头翘脚并恢复，方向 ' + dir, () => {
    const { d, g, tick, build } = desk({ fps: 120 });
    const man = build(500 + dir * 126);
    let proud = 0, moving = 0, last = d.lx, seen = 0;
    for (let i = 0; i < 960; i++) {
      const a = tick();
      if (!a) continue;
      if (a.elapsed < 0.01) seen++;
      assert.equal(a.stack, man);
      assert((man.lx - d.lx) * dir >= 35 + man.balls[0].r);
      assert((d.lx - last) * dir >= -1e-7 && Math.abs(d.lx - last) < 0.25);
      moving += Number(last !== d.lx);
      last = d.lx;
      const p = d.inkPose();
      checkLimbs(d, p);
      if (p.proud && p.stars) {
        assert(a.arrived > 0 && p.down < 0 && p.feet[1].angle < -0.16);
        proud++;
      }
    }
    assert.equal(seen, 1);
    assert(moving > 160 && proud > 120 && !d.reactions.current);
    close(d.y, g.surfaceY(d.lx));
    close(d.goal, d.lx);
  });
}

test('远离、窗沿、异层、堆叠、拖拽、手中和已起飞的球都不抽签', () => {
  for (const reason of ['out', 'roof', 'dock', 'stack', 'drag', 'held', 'air', 'bird']) {
    const { d, g, stack, play, tick } = desk({ random: () => assert.fail(reason) });
    const s = stack(568, 12);
    if (reason === 'roof') {
      s.roof = new Roof('window', 'window');
      s.roof.setGeometry(900, 0);
      s.roof.y = g.y;
      play.ledges.roofs.set('window', s.roof);
    }
    if (reason === 'dock') g.setGeometry(1000, 0, null, { start: 528, end: 549, drop: -70 });
    if (reason === 'stack') s.balls.push({ r: 8 });
    if (reason === 'drag') play.begin(s.balls[0].id, s.balls[0]);
    if (reason === 'held') { d.request(); d.step(0.2, null, true, false); }
    if (reason === 'bird') d.character = 'bird';
    if (reason === 'air') s.fall = { y: 440, vy: -5 };
    s.rollFrom = s.lx + (reason === 'out' ? -3 : 3);
    assert.equal(tick(), null, reason);
  }
});

test('只有完整的松手事件能发出一次邀请，撤销和已存在的雪人不补播', () => {
  const { play, tick, stack, particles } = desk();
  const base = stack(620, 14), next = stack(120, 9).balls[0];
  play.begin(next.id, { ...next });
  assert(!play.release({ x: base.balls[0].x, y: base.balls[0].y - 22 }, particles));
  const last = stack(80, 10).balls[0];
  play.begin(last.id, { ...last });
  play.move({ x: base.balls[0].x, y: base.balls[1].y - 18 });
  play.cancel();
  assert.equal(base.balls.length, 2);
  stack(720, 16, 12, 10);
  assert.equal(tick(), null);
});

test('异层、路径被挡、太窄、目标消失或移动边界会取消合影', () => {
  for (const reason of ['dock', 'narrow', 'blocked', 'gone', 'move']) {
    const { d, g, play, stack, build, tick } = desk();
    const man = build(640);
    if (reason === 'dock') g.setGeometry(1000, 0, null, { start: 530, end: 570, drop: -75 });
    if (reason === 'narrow') {
      d.lx = d.goal = 602;
      g.setGeometry(1000, 0, null, { start: 570, end: 690, drop: -75 });
    }
    if (reason === 'blocked') stack(539, 8);
    if (reason === 'gone' || reason === 'move') {
      for (let i = 0; i < 50; i++) assert.equal(tick()?.stack, man);
      if (reason === 'gone') play.clear();
      else g.setGeometry(1000, 0, null, { start: 540, end: 830, drop: -73 });
    }
    const x = d.lx;
    assert.equal(tick(), null);
    close(d.lx, x);
    close(d.goal, x);
  }
});

test('铲车打断合影，空中接管优先，松手后原作着陆，隐藏会归零', () => {
  const { d, g, build, tick } = desk();
  const clips = Object.fromEntries(['drag', 'fall', 'idle'].map(k => [k, { duration: 2, frames: [{ until: 2 }] }]));
  const e = d.events = new DodoEvents(d, clips);
  build(635);
  for (let i = 0; i < 55; i++) tick();
  const car = new Plow(g, { dir: 1, scale: 1.4, speed: 230, delay: 0 });
  Object.assign(car, { state: 'drive', active: true, speed: 230, pop: 1, frontLx: d.lx - 156 });
  assert.equal(tick().kind, 'dodge');
  for (let i = 0; i < 42 && d.reactions.current?.u < 0.36; i++) tick();
  const p = d.inkPose();
  assert(p.air > 0);
  const grip = { x: d.x + p.x * d.dir * INK_SCALE, y: d.y + (p.y - 96) * INK_SCALE };
  assert(e.begin(grip));
  e.move({ x: grip.x + 90, y: grip.y - 130 });
  assert(!d.reactions.current && e.air);
  tick();
  assert.equal(e.current.name, 'drag');
  e.release();
  for (let i = 0; i < 60; i++) tick();
  assert.equal(e.current.name, 'fall');
  d.stop();
  assert(!d.visible && !e.air && !e.current && !d.reactions.current);
});

test('没有逼近的铲刃不惊动 Dodo，跳到一半撤车也能落回实时雪面', () => {
  const { g, tick, d } = desk();
  const car = new Plow(g, { dir: -1, scale: 1.3, speed: 240, delay: 0.3, fullPass: true });
  for (let i = 0; i < 49; i++) assert.equal(tick(), null);
  Object.assign(car, { state: 'drive', active: true, pop: 1, frontLx: 420, speed: 228 });
  assert.equal(tick(), null);
  Object.assign(car, { frontLx: 650, endLx: 580 });
  assert.equal(tick(), null);
  car.endLx = 0.5;
  for (let i = 0; i < 40 && !d.reactions.current?.u; i++) tick();
  assert(d.reactions.current?.u > 0);
  car.abort = true;
  g.h.fill(4);
  for (let i = 0; i < 180; i++) tick();
  assert(!d.reactions.current);
  close(d.y, 596);
});

test('出发边、卸雪边和 Dock 两端，限速与变速时都等整车让开再落下', () => {
  for (const dir of [-1, 1]) for (const x of [34, 218, 292, 708, 782, 966]) {
    const dock = { start: 255, end: 745, drop: -68 };
    const { g, d, tick } = desk({ x, fps: 30, dock, depth: 9 });
    const cars = g.spans.map(span => new Plow(g, { dir, span, scale: 1.9, speed: 246, delay: 0, fullPass: true }));
    const car = cars.find(p => p.span === g.spanAt(x));
    let jumps = 0, air = false, cleared = false;
    for (let i = 0; i < 600; i++) {
      car.vmax = i > 106 && i < 164 ? 135 : 266;
      const a = tick(), box = car.bodyBounds();
      if (a) assert.equal(a.car, car);
      if (!air && a?.y != null) jumps++;
      air = a?.y != null;
      if (car.active && box.left < d.x + 26 && box.right > d.x - 26) {
        assert(air && d.y < box.top, [dir, x, car.state, i, d.y, box.top].join('/'));
        cleared = true;
      }
      if (car.done && !a) break;
    }
    assert(cleared && jumps === 1 && !air && !d.reactions.current);
    checkLimbs(d, d.inkPose());
  }
});

test('贴近台阶时，邻段铲车不会打断 Dodo，脚下车道消失后能落地', () => {
  const dock = { start: 255, end: 745, drop: -68 };
  for (const x of [249, 262, 736, 751]) {
    const { g, d, tick } = desk({ x, dock });
    const local = g.spanAt(x);
    for (const span of g.spans) {
      if (span !== local) new Plow(g, { span, dir: x < span[0] ? -1 : 1, scale: 2, speed: 310, delay: 0 });
    }
    for (let i = 0; i < 360; i++) assert.equal(tick(), null);
    const car = new Plow(g, { span: local, dir: x - local[0] > 100 ? 1 : -1, scale: 1.5, speed: 230, delay: 0 });
    for (let i = 0; i < 240 && !d.reactions.current?.u; i++) tick();
    assert.equal(d.reactions.current?.car, car);
    assert(d.reactions.current.u > 0);
    close(d.reactions.current.peak, g.baseY(x) - 43 * car.s - 10);
    g.setGeometry(g.w, 0);
    assert(car.done && !car.active);
    for (let i = 0; i < 180; i++) tick();
    assert.equal(d.reactions.current, null);
    close(d.y, (g.surfaceY(x - 8) + g.surfaceY(x + 8)) / 2);
  }
});

test('400 次独立靠近各抽一次，边界 0.25 只看，连续同一分支也允许', () => {
  let draws = 0, kicked = 0;
  const { d, play, stack, tick } = desk({ random: () => draws++ / 400 });
  for (let i = 0; i < 400; i++) {
    const s = stack(620, 11);
    for (let j = 0; j < 42; j++) {
      s.rollFrom = s.lx;
      s.lx -= 2.5;
      const a = tick();
      if (a?.hit) { kicked++; break; }
    }
    play.clear();
    tick();
    assert(!d.reactions.current);
  }
  assert.deepEqual([draws, kicked], [400, 100]);
});

test('回弹被 Dock 或另一堆雪挡住时在同侧落稳，可再次拖取', () => {
  for (const block of ['dock', 'stack']) {
    const { play, stack, tick, g } = desk({ depth: 9 });
    const s = stack(560, 13), b = s.balls[0];
    if (block === 'dock') g.setGeometry(1000, 0, null, { start: 619, end: 840, drop: -68 });
    else stack(635, 16, 11);
    assert(play.kick(s, s.lx, 225));
    assert(!play.kick(s, s.lx, 225));
    for (let i = 0; i < 130; i++) {
      tick();
      assert(s.lx <= 606 && s.lx >= 560);
    }
    assert(!s.fall && play.begin(b.id, { ...b }));
    play.cancel();
    assert.equal(s.balls[0], b);
  }
});

test('连贯散步让位、合影时主动投掷，铲车避让期间已出手的雪球仍会落下', () => {
  const { d, g, tick, build, particles } = desk();
  d.pickWalk = () => 0;
  d.goal = 449;
  for (let i = 0; i < 11; i++) tick();
  const prev = d.inkPose(), sign = d.dir;
  build(648);
  assert.equal(tick().kind, 'celebrate');
  const next = d.inkPose();
  for (const [i, f] of prev.feet.entries()) {
    const shoe = next.feet[1 - i];
    assert(Math.hypot(f.x * sign - shoe.x * d.dir, f.y - shoe.y) * INK_SCALE < 1);
  }
  assert.equal(d.request(), 'ready');
  assert(!d.reactions.current);
  for (let i = 0; i < 180 && !d.shot; i++) tick();
  const ball = d.shot;
  assert(ball?.mass > 0);
  const car = new Plow(g, { dir: -1, scale: 1.3, speed: 230, delay: 0 });
  Object.assign(car, { state: 'drive', active: true, speed: 230, pop: 1, frontLx: d.lx + 179 });
  assert.equal(tick().kind, 'dodge');
  assert(d.shot === ball);
  assert.equal(d.request(), 'busy');
  for (let i = 0; i < 120; i++) tick();
  assert(!d.shot && particles.n > 0);
});
