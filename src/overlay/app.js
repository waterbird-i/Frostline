// Overlay main loop: one transparent, click-through window per display.
import { Renderer } from './engine/renderer.js';
import { Ledges } from './engine/roofs.js';
import { Particles, T } from './engine/particles.js';
import { Plow, groundPlows } from './engine/plow.js';

import { Stroke } from './engine/stroke.js';
import { SnowPlay } from './engine/snowplay.js';
import { Dodo } from './engine/dodo.js';
import { DodoEvents, originalClips } from './engine/dodoEvents.js';
import { FramePacer, WindowPoller, windowsChanged } from './framePacer.js';
import { Frost, FROZEN_FPS, foregroundFullscreen } from './frost.js';

const ice = new Frost();
const api = window.frost;
const canvas = document.getElementById('c');

const S = {
  settings: {},
  display: null,
  active: true,          // enabled and not snoozed
  idleSec: 0,
  intensity: 0,          // smoothed snowfall intensity
  intro: 7,              // seconds of welcome flurry
  bury: 0,               // seconds of blizzard left
  buryLevel: 0,          // 0..1, raises how deep snow may get
  clearing: 0,           // seconds of melt-away left
  get frost() { return ice.amount; },
  set frost(value) { ice.amount = value; },
  spawnAcc: [0, 0, 0],
  cursor: null,
  suspended: false,
  W: 1, H: 1, dpr: 1, offX: 0, offY: 0,
  running: false,
  lastTs: 0,
  acc: 0,
  fpsFrames: 0, fpsT: 0, fps: 0,
  statsT: 0,
  time: 0,
};

const ledges = new Ledges();
const play = new SnowPlay(ledges);
const stroke = new Stroke();
const dodo = new Dodo(ledges.ground);
const dark = new Dodo(ledges.ground, { dark: true });
const companions = [dodo, dark];
let dragged = null;
const P = new Particles(14000);
const pacer = new FramePacer();
const winPoller = new WindowPoller();
let repaint = true;
let plows = [];
let renderer = null;

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);

// ------------------------------------------------------------------ quality
function quality() {
  const q = S.settings.quality || 'high';
  const dpr = window.devicePixelRatio || 1;
  if (q === 'battery') return { dpr: Math.min(dpr, 1.25), cap: 30, mul: 0.5, far: false };
  if (q === 'balanced') return { dpr: Math.min(dpr, 2), cap: 60, mul: 0.8, far: true };
  return { dpr, cap: 0, mul: 1, far: true };
}

function layout() {
  repaint = true;
  resetInput();
  const q = quality();
  S.W = window.innerWidth;
  S.H = window.innerHeight;
  S.dpr = q.dpr;
  if (S.display) {
    // the OS may nudge the window (e.g. below a menu bar); keep coordinates exact anyway
    S.offX = window.screenX - S.display.bounds.x;
    S.offY = window.screenY - S.display.bounds.y;
  }
  if (renderer) renderer.resize(S.W, S.H, S.dpr);
  winPoller.reset();
}

