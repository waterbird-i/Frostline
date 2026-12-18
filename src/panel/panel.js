import { STYLES, drawFolderIcon, renderIconSet } from './folderArt.js';
import { words, formatInterval, formatCountdown, formatResumeTime, restoreMessage, weatherStatus } from './labels.mjs';

import { compendium } from './compendium.js';
import { panelPlayback } from './playback.mjs';

const api = window.frost;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

document.body.classList.add(api.platform === 'win32' ? 'win' : 'mac');

let settings = {};
let runtime = {};
let stats = null;
let styleId = localStorage.getItem('frost.style') || STYLES[0].id;
const PLOW_STEPS = [15, 30, 45, 60, 90, 120, 180];

// ------------------------------------------------------------------ header sky
function skyAnimation(canvas, count, opts = {}) {
  const g = canvas.getContext('2d');
  const flakes = [];
  let w = 0, h = 0, dpr = 1, burst = 0;
  const resize = () => {
    dpr = window.devicePixelRatio || 1;
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  };
  const spawn = (top) => ({ x: Math.random() * w, y: top ? -5 : Math.random() * h, r: 0.6 + Math.random() * (opts.big || 1.6), v: 8 + Math.random() * 22, p: Math.random() * 6.28, a: 0.35 + Math.random() * 0.6 });
  resize();
  for (let i = 0; i < count; i++) flakes.push(spawn(false));
  const draw = (t, dt) => {
    if (canvas.clientWidth !== w || canvas.clientHeight !== h || (window.devicePixelRatio || 1) !== dpr) resize();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const speed = 1 + burst * 6;
    burst = Math.max(0, burst - dt * 0.8);
    for (const f of flakes) {
      f.y += f.v * dt * speed;
      f.x += Math.sin(t / 900 + f.p) * 6 * dt + burst * 40 * dt;
      if (f.y > h + 4) Object.assign(f, spawn(true));
      if (f.x > w + 4) f.x = -4;
      g.globalAlpha = f.a;
      g.beginPath();
      g.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      g.fillStyle = '#fff';
      g.fill();
    }
  };
  return { draw, burst: () => { burst = 1.2; } };
}
const book = compendium();
const sky = skyAnimation($('#sky'), 46);
const heroSky = skyAnimation($('.hero .tile-sky'), 26, { big: 1.3 });
const playback = panelPlayback({
  sky, heroSky, book, poll: pollStats,
  onVisible(visible) {
    const shell = $('#shell');
    if (visible) { void shell.offsetWidth; moveInk(); }
    shell.classList.toggle('enter', visible);
  },
});

// ------------------------------------------------------------------ tabs
const tabs = $$('#tabs button');
function moveInk() {
  const on = $('#tabs button.on');
  const ink = $('#ink');
  ink.style.width = on.offsetWidth + 'px';
  ink.style.transform = `translateX(${on.offsetLeft - 3}px)`;
}
tabs.forEach((b, idx) => b.addEventListener('click', () => {
  const cur = tabs.findIndex((x) => x.classList.contains('on'));
  tabs.forEach((x) => setSelected(x, x === b));
  $$('.view').forEach((v, i) => {
    v.classList.toggle('on', i === idx);
    v.inert = i !== idx;
    v.classList.toggle('left', i < idx);
  });
  if (cur !== idx) moveInk();
  playback.select(b.dataset.tab);
  if (b.dataset.tab === 'folders') refreshFolders();
}));
$('#open-book').addEventListener('click', () => {
  $('[data-tab=book]').click();
  $('.characters .on').focus();
});

// ------------------------------------------------------------------ labels
function setSelected(button, selected) {
  button.classList.toggle('on', selected);
  button.setAttribute('aria-pressed', String(selected));
}

function showSnooze(open) {
  const sheet = $('#snooze-sheet');
  sheet.classList.toggle('open', open);
  sheet.inert = !open;
  $('[data-act=snooze]').setAttribute('aria-expanded', String(open));
}

function setRangeLabel(input, key, text) {
  $('#lv-' + key).textContent = text;
  input.setAttribute('aria-valuetext', text);
}

