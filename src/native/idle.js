'use strict';

// 只查询上一次输入距今的时间，不监听按键内容。
function macIdle(koffi) {
  const framework = name => koffi.load(`/System/Library/Frameworks/${name}.framework/${name}`);
  const cg = framework('CoreGraphics');
  const seconds = cg.func('double CGEventSourceSecondsSinceLastEventType(int state, uint32_t type)');
  const cf = framework('CoreFoundation');
  const copy = framework('IOKit').func('int IOPMCopyAssertionsStatus(_Out_ void **status)');
  const key = cf.func('void *CFStringCreateWithCString(void *alloc, const char *s, uint32_t enc)')(
    null, 'PreventUserIdleDisplaySleep', 0x08000100);
  const lookup = cf.func('void *CFDictionaryGetValue(void *dict, void *key)');
  const number = cf.func('bool CFNumberGetValue(void *num, long type, _Out_ int *out)');
  const release = cf.func('void CFRelease(void *ref)');
  return {
    seconds: () => seconds(1, 0xffffffff), // HIDSystemState, kCGAnyInputEventType
    displayAwake() {
      const status = [null], value = [0];
      if (copy(status) !== 0 || !status[0]) return true;
      try {
        const level = lookup(status[0], key);
        return !level || !number(level, 3, value) || value[0] > 0;
      } finally {
        release(status[0]);
      }
    },
  };
}

function winIdle(koffi) {
  const info = koffi.struct('LASTINPUTINFO', { cbSize: 'uint32_t', dwTime: 'uint32_t' });
  const last = koffi.load('user32.dll').func('int GetLastInputInfo(_Inout_ LASTINPUTINFO *info)');
  const ticks = koffi.load('kernel32.dll').func('uint32_t GetTickCount()');
  const input = { cbSize: koffi.sizeof(info) };
  return {
    seconds: () => last(input) ? ((ticks() - input.dwTime) >>> 0) / 1000 : NaN,
  };
}

function nativeIdle() {
  try {
    if (process.platform === 'darwin') return macIdle(require('koffi'));
    if (process.platform === 'win32') return winIdle(require('koffi'));
  } catch (error) {
    console.warn('[雪栖] 无法读取原生空闲时间', error.message);
  }
  return {};
}

module.exports = nativeIdle();
