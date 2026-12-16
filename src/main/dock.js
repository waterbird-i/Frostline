'use strict';

// AppKit 命中区域与屏幕都以点计。沿候选边的中线找实体，再二分求左右端点与厚度。
// 底边可能只是自动隐藏的唤起热区，向内取样以排除这条细线。
function measureDock({ bounds: b, workArea: a }, contains) {
  const bottom = b.y + b.height, right = b.x + b.width;
  const edges = [
    ['bottom', bottom - a.y - a.height],
    ['left', a.x - b.x],
    ['right', right - a.x - a.width],
  ];
  for (const [edge, inset] of edges) {
    const horizontal = edge === 'bottom';
    const span = horizontal ? b.width : b.height;
    const depth = horizontal ? b.height : b.width;
    const hit = horizontal ? (u, v) => contains(b.x + u, bottom - v)
      : (u, v) => contains(edge === 'left' ? b.x + v : right - v, b.y + u);
    const mid = span / 2;
    let probe = Math.max(4, inset / 2);
    if (!hit(mid, probe)) {
      if (probe === 4 || !hit(mid, 4)) continue;
      probe = 4;
    }
    // 使用同一组整点边界供窗口命中和渲染使用，不以 Retina 像素重复换算。
    const boundary = (inside, outside, test) => {
      while (Math.abs(outside - inside) > 0.5) {
        const m = (inside + outside) / 2;
        if (test(m)) inside = m;
        else outside = m;
      }
      return Math.round((inside + outside) / 2);
    };
    const size = boundary(probe, depth, d => hit(mid, d));
    if (size >= depth || !hit(mid, size / 2)) continue;
    const start = boundary(mid, 0, u => hit(u, size / 2));
    const end = boundary(mid, span, u => hit(u, size / 2));
    if (end <= start) continue;
    if (horizontal) return { edge, x: b.x + start, y: bottom - size, width: end - start, height: size };
    return { edge, x: edge === 'left' ? b.x : right - size, y: b.y + start, width: size, height: end - start };
  }
  return null;
}

module.exports = { measureDock };
