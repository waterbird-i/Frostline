'use strict';
// 只在离屏的虚构桌面运行。录制使用实际引擎、模拟指针和按下/松开消息，不访问用户窗口。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const out = path.resolve(process.argv[2] || 'capture/v2/demo');
const movie = process.argv.includes('--frames');
const old = process.argv.includes('--v1');
const root = old ? path.resolve('capture/v2/v1') : path.resolve('.');
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, 'profile-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
if (movie) fs.mkdirSync(path.join(out, 'frames'), { recursive: true });
const scale = movie ? 2 : 3;

// 演示标注和虚拟鼠标只在这里绘制，不进入安装包。
function stage(v1) {
  const f = window.__frost;
  const { S, ledges, P } = f;
  S.running = false;
  S.time = 0;
  S.offX = S.offY = 0;
  S.intro = 0;
  S.settings.snowfall = 0.35;
  S.settings.dodo = true;
  let seed = 38298;
  Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  document.querySelectorAll('.win,#menubar').forEach(w => { w.style.display = 'none'; });
  const player = document.querySelector('.win.dark');
  Object.assign(player.style, { display: 'block', left: '76px', top: '254px', width: '808px', height: '134px',
    background: 'linear-gradient(120deg,#233152,#161c35)', border: '1px solid #ffffff2b' });
  const bar = player.querySelector('.bar');
  Object.assign(bar.style, { height: '32px', background: '#ffffff0a', borderColor: '#ffffff17' });
  bar.querySelector('.title').textContent = '冬日歌单';
  Object.assign(player.querySelector('.music').style, { gap: '16px', padding: '13px 22px', alignItems: 'center' });
  Object.assign(player.querySelector('.cover').style, { width: '70px', height: '70px', background: 'linear-gradient(145deg,#ffc18f,#ed6481 55%,#705096)' });
  player.querySelector('.track').innerHTML = '<div class="t">初雪</div><div class="a">静谧时光 · 冬日小屋</div>';
  player.querySelector('.music').insertAdjacentHTML('beforeend', '<div style="width:420px">' +
    '<div style="height:38px;display:flex;gap:3px;align-items:center">' +
    Array.from({ length: 70 }, (_, i) => '<b style="width:3px;border-radius:2px;background:' + (i < 31 ? '#a8e8fc' : '#607093') +
      ';height:' + (4 + Math.abs(Math.sin(i * 0.25)) * (10 + 19 * Math.random())) + 'px"></b>').join('') +
    '</div><div class="times"><span>1:24</span><span>3:12</span></div></div>');
  frost.windows = () => [{ id: 2, x: 76, y: 254, w: 810, h: 136, z: 0 }];
  document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;left:36px;top:29px;color:#e2f2ff;font:600 16px system-ui;letter-spacing:.5px">' +
    '雪栖　<span style="opacity:.65;font-weight:400">v' + (v1 ? '0.1.1' : '0.2.0') + '　/　模拟桌面</span></div>' +
    '<div id="caption" style="position:fixed;right:36px;top:28px;font:600 17px system-ui;color:#f3f9ff"></div>' +
    '<div id="pointer" style="position:fixed;left:0;top:0;z-index:2000;filter:drop-shadow(0 2px 2px #10234799)">' +
    '<svg width="24" height="28" viewBox="0 0 24 28"><path d="M2 2 L2 23 L8 17 L12 26 L16 24 L12 15 L21 15 Z" fill="#152240" stroke="white" stroke-width="1.7" stroke-linejoin="round"/></svg></div>');
  P.clear();
  if (f.dodo) {
    f.dodo.time = 0;
    f.dodo.walkAt = 5;
    f.dodo.next = 45;
  }
  f.advance(6, 1 / 30);
  const roof = ledges.list[0], g = ledges.ground;
  for (let i = 0; i < roof.n; i++) roof.h[i] = 16 + 1.7 * Math.sin(i / 23) + 1.2 * Math.sin(i / 11);
  for (let i = 0; i < g.n; i++) g.h[i] = 15 + Math.sin(i / 24) * 4 + Math.sin(i / 11) * 2;
  f.advance(0.2);
  window.frameDemo = (n, info) => {
    const { point, action, caption } = info;
    window.__cursor = point || { x: -999, y: -999 };
    const pointer = document.querySelector('#pointer');
    pointer.style.display = point ? 'block' : 'none';
    if (point) pointer.style.transform = 'translate(' + (point.x - 2) + 'px,' + (point.y - 2) + 'px)';
    document.querySelector('#caption').textContent = caption;
    if (action === 'down') {
      const target = f.play.target(point);
      if (!target) throw Error('没有命中 ' + JSON.stringify(point));
      window.__handlers['overlay:drag']({ kind: 'down', id: target.id, token: 7, ...point });
    }
    if (action === 'up') window.__handlers['overlay:drag']({ kind: 'up', token: 7, ...point });
    if (action === 'dodo' || action === 'plow') {
      f.command({ type: action, manual: true });
      S.running = false;
    }
    S.running = false;
    f.advance(1 / 30 - 1e-6, 1 / 60);
    pointer.querySelector('path').setAttribute('fill', f.play?.drag ? '#ff7165' : '#152240');
    return { stacks: f.play?.stacks.map(s => s.balls.map(b => ({ x: b.x, y: b.y, r: b.r }))),
      snap: !!f.play?.drag?.snap, held: f.dodo?.held, shot: !!f.dodo?.shot, plows: f.plows.length };
  };
}

