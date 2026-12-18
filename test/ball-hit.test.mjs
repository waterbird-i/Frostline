import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BallHit } from '../src/main/ball-hit.js';

class Window extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.visible = false;
    this.dead = false;
    this.messages = [];
    this.webContents = Object.assign(new EventEmitter(), {
      send: (...args) => this.messages.push(args),
      isDestroyed: () => this.dead,
    });
  }
  setIgnoreMouseEvents(on) { this.ignored = on; }
  setAlwaysOnTop() {}
  setHiddenInMissionControl() {}
  setBounds(bounds) { this.bounds = bounds; }
  getBounds() { return this.bounds; }
  getContentBounds() { return this.bounds; }
  isVisible() { return this.visible; }
  isDestroyed() { return this.dead; }
  isFocused() { return false; }
  showInactive() { this.visible = true; }
  hide() { this.visible = false; this.emit('hide'); }
  destroy() { this.dead = true; this.emit('closed'); }
  async loadFile() { this.webContents.emit('did-finish-load'); }
}

function setup(t) {
  const bounds = { x: -1800, y: 210, width: 1800, height: 960 };
  const win = new Window();
  const o = { win, epoch: 4, display: { bounds, workArea: { ...bounds, height: 900 } } };
  win.setBounds({ ...bounds, y: 225, height: 945 });
  win.showInactive(); win.setIgnoreMouseEvents(true);
  const clock = { t: 1000, enabled: true, point: { x: -1460, y: 605 }, panel: null };
  const screen = { getCursorScreenPoint: () => clock.point };
  const hit = new BallHit({ BrowserWindow: Window, instantPanel() {}, screen, enabled: () => clock.enabled, panelBounds: () => clock.panel, now: () => clock.t });
  t.after(() => hit.dispose());
  const target = { id: 9, x: 340, y: 380, half: 14, epoch: 4 };
  const update = (change = {}) => hit.update(o, { ...target, ...change });
  const input = kind => hit.input(hit.win.webContents, kind, hit.lease?.token);
  return { hit, clock, o, win, update, input };
}

test('整屏始终穿透，局部窗口复用、无焦点，坐标以实际内容原点换算', t => {
  const { hit, clock, win, update, input } = setup(t);
  update();
  const local = hit.win;
  assert.equal(local.options.focusable, false);
  assert.equal(local.options.webPreferences.sandbox, true);
  assert.deepEqual(local.bounds, { x: -1474, y: 591, width: 28, height: 28 });
  const first = hit.lease.token;
  hit.input(win.webContents, 'down', first);
  hit.input(local.webContents, 'down', first + 1);
  assert.equal(win.messages.length, 0);
  input('down');
  assert.equal(win.messages[0][1].kind, 'down');
  clock.point = { x: -520, y: 512 };
  input('up');
  assert.deepEqual(win.messages[1][1], { kind: 'up', token: first, id: 9, x: 1280, y: 287 });
  assert.equal(hit.lease, null);
  assert.ok(local.ignored && !local.visible && win.ignored);
  update({ x: 1280, y: 287, id: 15 });
  assert.equal(hit.win, local);
  assert.notEqual(hit.lease.token, first);
});

test('实测 Dock 两侧可拖，中心、边缘交叠、菜单栏和未确认区域均穿透', t => {
  const { hit, o, update, clock } = setup(t);
  o.dock = { edge: 'bottom', x: -1433, y: 1110, width: 1030, height: 60 };
  o.display.workArea.y = 250;
  for (const [x, y, allowed] of [[-1560, 1140, true], [-260, 1140, true], [-860, 1140, false],
    [-1440, 1140, false], [-397, 1140, false], [-860, 1100, false], [-860, 248, false]]) {
    clock.point = { x, y };
    update({ x: x + 1800, y: y - 225 });
    assert.equal(!!hit.lease, allowed);
    hit.drop();
  }
  o.dock = null;
  o.display.workArea.height = 860;
  clock.point = { x: -1560, y: 1140 };
  update({ x: 240, y: 915 });
  assert.equal(hit.lease, null);
});

test('拒绝越界、非整数、超大、旧帧、面板和 Dock 命中', t => {
  const { hit, clock, update } = setup(t);
  for (const change of [{ half: 128 }, { x: NaN }, { y: 380.5 }, { epoch: 2 }, { id: -1 }, { x: 200 }]) {
    update(change);
    assert.equal(hit.lease, null);
  }
  clock.panel = { x: -1450, y: 600, width: 380, height: 700 };
  update(); assert.equal(hit.lease, null);
  clock.panel = null; clock.point.y = 1109;
  update({ y: 884 }); assert.equal(hit.lease, null);
});

