import { CELL } from './roofs.js';

const SWEEP_RADIUS = 24, SWEEP_LOOKAHEAD = 15;
const SWEEP_MIN = 8, SWEEP_SHARE = 0.6;
const SWEEP_TAPER = 30, SWEEP_SLOPE = 0.5;

function smoothstep(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

// 雪面被扫低后，允许沿同一段可见积雪接续，不能越过遮挡。
export function continuesSweep(roof, x, y, dir, scene) {
  const lx = x - roof.x, edge = lx + dir * SWEEP_LOOKAHEAD;
  const a = Math.min(lx, edge), b = Math.max(lx, edge);
  if (!dir || a < 0 || b > roof.w || roof.spanAt(lx) !== roof.spanAt(edge) ||
      !scene.onSnow(roof, edge, y, true) || !scene.snowVisible(roof, lx, y)) return false;
  for (let i = Math.floor(a / CELL) + 1; i * CELL < b; i++) {
    if (!scene.snowVisible(roof, i * CELL, y)) return false;
  }
  return true;
}

// 一笔只记每列最强的一次命中。起笔时的雪深和已扣量独立于后续沉降、折返。
export class Sweep {
  constructor(roof) {
    this.initial = roof.h.slice();
    this.columns = [];
    this.first = roof.n;
    this.last = -1;
  }

  touch(roof, lx, y, frac, scene) {
    if (roof.n > this.initial.length) {
      const expanded = roof.h.slice();
      expanded.set(this.initial);
      this.initial = expanded;
    }
    const span = roof.spanAt(lx);
    const left = Math.max(span.first, Math.ceil((lx - SWEEP_RADIUS) / CELL));
    const right = Math.min(span.last, Math.floor((lx + SWEEP_RADIUS) / CELL));
    // 从中心向外检查，窄遮挡另一侧的雪也不能隔窗取走。
    const mid = Math.floor(lx / CELL);
    for (const dir of [-1, 1]) {
      for (let i = dir < 0 ? mid : mid + 1; i >= left && i <= right; i += dir) {
        const x = roof.colX(i);
        if (!scene.snowVisible(roof, x, y)) break;
        const h = this.initial[i], distance = Math.abs(x - lx);
        const weight = distance <= CELL / 2 ? 1 : smoothstep(1 - distance / SWEEP_RADIUS);
        const depth = h * (h <= SWEEP_MIN ? 1 : frac) * weight;
        if (!depth) continue;
        const col = this.columns[i] ??= { best: 0, taken: 0, cap: Math.max(SWEEP_MIN, SWEEP_SHARE * h) };
        if (depth <= col.best) continue;
        col.best = depth;
        col.y = y;
        this.first = Math.min(this.first, i);
        this.last = Math.max(this.last, i);
        this.dirty = true;
      }
    }
  }

  apply(roof, scene, particles, vx) {
    if (!this.dirty) return;
    this.dirty = false;
    const cols = this.columns;
    for (const span of roof.spans) {
      let i = Math.max(span.first, this.first);
      const end = Math.min(span.last, this.last);
      while (i <= end) {
        const first = i;
        // 已扫净的屏底列恰在可视区外，不能把它误作新遮挡，让每一帧都重新收口。
        while (i <= end && cols[i] && (!roof.h[i] || scene.snowVisible(roof, roof.colX(i), cols[i].y))) i++;
        if (i > first) this.cut(roof, first, i - 1, particles, vx);
        i++;
      }
    }
  }

  cut(roof, first, last, particles, vx) {
    const cols = this.columns, step = SWEEP_SLOPE * CELL;
    // 收笔位置随指针推进。厚雪需要更长的缓坡，从两端往里抬高目标雪面，绝不加深。
    for (let i = first; i <= last; i++) {
      const col = cols[i];
      const end = Math.min(i - first, last - i) * CELL;
      const depth = Math.min(col.best, col.cap * smoothstep(end / SWEEP_TAPER));
      // 沉降时同时守住起笔雪深的下限和本笔剩余额度。
      col.target = Math.max(this.initial[i], roof.h[i] + col.taken) - depth;
      if (i > first) col.target = Math.max(col.target, cols[i - 1].target - step);
    }
    for (let i = last - 1; i >= first; i--) cols[i].target = Math.max(cols[i].target, cols[i + 1].target - step);
    let mass = 0;
    for (let i = first; i <= last; i++) {
      const col = cols[i], x = roof.colX(i);
      const amount = roof.h[i] - col.target;
      if (amount <= 0) continue;
      const sy = roof.surfaceY(x);
      const m = roof.scoop(x, x, 1, amount * CELL);
      col.taken += m / CELL;
      mass += m;
      if (mass > 1.6) {
        // 低抛的碎雪落地时散成雪粉，不回填刚扫开的区域。
        particles.clump(roof.x + x, sy - 2, vx, -105, mass * 0.25, 0, false);
        particles.powder(roof.x + x, sy - 2, vx * 0.7, -55, 65, 1, 0);
        mass = 0;
      }
    }
  }
}
