// 场景管理：渲染器、相机、灯光、环境，负责 resize 与相机距离/旋转
import * as THREE from 'three';
import { CONFIG } from '../config.js';

export class SceneManager {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;

    this.scene = new THREE.Scene();
    // 参考图背景为纯黑（不偏蓝），粒子自身发光构成画面主体
    this.scene.background = new THREE.Color(0x000000);

    this.camera = new THREE.PerspectiveCamera(
      CONFIG.camera.fov,
      window.innerWidth / window.innerHeight,
      CONFIG.camera.near,
      CONFIG.camera.far
    );
    this.camera.position.set(...CONFIG.camera.position);
    this.camera.lookAt(0, CONFIG.camera.targetY, 0);
    this.scene.add(this.camera); // 背景全屏面片挂载在相机上，随视角移动保持全屏

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false
    });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.particle.pixelRatioCap));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this._createLights();

    // 当前相机参数
    this._distance = CONFIG.camera.position[2];
    this._rotationY = 0;
    this._baseY = CONFIG.camera.position[1];
  }

  _createLights() {
    // 柔和环境光（粒子为自发光材质，主要作为整体氛围与预留光照）
    this.ambient = new THREE.AmbientLight(0x8899cc, 0.9);
    this.scene.add(this.ambient);

    // 柔和主光：从上方略偏前，营造树体纵深
    this.keyLight = new THREE.DirectionalLight(0xffe2b0, 1.1);
    this.keyLight.position.set(4, 10, 8);
    this.scene.add(this.keyLight);

    // 冷色补光
    this.fillLight = new THREE.DirectionalLight(0x4f7dff, 0.55);
    this.fillLight.position.set(-7, -3, -6);
    this.scene.add(this.fillLight);

    // 树体底部向上的柔和暖点光
    this.glowLight = new THREE.PointLight(0xffb347, 1.4, 18, 2);
    this.glowLight.position.set(0, -2.5, 2.5);
    this.scene.add(this.glowLight);
  }

  setRotationY(rad) {
    this._rotationY = rad;
    // 相机绕原点旋转（轨道视角）：保持相机看向场景中心
    const d = this._distance;
    this.camera.position.set(Math.sin(rad) * d, this._baseY, Math.cos(rad) * d);
    this.camera.lookAt(0, CONFIG.camera.targetY, 0);
  }

  setCameraDistance(distance) {
    this._distance = distance;
    this.setRotationY(this._rotationY);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, CONFIG.particle.pixelRatioCap);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    return { width: w, height: h, pixelRatio: pr };
  }

  dispose() {
    this.renderer.dispose();
  }
}
