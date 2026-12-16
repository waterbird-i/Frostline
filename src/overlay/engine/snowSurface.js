import { CELL } from './roofs.js';

// 两翼与 Dock 顶各自连通。只比较 baseY 会误把左右两翼当成同一段。
export function snowSpan(g, x) {
  if (!g.dock) return [0, g.w];
  const { start, end } = g.dock;
  return x < start ? [0, start] : x < end ? [start, end] : [end, g.w];
}

// 原雪层渲染的表面起伏。只影响绘制，取雪量和沉降仍由原高度场计算。
export function crustHeight(raw, lump) {
  return raw > 0.01 ? raw + Math.min(raw, 22) * lump + Math.min(raw, 3) * lump * 2.4 : 0;
}

// 与雪层三角带使用相同的顶点和线性插值。Dock 两侧各自延伸到台阶，不跨层插值。
export function crustY(g, x) {
  const i = Math.max(0, Math.min(g.n - 1, Math.floor(x / CELL)));
  const j = Math.min(i + 1, g.n - 1);
  const base = g.baseY(x);
  const column = k => crustHeight(g.h[k], g.lumps[k]);
  if (g.drop[i] !== g.drop[j]) return base - column(g.baseY(g.colX(i)) === base ? i : j);
  const a = column(i);
  return base - a - (column(j) - a) * (x / CELL - i);
}
