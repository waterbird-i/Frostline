'use strict';
const path = require('node:path');

const inside = (p, rect) => p.x >= rect.x && p.y >= rect.y && p.x < rect.x + rect.width && p.y < rect.y + rect.height;
const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

const DODO_HIT = Number.MAX_SAFE_INTEGER;
const isDodo = id => id === DODO_HIT || id === DODO_HIT - 1;

// 保留指针所在的可见部分。角色贴边时，不能因鞋底热区伸进 Dock 而丢掉整个命中窗。
function visibleRect(rect, bounds, area, top, obstacles, p) {
  let x = Math.max(rect.x, bounds.x, area.x), y = Math.max(rect.y, bounds.y, area.y, top);
  let right = Math.min(rect.x + rect.width, bounds.x + bounds.width, area.x + area.width);
  let bottom = Math.min(rect.y + rect.height, bounds.y + bounds.height, area.y + area.height);
  for (const o of obstacles) {
    if (!o || !overlaps({ x, y, width: right - x, height: bottom - y }, o)) continue;
    if (p.y < o.y) bottom = o.y;
    else if (p.y >= o.y + o.height) y = o.y + o.height;
    else if (p.x < o.x) right = o.x;
    else if (p.x >= o.x + o.width) x = o.x + o.width;
    else return null;
  }
  return { x, y, width: right - x, height: bottom - y };
}

// 全屏窗口始终穿透；雪球和角色共用一个无焦点的局部命中窗。
class BallHit {
  constructor({ BrowserWindow, screen, enabled, panelBounds, now = Date.now, instantPanel = require('../native/instant-panel') }) {
    this.BrowserWindow = BrowserWindow;
    this.screen = screen;
    this.instantPanel = instantPanel;
    this.enabled = enabled;
    this.panelBounds = panelBounds;
    this.now = now;
    this.serial = 0;
    this.lease = null;
    this.win = null;
    this.ready = false;
    this.retryAt = this.retryDelay = 0;
  }

