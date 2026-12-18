import { CELL } from './roofs.js';

const DEAD = 18, SWEEP = 380, EXIT_SWEEP = 310;
const STRIDE = CELL;
const SKIM_DEPTH = 6, BRUSH_RADIUS = 15;
const START = 22;
const WINDOW = 0.1, MAX_SAMPLES = 32;
const IDLE = 1 / DEAD;
// 给一次合并回报留出时间余量，速度与距离仍按每次采样的实际 dt 计算。
const GAP = 1 / 60;

// 用整段路程与实耗时间做线性拟合。鼠标未更新的帧也消耗时间，但不贡献路程。
// 压低首尾单次取整和合并回报对速度的影响，记录与临界速度的最大相对偏移。
function measure(trail, first) {
  let time = 0, distance = 0, t = 0, d = 0, tt = 0, td = 0, lo = 0, hi = 0;
  for (let i = first; i < trail.length; i++) {
    time += trail[i].dt;
    distance += trail[i].length;
    t += time; d += distance;
    tt += time * time; td += time * distance;
    const delta = distance - SWEEP * time;
    lo = Math.min(lo, delta); hi = Math.max(hi, delta);
  }
  const n = trail.length - first + 1;
  const speed = time ? (n * td - t * d) / (n * tt - t * t) : 0;
  return { time, distance, speed, spread: hi - lo };
}

// 只有单个步长的偏差显著超过其他步长时才降低其权重。原始路径仍完整保留。
function robustSpeed(trail, m) {
  let first = 0, second = 0, outlier = null;
  for (let i = 1; i < trail.length; i++) {
    const step = trail[i], error = Math.abs(step.length - m.speed * step.dt);
    if (error > first) { second = first; first = error; outlier = step; }
    else second = Math.max(second, error);
  }
  if (first - second <= 2 || trail.length < 5) return m.speed;
  return (m.speed + (m.distance - outlier.length) / (m.time - outlier.dt)) / 2;
}

// 用本步之前 40 毫秒的有符号平滑速度判方向，避免单次取整盖过慢速横移。
// 从最近一次明确横移起，纵向总偏移也只能有 1 DIP，折返和持续竖划会中断。
function followsRoll(run, prev, cur) {
  return run && (cur.x - prev.x) * run.dir >= 0 && Math.abs(cur.y - prev.y) <= 1 &&
    Math.abs(cur.y - run.level) <= 1 && prev.vx * run.dir >= Math.max(DEAD, 1.6 * Math.abs(prev.vy));
}

export class Stroke {
  constructor() { this.reset(); }

  reset() {
    this.cursor = null;
    this.trail = [];
    this.sweeping = false;
    this.starting = true;
    this.base = this.excess = this.evidenceTime = 0;
    this.idle = 0;
    this.stop();
  }

  stop() {
    this.run = null;
    this.brush = null;
    this.carry = 0;
  }

