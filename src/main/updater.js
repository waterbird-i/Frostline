'use strict';
// macOS 包只有临时签名，Squirrel 无法核对替换包。新版本由应用退出后才运行的独立脚本换入原位置。
const { app, net, shell } = require('electron');
const crypto = require('node:crypto');
// 普通 fs 会把 app.asar 当目录，暂存与清理新旧应用包必须绕开这层封装。
const fs = require('original-fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { flavorFor, isNewer, parseSums, planRelease, releaseFromSums, tagFromPage } = require('./update-plan');

const REPO = 'waterbird-i/Frostline';
// 仅供本机验证假发布源。正式源只接受本仓库 Release 的下载地址。
const OVERRIDE = process.env.XUEQI_UPDATE_FEED || null;
const FEED = OVERRIDE || `https://api.github.com/repos/${REPO}/releases/latest`;
const PREFIX = OVERRIDE ? null : `https://github.com/${REPO}/releases/download/`;
const RELEASES = `https://github.com/${REPO}/releases/latest`;
const TAGS = `https://github.com/${REPO}/releases/tag/`;
const FIRST_MS = OVERRIDE ? 3000 : 60_000;
const EVERY_MS = 6 * 3600_000;

const MAC_SCRIPT = `pid=$1 target=$2 next=$3 backup=$4 relaunch=$5 home=$6
shift 6
n=0
while kill -0 "$pid" 2>/dev/null; do
  n=$((n + 1)); [ "$n" -gt 600 ] && exit 1
  sleep 0.1
done
if mv "$target" "$backup"; then
  if mv "$next" "$target"; then rm -rf "$home"; else mv "$backup" "$target"; fi
fi
[ "$relaunch" = 1 ] && /usr/bin/open "$target" --args "$@"
exit 0
`;
const WIN_SCRIPT = `param([int]$WaitPid, [string]$Kind, [string]$Source, [string]$Target, [int]$Relaunch)
Wait-Process -Id $WaitPid -Timeout 60 -ErrorAction SilentlyContinue
if ($Kind -eq 'setup') {
  $list = @('/S', '--updated')
  if ($Relaunch) { $list += '--force-run' }
  Start-Process -FilePath $Source -ArgumentList $list -Wait
} else {
  for ($i = 0; $i -lt 120; $i++) {
    try { Move-Item -LiteralPath $Source -Destination $Target -Force -ErrorAction Stop; break }
    catch { Start-Sleep -Milliseconds 500 }
  }
  if ($Relaunch) { Start-Process -FilePath $Target }
}
`;

const run = (file, args) => new Promise((resolve, reject) =>
  execFile(file, args, { timeout: 120_000 }, (err, out) => (err ? reject(err) : resolve(String(out).trim()))));

const bundlePath = () => path.resolve(process.execPath, '..', '..', '..');

function installTarget(flavor) {
  if (flavor === 'mac-zip') {
    const bundle = bundlePath();
    if (!bundle.endsWith('.app')) return null;
    // 从 DMG 或隔离转移路径直接运行时不可写，只能引导用户下载。
    try {
      fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
      fs.accessSync(bundle, fs.constants.W_OK);
    } catch { return null; }
    return bundle;
  }
  if (flavor === 'win-portable') return process.env.PORTABLE_EXECUTABLE_FILE || null;
  if (flavor === 'win-setup') return process.execPath;
  return null;
}

function createUpdater({ enabled, onChange }) {
  const flavor = flavorFor(process.platform, process.env);
  const supported = !!flavor && (app.isPackaged || !!OVERRIDE);
  const dir = path.join(app.getPath('userData'), 'updates');
  let status = { phase: 'idle', version: null, progress: 0, page: RELEASES, error: null };
  let busy = null, ready = null, relaunch = false, spawned = false;

  const set = (patch) => { status = { ...status, ...patch }; onChange(status); };

  async function fetchOk(url, accept) {
    const res = await net.fetch(url, { headers: { Accept: accept, 'User-Agent': 'xueqi-updater' }, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  }

  // 匿名 API 按出口 IP 每小时限 60 次，共用网络时常被用完。改读网页的最新版跳转与同版校验清单。
  async function latestRelease() {
    try {
      return await (await fetchOk(FEED, 'application/vnd.github+json')).json();
    } catch (err) {
      if (!PREFIX) throw err;
    }
    const page = await redirectTarget(RELEASES);
    const tag = tagFromPage(page, TAGS);
    if (!tag) throw new Error('无法获取最新版本');
    if (!isNewer(tag, app.getVersion())) return { tag_name: tag };
    const sums = await (await fetchOk(`${PREFIX}${tag}/SHA256SUMS`, 'text/plain')).text();
    return releaseFromSums(tag, page, PREFIX, sums);
  }

  // net.fetch 跟随跳转后不给出最终地址，只能用 net.request 截下跳转目标。
  function redirectTarget(url) {
    return new Promise((resolve, reject) => {
      const req = net.request({ url, method: 'HEAD', redirect: 'manual' });
      const timer = setTimeout(() => { req.abort(); reject(new Error('请求超时')); }, 30_000);
      const settle = (fn, value) => { clearTimeout(timer); fn(value); };
      req.setHeader('User-Agent', 'xueqi-updater');
      req.on('redirect', (status, method, to) => { req.abort(); settle(resolve, to); });
      req.on('response', () => settle(resolve, null));
      req.on('error', (err) => settle(reject, err));
      req.end();
    });
  }

  async function download(plan) {
    const sums = parseSums(await (await fetchOk(plan.sums, 'application/octet-stream')).text());
    const expected = sums.get(plan.asset.name);
    if (!expected) throw new Error('校验清单缺少安装包');
    fs.rmSync(dir, { recursive: true, force: true });
    const home = path.join(dir, plan.version);
    fs.mkdirSync(home, { recursive: true });
    const file = path.join(home, plan.asset.name);
    const res = await fetchOk(plan.asset.url, 'application/octet-stream');
    const total = Number(res.headers.get('content-length')) || plan.asset.size || 0;
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(file);
    const reader = res.body.getReader();
    let got = 0, shown = -1;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hash.update(value);
        got += value.length;
        if (!out.write(value)) await new Promise((r) => out.once('drain', r));
        const pct = total ? Math.min(99, Math.floor((got / total) * 100)) : 0;
        if (pct !== shown) set({ progress: (shown = pct) });
      }
    } finally {
      await new Promise((resolve) => out.end(resolve));
    }
    if (hash.digest('hex') !== expected) throw new Error('安装包校验失败');
    if (flavor !== 'mac-zip') return { home, next: file };
    const stage = path.join(home, 'stage');
    fs.mkdirSync(stage);
    await run('/usr/bin/ditto', ['-x', '-k', file, stage]);
    fs.rmSync(file);
    const apps = fs.readdirSync(stage).filter((n) => n.endsWith('.app'));
    if (apps.length !== 1) throw new Error('安装包内容不完整');
    const next = path.join(stage, apps[0]);
    const read = (bundle, key) => run('/usr/bin/plutil', ['-extract', key, 'raw', path.join(bundle, 'Contents', 'Info.plist')]);
    if (await read(next, 'CFBundleIdentifier') !== await read(bundlePath(), 'CFBundleIdentifier') ||
        await read(next, 'CFBundleShortVersionString') !== plan.version) throw new Error('安装包与当前应用不符');
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', next]);
    return { home, next };
  }

  function check(manual = false) {
    if (!supported) {
      if (manual) set({ phase: 'manual', version: null, page: RELEASES });
      return Promise.resolve();
    }
    if (busy || ready) return busy || Promise.resolve();
    busy = (async () => {
      set({ phase: 'checking', progress: 0, error: null });
      try {
        const release = await latestRelease();
        const plan = planRelease(release, { current: app.getVersion(), flavor, arch: process.arch, prefix: PREFIX });
        if (!plan) return set({ phase: manual ? 'latest' : 'idle', version: null });
        const page = plan.page || RELEASES;
        if (!plan.asset || !installTarget(flavor)) return set({ phase: 'manual', version: plan.version, page });
        set({ phase: 'downloading', version: plan.version, page, progress: 0 });
        ready = { ...(await download(plan)), version: plan.version };
        set({ phase: 'ready', progress: 100 });
      } catch (err) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 下次启动再清 */ }
        set({ phase: manual ? 'error' : 'idle', error: String(err?.message || err) });
      } finally {
        busy = null;
      }
    })();
    return busy;
  }

  // 应用退出时调用。没有已校验的新版本时什么也不做。
  function finish() {
    const target = installTarget(flavor);
    if (!ready || spawned || !target) return false;
    spawned = true;
    const detached = { detached: true, stdio: 'ignore', windowsHide: true };
    if (flavor === 'mac-zip') {
      const script = path.join(ready.home, 'install.sh');
      fs.writeFileSync(script, MAC_SCRIPT);
      spawn('/bin/sh', [script, String(process.pid), target, ready.next, path.join(ready.home, 'previous.app'),
        relaunch ? '1' : '0', ready.home, ...process.argv.slice(1)], detached).unref();
    } else {
      const script = path.join(ready.home, 'install.ps1');
      fs.writeFileSync(script, WIN_SCRIPT);
      spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
        '-File', script, '-WaitPid', String(process.pid), '-Kind', flavor === 'win-setup' ? 'setup' : 'portable',
        '-Source', ready.next, '-Target', target, '-Relaunch', relaunch ? '1' : '0'], detached).unref();
    }
    return true;
  }

  function start() {
    if (!supported) return;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 下次再清 */ }
    const auto = () => { if (enabled()) check(false); };
    setTimeout(auto, FIRST_MS).unref?.();
    setInterval(auto, EVERY_MS).unref?.();
  }

  return {
    start,
    check,
    finish,
    status: () => status,
    restart: () => { relaunch = true; return !!ready; },
    openPage: () => shell.openExternal(status.page || RELEASES),
  };
}

module.exports = { createUpdater };
