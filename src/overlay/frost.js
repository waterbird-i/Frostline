export const FROST_FULL_MIN = 10;
export const THAW_SEC = 3.5;
export const FROZEN_FPS = 8;
export const FROST_CORNER_MIN = 2;
const CORNER_AMOUNT = 0.85;
const STORM_AMOUNT = 0.55;
const BURIED_AMOUNT = 0.3;
const PREVIEW_THRESHOLD_SEC = 4;
const PREVIEW_FULL_SEC = 16;
const clamp = x => Math.max(0, Math.min(x, 1));

export function foregroundFullscreen(windows, width, height) {
  const front = windows.find(w => w.x < width && w.y < height && w.x + w.w > 0 && w.y + w.h > 0);
  return !!front && front.x <= 1 && front.y <= 1 &&
    front.x + front.w >= width - 1 && front.y + front.h >= height - 1;
}

export class Frost {
  constructor() {
    this.clear();
  }

  clear() {
    this.amount = this.spread = this.thaw = 0;
    this.protectedUntil = 0;
    this.weather = 0;
    this.fromIdle = this.stormSuppressed = false;
  }

  get visible() { return this.amount > 0.004; }
  get frozen() { return this.spread === 1 && !this.thaw; }

  step(dt, { settings, active, clearing, idleSec, bury, buryLevel, frostPreview, awake, input }, fullscreen) {
    if (!active || clearing > 0 || settings.frost === false) {
      this.clear();
      return;
    }
    const threshold = frostPreview ? PREVIEW_THRESHOLD_SEC : (settings.idleThresholdMin || 2) * 60;
    const duration = frostPreview ? PREVIEW_FULL_SEC : FROST_FULL_MIN * 60;
    const age = idleSec - threshold;
    const cornerSec = duration * FROST_CORNER_MIN / FROST_FULL_MIN;
    const expansion = duration - cornerSec;
    if (!buryLevel && !(bury > 0)) this.stormSuppressed = false;
    if (age <= 0) {
      this.protectedUntil = 0;
      if (this.visible && (input || this.thaw || this.fromIdle)) {
        this.thaw += dt / THAW_SEC;
        if (this.thaw >= 1 - 1e-9) {
          this.clear();
          this.stormSuppressed = true;
        }
        return;
      }
    }

    const storm = this.stormSuppressed ? 0 : bury > 0 ? STORM_AMOUNT : buryLevel * BURIED_AMOUNT;
    const tau = storm > this.weather ? (bury > 0 ? 5 : 28) : 1.4;
    this.weather += (storm - this.weather) * (1 - Math.exp(-dt / tau));
    if (age <= 0) {
      this.amount = this.weather;
      return;
    }

    this.fromIdle = true;
    this.amount = Math.max(this.amount, this.weather, CORNER_AMOUNT * clamp(age / cornerSec));
    if (awake || fullscreen) {
      // 保护解除时，不能把看视频期间的全部空闲时间一次性补上。
      this.protectedUntil = age;
      this.spread = Math.max(0, this.spread - dt / THAW_SEC);
    } else {
      const start = Math.max(cornerSec, this.protectedUntil);
      this.spread = Math.max(this.spread, clamp((age - start) / expansion));
    }
    // 再次离开时沿同一条融化边界反向生长，保留未消散的霜。
    this.thaw = Math.max(0, this.thaw - dt / expansion);
  }
}
