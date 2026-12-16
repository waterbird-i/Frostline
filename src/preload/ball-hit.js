'use strict';
const { ipcRenderer } = require('electron');

let token = 0, pointer = null, timer;
function finish(kind) {
  if (pointer == null) return;
  const id = pointer;
  pointer = null;
  if (kind) ipcRenderer.send('ball:input', kind, token);
  const root = document.documentElement;
  root.classList.remove('dragging');
  if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
}

ipcRenderer.on('ball:arm', (_e, next) => {
  clearInterval(timer);
  finish(null);
  token = next;
  if (!token) return;
  // 悬停时也要保活；局部渲染进程在按下之前卡住，同样必须交还点击。
  timer = setInterval(() => {
    if (pointer != null && !document.documentElement.hasPointerCapture(pointer)) finish('cancel');
    else ipcRenderer.send('ball:input', 'pulse', token);
  }, 90);
});

window.addEventListener('pointerdown', e => {
  if (!e.isTrusted || !token || e.button !== 0 || pointer != null) return;
  e.preventDefault();
  const root = document.documentElement;
  pointer = e.pointerId;
  try { root.setPointerCapture(pointer); } catch { finish('cancel'); return; }
  root.classList.add('dragging');
  ipcRenderer.send('ball:input', 'down', token);
});
window.addEventListener('pointerup', e => {
  if (e.isTrusted && e.pointerId === pointer && e.button === 0) finish('up');
});
window.addEventListener('pointermove', e => {
  if (e.pointerId === pointer && !(e.buttons & 1)) finish('cancel');
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  window.addEventListener(event, e => { if (e.pointerId === pointer) finish('cancel'); });
}
for (const event of ['blur', 'pagehide']) {
  window.addEventListener(event, () => finish('cancel'));
}
