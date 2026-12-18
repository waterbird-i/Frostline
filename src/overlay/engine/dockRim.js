import { CELL } from './roofs.js';
import { crustY } from './snowSurface.js';

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// AppKit 提供的是命中矩形。用同一半径计算承雪面、绘制裁剪、黏性雪檐与成块崩落轨迹。
export class DockRim {
  constructor(ground) {
    const { start, end, drop } = ground.dock;
    this.g = ground;
    this.radius = Math.min(32, -drop * 0.28, (end - start) / 2);
    this._out = { topY: 0, botY: 0 };
    this.sides = [-1, 1].map(dir => ({
      dir,
      edge: dir < 0 ? start : end,
      cooldown: 0,
      previous: 0,
      overhang: 0,
      load: 0,
      slide: null,
      chunks: [],
    }));
  }

  sideFor(x) {
    const { start, end } = this.g.dock;
    return this.sides[x - start <= end - x ? 0 : 1];
  }

  distance(x) {
    const { start, end } = this.g.dock;
    return Math.min(x - start, end - x);
  }

  base(x) {
    const r = this.radius, u = Math.max(0, r - this.distance(x));
    return this.g.y + this.g.dock.drop + r - Math.sqrt(Math.max(0, r * r - u * u));
  }

  roomFor(side) {
    return side.dir < 0 ? side.edge : this.g.w - side.edge;
  }

  // 同侧两翼紧邻 Dock 边界处的雪顶 y 坐标。
  wingTopY(side) {
    if (this.roomFor(side) < 2) return this.g.y;
    const x = Math.max(0, Math.min(this.g.w, side.edge + side.dir * 2));
    return this.g.y - this.g.heightAt(x);
  }

  // 两翼雪顶距 Dock 圆角外切点的自由间隙系数（0..1）。
  // 两翼尚未接触圆角时为 1，允许完整雪檐；即将漫过圆角融成一片时平滑归零，避免叠层重叠。
  clearance(side) {
    const baseEdge = this.g.y + this.g.dock.drop + this.radius;
    return smoothstep(baseEdge + 2, baseEdge + 18, this.wingTopY(side));
  }

  // 该侧是否已与两翼积雪接触并进入同图层融合态。
  isMerged(side, dockEdgeH) {
    if (dockEdgeH <= 1 || this.roomFor(side) < 2) return false;
    return this.wingTopY(side) <= this.g.y + this.g.dock.drop + this.radius + 2;
  }

  // 融合平滑系数（0..1），确保从分离态切入融合态时零单帧跳变。
  mergeFactor(side, dockEdgeH) {
    if (!this.isMerged(side, dockEdgeH)) return 0;
    const y0 = this.g.y + this.g.dock.drop;
    return smoothstep(y0 + this.radius + 2, y0 - 10, this.wingTopY(side));
  }

  // 边缘内侧代表雪厚（三点平均避免单列抖动）。
  edgeHeight(side) {
    const g = this.g, r = this.radius, { edge, dir } = side;
    const x1 = edge - dir * Math.min(r * 0.35, (g.dock.end - g.dock.start) * 0.25);
    const x2 = edge - dir * Math.min(r * 0.7, (g.dock.end - g.dock.start) * 0.4);
    const x3 = edge - dir * Math.min(r * 1.1, (g.dock.end - g.dock.start) * 0.48);
    return (g.heightAt(x1) + g.heightAt(x2) + g.heightAt(x3)) / 3;
  }

  // 黏性雪允许在圆角外形成有限外伸的雪檐（cornice）；薄雪、紧贴屏边或与两翼融合时平滑收归零。
  maxOverhang(side, h) {
    const room = this.roomFor(side);
    if (room < 10 || h <= 8) return 0;
    const cap = Math.min(11, this.radius * 0.55, room * 0.35);
    return cap * smoothstep(8, 110, h) * this.clearance(side);
  }

  effectiveOverhang(side, h) {
    return Math.min(side.overhang, this.maxOverhang(side, h));
  }

