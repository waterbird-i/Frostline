import { INK_SCALE } from './dodoMotion.js';
import { crustY } from './snowSurface.js';
import { crossedPerch, findPerch, followPerch } from './dodoPerch.js';

// 黑白伙伴各占一个固定编号，共用雪球已有的局部命中窗口。
export const DODO_HIT = Number.MAX_SAFE_INTEGER;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
const FALL_GRAVITY = 1850;

// 图鉴原作以自己的帧时长播放。每张图只解码一次，透明边缘加白描边，便于在深色桌面辨认。
async function decode(name, baseline) {
  const url = new URL('../../../assets/dodo/' + name + '.gif', import.meta.url);
  const data = await (await fetch(url)).arrayBuffer();
  const decoder = new ImageDecoder({ data, type: 'image/gif' });
  const frames = [];
  let duration = 0;
  try {
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack.frameCount;
    for (let index = 0; index < count; index++) {
      const { image } = await decoder.decode({ frameIndex: index });
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 204;
        const g = canvas.getContext('2d');
        // 原图鉴的星球推近时曾填满方形画页。透明桌面上保留圆形取景，避免闪出蓝色方块。
        if (name === 'appear' && index >= 4 && index <= 7) {
          g.beginPath();
          g.arc(102, 102, 97, 0, Math.PI * 2);
          g.clip();
        }
        for (const [x, y] of [[2, 0], [0, 2], [4, 2], [2, 4]]) g.drawImage(image, x, y);
        g.globalCompositeOperation = 'source-in';
        g.fillStyle = '#fff';
        g.fillRect(0, 0, 204, 204);
        g.globalCompositeOperation = 'source-over';
        g.drawImage(image, 2, 2);
        duration += image.duration / 1e6;
        // 探头阶段洞口比鞋底更低，在洞口消失时平滑回到站姿基线。
        const extra = name === 'appear' ? 16 * clamp((28 - index) / 3, 0, 1) : 0;
        frames.push({ canvas, until: duration, baseline: baseline + 2 + extra });
      } finally { image.close(); }
    }
  } finally { decoder.close(); }
  return [name, { frames, duration }];
}

export async function originalClips() {
  // 站立姿势鞋底与雪面对齐，登场、着陆、退场帧自带落影。
  const bases = { idle: 184, appear: 184, drag: 190, fall: 184, exit: 184 };
  return Object.fromEntries(await Promise.all(Object.entries(bases).map(([name, base]) => decode(name, base))));
}

export function safeFootX(g, x) {
  const margin = 34;
  if (g.dock) {
    const { start, end } = g.dock;
    if (x < start && start >= 2 * margin) x = Math.min(x, start - margin);
    else if (x >= end && g.w - end >= 2 * margin) x = Math.max(x, end + margin);
    else if (end - start >= 2 * margin) x = clamp(x, start + margin, end - margin);
  }
  const c = g.clip, dock = c?.dock;
  let lo = Math.max(0, (c?.x0 ?? g.x) - g.x);
  let hi = Math.min(g.w, (c?.x1 ?? g.x + g.w) - g.x);
  if (dock?.edge === 'left') lo = Math.max(lo, dock.x1 - g.x);
  if (dock?.edge === 'right') hi = Math.min(hi, dock.x0 - g.x);
  return clamp(x, lo + margin, hi - margin);
}

// 两扇窗同时消失时，第二只还要避开第一只正在飞往的落点。
function landingX(d, partner) {
  const g = d.ground;
  const x = safeFootX(g, d.lx);
  if (!partner?.visible || partner.events?.grab || partner.events?.perch) return x;
  const other = partner.events?.air?.to ?? partner.lx;
  if (Math.abs(x - other) >= 60 || g.spanAt(x) !== g.spanAt(other)) return x;
  const side = x < other ? -1 : 1;
  for (const dir of [side, -side]) {
    const next = safeFootX(g, other + dir * 62);
    if (g.spanAt(next) === g.spanAt(x) && Math.abs(next - other) >= 60) return next;
  }
  return x;
}

// 低位横拖经过台阶时，脚底在最后一段距离内连续抬高，不能一帧跳过整座 Dock。
function dragFloor(g, x) {
  const floor = crustY(g, x);
  if (!g.rim || g.spanAt(x).onDock) return floor;
  const edge = x < g.dock.start ? g.dock.start : g.dock.end;
  const t = Math.min(1, Math.abs(x - edge) / 26);
  return floor + (g.rim.base(edge) - floor) * (1 - t) ** 2;
}

export class DodoEvents {
  constructor(dodo, clips, random = Math.random) {
    this.d = dodo;
    this.id = DODO_HIT - Number(dodo.dark);
    this.clips = clips;
    this.random = random;
    this.reset();
  }

  reset() {
    this.grab = this.air = this.current = this.perch = null;
    this.finished = false;
    this.idleAt = null;
  }

  play(name) {
    this.current = { name, elapsed: 0 };
    this.idleAt = null;
  }

  get frame() {
    const a = this.current;
    if (!a) return null;
    const clip = this.clips[a.name];
    return clip.frames.find(f => f.until > a.elapsed) ?? clip.frames.at(-1);
  }

  get y() {
    return this.air?.y ?? this.perch?.y ?? crustY(this.d.ground, this.d.lx);
  }

  get locked() { return !!this.grab || !!this.air || !!this.perch || this.current?.name === 'exit'; }

