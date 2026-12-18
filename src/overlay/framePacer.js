// 本机 rAF 时间戳量化到 0.1 ms。两个端点各有约 1 ms 抖动时，间隔可能差 2 ms。
const QUANTUM = 0.1 + 1e-6;
const JITTER = 2;

// 每个覆盖层独立计时，调度余量只用于准入，不写入物理或指针采样。
export class FramePacer {
  reset(now, hz) {
    this.period = 1000 / hz;
    this.next = now + this.period;
    this.previous = now;
    this.samples = this.interval = 0;
    this.recovering = false;
    this.busyUntil = now;
  }

  // 只有回调节奏与目标周期成整数比，才按双端抖动提前准入。
  // 启动阶段平均间隔尚不可靠，要求实测或预计的末次间隔也落在同一节拍上。
  tolerance(gap, early) {
    const period = this.period;
    if (gap >= 0.9 * period) return Math.max(JITTER, 0.1 * period);
    const tick = period / Math.max(1, Math.round(period / this.interval));
    const aligned = Math.abs(tick - this.interval) * this.samples <= JITTER;
    const settled = this.samples >= 8 || Math.abs(gap - tick) <= QUANTUM || Math.abs(gap + early - tick) <= QUANTUM;
    return aligned && settled ? JITTER : 1.25;
  }

  due(now, busy = false) {
    const gap = now - this.previous;
    if (gap <= 0) return false;
    this.previous = now;
    const period = this.period, early = this.next - now;
    // 只看真实回调间隔和实际迟到量。超过一个周期再多出四分之一，丢弃欠账。
    const stalled = gap > 1.25 * period || -early > 1.25 * period;
    // 前 16 次取真实平均，此后平滑跟踪变频。估算值只影响容差，不修改截止时间。
    if (stalled) this.samples = this.interval = 0;
    else {
      this.samples = Math.min(this.samples + 1, 16);
      this.interval += (gap - this.interval) / this.samples;
    }
    // 合并相邻的鼠标回报，拖动过程中即使短暂停手也能跟上屏幕。
    if (busy) this.busyUntil = now + 150;
    if (now < this.busyUntil) {
      this.next = now + period;
      this.recovering = false;
      return true;
    }
    if (early > QUANTUM) {
      // 停顿后的第一个周期留足时间。平时只对接近一整周期的慢屏放宽到 10%，
      // 避免一次抖动让省电档连续两个周期都未采到指针。
      if (this.recovering || (early > 1.25 && early > this.tolerance(gap, early))) return false;
    }
    this.next = (stalled || this.recovering ? now : this.next) + period;
    this.recovering = stalled;
    return true;
  }
}

export function windowsChanged(before, after) {
  if (before.length !== after.length) return true;
  for (let i = 0; i < before.length; i++) {
    const a = before[i], b = after[i];
    if (a.id !== b.id || a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h || a.z !== b.z) return true;
  }
  return false;
}

// 窗口枚举按时间节流：高刷屏上相邻帧复用同一份窗口列表；只有真正重新枚举的那次才推进窗口运动估算，
// 传给 Ledges.sync 的运动 dt 为两次枚举间的累计时间，避免把静止帧误判为零速度。
export class WindowPoller {
  constructor(interval = 1 / 60 - 0.001) {
    this.interval = interval;
    this.list = null;
    this.age = 0;
    this.motionDt = 0;
  }

  reset() {
    this.list = null;
    this.age = 0;
    this.motionDt = 0;
  }

  /** 累计 elapsed，到期时调用 fetch 刷新列表。返回本次是否重新枚举。 */
  sample(elapsed, fetch) {
    this.age += elapsed;
    if (this.list !== null && this.age < this.interval) {
      this.motionDt = 0;
      return false;
    }
    this.motionDt = this.list === null ? 0 : this.age;
    this.age = 0;
    this.list = fetch();
    return true;
  }
}
