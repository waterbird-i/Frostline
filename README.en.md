# 雪栖 · A Frostline fork

[简体中文](README.md) · **English** · [日本語](README.ja.md)

This repository contains the Electron version of Xueqi. The [Rust version of Xueqi](https://github.com/waterbird-i/xueqi) lives in a separate repository.

Roll snowballs on your macOS desktop, build a snowman, and watch dodo strike a pose beside it.

![A red plow clears the top of a music player window. At the bottom of the screen, dodo smiles and lifts one foot beside a snowman in a red scarf.](docs/dodo-snowman.webp)

Build on the black-and-white dodo’s stretch of snow, clear of other snowballs and the step up to the Dock.

[Run locally](#run-from-source) · [Build](#build) · [About this fork](#changes-from-frostline)

<sub>雪栖 (Xueqi) 0.2.0 rendered these scenes on a simulated desktop. A script set the snow depth and moved the pointer.</sub>

## Roll a snowball

The app’s interface is in Simplified Chinese. English translations are in parentheses.

Wait for snow to settle on a window ledge or along the bottom of the screen. For a head start, open 「天气」 (Weather) and click 「来场暴风雪」 (Start a blizzard). The plows set off a few seconds after the storm ends.

**Glide the pointer slowly across the snow in a horizontal line. No clicking needed.** The ball grows as it rolls, leaving thinner snow behind.

Swipe quickly to uncover part of the screen. The first swipe can clear a thin layer or remove up to about 60% of a deep drift, leaving gentle slopes at both ends. Swipe over the same spot again within 3 seconds to remove up to 80% of the remaining snow. A third quick swipe can clear the rest. Pausing for more than 3 seconds resets the sequence.

![Left to right, a dashed blue ring appears around a snowball under the pointer, the third ball hovers over its drop target, and the finished snowman wears a hat and scarf.](docs/stacking.webp)

Roll two more snowballs on fresh patches of snow. Hover over the center of one until you see a dashed blue ring. Hold the left mouse button and drag it directly above another ball. Release when the landing guide appears. Stack the third ball and the hat and red scarf pop into place.

Or roll a ball toward dodo along the same stretch of snow. dodo looks down to watch it go by and sometimes kicks it right back.

## Here comes the plow

<p align="center">
  <img src="docs/dodo-plow.webp" alt="A plow approaches from the left. dodo crouches and jumps over it. The blade scatters the snowman, and dodo lands and looks back.">
</p>

In 「天气」 (Weather), click 「派出铲雪车」 (Send out the plows). dodo can jump over a plow. The snowman can’t. One touch of the blade and it scatters into snowflakes.

## Open the controls

The panel opens on first launch. Press Esc to hide it and the snow keeps falling. To bring it back, click the snowflake in the macOS menu bar or the Windows notification area.

<p align="center">
  <img src="docs/weather.webp" width="360" alt="The Weather tab has controls to start a blizzard, send out the plows, ask dodo to throw a snowball, or switch companions.">
  <img src="docs/compendium.webp" width="360" alt="The gallery shows dodo kicking a snowball back in the Snowball approaching preview, with controls to replay it or throw a snowball on the desktop.">
</p>

Missed the kick? Click 「换伙伴」 (Switch companion) to open 「图鉴」 (Gallery). Select dodo, then 「雪球靠近」 (Snowball approaching) to see both reactions. You can also switch to 「渡渡鸟」, the dodo bird in a green scarf.

You can replay the animations offline without using up any snow on your desktop. Click 「在桌面扔雪球」 (Throw a snowball on the desktop) and dodo scoops up a ball of snow, then sends it flying with a kick, a header, or a flick of the antenna.

Drag either the black or the white dodo to the top edge of a Finder or editor window and let go. Leave enough room above the window for dodo to stand. Both can share a ledge and follow it as you move or resize the window, even without snow. Drag one to another window or release it in open space to land on the ground or the Dock. Closing, minimizing, or covering the perch also sends dodo back down.

With 「设置 → 离开时屏幕结霜」 (Settings → Frost while away) on, frost grows inward from the corners and edges once your idle threshold passes. It covers the screen in about 10 minutes. Move the mouse, click, or press a key and the frost melts outward from the center of each display. Blizzards alone only frost the edges. Frost also stays at the edges when Xueqi detects a full-screen app or when an app on macOS keeps the display awake.

<details>
<summary>Click-through behavior, clearing snow, and folder icons</summary>

- Clicks pass through the snow except at the center of a draggable snowball or on either dodo. Turn off 「设置 → 用鼠标拨雪」 (Settings → Interact with snow using the mouse) to disable rolling, sweeping, and dragging.
- Dragging across displays cancels the drag. Both 「清空积雪」 (Clear snow) and 「暂停降雪」 (Pause snowfall) remove snowballs and snowmen. Right-click the snowflake to clear the snow, pause, or quit.
- The 「文件夹」 (Folders) tab changes the system icons of folders you select or drop onto it. Restore their icons before moving those folders or clearing app data. Avoid using Xueqi and Frostline to change the same folder’s icon at the same time.

</details>

## Automatic updates

Starting with 0.3.2, Xueqi checks this repository's latest release about a minute after launch and every 6 hours after that. When a newer version is out, it downloads the matching package in the background, verifies it against the release's SHA256SUMS, and installs it when you quit. To check right away, click 「检查更新」 (Check for updates) at the bottom of the panel, or right-click the snowflake and choose 「检查更新…」. Once the download finishes, click 「重启并更新」 (Restart and update) to switch over now. To stop background downloads, turn off 「设置 → 自动更新」 (Settings → Automatic updates).

- On a Mac, the new app's bundle ID, version and signature are checked before it replaces the old one. If the app's folder isn't writable, for example when running straight from the DMG, Xueqi only points you to the download page.
- On Windows, the installer build runs the new installer after quitting, and the portable build replaces its own executable.
- 0.3.0 and earlier have no updater. Install 0.3.2 manually once.

## Run from source

Run or build Xueqi from this repository. The upstream author’s installers, store release, and Homebrew package are for the original Frostline.

You’ll need Node.js 22.12 or later and npm. We recommend Node.js 24. Mac builds require macOS 13 or later. Windows builds target x64. Quit any other version of Xueqi before starting this one.

```sh
git clone https://github.com/waterbird-i/Frostline.git
cd Frostline
npm ci
npm start
```

## Build

On a Mac with Apple silicon, you can build and open the app directly.

```sh
npm run pack:mac
open "dist-v2/mac-arm64/雪栖.app"
```

| Command | Purpose |
| --- | --- |
| `npm run prep:cross` | Install Koffi’s native dependencies before building for another architecture or operating system. |
| `npm run dist:mac` | Build DMGs and ZIPs for Apple silicon and Intel on a Mac. The ZIPs feed in-app updates. |
| `npm run dist:win` | Build a Windows x64 installer and a portable executable. Running this on Windows is recommended. |

These commands write to `dist-v2/` and do not publish the builds. Mac builds use a local ad hoc signature and have not been notarized by Apple.

<details>
<summary>Development, tests, and offscreen demos</summary>

`npm run dev` enables development logs and keeps the panel open when it loses focus. `npm test` runs the automated tests.

Run `python3 dev/serve.py 5318`, then open the [simulated desktop](http://127.0.0.1:5318/dev/harness.html) or the [demo panel](http://127.0.0.1:5318/dev/panel.html) in your browser. The demos leave your system folder icons untouched.

```sh
# Capture key frames of rolling, stacking, and plowing on a simulated desktop
node_modules/.bin/electron scripts/capture-v2.js capture/v2/stills

# Check the packaged app on macOS with a temporary profile
node_modules/.bin/electron scripts/verify-v2.js "dist-v2/mac-arm64/雪栖.app/Contents/Resources/app.asar" capture/v2/check
```

Add `--frames` to the capture command to save every frame. The verification script sends simulated input only to the test windows. It simulates sleep and a renderer process exit within the test instance.

</details>

## Changes from Frostline

[waterbird-i](https://github.com/waterbird-i/Frostline) adapted Xueqi from [Frostline](https://github.com/Yvsleyen00941/Frostline) by Yorben Vander Sleyen. It retains the original [MIT license](LICENSE).

Snow on window ledges, sweeping, red snowplows, and multi-display snowfall come from Frostline. Xueqi adds [snowballs and snowmen](src/overlay/engine/snowplay.js), [companion reactions](src/overlay/engine/dodoReactions.js), and an [animation gallery](src/panel/compendium.js). The panel and tray menu are in Simplified Chinese.

Xueqi uses [window positions and sizes](src/native/) to work out where snow should settle, without taking screenshots. It stores settings, runtime state, and icon backups separately in `~/Library/Application Support/雪栖/` on macOS or `%APPDATA%\雪栖\` on Windows. It does not import data from Frostline.
