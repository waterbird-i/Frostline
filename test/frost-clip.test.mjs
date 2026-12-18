import test from 'node:test';
import assert from 'node:assert/strict';
import { drawFrost } from '../src/overlay/engine/renderer.js';

function rectangles(clip, amount) {
  const draws = [];
  let area = clip;
  const gl = {
    TRIANGLE_STRIP: 5,
    scissor(x, y, w, h) { area = { x, y, w, h }; },
    drawArrays(mode, start, count) {
      assert.deepEqual([mode, start, count], [5, 0, 4]);
      draws.push(area);
    },
  };
  drawFrost(gl, clip, amount);
  return draws;
}

test('霜花裁剪不越过原视口，不叠画，涵盖噪声能触及的全部像素', () => {
  for (const [w, h] of [[10, 10], [63, 89], [111, 51], [240, 135], [341, 189]]) {
    for (const amount of [0.004001, 0.01, 0.3, 0.55, 0.85, 1]) {
      const clip = { x: 13, y: 24, w, h };
      const draws = rectangles(clip, amount);
      const map = new Uint8Array(w * h);
      for (const r of draws) {
        assert.ok(r.x >= clip.x && r.y >= clip.y && r.x + r.w <= clip.x + w && r.y + r.h <= clip.y + h);
        for (let y = r.y - clip.y; y < r.y - clip.y + r.h; y++) {
          for (let x = r.x - clip.x; x < r.x - clip.x + r.w; x++) map[y * w + x]++;
        }
      }
      const m = Math.min(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const dx = Math.min(x + 0.5, w - x - 0.5), dy = Math.min(y + 0.5, h - y - 0.5);
        const corner = Math.hypot(dx, dy) / m - 0.5 * 0.14 <= amount * 0.36;
        const edge = Math.min(dx, dy) / m - 0.5 * 0.025 <= amount * 0.035 + 0.004;
        if (corner || edge) assert.equal(map[y * w + x], 1);
        else assert.ok(map[y * w + x] <= 1);
      }
      if (m >= 51) assert.ok(map.includes(0));
    }
  }
});

test('无裁剪信息、特别小的裁剪范围均保留单次完整绘制', () => {
  for (const clip of [null, { x: 10, y: 12, w: 2, h: 3 }]) {
    assert.deepEqual(rectangles(clip, 0.85), [clip]);
  }
});
