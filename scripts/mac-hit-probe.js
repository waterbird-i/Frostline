'use strict';
// 只读的 AppKit 验证。查询某点按下时会收到事件的窗口编号，不发事件、不记录窗口内容。
const koffi = require('koffi');
const assert = require('node:assert/strict');
const lib = koffi.load('/usr/lib/libobjc.A.dylib');
const sel = lib.func('void *sel_registerName(const char *name)');
const getClass = lib.func('void *objc_getClass(const char *name)');
const point = koffi.struct('ProbePoint', { x: 'double', y: 'double' });
const message = lib.func('objc_msgSend', 'void *', ['void *', 'void *']);
const integer = lib.func('objc_msgSend', 'long', ['void *', 'void *']);
const bool = lib.func('objc_msgSend', 'bool', ['void *', 'void *']);
const hit = lib.func('objc_msgSend', 'long', ['void *', 'void *', point, 'long']);

function inspect(win) {
  const view = win.getNativeWindowHandle().readBigUInt64LE();
  const ns = message(view, sel('window'));
  return { number: integer(ns, sel('windowNumber')), ignored: bool(ns, sel('ignoresMouseEvents')),
    key: bool(ns, sel('isKeyWindow')), canKey: bool(ns, sel('canBecomeKeyWindow')) };
}

module.exports = (screen, nativeCursor) => {
  const height = screen.getPrimaryDisplay().bounds.height;
  const at = ({ x, y }) => hit(getClass('NSWindow'), sel('windowNumberAtPoint:belowWindowWithWindowNumber:'), { x, y: height - y }, 0);
  const p = screen.getCursorScreenPoint(), c = nativeCursor();
  assert.ok(Math.hypot(p.x - c.x, p.y - c.y) <= 2);
  console.log('通过：真实 CGEvent 和 Electron 指针读数相差不超过 2 DIP');
  return {
    armed(overlay, local) {
      const sky = inspect(overlay), hot = inspect(local);
      assert.ok(sky.ignored && !sky.key && !hot.ignored && !hot.key);
      const b = local.getContentBounds();
      const center = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      const outside = { x: b.x - 3, y: center.y };
      const centerHit = at(center) === hot.number;
      const clear = ![sky.number, hot.number].includes(at(outside));
      console.log('AppKit 球心命中', centerHit, '球外穿透', clear, '局部窗口可成为键盘焦点', hot.canKey, '尺寸', b.width, b.height);
      assert.ok(centerHit && clear && !hot.canKey);
      return () => {
        const atCenter = at(center);
        assert.ok(inspect(local).ignored && ![sky.number, hot.number].includes(atCenter));
        console.log('通过：释放后原球心位置的 AppKit 命中已撤销');
      };
    },
  };
};
