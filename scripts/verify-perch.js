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
      return f.companions.map(d => ({ x: d.x, y: d.y, id: d.events.id,
        roof: d.events.perch?.roof.id, grabbed: !!d.events.grab, air: !!d.events.air, visible: d.visible }));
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
  async function drag(index, x, foot, label) {
    const d = (await advance())[index];
    const grip = { x: d.x, y: d.y - 33 };
    cursor(grip);
    await advance();
    await until(() => hit?.id === d.id, '伙伴命中 ' + index);
    send('overlay:drag', { kind: 'down', ...grip, id: hit.id, token: ++token });
    assert.ok((await advance())[index].grabbed);
    const end = { x, y: foot - 33 };
    cursor(end);
    const moving = (await advance(0.08))[index];
    assert.ok(moving.grabbed && moving.air && Math.abs(moving.x - x) < 0.01);
    if (label) await snapshot(label);
    send('overlay:drag', { kind: 'up', ...end, id: d.id, token });
    cursor({ x: -999, y: -999 });
    const pair = await advance(0.25);
    assert.ok(!pair[index].grabbed);
    return pair;
  }
  const a = { id: 13, owner: '备忘录', x: 90, y: 205, w: 500, h: 220 };
  const b = { id: 14, owner: '音乐', x: 525, y: 335, w: 360, h: 175 };
  windows([a, b]);
  await advance(0.2);
  let pair = await drag(0, 215, 193, '01-drag');
  assert.equal(pair[0].roof, a.id);
  pair = await drag(1, 465, a.y + 33);
  assert.deepEqual(pair.map(d => [d.roof, d.y]), [[13, 205], [13, 205]]);
  await advance(2.3);
  await snapshot('02-together');
  cursor({ x: 215, y: a.y + 1 });
  await advance();
  assert.equal(await js('__frost.S.sentHit'), null);
  windows([{ ...a, x: 175, w: 400, y: 160 }, b]);
  pair = await advance();
  assert.deepEqual(pair.map(d => [d.x, d.y]), [[275, 160], [475, 160]]);
  await snapshot('03-follow');
  pair = await drag(1, 750, 335);
  assert.deepEqual(pair.map(d => d.roof), [13, 14]);
  await advance(2.3);
  await snapshot('04-switch');
  pair = await drag(0, 350, 382);
  assert.ok(pair[0].air && !pair[0].roof && pair[1].roof === 14);
  await advance(1);
  windows([]);
  pair = await advance(0.15);
  assert.ok(pair[1].air && !pair[1].roof && pair[1].y > b.y);
  await snapshot('05-detach');
  pair = await advance(3);
  assert.ok(pair.every(d => d.visible && !d.air && !d.roof && d.y === origin.height));
  await snapshot('06-ground');
  send('overlay:settings', { ...settings, dodoCharacter: 'bird' });
  pair = await advance();
  assert.ok(!pair[1].visible);
  assert.equal(win.isVisible(), false);
  console.log('离屏验证通过，双角色命中、松手吸附、标题栏穿透、移动缩放、换窗、拖离、关窗回落和切换伙伴。');
  console.log('覆盖层', origin.width, '×', origin.height, 'DIP，像素比', await js('devicePixelRatio'), '。画面保存在', out);
}

app.whenReady().then(main).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
setTimeout(() => app.exit(1), 45000).unref();