  create() {
    if (this.win || this.disabled || this.now() < this.retryAt) return;
    const mac = process.platform === 'darwin';
    const win = this.win = new this.BrowserWindow({
      width: 8, height: 8, show: false, frame: false, transparent: true, hasShadow: false,
      focusable: false, acceptFirstMouse: true, skipTaskbar: true, roundedCorners: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      type: mac ? 'panel' : 'toolbar', alwaysOnTop: true,
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
        preload: path.join(__dirname, '../preload/ball-hit.js'),
      },
    });
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    if (mac) {
      win.setHiddenInMissionControl(true);
      try { this.onSpace = this.instantPanel(win); } catch (error) {
        // 原生命中不可用时保留全屏穿透，不启用拖拽。
        console.warn('[雪栖] 无法启用雪球拖动', error.message);
        this.disabled = true;
        this.dispose();
        return;
      }
    }
    const lost = () => { if (this.win === win) this.drop(); };
    const discard = () => { if (this.win === win) this.retire(); };
    win.on('blur', lost);
    win.on('hide', lost);
    win.on('closed', discard);
    win.on('unresponsive', discard);
    win.webContents.on('render-process-gone', discard);
    win.webContents.on('will-navigate', e => { e.preventDefault(); discard(); });
    win.webContents.once('did-finish-load', () => { if (this.win === win) this.ready = true; });
    win.loadFile(path.join(__dirname, '../overlay/ball-hit.html')).catch(discard);
  }

  allowed(o) {
    return this.enabled(o) && !o.win.isDestroyed() && o.win.isVisible() && !o.win.webContents.isDestroyed();
  }

  point(o, draggingDodo = false) {
    const p = this.screen.getCursorScreenPoint();
    const bounds = o.win.getContentBounds();
    if (!inside(p, bounds) || !inside(p, o.display.bounds)) return null;
    const panel = this.panelBounds();
    if (!draggingDodo && ((panel && inside(p, panel)) || (o.dock && inside(p, o.dock)))) return null;
    return { x: p.x - bounds.x, y: p.y - bounds.y };
  }

  update(o, data) {
    if (!o || data?.epoch !== o.epoch) return;
    const lease = this.lease;
    if (!this.allowed(o)) return this.drop(o);
    if (lease?.down) {
      if (lease.owner !== o) return;
      if (!data.id && (!isDodo(lease.id) || data.token === lease.token)) return this.drop(o);
      if (lease.id === data.id && data.token === lease.token) lease.seen = this.now();
      return;
    }
    if (!data.id) return this.drop(o);
    if (data.token != null) return;
    const { id, x, y, half, width, height } = data;
    const dodo = isDodo(id);
    if (![id, x, y].every(Number.isSafeInteger) || id <= 0) return this.drop(o);
    if (dodo ? ![width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 104)
      : !Number.isSafeInteger(half) || half < 3 || half > 19) return this.drop(o);
    const bounds = o.win.getContentBounds();
    const panel = this.panelBounds();
    const p = this.screen.getCursorScreenPoint();
    const area = o.dock ? o.display.bounds : o.display.workArea;
    const rect = dodo ? visibleRect({ x: bounds.x + x, y: bounds.y + y, width, height },
      bounds, area, o.display.workArea.y, [o.dock, panel], p)
      : { x: bounds.x + x - half, y: bounds.y + y - half, width: half * 2, height: half * 2 };
    if (!rect) return this.drop(o);
    const end = { x: rect.x + rect.width - 1, y: rect.y + rect.height - 1 };
    if (!inside(p, rect) || !inside(rect, bounds) || !inside(end, bounds) ||
      !inside(rect, area) || !inside(end, area) || rect.y < o.display.workArea.y ||
      (o.dock && overlaps(rect, o.dock)) || (panel && overlaps(rect, panel))) {
      return this.drop(o);
    }
    this.create();
    if (!this.ready) return;
    if (lease && (lease.owner !== o || lease.id !== id)) this.drop();
    if (!this.lease) {
      this.lease = { owner: o, token: ++this.serial, id, pulse: this.now() };
      this.win.webContents.send('ball:arm', this.lease.token);
      this.timer = setInterval(() => this.check(), 50);
    }
    const active = this.lease;
    active.seen = this.now();
    if (active.rect?.x === rect.x && active.rect.y === rect.y && active.rect.width === rect.width && active.rect.height === rect.height) return;
    active.rect = rect;
    const win = this.win;
    win.setBounds(rect);
    if (!win.isVisible()) win.showInactive();
    if (this.lease !== active) return;
    // 旧 Space 的隐藏窗口也可能再次被选中。确认实际显示在当前空间后才能开启命中。
    if (!this.onCurrentSpace()) return this.retire();
    // 部分系统会改写窗口尺寸或位置。绝不让实际拦截范围越出热区。
    const actual = win.getBounds();
    if (!Object.keys(rect).every(k => actual[k] === rect[k]) || win.isFocused()) return this.drop();
    win.setIgnoreMouseEvents(false);
    this.retryAt = this.retryDelay = 0;
  }

  input(sender, kind, token) {
    const l = this.lease;
    if (!l || sender !== this.win?.webContents || token !== l.token) return;
    if (this.now() - l.pulse > 420) return this.dispose();
    if (!this.onCurrentSpace()) return this.retire();
    if (!this.live(l)) return this.drop();
    const p = this.point(l.owner, l.down && isDodo(l.id));
    if (!p || kind === 'cancel') return this.drop();
    if (kind === 'down' && !l.down) {
      if (!inside(this.screen.getCursorScreenPoint(), l.rect)) return this.drop();
      l.down = true;
      l.since = l.pulse = this.now();
      this.notify(l, 'down', p);
    } else if (kind === 'pulse') {
      l.pulse = this.now();
    } else if (kind === 'up' && l.down) {
      this.notify(l, 'up', p);
      l.down = false;
      this.drop();
    }
  }

  notify(l, kind, point) {
    const win = l.owner.win;
    if (!win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isCrashed?.()) {
      win.webContents.send('overlay:drag', { kind, token: l.token, id: l.id, ...point });
    }
  }

  onCurrentSpace() {
    return this.win && !this.win.isDestroyed() && this.win.isVisible() && (!this.onSpace || this.onSpace());
  }

  retire() {
    // 不把旧面板带到新 Space。系统持续拒绝显示时只在有效悬停时重试，最多每两秒一次。
    this.retryDelay = Math.min(2000, this.retryDelay ? this.retryDelay * 2 : 250);
    this.retryAt = this.now() + this.retryDelay;
    this.dispose();
  }

  live(l) {
    const now = this.now();
    return this.allowed(l.owner) && now - l.seen <= 420 && (!l.down || now - l.since <= 30000);
  }

  check() {
    const l = this.lease;
    if (!l) return;
    // 不复用已经失去心跳的局部进程，否则下一帧悬停又会激活同一个失联窗口。
    if (this.now() - l.pulse > 420) return this.dispose();
    if (!this.onCurrentSpace()) return this.retire();
    if (!this.live(l) || !this.point(l.owner, l.down && isDodo(l.id)) ||
        (!l.down && !inside(this.screen.getCursorScreenPoint(), l.rect))) this.drop();
  }

  drop(owner) {
    const l = this.lease;
    if (!l || (owner && l.owner !== owner)) return;
    this.lease = null;
    clearInterval(this.timer);
    const win = this.win;
    if (win && !win.isDestroyed()) {
      win.setIgnoreMouseEvents(true);
      win.hide();
      if (!win.webContents.isDestroyed() && !win.webContents.isCrashed?.()) win.webContents.send('ball:arm', 0);
    }
    if (l.down) this.notify(l, 'cancel');
  }

  dispose() {
    this.drop();
    const win = this.win;
    this.win = null;
    this.ready = false;
    this.onSpace = null;
    if (win && !win.isDestroyed()) win.destroy();
  }
}

module.exports = { BallHit, isDodo };
