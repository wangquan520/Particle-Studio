// 动画管理：渲染循环（与手势识别完全解耦）、自动旋转、手掌平移旋转、手掌大小缩放、模式切换
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { clamp, dampingFactor, lerp, smoothstep } from '../utils/helpers.js';
import { mapRange } from '../gesture/GestureSmoother.js';

export class AnimationManager {
  /**
   * @param {object} deps
   * @param {import('../scene/SceneManager.js').SceneManager} deps.sceneManager
   * @param {import('../scene/ParticleSystem.js').ParticleSystem} deps.particles
   * @param {import('../scene/SnowSystem.js').SnowSystem} deps.snow
   * @param {import('../scene/Effects.js').Effects} deps.effects
   */
  constructor({ sceneManager, particles, snow, effects }) {
    this.sceneManager = sceneManager;
    this.particles = particles;
    this.snow = snow;
    this.effects = effects;

    this.mode = 'tree';
    this.autoRotate = true;
    this.elapsed = 0;
    this._lastTime = 0;
    this._rafId = 0;
    this._running = false;
    this._paused = false;

    // 旋转状态
    this.rotationY = 0;
    this.gestureRotationVel = 0; // rad/s，由手掌 X 控制
    this._lastPalmX = null;
    // 缩放状态
    this.cameraDistance = CONFIG.camera.position[2];
    this.targetDistance = CONFIG.camera.position[2];
    this.gestureZoomActive = false;

    // 统计（调试面板使用）
    this.fps = 60;
    this._fpsAccum = 0;
    this._fpsFrames = 0;

    this._onVisibility = () => {
      this._paused = document.hidden;
      if (this._paused) this._lastTime = 0;
    };
    document.addEventListener('visibilitychange', this._onVisibility);

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);

