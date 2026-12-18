'use strict';
// 只认 GitHub Release 的正式版本号和同一发布里的 SHA256SUMS。不联网，便于单测。

function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
  return m ? m.slice(1).map(Number) : null;
}

function isNewer(candidate, current) {
  const a = parseVersion(candidate), b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// 'mac-zip' | 'win-setup' | 'win-portable'；其余平台不提供自动更新。
function flavorFor(platform, env) {
  if (platform === 'darwin') return 'mac-zip';
  if (platform === 'win32') return env.PORTABLE_EXECUTABLE_FILE ? 'win-portable' : 'win-setup';
  return null;
}

function pickAsset(assets, flavor, arch) {
  const match = {
    'mac-zip': (n) => n.includes(`macOS-${arch}`) && n.endsWith('.zip'),
    'win-setup': (n) => n.includes('Windows-x64-Setup') && n.endsWith('.exe'),
    'win-portable': (n) => n.includes('Windows-x64-Portable') && n.endsWith('.exe'),
  }[flavor];
  if (!match || (flavor !== 'mac-zip' && arch !== 'x64')) return null;
  return (assets || []).find((a) => a && typeof a.name === 'string' && match(a.name)) || null;
}

function parseSums(text) {
  const sums = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (m) sums.set(m[2], m[1]);
  }
  return sums;
}

// 把 Release JSON 归纳成更新计划。返回 null 表示没有更新。
function planRelease(release, { current, flavor, arch, prefix }) {
  if (!release || release.draft || release.prerelease) return null;
  const version = String(release.tag_name || '').replace(/^v/, '');
  if (!isNewer(version, current)) return null;
  const page = typeof release.html_url === 'string' ? release.html_url : null;
  const asset = flavor ? pickAsset(release.assets, flavor, arch) : null;
  const sums = (release.assets || []).find((a) => a && a.name === 'SHA256SUMS');
  const trusted = (a) => a && typeof a.browser_download_url === 'string' &&
    (!prefix || a.browser_download_url.startsWith(prefix));
  if (!trusted(asset) || !trusted(sums)) return { version, page, asset: null };
  return {
    version, page,
    asset: { name: asset.name, size: asset.size, url: asset.browser_download_url },
    sums: sums.browser_download_url,
  };
}

// 最新版跳转的落地页只认本仓库的正式版本标签。
function tagFromPage(url, tags) {
  const text = String(url || '').trim();
  if (!text.startsWith(tags)) return null;
  const tag = text.slice(tags.length);
  return tag.startsWith('v') && parseVersion(tag) ? tag : null;
}

// 由同版 SHA256SUMS 拼出与 API 同构的发布信息。文件名要拼进下载地址，只收普通字符。
function releaseFromSums(tag, page, prefix, text) {
  const names = [...parseSums(text).keys()].filter((n) => /^[A-Za-z0-9._-]+$/.test(n));
  return {
    tag_name: tag,
    html_url: page,
    assets: [...names, 'SHA256SUMS'].map((name) => ({ name, size: 0, browser_download_url: `${prefix}${tag}/${name}` })),
  };
}

module.exports = { parseVersion, isNewer, flavorFor, pickAsset, parseSums, planRelease, tagFromPage, releaseFromSums };