// ------------------------------------------------------------------ the Windows taskbar
// The overlay covers the whole display, taskbar included, and both are always-on-top windows: which of the two
// is in front keeps changing (clicking the taskbar, Win+D, Show desktop…). So the snow keeps off the taskbar
// itself. The ground lies at the bottom of the work area, on top of the taskbar (or at the screen edge when the
// taskbar sits on another edge or hides itself), and nothing is drawn over a taskbar that is showing, including
// an auto-hidden one that has slid in. A fullscreen app gets the whole display back.
// macOS 的工作区会扣除整条底边。只把测得的 Dock 实体投影到雪面，其余位置仍落到屏幕底边。
const area = { top: 0, ground: { x: 0, y: 0, w: 0 }, clip: { x0: 0, y0: 0, x1: 0, y1: 0 } };
function screenArea() {
  if (!S.display?.workArea) return null;
  const b = S.display.bounds, wa = S.display.workArea;
  if (api.platform === 'darwin') {
    const c = area.clip, dock = S.display.dock;
    const ox = b.x + S.offX, oy = b.y + S.offY;
    c.x0 = Math.max(0, -S.offX); c.y0 = Math.max(0, -S.offY);
    c.x1 = Math.min(S.W, b.width - S.offX); c.y1 = Math.min(S.H, b.height - S.offY);
    c.dock = dock ? {
      x0: Math.max(c.x0, dock.x - ox), y0: Math.max(c.y0, dock.y - oy),
      x1: Math.min(c.x1, dock.x + dock.width - ox), y1: Math.min(c.y1, dock.y + dock.height - oy),
      edge: dock.edge,
    } : null;
    area.top = c.y0;
    area.ground.x = c.x0; area.ground.y = c.y1; area.ground.w = c.x1 - c.x0;
    if (dock === undefined) {
      // 原生查询不可用时仅保守裁剪保留区，不把该区域上沿当成地面。
      c.x0 = Math.max(c.x0, wa.x - ox);
      c.x1 = Math.min(c.x1, wa.x + wa.width - ox);
      c.y1 = Math.min(c.y1, wa.y + wa.height - oy);
    }
    return area;
  }
  const bars = api.taskbars ? api.taskbars() : [];
  const fullscreen = bars.length > 0 && bars.every((t) => !t.topmost);
  S.taskbarHidden = fullscreen;
  let x0 = Math.max(0, wa.x - b.x - S.offX), y0 = Math.max(0, wa.y - b.y - S.offY);
  let x1 = Math.min(S.W, wa.x + wa.width - b.x - S.offX), y1 = Math.min(S.H, wa.y + wa.height - b.y - S.offY);
  // a work area that doesn't fit this display (stale display data) is no use: take the whole display
  if (fullscreen || x1 - x0 < S.W * 0.5 || y1 - y0 < S.H * 0.5) { x0 = 0; y0 = 0; x1 = S.W; y1 = S.H; }
  area.top = y0;
  area.ground.x = x0; area.ground.y = y1; area.ground.w = x1 - x0;
  // cut out every taskbar that is on screen right now; an auto-hidden one leaves a sliver of a pixel or two
  const c = area.clip;
  c.x0 = x0; c.y0 = y0; c.x1 = x1; c.y1 = y1;
  for (const t of bars) {
    if (!t.topmost) continue;
    const ix0 = Math.max(0, t.x), iy0 = Math.max(0, t.y);
    const ix1 = Math.min(S.W, t.x + t.w), iy1 = Math.min(S.H, t.y + t.h);
    const iw = ix1 - ix0, ih = iy1 - iy0;
    if (iw <= 3 || ih <= 3) continue;
    if (iw >= ih) {
      if (iy0 + ih / 2 > S.H / 2) c.y1 = Math.min(c.y1, iy0); else c.y0 = Math.max(c.y0, iy1);
    } else if (ix0 + iw / 2 > S.W / 2) c.x1 = Math.min(c.x1, ix0);
    else c.x0 = Math.max(c.x0, ix1);
  }
  return area;
}

// ------------------------------------------------------------------ helpers
function idleFactor() {
  const th = (S.settings.idleThresholdMin || 2) * 60;
  return smooth(th, th + 240, S.idleSec);
}

function targetIntensity() {
  if (!S.active || S.clearing > 0) return 0;
  const set = S.settings;
  const idle = idleFactor();
  let base = set.snowfall ?? 0.4;
  if (set.idleOnly) base *= idle;
  if (set.idleBoost) base *= 1 + 1.4 * idle;
  if (S.intro > 0) base = Math.max(base, 1.1);
  if (S.bury > 0) base = 3.4;
  return base;
}

function windAt(t) {
  const w = S.settings.wind ?? 0.3;
  const gust = Math.sin(t * 0.21) * 0.5 + Math.sin(t * 0.067 + 1.3) * 0.35 + Math.sin(t * 0.53 + 0.4) * 0.15;
  let v = w * 26 + w * 62 * gust;
  if (S.bury > 0) v += (95 + 80 * gust) * Math.min(1, S.bury / 2);
  return v;
}

function spill(roof, lx, mass, side) {
  if (mass < 0.3) return;
  const wx = roof.x + lx;
  const visible = !ledges.occluded(wx, roof.y - 1, roof.z);
  if (!visible) return;
  P.clump(wx + side * 1.5, roof.baseY(lx) - 2, side * rand(15, 55), rand(-30, 10), mass, 0);
}

function visibleFraction(r) {
  let vis = 0;
  const N = 12;
  for (let k = 0; k < N; k++) {
    const x = r.x + (r.w * (k + 0.5)) / N;
    if (x < 0 || x > S.W) continue;
    if (!ledges.occluded(x, r.y - 2, r.z)) vis++;
  }
  return vis / N;
}