  sample(pos, dt, scene, particles) {
    if (!pos || !(dt > 0) || dt > 0.25 || !scene.inside(pos.x, pos.y)) {
      this.reset();
      return null;
    }
    const prev = this.cursor;
    const cur = this.cursor = { x: pos.x, y: pos.y, vx: 0, vy: 0 };
    if (!prev) return cur;
    const dx = cur.x - prev.x, dy = cur.y - prev.y;
    const a = 1 - Math.exp(-dt / 0.04);
    cur.vx = prev.vx + (dx / dt - prev.vx) * a;
    cur.vy = prev.vy + (dy / dt - prev.vy) * a;
    if (scene.drag) {
      this.reset();
      return cur;
    }
    // 同一条可见雪面上，偶发的零横移微抖只计时，不清空行程或重复取雪。
    const wobble = !dx && dy && followsRoll(this.run, prev, cur) &&
      scene.present(this.run) && scene.onSnow(this.run.roof, cur.x - this.run.roof.x, cur.y);
    const length = wobble ? 0 : Math.hypot(dx, dy);
    const trail = this.trail;
    // 重复坐标后的第一步可能合并了多帧位移，起步保护也要计入等待时间。
    const elapsed = this.idle + dt;
    if (!length) {
      if (!trail.length && this.starting) return cur;
      this.idle += dt;
      if (this.starting && trail.length > 1 && trail.at(-1).length) {
        const m = measure(trail, 1);
        // 短快划在下一帧也能反馈。单次重复坐标不会让已确认的笔划重新起步。
        if (m.time >= 0.05 && m.distance >= START && m.speed >= SWEEP && m.spread <= 1 + 1e-7) {
          this.commit(true, m.speed, scene, particles);
        }
      }
      if (this.idle >= IDLE) {
        if (this.starting) {
          while (trail.length && !trail.at(-1).length) trail.pop();
          const m = measure(trail, trail.length > 1 ? 1 : 0);
          // 已在慢滚时，末尾一个合并回报还不能证明用户改成了快扫。
          const fast = m.speed >= SWEEP && (!this.run || m.distance >= START);
          this.commit(fast, m.speed, scene, particles);
        }
        this.reset();
        this.cursor = cur;
        return cur;
      }
    } else this.idle = 0;

    // 慢滚突然提速时，先留住加速段，避免把它的开头扣给原来的球。
    if (!this.starting && !this.sweeping && this.base < SWEEP / 2 &&
        length + 1 >= SWEEP * elapsed && length > this.base * elapsed + 1) {
      trail.length = 0;
      this.starting = true;
    }
    trail.push({ prev, cur, dt, length });
    if (this.starting) {
      if (!length && trail.length < MAX_SAMPLES) return cur;
      const first = trail[0];
      // 第一次非零位移可能只占一帧的一小部分。明确的大步快扫立即响应。
      const m = measure(trail, 1);
      if (m.distance + first.length - 1 > SWEEP * (m.time + first.dt + GAP)) {
        this.commit(true, (m.distance + first.length) / (m.time + first.dt), scene, particles);
      } else if (m.distance + 1 < SWEEP * (m.time - GAP)) {
        this.commit(false, m.speed, scene, particles);
      } else if (trail.length >= MAX_SAMPLES ||
        (m.time >= WINDOW - 1e-8 && (trail.length >= 4 || m.time >= 0.15))) {
        const near = Math.abs(m.speed - SWEEP) * m.time <= 1;
        const noisy = m.spread > 3 && m.spread > Math.abs(m.distance - SWEEP * m.time) + 1;
        if ((near || noisy) && m.time < 0.15 && trail.length < MAX_SAMPLES) return cur;
        const speed = robustSpeed(trail, m);
        const fast = speed * m.time + 0.5 >= SWEEP * m.time || m.spread < 1 - 1e-7;
        this.commit(fast, speed, scene, particles);
      }
    } else {
      // 已确认的动作按累计超出滞回边界的路程切换。重复帧与下一次合并位移相抵，
      // 单个回报的误差不足以改变模式，真正持续加减速才会越过这段余量。
      // 起步贴近分界时，额外滞回最多取一个测量窗两端各 1 DIP 的误差。
      const margin = Math.min(2 / WINDOW, Math.max(0, this.base - EXIT_SWEEP));
      const threshold = this.sweeping ? EXIT_SWEEP : SWEEP + margin;
      const difference = length - threshold * dt;
      this.excess = Math.max(0, this.excess + (this.sweeping ? -difference : difference));
      this.evidenceTime = this.excess ? this.evidenceTime + dt : 0;
      if (length) {
        const change = this.excess > 1 + threshold * GAP;
        // 减速证据 = 退出速度 × 实耗时间 − 实际路程。用整段均速建立慢滚基准，
        // 否则重复帧后的合并回报会把下一次加速的门槛抬高。
        const estimate = this.sweeping && change ? EXIT_SWEEP - this.excess / this.evidenceTime : this.base;
        this.commit(change ? !this.sweeping : this.sweeping, estimate, scene, particles);
      } else trail.length = 0;
    }
    return cur;
  }

