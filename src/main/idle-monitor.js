'use strict';

const IDLE_POLL_MS = 1500;
const FROST_POLL_MS = 200;

class IdleMonitor {
  constructor(native, fallback, notify, preview = false) {
    this.native = native;
    this.fallback = fallback;
    this.notify = notify;
    this.preview = preview;
    this.visible = false;
    this.nextCheck = 0;
  }

  sample() {
    const now = performance.now();
    const raw = this.native.seconds?.();
    const precise = Number.isFinite(raw) && raw >= 0;
    let idle = precise ? raw : this.fallback();
    if (this.preview) idle = Math.min(idle, now / 1000);
    // 比较两次采样推算出的事件时间，连续输入时即使空闲值没有跨秒也能识别。
    const event = now - idle * 1000;
    const input = precise ? event > this.lastEvent + 35 : idle < this.lastIdle;
    this.lastIdle = idle;
    this.lastEvent = event;
    if (now >= this.nextCheck) {
      this.awake = this.native.displayAwake?.() ?? process.platform === 'darwin';
      this.nextCheck = now + IDLE_POLL_MS;
    }
    return { idle, input, awake: this.awake || !precise };
  }

  schedule(visible) {
    if (this.timer && this.visible === visible) return;
    if (visible && !this.visible) this.sample(); // 发起暴风雪的那次点击发生在霜出现之前
    this.visible = visible;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      const sample = this.sample();
      if (this.visible || Math.floor(sample.idle) !== this.sent || sample.awake !== this.sentAwake) {
        this.notify(sample);
        this.sent = Math.floor(sample.idle);
        this.sentAwake = sample.awake;
      }
      this.schedule(this.visible);
    }, visible ? FROST_POLL_MS : IDLE_POLL_MS);
  }
}

module.exports = { IdleMonitor, IDLE_POLL_MS, FROST_POLL_MS };