// ------------------------------------------------------------------ commands
// would snow shoved off this end of the ledge land on another window's ledge (that's being plowed)?
function dumpBlocked(r, dir) {
  const x = r.x + (dir > 0 ? r.w + 10 : -10);
  for (const o of ledges.list) {
    if (o === r || o.y <= r.y + 4) continue;
    if (x < o.x || x > o.x + o.w) continue;
    if (ledges.occluded(x, o.y - 2, o.z)) continue;
    return true;
  }
  return false;
}

function pickDir(r) {
  const bl = dumpBlocked(r, -1), br = dumpBlocked(r, 1);
  if (bl !== br) return bl ? 1 : -1;
  return Math.random() < 0.5 ? 1 : -1;
}

function triggerPlows(reason) {
  const force = reason !== 'timer';
  if (force) for (const p of plows) {
    if (play.hasPlowTarget(p.roof, p.span)) p.checkAgain = true;
  }
  const cands = ledges.list
    .filter(r => !r.plow && ((force && play.hasPlowTarget(r)) ||
      (r.maxH >= 2.5 && r.w > 150 && (force || r.mass > 60) && visibleFraction(r) > 0.25)))
    .sort((a, b) => Number(play.hasPlowTarget(b)) - Number(play.hasPlowTarget(a)) || a.z - b.z)
    .slice(0, 8);
  let delay = 0.15;
  for (const r of cands) {
    plows.push(new Plow(r, { dir: pickDir(r), delay, fullPass: true }));
    delay += rand(0.35, 0.7);
  }
  const g = ledges.ground;
  plows.push(...groundPlows(g, play, dodo, g.dock ? reason === 'manual' : force, delay + 0.2, dark));
}

function interactive() {
  return S.active && !S.suspended && S.settings.enabled && S.clearing <= 0 && S.settings.cursorInteraction !== false;
}

function resetInput() {
  play.cancel();
  dragged?.events.cancel();
  dragged = null;
  play.hover = null;
  stroke.reset();
  if (S.sentHit) api.hit?.({ epoch: S.epoch, token: S.token });
  S.cursor = S.token = null;
  S.sentHit = null;
}

function hitTarget() {
  if (!interactive()) return null;
  if (play.drag) return { token: S.token, id: play.drag.ball.id };
  if (dragged) return { token: S.token, id: dragged.events.id };
  // 后画的角色优先。按下后固定捕获者，交叉拖动不会把令牌交给另一只。
  return dark.events?.target(S.cursor) ?? dodo.events?.target(S.cursor) ?? (S.leaving ? null : play.target(S.cursor));
}

function publishHit() {
  const hit = hitTarget();
  if (!hit && !S.sentHit) return;
  const prev = S.sentHit;
  if (hit && prev && hit.id === prev.id && hit.token === prev.token && hit.x === prev.x && hit.y === prev.y &&
    hit.half === prev.half && hit.width === prev.width && hit.height === prev.height && S.time - S.hitTime < 0.085) return;
  S.sentHit = hit;
  S.hitTime = S.time;
  api.hit?.({ epoch: S.epoch, ...hit });
}

function onDrag(e) {
  repaint = true;
  const picked = companions.find(d => d.events && d.events.id === e.id);
  if (e.kind === 'down' && interactive() &&
      (picked ? picked.events.begin(e, true) : !S.leaving && play.begin(e.id, e))) {
    dragged = picked;
    stroke.reset();
    S.token = e.token;
    publishHit();
    start();
  } else if (e.kind === 'down') {
    // 动作已结束或设置刚切换，立即归还这次按下的捕获。
    api.hit?.({ epoch: S.epoch, token: e.token });
    resetInput();
  } else if (e.token === S.token) {
    if (e.kind === 'up' && interactive()) {
      if (dragged) dragged.events.release(e, ledges, dragged === dodo ? dark : dodo);
      else {
        const man = play.release(e, P);
        if (man && S.settings.dodo && dodo.character === 'dodo') {
          const guest = companions.find(d => !d.events?.locked && !d.busy);
          if (guest) guest.reactions.invitation = man;
        }
      }
    }
    resetInput();
  }
}

