// One Euro 滤波器与手势平滑器：抑制手部关键点抖动
import { clamp } from '../utils/helpers.js';

/**
 * One Euro Filter（Casiez et al. 2012）
 * 低速时强平滑抑制抖动，高速时降低延迟跟随
 */
export class OneEuroFilter {
  constructor({ minCutoff = 1.2, beta = 0.02, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  static _alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  /**
   * @param {number} x 原始值
   * @param {number} timestamp 秒
   */
  filter(x, timestamp) {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.tPrev = timestamp;
      this.dxPrev = 0;
      return x;
    }
    const dt = timestamp - this.tPrev;
    if (dt <= 0) return this.xPrev;

    const dx = (x - this.xPrev) / dt;
    const aD = OneEuroFilter._alpha(this.dCutoff, dt);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = OneEuroFilter._alpha(cutoff, dt);
    const xHat = a * x + (1 - a) * this.xPrev;

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = timestamp;
    return xHat;
  }
}

/**
 * 手势平滑器：对掌心 X、Y、手部尺寸分别滤波
 * xSlow / sizeSlow 使用更低截止频率，用于旋转/缩放控制，画面不抖动
 */
export class GestureSmoother {
  constructor() {
    this.palmX = new OneEuroFilter({ minCutoff: 1.1, beta: 0.04 });
    this.palmY = new OneEuroFilter({ minCutoff: 1.1, beta: 0.04 });
    this.handSize = new OneEuroFilter({ minCutoff: 0.8, beta: 0.02 });
    this.palmXSlow = new OneEuroFilter({ minCutoff: 0.55, beta: 0.012 });
    this.handSizeSlow = new OneEuroFilter({ minCutoff: 0.55, beta: 0.012 });
  }

  /** 手离开摄像头或重新出现时重置状态，避免拖尾 */
  reset() {
    this.palmX.reset();
    this.palmY.reset();
    this.handSize.reset();
    this.palmXSlow.reset();
    this.handSizeSlow.reset();
  }

  /**
   * @param {{x:number,y:number,size:number}} metrics 原始度量
   * @param {number} timestamp 秒
   */
  update(metrics, timestamp) {
    return {
      x: this.palmX.filter(metrics.x, timestamp),
      y: this.palmY.filter(metrics.y, timestamp),
      size: this.handSize.filter(metrics.size, timestamp),
      xSlow: this.palmXSlow.filter(metrics.x, timestamp),
      sizeSlow: this.handSizeSlow.filter(metrics.size, timestamp)
    };
  }
}

/** 线性映射并限幅 */
export function mapRange(value, inMin, inMax, outMin, outMax) {
  if (inMax === inMin) return outMin;
  const t = clamp((value - inMin) / (inMax - inMin), 0, 1);
  return outMin + (outMax - outMin) * t;
}
