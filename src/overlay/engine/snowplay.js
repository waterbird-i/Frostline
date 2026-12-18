import { CELL } from './roofs.js';
import { snowSpan } from './snowSurface.js';

const MAX_BALLS = 24;
const MAX_RADIUS = 32;
const MAX_MASS = Math.PI * MAX_RADIUS ** 2;
// 原来的取雪范围会让相邻三步各取一列的 38%。合成一次，避免预扣前面的雪。
const PICKUP = 1 - (1 - 0.38) ** 3;
const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
const radius = mass => Math.sqrt(mass / Math.PI);

// 两层堆保留给玩家继续拼装。正在滚动、下落或被踢飞的单球还没落定。
function plowTarget(s, roof, span) {
  return s.roof === roof && (!span || roof.spanAt(s.lx) === span) &&
    (s.balls.length === 3 || (s.balls.length === 1 && !s.fall && s.rollFrom == null));
}

function circleMeetsSweep(x, y, r, blade) {
  // 铲刃近似为窄矩形。首尾两次边界之间扫过的区域，圆角处也要检验真实距离。
  const dx = x - clamp(x, blade.left, blade.right);
  const dy = y - clamp(y, blade.top, blade.bottom);
  // 相切时，屏幕坐标相减的舍入误差可能略大于半径。
  return dx * dx + dy * dy <= r * r + 1e-9;
}

export class SnowPlay {
  constructor(ledges) {
    this.ledges = ledges;
    this.stacks = [];
    this.serial = 0;
    this.cover = [];
    this.drag = null;
    this.hover = null;
    this.width = this.height = 0;
  }

  clear() {
    this.stacks.length = this.cover.length = 0;
    this.drag = this.hover = null;
  }

  inside(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height && !this.ledges.occluded(x, y, -1);
  }

  snowVisible(roof, lx, y) {
    const x = roof.x + lx, sy = roof.surfaceY(lx);
    return this.inside(x, sy) && !this.ledges.occluded(x, sy, roof.z) && !this.ledges.occluded(x, y, roof.z);
  }

  onSnow(roof, lx, y, fast = false) {
    const base = roof.snowY(lx, 0);
    return lx >= 0 && lx <= roof.w && base - roof.surfaceY(lx) > 0.15 &&
      y >= roof.surfaceY(lx) - (fast ? 6 : 3) && y <= base + (fast ? 3 : 0) &&
      this.snowVisible(roof, lx, y);
  }

  // 重新拾起已有球时也要检查中间的雪柱，不能隔着空隙或遮挡把旧球拉过来。
  connected(roof, from, to, y) {
    const end = Math.max(from, to);
    for (let x = Math.ceil(Math.min(from, to) / CELL) * CELL; x < end; x += CELL) {
      if (!this.onSnow(roof, x, y)) return false;
    }
    return true;
  }

  present(s) {
    return s.roof === this.ledges.ground || this.ledges.roofs.get(s.roof.id) === s.roof;
  }

  hasPlowTarget(roof, span) {
    return this.stacks.some(s => plowTarget(s, roof, span));
  }