function paintRange(r) {
  const p = ((r.value - r.min) / (r.max - r.min)) * 100;
  r.style.setProperty('--p', p + '%');
}

// ------------------------------------------------------------------ bind settings
function render() {
  $('#enabled').checked = !!settings.enabled;
  $('#throw').disabled = !settings.dodo;
  settings.dodoCharacter = settings.dodoCharacter === 'bird' ? 'bird' : 'dodo';
  book.render(settings.dodoCharacter, settings.dodo);
  $('#play-tip').textContent = settings.cursorInteraction
    ? '慢划积雪滚雪球，快划扫雪。拖动三颗雪球叠成雪人。'
    : '在「设置」里打开「用鼠标拨雪」，就能滚雪球、堆雪人。';
  $$('input[type=range][data-set]').forEach((r) => {
    const k = r.dataset.set;
    if (document.activeElement !== r) r.value = settings[k];
    paintRange(r);
    setRangeLabel(r, k, words[k](+r.value));
  });
  const pi = $('#plow-interval');
  let idx = PLOW_STEPS.indexOf(settings.plowIntervalMin);
  if (idx < 0) idx = 3;
  if (document.activeElement !== pi) pi.value = idx;
  paintRange(pi);
  setRangeLabel(pi, 'plow', formatInterval(PLOW_STEPS[+pi.value]));
  $$('input[type=checkbox][data-set]').forEach((c) => { c.checked = !!settings[c.dataset.set]; });
  $$('.seg[data-seg]').forEach((seg) => {
    const k = seg.dataset.seg;
    $$('button', seg).forEach((b) => setSelected(b, String(settings[k]) === b.dataset.v));
  });
  $('#q-hint').textContent = { high: '日常最高 60 帧，互动跟随屏幕刷新率', balanced: '每秒 60 帧', battery: '每秒 30 帧，雪花较少' }[settings.quality] || '';
  // snooze
  const snoozing = runtime.snoozedUntil > Date.now();
  const sheet = $('#snooze-sheet');
  sheet.classList.toggle('snoozing', snoozing);
  if (snoozing) {
    showSnooze(true);
  } else {
    $('#snooze-title').textContent = '暂停降雪多久？';
  }
  $('[data-act=snooze]').classList.toggle('snoozed', snoozing);
  $('#snooze-sub').textContent = snoozing ? '暂停中…' : '选择暂停时长';
  if (stats) renderStats();
  else renderStatus();
}

function renderStatus() {
  const s = $('#status');
  let text;
  if (!settings.enabled) text = '降雪已关闭';
  else if (runtime.snoozedUntil > Date.now()) text = '降雪已暂停';
  else {
    text = weatherStatus(stats?.flakes || 0, (stats?.maxDepth || 0) / 10);
  }
  if (s.textContent !== text) s.textContent = text;
  // 面板跨夜保持打开时，「明天」也要及时变为「今天」。
  if (runtime.snoozedUntil > Date.now()) {
    const title = $('#snooze-title');
    const resume = formatResumeTime(runtime.snoozedUntil);
    if (title.textContent !== resume) title.textContent = resume;
  }
}

function renderStats() {
  if (!stats) return;
  // 雪景暂停后不再发送统计数据，避免一直显示暂停前的雪花数。
  const active = settings.enabled && !(runtime.snoozedUntil > Date.now());
  const depth = (active ? stats.maxDepth / 10 : 0).toFixed(1);
  $('#st-depth').innerHTML = `${depth}<small> 厘米</small>`;
  $('#st-flakes').textContent = active ? stats.flakes.toLocaleString('zh-CN') : '0';
  const next = runtime.nextPlowAt - Date.now();
  let p = '—';
  if (active && stats.plows > 0) p = '清雪中';
  else if (active && next > 0) {
    p = formatCountdown(next);
  }
  $('#st-plow').textContent = p;
  renderStatus();
}

