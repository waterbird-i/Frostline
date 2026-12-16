'use strict';

// 仅设置本进程自己的命中面板。默认的 NSPanel 淡出期间，即使 isVisible() 已为 false，
// AppKit 的 windowNumberAtPoint 仍可返回旧窗口。关闭该面板的过渡，松手立即归还原位置。
module.exports = function instantPanel(win) {
  const objc = require('koffi').load('/usr/lib/libobjc.A.dylib');
  const selector = objc.func('void *sel_registerName(const char *name)');
  const getWindow = objc.func('objc_msgSend', 'void *', ['void *', 'void *']);
  const setBehavior = objc.func('objc_msgSend', 'void', ['void *', 'void *', 'long']);
  const view = win.getNativeWindowHandle().readBigUInt64LE();
  const panel = getWindow(view, selector('window'));
  if (!panel) throw new Error('无法取得雪球命中窗口');
  setBehavior(panel, selector('setAnimationBehavior:'), 2); // NSWindowAnimationBehaviorNone
  const active = objc.func('objc_msgSend', 'bool', ['void *', 'void *']);
  const onSpace = selector('isOnActiveSpace');
  return () => active(panel, onSpace);
};
