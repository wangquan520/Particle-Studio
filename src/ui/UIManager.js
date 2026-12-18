// UI 管理：绑定按钮/快捷键、更新状态、Toast 提示、摄像头预览状态、调试面板
import { CONFIG } from '../config.js';
import { CAM_STATE, CAM_MESSAGE } from '../gesture/GestureManager.js';

const GESTURE_LABEL = {
  none: '未识别手势',
  fist: '握拳',
  palm: '张开手掌',
  pinch: '捏合'
};

export class UIManager {
  /**
   * @param {object} handlers
   * @param {() => void} handlers.onToggleCamera
   * @param {(mode:string) => void} handlers.onSelectMode
   * @param {() => void} handlers.onToggleAutoRotate
   * @param {() => void} handlers.onReset
   * @param {() => void} handlers.onToggleFullscreen
   */
  constructor(handlers) {
    this.handlers = handlers;
    this.$ = (id) => document.getElementById(id);

    this.el = {
      status: this.$('camera-status'),
      statusText: this.$('camera-status-text'),
      handState: this.$('hand-state'),
      handStateText: this.$('hand-state-text'),
      preview: this.$('preview-panel'),
      video: this.$('webcam-video'),
      overlay: this.$('webcam-overlay'),
      modeName: this.$('mode-name'),
      modeTabs: Array.from(document.querySelectorAll('.mode-tab')),
      btnCamera: this.$('btn-camera'),
      btnCameraText: this.$('btn-camera-text'),
      btnAutoRotate: this.$('btn-autorotate'),
      btnReset: this.$('btn-reset'),
      btnFullscreen: this.$('btn-fullscreen'),
      btnFullscreenText: this.$('btn-fullscreen-text'),
      toast: this.$('toast'),
      debug: this.$('debug-panel'),
      previewHint: this.$('preview-hint')
    };

    this._toastTimer = 0;
    this._bind();
    this._syncFullscreenLabel();
  }

  _bind() {
    this.el.btnCamera.addEventListener('click', () => this.handlers.onToggleCamera());
    this.el.btnAutoRotate.addEventListener('click', () => this.handlers.onToggleAutoRotate());
    this.el.btnReset.addEventListener('click', () => this.handlers.onReset());
    this.el.btnFullscreen.addEventListener('click', () => this.handlers.onToggleFullscreen());

    for (const tab of this.el.modeTabs) {
      tab.addEventListener('click', () => this.handlers.onSelectMode(tab.dataset.mode));
    }

    // 键盘快捷键
    window.addEventListener('keydown', (ev) => {
      if (ev.target && ['INPUT', 'TEXTAREA'].includes(ev.target.tagName)) return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const map = { '1': 'tree', '2': 'explode', '3': 'nebula', '4': 'heart' };
      if (map[ev.key]) {
        this.handlers.onSelectMode(map[ev.key]);
      } else if (ev.key === 'r' || ev.key === 'R') {
        this.handlers.onToggleAutoRotate();
      } else if (ev.key === '0') {
        this.handlers.onReset();
      } else if (ev.key === 'f' || ev.key === 'F') {
        this.handlers.onToggleFullscreen();
      }
    });

    document.addEventListener('fullscreenchange', () => this._syncFullscreenLabel());
  }

  _syncFullscreenLabel() {
    const isFs = !!document.fullscreenElement;
    this.el.btnFullscreenText.textContent = isFs ? '退出全屏' : '全屏';
    this.el.btnFullscreen.setAttribute('aria-pressed', String(isFs));
  }

  setMode(mode) {
    const def = CONFIG.modes[mode];
    if (!def) return;
    this.el.modeName.textContent = def.label;
    for (const tab of this.el.modeTabs) {
      const active = tab.dataset.mode === mode;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    }
  }

  setAutoRotate(enabled) {
    this.el.btnAutoRotate.setAttribute('aria-pressed', String(enabled));
    this.el.previewHint.textContent = enabled ? '自动旋转已开启' : '自动旋转已关闭';
  }

  setCameraState(state, message) {
    const text = message || CAM_MESSAGE[state] || '';
    this.el.status.dataset.state = state;
    this.el.statusText.textContent = text;
    this.el.status.title = text;

    const active = state === CAM_STATE.ACTIVE || state === CAM_STATE.NO_HAND;
    this.el.preview.classList.toggle('is-active', active);
    if (!active) this.el.preview.classList.remove('is-hand');

    const loading = state === CAM_STATE.LOADING;
    this.el.btnCamera.disabled = loading;
    this.el.btnCameraText.textContent = active ? '关闭摄像头' : loading ? '加载中…' : '启用摄像头';
    this.el.btnCamera.classList.toggle('is-on', active);

    if (state === CAM_STATE.DENIED || state === CAM_STATE.NO_DEVICE || state === CAM_STATE.UNAVAILABLE || state === CAM_STATE.ERROR) {
      this.showToast(text, 'warn', 4200);
    }
    this._lastCamState = state;
  }

  setHandState(gesture, present) {
    this.el.preview.classList.toggle('is-hand', !!present);
    if (!present) {
      this.el.handStateText.textContent = '未检测到手部';
      return;
    }
    this.el.handStateText.textContent = `识别中 · ${GESTURE_LABEL[gesture] || '分析中'}`;
  }

  setDebug(info) {
    if (!CONFIG.debug) return;
    this.el.debug.hidden = false;
    this.el.debug.textContent =
      `FPS       ${info.fps}\n` +
      `模式      ${info.mode}\n` +
      `粒子数    ${info.particles}\n` +
      `旋转角    ${info.rotation.toFixed(2)} rad\n` +
      `相机距离  ${info.distance.toFixed(2)}\n` +
      `摄像头    ${this._lastCamState || '-'}\n` +
      `识别帧率  ${info.camFps || 0}\n` +
      `手势      ${info.stable || '-'} (${info.gestureX?.toFixed(2) ?? '-'}, ${info.gestureSize?.toFixed(2) ?? '-'})`;
  }

  showToast(message, type = 'info', duration = 2000) {
    const t = this.el.toast;
    t.textContent = message;
    t.classList.toggle('is-warn', type === 'warn');
    t.classList.add('is-show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('is-show'), duration);
  }
}