    // 回调
    this.onTick = null;
  }

  /**
   * 切换粒子形态（带平滑过渡 / 爆炸冲量）
   * @param {'tree'|'explode'|'nebula'|'heart'} mode
   * @param {{instant?: boolean, impulse?: number}} opts
   */
  setMode(mode, opts = {}) {
    if (!CONFIG.modes[mode]) return false;
    this.mode = mode;
    this.particles.setMode(mode, { impulse: opts.impulse });
    if (opts.instant) this.particles.reset();
    // 树顶星芒只在圣诞树模式可见
    this.effects.setTopStarVisible(mode === 'tree');
    // 星云和爱心使用更近/更舒展的取景
    if (mode === 'nebula') this.targetDistance = clamp(this.targetDistance, 11, 20);
    return true;
  }

  setAutoRotate(enabled) {
    this.autoRotate = !!enabled;
    if (this.autoRotate) {
      // 恢复自动旋转时回到默认取景
      this.gestureZoomActive = false;
      this.targetDistance = CONFIG.camera.position[2];
    }
  }

  toggleAutoRotate() {
    this.setAutoRotate(!this.autoRotate);
    return this.autoRotate;
  }

  /** 摄像机距离 / 视角变化后，背景全屏面片需要重新适配 */
  _syncEffectsResize() {
    const size = this.sceneManager.renderer.getSize(this._sizeVec || (this._sizeVec = new THREE.Vector2()));
    this.effects.resize(size.x, size.y, this.sceneManager.renderer.getPixelRatio());
  }

  /**
   * 手势度量回调 → 控制旋转与缩放（平滑滤波已在 GestureManager 完成）
   * @param {{x:number,y:number,size:number,xSlow:number,sizeSlow:number}|null} metrics
   */
  onGestureMetrics(metrics) {
    if (!metrics) {
      this.gestureRotationVel = 0;
      this._lastPalmX = null;
      this.gestureZoomActive = false;
      // 手离开画面后镜头平滑回到默认取景（无论自动旋转是否开启）
      this.targetDistance = CONFIG.camera.position[2];
      return;
    }
    // 平移旋转：手掌 X 偏离画面中心（或相对上一帧变化）产生旋转速度
    // 以“绝对偏移”为主，更容易停留在某个角度；带死区避免抖动
    const cfg = CONFIG.rotate;
    const x = metrics.xSlow ?? metrics.x;
    const offset = x - 0.5; // [-0.5, 0.5]，镜像后：手向右移 → x 增大
    const mag = Math.max(0, Math.abs(offset) - cfg.deadZone);
    const denom = 0.5 - cfg.deadZone;
    const speed = Math.sign(offset) * Math.min(1, mag / denom) * cfg.maxSpeed;
    // 指数平滑到目标角速度
    this.gestureRotationVel = lerp(this.gestureRotationVel, speed, 0.18);

    // 缩放：手掌尺寸映射到摄像机距离
    const zc = CONFIG.zoom;
    const size = metrics.sizeSlow ?? metrics.size;
    const t = smoothstep(zc.handSizeMin, zc.handSizeMax, size);
    const tMapped = zc.invert ? 1 - t : t;
    this.targetDistance = lerp(CONFIG.camera.maxDistance, CONFIG.camera.minDistance, tMapped);
    this.gestureZoomActive = true;
  }

  /** 场景重置：回到圣诞树、默认镜头、默认视角 */
  reset() {
    this.rotationY = 0;
    this.gestureRotationVel = 0;
    this._lastPalmX = null;
    this.gestureZoomActive = false;
    this.targetDistance = CONFIG.camera.position[2];
    this.cameraDistance = CONFIG.camera.position[2];
    this.sceneManager.setCameraDistance(this.cameraDistance);
    this.sceneManager.setRotationY(this.rotationY);
    this.setMode('tree', { instant: true });
    if (!this.autoRotate) this.autoRotate = true;
  }

  resize() {
    const info = this.sceneManager.resize();
    this.effects.resize(info.width, info.height, info.pixelRatio);
    this.particles.resize(info.pixelRatio);
    this.snow.resize(info.pixelRatio);
    this._syncEffectsResize();
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._lastTime = 0;
    const loop = (time) => {
      if (!this._running) return;
      this._rafId = requestAnimationFrame(loop);
      if (this._paused) return;
      const now = time / 1000;
      let dt = this._lastTime === 0 ? 1 / 60 : now - this._lastTime;
      this._lastTime = now;
      dt = clamp(dt, 0.001, 0.05);
      this._tick(dt);
    };
    this._rafId = requestAnimationFrame(loop);
  }

  stop() {
    this._running = false;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._rafId = 0;
  }

  _tick(dt) {
    this.elapsed += dt;

    // FPS 统计
    this._fpsAccum += dt;
    this._fpsFrames++;
    if (this._fpsAccum >= 0.5) {
      this.fps = Math.round(this._fpsFrames / this._fpsAccum);
      this._fpsAccum = 0;
      this._fpsFrames = 0;
    }

    // 旋转：自动旋转 与 手势旋转 叠加；有手势旋转输入时由手势主导
    const gestureActive = Math.abs(this.gestureRotationVel) > 0.04;
    let omega = 0;
    if (gestureActive) {
      omega = this.gestureRotationVel;
    } else if (this.autoRotate) {
      omega = CONFIG.autoRotate.speed;
    }
    // 星云模式自带缓慢自转感
    if (this.mode === 'nebula') omega += 0.08;
    this.rotationY += omega * dt;
    this.sceneManager.setRotationY(this.rotationY);

    // 缩放（摄像机距离平滑）：手势缩放中或需要回落默认距离时都更新
    if (this.gestureZoomActive || Math.abs(this.cameraDistance - this.targetDistance) > 0.002) {
      const f = dampingFactor(3.5, dt);
      this.cameraDistance = lerp(this.cameraDistance, this.targetDistance, f);
      this.cameraDistance = clamp(this.cameraDistance, CONFIG.camera.minDistance, CONFIG.camera.maxDistance);
      if (Math.abs(this.cameraDistance - this.targetDistance) <= 0.002) this.cameraDistance = this.targetDistance;
      this.sceneManager.setCameraDistance(this.cameraDistance);
    }

    // 更新各系统
    this.particles.update(dt, this.elapsed);
    this.snow.update(dt, this.elapsed);
    this.effects.update(dt, this.elapsed, this.mode === 'tree' && this.particles.transition > 0.55);
    this.effects.render();

    this.onTick?.({ dt, elapsed: this.elapsed, fps: this.fps, mode: this.mode });
  }

  dispose() {
    this.stop();
    document.removeEventListener('visibilitychange', this._onVisibility);
    window.removeEventListener('resize', this._onResize);
  }
}
