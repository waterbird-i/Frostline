import test from 'node:test';
import assert from 'node:assert/strict';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { DodoEvents } from '../src/overlay/engine/dodoEvents.js';
import { INK_SCALE, shoe } from '../src/overlay/engine/dodoMotion.js';
import { Ledges } from '../src/overlay/engine/roofs.js';
import { crustY } from '../src/overlay/engine/snowSurface.js';
import { SnowPlay } from '../src/overlay/engine/snowplay.js';
import { groundPlows } from '../src/overlay/engine/plow.js';

function desk(side, up, height = 84, fps = 60) {
  const l = new Ledges(), g = l.ground, play = new SnowPlay(l);
  const dock = { start: 230.5, end: 708.75, drop: -height };
  g.setGeometry(960, 0, null, dock);
  g.x = 13;
  g.y = 610;
  g.h.fill(12);
  g.h.fill(18, g.spans[1].first, g.spans[1].last + 1);
  const d = new Dodo(g, { walk: () => 0 });
  d.character = 'dodo';
  const clips = Object.fromEntries(['drag', 'fall', 'idle'].map(name =>
    [name, { duration: 1, frames: [{ until: 1 }] }]));
  d.events = new DodoEvents(d, clips);
  const edge = side < 0 ? dock.start : dock.end;
  d.lx = d.goal = edge + side * (up ? 101 : -66);
  d.next = Infinity;
  d.walkAt = 0;
  const tick = () => d.step(1 / fps, null, true, true, play);
  return { d, g, play, dock, edge, tick };
}

for (const side of [-1, 1]) for (const up of [true, false]) {
  test('自主散步经' + (side < 0 ? '左' : '右') + '端跳' + (up ? '上' : '下') + ' Dock，鞋尖越过台阶，落稳后不连跳', () => {
    for (const height of [42, 82, 145]) for (const fps of [15, 60, 120]) {
      const { d, g, edge, tick } = desk(side, up, height, fps);
      const dir = up ? -side : side;
      let walk = false, flight = false, arrived = false, rise = false, fall = false;
      let last = d.lx, lastY = d.y;
      for (let i = 0; i < fps * 7; i++) {
        tick();
        walk ||= !!d.walk;
        if (d.jump?.y != null) {
          flight = true;
          assert.equal(d.jump.up, up);
          assert.equal(d.request(), 'busy');
          assert((d.lx - last) * dir > 0 && Math.abs(d.lx - last) < 260 / fps);
          assert(Math.abs(d.y - lastY) < 760 / fps + 5);
          rise ||= d.y < lastY;
          fall ||= d.y > lastY;
          const p = d.inkPose();
          assert(d.events.target({ x: d.x, y: d.y - 35 }));
          assert(!d.events.target({ x: d.x + 70, y: d.y - 35 }));
          for (const foot of p.feet) {
            assert(!foot.stance);
            for (const x of [-9, 0, 33]) {
              const tip = shoe(foot, x, 21);
              const lx = d.lx + dir * tip.x * INK_SCALE;
              if ((lx - edge) * side <= 0) assert(d.y + tip.y * INK_SCALE <= crustY(g, lx) + 4);
            }
          }
        }
        if (flight && !d.jump) { arrived = true; break; }
        last = d.lx; lastY = d.y;
      }
      assert(walk && rise && fall && arrived && !d.walk);
      assert.equal(g.spanAt(d.lx).onDock, up);
      assert((d.lx - edge) * dir >= 34);
      assert.equal(d.goal, d.lx);
      const p = d.inkPose();
      for (const f of p.feet) {
        assert(f.stance);
        const x = d.lx + d.dir * (f.x + f.side * 4.5) * INK_SCALE;
        assert(Math.abs(d.y + (f.y + 22) * INK_SCALE - crustY(g, x)) < .001);
      }
      d.walkAt = d.time;
      for (let i = 0; i < fps * 5; i++) { tick(); assert(!d.jump && !d.walk?.route); }
    }
  });
}