function onCommand(c) {
  repaint = true;
  if (c.type === 'clear' || c.type === 'snooze') {
    resetInput();
    play.clear();
    for (const d of companions) d.stop();
  }
  switch (c.type) {
    case 'farewell':
      if (!dodo.events || !S.active || S.suspended || S.clearing > 0 ||
          !S.settings.dodo || dodo.character !== 'dodo') {
        api.dodo?.('farewell-done');
        return;
      }
      S.leaving = true;
      resetInput();
      for (const d of companions) {
        d.stop();
        d.events.play('exit');
      }
      break;
    case 'dodo': {
      let result = 'empty';
      if (S.active && !S.suspended && S.settings.dodo && S.clearing <= 0) {
        result = dodo.request();
        if (dodo.character === 'dodo' && result !== 'ready') {
          if (dodo.events?.perch && dark.events?.perch) result = 'perched';
          else if (!dark.events?.perch) result = dark.request();
        }
      }
      api.dodo?.(result);
      break;
    }
    case 'bury':
      S.active = true;
      S.bury = 22;
      ice.stormSuppressed = false;
      S.plowAt = 0;
      S.buryLevel = 1;
      S.clearing = 0;
      break;
    case 'clear':
      S.clearing = 1.8;
      S.bury = 0;
      S.plowAfterBury = false; S.plowAt = 0;
      for (const p of plows) p.abort = true;
      break;
    case 'plow':
      S.active = true;
      // the scheduled plow waits politely until a blizzard has blown over
      if (!c.manual && S.bury > 0) { S.plowAfterBury = true; break; }
      triggerPlows(c.manual ? 'manual' : 'timer');
      break;
    case 'snooze':
      S.active = false;
      S.clearing = 1.8;
      S.bury = 0;
      S.plowAfterBury = false; S.plowAt = 0;
      S.intro = 0;
      for (const p of plows) p.abort = true;
      break;
    case 'wake':
      S.active = true;
      S.intro = 4;
      break;
    case 'resume':
      resetInput();
      S.acc = S.lastTs = 0;
      break;
    case 'snapshot':
      S.snapshot = c.path;
      break;
    default:
  }
  start();
}

