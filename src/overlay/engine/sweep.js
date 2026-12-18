import { CELL } from './roofs.js';

const SWEEP_RADIUS = 24, SWEEP_LOOKAHEAD = 15;
const SWEEP_MIN = 8, SWEEP_REPEAT_SEC = 3, SWEEP_TAPER = 30, SWEEP_BLEND = 30;
const SWEEP_SHARE = [0.6, 0.8, 1], SWEEP_SLOPE = [0.5, 1, Infinity];

function smoothstep(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

function stepLimit(a, b) {
  return SWEEP_SLOPE[Math.min(a.level, b.level)] * CELL;
}

function cutDepth(col, h, level, taper) {
  return Math.min(col.best[level], Math.max(SWEEP_MIN, h * SWEEP_SHARE[level]) * taper);
}

function blendedDepth(cols, i, h, first, last) {
  const col = cols[i], end = Math.min(i - first, last - i) * CELL;
  const taper = smoothstep(end / SWEEP_TAPER);
  const full = cutDepth(col, h, col.level, taper);
  if (!col.level) return full;
  // 交界处只收浅高等级一侧，初次扫过的雪柱仍受首笔额度保护。
  const radius = Math.floor(SWEEP_BLEND / CELL);
  let depth = full;
  for (let j = Math.max(first, i - radius); j <= Math.min(last, i + radius); j++) {
    if (cols[j].level >= col.level) continue;
    const low = cutDepth(col, h, cols[j].level, taper);
    const t = smoothstep(Math.abs(i - j) * CELL / SWEEP_BLEND);
    depth = Math.min(depth, low + (full - low) * t);
  }
  return depth;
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
  constructor(roof, history) {
    this.hits = history.get(roof) ?? [];
    if (this.hits.length > roof.n) this.hits.length = roof.n;
    history.set(roof, this.hits);
    this.initial = roof.h.slice();
    this.columns = [];
    this.first = roof.n;
    this.last = -1;
  }

  touch(roof, lx, y, frac, scene, time) {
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
        if (!h || !weight) continue;
        const hit = this.hits[i] ??= { lastSweep: -Infinity, streak: 0 };
        let col = this.columns[i];
        if (!col) {
          hit.streak = time - hit.lastSweep <= SWEEP_REPEAT_SEC + 1e-9
            ? Math.min(hit.streak + 1, SWEEP_SHARE.length) : 1;
          col = this.columns[i] = { level: hit.streak - 1, best: [0, 0, 0], taken: 0 };
        }
        hit.lastSweep = time;
        // 低等级的命中量留给交界处插值。相同速度下，连划可以取足本级额度。
        let changed = false;
        for (let level = 0; level <= col.level; level++) {
          const strength = h <= SWEEP_MIN ? 1 : Math.min(1, frac * (SWEEP_SHARE[level] / SWEEP_SHARE[0]));
          const depth = h * strength * weight;
          if (depth <= col.best[level]) continue;
          col.best[level] = depth;
          if (level === col.level) col.y = y;
          changed = true;
        }
        if (!changed) continue;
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
    const cols = this.columns;
    // 收笔位置随指针推进。厚雪需要更长的缓坡，从两端往里抬高目标雪面，绝不加深。
    for (let i = first; i <= last; i++) {
      const col = cols[i];
      const depth = blendedDepth(cols, i, this.initial[i], first, last);
      // 沉降时同时守住起笔雪深的下限和本笔剩余额度。
      col.target = Math.max(this.initial[i], roof.h[i] + col.taken) - depth;
      if (i > first) col.target = Math.max(col.target, cols[i - 1].target - stepLimit(col, cols[i - 1]));
    }
    for (let i = last - 1; i >= first; i--) {
      const col = cols[i], next = cols[i + 1];
      col.target = Math.max(col.target, next.target - stepLimit(col, next));
    }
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
