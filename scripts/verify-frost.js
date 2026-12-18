'use strict';
// 在隔离的 Electron 会话加载真实主进程与覆盖层，只模拟空闲时间、窗口和光标。
const { app, BrowserWindow, session, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(process.argv[2] || '.');
const out = path.resolve(process.argv[3] || 'capture/frost');
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, 'bench-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
  autoUpdate: false, quality: 'high', dodo: false, snowfall: 0.42, idleBoost: false,
}));
fs.writeFileSync(path.join(profile, 'state.json'), JSON.stringify({ firstRun: false }));
const native = require(path.join(root, 'src/native/idle'));
let lastInput = performance.now() - 730000;
native.seconds = () => (performance.now() - lastInput) / 1000;
let awake = false;
native.displayAwake = () => awake;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, timeout = 5000) {
  const start = performance.now();
  while (!await fn()) {
    if (performance.now() - start > timeout) throw Error('超时 ' + fn.toString());
    await wait(20);
  }
}

app.on('browser-window-created', (_, win) => {
  win.setOpacity(0);
  win.webContents.on('console-message', e => { if (e.level === 'error') console.error(e.message); });
});
app.whenReady().then(() => {
  session.defaultSession.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'fixture-preload.js') });
  require(path.join(root, 'src/native')).dockHitTest = () => () => false;
});
require(path.join(root, 'src/main/main.js'));

async function benchmark() {
  let overlays;
  const displays = screen.getAllDisplays().length;
  await until(() => {
    overlays = BrowserWindow.getAllWindows().filter(w => w.webContents.getURL().includes('/overlay/index.html'));
    return overlays.length === displays;
  });
  const js = code => Promise.all(overlays.map(o => o.webContents.executeJavaScript(code)));
  const everyScreen = async code => (await js(code)).every(Boolean);
  const waitFrame = condition => js(`new Promise((resolve, reject) => {
    const tick = () => ${condition} ? resolve(true) : requestAnimationFrame(tick);
    tick();
    setTimeout(() => reject(Error('等待霜面动画超时')), 5000);
  })`);
  await until(() => everyScreen('!!window.__frost?.ice.frozen'));
  await js('__frost.S.intro = 0');
  const report = {
    displays,
    resolution: await js('[innerWidth,innerHeight,devicePixelRatio]'),
    measurements: [],
  };
  const renderers = overlays.map(o => o.webContents.getOSProcessId());
  const read = () => {
    const cpu = {};
    for (const m of app.getAppMetrics()) {
      const name = renderers.includes(m.pid) ? 'overlay' : m.type;
      if (['Browser', 'GPU', 'overlay'].includes(name)) cpu[name] = (cpu[name] || 0) + m.cpu.cumulativeCPUUsage;
    }
    return { time: performance.now(), cpu };
  };
  const diff = (a, b) => {
    assert.ok('overlay' in a.cpu && 'Browser' in a.cpu);
    const result = { ms: Math.round(b.time - a.time) };
    for (const key of Object.keys(a.cpu)) {
      result[key] = +((b.cpu[key] - a.cpu[key]) * 100000 / (b.time - a.time)).toFixed(2);
      assert.ok(Number.isFinite(result[key]));
    }
    return result;
  };

  for (let round = 0; round < 3; round++) {
    lastInput = performance.now() - 730000;
    await until(() => everyScreen('__frost.ice.frozen'));
    await wait(2200);
    const start = read();
    await wait(3500);
    const frozen = diff(start, read());
    const fps = await js('__frost.S.fps');
    assert.ok(fps.every(rate => rate > 0 && rate <= 10));
    lastInput = performance.now();
    await waitFrame('__frost.ice.thaw > 0');
    const thawStart = read();
    await waitFrame('!__frost.ice.visible');
    const thaw = diff(thawStart, read());
    const response = Math.round(thawStart.time - lastInput);
    console.log({ frozen, fps, response, thaw });
    assert.ok(response < 500);
    assert.ok(thaw.ms > 3200 && thaw.ms < 3750);
    report.measurements.push({ frozen, fps, response, thaw });
  }
  // 先用全屏窗口限制各屏，再用模拟断言接管，验证保护解除时不补画整屏。
  for (const o of overlays) {
    const b = screen.getDisplayMatching(o.getBounds()).bounds;
    o.webContents.send('fixture:windows', [{ id: 1, x: b.x, y: b.y, w: b.width, h: b.height }]);
  }
  lastInput = performance.now() - 730000;
  await until(() => everyScreen('__frost.ice.visible && !__frost.ice.spread'));
  awake = true;
  await until(() => everyScreen('__frost.S.awake'));
  for (const o of overlays) o.webContents.send('fixture:windows', []);
  await wait(400);
  assert.ok(await everyScreen('__frost.ice.visible && !__frost.ice.spread'));
  awake = false;
  await until(() => everyScreen('__frost.ice.spread > 0 && __frost.ice.spread < 0.02'));
  console.log('双屏模拟全屏与显示器电源断言保护通过');
  fs.writeFileSync(path.join(out, 'cpu.json'), JSON.stringify(report, null, 2));
  console.log(report.resolution, report.displays);
}
app.whenReady().then(benchmark).then(() => app.exit(0), e => { console.error(e); app.exit(1); });