// ------------------------------------------------------------------ simulation step
function step(dt, elapsed = dt, frameTime) {
  S.time += dt;
  const t = S.time;
  const q = quality();
  const set = S.settings;
  if (S.intro > 0) S.intro -= dt;
  if (S.bury > 0) {
    S.bury -= dt;
    // after the storm: a few seconds to admire the drifts, then the plows roll in
    if (S.bury <= 0) { S.plowAfterBury = false; S.plowAt = S.time + 6; }
  }
  if (S.plowAt && S.time >= S.plowAt) { S.plowAt = 0; triggerPlows('storm'); }

  // windows (front-to-back) in this display's local DIP space；枚举按时间节流，高刷屏上复用缓存列表
  winPoller.sample(elapsed, () => {
    const list = api.windows();
    if (S.offX || S.offY) for (const w of list) { w.x -= S.offX; w.y -= S.offY; }
    return list;
  });
  const raw = winPoller.list;

  // on macOS a little snow may creep up into the menu bar, so even maximized windows get a ledge
  const menuBar = S.display ? S.display.workArea.y - S.display.bounds.y : 0;
  const topLimit = (menuBar > 4 && api.platform === 'darwin' ? menuBar - 9 : menuBar) - S.offY;
  const A = screenArea();
  const GH = A ? A.ground.y - A.top : S.H;
  const maxWindow = 24 + 22 * S.buryLevel;
  const maxGround = Math.min(GH * 0.08, 64) + (GH * 0.36 - Math.min(GH * 0.08, 64)) * S.buryLevel;
  ledges.sync(raw, dt, {
    W: S.W, H: S.H, topLimit, workTop: menuBar - S.offY,
    radius: api.platform === 'win32' ? 8 : 12,
    maxWindowSnow: maxWindow,
    maxGroundSnow: maxGround,
    onSpill: spill,
    ground: A ? A.ground : null,
    clip: A ? A.clip : null,
  }, winPoller.motionDt);

  play.width = S.W;
  play.height = S.H;
  if (interactive()) {
    const c = api.cursor();
    if (c) { c.x -= S.offX; c.y -= S.offY; }
    if (dragged) {
      dragged.events.move(c);
      S.cursor = null;
    } else if (S.leaving) {
      S.cursor = c;
    } else {
      if (play.drag) play.move(c);
      S.cursor = stroke.sample(c, elapsed, play, P, frameTime);
    }
  } else S.cursor = null;

  // snowfall
  const target = targetIntensity();
  const k = target > S.intensity ? 1 - Math.exp(-dt / 2.2) : 1 - Math.exp(-dt / 1.2);
  S.intensity += (target - S.intensity) * k;
  const af = (S.W * S.H) / (1512 * 982);
  const I = S.intensity * q.mul;
  const wind = windAt(t);
  const targets = [
    q.far && set.backgroundSnow !== false ? 620 * I * af : 0,
    520 * I * af,
    I > 1 ? Math.min(30, 10 * (I - 1) * af) : 0,
  ];
  const speeds = [37, 75, 205];
  for (let L = 0; L < 3; L++) {
    if (targets[L] <= 0.5) continue;
    const life = (S.H + 60) / speeds[L];
    // widen the spawn line on the upwind side so wind-blown snow still covers the whole screen
    const drift = Math.max(-S.W * 1.5, Math.min(S.W * 1.5, wind * (S.H / speeds[L]) * (L === 0 ? 0.45 : L === 1 ? 1 : 1.7)));
    const x0 = Math.min(0, -drift) - 60, x1 = Math.max(S.W, S.W - drift) + 60;
    S.spawnAcc[L] += (targets[L] / life) * dt * ((x1 - x0) / S.W);
    const have = P.counts[L];
    while (S.spawnAcc[L] >= 1) {
      S.spawnAcc[L] -= 1;
      if (have > targets[L] * 1.6) continue;
      P.flake(L, x0, x1);
    }
  }

  // window shake → snow flies off (inertia)
  if (set.shakeToShed !== false) {
    for (const r of ledges.list) {
      if (!(r.peak > 0.4)) continue;
      const sx = r.vx - r.svx;
      const sy = Math.max(0, r.vy - r.svy);
      const slip = Math.hypot(sx, sy);
      if (slip < 420) continue;
      const frac = Math.min(0.65, (slip - 420) / 2000) * Math.min(1, dt * 9);
      const stepX = 8;
      for (let lx = 0; lx < r.w; lx += stepX) {
        const m = r.scoop(lx, lx + stepX, frac);
        if (m > 0.35) {
          const sxp = r.x + lx + stepX / 2;
          P.clump(sxp, r.surfaceY(lx + stepX / 2) - 1, r.svx * 0.95 + rand(-40, 40), r.svy * 0.95 + rand(-90, 10), m, 0);
        }
      }
    }
  }

  // a blizzard drops far more snow than we could ever draw flake by flake: drift it in directly
  if (S.bury > 0) {
    const g = ledges.ground;
    const ramp = Math.min(1, (22 - S.bury) / 4) * Math.min(1, S.bury / 2);
    const total = dt * g.w * 11 * ramp;
    const drops = 24;
    for (let k2 = 0; k2 < drops; k2++) {
      const x = Math.random() * g.w;
      const dune = 1 + 0.55 * Math.sin(x * 0.0042 + g.seed) + 0.3 * Math.sin(x * 0.011 + g.seed * 2) + 0.15 * Math.sin(x * 0.029);
      g.deposit(x, (total / drops) * Math.max(0.15, dune), 70);
    }
    for (const r of ledges.list) {
      if (r.maxH < 2.5) continue;
      const m = dt * r.w * 0.75 * ramp;
      for (let k2 = 0; k2 < 3; k2++) {
        const lx = Math.random() * r.w;
        if (!ledges.occluded(r.x + lx, r.y - 2, r.z)) r.deposit(lx, m / 3, 10);
      }
    }
  }

  // particles
  const idle = idleFactor();
  const depositMul = (0.6 + 3.4 * (set.accumulation ?? 0.5)) * (1 + 1.2 * idle) * (S.bury > 0 ? 3.2 : 1) * (S.intro > 0 ? 2.5 : 1);
  P.step(dt, { W: S.W, H: S.H, t, wind, ledges, cursor: S.cursor, cursorOn: !S.leaving && set.cursorInteraction !== false, depositMul });

  // settle
  for (const r of ledges.list) r.relax(dt, spill);
  ledges.ground.relax(dt, spill, {
    wind,
    onPowder: (x, y, vx, vy, spread, count) => P.powder(x, y, vx, vy, spread, count, 0),
  });

  // melt-away (Clear / Snooze)
  if (S.clearing > 0) {
    S.clearing -= dt;
    const f = 1 - Math.exp(-dt * 3.4);
    const melt = (r, z) => {
      if (!(r.peak > 0.02)) return;
      let removed = 0;
      for (let i = 0; i < r.n; i++) { const d = r.h[i] * f; r.h[i] -= d; removed += d; }
      removed *= 2.5;
      const count = Math.min(26, removed / 5) | 0;
      for (let k2 = 0; k2 < count; k2++) {
        const lx = Math.random() * r.w;
        const x = r.x + lx;
        if (x < 0 || x > S.W) continue;
        if (r.kind === 'window' && ledges.occluded(x, r.y - 2, r.z)) continue;
        P.powder(x, r.surfaceY(lx), rand(-20, 20), rand(-30, 20), 25, 1, z, 1.2);
      }
      r.relax(0, () => {});
    };
    for (const r of ledges.list) melt(r, r.depth);
    melt(ledges.ground, 0);
    if (S.clearing <= 0) {
      for (const r of ledges.list) r.h.fill(0), r.relax(0, () => {});
      for (const r of ledges.parked.values()) r.h.fill(0);
      ledges.ground.h.fill(0);
      ledges.ground.relax(0, () => {});
      S.buryLevel = 0;
      // 暂停时不让还在空中的雪花重新堆积，否则空场景会一直保持唤醒。
      if (!S.active) {
        P.clear();
        S.frost = S.intensity = 0;
      }
    }
  }

  // plows
  for (const p of plows) p.update(dt, P, ledges, play);
  play.step(dt, P);
  if (set.dodo && S.active && !S.suspended && S.clearing <= 0) {
    const g = ledges.ground;
    for (const d of companions) {
      if (d.dark && dodo.character !== 'dodo') continue;
      const busy = plows.some(p => p.roof !== g || p.span === g.spanAt(d.lx));
      d.step(dt, P, g.peak > 0.25, !play.drag && !busy, play);
    }
    if (S.leaving && companions.every(d => d.events.finished) && !S.departed) {
      S.departed = true;
      api.dodo?.('farewell-done');
    }
  }
  play.blockers(dodo, plows, dark);
  if (plows.some(p => p.done)) {
    plows = plows.map(p => p.done ? p.retry(play) : p).filter(Boolean);
  }
  // once the ground is plowed after a blizzard, let the max depth relax back
  if (S.buryLevel > 0 && S.bury <= 0 && ledges.ground.peak < 60 && !plows.length) S.buryLevel = Math.max(0, S.buryLevel - dt * 0.2);

  ice.step(elapsed, S, S.taskbarHidden || foregroundFullscreen(raw, S.W, S.H));
  S.input = false;
  if (ice.visible !== S.frostVisible) {
    S.frostVisible = ice.visible;
    api.frostVisible?.(ice.visible);
  }
}

