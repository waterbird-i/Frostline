import { crustY } from './snowSurface.js';

// AppKit 提供的是命中矩形。用同一半径计算承雪面、绘制裁剪和沿弧滑动的轨迹。
export class DockRim {
  constructor(ground) {
    const { start, end, drop } = ground.dock;
    this.g = ground;
    this.radius = Math.min(32, -drop * 0.28, (end - start) / 2);
    this.sides = [-1, 1].map(dir => ({
      dir, edge: dir < 0 ? start : end, cooldown: 0, previous: 0, slide: null,
    }));
  }

  distance(x) {
    const { start, end } = this.g.dock;
    return Math.min(x - start, end - x);
  }

  base(x) {
    const r = this.radius, u = Math.max(0, r - this.distance(x));
    return this.g.y + this.g.dock.drop + r - Math.sqrt(Math.max(0, r * r - u * u));
  }

  thickness(x, h) {
    // 深雪的收边延伸到平面内侧，避免暴雪后在圆角上方竖起白墙。
    const d = Math.max(0, this.distance(x)), t = Math.min(1, d / this.radius);
    return Math.min(h * t * t * (3 - 2 * t), d * 1.35);
  }

  // 铲刃传入的是已经从高度场移除的雪。自然滑落则在这里按实扣量创建雪团。
  shed(side, pushed = 0) {
    const { dir, edge } = side, g = this.g;
    const room = dir < 0 ? edge : g.w - edge;
    if (room < 16 || side.slide || side.cooldown > 0 || this.base(edge) + 6 >= g.surfaceY(edge + dir * 6)) return;
    if (g.spaceAt(edge + dir * 8) < 4) return;
    const inner = edge - dir * this.radius, outer = edge - dir * this.radius * 0.45;
    const mass = pushed ? Math.min(32, pushed) : g.scoop(Math.min(inner, outer), Math.max(inner, outer),
      0.18, 24, x => g.spanAt(x).onDock);
    if (mass <= 0) return;
    const radius = Math.sqrt(mass / Math.PI);
    side.slide = { x: inner, y: crustY(g, inner) - radius, age: 0, mass, radius, vy: 0 };
    side.cooldown = pushed ? 0.7 : 1.35;
  }

  land(side) {
    const s = side.slide;
    if (!s) return;
    const x = side.edge + side.dir * Math.max(s.radius, (s.x - side.edge) * side.dir);
    this.g.deposit(Math.max(0, Math.min(this.g.w, x)), s.mass, 5 + s.radius);
    side.slide = null;
  }

  step(dt) {
    const g = this.g, r = this.radius;
    for (const side of this.sides) {
      const { dir, edge, slide } = side;
      side.cooldown = Math.max(0, side.cooldown - dt);
      if (!slide) {
        const h = g.heightAt(edge - dir * r * 0.65);
        // 只在雪量新一轮增长时脱落，静止雪面不反复触发。
        if (h < side.previous - 3) side.previous = h;
        if (!g.spans[1].plow && h > Math.max(8, r * 0.5, side.previous + 2.5) && !side.cooldown) {
          this.shed(side);
          side.previous = h;
        }
        continue;
      }
      const s = slide;
      s.age += dt;
      const duration = 0.22 + r * 0.009;
      if (s.age < duration) {
        const a = Math.PI / 2 * (s.age / duration) ** 1.6;
        const x = edge - dir * r * (1 - Math.sin(a));
        s.x = x + dir * s.radius * Math.sin(a);
        s.y = crustY(g, Math.min(x, g.dock.end - 1e-6)) - s.radius * Math.cos(a);
      } else {
        if (!s.vy) {
          s.x = edge + dir * s.radius;
          s.y = this.base(edge);
          s.vy = 0.8 * Math.PI * (r + s.radius) / duration;
        }
        const t = Math.min(dt, s.age - duration);
        s.x += dir * 26 * t;
        s.y += (s.vy + 625 * t) * t;
        s.vy += 1250 * t;
      }
      if ((s.x - edge) * dir > 0 && s.y + s.radius >= crustY(g, s.x)) {
        this.land(side);
      }
    }
  }
}
