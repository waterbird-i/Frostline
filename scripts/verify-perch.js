'use strict';
// 只启动一个隐藏的离屏覆盖层。替换原生几何和光标输入，保留真实预加载、IPC、动画和 WebGL。
// electron scripts/verify-perch.js [源码目录或 app.asar] [输出目录]
const { app, BrowserWindow, ipcMain, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2] || '.');
const out = path.resolve(process.argv[3] || 'capture/perch');
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, 'profile-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.dock?.hide();
const scale = process.argv.includes('--retina') ? 2 : 1;
app.commandLine.appendSwitch('force-device-scale-factor', '1');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label) {
  const end = Date.now() + 6000;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(25);
  }
  throw Error('超时，未收到' + label);
}

async function main() {
  session.defaultSession.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'fixture-preload.js') });
  const win = new BrowserWindow({ width: 960 * scale, height: 580 * scale, useContentSize: true, show: false,
    focusable: false, frame: false, enableLargerThanScreen: true,
    webPreferences: { offscreen: true, zoomFactor: scale, sandbox: false, contextIsolation: true, nodeIntegration: false,
      preload: path.join(root, 'src/preload/overlay.js'), backgroundThrottling: false } });
  const wc = win.webContents;
  const js = code => wc.executeJavaScript(code);
  const send = (channel, data) => wc.send(channel, data);
  const settings = { ...require(path.join(root, 'src/shared/defaults.js')), snowfall: 0, frost: false };
  let origin, hit, image;
  ipcMain.handle('overlay:hello', async () => {
    origin = await js('({x:screenX,y:screenY,width:innerWidth,height:innerHeight})');
    const bounds = { ...origin, x: origin.x - 11, y: origin.y - 18, width: origin.width + 11, height: origin.height + 18 };
    return { display: { bounds, workArea: { ...bounds, y: bounds.y + 30 }, dock: null },
      epoch: 1, settings, runtime: { active: true } };
  });
  ipcMain.on('overlay:hit', (_, data) => { hit = data; });
  ipcMain.on('overlay:snapshot', (_, name, data) => { image = { name, data }; });
  wc.on('console-message', e => { if (e.level === 'error') console.error(e.message); });
  await win.loadFile(path.join(root, 'src/overlay/index.html'));
  await until(() => js('!!window.__frost?.dodo.events'), '原作动画');
  await js(`(() => {
    const f = window.__frost;
    f.S.running = false;
    f.S.intro = f.S.intensity = 0;
    f.P.clear();
    f.ledges.ground.h.fill(0);
    window.advance = t => {
      f.S.running = false;
      f.advance(t);
      const d = f.dodo;
      return { x: d.x, y: d.y,
        roof: d.events.perch?.roof.id, grabbed: !!d.events.grab, air: !!d.events.air, visible: d.visible };
    };
  })()`);
  assert.equal(win.isVisible(), false);
  assert.ok(await js('frost.nativeOk'));
  assert.equal(await js('devicePixelRatio'), scale);
  const at = ({ x, y, ...rest }) => ({ ...rest, x: origin.x + x, y: origin.y + y });
  const cursor = p => send('fixture:cursor', at(p));
  const windows = list => send('fixture:windows', list.map(at));
  const advance = (t = 1 / 60) => js('advance(' + t + ')');
  async function snapshot(name) {
    send('overlay:command', { type: 'snapshot', path: name });
    await until(() => image?.name === name, '离屏画面 ' + name);
    fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(image.data.split(',')[1], 'base64'));
    await js('__frost.S.running = false');
  }
  let token = 0;
  async function drag(x, foot, label) {
    const d = await advance();
    const grip = { x: d.x, y: d.y - 33 };
    cursor(grip);
    await advance();
    await until(() => hit?.id === Number.MAX_SAFE_INTEGER, 'dodo 命中');
    send('overlay:drag', { kind: 'down', ...grip, id: hit.id, token: ++token });
    assert.ok((await advance()).grabbed);
    const end = { x, y: foot - 33 };
    cursor(end);
    const moving = await advance(0.08);
    assert.ok(moving.grabbed && moving.air && Math.abs(moving.x - x) < 0.01);
    if (label) await snapshot(label);
    send('overlay:drag', { kind: 'up', ...end, id: Number.MAX_SAFE_INTEGER, token });
    cursor({ x: -999, y: -999 });
    const result = await advance(0.25);
    assert.ok(!result.grabbed);
    return result;
  }
  const a = { id: 13, owner: 'A', x: 90, y: 205, w: 500, h: 220 };
  const b = { id: 14, owner: 'B', x: 525, y: 335, w: 360, h: 175 };
  windows([a, b]);
  await advance(0.2);
  let d = await drag(215, 193, '01-drag');
  assert.equal(d.roof, a.id);
  await advance(2.3);
  await snapshot('02-perch');
  cursor({ x: 215, y: a.y + 1 });
  await advance();
  assert.equal(await js('__frost.S.sentHit'), null);
  windows([{ ...a, x: 175, w: 400, y: 160 }, b]);
  d = await advance();
  assert.deepEqual([d.x, d.y], [275, 160]);
  await snapshot('03-follow');
  d = await drag(750, b.y + 33);
  assert.equal(d.roof, b.id);
  await advance(2.3);
  await snapshot('04-switch');
  d = await drag(350, 382);
  assert.ok(d.air && !d.roof);
  await advance(1);
  d = await drag(750, b.y);
  assert.equal(d.roof, b.id);
  windows([]);
  d = await advance(0.15);
  assert.ok(d.air && !d.roof && d.y > b.y);
  await snapshot('05-detach');
  d = await advance(3);
  assert.ok(d.visible && !d.air && !d.roof && d.y === origin.height);
  await snapshot('06-ground');
  windows([{ ...b, x: 170, y: 485 }, { ...a, y: 390, h: 80 }]);
  await advance();
  d = await drag(300, 80);
  assert.ok(d.air && !d.roof && d.y > 80 && d.y < 390);
  d = await advance(0.5);
  assert.equal(d.roof, a.id);
  assert.equal(d.y, 390);
  await snapshot('07-high');
  assert.equal(win.isVisible(), false);
  console.log('模拟输入与窗口通过，拖动、停靠、标题栏穿透、移动缩放、换窗、拖离、关窗回落、高处松手落到首扇窗。', scale, '×');
}

app.whenReady().then(main).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
setTimeout(() => app.exit(1), 45000).unref();
