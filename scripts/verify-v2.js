'use strict';
// 用法：electron scripts/verify-v2.js [源码目录或 app.asar] [输出目录]
// 仅对本进程窗口使用 sendInputEvent，不发出系统点击，不采集真实桌面。
const { app, BrowserWindow, session, screen, ipcMain, powerMonitor } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(process.argv[2] || '.');
const out = path.resolve(process.argv[3] || 'capture/v2/verification');
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, 'profile-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
fs.writeFileSync(path.join(profile, 'state.json'), JSON.stringify({ firstRun: false }));
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ snowfall: 0, idleBoost: false }));
const pkg = require(path.join(root, 'package.json'));
app.setName(pkg.productName);
app.getVersion = () => pkg.version;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label, timeout = 4000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await wait(45);
  }
  throw Error('超时：' + label);
}
const windows = () => BrowserWindow.getAllWindows();
const find = part => windows().find(w => w.webContents.getURL().includes(part));
const events = [], ignored = new Map();
let probe;
let cursor = { x: -999, y: -999 };
app.on('browser-window-created', (_, win) => {
  const ignore = win.setIgnoreMouseEvents.bind(win);
  win.setIgnoreMouseEvents = flag => { ignored.set(win, flag); ignore(flag); };
  win.webContents.on('console-message', e => {
    if (e.level === 'error') console.error('页面错误', e.message);
  });
  // 隔离运行，不把降雪显示到实际桌面。局部窗口保留原尺寸及真实命中开关。
  if (win.getSize()[0] > 400 && !win.isFocusable()) win.setOpacity(0);
});
app.whenReady().then(() => {
  session.defaultSession.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'fixture-preload.js') });
  if (process.platform === 'darwin') probe = require('./mac-hit-probe')(screen, require(path.join(root, 'src/native')).cursor);
  screen.getCursorScreenPoint = () => cursor;
  ipcMain.on('ball:input', (_e, type) => { if (type !== 'pulse') events.push(type); });
}).catch(e => { console.error('测试环境初始化失败', e); app.exit(1); });
require(path.join(root, pkg.main));