  roll(roof, lx, dir, stack, y) {
    const span = roof.spanAt(lx);
    if (this.drag || span.plow?.active) return null;
    if (!stack || stack.roof !== roof || stack.balls.length !== 1 || stack.fall || !this.stacks.includes(stack)) {
      stack = this.stacks.find(s => s.roof === roof && !s.fall && s.balls.length === 1 &&
        Math.abs(s.lx - lx) <= s.balls[0].r + 5 && this.visible(s, s.balls[0]) && this.connected(roof, s.lx, lx, y));
    }
    if (stack && roof.spanAt(stack.lx) !== span) return null;
    if (!stack && this.stacks.reduce((n, s) => n + s.balls.length, 0) >= MAX_BALLS) {
      // 已关闭或停放的窗口不能长期占满额度。正常切换空间仍保留其上的雪球。
      const parked = this.stacks.findIndex(s => !this.present(s));
      if (parked < 0) return null;
      this.stacks.splice(parked, 1);
    }
    const r = stack?.balls[0].r || 0;
    const edge = Math.max(roof.radius, r, 5);
    if (lx < edge || lx > roof.w - edge || !this.inside(roof.x + lx, roof.surfaceY(lx) - r)) return null;
    if (this.stacks.some(s => s !== stack && s.roof === roof && Math.abs(s.lx - lx) < r + s.balls[0].r + 3)) return stack;
    const mass = stack?.balls[0].mass || 0;
    // 只取上一采样点所在的一列，左右镜像。取雪深度最多到指针下一格，
    // 防止深槽在 relax 时拉低前方雪面，让同一笔误判为离雪。
    const col = Math.round(lx / CELL) - dir;
    if (col < span.first || col > span.last) return null;
    const u = roof.colX(col);
    const reserve = Math.max(0, roof.snowY(u, 0) - y - CELL);
    const limit = Math.min(MAX_MASS - mass, (roof.h[col] - reserve) * CELL);
    const take = r < MAX_RADIUS && limit > 0 && this.snowVisible(roof, u, y)
      ? roof.scoop(u, u, PICKUP, limit) : 0;
    if (!stack) {
      if (take <= 0) return null;
      stack = { roof, lx, balls: [{ id: ++this.serial, angle: 0 }] };
      this.stacks.push(stack);
    }
    const b = stack.balls[0];
    b.mass = mass + take;
    // 高度场按 Float32 写回，余量低于写入精度时不再反复取雪。
    b.r = Math.fround(b.mass) >= Math.fround(MAX_MASS) ? MAX_RADIUS : radius(b.mass);
    const travel = lx - stack.lx;
    if (Math.sign(travel) === dir) {
      stack.rollFrom ??= stack.lx;
      b.angle += travel / Math.max(1, (r + b.r) * 0.5);
      stack.lx = lx;
    }
    this.place(stack);
    return stack;
  }

  // 位置用窗沿内的横坐标保存，滚动、落地、窗口移动和命中共用同一几何。
  place(s) {
    const { roof, balls } = s;
    const edge = Math.min(roof.w / 2, Math.max(roof.radius, balls[0].r));
    s.lx = clamp(s.lx, edge, roof.w - edge);
    const x = roof.x + s.lx;
    let foot = roof.surfaceY(s.lx);
    // 铲子推来的雪堆不能把雪人顶到铲刃上方。
    const base = roof.snowY(s.lx, 0);
    if (roof.spanAt(s.lx).plow?.active && s.depth != null) foot = Math.max(foot, base - s.depth);
    s.depth = base - foot;
    if (s.fall) foot = s.fall.y + balls[0].r * (s.fall.kick ? 0.93 : 1);
    s.foot = foot;
    for (const b of balls) {
      b.x = x;
      b.y = foot - b.r * 0.93;
      foot = b.y - b.r * 0.82;
    }
  }

  visible(s, b) {
    return this.present(s) && this.inside(b.x, b.y) && !this.ledges.occluded(b.x, b.y, s.roof.z);
  }

  // 雪人、铲车和小鸟都不能借用身后雪球的命中范围。
  blockers(dodo, plows, partner) {
    this.cover.length = 0;
    if (!this.stacks.length) return;
    for (const d of [dodo, partner]) if (d?.visible) this.cover.push({ x: d.x, y: d.y - 31, w: 34, h: 35 });
    for (const p of plows) {
      if (!p.active || p.done) continue;
      const center = p.world(32, 18, {});
      const scale = p.s * p.pop;
      this.cover.push({ ...center, w: 33 * scale, h: 19 * scale });
    }
    for (const s of this.stacks) if (s.balls.length === 3 && this.present(s)) {
      const [base, , head] = s.balls;
      this.cover.push({ x: base.x, y: (s.foot + head.y) / 2, w: base.r * 1.6, h: (s.foot - head.y) / 2 + head.r * 2 });
    }
  }

