// 应用入口：组装场景、粒子、手势、动画与 UI
import { applyUrlOverrides, CONFIG } from './config.js';
import { SceneManager } from './scene/SceneManager.js';
import { ParticleSystem } from './scene/ParticleSystem.js';
import { SnowSystem } from './scene/SnowSystem.js';
import { Effects } from './scene/Effects.js';
import { AnimationManager } from './animation/AnimationManager.js';
import { GestureManager, CAM_STATE, GESTURE } from './gesture/GestureManager.js';
import { UIManager } from './ui/UIManager.js';

applyUrlOverrides();

const canvas = document.getElementById('scene-canvas');
const video = document.getElementById('webcam-video');
const overlay = document.getElementById('webcam-overlay');

// 1. 场景与各子系统
const sceneManager = new SceneManager(canvas);
const particles = new ParticleSystem(CONFIG.particleCount);
sceneManager.scene.add(particles.group);
const snow = new SnowSystem();
sceneManager.scene.add(snow.points);
const effects = new Effects(sceneManager.scene, sceneManager.camera, sceneManager.renderer);

const animation = new AnimationManager({ sceneManager, particles, snow, effects });

// 2. 动作 → 模式映射
const ACTION_TO_MODE = {
  fist: 'tree',
  palm: 'explode',
  pinch: 'heart'
};

let ui = null;
let gestureManager = null;

function selectMode(mode, source = 'manual') {
  if (!CONFIG.modes[mode]) return;
  if (animation.mode === mode && source === 'manual' && particles.transition < 1) {
    // 允许重复点击重新聚合当前形态
  }
  animation.setMode(mode);
  ui?.setMode(mode);
  if (source === 'gesture') {
    ui?.showToast(`识别到${mode === 'tree' ? '握拳' : mode === 'explode' ? '张手' : mode === 'nebula' ? '张手后捏合' : '捏合'} → ${CONFIG.modes[mode].label}`);
  }
}

function handleGestureAction(action, gesture) {
  const mode = action === 'nebula' ? 'nebula' : ACTION_TO_MODE[action];
  if (mode) selectMode(mode, 'gesture');
}

function toggleCamera() {
  if (!gestureManager) return;
  if (gestureManager.isActive || gestureManager.state === CAM_STATE.LOADING) {
    gestureManager.stop();
    gestureManager._setState(CAM_STATE.IDLE);
  } else {
    gestureManager.start();
  }
}

function toggleAutoRotate() {
  const enabled = animation.toggleAutoRotate();
  ui?.setAutoRotate(enabled);
  ui?.showToast(enabled ? '自动旋转已开启' : '自动旋转已关闭', 'info', 1400);
}

function resetScene() {
  animation.reset();
  ui?.setMode('tree');
  ui?.setAutoRotate(animation.autoRotate);
  ui?.showToast('场景已重置', 'info', 1400);
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch (err) {
    ui?.showToast('当前浏览器不支持全屏切换', 'warn', 2200);
  }
}

// 3. UI
ui = new UIManager({
  onToggleCamera: toggleCamera,
  onSelectMode: (mode) => selectMode(mode, 'manual'),
  onToggleAutoRotate: toggleAutoRotate,
  onReset: resetScene,
  onToggleFullscreen: toggleFullscreen
});
ui.setMode('tree');
ui.setAutoRotate(true);

// 4. 手势管理（独立识别循环）
gestureManager = new GestureManager({
  video,
  overlay,
  callbacks: {
    onStatus: (state, message) => {
      ui.setCameraState(state, message);
      // 摄像头关闭/失败时，确保预览不残留
      if (state === CAM_STATE.IDLE) ui.setHandState(GESTURE.NONE, false);
    },
    onGestureChange: (gesture, present) => {
      ui.setHandState(gesture, present);
    },
    onAction: (action, gesture) => {
      handleGestureAction(action, gesture);
    },
    onMetrics: (metrics) => {
      animation.onGestureMetrics(metrics);
    }
  }
});

// 5. 初始形态
animation.setMode('tree');
animation.resize();
animation.start();

// 6. 调试面板（?debug=1）
if (CONFIG.debug) {
  animation.onTick = () => {
    ui.setDebug({
      fps: animation.fps,
      mode: animation.mode,
      particles: particles.count,
      rotation: animation.rotationY,
      distance: animation.cameraDistance,
      camFps: gestureManager?.fps || 0,
      stable: gestureManager?._stable,
      gestureX: gestureManager?._metrics?.x,
      gestureSize: gestureManager?._metrics?.size
    });
  };
}

// 7. 对外调试接口 + 便于自动化验证
const api = {
  CONFIG,
  sceneManager,
  particles,
  snow,
  effects,
  animation,
  gestureManager,
  selectMode,
  resetScene,
  toggleAutoRotate,
  toggleCamera,
  /** 模拟手势度量（用于无摄像头时验证旋转/缩放联动） */
  simulateMetrics: (metrics) => animation.onGestureMetrics(metrics),
  /** 设置相机俯仰/角度辅助截图 */
  getState: () => ({
    mode: animation.mode,
    rotationY: animation.rotationY,
    distance: animation.cameraDistance,
    autoRotate: animation.autoRotate,
    camState: gestureManager.state,
    fps: animation.fps,
    particleCount: particles.count
  })
};
window.__CHRISTMAS_TREE__ = api;

// 页面隐藏时暂停识别，卸载时释放资源
document.addEventListener('visibilitychange', () => {
  gestureManager?.setPaused(document.hidden);
});

window.addEventListener('beforeunload', () => {
  animation.dispose();
  gestureManager?.dispose();
  snow.dispose();
  particles.dispose();
  effects.dispose();
  sceneManager.dispose();
});

// 错误兜底：WebGL 不可用时给出提示
if (!sceneManager.renderer) {
  ui.showToast('当前浏览器不支持 WebGL，无法渲染 3D 场景', 'warn', 6000);
}