test('dodo 矩形随角色贴屏、贴 Dock 裁剪，窗口外穿透，拖出后继续捕获', t => {
  const { hit, o, win, clock, update, input } = setup(t);
  const box = { id: Number.MAX_SAFE_INTEGER, x: 545, y: 820, width: 76, height: 73 };
  o.dock = { x: -1433, y: 1110, width: 1030, height: 60 };
  clock.point = { x: -1222, y: 1109 };
  update(box);
  assert.deepEqual(hit.lease.rect, { x: -1255, y: 1045, width: 76, height: 65 });
  assert(win.ignored && !hit.win.ignored);
  clock.point.x = -1179;
  hit.check();
  assert(!hit.lease && hit.win.ignored);
  clock.point = { x: -1222, y: 1110 };
  update(box);
  assert(!hit.lease);
  clock.point = { x: -1799, y: 1168 };
  update({ ...box, x: -9, y: 882 });
  assert.deepEqual(hit.lease.rect, { x: -1800, y: 1107, width: 67, height: 63 });
  input('down');
  clock.point = { x: -1000, y: 1119 };
  update({ id: undefined });
  hit.check();
  assert(hit.lease.down);
  input('up');
  assert.equal(win.messages.at(-1)[1].kind, 'up');
  assert(!hit.lease && hit.win.ignored);
});

test('dodo 矩形上限不能借给雪球，尺寸变化、失去捕获和重新命中均可恢复', t => {
  const { hit, win, update, input } = setup(t);
  const box = { id: Number.MAX_SAFE_INTEGER, x: 305, y: 345, width: 70, height: 72 };
  for (const change of [{ width: 120 }, { height: 65.5 }, { width: -2 }, { id: 2, half: 32 }]) {
    update({ ...box, ...change });
    assert.equal(hit.lease, null);
  }
  update(box);
  update({ ...box, height: 61 });
  assert.equal(hit.win.getBounds().height, 61);
  input('down');
  input('cancel');
  update(box);
  input('down');
  input('up');
  assert.deepEqual(win.messages.map(([, e]) => e.kind), ['down', 'cancel', 'down', 'up']);
});

test('两只 dodo 各自命中，共用局部窗，过期令牌不能抢走另一只的拖拽', t => {
  const { hit, win, update, input } = setup(t);
  const white = Number.MAX_SAFE_INTEGER, black = white - 1;
  const box = { id: white, x: 305, y: 345, width: 70, height: 72 };
  update(box);
  const old = hit.lease.token, local = hit.win;
  update({ ...box, id: black });
  assert.equal(hit.win, local);
  hit.input(local.webContents, 'down', old);
  assert.ok(!hit.lease.down);
  input('down');
  update({ id: undefined });
  update(box);
  assert.equal(hit.lease.id, black);
  input('up');
  assert.deepEqual(win.messages.map(([, e]) => [e.kind, e.id]), [['down', black], ['up', black]]);
  update({ ...box, id: black - 1, half: undefined });
  assert.ok(!hit.lease && local.ignored);
});

for (const reason of ['blur', 'hide', 'unresponsive', 'render-process-gone', 'cancel', 'stale', 'no-pulse', 'off', 'cross', 'panel', 'space', 'clear', 'exit']) {
  test('命中撤销且不合成 · ' + reason, t => {
    const { hit, clock, o, win, update, input } = setup(t);
    update(); input('down');
    const local = hit.win;
    const token = hit.lease.token;
    switch (reason) {
      case 'render-process-gone': local.webContents.emit(reason); break;
      case 'cancel': input('cancel'); break;
      case 'stale': clock.t += 460; input('pulse'); break;
      case 'no-pulse': clock.t += 460; update({ token }); hit.check(); break;
      case 'off': clock.enabled = false; hit.check(); break;
      case 'cross': clock.point.x = 1; input('up'); break;
      case 'space': hit.onSpace = () => false; hit.check(); break;
      case 'panel': clock.panel = { ...clock.point, width: 380, height: 700 }; hit.check(); break;
      case 'clear': hit.drop(o); o.epoch++; update(); break;
      case 'exit': hit.dispose(); break;
      default: local.emit(reason);
    }
    hit.input(local.webContents, 'up', token);
    assert.equal(hit.lease, null);
    assert.ok(local.ignored && !local.visible && win.ignored);
    assert.deepEqual(win.messages.map(([, e]) => e.kind), ['down', 'cancel']);
  });
}

