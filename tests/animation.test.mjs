// 手势 → 动画联动逻辑测试（不依赖 WebGL，使用 mock 对象）
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';

// Node 环境桩：AnimationManager 构造时会注册 visibilitychange / resize 监听
globalThis.document = { addEventListener() {}, removeEventListener() {}, hidden: false };
globalThis.window = { addEventListener() {}, removeEventListener() {} };

// 动态导入以确保桩在模块求值前生效
const { AnimationManager } = await import('../src/animation/AnimationManager.js');

function createMockRig() {
  const sceneManager = {
    rotationY: 0,
    distance: CONFIG.camera.position[2],
    setRotationY(r) { this.rotationY = r; },
    setCameraDistance(d) { this.distance = d; },
    render() {},
    resize() { return { width: 1280, height: 720, pixelRatio: 1 }; },
    renderer: { getSize: () => ({ x: 1280, y: 720 }), getPixelRatio: () => 1 }
  };
  const particles = {
    mode: 'tree',
    transition: 0,
    resetCount: 0,
    setMode(m) { this.mode = m; this.transition = 0; },
    reset() { this.resetCount++; },
    update() {},
    resize() {}
  };
  const snow = { update() {}, resize() {} };
  const effects = {
    topStarVisible: true,
    update() {},
    render() {},
    resize() {},
    setTopStarVisible(v) { this.topStarVisible = v; }
  };
  return { sceneManager, particles, snow, effects };
}

function makeManager() {
  const rig = createMockRig();
  const anim = new AnimationManager(rig);
  // 避免真实 rAF
  anim._onVisibility = () => {};
  anim._onResize = () => {};
  return { anim, ...rig };
}

// 直接调用私有 _tick 时绕过 requestAnimationFrame
const step = (anim, dt, times = 1) => {
  for (let i = 0; i < times; i++) anim._tick(dt);
};

test('默认状态：圣诞树模式、自动旋转开启、默认镜头距离', () => {
  const { anim, sceneManager, effects } = makeManager();
  assert.equal(anim.mode, 'tree');
  assert.equal(anim.autoRotate, true);
  assert.equal(sceneManager.distance, CONFIG.camera.position[2]);
  assert.equal(effects.topStarVisible, true);
});

test('切换四种形态：粒子模式与树顶星芒可见性正确', () => {
  const { anim, sceneManager, effects } = makeManager();
  anim.setMode('explode');
  assert.equal(sceneManager.rotationY, 0);
  assert.equal(effects.topStarVisible, false);
  anim.setMode('nebula');
  assert.equal(effects.topStarVisible, false);
  anim.setMode('heart');
  assert.equal(effects.topStarVisible, false);
  anim.setMode('tree');
  assert.equal(effects.topStarVisible, true);
});

test('自动旋转：关闭后角度不变，开启后随帧递增', () => {
  const { anim, sceneManager } = makeManager();
  step(anim, 1 / 60, 60);
  const r1 = sceneManager.rotationY;
  assert.ok(r1 > 0.1, `自动旋转应累计角度: ${r1}`);
  anim.setAutoRotate(false);
  step(anim, 1 / 60, 60);
  assert.ok(Math.abs(sceneManager.rotationY - r1) < 1e-6, '关闭自动旋转后角度不应变化');
  anim.setAutoRotate(true);
  step(anim, 1 / 60, 30);
  assert.ok(sceneManager.rotationY > r1, '重新开启后应继续旋转');
});

test('手掌左右平移：右侧 → 正向快速旋转；左侧 → 反向旋转；居中 → 停止', () => {
  const { anim, sceneManager } = makeManager();
  anim.setAutoRotate(false);
  // 手在右侧（持续 1 秒输入）
  for (let i = 0; i < 60; i++) {
    anim.onGestureMetrics({ x: 0.9, y: 0.5, size: 0.25, xSlow: 0.9, sizeSlow: 0.25 });
    step(anim, 1 / 60);
  }
  const afterRight = sceneManager.rotationY;
  assert.ok(afterRight > 0.5, `手掌右移应正向旋转: ${afterRight}`);
  assert.ok(anim.gestureRotationVel > 0);

  // 手在左侧（持续 1.5 秒输入）
  const beforeLeft = sceneManager.rotationY;
  for (let i = 0; i < 90; i++) {
    anim.onGestureMetrics({ x: 0.1, y: 0.5, size: 0.25, xSlow: 0.1, sizeSlow: 0.25 });
    step(anim, 1 / 60);
  }
  assert.ok(sceneManager.rotationY < beforeLeft, '手掌左移应反向旋转');
  assert.ok(anim.gestureRotationVel < 0);

  // 手回到中心（死区内）→ 角速度衰减为 0，旋转停止
  for (let i = 0; i < 120; i++) {
    anim.onGestureMetrics({ x: 0.5, y: 0.5, size: 0.25, xSlow: 0.5, sizeSlow: 0.25 });
    step(anim, 1 / 60);
  }
  const rStop = sceneManager.rotationY;
  step(anim, 1 / 60, 60);
  assert.ok(Math.abs(sceneManager.rotationY - rStop) < 0.02, '手居中后应停止旋转');
});

