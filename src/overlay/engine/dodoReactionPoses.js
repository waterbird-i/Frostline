import { idlePose, ramp, walkPose, wave } from './dodoMotion.js';

const windowAt = (t, a, b, c, d) => ramp(t, a, b) - ramp(t, c, d);

function relaxed(t) {
  const p = idlePose(0);
  p.clock = t;
  p.y = 1.85 * Math.sin(t * 4);
  p.tipX = 1.8 * Math.sin(t * 5.15);
  p.tilt = 0.013 * Math.sin(t * 3.7);
  return p;
}

// 起跳高度由桌面坐标承载，图块内只画屈膝、收脚和天线迟滞，避免跳出图集。
export function dodgePose({ elapsed: t, ready, u, landed: land }) {
  const p = relaxed(t);
  const air = 4 * u * (1 - u);
  const notice = ramp(t, 0, 0.22) * (1 - ramp(u, 0.27, 0.68));
  const hit = wave(land / 0.29) ** 1.2;
  const back = ramp(u, 0.59, 0.9) * (1 - ramp(land, 0.69, 1.21));
  p.startle = t > 0.1 && u < 0.58;
  p.blink = hit > 0.15 || (land > 0.75 && land < 0.86);
  p.down = 3 * notice + 6 * air;
  p.look = -7 * notice + 6 * back;
  p.tilt += -0.15 * notice + 0.17 * ready + 0.13 * back + 0.09 * air;
  p.tipY += 10 * ready + 9 * hit - 3 * air;
  p.tipX += 10 * notice - 12 * Math.sin(u * 2 * Math.PI) + 7 * hit;
  p.x += -6 * notice + 8 * wave(u) + 3 * back;
  p.y += 14 * ready + 13 * hit - 5 * air;
  p.squish = 0.11 * ready + 0.11 * hit - 0.045 * air;
  p.air = 30 * air;
  p.bang = ramp(t, 0.04, 0.2) * (1 - ramp(ready + u * 6, 0.6, 1.1)) * (1 - ramp(u, 0, 0.1));
  for (const f of p.feet) {
    f.x += 8 * wave(u) + f.side * 4 * (ramp(t, 0, 0.15) * (1 - ready) * (1 - ramp(u, 0, 0.04))
      + windowAt(land, 0.02, 0.33, 0.69, 1.21));
    f.y -= 11 * air;
    f.knee = f.side * (3 * ready + 3 * hit + 1.9 * air);
    f.angle = f.side * 0.1 * air;
    f.stance = !air;
  }
  return p;
}

// strike 以鞋尖相触为零点。来球时由距离推进，离脚后按真实经过的时间收势。
export function ballPose({ elapsed, track, bend, strike = -1 }) {
  const p = relaxed(elapsed);
  const shift = windowAt(strike, -0.6, -0.22, -0.19, 0.05);
  const swing = windowAt(strike, -0.19, 0.05, 0.15, 0.64);
  const brace = windowAt(strike, -0.59, -0.21, 0.26, 0.67);
  const follow = windowAt(strike, -0.04, 0.28, 1.18, 1.65);
  const through = windowAt(strike, 0, 0.15, 0.21, 0.64);
  const watch = bend * (1 - ramp(strike, -0.08, 0.32));
  p.down = 10 * watch - 3 * follow;
  p.look = 7 * track * watch + 5 * follow;
  p.tilt += 0.21 * track * watch - 0.14 * shift - 0.2 * swing - 0.08 * follow;
  p.x += track * watch * 9 - 14 * brace - 6 * shift + 4 * swing;
  p.y += 11 * watch + 3 * shift - 6 * swing;
  p.squish = 0.035 * watch;
  p.tipX += -9 * track * watch + 10 * swing;
  p.tipY += 4 * watch - 4 * swing;
  p.blink = (strike > -0.03 && strike < 0.07) || (bend < 0.16 && elapsed > 0.65 && strike < -0.6);
  const f = p.feet[1];
  f.x += -1.5 * shift + 35 * swing;
  f.y -= 5 * shift + 1.8 * swing + 9 * through;
  f.angle = 0.072 * shift - 0.14 * swing - 0.2 * through;
  f.knee = 3.8 * brace;
  f.stance = !shift && !swing && !through;
  return p;
}

export function celebratePose({ elapsed, walk, arrived: t }) {
  const p = walk && t < 0 ? walkPose(walk) : relaxed(elapsed);
  const spot = windowAt(elapsed, 0, 0.27, 0.44, 0.85);
  const prep = windowAt(t, 0.05, 0.22, 0.25, 0.49);
  const pose = windowAt(t, 0.2, 0.56, 1.87, 2.28);
  p.look += 5 * spot + 2 * pose;
  p.down = -4 * spot - (walk && t < 0 ? 3 : 0) - 3 * pose;
  p.tilt += -0.12 * spot + 0.14 * prep - 0.18 * pose;
  p.x += 7 * spot + 7 * prep - 6 * pose;
  p.y += -4 * spot + 8 * prep - 7 * pose;
  p.tipX += -4 * spot + 10 * pose + 6 * wave((t - 0.41) / 0.32);
  p.tipY -= 3 * pose;
  p.proud = pose > 0.54;
  p.blink = (t > 0.17 && t < 0.31) || (t > 2.12 && t < 2.28);
  p.feet[1].x += 13 * pose;
  p.feet[1].angle = -0.32 * pose;
  p.feet[1].y -= 2.5 * pose;
  if (pose) p.feet[1].stance = false;
  p.feet[0].x -= 3 * pose;
  if (pose) p.stars = t;
  return p;
}
