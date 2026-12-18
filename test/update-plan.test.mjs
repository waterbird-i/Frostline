import test from 'node:test';
import assert from 'node:assert/strict';
import plan from '../src/main/update-plan.js';

const { isNewer, flavorFor, pickAsset, parseSums, planRelease, tagFromPage, releaseFromSums } = plan;
const PREFIX = 'https://github.com/waterbird-i/Frostline/releases/download/';
const asset = (name) => ({ name, size: 10, browser_download_url: PREFIX + 'v0.4.0/' + name });
const release = (over = {}) => ({
  tag_name: 'v0.4.0', html_url: 'https://github.com/waterbird-i/Frostline/releases/tag/v0.4.0',
  assets: ['xueqi-macOS-arm64-v0.4.0.dmg', 'xueqi-macOS-arm64-v0.4.0.zip', 'xueqi-macOS-x64-v0.4.0.zip',
    'xueqi-Windows-x64-Setup-v0.4.0.exe', 'xueqi-Windows-x64-Portable-v0.4.0.exe', 'SHA256SUMS'].map(asset),
  ...over,
});

test('只在正式版本号更大时更新', () => {
  assert.equal(isNewer('0.3.1', '0.3.0'), true);
  assert.equal(isNewer('v0.10.0', '0.9.9'), true);
  assert.equal(isNewer('0.3.0', '0.3.0'), false);
  assert.equal(isNewer('0.2.9', '0.3.0'), false);
  assert.equal(isNewer('0.4.0-beta.1', '0.3.0'), false);
  assert.equal(isNewer('garbage', '0.3.0'), false);
});

test('按平台、架构和安装形态选包', () => {
  const assets = release().assets;
  assert.equal(flavorFor('darwin', {}), 'mac-zip');
  assert.equal(flavorFor('win32', {}), 'win-setup');
  assert.equal(flavorFor('win32', { PORTABLE_EXECUTABLE_FILE: 'C:\\x.exe' }), 'win-portable');
  assert.equal(flavorFor('linux', {}), null);
  assert.equal(pickAsset(assets, 'mac-zip', 'arm64').name, 'xueqi-macOS-arm64-v0.4.0.zip');
  assert.equal(pickAsset(assets, 'mac-zip', 'x64').name, 'xueqi-macOS-x64-v0.4.0.zip');
  assert.equal(pickAsset(assets, 'win-setup', 'x64').name, 'xueqi-Windows-x64-Setup-v0.4.0.exe');
  assert.equal(pickAsset(assets, 'win-portable', 'x64').name, 'xueqi-Windows-x64-Portable-v0.4.0.exe');
  assert.equal(pickAsset(assets, 'win-setup', 'arm64'), null);
  assert.equal(pickAsset(['SHA256SUMS'].map(asset), 'mac-zip', 'arm64'), null);
});

test('解析 sha256sum 与 shasum 两种格式', () => {
  const h = 'a'.repeat(64), g = 'b'.repeat(64);
  const sums = parseSums(`${h}  xueqi-macOS-arm64-v0.4.0.zip\r\n${g} *Setup.exe\nnot a line\n`);
  assert.equal(sums.get('xueqi-macOS-arm64-v0.4.0.zip'), h);
  assert.equal(sums.get('Setup.exe'), g);
  assert.equal(sums.size, 2);
});

test('Release 归纳为下载计划', () => {
  const opts = { current: '0.3.1', flavor: 'mac-zip', arch: 'arm64', prefix: PREFIX };
  const p = planRelease(release(), opts);
  assert.equal(p.version, '0.4.0');
  assert.equal(p.asset.name, 'xueqi-macOS-arm64-v0.4.0.zip');
  assert.equal(p.sums, PREFIX + 'v0.4.0/SHA256SUMS');
  assert.equal(planRelease(release(), { ...opts, current: '0.4.0' }), null);
  assert.equal(planRelease(release({ prerelease: true }), opts), null);
  assert.equal(planRelease(release({ draft: true }), opts), null);
});

test('缺校验文件、外部地址或不支持的平台只给下载页', () => {
  const opts = { current: '0.3.1', flavor: 'mac-zip', arch: 'arm64', prefix: PREFIX };
  const noSums = release({ assets: release().assets.filter((a) => a.name !== 'SHA256SUMS') });
  assert.equal(planRelease(noSums, opts).asset, null);
  const foreign = release({ assets: release().assets.map((a) => ({ ...a, browser_download_url: 'https://evil.example/' + a.name })) });
  assert.equal(planRelease(foreign, opts).asset, null);
  const linux = planRelease(release(), { ...opts, flavor: null });
  assert.equal(linux.asset, null);
  assert.match(linux.page, /releases\/tag\/v0\.4\.0$/);
  assert.equal(planRelease(foreign, { ...opts, prefix: null }).asset.url, 'https://evil.example/xueqi-macOS-arm64-v0.4.0.zip');
});

test('API 被限流时由最新版跳转和校验清单拼出发布信息', () => {
  const tags = 'https://github.com/waterbird-i/Frostline/releases/tag/';
  assert.equal(tagFromPage(tags + 'v0.4.0', tags), 'v0.4.0');
  assert.equal(tagFromPage(tags + 'v0.4.0\n', tags), 'v0.4.0');
  for (const url of ['https://github.com/waterbird-i/Frostline/releases', tags + '0.4.0', tags + 'v0.4.0-beta', tags + 'v0.4']) {
    assert.equal(tagFromPage(url, tags), null);
  }
  const h = 'a'.repeat(64);
  const sums = [`${h}  ../evil-macOS-arm64.zip`, `${h}  xueqi-macOS-arm64-v0.4.0.zip`, `${h} *xueqi-Windows-x64-Setup-v0.4.0.exe`].join('\n');
  const rel = releaseFromSums('v0.4.0', tags + 'v0.4.0', PREFIX, sums);
  assert.equal(rel.assets.length, 3);
  const mac = planRelease(rel, { current: '0.3.1', flavor: 'mac-zip', arch: 'arm64', prefix: PREFIX });
  assert.equal(mac.asset.url, PREFIX + 'v0.4.0/xueqi-macOS-arm64-v0.4.0.zip');
  assert.equal(mac.sums, PREFIX + 'v0.4.0/SHA256SUMS');
  assert.ok(planRelease(rel, { current: '0.3.1', flavor: 'win-setup', arch: 'x64', prefix: PREFIX }).asset);
  assert.equal(planRelease({ tag_name: 'v0.3.1' }, { current: '0.3.1', flavor: 'mac-zip', arch: 'arm64', prefix: PREFIX }), null);
});