function anythingVisible() {
  // 空雪时也要让清场倒计时归零，避免恢复后又在清场分支里立即休眠。
  if (S.clearing > 0) return true;
  if (play.drag || play.stacks.some(s => play.present(s)) || companions.some(d => d.busy || d.visible)) return true;
  if (P.n > 0 || plows.length || S.frost > 0.004 || S.intensity > 0.002) return true;
  if (ledges.ground.peak > 0.02 || ledges.ground.rim?.sides.some(s => s.chunks.length > 0)) return true;
  for (const r of ledges.list) if (r.peak > 0.02) return true;
  return false;
}

// ------------------------------------------------------------------ loop
function needsHighRefresh(cursor, windows) {
  return repaint || S.sentHit || play.drag || stroke.run || stroke.sweeping ||
    cursor?.x !== S.cursor?.x || cursor?.y !== S.cursor?.y || windowsChanged(windows, ledges.windows) ||
    S.leaving || S.intro > 0 || S.bury > 0 || S.clearing > 0 || plows.length || play.stacks.some(s => s.fall) ||
    companions.some(d => d.events?.grab || d.events?.air || d.busy || d.walking || d.jump || d.reactions.current ||
      (d.events?.current && d.events.current.name !== 'idle'));
}

function renderScene() {
  renderer.render({
    windows: ledges.windows, roofs: ledges.list, ground: ledges.ground, plows, play, companions, P,
    frost: S.frost, spread: ice.spread, thaw: ice.thaw, battery: S.settings.quality === 'battery',
    time: S.time, clip: ledges.clip,
  });
}