  // 单一事实源：返回边缘某处（d >= 0 在 Dock 内侧，-ov <= d < 0 在外伸雪檐区）的上下轮廓。
  // 薄雪贴圆角柔和变薄，厚雪先在高度场内滑移，轮廓只处理最外侧雪檐。
  // 复用 out 避免逐列每帧分配短命对象。
  profile(side, d, h, out = this._out) {
    const y0 = this.g.y + this.g.dock.drop;
    const r = this.radius;
    if (h <= 0.01) {
      const by = this.base(side.edge - side.dir * Math.max(0, d));
      out.topY = by;
      out.botY = by;
      return out;
    }
    if (d >= r) {
      out.topY = y0 - h;
      out.botY = y0;
      return out;
    }
    const ov = this.effectiveOverhang(side, h);
    if (d < -ov) return null;

    const deep = smoothstep(6, 26, h);
    const lift = ov > 0 ? smoothstep(0.5, 4, ov) : 0;
    const tipY = y0 + r * (1 - deep * lift) - h * 0.42 * deep * lift;

    let botY;
    if (d >= 0) {
      const u = Math.max(0, r - d);
      botY = y0 + r - Math.sqrt(Math.max(0, r * r - u * u));
    } else {
      const v = clamp01(-d / Math.max(ov, 1e-4));
      const belly = 1 - Math.pow(1 - v, 1.85);
      botY = y0 + r + (tipY - (y0 + r)) * belly;
    }

    const w = r + ov;
    const t = clamp01((d + ov) / Math.max(w, 1e-4));
    const thinBase = d >= 0 ? botY : y0 + r;
    const thinTop = thinBase - h * t * t * (3 - 2 * t);
    const shoulder = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
    const thickTop = tipY - Math.max(0, tipY - (y0 - h)) * shoulder;
    out.topY = Math.min(botY, thinTop * (1 - deep) + thickTop * deep);
    out.botY = botY;
    return out;
  }

  thickness(x, h) {
    const d = Math.max(0, this.distance(x));
    if (d >= this.radius || h <= 0.01) return Math.max(0, h);
    const side = this.sideFor(x);
    const p = this.profile(side, d, h);
    if (!p) return 0;
    let topY = p.topY;
    const mergeT = this.mergeFactor(side, h);
    if (mergeT > 0) {
      const y0 = this.g.y + this.g.dock.drop;
      const seamW = Math.min(this.radius * 0.7, 13);
      const wingY = this.wingTopY(side);
      const fusedTopY = d < seamW
        ? wingY + (y0 - h - wingY) * smoothstep(-seamW, seamW, d)
        : y0 - h;
      topY = topY * (1 - mergeT) + fusedTopY * mergeT;
    }
    return Math.max(0, p.botY - topY);
  }

  // 检测雪花/碎雪块是否从上方命中外伸雪檐顶面，避免穿透雪檐。
  corniceHit(lx, y0, y1) {
    const g = this.g;
    for (const side of this.sides) {
      const out = (lx - side.edge) * side.dir;
      if (out <= 0 || out > side.overhang) continue;
      const h = this.edgeHeight(side);
      const ov = this.effectiveOverhang(side, h);
      if (out > ov) continue;
      const p = this.profile(side, -out, h);
      if (!p || p.botY - p.topY <= 0.5) continue;
      if (y0 <= p.topY + 1 && y1 >= p.topY - 0.5) {
        return { roof: g, lx: side.edge - side.dir * Math.min(2, this.radius * 0.25), sy: p.topY };
      }
    }
    return null;
  }