  commit(fast, speed, scene, particles) {
    const trail = this.trail;
    const changed = fast !== this.sweeping;
    if (changed) this.stop();
    // 起步时补齐暂存路径，稳态时只有新的一段。零位移只计时，不扣雪。
    for (const step of trail) if (step.length) this.paint(step, fast, scene, particles);
    trail.length = 0;
    if (this.starting || changed) {
      this.base = fast ? 0 : speed;
      this.excess = this.evidenceTime = 0;
    }
    this.sweeping = fast;
    this.starting = false;
  }

  skim(roof, lx, y, scene) {
    this.brush ??= new Map();
    let columns = this.brush.get(roof);
    if (!columns) this.brush.set(roof, columns = new Map());
    const span = roof.spanAt(lx);
    const first = Math.max(span.first, Math.ceil((lx - BRUSH_RADIUS) / CELL));
    const last = Math.min(span.last, Math.floor((lx + BRUSH_RADIUS) / CELL));
    let mass = 0;
    for (let i = first; i <= last; i++) {
      const x = roof.colX(i);
      const t = Math.min(1, (BRUSH_RADIUS - Math.abs(x - lx)) / (BRUSH_RADIUS - CELL));
      const depth = SKIM_DEPTH * t * t * (3 - 2 * t);
      const column = columns.get(i);
      if (depth <= (column?.depth ?? 0) || !scene.snowVisible(roof, x, y)) continue;
      // 一笔只取笔刷覆盖最深的那一层。沉降或折返不会刷新已取过的额度。
      const start = column?.start ?? roof.h[i];
      const cut = Math.min(depth - (column?.depth ?? 0), roof.h[i] - start + depth);
      if (cut > 0) mass += roof.scoop(x, x, 1, cut * CELL);
      columns.set(i, { start, depth });
    }
    return mass;
  }

  paint({ prev, cur, length }, fast, scene, particles) {
    const dx = cur.x - prev.x, dy = cur.y - prev.y;
    const speed = Math.hypot(cur.vx, cur.vy);
    const horizontal = Math.abs(dx) >= 1.6 * Math.abs(dy);
    if (!fast && (speed < DEAD || !dx || (!horizontal && !followsRoll(this.run, prev, cur)))) {
      this.stop();
      return;
    }
    const dir = Math.sign(dx);
    if (this.run && this.run.dir !== dir) this.stop();
    const span = fast ? length : Math.abs(dx);
    // 对极长的指针跳变限制采样总数，正常移动每个雪柱取样一次。
    const stride = Math.max(STRIDE, span / 2048);
    const roofs = [scene.ledges.ground, ...scene.ledges.list];
    for (let d = stride - this.carry; d <= span + 1e-7; d += stride) {
      const x = prev.x + dx * d / span, y = prev.y + dy * d / span;
      const roof = roofs.find(r => scene.onSnow(r, x - r.x, y, fast));
      if (!roof) { this.run = null; continue; }
      const lx = x - roof.x;
      if (fast) {
        const sy = roof.surfaceY(lx);
        const m = this.skim(roof, lx, y, scene);
        if (m > 0.3) {
          // 大部分化为不回填的雪粉，小团沿手势低抛，避免整笔雪都堆到末端。
          const vx = Math.max(-165, Math.min(165, cur.vx * 0.2));
          particles.clump(x, sy - 2, vx, -105, m * 0.25, 0);
          particles.powder(x, sy - 2, vx * 0.7, -55, 65, 1, 0);
        }
        continue;
      }
      if (this.run?.roof !== roof) this.run = { roof, dir, level: cur.y, distance: 0, stack: null };
      const run = this.run;
      run.distance += stride;
      // 踢回后，同一笔余下的采样不能重新捞起飞行中的球或另造一颗。
      if (run.stack?.fall?.kick) run.sent = true;
      if (!run.sent && run.distance >= START) run.stack = scene.roll(roof, lx, dir, run.stack, y);
    }
    if (this.run && horizontal) this.run.level = cur.y;
    this.carry = (span + this.carry + 1e-7) % stride;
  }
}