function frame(ts) {
  if (!S.running) return;
  if (S.suspended) { S.running = false; return; }
  const nextFrame = requestAnimationFrame(frame);
  const q = quality();
  if (!S.lastTs) {
    S.lastTs = ts;
    pacer.reset(ts, q.cap || 60);
    return;
  }
  let dt = (ts - S.lastTs) / 1000;
  S.lastTs = ts;
  S.acc += dt;
  // 只有伙伴在空桌面待机时，低频检查鼠标，避免整屏持续高速重绘。
  if (!repaint && S.acc < 1 / 15 && dodo.visible && !dragged && !play.drag &&
      !P.n && !plows.length && !play.stacks.length && !S.frost && !S.clearing &&
      ledges.ground.peak <= 0.02 && targetIntensity() <= 0 &&
      companions.every(d => (!d.events?.current || d.events.current.name === 'idle') &&
        !d.busy && !d.walk && !d.jump && !d.reactions.current) &&
      ledges.list.every(r => r.peak <= 0.02 && Math.abs(r.vx) + Math.abs(r.vy) < 1)) return;
  if (ice.frozen && !repaint && !S.input && S.acc < 1 / FROZEN_FPS) return;
  if (q.cap && !pacer.due(ts)) return;
  const elapsed = S.acc;
  dt = Math.min(elapsed, 1 / 15);
  S.acc = 0;

  if (Math.abs((window.devicePixelRatio || 1) - S.lastDevicePR) > 0.01 || window.innerWidth !== S.W || window.innerHeight !== S.H) {
    S.lastDevicePR = window.devicePixelRatio || 1;
    layout();
  }

  // 静止停靠不持续提频，窗沿变化或任一伙伴互动时立即绘制。
  const cursor = S.cursor, windows = ledges.windows;
  const frameTime = ts / 1000;
  // 铺满后减少绘制，物理仍按小步长推进，避免积雪和铲车变慢。
  if (ice.frozen && elapsed > 1 / 15) {
    const half = Math.min(elapsed / 2, 1 / 15);
    step(half, elapsed / 2, frameTime - elapsed / 2);
    step(half, elapsed / 2, frameTime);
  } else step(dt, elapsed, frameTime);
  if (q.cap || pacer.due(ts, needsHighRefresh(cursor, windows))) {
    renderScene();
    repaint = false;
    S.fpsFrames++;
  }
  publishHit();
  if (S.snapshot) { debugSnapshot(S.snapshot); S.snapshot = null; }

  // stats / fps
  S.fpsT += elapsed;
  if (S.fpsT >= 1) {
    S.fps = S.fpsFrames / S.fpsT;
    S.fpsFrames = 0; S.fpsT = 0;
    let area = ledges.ground.mass || 0, maxDepth = 0;
    for (const r of ledges.list) { area += r.mass || 0; maxDepth = Math.max(maxDepth, r.peak || 0); }
    maxDepth = Math.max(maxDepth, ledges.ground.peak || 0);
    api.stats({ area, maxDepth, flakes: P.counts[T.FAR] + P.counts[T.MID] + P.counts[T.NEAR], plows: plows.length, fps: S.fps });
  }

  // go to sleep when there is nothing left to draw and nothing on its way
  if (!anythingVisible() && targetIntensity() <= 0) {
    renderer.render({ windows: [], roofs: [], ground: ledges.ground, plows: [], P, frost: 0, time: S.time, clip: ledges.clip });
    S.running = false;
    cancelAnimationFrame(nextFrame);
    if (!S.active) api.hideMe();
  }
}

// dev: composite the overlay over a stand-in desktop with the real window rectangles, for inspection
function debugSnapshot(file) {
  const c = document.createElement('canvas');
  c.width = canvas.width; c.height = canvas.height;
  const g = c.getContext('2d');
  const k = canvas.width / S.W;
  const bg = g.createLinearGradient(0, 0, 0, c.height);
  bg.addColorStop(0, '#2a3760'); bg.addColorStop(1, '#0c1226');
  g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
  const ws = ledges.windows.slice().reverse();
  for (const w of ws) {
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect((w.x + 4) * k, (w.y + 10) * k, w.w * k, w.h * k);
    g.fillStyle = w.z % 2 ? '#2b2c31' : '#eceef2';
    g.beginPath(); g.roundRect(w.x * k, w.y * k, w.w * k, w.h * k, 12 * k); g.fill();
    g.fillStyle = w.z % 2 ? '#38393f' : '#dfe1e6';
    g.fillRect(w.x * k, w.y * k + 10 * k, w.w * k, 28 * k);
    g.beginPath(); g.roundRect(w.x * k, w.y * k, w.w * k, 30 * k, [12 * k, 12 * k, 0, 0]); g.fill();
    g.fillStyle = '#888'; g.font = `${12 * k}px system-ui`; g.fillText(w.owner || String(w.id), (w.x + 70) * k, (w.y + 22) * k);
  }
  g.drawImage(canvas, 0, 0);
  api.snapshot(file, c.toDataURL('image/png'));
}