test('手掌靠近/远离：手越大镜头越近（放大），手越小镜头越远（缩小），并限幅', () => {
  const { anim, sceneManager } = makeManager();
  const defaultD = CONFIG.camera.position[2];

  // 手靠近（尺寸大）
  for (let i = 0; i < 30; i++) anim.onGestureMetrics({ x: 0.5, y: 0.5, size: 0.4, xSlow: 0.5, sizeSlow: 0.4 });
  step(anim, 1 / 60, 180);
  const nearD = sceneManager.distance;
  assert.ok(nearD < defaultD - 2, `手靠近应放大（距离变小）: ${nearD}`);
  assert.ok(nearD >= CONFIG.camera.minDistance - 1e-6);

  // 手远离（尺寸小）
  for (let i = 0; i < 30; i++) anim.onGestureMetrics({ x: 0.5, y: 0.5, size: 0.14, xSlow: 0.5, sizeSlow: 0.14 });
  step(anim, 1 / 60, 240);
  const farD = sceneManager.distance;
  assert.ok(farD > defaultD + 4, `手远离应缩小（距离变大）: ${farD}`);
  assert.ok(farD <= CONFIG.camera.maxDistance + 1e-6);

  // invert 配置可反转映射
  CONFIG.zoom.invert = true;
  anim.cameraDistance = defaultD;
  anim.sceneManager.setCameraDistance(defaultD);
  for (let i = 0; i < 30; i++) anim.onGestureMetrics({ x: 0.5, y: 0.5, size: 0.4, xSlow: 0.5, sizeSlow: 0.4 });
  step(anim, 1 / 60, 180);
  assert.ok(sceneManager.distance > defaultD, 'invert 模式下手靠近应缩小');
  CONFIG.zoom.invert = false;
});

test('手离开画面：旋转速度归零、缩放恢复默认距离', () => {
  const { anim, sceneManager } = makeManager();
  anim.setAutoRotate(false);
  for (let i = 0; i < 20; i++) anim.onGestureMetrics({ x: 0.9, y: 0.5, size: 0.4, xSlow: 0.9, sizeSlow: 0.4 });
  step(anim, 1 / 60, 60);
  assert.ok(Math.abs(anim.gestureRotationVel) > 0.1);
  // 手靠近后镜头被拉近
  assert.ok(sceneManager.distance < CONFIG.camera.position[2] - 2, `手靠近后距离应变小: ${sceneManager.distance}`);
  anim.onGestureMetrics(null);
  assert.equal(anim.gestureRotationVel, 0);
  assert.equal(anim.gestureZoomActive, false);
  // 手离开后镜头应平滑回到默认距离（即使自动旋转已关闭）
  step(anim, 1 / 60, 240);
  assert.ok(
    Math.abs(sceneManager.distance - CONFIG.camera.position[2]) < 0.05,
    `手离开后应恢复默认距离: ${sceneManager.distance} vs ${CONFIG.camera.position[2]}`
  );
});

test('场景重置：回到圣诞树、默认镜头、自动旋转开启', () => {
  const { anim, sceneManager, particles, effects } = makeManager();
  anim.setMode('heart');
  anim.setAutoRotate(false);
  anim.rotationY = 3;
  anim.gestureZoomActive = true;
  anim.targetDistance = 20;
  anim.cameraDistance = 20;
  anim.reset();
  assert.equal(anim.mode, 'tree');
  assert.equal(anim.autoRotate, true);
  assert.equal(anim.rotationY, 0);
  assert.equal(anim.cameraDistance, CONFIG.camera.position[2]);
  assert.equal(sceneManager.distance, CONFIG.camera.position[2]);
  assert.equal(particles.resetCount, 1);
  assert.equal(effects.topStarVisible, true);
});