// inputs
$('#enabled').addEventListener('change', (e) => { settings.enabled = e.target.checked; api.set('enabled', e.target.checked); render(); });
$$('input[type=range][data-set]').forEach((r) => {
  r.addEventListener('input', () => {
    paintRange(r);
    settings[r.dataset.set] = +r.value;
    setRangeLabel(r, r.dataset.set, words[r.dataset.set](+r.value));
    api.set(r.dataset.set, +r.value);
  });
});
$('#plow-interval').addEventListener('input', (e) => {
  paintRange(e.target);
  const m = PLOW_STEPS[+e.target.value];
  setRangeLabel(e.target, 'plow', formatInterval(m));
  settings.plowIntervalMin = m;
  api.set('plowIntervalMin', m);
});
$$('input[type=checkbox][data-set]').forEach((c) => c.addEventListener('change', () => {
  settings[c.dataset.set] = c.checked;
  api.set(c.dataset.set, c.checked);
  render();
}));
$$('.seg[data-seg]').forEach((seg) => $$('button', seg).forEach((b) => b.addEventListener('click', () => {
  const k = seg.dataset.seg;
  const v = k === 'idleThresholdMin' ? +b.dataset.v : b.dataset.v;
  settings[k] = v;
  api.set(k, v);
  render();
})));

// actions
function pulse(el) { el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); }
$$('[data-act]').forEach((b) => b.addEventListener('click', () => {
  const act = b.dataset.act;
  pulse(b);
  if (act === 'snooze') {
    showSnooze($('#snooze-sheet').inert);
    return;
  }
  if (act === 'bury') { sky.burst(); heroSky.burst(); toast('暴风雪来啦！ ❄️'); }
  if (act === 'plow') toast('铲雪车出发了 🚜');
  if (act === 'clear') toast('积雪正在融化 ✨');
  api.action(act);
}));
$$('#snooze-opts button').forEach((b) => b.addEventListener('click', () => {
  api.action('snooze', b.dataset.min === 'tomorrow' ? 'tomorrow' : +b.dataset.min);
  toast(b.dataset.min === 'tomorrow' ? '明早 8 点再见 🌙' : `暂停降雪 ${b.textContent} 🌙`);
}));
$('#wake').addEventListener('click', () => { api.action('wake'); showSnooze(false); toast('已结束暂停 ❄️'); });
$('#quit').addEventListener('click', () => api.quit());

let update = { phase: 'idle' };
function renderUpdate(next) {
  const before = update.phase;
  update = next || update;
  const b = $('#update');
  b.textContent = {
    checking: '正在检查…',
    downloading: `正在下载 v${update.version} · ${update.progress || 0}%`,
    ready: `重启并更新到 v${update.version}`,
    manual: update.version ? `下载 v${update.version}…` : '前往下载页…',
    error: '重新检查更新',
  }[update.phase] || '检查更新';
  b.disabled = update.phase === 'checking' || update.phase === 'downloading';
  b.classList.toggle('hot', update.phase === 'ready' || update.phase === 'manual');
  if (before === update.phase) return;
  if (update.phase === 'latest') toast('已是最新版本 ✨');
  if (update.phase === 'error') toast('检查更新失败，请稍后重试');
  if (update.phase === 'ready') toast(`v${update.version} 已下载，重启即可更新`);
}
$('#update').addEventListener('click', () => {
  api.action({ ready: 'update-install', manual: 'update-page' }[update.phase] || 'update-check');
});

let toastT = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), 2200);
}

// ------------------------------------------------------------------ folders
function iconCanvas(id, cssSize) {
  const c = document.createElement('canvas');
  const px = Math.round(cssSize * (window.devicePixelRatio || 2));
  c.width = c.height = px;
  drawFolderIcon(c.getContext('2d'), px, id);
  return c;
}

function buildStyles() {
  const wrap = $('#styles');
  wrap.innerHTML = '';
  for (const s of STYLES) {
    const b = document.createElement('button');
    b.className = 'style';
    setSelected(b, s.id === styleId);
    b.appendChild(iconCanvas(s.id, 62));
    const label = document.createElement('span');
    label.textContent = s.name;
    b.appendChild(label);
    b.addEventListener('click', () => {
      styleId = s.id;
      localStorage.setItem('frost.style', styleId);
      $$('.style').forEach((x) => setSelected(x, x === b));
    });
    wrap.appendChild(b);
  }
}

