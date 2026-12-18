// 仅在验证脚本的隔离会话注册。实际覆盖层仍通过自己的 preload API 读指针和窗沿。
if (location.pathname.endsWith('/src/overlay/index.html')) {
  const { ipcRenderer } = require('electron');
  const { fileURLToPath } = require('node:url');
  const native = require(fileURLToPath(new URL('../native/index.js', location.href)));
  let cursor = null, windows = [];
  ipcRenderer.on('fixture:cursor', (_e, p) => { cursor = p; });
  ipcRenderer.on('fixture:windows', (_e, list) => { windows = list; });
  native.listWindows = () => windows;
  native.cursor = () => cursor;
  native.taskbars = () => [];
}