  target(cursor) {
    const d = this.d;
    if (!cursor || d.character !== 'dodo' || !d.visible || this.grab || this.ink === null) return null;
    const b = this.ink ?? { left: -84, right: 84, top: -170, bottom: 3 };
    const pad = 6;
    const x = Math.floor(d.x + (d.dir > 0 ? b.left : -b.right) * INK_SCALE) - pad;
    const y = Math.floor(d.y + b.top * INK_SCALE) - pad;
    const right = Math.ceil(d.x + (d.dir > 0 ? b.right : -b.left) * INK_SCALE) + pad;
    // 停稳后把标题栏完整留给用户拖窗。
    const bottom = Math.min(Math.ceil(d.y + b.bottom * INK_SCALE) + pad, Math.floor(this.perch?.roof.y ?? Infinity));
    if (cursor.x < x || cursor.x >= right || cursor.y < y || cursor.y >= bottom) return null;
    return { id: this.id, x, y, width: right - x, height: bottom - y };
  }

  begin(point, verified = false) {
    const d = this.d;
    // 主进程已在按下时验证命中窗，消息到达时可能已经换到下一帧。
    if (this.grab || !d.visible || d.character !== 'dodo' || (!verified && !this.target(point))) return false;
    this.grab = { x: point.x, y: point.y, lx: d.lx, foot: d.y, moved: false };
    return true;
  }

  move(point) {
    const d = this.d, g = d.ground, grab = this.grab;
    if (!grab || !point) return;
    const dx = point.x - grab.x, dy = point.y - grab.y;
    if (!grab.moved) {
      if (Math.hypot(dx, dy) < 3) return;
      grab.moved = true;
      this.perch = null;
      d.cancelThrow();
      d.reactions.reset();
      d.jump = null;
      d.crossAfter = d.time + 8;
      d.walk = null;
      d.walking = false;
      this.air = { y: grab.foot, vy: 0 };
      this.play('drag');
    }
    d.goal = d.lx = clamp(grab.lx + dx, 26, g.w - 26);
    this.air.y = clamp(grab.foot + dy, Math.min(68, grab.foot), dragFloor(g, d.lx));
  }

  release(point, ledges, partner) {
    if (!this.grab) return;
    this.move(point);
    const moved = this.grab.moved;
    this.grab = null;
    if (!moved) return;
    if (point && ledges) this.perch = findPerch(ledges, this.d, partner, point);
    if (this.perch) this.air = null;
    else this.fall(point && ledges, partner);
  }

  fall(ledges, partner) {
    const d = this.d, y = this.y;
    this.perch = null;
    // 松手或窗沿失效时，沿原有轨迹落到能放下两只脚的雪面。
    this.air = { ledges, partner, y, vy: 0, from: d.lx, to: landingX(d, partner), startY: y };
    if (this.current?.name !== 'drag') this.play('drag');
  }

  follow(dt) {
    const p = this.perch, spot = followPerch(p);
    if (!spot) return this.fall(p.ledges, p.partner);
    const d = this.d;
    if (p.elapsed == null) {
      d.goal = d.lx = spot.x - d.ground.x;
      p.y = spot.y;
      return;
    }
    p.elapsed += dt;
    const u = Math.min(1, p.elapsed / 0.14);
    const k = u * u * (3 - 2 * u);
    d.goal = d.lx = p.fromX + (spot.x - p.fromX) * k - d.ground.x;
    p.y = p.fromY + (spot.y - p.fromY) * k;
    if (u === 1) {
      p.elapsed = null;
      this.play('fall');
    }
  }

  cancel() {
    // 捕获丢失时从最后一次跟手位置下落，不能跳回已经中断的动作。
    this.release();
  }

  // 返回 true 表示这一帧由原作独占，散步和玩雪不会在半空中开始。
  step(dt) {
    const d = this.d;
    if (this.grab && !this.grab.moved) return true;
    if (this.perch) this.follow(dt);
    if (this.air && !this.grab) {
      const air = this.air;
      air.to = safeFootX(d.ground, air.to);
      const floor = crustY(d.ground, air.to);
      const previousY = air.y;
      air.y += air.vy * dt + 0.5 * FALL_GRAVITY * dt * dt;
      air.vy += FALL_GRAVITY * dt;
      const xAt = y => {
        const u = Math.sqrt(clamp((y - air.startY) / Math.max(1, floor - air.startY), 0, 1));
        return d.ground.x + air.from + (air.to - air.from) * u * u * (3 - 2 * u);
      };
      const hit = air.ledges && crossedPerch(air.ledges, previousY, Math.min(air.y, floor), xAt, air.partner);
      if (hit) {
        this.perch = hit;
        d.goal = d.lx = hit.x - d.ground.x;
        this.air = null;
        this.play('fall');
        return true;
      }
      d.goal = d.lx = xAt(air.y) - d.ground.x;
      if (air.y >= floor) {
        d.goal = d.lx = air.to;
        this.air = null;
        this.play('fall');
        d.walkAt = Math.max(d.walkAt, d.time + this.clips.fall.duration + 1);
        return true;
      }
    }
    const a = this.current;
    if (a) {
      const clip = this.clips[a.name];
      a.elapsed += dt;
      if (a.name === 'drag') a.elapsed %= clip.duration;
      if (a.elapsed >= clip.duration) {
        this.current = null;
        if (a.name === 'exit') this.finished = true;
      } else if (a.name !== 'idle') return true;
    }
    if (this.finished) { d.visible = false; return true; }
    if (d.walk || d.jump || d.busy || d.reactions.current || Math.abs(d.goal - d.lx) > 0.01) {
      this.current = null;
      this.idleAt = null;
    } else if (!this.current) {
      this.idleAt ??= d.time + 1.5 + 3.5 * this.random();
      if (d.time >= this.idleAt) this.play('idle');
    }
    // 保留原作待机动画，停靠期间不启动地面的散步、跳跃和取雪。
    return !!this.perch;
  }
}