test('局部窗口在按下前就失联也会撤销，后续使用新的窗口', t => {
  const { hit, update, clock } = setup(t);
  update();
  const old = hit.win;
  clock.t += 500;
  update();
  hit.check();
  assert.equal(hit.lease, null);
  assert.ok(old.dead && old.ignored);
  update();
  assert.notEqual(hit.win, old);
});

test('长按失联上限只取消，不合成；重新激活后拒绝旧令牌', t => {
  const { hit, clock, update, win, input } = setup(t);
  update(); input('down');
  const old = hit.lease.token;
  for (let i = 0; i < 101; i++) {
    clock.t += 300;
    update({ token: old });
    input('pulse');
  }
  assert.equal(hit.lease, null);
  update(); input('down');
  hit.input(hit.win.webContents, 'up', old);
  assert.equal(hit.lease.down, true);
  assert.deepEqual(win.messages.map(([, e]) => e.kind), ['down', 'cancel', 'down']);
});

function spaceFixture(t) {
  const fixture = setup(t);
  const { hit, clock } = fixture;
  Object.assign(clock, { space: 1, canShow: true, active: true });
  const created = [];
  hit.BrowserWindow = class extends Window {
    constructor(options) {
      super(options);
      this.space = clock.space;
      created.push(this);
    }
    showInactive() {
      // 只模拟系统返回值，不改变真实 Space。旧面板在其他空间重新显示，仍归原空间所有。
      hit.onSpace = () => clock.active && this.space === clock.space;
      if (clock.canShow) super.showInactive();
    }
    setIgnoreMouseEvents(ignore) {
      if (!ignore && (!clock.active || this.space !== clock.space || !this.visible)) this.badArm = true;
      super.setIgnoreMouseEvents(ignore);
    }
  };
  return { ...fixture, created };
}

for (const during of ['check', 'up', 'hidden']) {
  test('换 Space 后取消旧命中，新面板能拖放且忽略旧消息 · ' + during, t => {
    const { hit, clock, created, update, input, win } = spaceFixture(t);
    update();
    const old = hit.win, token = hit.lease.token;
    if (during === 'hidden') hit.drop();
    else input('down');
    clock.space++;
    if (during === 'check') hit.check();
    if (during === 'up') input('up');
    if (during === 'hidden') update();
    assert.equal(hit.lease, null);
    assert.ok(old.ignored && old.dead && !old.badArm);
    const expected = during === 'hidden' ? [] : ['down', 'cancel'];
    assert.deepEqual(win.messages.map(([, e]) => e.kind), expected);
    clock.t += 2200;
    for (const change of [{ epoch: 3 }, { token }, { x: 995 }, { id: 0 }]) update(change);
    assert.equal(created.length, 1);
    update();
    const current = hit.win;
    assert.notEqual(current, old);
    input('down');
    old.emit('closed'); old.emit('blur'); old.webContents.emit('render-process-gone');
    hit.input(old.webContents, 'up', token);
    hit.input(current.webContents, 'up', token);
    update({ token });
    assert.ok(hit.lease.down && hit.win === current && !current.ignored && win.ignored);
    input('up');
    assert.deepEqual(win.messages.map(([, e]) => e.kind), [...expected, 'down', 'up']);
    assert.ok(current.ignored && !current.visible);
  });
}

for (const problem of ['active', 'canShow']) {
  test('Space 持续不可用时限制建窗，恢复显示后重新命中 · ' + problem, t => {
    const { hit, clock, created, update, input, win } = spaceFixture(t);
    clock[problem] = false;
    for (let i = 0; i < 600; i++) {
      update();
      hit.check();
      clock.t += 1000 / 60;
    }
    assert.ok(created.length > 0 && created.length <= 8, '10 秒内建窗 ' + created.length + ' 次');
    assert.ok(created.every(w => w.dead && w.ignored && !w.badArm));
    assert.equal(hit.lease, null);
    assert.equal(win.messages.length, 0);
    clock[problem] = true;
    clock.t += 2200;
    update(); input('down'); input('up');
    assert.deepEqual(win.messages.map(([, e]) => e.kind), ['down', 'up']);
    assert.ok(win.ignored);
  });
}