async function main() {
  const primary = screen.getPrimaryDisplay();
  const overlay = await until(() => windows().find(w => w.webContents.getURL().includes('/overlay/index.html') &&
    screen.getDisplayMatching(w.getBounds()).id === primary.id), '主屏真实覆盖层');
  cursor = { x: primary.bounds.x + 125, y: primary.bounds.y + 200 };
  const panel = await until(() => find('/panel/index.html'), '真实面板');
  const js = code => panel.webContents.executeJavaScript(code);
  const snow = code => overlay.webContents.executeJavaScript(code);
  const click = async selector => {
    await js('document.querySelector(' + JSON.stringify(selector) + ').click()');
    await wait(135);
  };
  await until(() => snow('!!window.__frost'), 'WebGL2');
  await until(() => js('document.querySelector("#ver").textContent.includes("0.2.0")'), '版本号');
  assert.equal(await snow('__frost.dodo.character'), 'dodo');
  await click('#open-book');
  assert.equal(await js('document.querySelectorAll("#actions button").length'), 14);
  assert.deepEqual(await js('[...document.querySelectorAll("#actions [data-group]")].map(b=>b.textContent)'),
    ['小步走', '哼歌走', '并脚跳', '脚背挑球', '脑门顶球', '天线弹球', '铲车来了', '雪球靠近', '雪人诞生']);
  await click('[data-v=bird]');
  await until(() => snow('__frost.dodo.character==="bird"'), '切换到渡渡鸟');
  assert.equal(await js('document.querySelectorAll("#actions button").length'), 4);
  await click('[data-v=dodo]');
  await until(() => snow('__frost.dodo.character==="dodo"'), '切换回 dodo');
  await click('[data-tab=snow]');
  assert.equal(overlay.isFocusable(), false);
  assert.equal(ignored.get(overlay), true);
  assert.equal(await snow('frost.nativeOk'), true);
  await until(() => snow('__frost.ledges.ground.w>160'), '底部雪面初始化');
  await snow('__frost.S.intro=0; __frost.S.intensity=0; __frost.P.clear(); __frost.ledges.ground.h.fill(0);');
  await click('#throw');
  await until(() => js('document.querySelector("#toast").textContent.includes("雪还不够")'), '空雪提示');
  await snow('__frost.ledges.ground.h.fill(12)');
  await click('#throw');
  await until(() => snow('__frost.dodo.held>0'), 'dodo 取雪', 8000);
  await until(() => snow('!!__frost.dodo.shot'), 'dodo 出手');
  await click('[data-set=dodo]');
  assert.equal(await snow('__frost.dodo.busy || __frost.dodo.visible'), false);
  assert.ok(await js('document.querySelector("#throw").disabled'));
  await click('[data-set=dodo]');
  console.log('通过：真实面板、无雪反馈、dodo 捧投与关闭');
  await js("frost.set('snowfall', 0.42)");
  await wait(180);
  const shot = new BrowserWindow({ width: 768, height: 1432, show: false, frame: false, useContentSize: true,
    backgroundColor: '#10192e', webPreferences: { preload: path.join(root, 'src/preload/panel.js'), offscreen: true,
      zoomFactor: 2, backgroundThrottling: false, sandbox: false, contextIsolation: true } });
  await shot.loadFile(path.join(root, 'src/panel/index.html'), { query: { platform: 'darwin' } });
  for (const tab of ['snow', 'book', 'settings', 'folders']) {
    await shot.webContents.executeJavaScript('document.querySelector("[data-tab=' + tab + ']").click()');
    await wait(730);
    const geometry = await shot.webContents.executeJavaScript(`[document.querySelector('.view.on').scrollHeight,
      document.querySelector('.view.on').clientHeight, [...document.querySelectorAll('.view.on b, .view.on small, .chip, .foot, .tabs button')].filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+1).map(e=>e.innerText)]`);
    console.log(tab, geometry);
    assert.deepEqual(geometry[2], []);
    fs.writeFileSync(path.join(out, tab + '.png'), (await shot.webContents.capturePage()).toPNG());
  }
  shot.destroy();
  await js("frost.set('snowfall', 0)");
  await click('[data-set=dodo]');
  const origin = overlay.getContentBounds();
  const at = (x, y) => {
    cursor = { x: Math.round(origin.x + x), y: Math.round(origin.y + y) };
    overlay.webContents.send('fixture:cursor', cursor);
  };
  const hit = () => find('/overlay/ball-hit.html');
  async function seed() {
    await snow(`(() => {
      const {S,play,ledges,P,stroke}=__frost;
      const g=ledges.ground;
      play.clear(); stroke.reset(); g.h.fill(14);
      // 三笔各走 180 点，在同一支撑面上完成，不让测试笔迹跨过 Dock 台阶。
      let start=90;
      for (let n=0;n<3;n++) {
        if(g.dock) for(const edge of [g.dock.start,g.dock.end]) {
          if(start < edge+30 && start+180 > edge-30)start=edge+30;
        }
        stroke.reset();
        for(let i=0;i<=72;i++) stroke.sample({x:g.x+start+i*2.5,y:g.baseY(start)-5},1/60,play,P);
        start+=245;
      }
      stroke.reset();
      return play.stacks.length;
    })()`);
    await snow('__frost.command({type:"resume"})');
  }
  async function arm(reseed = true, index = 0) {
    if (reseed) await seed();
    const b = await snow('__frost.play.stacks[' + index + '].balls.at(-1)');
    at(b.x, b.y);
    await until(() => hit()?.isVisible() && ignored.get(hit()) === false, '局部球心命中');
    const local = hit();
    assert.ok(!local.isFocusable() && !local.isFocused() && !overlay.isFocused());
    assert.ok(local.getBounds().width <= 38 && local.getBounds().height <= 38);
    assert.ok(ignored.get(overlay));
    await wait(110);
    const verifyRelease = probe?.armed(overlay, local);
    const [w,h] = local.getSize();
    const event = (type, dx = 0, dy = 0) => local.webContents.sendInputEvent({
      type, x: (w >> 1) + Math.round(dx), y: (h >> 1) + Math.round(dy), button: 'left', clickCount: 1,
    });
    event('mouseDown');
    await until(() => snow('!!__frost.play.drag'), '球心按下');
    at(b.x + 55, b.y - 110);
    await until(() => snow('__frost.play.drag?.ball.x > ' + (b.x + 45)), '捕获后移出局部窗口');
    return { b, event, local, verifyRelease };
  }
  const first = await arm();
  first.event('mouseUp', 55, -110);
  await until(() => snow('!__frost.play.drag && __frost.play.stacks.some(s => s.fall && s.balls[0].x>315)'), '正常松开');
  assert.ok(!first.local.isVisible() && ignored.get(first.local));
  first.verifyRelease?.();
  console.log('通过：局部窗口的 Electron 输入、指针捕获、移出、松开，未发出系统点击', events);
  // 用真实局部窗口的两个鼠标序列完成堆叠，指针位置和积雪是测试夹具。
  await seed();
  for (let i = 0; i < 2; i++) {
    const { b, event } = await arm(false, i);
    const dest = await snow('__frost.play.stacks[0].balls.at(-1)');
    const x = dest.x, y = dest.y - dest.r - b.r;
    at(x, y);
    await until(() => snow('!!__frost.play.drag?.snap'), '叠放提示');
    event('mouseUp', x - b.x, y - b.y);
    await until(() => snow('__frost.play.stacks[0].balls.length===' + (i + 2)), '正常叠放');
    at(0, 0);
    await wait(120);
  }
  await snow(`(() => {
    const {S,ledges,P}=__frost;
    S.intro=S.bury=S.intensity=S.frost=0;
    ledges.ground.h.fill(0); P.clear();
  })()`);
  await wait(240);
  assert.ok(await snow('__frost.S.running && __frost.play.stacks.length===1 && __frost.play.stacks[0].balls.length===3'));
  await click('[data-act=plow]');
  assert.ok(await snow('__frost.plows.length && __frost.play.stacks.length===1'));
  await snow('__frost.advance(14,1/30);true');
  assert.equal(await snow('__frost.play.stacks.length'), 0);
  console.log('通过：两次真实局部按下、移出窗口、松开，三球合成，余雪为零时派车碰撞');
  for (const reason of ['interaction', 'suspend', 'clear', 'snooze', 'enabled', 'timeout', 'renderer']) {
    const { local } = await arm();
    if (reason === 'interaction') await click('[data-set=cursorInteraction]');
    if (reason === 'suspend') powerMonitor.emit('suspend');
    if (reason === 'clear') await click('[data-act=clear]');
    if (reason === 'snooze') await click('[data-min="15"]');
    if (reason === 'enabled') await click('#enabled');
    if (reason === 'timeout') await snow('__frost.S.suspended=true; __frost.S.running=false');
    if (reason === 'renderer') local.webContents.forcefullyCrashRenderer();
    await until(() => local.isDestroyed() || !local.isVisible() || ignored.get(local), '失效释放 ' + reason);
    await until(() => snow('!__frost.play.drag'), '停止拖动 ' + reason);
    at(0, 0);
    if (reason === 'timeout') await snow('__frost.S.suspended=false; __frost.command({type:"resume"})');
    assert.equal(ignored.get(overlay), true);
    if (reason === 'interaction') await click('[data-set=cursorInteraction]');
    if (reason === 'suspend') powerMonitor.emit('resume');
    if (reason === 'snooze') {
      await until(() => snow('!__frost.S.running && __frost.P.n===0 && __frost.play.stacks.length===0'), '暂停后停帧');
      await click('#wake');
    }
    if (reason === 'enabled') await click('#enabled');
    await until(() => snow('__frost.S.clearing <= 0 && __frost.S.active'), '恢复 ' + reason);
    console.log('通过：', reason);
  }
  const recovered = await arm();
  assert.ok(!recovered.local.isDestroyed());
  await click('[data-act=clear]');
  assert.ok(!recovered.local.isVisible());
  console.log('通过：局部渲染进程崩溃后能重新创建并再次拖动');
  await until(() => snow('__frost.S.clearing<=0'), '完成清雪');
  const final = await arm();
  overlay.webContents.forcefullyCrashRenderer();
  await until(() => !final.local.isVisible() && ignored.get(final.local), '覆盖层崩溃后归还点击');
  final.verifyRelease?.();
  console.log('通过：覆盖层渲染进程崩溃后命中撤销');
  console.log('PASS', pkg.version);
}
app.whenReady().then(main).then(() => app.quit()).catch(e => { console.error(e); app.exit(1); });
setTimeout(() => { console.error('总超时'); app.exit(1); }, 60000).unref();