function start() {
  if (S.running || S.suspended || !renderer || renderer.gl.isContextLost()) return;
  S.running = true;
  S.lastTs = 0;
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot
async function boot() {
  try {
    renderer = new Renderer(canvas);
  } catch (e) {
    console.error('[雪栖] 雪景渲染器启动失败', e);
    return;
  }
  const init = await api.hello();
  S.display = init.display;
  S.epoch = init.epoch;
  S.suspended = init.suspended;
  S.settings = init.settings;
  dodo.character = S.settings.dodoCharacter;
  dark.character = 'dodo';
  S.active = init.runtime.active;
  S.idleSec = init.idle || 0;
  S.awake = init.awake;
  S.frostPreview = init.frostPreview;
  S.lastDevicePR = window.devicePixelRatio || 1;
  renderer.light = 0.5;
  if (!S.active) S.intro = 0;
  layout();

  api.on('overlay:command', onCommand);
  api.on('overlay:drag', onDrag);
  api.on('overlay:reset', ({ epoch, suspended }) => {
    resetInput();
    S.epoch = epoch;
    S.suspended = suspended;
    S.acc = S.lastTs = 0;
    if (suspended) for (const d of companions) d.stop();
    else start();
  });
  api.on('overlay:settings', (s) => {
    const q0 = S.settings.quality;
    if (S.settings.dodo !== s.dodo || dodo.character !== s.dodoCharacter) {
      if (dragged || companions.some(d => d.events && S.sentHit?.id === d.events.id)) resetInput();
      dodo.events?.reset();
      dodo.reactions.reset();
      dark.stop();
    }
    S.settings = s;
    // 换形象只改变绘制，保留脚下位置、已捧起的雪和飞行中的球。
    dodo.character = s.dodoCharacter;
    if (!s.dodo) dodo.stop();
    if (!interactive()) resetInput();
    if (s.quality !== q0) {
      pacer.reset(S.lastTs, quality().cap || 60);
      layout();
    }
    repaint = true;
    start();
  });
  api.on('overlay:idle', sample => {
    const wasIdle = idleFactor() > 0;
    const { idle, awake, input } = typeof sample === 'number' ? { idle: sample } : sample;
    S.input ||= input ?? (idle < S.idleSec);
    S.idleSec = idle;
    S.awake = awake;
    if (S.input && ice.visible) repaint = true;
    if (idleFactor() > 0 || wasIdle || ice.visible || S.frostPreview || (S.active && play.stacks.length)) start();
  });
  api.on('overlay:display', (d) => {
    resetInput();
    S.display = d;
    start();
    setTimeout(layout, 50);
  });
  window.addEventListener('resize', layout);
  window.addEventListener('blur', resetInput);
  window.addEventListener('pagehide', resetInput);
  canvas.addEventListener('webglcontextlost', () => { S.running = false; S.suspended = true; resetInput(); });

  // debugging hook (DevTools): window.__frost
  window.__frost = {
    S, ice, ledges, play, dodo, companions, stroke, P, get plows() { return plows; }, command: onCommand,
    // deterministic fast-forward for visual testing (works even when rAF is throttled)
    advance(seconds, dt = 1 / 60) {
      for (let t = 0; t < seconds; t += dt) step(dt);
      renderScene();
      publishHit();
      return { n: P.n, roofs: ledges.list.map((r) => +(r.peak || 0).toFixed(1)), ground: +(ledges.ground.peak || 0).toFixed(1), plows: plows.length };
    },
  };
  // 在注册 IPC 后解码，加载期间仍响应暂停、设置变更与退出。
  try {
    const clips = await originalClips();
    for (const d of companions) {
      d.events = new DodoEvents(d, clips);
      if (init.welcome && S.active && !S.suspended && S.settings.dodo &&
          dodo.character === 'dodo' && !d.busy && !S.leaving) d.events.play('appear');
    }
  } catch (error) {
    console.warn('[雪栖] 原作动画读取失败，保留雪地动作', error);
  }
  start();
}

boot();
