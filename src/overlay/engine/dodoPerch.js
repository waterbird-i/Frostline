import { crustY } from './snowSurface.js';

// 全部使用覆盖层的局部 DIP。窗沿留出鞋尖，屏幕边缘还要容纳耳朵和天线。
const FOOT = 19, HALF = 30, HEIGHT = 64;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));

function limits(ledges, roof) {
  const { ground: g, clip } = ledges;
  const margin = Math.max(FOOT, roof.radius);
  const lo = Math.max(roof.x + margin, g.x + HALF, (clip?.x0 ?? 0) + HALF);
  const hi = Math.min(roof.x + roof.w - margin, g.x + g.w - HALF, (clip?.x1 ?? Infinity) - HALF);
  return { lo, hi };
}

function seat(ledges, roof, x) {
  const { ground: g, clip, windows } = ledges;
  const y = crustY(roof, x - roof.x);
  if (y - HEIGHT < Math.max(ledges.workTop, clip?.y0 ?? 0) ||
      roof.y >= (clip?.y1 ?? g.y) || y >= crustY(g, x - g.x)) return null;
  // 整个身体和支撑边都必须露出，避免在前景窗口上留下不可见的命中区。
  const dock = clip?.dock;
  if (dock && dock.x0 < x + HALF && dock.x1 > x - HALF &&
      dock.y0 <= roof.y && dock.y1 > y - HEIGHT) return null;
  for (const w of windows) {
    if (w.z >= roof.z) break;
    if (w.x < x + HALF && w.x + w.w > x - HALF && w.y <= roof.y && w.y + w.h > y - HEIGHT) return null;
  }
  return { x, y };
}

// 贴边松手时，允许按脸拖到标题栏上沿，也允许直接把脚放在雪面上。
export function findPerch(ledges, d, point) {
  let best = null, distance = Infinity;
  for (const roof of ledges.list) {
    if (roof.id == null) continue;
    const { lo, hi } = limits(ledges, roof);
    const x = d.x;
    if (x < lo || x > hi) continue;
    const spot = seat(ledges, roof, x);
    if (!spot) continue;
    const dy = Math.min(Math.abs(d.y - roof.y), Math.abs(d.y - spot.y), Math.abs(point.y - roof.y) + 9);
    if (dy > 24 || dy >= distance) continue;
    distance = dy;
    best = { ledges, roof, ratio: (x - roof.x) / roof.w, fromX: d.x, fromY: d.y, y: d.y, elapsed: 0 };
  }
  return best;
}

// 只查本帧脚底穿过的雪面。列表按前后遮挡排序，落脚则取途中最先遇到的高度。
export function crossedPerch(ledges, y0, y1, xAt) {
  if (y1 <= y0) return null;
  let first = null;
  const x0 = xAt(y0), x1 = xAt(y1);
  for (const roof of ledges.list) {
    if (roof.id == null || roof.y <= y0) continue;
    const { lo, hi } = limits(ledges, roof);
    if (hi < lo || Math.max(x0, x1) < lo || Math.min(x0, x1) > hi) continue;
    const surface = y => crustY(roof, clamp(xAt(y), lo, hi) - roof.x);
    if (surface(y0) <= y0 || surface(y1) > y1) continue;
    let y = surface(y1);
    // 仅 Dock 边缘等需要横移的轨迹求交，低帧率时也不能用帧末横坐标代替落脚点。
    if (x0 !== x1) {
      let a = y0, b = y1;
      while (b - a > 0.0001) {
        const mid = (a + b) / 2;
        if (mid < surface(mid)) a = mid;
        else b = mid;
      }
      y = b;
    }
    const x = xAt(y);
    if (x < lo || x > hi) continue;
    const spot = seat(ledges, roof, x);
    if (!spot || (first && spot.y >= first.y)) continue;
    first = { ledges, roof, ratio: (x - roof.x) / roof.w, x, y: spot.y };
  }
  return first;
}

export function followPerch(p) {
  const { ledges, roof, ratio } = p;
  // 最小化或换屏时，积雪会留在 parked 中，角色不能继续跟那份旧几何。
  if (ledges.roofs.get(roof.id) !== roof) return null;
  const { lo, hi } = limits(ledges, roof);
  if (hi < lo) return null;
  const x = clamp(roof.x + ratio * roof.w, lo, hi);
  return seat(ledges, roof, x);
}