  // 铲刃传入的是已经从高度场移除的雪。自然崩落则在这里按实扣量创建雪块（深雪时成块崩落）。
  shed(side, pushed = 0, onPowder = null) {
    const { dir, edge } = side, g = this.g, r = this.radius;
    const room = this.roomFor(side);
    if (room < 16 || side.cooldown > 0) return false;
    if (pushed && side.chunks.length > 0) return false;
    const edgeH = this.edgeHeight(side);
    const ov = pushed ? 0 : this.effectiveOverhang(side, edgeH);
    const tipP = this.profile(side, -ov, Math.max(edgeH, 8));
    const tipMidY = tipP ? (tipP.topY + tipP.botY) * 0.5 : this.base(edge);
    const probeX = Math.max(0, Math.min(g.w, edge + dir * Math.max(6, ov + 4)));
    // 下方两翼积雪已淹没到 Dock 圆角侧壁时，边缘已被托住，不再崩落。
    if (this.base(edge) + 6 >= g.surfaceY(probeX)) return false;
    if (g.spaceAt(probeX) < 4) return false;

    const inner = edge - dir * r * (pushed ? 1 : 1.3);
    const outer = edge - dir * (pushed ? r * 0.45 : 0);
    const naturalCap = Math.min(72, Math.max(24, edgeH * 0.5));
    const mass = pushed
      ? Math.min(32, pushed)
      : g.scoop(Math.min(inner, outer), Math.max(inner, outer), 0.22, naturalCap, x => g.spanAt(x).onDock);
    if (mass <= 0) return false;

    // 铲雪车或浅雪无雪檐时沿圆角滑出；厚雪雪檐过载时从檐口成块崩落（主块 + 伴生小块，质量严格守恒）。
    if (pushed || ov < 1.5) {
      const radius = Math.sqrt(mass / Math.PI);
      const startX = edge - dir * r;
      const chunk = { x: startX, y: crustY(g, startX) - radius, age: 0, mass, radius, vy: 0, vx: dir * 26, mode: 'arc' };
      side.chunks.push(chunk);
      side.slide = side.chunks[0];
      side.cooldown = pushed ? 0.7 : 1.35;
      return true;
    }

    const parts = mass > 30 ? [0.64, 0.24, 0.12] : mass > 16 ? [0.74, 0.26] : [1];
    const breakX = edge + dir * (ov * 0.65);
    const breakY = tipMidY;
    for (let k = 0; k < parts.length; k++) {
      const m = mass * parts[k];
      const radius = Math.sqrt(m / Math.PI);
      const spread = k * 0.38;
      side.chunks.push({
        x: breakX + dir * (radius * 0.45 + k * 2.2),
        y: breakY - k * 3.5,
        age: 0,
        mass: m,
        radius,
        vx: dir * (22 + k * 14),
        vy: 35 + spread * 40,
        mode: 'calve',
      });
    }
    side.slide = side.chunks[0];
    side.overhang *= 0.42;
    side.load = 0;
    side.cooldown = edgeH > 50 ? 0.85 : 1.35;
    if (onPowder) onPowder(breakX, breakY, dir * 28, -24, 55, Math.min(8, 3 + Math.floor(mass / 12)));
    return true;
  }

  landChunk(side, chunk, onPowder = null) {
    const x = side.edge + side.dir * Math.max(chunk.radius, (chunk.x - side.edge) * side.dir);
    const lx = Math.max(0, Math.min(this.g.w, x));
    this.g.deposit(lx, chunk.mass, 5 + chunk.radius);
    if (onPowder) {
      onPowder(this.g.x + lx, crustY(this.g, lx) - 1, side.dir * 16, -38, 48 + chunk.radius * 5, 2 + Math.min(4, chunk.radius | 0));
    }
  }

  land(side) {
    if (!side.chunks.length) {
      side.slide = null;
      return;
    }
    for (const chunk of side.chunks) this.landChunk(side, chunk);
    side.chunks.length = 0;
    side.slide = null;
  }

