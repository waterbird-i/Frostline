# 雪栖 · 基于 Frostline

**简体中文** · [English](README.en.md) · [日本語](README.ja.md)

这里是雪栖的 Electron 版。另有独立的 [Rust 版雪栖](https://github.com/waterbird-i/xueqi)。

在 macOS 桌面上用鼠标滚雪球，堆个雪人，等 dodo 来合影。

![红色铲雪车在音乐窗口上推雪，屏幕底部的 dodo 翘起一只脚，笑着站在红围巾雪人旁边](docs/dodo-snowman.webp)

把雪人堆在黑白 dodo 脚下那段雪面上，别让其他雪球或 Dock 台阶挡住它的路。

[从源码运行](#本地运行) · [构建安装包](#构建) · [与原作的区别](#与原作的区别)

<sub>画面由雪栖 0.2.0 在模拟桌面上渲染，演示脚本控制雪量和鼠标轨迹。</sub>

## 试试滚雪球

等窗沿或屏幕底部积一层雪。想快一点，就在「天气」里点「来场暴风雪」。雪停几秒后，铲雪车会自动出发。

**沿着积雪横向慢划，不用按键。** 雪球越滚越大，滚过的地方就薄了。

想看清被雪挡住的地方，就用鼠标快速划过。薄雪一笔就能扫开，厚雪第一笔最多扫掉约六成，两端留下缓坡。在同一处连续快划，每笔间隔不超过 3 秒，第二笔最多扫掉剩余积雪的八成，第三笔就能扫到底。停超过 3 秒再划，会从第一笔重新算起。

![从左到右，指针停在球心时出现蓝色虚线圈，拖着第三颗球对准落点，松手后雪人戴上了帽子和围巾](docs/stacking.webp)

换两处再各滚一颗。把指针移到球心，等蓝色虚线圈出现，按住左键拖到另一颗正上方。看到落点提示就松手。第三颗一放稳，帽子和红围巾就都齐了。

也可以先不堆，沿着 dodo 脚下的积雪滚一颗过去。它会低头目送，偶尔还会一脚踢回来。

## 铲车来了

<p align="center">
  <img src="docs/dodo-plow.webp" alt="铲雪车从左边驶来，dodo 蹲下跳过车顶，铲刃撞散雪人，dodo 落地后回头看">
</p>

在「天气」里点「派出铲雪车」。车开到跟前，dodo 会跳过去，雪人可不会。铲刃一碰，雪人就散成了雪花。

## 从菜单栏开始

首次启动会打开面板。按 Esc 收起面板，雪照下。想再打开，点 macOS 菜单栏或 Windows 通知区域里的雪花。

<p align="center">
  <img src="docs/weather.webp" width="360" alt="天气页可以发起暴风雪、派出铲雪车、让 dodo 扔雪球或换伙伴">
  <img src="docs/compendium.webp" width="360" alt="图鉴中选中了「雪球靠近」，dodo 正抬脚把雪球踢回去，下方可重播动作或在桌面扔雪球">
</p>

没等到回踢？点「换伙伴」打开图鉴，选 dodo 的「雪球靠近」，两种反应都会演一遍。这里也能换成戴绿围巾的渡渡鸟。

图鉴里的动作可以离线重播，不消耗桌面积雪。点「在桌面扔雪球」，dodo 会从脚边取雪，用脚背挑、脑门顶，或拿天线把球弹出去。

**把 dodo 放到窗沿上。** 按住黑色或白色 dodo，拖到访达、编辑器等窗口的上沿再松手。两只可以站在同一扇窗上，移动窗口或调整大小时会一起跟随。窗沿上方要留出够它站立的空间，没下雪也能玩。

再拖一次可以换窗。拖到空处松手，或关掉、最小化窗口、遮住落脚处，dodo 会落回地面或 Dock 顶上。

打开「设置 → 离开时屏幕结霜」，超过设定的离开时间后，霜花会从四角和边缘向内生长，约 10 分钟铺满屏幕。移动鼠标、点击或按键，霜就从每块屏幕的中央向外化开。暴风雪只会让四角结霜。检测到全屏应用，或 macOS 上有应用阻止显示器休眠时，霜也只停在四周。

<details>
<summary>鼠标穿透、清雪和文件夹图标</summary>

- 雪景默认允许点击穿透，只有可拖动的球心和两只 dodo 的局部热区会接住鼠标。关闭「设置 → 用鼠标拨雪」会停用滚雪、扫雪和拖动。
- 跨屏拖动会取消。「清空积雪」和「暂停降雪」都会移除雪球和雪人。右键点雪花也能清雪、暂停或退出。
- 「文件夹」会更改你选中或拖入的文件夹图标。移动文件夹或清理应用数据前，请先还原图标。避免让雪栖和原作同时修改同一文件夹。

</details>

## 自动更新

从 0.3.2 起，雪栖会在启动约 1 分钟后检查本仓库的最新 Release，之后每 6 小时检查一次。有新版本时，它会在后台下载对应的安装包，用同一 Release 的 SHA256SUMS 校验，退出时自动安装。想立刻看看，点面板底部的「检查更新」，或右键雪花选「检查更新…」。下载完成后点「重启并更新」就能马上换新。不想后台下载，可以关掉「设置 → 自动更新」。

- Mac 上会先核对新版的包标识、版本和签名，再替换原来的应用。直接在 DMG 里运行等应用目录不可写的情况，只会提示前往下载页。
- Windows 安装版退出后运行新的安装程序，便携版直接替换原文件。
- 0.3.0 及更早的版本没有更新入口，请手动安装一次 0.3.2。

## 本地运行

请从本仓库运行或构建雪栖。原作者提供的安装包、商店版和 Homebrew 包对应原版 Frostline。

需要 Node.js 22.12 或更高版本及 npm，建议使用 Node.js 24。Mac 需要 macOS 13 或更高版本，Windows 的打包目标为 x64。若已打开其他版本的雪栖，请先退出。

```sh
git clone https://github.com/waterbird-i/Frostline.git
cd Frostline
npm ci
npm start
```

## 构建

在 Apple 芯片 Mac 上，可以直接打开本机构建的应用。

```sh
npm run pack:mac
open "dist-v2/mac-arm64/雪栖.app"
```

| 命令 | 用途 |
| --- | --- |
| `npm run prep:cross` | 跨架构或跨系统打包前，补齐 Koffi 原生依赖 |
| `npm run dist:mac` | 在 Mac 上生成 Apple 芯片和 Intel 两种 DMG 与 ZIP。ZIP 供应用内更新使用 |
| `npm run dist:win` | 生成 Windows x64 安装版和便携版，建议在 Windows 上运行 |

以上命令将产物写入 `dist-v2/`，不会自动发布。Mac 构建使用本地临时签名，未经 Apple 公证。

<details>
<summary>开发、测试与离屏演示</summary>

`npm run dev` 会开启开发日志，面板失焦后保持打开。`npm test` 运行自动化测试。

运行 `python3 dev/serve.py 5318` 后，在浏览器打开 [模拟桌面](http://127.0.0.1:5318/dev/harness.html) 或 [模拟面板](http://127.0.0.1:5318/dev/panel.html)。演示不会改动系统文件夹图标。

```sh
# 验证两只 dodo 在模拟窗口间拖放、跟随和脱离，输出六张离屏画面
node_modules/.bin/electron scripts/verify-perch.js . capture/perch --retina

# 在模拟桌面上录制滚雪球、堆雪人和铲雪车的关键帧
node_modules/.bin/electron scripts/capture-v2.js capture/v2/stills

# 在 macOS 上用临时配置检查已构建的应用
node_modules/.bin/electron scripts/verify-v2.js "dist-v2/mac-arm64/雪栖.app/Contents/Resources/app.asar" capture/v2/check
```

录制命令加上 `--frames` 可输出连续画面。验证脚本只向测试窗口发送模拟输入，会在测试进程内模拟休眠和渲染进程退出。

</details>

## 与原作的区别

雪栖由 [waterbird-i](https://github.com/waterbird-i/Frostline) 基于 Yorben Vander Sleyen 的 [Frostline](https://github.com/Yvsleyen00941/Frostline) 改编，沿用 [MIT 许可证](LICENSE)。

窗沿积雪、扫雪、红色铲雪车和多屏雪景来自原作。雪栖加入了[滚雪球与堆雪人](src/overlay/engine/snowplay.js)、[伙伴互动](src/overlay/engine/dodoReactions.js)和[动作图鉴](src/panel/compendium.js)，面板和托盘菜单也换成了简体中文。

雪栖根据[窗口位置和大小](src/native/)计算积雪，无需截取桌面画面。设置、运行状态和图标备份独立保存在 `~/Library/Application Support/雪栖/`（macOS）或 `%APPDATA%\雪栖\`（Windows），不迁移原作数据。
