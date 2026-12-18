import { Dodo } from '../overlay/engine/dodo.js';
import { Roof } from '../overlay/engine/roofs.js';
import { companionSprites } from '../overlay/engine/winterSprites.js';
import { birdPortrait, drawPart } from '../overlay/engine/winterArt.js';
import { INK_SCALE, walkDistance } from '../overlay/engine/dodoMotion.js';
import { drawInk } from '../overlay/engine/dodoArt.js';
import { encounterPage } from './encounters.js';

// 对应客户端 LOCAL_PET_ACTIONS 的五个本地条目。GIF 原样播放，缩略图取自各自的关键帧。
const originals = [
  { id: 'idle', file: 'idle', title: '待机中~', text: '歇脚时，偶尔对你眨眨眼。' },
  { id: 'appear', file: 'appear', title: '我来了！', text: '启动雪栖时，从洞里探出头。' },
  { id: 'drag_hold', file: 'drag', title: '起飞！', text: '按住黑色或白色 dodo，拖到窗口上沿。' },
  { id: 'drag_release', file: 'fall', title: '着陆~', text: '松手停在窗沿，拖到空处就能落回地面。' },
  { id: 'exit', file: 'exit', title: '拜拜啦~', text: '退出雪栖时，转动天线飞走。' },
];
const inkActions = [
  { id: 'step', walk: 0, title: '小步走', text: '脚尖轻抬，稳稳落脚。', still: 0.17 },
  { id: 'hum', walk: 1, title: '哼歌走', text: '迈大步，跟着拍子点头。', still: 0.29 },
  { id: 'hop', walk: 2, title: '并脚跳', text: '双脚蹬雪，落地一顿。', still: 0.34 },
  { id: 'kick', play: 0, title: '脚背挑球', text: '铲起雪球，脚尖送出。', still: 1.45 },
  { id: 'header', play: 1, title: '脑门顶球', text: '先挑高，再探头一顶。', still: 1.39 },
  { id: 'spring', play: 2, title: '天线弹球', text: '吸起雪球，蓄力弹出。', still: 1.45 },
  { id: 'dodge', encounter: 4.15, title: '铲车来了', text: '蹲一蹲，跳过铲车，再回头瞧瞧。', still: 1.6 },
  { id: 'ball', encounter: 5.1, title: '雪球靠近', text: '低头看它滚过，偶尔踢回去。', still: 3.1 },
  { id: 'celebrate', encounter: 5, title: '雪人诞生', text: '堆好雪人，走到身旁翘起脚。', still: 2.9 },
];
const birdActions = [
  { id: 'walk', title: '雪地散步', text: '踩着松软的雪，走上几步。', still: 0.16 },
  { id: 'hold', title: '捧雪', text: '弯下身，捧起一小团雪。', still: 0.96 },
  { id: 'throw', title: '扔雪球', text: '往后一仰，向远处抛出雪球！', still: 1.55 },
];
const birdIdle = { id: 'idle', title: '等雪来', text: '裹好绿围巾，等一场大雪。', still: 0.6 };

// 面板只在自己的小雪面上走动、取雪。预览在球离开画页后结束，不触碰桌面状态。
function scene(character, { id, walk, play }) {
  const ground = new Roof('preview', 'ground');
  ground.setGeometry(360, 0);
  ground.h.fill(14);
  ground.lumps.fill(0);
  const d = new Dodo(ground, { walk: () => walk, play: () => play });
  d.character = character;
  d.lx = 64;
  // 并脚跳在小画页里走两拍，给落地后的耳朵和两侧靴尖都留足空间。
  d.goal = id === 'walk' ? 280 : d.lx + (walk != null ? walkDistance(walk, walk === 2 ? 4 / 3 : 2) : 0);
  if (play != null || id === 'hold' || id === 'throw') d.request();
  return d;
}

function paint(canvas, d, { id, walk, play }) {
  const g = canvas.getContext('2d');
  const fullPage = canvas.id === 'preview';
  const size = (d.character === 'bird' ? 84 : play != null ? 91 : walk != null ? 96 : 72) * (fullPage ? 1.2 : 1);
  const scale = canvas.width / size;
  g.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height * (fullPage ? 0.84 : 0.91));
  g.clearRect(-size / 2, -size, size, size * 1.2);
  const offset = play != null ? -8 : walk != null ? (fullPage ? d.lx - (64 + d.goal) / 2 : 0)
    : id === 'throw' ? -6 : id === 'walk' ? 5 * (d.time - 1) : 0;
  companionSprites((name, x, y, w, _z, angle = 0, alpha = 1, h = Math.abs(w)) => {
    g.save();
    if (name === 'inkHead') {
      g.translate(offset, 0);
      g.scale(INK_SCALE * d.dir, INK_SCALE);
      drawInk(g, d.inkPose());
      g.restore();
      return;
    }
    g.translate(x - d.x + offset, y - d.y);
    g.rotate(angle);
    g.scale(w / 64, h / 64);
    g.globalAlpha = alpha;
    if (name === 'shadow' || name === 'flake') {
      g.fillStyle = name === 'shadow' ? '#34547766' : '#9fcfff';
      g.beginPath(); g.arc(0, 0, 24, 0, Math.PI * 2); g.fill();
    } else drawPart(g, name);
    g.restore();
  }, d);
}