  // 命中区完全内接于可见球体。窗口遮住其中任何部分就放弃命中。
  target(cursor) {
    this.hover = null;
    if (!cursor || this.drag) return null;
    for (const s of this.stacks) {
      if (s.fall || s.balls.length === 3) continue;
      for (const b of s.balls) {
        const half = Math.min(19, Math.floor(b.r * Math.SQRT1_2 - 0.5));
        if (half < 3 || Math.abs(b.x - cursor.x) > half || Math.abs(b.y - cursor.y) > half || !this.visible(s, b)) continue;
        const x = Math.round(b.x), y = Math.round(b.y);
        if (this.cover.some(o => Math.abs(x - o.x) < half + o.w && Math.abs(y - o.y) < half + o.h)) continue;
        if (!this.inside(x - half, y - half) || !this.inside(x + half, y + half)) continue;
        const dock = this.ledges.clip?.dock;
        if (dock && x - half < dock.x1 && x + half > dock.x0 && y - half < dock.y1 && y + half > dock.y0) continue;
        if (this.ledges.windows.some(w => w.z < s.roof.z && w.x < x + half && w.x + w.w > x - half &&
          w.y < y + half && w.y + w.h > y - half)) continue;
        this.hover = b;
        return { id: b.id, x, y, half };
      }
    }
    return null;
  }

  begin(id, point) {
    if (this.drag || this.target(point)?.id !== id) return false;
    const ball = this.hover;
    this.hover = null;
    const source = this.stacks.find(s => s.balls.includes(ball));
    const index = source.balls.indexOf(ball);
    this.drag = { ball, source, index, dx: ball.x - point.x, dy: ball.y - point.y, start: point, moved: false };
    source.balls.splice(index, 1);
    if (!source.balls.length) this.stacks.splice(this.stacks.indexOf(source), 1);
    else this.place(source);
    return true;
  }

  move(point) {
    const d = this.drag;
    if (!d) return;
    if (!point || !this.inside(point.x, point.y) || !this.present(d.source)) return this.cancel();
    const b = d.ball;
    b.x = point.x + d.dx;
    b.y = point.y + d.dy;
    d.moved ||= Math.hypot(point.x - d.start.x, point.y - d.start.y) >= 4;
    d.snap = null;
    let best = Infinity;
    for (const s of this.stacks) {
      if (s.fall || s.balls.length >= 3) continue;
      const top = s.balls.at(-1);
      const x = top.x, y = top.y - top.r * 0.82 - b.r * 0.93;
      if (!this.visible(s, top) || !this.inside(x, y) || this.ledges.occluded(x, y, s.roof.z)) continue;
      const distance = Math.hypot(b.x - x, b.y - y);
      if (b.y <= top.y + 2 && distance <= Math.max(18, top.r + b.r) && distance < best) {
        d.snap = { s, x, y };
        best = distance;
      }
    }
  }

