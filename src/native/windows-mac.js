'use strict';
// macOS window enumeration via CoreGraphics + CoreFoundation, called through koffi (no compiled addon needed).
const koffi = require('koffi');

const CF = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
const CG = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');

const CGPoint = koffi.struct('CGPoint', { x: 'double', y: 'double' });
const CGSize = koffi.struct('CGSize', { width: 'double', height: 'double' });
koffi.struct('CGRect', { origin: CGPoint, size: CGSize });

const CFArrayGetCount = CF.func('long CFArrayGetCount(void *arr)');
const CFArrayGetValueAtIndex = CF.func('void *CFArrayGetValueAtIndex(void *arr, long idx)');
const CFDictionaryGetValue = CF.func('void *CFDictionaryGetValue(void *dict, void *key)');
const CFNumberGetValue = CF.func('bool CFNumberGetValue(void *num, long type, _Out_ double *out)');
const CFNumberGetValueI64 = CF.func('CFNumberGetValue', 'bool', ['void *', 'long', koffi.out(koffi.pointer('int64_t'))]);
const CFStringCreateWithCString = CF.func('void *CFStringCreateWithCString(void *alloc, const char *s, uint32_t enc)');
const CFStringGetCString = CF.func('bool CFStringGetCString(void *s, _Out_ uint8_t *buf, long size, uint32_t enc)');
const CFRelease = CF.func('void CFRelease(void *ref)');

const CGWindowListCopyWindowInfo = CG.func('void *CGWindowListCopyWindowInfo(uint32_t option, uint32_t relativeTo)');
const CGRectMakeWithDictionaryRepresentation = CG.func('bool CGRectMakeWithDictionaryRepresentation(void *dict, _Out_ CGRect *rect)');

const UTF8 = 0x08000100;
const kCFNumberSInt64Type = 4;
const kCFNumberDoubleType = 13;
const key = (s) => CFStringCreateWithCString(null, s, UTF8);
const K = {
  number: key('kCGWindowNumber'),
  layer: key('kCGWindowLayer'),
  bounds: key('kCGWindowBounds'),
  pid: key('kCGWindowOwnerPID'),
  alpha: key('kCGWindowAlpha'),
  owner: key('kCGWindowOwnerName'),
};

const OPTION = (1 << 0) | (1 << 4); // OnScreenOnly | ExcludeDesktopElements
const i64 = [0];
const dbl = [0];
const rect = {};
const nameBuf = Buffer.alloc(256);
const IGNORED_OWNERS = new Set(['Window Server', 'Dock', 'Control Center', 'Notification Center', 'Spotlight', 'screencaptureui']);

function num(dict, k, asDouble) {
  const v = CFDictionaryGetValue(dict, k);
  if (!v) return null;
  if (asDouble) { CFNumberGetValue(v, kCFNumberDoubleType, dbl); return dbl[0]; }
  CFNumberGetValueI64(v, kCFNumberSInt64Type, i64);
  return Number(i64[0]);
}

function ownerName(dict) {
  const v = CFDictionaryGetValue(dict, K.owner);
  if (!v) return '';
  if (!CFStringGetCString(v, nameBuf, nameBuf.length, UTF8)) return '';
  const end = nameBuf.indexOf(0);
  return nameBuf.toString('utf8', 0, end < 0 ? nameBuf.length : end);
}

/**
 * Returns visible, normal app windows in front-to-back z-order, in global DIP/point coordinates
 * (origin top-left of the primary display, same space as Electron's `screen` module).
 */
function listWindows(excludePids) {
  const arr = CGWindowListCopyWindowInfo(OPTION, 0);
  if (!arr) return [];
  const out = [];
  try {
    const n = CFArrayGetCount(arr);
    for (let i = 0; i < n; i++) {
      const d = CFArrayGetValueAtIndex(arr, i);
      if (num(d, K.layer) !== 0) continue;
      const alpha = num(d, K.alpha, true);
      if (alpha !== null && alpha < 0.05) continue;
      const pid = num(d, K.pid);
      if (excludePids && excludePids.includes(pid)) continue;
      const b = CFDictionaryGetValue(d, K.bounds);
      if (!b || !CGRectMakeWithDictionaryRepresentation(b, rect)) continue;
      const w = rect.size.width, h = rect.size.height;
      if (w < 120 || h < 60) continue;
      const owner = ownerName(d);
      if (IGNORED_OWNERS.has(owner)) continue;
      out.push({ id: num(d, K.number), x: rect.origin.x, y: rect.origin.y, w, h, owner });
    }
  } finally {
    CFRelease(arr);
  }
  return out;
}

module.exports = { listWindows };

const CGEventCreate = CG.func('void *CGEventCreate(void *source)');
const CGEventGetLocation = CG.func('CGPoint CGEventGetLocation(void *event)');
function cursor() {
  const ev = CGEventCreate(null);
  if (!ev) return null;
  try { const p = CGEventGetLocation(ev); return { x: p.x, y: p.y }; } finally { CFRelease(ev); }
}
module.exports.cursor = cursor;
module.exports.physical = false;

// 新版系统的 Dock 窗口可能覆盖整块屏幕，窗口名还会随系统语言变化。
// 仅查 Dock 层窗口编号和 AppKit 实际命中，既不读屏幕内容，也不发送事件。
const dockLevel = CG.func('int CGWindowLevelForKey(int key)')(7); // kCGDockWindowLevelKey
const objc = koffi.load('/usr/lib/libobjc.A.dylib');
const windowClass = objc.func('void *objc_getClass(const char *name)')('NSWindow');
const atPoint = objc.func('void *sel_registerName(const char *name)')('windowNumberAtPoint:belowWindowWithWindowNumber:');
const windowAt = objc.func('objc_msgSend', 'long', ['void *', 'void *', CGPoint, 'long']);
module.exports.dockHitTest = function dockHitTest(primaryHeight) {
  if (!windowClass) return null;
  const ids = new Set(), above = new Set();
  const arr = CGWindowListCopyWindowInfo(OPTION, 0);
  if (!arr) return null;
  try {
    for (let i = CFArrayGetCount(arr) - 1; i >= 0; i--) {
      const d = CFArrayGetValueAtIndex(arr, i);
      const layer = num(d, K.layer);
      if (layer === dockLevel) ids.add(num(d, K.number));
      else if (layer > dockLevel) above.add(num(d, K.number));
    }
  } finally { CFRelease(arr); }
  return (x, y) => {
    if (!ids.size) return false;
    const p = { x, y: primaryHeight - y };
    let id = windowAt(windowClass, atPoint, p, 0);
    // 弹出菜单、面板或刚激活的球心不能把 Dock 误判成隐藏状态。
    for (let n = 0; n < above.size && above.has(id); n++) {
      const next = windowAt(windowClass, atPoint, p, id);
      if (next === id) break;
      id = next;
    }
    return ids.has(id);
  };
};
