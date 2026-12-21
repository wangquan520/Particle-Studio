// 摄像头 + MediaPipe HandLandmarker 管理：独立识别循环（不阻塞渲染），异常处理与状态回调
import { CONFIG } from '../config.js';
import { GestureSmoother } from './GestureSmoother.js';
import { GestureStateMachine, computeFeatures, GESTURE } from './GestureRecognizer.js';

export const CAM_STATE = {
  IDLE: 'idle',
  LOADING: 'loading',
  ACTIVE: 'active',
  NO_HAND: 'no-hand',
  DENIED: 'denied',
  NO_DEVICE: 'no-device',
  UNAVAILABLE: 'unavailable',
  ERROR: 'error'
};

export const CAM_MESSAGE = {
  idle: '摄像头未启用',
  loading: '正在加载手部识别模型…',
  active: '已识别到手部',
  'no-hand': '未检测到手部，请将手放入画面',
  denied: '摄像头权限被拒绝，请允许权限或使用手动控制',
  'no-device': '未找到可用的摄像头设备',
  unavailable: '当前环境不支持摄像头（需 HTTPS 或 localhost）',
  error: '摄像头或识别模型初始化失败'
};

/**
 * 独立摄像头识别管理器
 * - 每次识别使用 requestVideoFrameCallback（或 rAF 兜底）驱动，与控制渲染解耦
 * - 关键点计算、平滑滤波、状态机全部在此完成，通过回调交给外部
 */
export class GestureManager {
  /**
   * @param {object} opts
   * @param {HTMLVideoElement} opts.video 预览视频元素
   * @param {HTMLCanvasElement} opts.overlay 关键点叠加画布
   * @param {object} opts.callbacks
   * @param {(state:string,message:string)=>void} opts.callbacks.onStatus
   * @param {(stable:string, present:boolean)=>void} opts.callbacks.onGestureChange
   * @param {(action:string, gesture:string)=>void} opts.callbacks.onAction
   * @param {(metrics:{x:number,y:number,size:number}|null)=>void} opts.callbacks.onMetrics
   * @param {(landmarks:Array|null)=>void} [opts.callbacks.onLandmarks]
   */
  constructor({ video, overlay, callbacks = {} }) {
    this.video = video;
    this.overlay = overlay;
    this.overlayCtx = overlay ? overlay.getContext('2d') : null;
    this.callbacks = callbacks;

    this.state = CAM_STATE.IDLE;
    this.running = false;
    this.landmarker = null;
    this.stream = null;
    this.smoother = new GestureSmoother();
    this.sm = new GestureStateMachine(CONFIG.gesture);

    this._lastVideoTime = -1;
    this._rafId = 0;
    this._timestampSec = 0;
    this._lastDetectMs = 0;
    this._lastLandmarks = null;
    this._stable = GESTURE.NONE;
    this._metrics = null;
    this._disposed = false;
    this._frameCount = 0;
    this._fpsWindowStart = 0;
    this.fps = 0;

    // 复选框手动暂停（可选）
    this.paused = false;
  }

  get isActive() {
    return this.state === CAM_STATE.ACTIVE || this.state === CAM_STATE.NO_HAND;
  }

  _setState(state, message) {
    this.state = state;
    this.callbacks.onStatus?.(state, message ?? CAM_MESSAGE[state] ?? '');
  }