  cancel() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (!this.stacks.includes(d.source)) this.stacks.push(d.source);
    d.source.balls.splice(d.index, 0, d.ball);
    this.place(d.source);
  }

  release(point, particles) {
    this.move(point);
    const d = this.drag;
    if (!d?.moved) return this.cancel();
    const ball = d.ball;
    if (d.snap) {
      const { s } = d.snap;
      this.drag = null;
      s.balls.push(ball);
      if (s.balls.length === 3) {
        // 压实成上小下大的三段，保持三个截面的总面积。
        const base = radius(s.balls.reduce((a, b) => a + b.mass, 0) / (1 + 0.78 ** 2 + 0.62 ** 2));
        s.balls.forEach((b, i) => { b.r = base * [1, 0.78, 0.62][i]; });
        s.age = 0;
        particles.powder(ball.x, ball.y, 0, -34, 68, 12, s.roof.depth, 1.5);
      }
      this.place(s);
      return s.balls.length === 3 ? s : null;
    }
    // 松手只会落到下方第一个可见平面，不会隔空合成。
    if (!this.inside(ball.x, ball.y)) return this.cancel();
    this.drag = null;
    this.stacks.push({ roof: this.ledges.ground, lx: ball.x - this.ledges.ground.x, balls: [ball], fall: { y: ball.y, vy: 0 } });
  }

  // 鞋尖命中后继续使用同一颗球，飞行中不参与命中、取雪或合成。
  kick(s, lx, vx) {
    if (this.drag || !this.stacks.includes(s) || s.fall || s.balls.length !== 1) return false;
    const b = s.balls[0];
    b.angle += (lx - s.lx) / b.r;
    s.lx = lx;
    this.place(s);
    s.fall = { kick: true, y: b.y, vy: -235, vx, rebounds: 0 };
    return true;
  }

  bounce(s, dt, particles) {
    const { roof, fall: f, balls: [b] } = s;
    const [left, right] = snowSpan(roof, s.lx);
    let lo = left + b.r, hi = right - b.r;
    // 新的 Dock 边界或另一堆雪挡住去路时只收掉横向速度，仍然落回脚下。
    for (const other of this.stacks) {
      if (other === s || other.roof !== roof || other.fall) continue;
      const gap = other.balls[0].r + b.r + 1;
      if (other.lx > s.lx) hi = Math.min(hi, other.lx - gap);
      else lo = Math.max(lo, other.lx + gap);
    }
    const next = s.lx + f.vx * dt;
    const x = clamp(next, Math.min(lo, s.lx), Math.max(hi, s.lx));
    b.angle += (x - s.lx) / b.r;
    s.lx = x;
    if (x !== next) f.vx = 0;
    f.y += (f.vy + 380 * dt) * dt;
    f.vy += 760 * dt;
    const floor = roof.surfaceY(x) - b.r * 0.93;
    if (f.y < floor) return;
    f.y = floor;
    if (f.vy < 0) return;
    particles?.powder(roof.x + x, floor + b.r, 0, -30, 48, 6, roof.depth, 1);
    if (f.rebounds++ >= 2 || f.vy < 70) s.fall = null;
    else {
      f.vy *= -0.43;
      f.vx *= 0.72;
    }
  }

  step(dt, particles) {
    for (let i = this.stacks.length - 1; i >= 0; i--) {
      const s = this.stacks[i];
      if (!this.present(s)) {
        if (this.ledges.parked.get(s.roof.id) !== s.roof) this.stacks.splice(i, 1);
        continue;
      }
      // 记录本帧实际滚过的整段距离，合并多列采样，排除窗口平移和松手下落。
      s.dx = s.rollFrom == null ? 0 : s.lx - s.rollFrom;
      s.rollFrom = null;
      if (s.fall?.kick) this.bounce(s, dt, particles);
      else if (s.fall) {
        const b = s.balls[0], f = s.fall;
        // 松手时球底可能已经碰到雪面，第一步从球心检查，避免直接穿过窗沿。
        const old = f.y + (f.vy === 0 ? 0 : b.r);
        f.vy += dt * 1250;
        f.y += dt * f.vy;
        const hit = this.ledges.hit(b.x, old, f.y + b.r);
        if (hit || f.y >= this.ledges.ground.y) {
          s.roof = hit?.roof || this.ledges.ground;
          s.lx = b.x - s.roof.x;
          s.fall = null;
        }
      }
      if (s.age != null) s.age += dt;
      this.place(s);
    }
  }

  collide(roof, blade, particles) {
    if (!blade) return;
    for (let i = this.stacks.length - 1; i >= 0; i--) {
      const s = this.stacks[i];
      if (!plowTarget(s, roof, blade.span) || !this.present(s)) continue;
      this.place(s);
      if (!s.balls.some(b => circleMeetsSweep(b.x, b.y, b.r, blade))) continue;
      this.stacks.splice(i, 1);
      if (s.balls.includes(this.hover)) this.hover = null;
      if (this.drag?.snap?.s === s) this.drag.snap = null;
      // 拆开两层堆后底球可能被铲掉，取消拖动时只归还手里这一颗。
      if (this.drag?.source === s) this.drag.source = { roof, lx: s.lx, balls: [] };
      for (const b of s.balls) {
        particles.powder(b.x, b.y, blade.dir * 75, -88, 215, 36, roof.depth, 2.4);
        for (let k = 0; k < 9; k++) {
          const a = k * 2.4, v = 55 + Math.random() * 155;
          particles.clump(b.x + Math.cos(a) * b.r * 0.6, b.y + Math.sin(a) * b.r * 0.6,
            blade.dir * 85 + Math.cos(a) * v, -130 + Math.sin(a) * v, Math.min(24, b.mass / 9), roof.depth);
        }
      }
    }
  }
}
