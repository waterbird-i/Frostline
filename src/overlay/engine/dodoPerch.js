import { crustY } from './snowSurface.js';

// 全部使用覆盖层的局部 DIP。窗沿留出鞋尖，屏幕边缘还要容纳耳朵和天线。
const FOOT = 19, HALF = 30, HEIGHT = 64, GAP = 62;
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

// 只在真正松手时挑窗。允许按脸拖到标题栏上沿，也允许直接把脚放在雪面上。
export function findPerch(ledges, d, partner, point) {
  let best = null, distance = Infinity;
  for (const roof of ledges.list) {
    if (roof.id == null || d.x < roof.x - 8 || d.x > roof.x + roof.w + 8) continue;
    const { lo, hi } = limits(ledges, roof);
    if (hi < lo) continue;
    let x = clamp(d.x, lo, hi);
    const other = partner?.events?.perch;
    if (other?.roof === roof) {
      const center = clamp(roof.x + other.ratio * roof.w, lo, hi);
      if (Math.abs(x - center) < GAP) {
        const left = center - GAP, right = center + GAP;
        if (hi - lo < GAP) continue;
        if (left < lo && right > hi) x = x < center ? lo : hi;
        else x = left >= lo && (right > hi || x < center) ? left : right;
      }
    }
    const spot = seat(ledges, roof, x);
    if (!spot) continue;
    const dy = Math.min(Math.abs(d.y - roof.y), Math.abs(d.y - spot.y), Math.abs(point.y - roof.y) + 9);
    if (dy > 24 || dy >= distance) continue;
    distance = dy;
    best = { ledges, roof, partner, ratio: (x - roof.x) / roof.w, fromX: d.x, fromY: d.y, y: d.y, elapsed: 0 };
  }
  return best;
}

export function followPerch(p) {
  const { ledges, roof, partner, ratio } = p;
  // 最小化或换屏时，积雪会留在 parked 中，角色不能继续跟那份旧几何。
  if (ledges.roofs.get(roof.id) !== roof) return null;
  const { lo, hi } = limits(ledges, roof);
  if (hi < lo) return null;
  let x = clamp(roof.x + ratio * roof.w, lo, hi);
  const other = partner?.events?.perch;
  if (other?.roof === roof) {
    const center = clamp(roof.x + other.ratio * roof.w, lo, hi);
    if (Math.abs(x - center) < GAP) {
      if (hi - lo < GAP) {
        if (!partner.dark) return null;
      } else {
        // 两只都按原始比例计算，缩窄时对称让位，放宽后恢复，不依赖更新顺序。
        const left = clamp((x + center - GAP) / 2, lo, hi - GAP);
        x = ratio < other.ratio ? left : left + GAP;
      }
    }
  }
  return seat(ledges, roof, x);
}