  // 沿同一侧坡面配对等宽雪柱。只搬运超过休止角的部分，台阶未埋住时留一层黏性雪檐。
  slideSlope(side, dt) {
    const g = this.g, { dir } = side;
    const top = g.spans[1], wing = g.spans[dir < 0 ? 0 : 2];
    if (g.spans.some(span => span.plow) || this.roomFor(side) < 16) return;
    const lip = dir < 0 ? top.first : top.last;
    const height = -g.dock.drop;
    const hold = 26 * this.clearance(side);
    const count = Math.min(Math.floor((top.last - top.first + 1) / 2), wing.last - wing.first + 1);
    const flow = 1 - Math.exp(-dt * 7);
    const h = g.h;
    for (let k = 0; k < count; k++) {
      const i = lip - dir * k, j = lip + dir * (k + 1);
      const rise = (k + 0.5) * CELL * g.slope;
      const excess = h[i] + height - h[j];
      // 两列等量增减，高差缩小两倍。两翼埋过台阶后也可顺坡滑回，不穿过实体或铲刃。
      const over = (Math.abs(excess) - 2 * rise) * 0.5;
      if (over <= 0) continue;
      const amount = excess > 0
        ? Math.min(over, h[i] - hold - rise, g.settledCap(j) - h[j])
        : Math.min(over, h[j] - height - rise, g.settledCap(i) - h[i]);
      if (amount <= 0) continue;
      const moved = Math.sign(excess) * flow * amount;
      h[i] -= moved;
      h[j] += moved;
    }
  }

  step(dt, env = null) {
    const g = this.g, r = this.radius;
    const wind = env?.wind || 0;
    const onPowder = env?.onPowder || null;
    for (const side of this.sides) {
      const { dir, edge } = side;
      side.cooldown = Math.max(0, side.cooldown - dt);
      this.slideSlope(side, dt);

      // 更新正在崩落/滑落的雪块
      for (let i = side.chunks.length - 1; i >= 0; i--) {
        const s = side.chunks[i];
        s.age += dt;
        if (s.mode === 'arc') {
          const duration = 0.22 + r * 0.009;
          if (s.age < duration) {
            const a = Math.PI / 2 * (s.age / duration) ** 1.6;
            const x = edge - dir * r * (1 - Math.sin(a));
            s.x = x + dir * s.radius * Math.sin(a);
            s.y = crustY(g, Math.max(g.dock.start, Math.min(x, g.dock.end - 1e-6))) - s.radius * Math.cos(a);
          } else {
            if (!s.vy) {
              s.x = edge + dir * s.radius;
              s.y = this.base(edge);
              s.vy = 0.8 * Math.PI * (r + s.radius) / duration;
            }
            const t = Math.min(dt, s.age - duration);
            s.x += s.vx * t;
            s.y += (s.vy + 625 * t) * t;
            s.vy += 1250 * t;
          }
        } else {
          s.vx *= Math.exp(-0.7 * dt);
          s.x += s.vx * dt;
          s.y += (s.vy + 625 * dt) * dt;
          s.vy += 1250 * dt;
        }
        if ((s.x - edge) * dir > 0 && s.y + s.radius >= crustY(g, Math.max(0, Math.min(g.w, s.x)))) {
          this.landChunk(side, s, onPowder);
          side.chunks.splice(i, 1);
        }
      }
      side.slide = side.chunks[0] || null;

      // 边缘雪檐生长与过载判据：只在新增积累时推进，静止雪面绝不抖动或反复塌落。
      const h = this.edgeHeight(side);
      const capOv = this.maxOverhang(side, h);
      if (h <= 0.5) {
        side.overhang = 0;
        side.load = 0;
        side.previous = 0;
        continue;
      }
      if (side.overhang > capOv * 1.12) side.overhang = capOv;
      if (h < side.previous - 2) {
        side.previous = h;
        side.load = Math.max(0, side.load - 2);
      }
      if (!g.spans[1].plow && h > side.previous + 0.05) {
        const dh = h - side.previous;
        side.previous = h;
        const windBias = 1 + Math.max(-0.2, Math.min(0.25, (wind * dir) / 220));
        if (capOv > 0) side.overhang = Math.min(capOv * 1.1, side.overhang + dh * 0.16 * windBias);
        side.load += dh;
      }

      if (!g.spans[1].plow && !side.cooldown && side.chunks.length < 3 && h > Math.max(9, r * 0.5)) {
        const overExtended = capOv > 1 && side.overhang >= capOv * 0.94 && side.load >= 3.2;
        const overLoaded = side.load >= Math.max(5.5, Math.min(20, h * 0.18));
        if (overExtended || overLoaded) {
          if (this.shed(side, 0, onPowder)) {
            side.previous = this.edgeHeight(side);
            side.load = 0;
          }
        }
      }
    }
  }
}
