import { INK_SCALE } from './dodoMotion.js';
import { crustY } from './snowSurface.js';

// 复用雪球已有的局部命中窗口。保留一个不会和递增球号冲突的安全整数。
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
  return clamp(x, margin, g.w - margin);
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
    this.clips = clips;
    this.random = random;
    this.reset();
  }

  reset() {
    this.grab = this.air = this.current = null;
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
    return this.air?.y ?? crustY(this.d.ground, this.d.lx);
  }

  get locked() { return !!this.grab || !!this.air || this.current?.name === 'exit'; }

  target(cursor) {
    const d = this.d;
    if (!cursor || d.character !== 'dodo' || !d.visible || this.grab || this.ink === null) return null;
    const b = this.ink ?? { left: -84, right: 84, top: -170, bottom: 3 };
    const pad = 6;
    const x = Math.floor(d.x + (d.dir > 0 ? b.left : -b.right) * INK_SCALE) - pad;
    const y = Math.floor(d.y + b.top * INK_SCALE) - pad;
    const right = Math.ceil(d.x + (d.dir > 0 ? b.right : -b.left) * INK_SCALE) + pad;
    const bottom = Math.ceil(d.y + b.bottom * INK_SCALE) + pad;
    if (cursor.x < x || cursor.x >= right || cursor.y < y || cursor.y >= bottom) return null;
    return { id: DODO_HIT, x, y, width: right - x, height: bottom - y };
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

  release(point) {
    if (!this.grab) return;
    this.move(point);
    this.grab = null;
    if (this.air) {
      const d = this.d;
      // 松手点恰在台阶边界时，在下落途中平滑挪到可以放下两只脚的位置。
      this.air.from = d.lx;
      this.air.to = safeFootX(d.ground, d.lx);
      this.air.startY = this.air.y;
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
    if (this.air && !this.grab) {
      const air = this.air;
      air.to = safeFootX(d.ground, air.to);
      const floor = crustY(d.ground, air.to);
      air.y += air.vy * dt + 0.5 * FALL_GRAVITY * dt * dt;
      air.vy += FALL_GRAVITY * dt;
      const u = Math.sqrt(clamp((air.y - air.startY) / Math.max(1, floor - air.startY), 0, 1));
      d.goal = d.lx = air.from + (air.to - air.from) * u * u * (3 - 2 * u);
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
    return false;
  }
}