async function main() {
  const win = new BrowserWindow({ width: 960 * scale, height: 540 * scale, frame: false, show: false,
    useContentSize: true, enableLargerThanScreen: true, webPreferences: { offscreen: true, zoomFactor: scale, backgroundThrottling: false } });
  const js = code => win.webContents.executeJavaScript(code);
  win.webContents.on('console-message', e => { if (e.level === 'error') console.error(e.message); });
  await win.loadFile(path.join(root, 'dev/showcase.html'));
  await js('new Promise(r=>{const t=setInterval(()=>{if(window.__frost){clearInterval(t);r(true)}},30)})');
  await js('(' + stage.toString() + ')(' + old + ')');
  let n = 0, caption = '', state, point = null;
  async function frame(pos, action = '', label = '') {
    point = pos;
    const info = { point, action, caption };
    state = await js('window.frameDemo(' + n + ',' + JSON.stringify(info) + ')');
    if (label || movie) {
      await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
      const image = (await win.webContents.capturePage()).toPNG();
      if (movie) fs.writeFileSync(path.join(out, 'frames', String(n).padStart(4, '0') + '.png'), image);
      if (label) {
        fs.writeFileSync(path.join(out, label + '.png'), image);
        console.log(n, label, state.stacks?.map(a => a.map(b => Math.round(b.r))), state.snap, state.held, state.shot);
      }
    }
    n++;
  }
  const hold = async count => { for (let i = 0; i < count; i++) await frame(point); };
  async function travel(end, count, arc = 0) {
    const start = point;
    for (let i = 1; i <= count; i++) {
      const u = i / count, k = u * u * (3 - 2 * u);
      await frame({ x: start.x + (end.x - start.x) * k, y: start.y + (end.y - start.y) * k - arc * Math.sin(Math.PI * u) });
    }
  }
  await frame(null, '', old ? 'before' : 'start');
  if (old) return;
  await hold(10);
  caption = '慢慢划过积雪，滚出雪球';
  for (const [start, end] of [[110, 305], [356, 526], [640, 780]]) {
    if (point) await travel({ x: start, y: 246 }, 18, 70);
    else await frame({ x: start, y: 246 });
    await hold(5);
    for (let x = start + 5; x <= end; x += 5) {
      await frame({ x, y: 246 }, '', x === 285 ? 'roll' : '');
    }
  }
  assert.equal(state.stacks.length, 3);
  await frame(null, '', 'three');
  await hold(8);
  caption = '按住雪球，拖到另一颗上方';
  for (let i = 0; i < 2; i++) {
    const from = state.stacks[i === 0 ? 0 : 1][0];
    const to = state.stacks[i === 0 ? 1 : 0].at(-1);
    await frame({ x: from.x, y: from.y });
    await hold(9);
    await frame(point, 'down');
    await travel({ x: to.x - 10, y: to.y - to.r - from.r - 5 }, 29, 54);
    assert.ok(state.snap);
    await frame(point, '', i === 0 ? 'snap' : 'drag');
    await hold(6);
    await frame(point, 'up');
    await frame(null);
    await hold(8);
    if (i === 0) await frame(null, '', 'two');
  }
  assert.equal(state.stacks[0].length, 3);
  caption = '叠好三颗，雪人就出现了';
  await frame(null, '', 'snowman');
  await hold(25);
  caption = '快划，扫开积雪';
  await frame({ x: 590, y: 534 });
  for (let j = 1; j <= 9; j++) await frame({ x: 590 + j * 33, y: 534 });
  await frame(null, '', 'sweep');
  await hold(16);
  caption = 'dodo 俯身捧雪，抛出雪球';
  await frame(null, 'dodo');
  let shot = false, landed = false;
  for (let j = 0; j < 102; j++) {
    const label = j === 14 ? 'scoop' : j === 29 ? 'hold' : j === 38 ? 'windup' :
      j === 49 ? 'throw' : j === 62 ? 'flight' : shot && !state.shot && !landed ? 'splash' : '';
    if (label === 'splash') landed = true;
    await frame(null, '', label);
    shot ||= state.shot;
  }
  assert.ok(landed);
  caption = '铲刃碰到雪人，雪花四散';
  await frame(null, 'plow');
  let impact = -1;
  for (let j = 0; j < 320; j++) {
    if (!state.stacks.length && impact < 0) impact = j;
    await frame(null, '', j === 63 ? 'approach' : impact >= 0 && j === impact + 4 ? 'burst' : '');
    if (impact >= 0 && j > impact + 32) break;
  }
  assert.ok(impact > 0);
  console.log('帧数', n);
}
app.whenReady().then(main).then(() => app.quit()).catch(e => { console.error(e); app.exit(1); });
setTimeout(() => app.exit(1), 360000).unref();