  /** 检查摄像头可用性（安全上下文 + 设备存在 + 权限） */
  static async checkEnvironment() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return { ok: false, reason: CAM_STATE.UNAVAILABLE, message: CAM_MESSAGE.unavailable };
    }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      return { ok: false, reason: CAM_STATE.UNAVAILABLE, message: CAM_MESSAGE.unavailable };
    }
    try {
      if (navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cams = devices.filter((d) => d.kind === 'videoinput');
        // 某些浏览器在未授权时不暴露设备信息，此时设备列表可能为空，交给 getUserMedia 判断
        if (devices.length > 0 && cams.length === 0) {
          return { ok: false, reason: CAM_STATE.NO_DEVICE, message: CAM_MESSAGE['no-device'] };
        }
      }
    } catch {
      // enumerateDevices 失败不阻塞流程
    }
    return { ok: true };
  }

  /** 启动摄像头与识别循环 */
  async start() {
    if (this.running || this.state === CAM_STATE.LOADING) return;
    this._disposed = false;
    const startToken = (this._startToken = (this._startToken || 0) + 1);
    this._setState(CAM_STATE.LOADING);

    const env = await GestureManager.checkEnvironment();
    if (!env.ok) {
      this._setState(env.reason, env.message);
      return;
    }

    // 1. 请求摄像头
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30, max: 30 }
        },
        audio: false
      });
    } catch (err) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
        this._setState(CAM_STATE.DENIED);
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
        this._setState(CAM_STATE.NO_DEVICE);
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        this._setState(CAM_STATE.ERROR, '摄像头被其他程序占用，请关闭占用程序后重试');
      } else {
        this._setState(CAM_STATE.ERROR, `摄像头启动失败：${err?.message || name}`);
      }
      return;
    }

    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;

    try {
      await this.video.play();
    } catch (err) {
      this._setState(CAM_STATE.ERROR, `视频播放失败：${err?.message || err}`);
      this.stop();
      return;
    }

    // 监听设备断开（拔掉摄像头）
    this._onTrackEnded = () => {
      if (!this._disposed && this.running) {
        this.stop();
        this._setState(CAM_STATE.NO_DEVICE, '摄像头已断开连接');
      }
    };
    this.stream.getVideoTracks().forEach((t) => {
      t.addEventListener('ended', this._onTrackEnded);
      // 非致命错误只提示一次
      t.addEventListener('mute', () => {
        if (this.running) this._setState(CAM_STATE.ERROR, '摄像头画面中断，请检查设备');
      });
      t.addEventListener('unmute', () => {
        if (this.running) this._setState(CAM_STATE.NO_HAND);
      });
    });

    // 2. 初始化 MediaPipe HandLandmarker（本地 wasm 与模型文件）
    // 加载过程中若用户点击关闭（stop 会递增 _startToken），则放弃后续启动并释放摄像头
    if (this._startToken !== startToken) {
      this._releaseStream();
      return;
    }
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const { FilesetResolver, HandLandmarker } = vision;
      const wasmPath = new URL(CONFIG.gesture.wasmBase, window.location.href).href;
      const modelPath = new URL(CONFIG.gesture.modelUrl, window.location.href).href;
      const fileset = await FilesetResolver.forVisionTasks(wasmPath);
      const createOptions = (delegate) => ({
        baseOptions: {
          modelAssetPath: modelPath,
          delegate
        },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.55
      });
      try {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, createOptions('GPU'));
      } catch {
        // GPU delegate 在部分环境不可用，降级 CPU
        this.landmarker = await HandLandmarker.createFromOptions(fileset, createOptions('CPU'));
      }
    } catch (err) {
      this._setState(CAM_STATE.ERROR, `手部识别模型加载失败：${err?.message || err}`);
      this.stop();
      return;
    }

    if (this._disposed || this._startToken !== startToken) {
      // 模型加载完成前已被 stop：释放摄像头，并关闭刚创建的模型避免泄漏
      this._releaseStream();
      if (this.landmarker) {
        try {
          this.landmarker.close();
        } catch {
          /* ignore */
        }
        this.landmarker = null;
      }
      return;
    }

    // 3. 检查视频尺寸并启动识别循环
    this.running = true;
    this.smoother.reset();
    this.sm.reset();
    this._lastTs = 0;
    this._lastLandmarks = null;
    this._stable = GESTURE.NONE;
    this._metrics = null;
    this._frameCount = 0;
    this._fpsWindowStart = performance.now();
    this._setState(CAM_STATE.NO_HAND);
    this._scheduleLoop();
  }

  _scheduleLoop() {
    if (!this.running || this._disposed) return;
    // 优先使用 requestVideoFrameCallback，严格跟随视频帧，避免空转
    if (typeof this.video.requestVideoFrameCallback === 'function') {
      this._rvfcHandle = this.video.requestVideoFrameCallback(() => this._loop());
    } else {
      this._rafId = requestAnimationFrame(() => this._loop());
    }
  }

  _loop() {
    if (!this.running || this._disposed) return;
    const nowMs = performance.now();
    const maxFps = CONFIG.gesture.maxDetectFps || 30;
    const minInterval = 1000 / maxFps;

    if (this.video.readyState >= 2 && !this.paused) {
      // 随之而来的是识别时间需要低于帧间隔，尽量不阻塞：识别本身同步耗时 5-15ms
      if (nowMs - this._lastDetectMs >= minInterval - 2) {
        this._lastDetectMs = nowMs;
        this._detect(nowMs);
      }
    }
    this._scheduleLoop();
  }

  _detect(nowMs) {
    let results = null;
    try {
      // VIDEO 模式要求单调递增的时间戳（毫秒）
      const ts = Math.max(nowMs, (this._lastTs || 0) + 1);
      this._lastTs = ts;
      results = this.landmarker.detectForVideo(this.video, ts);
    } catch (err) {
      // 单帧识别失败不应崩溃；连续失败较多时降级处理
      this._detectErrors = (this._detectErrors || 0) + 1;
      if (this._detectErrors > 30) {
        this._setState(CAM_STATE.ERROR, '手部识别持续异常，请重试');
        this.stop();
      }
      return;
    }
    this._detectErrors = 0;

    this._frameCount++;
    if (nowMs - this._fpsWindowStart >= 1000) {
      this.fps = Math.round((this._frameCount * 1000) / (nowMs - this._fpsWindowStart));
      this._frameCount = 0;
      this._fpsWindowStart = nowMs;
    }

    const landmarksList = results?.landmarks;
    const hasHand = !!(landmarksList && landmarksList.length > 0);
    const lms = hasHand ? landmarksList[0] : null;

    if (!lms) {
      this._lastLandmarks = null;
      const out = this.sm.update(null, nowMs);
      this._handleStateChange(nowMs, out, null);
      this._drawOverlay(null);
      return;
    }

    const features = computeFeatures(lms);
    const tsSec = nowMs / 1000;
    this._metrics = this.smoother.update(
      { x: features.palmCenter.x, y: features.palmCenter.y, size: features.handSize },
      tsSec
    );
    // 原始 X 镜像（与预览一致，手向右移动 → 值增大）
    this._lastLandmarks = lms;

    const out = this.sm.update(features, nowMs);
    this._handleStateChange(nowMs, out, features);
    this._drawOverlay(lms);

    this.callbacks.onMetrics?.({
      x: 1 - this._metrics.x, // 镜像：与预览画面方向一致
      y: this._metrics.y,
      size: this._metrics.size,
      xSlow: 1 - this._metrics.xSlow,
      sizeSlow: this._metrics.sizeSlow,
      pinchRatio: features.pinchRatio,
      extendedCount: features.extendedCount
    });
  }

  _handleStateChange(nowMs, out, features) {
    // 状态：ACTIVE / NO_HAND
    if (out.present && this.state !== CAM_STATE.ACTIVE) {
      this._setState(CAM_STATE.ACTIVE);
    } else if (!out.present && features === null && this.state === CAM_STATE.ACTIVE) {
      if (nowMs - this.sm.lastSeenTime > CONFIG.gesture.lostTimeoutMs * 0.5) {
        this._setState(CAM_STATE.NO_HAND);
        this.smoother.reset();
        this._metrics = null;
        this.callbacks.onMetrics?.(null);
      }
    }

    // 手势稳定变化回调
    if (out.stable !== this._stable) {
      this._stable = out.stable;
      this.callbacks.onGestureChange?.(out.stable, out.present);
    }

    // 动作事件
    for (const ev of out.events) {
      if (ev.type === 'action') {
        this.callbacks.onAction?.(ev.action, ev.gesture);
      }
    }
  }

  _drawOverlay(lms) {
    const canvas = this.overlay;
    const ctx = this.overlayCtx;
    if (!canvas || !ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!lms) return;

    // 注意：预览视频与 overlay 画布都在 CSS 里做了 scaleX(-1) 镜像（自拍视图），
    // 这里按原始关键点坐标直接绘制即可与视频画面重合，不能再镜像一次
    const connections = [
      [0, 1], [1, 2], [2, 3], [3, 4],
      [0, 5], [5, 6], [6, 7], [7, 8],
      [5, 9], [9, 10], [10, 11], [11, 12],
      [9, 13], [13, 14], [14, 15], [15, 16],
      [13, 17], [17, 18], [18, 19], [19, 20],
      [0, 17]
    ];
    ctx.strokeStyle = 'rgba(255, 201, 74, 0.85)';
    ctx.lineWidth = Math.max(1.5, w / 160);
    ctx.beginPath();
    for (const [a, b] of connections) {
      ctx.moveTo(lms[a].x * w, lms[a].y * h);
      ctx.lineTo(lms[b].x * w, lms[b].y * h);
    }
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    for (let i = 0; i < lms.length; i++) {
      const r = i === 0 || i === 4 || i === 8 ? Math.max(3, w / 55) : Math.max(2, w / 80);
      ctx.beginPath();
      ctx.arc(lms[i].x * w, lms[i].y * h, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** 暂停识别（例如切换标签页），不释放摄像头 */
  setPaused(paused) {
    this.paused = !!paused;
  }

  /** 释放摄像头流与视频元素（不重置状态机） */
  _releaseStream() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => {
        try {
          if (this._onTrackEnded) t.removeEventListener('ended', this._onTrackEnded);
          t.stop();
        } catch {
          /* ignore */
        }
      });
      this.stream = null;
    }
    try {
      this.video.pause();
    } catch {
      /* ignore */
    }
    this.video.srcObject = null;
  }

  /** 完全停止并释放摄像头与模型资源 */
  stop() {
    this.running = false;
    // 使进行中的 start() 失效（加载模型期间点击关闭不会再自动启动）
    this._startToken = (this._startToken || 0) + 1;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._rafId = 0;
    if (typeof this.video.cancelVideoFrameCallback === 'function' && this._rvfcHandle != null) {
      try {
        this.video.cancelVideoFrameCallback(this._rvfcHandle);
      } catch {
        /* ignore */
      }
    }
    this._rvfcHandle = null;

    this._releaseStream();
    if (this.overlayCtx && this.overlay) {
      this.overlayCtx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    }
    this._lastLandmarks = null;
    this._metrics = null;
    this.smoother.reset();
    this.sm.reset();
    this._stable = GESTURE.NONE;
    this.callbacks.onMetrics?.(null);
    this.callbacks.onGestureChange?.(GESTURE.NONE, false);
  }

  /** 释放 MediaPipe 模型实例 */
  async dispose() {
    this._disposed = true;
    this.stop();
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        /* ignore */
      }
      this.landmarker = null;
    }
  }

  /** 手动释放（由 main 在页面卸载时调用）；即使未启用摄像头也会清理模型 */
  async release() {
    await this.dispose();
    this._setState(CAM_STATE.IDLE);
  }
}

export { GESTURE };
