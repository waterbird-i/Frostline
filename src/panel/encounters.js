import { Ledges } from '../overlay/engine/roofs.js';
import { SnowPlay } from '../overlay/engine/snowplay.js';
import { Plow } from '../overlay/engine/plow.js';
import { Dodo } from '../overlay/engine/dodo.js';
import { PLOW, drawPlowBody, drawWheel, PS } from '../overlay/engine/atlas.js';
import { drawInk } from '../overlay/engine/dodoArt.js';
import { INK_SCALE } from '../overlay/engine/dodoMotion.js';
import { snowSprites } from '../overlay/engine/winterSprites.js';
import { drawPart } from '../overlay/engine/winterArt.js';

// 图鉴的道具和高度场完全独立。只在此处安排先目送再踢回，桌面每次独立决定。
export function encounterPage(id, canvas) {
  const ledges = new Ledges(), g = ledges.ground;
  g.setGeometry(560, 0);
  g.y = 200;
  const play = new SnowPlay(ledges);
  play.width = 560;
  play.height = 220;
  const d = new Dodo(g, { random: () => d.time < 2.2 ? 0.9 : 0 });
  d.lx = d.goal = 240;
  d.character = 'dodo';
  d.walkAt = Infinity;
  const context = canvas.getContext('2d');
  const size = { dodge: 149, ball: 119, celebrate: 158 }[id];
  const center = { dodge: 240, ball: 251, celebrate: 286 }[id];
  const scale = canvas.width / size;
  let car, stack;
  const balls = (x, ...radii) => ({
    roof: g, lx: x, age: 0, balls: radii.map(r => ({ r, angle: 0, mass: Math.PI * r * r })),
  });
  if (id === 'dodge') {
    car = new Plow(g, { dir: 1, speed: 114, scale: 1, delay: 0 });
    Object.assign(car, { state: 'drive', active: true, pop: 1, frontLx: 88, speed: 114 });
  } else if (id === 'celebrate') {
    stack = balls(332, 14, 10.92, 8.68);
    play.stacks.push(stack);
    d.reactions.invitation = stack;
  }

  function advance(dt) {
    if (car) {
      car.frontLx += car.speed * dt;
      car.wheelRot += car.speed * dt / PLOW.WHEEL_R;
    } else if (id === 'ball') {
      if (!stack || (d.time >= 2.32 && stack.lx < 130)) {
        stack = balls(338, d.time < 2.2 ? 7 : 9);
        play.stacks[0] = stack;
      }
      if (!stack.fall && !d.reactions.current?.hit) {
        const dx = -(d.time < 2.32 ? 108 : 82) * dt;
        stack.rollFrom = stack.lx;
        stack.lx += dx;
        stack.balls[0].angle += dx / stack.balls[0].r;
      }
    }
    play.step(dt);
    d.step(dt, null, true, false, play);
  }

  function paint() {
    const c = context;
    c.resetTransform();
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(scale, 0, 0, scale, canvas.width / 2 - center * scale, canvas.height * 0.86 - g.y * scale);
    if (car) {
      const origin = car.world(0, 0, {});
      c.save();
      c.translate(origin.x, origin.y);
      c.scale(1 / PS, 1 / PS);
      drawPlowBody(c);
      c.restore();
      for (const wheel of PLOW.wheels) {
        const at = car.world(wheel.x, wheel.y, {});
        c.save();
        c.translate(at.x, at.y);
        c.rotate(car.wheelRot);
        c.translate(-7, -7);
        drawWheel(c, 14);
        c.restore();
      }
    }
    snowSprites((name, x, y, w, _z, angle = 0) => {
      if (name === 'shadow') return;
      c.save();
      c.translate(x, y);
      c.rotate(angle);
      c.scale(w / 64, w / 64);
      drawPart(c, name);
      c.restore();
    }, play, d.time);
    c.translate(d.x, d.y);
    c.scale(INK_SCALE * d.dir, INK_SCALE);
    drawInk(c, d.inkPose());
  }
  return seconds => {
    for (let t = 0; t < seconds; t += 1 / 60) advance(Math.min(1 / 60, seconds - t));
    paint();
    return d.time;
  };
}
