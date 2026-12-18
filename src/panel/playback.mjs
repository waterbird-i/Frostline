// 原生显隐、页面遮挡和标签切换可能以任意顺序到达。整个面板只持有一条雪花动画和一个统计定时器。
export function panelPlayback({ sky, heroSky, book, onVisible, poll }) {
  let shown, ready = false, tab = 'snow';
  let frame = null, last = null, timer = null;

  function paint(now) {
    const dt = last === null ? 0 : Math.min(0.05, (now - last) / 1000);
    last = now;
    sky.draw(now, dt);
    if (tab === 'snow') heroSky.draw(now, dt);
    frame = requestAnimationFrame(paint);
  }

  function sync() {
    const active = ready && shown === true && !document.hidden;
    book.show(active && tab === 'book');
    if (active === (frame !== null)) return;
    onVisible(active);
    if (active) {
      frame = requestAnimationFrame(paint);
      timer = setInterval(poll, 1000);
      poll();
    } else {
      cancelAnimationFrame(frame);
      clearInterval(timer);
      frame = timer = last = null;
    }
  }

  document.addEventListener('visibilitychange', sync);
  return {
    init(visible) {
      // 等待 panel:get 期间收到的窗口事件比初始快照更新。
      shown ??= visible;
      ready = true;
      sync();
    },
    show(visible) { shown = visible; sync(); },
    select(next) { tab = next; sync(); },
  };
}