function still(canvas, character, action) {
  if (action.encounter) return encounterPage(action.id, canvas)(action.still);
  const d = scene(character, action);
  d.step(action.still, null, true, false);
  paint(canvas, d, action);
}

export function compendium() {
  const $ = id => document.getElementById(id);
  const grid = $('actions'), preview = $('preview'), original = $('original');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let character, selected, open = false, frame, replay = 0;
  birdPortrait($('bird-icon').getContext('2d'), $('bird-icon').width);

  function play(explicit = false) {
    cancelAnimationFrame(frame);
    original.removeAttribute('src');
    if (!open || document.hidden || !selected) return;
    const { file, id } = selected;
    original.hidden = !file;
    preview.hidden = !!file;
    const animate = explicit || !reduced.matches;
    if (file) {
      // 登场只播一遍，重播时重新从 GIF 首帧开始。
      original.src = '../../assets/dodo/' + file + (animate ? '.gif?' + ++replay : '.png');
      return;
    }
    if (!animate) return still(preview, character, selected);
    const encounter = selected.encounter && encounterPage(id, preview);
    const d = encounter ? null : scene(character, selected);
    if (id === 'throw') d.step(0.75, null, true, false);
    let last = performance.now();
    const end = selected.encounter ?? { idle: 4, walk: 2, hold: 1, throw: 2.24 }[id] ?? (selected.walk != null ? 2 : 2.15);
    function tick(now) {
      const dt = Math.min(0.05, Math.max(0, now - last) / 1000);
      last = now;
      if (encounter) {
        if (encounter(dt) < end) frame = requestAnimationFrame(tick);
        return;
      }
      // 小画页里只看得到出手的一瞬，放慢挥臂，桌面投掷速度保持不变。
      d.step(id === 'throw' && d.time > 1.3 && d.time < 1.73 ? dt * 0.5 : dt, null, true, false);
      paint(preview, d, selected);
      if (d.time < end) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }

  function select(action, explicit = false) {
    selected = action;
    for (const button of grid.children) {
      const on = button.dataset.action === action.id;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    }
    $('origin').textContent = action.file ? 'dodo 原作' : action.walk != null ? '走路 · ' + 'ABC'[action.walk]
      : action.play != null ? '玩雪 · ' + 'ABC'[action.play] : action.encounter ? '雪地奇遇' : '雪栖动作';
    $('action-name').textContent = action.title;
    $('description').textContent = action.text;
    play(explicit);
  }

  function render(next, enabled) {
    $('book-throw').disabled = !enabled;
    if (character === next) return;
    character = next;
    const bird = character === 'bird';
    const portrait = $('dodo');
    const g = portrait.getContext('2d');
    g.resetTransform();
    g.clearRect(0, 0, portrait.width, portrait.height);
    if (bird) birdPortrait(g, portrait.width);
    else still(portrait, character, { id: 'idle', still: 0.6 });
    $('throw').querySelector('span').textContent = bird ? '让渡渡鸟扔雪球' : '让 dodo 扔雪球';
    const entries = bird ? [birdIdle, ...birdActions] : [...originals, ...inkActions];
    grid.classList.toggle('ink-actions', !bird);
    $('total').textContent = '共 ' + entries.length + ' 个动作';
    grid.replaceChildren();
    for (const action of entries) {
      const button = document.createElement('button');
      button.dataset.action = action.id;
      if (action.encounter) button.dataset.group = 'encounter';
      if (action.walk != null || action.play != null) {
        button.dataset.group = action.walk != null ? 'walk' : 'play';
        button.setAttribute('aria-label', (action.walk != null ? '走路 ' : '玩雪 ') +
          'ABC'[action.walk ?? action.play] + ' ' + action.title);
      }
      const icon = document.createElement(action.file ? 'img' : 'canvas');
      icon.setAttribute('aria-hidden', 'true');
      if (action.file) icon.src = '../../assets/dodo/' + action.file + '.png';
      else {
        icon.width = icon.height = 150;
        still(icon, character, action);
      }
      button.append(icon, action.title);
      button.addEventListener('click', () => select(action, true));
      grid.append(button);
    }
    select(entries.find(action => action.id === selected?.id) || entries[0]);
  }

  $('replay').addEventListener('click', () => play(true));
  document.addEventListener('visibilitychange', () => play());
  reduced.addEventListener('change', () => play());
  return { render, show(visible) { open = visible; if (selected) play(); } };
}
