import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { posix as path } from 'node:path';
import crypto from 'node:crypto';
import { formatInterval, formatCountdown, formatResumeTime, restoreMessage, weatherStatus, words } from '../src/panel/labels.mjs';

test('清雪间隔和倒计时在整点切换单位', () => {
  assert.deepEqual([15, 60, 90, 180].map(formatInterval), ['15 分钟', '1 小时', '1 小时 30 分钟', '3 小时']);
  assert.equal(formatCountdown(3600000), '1 时 0 分');
  assert.equal(formatCountdown(3599999), '59 分 59 秒');
  assert.equal(formatCountdown(0), '—');
});

test('暂停时间按本地日历跨年，午夜使用 24 小时制', () => {
  const now = new Date(2026, 11, 31, 23, 45);
  assert.equal(formatResumeTime(new Date(2026, 11, 31, 23, 55), now), '暂停至今天 23:55');
  assert.equal(formatResumeTime(new Date(2027, 0, 1), now), '暂停至明天 00:00');
  assert.equal(formatResumeTime(new Date(2027, 0, 1, 8), now), '暂停至明天 08:00');
});

test('天气状态、雪深与滑杆刻度为中文', () => {
  assert.equal(weatherStatus(1801, 12.34), '暴风雪 · 积雪 12.3 厘米');
  assert.equal(weatherStatus(0, 0), '此刻无雪');
  for (const label of Object.values(words)) {
    for (const value of [0, 0.1, 0.25, 0.5, 0.75, 1]) assert.match(label(value), /^\p{Script=Han}+$/u);
  }
});

// 只执行真实的业务逻辑，磁盘和 osascript 均由内存替身接管。
function mockFolders(records, respond) {
  const calls = [];
  const modules = {
    path, crypto, './ico': {},
    fs: {
      mkdirSync() {},
      statSync: () => ({ isDirectory: () => true }),
      existsSync: () => true,
      writeFileSync: () => calls.push('write'),
    },
    child_process: {
      execFile(cmd, args, opts, done) {
        assert.equal(cmd, 'osascript');
        const [mode, folder] = args.slice(4);
        calls.push(mode);
        done(null, respond(mode, folder), '');
      },
    },
  };
  const module = {};
  runInNewContext(readFileSync(new URL('../src/main/folders.js', import.meta.url), 'utf8'), {
    module, process: { platform: 'darwin' }, require: (name) => modules[name],
  });
  const store = new Map([['folders', records]]);
  return { calls, folders: new module.exports.FolderCustomizer('/mock', store) };
}

test('原图标备份失败时，不能写入或应用新图标', async () => {
  const { folders, calls } = mockFolders({}, () => 'ERR:backup');
  const [result] = await folders.apply(['/mock/雪'], 'snowcap', {});
  assert.equal(result.ok, false);
  assert.equal(result.error, '无法备份原图标。');
  assert.deepEqual(calls, ['backup']);
  assert.equal(folders.list().length, 0);
});

test('部分还原失败时只保留失败记录，提示原因并允许重试', async () => {
  let failed = true;
  const { folders, calls } = mockFolders({ '/mock/一': {}, '/mock/二': {} },
    (_, folder) => folder === '/mock/二' && failed ? 'ERR:clear' : 'OK');
  const results = await folders.restoreAll();
  assert.equal(restoreMessage(results), '有 1 项未能还原：无法清除图标，请检查文件夹权限。');
  assert.equal(folders.list().length, 1);
  assert.equal(folders.list()[0].path, '/mock/二');
  failed = false;
  assert.equal(restoreMessage(await folders.restoreAll()), '已还原所有文件夹图标');
  assert.deepEqual(calls, ['clear', 'clear', 'clear']);
  assert.equal(folders.list().length, 0);
});
