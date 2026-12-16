import test from 'node:test';
import assert from 'node:assert/strict';
import defaults from '../src/shared/defaults.js';
import { Dodo } from '../src/overlay/engine/dodo.js';
import { Particles } from '../src/overlay/engine/particles.js';
import { Roof } from '../src/overlay/engine/roofs.js';
import { winterAtlas } from '../src/overlay/engine/winterArt.js';
import { companionSprites } from '../src/overlay/engine/winterSprites.js';
import { ATLAS_W, ATLAS_H } from '../src/overlay/engine/atlas.js';

function companion(x = 64) {
  const g = new Roof('test', 'ground');
  g.setGeometry(800, 0);
  g.h.fill(14);
  const d = new Dodo(g);
  d.lx = d.goal = x;
  d.time = 0.4;
  return d;
}

function rendered(d) {
  const parts = [];
  companionSprites((name, x, y, width) => parts.push({ name, x, y, width }), d);
  return parts;
}

test('图鉴与桌面使用的两个角色都能装入原图集，缺省或无效选择绘制客户端 dodo', () => {
  assert.equal(defaults.dodoCharacter, 'dodo');
  const atlas = new Set();
  winterAtlas((name, x, y, w, h) => {
    assert.ok(x + w <= ATLAS_W && y + h <= ATLAS_H);
    assert.ok(!atlas.has(name));
    atlas.add(name);
  });
  const d = companion();
  for (const value of [undefined, null, 'invalid', 0, ['bird'], 'dodo', 'bird']) {
    d.character = value;
    const names = rendered(d).map(part => part.name);
    assert.ok(names.every(name => name === 'shadow' || atlas.has(name)));
    assert.equal(names.includes('inkHead'), value !== 'bird');
    assert.equal(names.includes('wing'), value === 'bird');
  }
});

for (const dir of [1, -1]) {
  test('捧球和飞行中换伙伴不改变取雪量、出手点和落地，朝向 ' + dir, () => {
    const d = companion(dir === 1 ? 64 : 736);
    const particles = new Particles(128);
    assert.equal(d.request(), 'ready');
    let held = 0, flying = 0;
    for (let i = 0; i < 180; i++) {
      d.step(1 / 60, particles, true, false);
      const mass = d.held || d.shot?.mass;
      const shot = d.shot;
      if (d.held) held++;
      if (d.shot) flying++;
      for (const character of ['bird', 'dodo']) {
        d.character = character;
        const parts = rendered(d);
        const snow = parts.filter(part => part.name === 'snow');
        assert.equal(snow.length, mass ? 1 : 0);
        if (!mass) continue;
        const { handX, handY } = d.pose();
        assert.equal(snow[0].x, shot?.x ?? d.x + dir * handX);
        assert.equal(snow[0].y, shot?.y ?? d.y + handY);
        assert.equal(d.held || d.shot.mass, mass);
        assert.equal(d.shot, shot);
        assert.equal(Math.sign(parts.find(p => ['body', 'inkHead', 'inkBlink'].includes(p.name)).width), dir);
      }
    }
    assert.ok(held > 60 && flying > 50 && !d.busy && particles.n > 0);
  });
}