async function refreshFolders() {
  let items;
  try {
    items = await api.folders.list();
  } catch {
    toast('无法读取文件夹列表，请稍后重试。');
    return;
  }
  const ul = $('#folder-list');
  ul.innerHTML = '';
  $('#restore-all').style.visibility = items.length ? 'visible' : 'hidden';
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = '还没有更换过文件夹图标。';
    ul.appendChild(li);
    return;
  }
  items.sort((a, b) => b.appliedAt - a.appliedAt);
  for (const it of items) {
    const li = document.createElement('li');
    li.appendChild(iconCanvas(it.styleId, 32));
    const meta = document.createElement('div');
    meta.className = 'meta';
    const b = document.createElement('b');
    b.textContent = it.name;
    const sm = document.createElement('small');
    // LRM marks keep the slashes in place while the rtl trick ellipsizes from the left
    sm.textContent = it.exists ? '\u200E' + it.path + '\u200E' : '找不到文件夹，可移除此记录';
    meta.append(b, sm);
    const btn = document.createElement('button');
    btn.className = 'restore';
    const action = it.exists ? '还原' : '移除记录';
    btn.innerHTML = '<svg aria-hidden="true"><use href="#i-undo"/></svg>' + action;
    btn.setAttribute('aria-label', it.exists ? `还原“${it.name}”的图标` : `移除“${it.name}”的记录`);
    btn.addEventListener('click', async () => {
      li.classList.add('gone');
      try {
        const r = await api.folders.restore(it.path);
        if (!r.ok) toast('还原失败：' + r.error);
      } catch {
        toast('还原失败，请稍后重试。');
      }
      setTimeout(refreshFolders, 300);
    });
    li.append(meta, btn);
    ul.appendChild(li);
  }
}

async function decorate(paths) {
  if (!paths.length) return;
  const drop = $('#drop');
  drop.classList.add('busy');
  try {
    const images = renderIconSet(styleId);
    const res = await api.folders.apply({ paths, styleId, images });
    const ok = res.filter((r) => r.ok).length;
    const bad = res.filter((r) => !r.ok);
    if (ok) toast(`已更换 ${ok} 个文件夹的图标 🎄`);
    if (bad.length) setTimeout(() => toast(`已跳过 ${bad.length} 项：${bad[0].error}`), ok ? 2300 : 0);
  } catch {
    toast('无法更换图标，请稍后重试。');
  } finally {
    drop.classList.remove('busy');
    refreshFolders();
  }
}

const drop = $('#drop');
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'dragend'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const paths = [...e.dataTransfer.files].map((f) => api.folders.pathForFile(f)).filter(Boolean);
  decorate(paths);
});
// keep the window from navigating to a file dropped outside the zone
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
$('#choose').addEventListener('click', async () => {
  try { await decorate(await api.folders.choose()); }
  catch { toast('无法选择文件夹，请稍后重试。'); }
});
$('#restore-all').addEventListener('click', async () => {
  $$('#folder-list li').forEach((li) => li.classList.add('gone'));
  try {
    const results = await api.folders.restoreAll();
    toast(restoreMessage(results));
  } catch {
    toast('无法全部还原，请稍后重试。');
  }
  setTimeout(refreshFolders, 300);
});

window.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.hide(); });

// ------------------------------------------------------------------ wiring
api.on('panel:notice', toast);
api.on('panel:update', renderUpdate);
let stateReceived = false;
api.on('panel:state', (s) => { stateReceived = true; settings = s.settings; runtime = s.runtime; render(); });
api.on('panel:visibility', playback.show);

async function pollStats() {
  try { stats = await api.stats(); renderStats(); } catch { /* ignore */ }
}

(async () => {
  const s = await api.get();
  if (!stateReceived) { settings = s.settings; runtime = s.runtime; }
  $('#ver').textContent = `v${s.version} · waterbird-i`;
  update = s.update || update;
  renderUpdate(update);
  buildStyles();
  render();
  refreshFolders();
  playback.init(s.visible);
})();
