'use strict';
// 仅截取项目的模拟桌面，直接读 WebGL 透明度检验解冻方向。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const out = path.resolve(process.argv[2] || 'capture/frost');
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, 'profile-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.commandLine.appendSwitch('force-device-scale-factor', '1');

function setup() {
  const { S, ice, P, advance } = window.__frost;
  S.running = false;
  S.offX = S.offY = S.intro = S.intensity = 0;
  S.settings.snowfall = 0;
  S.settings.dodo = false;
  P.clear();
  const canvas = document.querySelector('#c');
  const gl = canvas.getContext('webgl2');
  window.verifyTaskbar = () => {
    window.frost.platform = 'win32';
    window.frost.taskbars = () => [{ x: 0, y: 0, w: 160, h: S.H, topmost: true }];
    S.display.workArea = { x: 160, y: 0, width: S.W - 160, height: S.H };
    S.idleSec = 0;
    advance(0.099, 1 / 60);
    const sample = x => {
      const pixel = new Uint8Array(4);
      gl.readPixels(x, canvas.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return pixel[3];
    };
    return [sample(80), sample(canvas.width / 2), sample(canvas.width / 2 + 80)];
  };
  window.drawIce = (idle, dt, quality) => {
    if (quality) {
      window.__handlers['overlay:settings']({ ...S.settings, quality });
      S.running = false;
      ice.clear();
      S.offX = S.offY = 0;
    }
    S.idleSec = idle;
    advance(dt - 1e-8, 1 / 60);
    const alpha = (x, y) => {
      const px = new Uint8Array(4);
      gl.readPixels(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px[3];
    };
    return {
      center: alpha(0.5, 0.5), inner: alpha(0.68, 0.5), outer: alpha(0.85, 0.5),
      corners: [0.01, 0.99].flatMap(x => [0.01, 0.99].map(y => alpha(x, y))),
      error: gl.getError(), thaw: ice.thaw,
    };
  };
}

async function main() {
  const win = new BrowserWindow({ width: 1512, height: 982, show: false, frame: false, enableLargerThanScreen: true,
    webPreferences: { offscreen: true, backgroundThrottling: false } });
  const js = code => win.webContents.executeJavaScript(code);
  win.webContents.on('console-message', e => { if (e.level === 'error') console.error(e.message); });
  await win.loadFile(path.resolve('dev/showcase.html'));
  await js('new Promise((resolve,reject)=>{const t=setInterval(()=>{if(window.__frost?.dodo.events){clearInterval(t);resolve(true)}},30);setTimeout(reject,5000)})');
  await js('(' + setup.toString() + ')()');
  const samples = {};
  async function shot(name, ...args) {
    const sample = samples[name] = await js('drawIce(...' + JSON.stringify(args) + ')');
    console.log(name, sample);
    assert.equal(sample.error, 0);
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(out, name + '.png'), img.toPNG());
    return img.toBitmap();
  }
  await shot('away-1m', 180, 0.1);
  await shot('away-5m', 420, 0.1);
  const full = await shot('full', 720, 0.1);
  await shot('thaw-0.5s', 0, 0.5);
  await shot('thaw-1.5s', 1, 1);
  await shot('thaw-3s', 2.5, 1.5);
  await shot('clear', 3, 0.5);
  const battery = await shot('battery', 720, 0.1, 'battery');
  assert.ok(!battery.equals(full));
  assert.ok(battery.equals(await shot('battery-later', 722, 2)));
  samples.taskbar = await js('verifyTaskbar()');
  const [bar, screenCenter, workCenter] = samples.taskbar;
  assert.ok(bar === 0 && screenCenter > 0 && workCenter === 0);
  fs.writeFileSync(path.join(out, 'pixels.json'), JSON.stringify(samples, null, 2));
  assert.equal(samples['away-1m'].center, 0);
  assert.equal(samples['away-5m'].center, 0);
  assert.ok(samples.full.center > 130 && samples.full.center < 180);
  assert.ok(samples.full.corners.every(a => a > samples.full.center && a <= 199));
  for (const time of [0.5, 1.5, 3]) {
    assert.ok(Math.abs(samples['thaw-' + time + 's'].thaw * 3.5 - time) < 1e-6);
  }
  assert.equal(samples['thaw-0.5s'].center, 0);
  assert.ok(samples['thaw-0.5s'].inner > 0);
  assert.equal(samples['thaw-1.5s'].inner, 0);
  assert.ok(samples['thaw-1.5s'].outer > 0);
  assert.equal(samples['thaw-3s'].outer, 0);
  assert.ok(samples['thaw-3s'].corners.every(a => a > 0));
  assert.ok(samples.clear.corners.every(a => a === 0));
}

app.whenReady().then(main).then(() => app.exit(0), e => { console.error(e); app.exit(1); });