test('上跳与下跳在两边均可中途被抓走，按下冻结弧线，松手从手中落下不回旧落点', () => {
  for (const side of [-1, 1]) for (const up of [true, false]) {
    const { d, g, tick } = desk(side, up);
    for (let i = 0; i < 400 && !(d.jump?.u > .4); i++) tick();
    assert(d.jump && d.jump.u < .5);
    const x = d.x, y = d.y, grip = { x: x + 18, y: y - 29 };
    const e = d.events;
    assert(e.begin(grip));
    for (let j = 0; j < 12; j++) tick();
    assert.equal(d.x, x);
    assert.equal(d.y, y);
    const next = { x: g.x + 461 + 18, y: grip.y - 125 };
    e.move(next);
    assert(!d.jump && !d.walk && e.current.name === 'drag');
    assert(Math.abs(d.lx - 461) < .001 && Math.abs(d.y - (y - 125)) < .001);
    e.release(next);
    for (let j = 0; j < 150; j++) tick();
    assert(!d.jump && !e.air && !e.grab && Math.abs(d.lx - 461) < .001);
  }
});

test('隐藏、侧置、窄翼、狭窄台面、堵塞和相邻车道有车都不会强行起跳', () => {
  for (const obstacle of ['hidden', 'narrow', 'small', 'snowman', 'car', 'steep', 'bird']) {
    const { d, g, play, dock, tick } = desk(-1, true);
    if (obstacle === 'hidden') g.setGeometry(g.w, 0, null, null);
    if (obstacle === 'narrow') { g.setGeometry(g.w, 0, null, { ...dock, start: 76 }); d.lx = d.goal = 38; }
    if (obstacle === 'small') g.setGeometry(g.w, 0, null, { ...dock, end: 292 });
    if (obstacle === 'car') g.spans[1].plow = { active: true };
    if (obstacle === 'snowman') play.stacks.push({ roof: g, lx: dock.start + 54, balls: [{ r: 11 }, {}, {}] });
    if (obstacle === 'steep') g.h.fill(115, 110, 126);
    if (obstacle === 'bird') d.character = 'bird';
    for (let i = 0; i < 270; i++) { tick(); assert(!d.jump && !d.walk?.route, obstacle); }
  }
});

test('半空隐藏或更换 Dock 后从当前位置收势，走近期间换位也会作废旧落点', () => {
  for (const change of [null, { start: 301, end: 755, drop: -59 }]) {
    const { g, d, tick } = desk(-1, true);
    for (let i = 0; i < 400 && !(d.jump?.u > .5); i++) tick();
    assert(d.jump);
    const x = d.lx, y = d.y;
    g.setGeometry(g.w, 0, null, change);
    tick();
    assert(Math.abs(d.lx - x) < 5 && Math.abs(d.y - y) < 5);
    for (let i = 0; i < 160; i++) tick();
    assert(!d.jump && Math.abs(d.lx - x) <= 34 && d.y > y);
  }
  const { g, d, tick } = desk(1, false);
  tick();
  assert(d.walk.route);
  g.setGeometry(g.w, 0, null);
  for (let i = 0; i < 240; i++) { tick(); assert(!d.jump); }
});

test('离地后派车按预计落点避让，仍有三辆车且落地后能再次玩雪', () => {
  for (const side of [-1, 1]) for (const up of [true, false]) {
    const { d, g, tick, play } = desk(side, up);
    for (let i = 0; i < 400 && !(d.jump?.u > .1); i++) tick();
    const to = d.jump.to;
    const cars = groundPlows(g, play, d, true, .35);
    assert.equal(cars.length, 3);
    assert.equal(g.spanAt(to).plow.dir, up ? side : -side);
    for (let i = 0; i < 80; i++) tick();
    assert(!d.jump && Math.abs(d.lx - to) < .01);
    for (const c of cars) c.finish();
    assert.equal(d.request(), 'ready');
  }
});
