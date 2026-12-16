// 仅供 verify-v2.js 注册到隔离会话。实际覆盖层仍通过自己的 preload API 读指针和窗沿。
if (location.pathname.endsWith('/src/overlay/index.html')) {
  const { ipcRenderer } = require('electron');
  const { fileURLToPath } = require('node:url');
  const native = require(fileURLToPath(new URL('../native/index.js', location.href)));
  let cursor = null;
  ipcRenderer.on('fixture:cursor', (_e, p) => { cursor = p; });
  native.listWindows = () => [];
  native.cursor = () => cursor;
}
