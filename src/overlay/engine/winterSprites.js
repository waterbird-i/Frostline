import { INK_SCALE } from './dodoMotion.js';
import { INK_TILE } from './dodoArt.js';
import { crustY } from './snowSurface.js';

function sphere(push, b, z) {
  const size = b.r * 64 / 30;
  push('snow', b.x, b.y, size, z);
  push('grain', b.x, b.y, size, z, b.angle);
}

function bird(push, d) {
  const { stride, bend, wind, swing, bounce, blink, handX, handY, reaching } = d.pose();
  const lean = bend * 0.48 - wind * 0.28 + swing * 0.24;
  const x = d.x, y = d.y, dir = d.dir;
  const part = (name, u, v, size, angle = 0) => push(name, x + u * dir, y + v, size * dir, 0, angle * dir);
  const bx = -3 + 4 * bend - 4 * wind + 4 * swing;
  const by = -21 - bounce + 5 * bend + 2 * wind - 2 * swing;
  const hx = handX, hy = handY - bounce * (1 - reaching);
  push('shadow', x, y, 65, 0, 0, 0.46, 9);
  for (const side of [-1, 1]) {
    part('foot', side * (8 + stride * 4), -2.5 - Math.max(0, side * stride * 3), 17, side * stride * 0.18);
  }
  part('wing', bx + 11 + reaching * 8, by + reaching * (hy - by), 24, 0.5 - reaching * 0.9);
  part('body', bx, by, 59, lean);
  part(blink ? 'closed' : 'head', bx + 4 + 8 * bend - 3 * wind, by - 19 + 8 * bend, 62, lean * 0.81 - 0.06);
  part('muffler', bx, by + 5 + bend * 3, 59, lean * 0.5);
  if (d.held) sphere(push, { x: x + dir * hx, y: y + hy, r: d.ballRadius(), angle: -wind }, 0);
  // 翅尖从身侧收拢到球下方，发力时追随出手点。
  const baseX = bx - 10, baseY = by + 2;
  const reachX = (hx - baseX) * reaching, reachY = (hy + 3 - baseY) * reaching;
  const angle = 0.65 * (1 - reaching) + Math.atan2(reachY, Math.max(1, reachX));
  const size = Math.max(25, Math.hypot(reachX, reachY) * 0.93);
  push('wing', x + dir * (baseX + reachX * 0.52), y + baseY + reachY * 0.52,
    size * dir, 0, angle * dir, 1, 26);
}

function inkDodo(push, d) {
  const { x, y, dir } = d;
  const pose = d.inkPose();
  const a = d.reactions.current;
  if (a?.prints) {
    const fade = Math.min(1, (2.34 - a.arrived) / 0.5);
    for (const foot of a.prints) push('shadow', d.ground.x + foot, crustY(d.ground, foot), 11, 0, 0, 0.44 * fade, 3);
  }
  if (!pose.original || d.events.current.name === 'idle') {
    push('shadow', x + dir * pose.x * INK_SCALE, pose.shadowY, 57 - pose.air * .4, 0, 0, .48 - pose.air * .009, 8);
  }
  // 一块图同时包含耳、头、腿和鞋。负宽度只在最后一步镜像，接触点与角色完全同步。
  push(d.dark ? 'inkDark' : 'inkHead', x, y - (INK_TILE.baseline - INK_TILE.size / 2) * INK_SCALE, dir * INK_TILE.size * INK_SCALE, 0);
  if (d.held) {
    const { handX, handY } = d.pose();
    const bx = x + dir * handX, by = y + handY;
    sphere(push, { x: bx, y: by, r: d.ballRadius(), angle: d.throwTime * dir }, 0);
    if (pose.spark) {
      for (let i = 0; i < 3; i++) {
        const a = d.throwTime * 4 + Math.PI * 2 * i / 3;
        push('flake', bx + dir * 10 * Math.cos(a), by + 10 * Math.sin(a), 4, 0, a, pose.spark);
      }
    }
  }
}

export function companionSprites(push, d) {
  if (d.character === 'bird') bird(push, d);
  else inkDodo(push, d);
  if (d.shot) {
    const p = d.shot;
    for (let i = 3; i > 0; i--) {
      push('flake', p.x - p.vx * i * 0.027, p.y - p.vy * i * 0.027, 10 - i * 2, 0, 0, 0.75);
    }
    sphere(push, p, 0);
  }
}

export function snowSprites(push, play, time, foreground) {
  for (const s of play.stacks) {
    if (!play.present(s)) continue;
    const [base, mid, head] = s.balls;
    const z = s.roof.depth;
    if (!s.fall || s.fall.kick) push('shadow', base.x, s.fall ? s.roof.surfaceY(s.lx) : s.foot,
      base.r * 3.2, z, 0, s.fall ? 0.27 : 0.54, base.r * 0.65);
    if (s === foreground) continue;
    if (head) push('branches', mid.x, mid.y, mid.r * 4.45, z);
    for (const b of s.balls) {
      if (b === play.hover) push('ring', b.x, b.y, b.r * 2.65, z, time * 0.32, 0.9);
      sphere(push, b, z);
    }
    if (head) {
      const pop = 1 + 0.14 * Math.exp(-s.age * 7) * Math.sin(s.age * 18);
      push('buttons', mid.x, mid.y, mid.r * 2, z);
      push('smile', head.x, head.y, head.r * 2 * pop, z);
      push('hat', head.x - head.r * 0.11, head.y - head.r * 1.06, head.r * 2.25 * pop, z, -0.11);
      push('scarf', mid.x, mid.y - mid.r * 0.31, mid.r * 2.06 * pop, z, 0.04);
    }
  }
}

export function winterSprites(batch, regions, play, companions, time) {
  const push = (name, x, y, size, z, angle = 0, alpha = 1, height = Math.abs(size)) => {
    batch.push(x, y, size, height, angle, z, regions[name], 1, 1, 1, alpha);
  };
  const foreground = companions.find(d => d.reactions.current?.kind === 'ball' && !d.reactions.current.hit)?.reactions.current.stack;
  snowSprites(push, play, time, foreground);
  for (const d of companions) if (d.visible && !d.events?.grab) companionSprites(push, d);
  for (const d of companions) if (d.visible && d.events?.grab) companionSprites(push, d);
  if (foreground?.balls[0]) sphere(push, foreground.balls[0], foreground.roof.depth);
  if (play.drag) {
    const { ball, snap } = play.drag;
    if (snap) push('ring', snap.x, snap.y, ball.r * 2.65, 0, -time * 0.58);
    push('shadow', ball.x + 3, ball.y + ball.r * 0.82, ball.r * 2.8, 0, 0, 0.32, ball.r);
    sphere(push, ball, 0);
  }
}
