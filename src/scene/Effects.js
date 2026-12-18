// 后期效果：Bloom 辉光 + 背景渐变 + 远景星光 + 树顶星芒
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CONFIG } from '../config.js';
import { TAU, createRng, randRange } from '../utils/helpers.js';

// 表盘式径向渐变背景（深蓝黑中心微亮 → 四周更暗）
const bgVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;
const bgFragment = /* glsl */ `
varying vec2 vUv;
uniform float uTime;
void main() {
  vec2 p = vUv - vec2(0.5, 0.52);
  float d = length(p * vec2(1.0, 1.25));
  // 纯黑底（参考图四角为干净纯黑），中心只保留极微弱的暖色呼吸，避免偏蓝
  vec3 base = vec3(0.0);
  vec3 warm = vec3(0.0045, 0.003, 0.0012) * (0.6 + 0.4 * sin(uTime * 0.35)) * (1.0 - smoothstep(0.0, 0.55, d));
  gl_FragColor = vec4(base + warm, 1.0);
}
`;

export class Effects {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.Camera} camera
   * @param {THREE.WebGLRenderer} renderer
   */
  constructor(scene, camera, renderer) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.clockTime = 0;

    this._createBackground();
    this._createDistantStars();
    this._createTopStarGlow();
    this._createComposer();
  }

  _createBackground() {
    const geo = new THREE.PlaneGeometry(2, 2);
    this.bgMaterial = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: bgVertex,
      fragmentShader: bgFragment,
      depthWrite: false,
      depthTest: false
    });
    this.bgMesh = new THREE.Mesh(geo, this.bgMaterial);
    this.bgMesh.frustumCulled = false;
    this.bgMesh.renderOrder = -1000;
    // 挂载在相机前方 1 单位处，随相机一起运动，始终铺满视口
    this.bgMesh.position.set(0, 0, -1);
    this.camera.add(this.bgMesh);
    this._updateBackgroundScale();
  }

  _updateBackgroundScale() {
    if (!this.bgMesh) return;
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const h = 2 * Math.tan(fovRad / 2);
    const w = h * (this.camera.aspect || 1);
    // 略微放大避免边缘露底
    this.bgMesh.scale.set(w * 1.02, h * 1.02, 1);
  }

  _createDistantStars() {
    const { count, radiusMin, radiusMax, size } = CONFIG.stars;
    const rng = createRng(4242);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const palette = [
      [0.95, 0.85, 0.6],
      [0.65, 0.8, 1.0],
      [0.95, 0.95, 1.0]
    ];
    for (let i = 0; i < count; i++) {
      const u = rng();
      const v = rng();
      const theta = TAU * u;
      const cosPhi = 2 * v - 1;
      const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
      const r = randRange(rng, radiusMin, radiusMax);
      positions[i * 3] = r * sinPhi * Math.cos(theta);
      positions[i * 3 + 1] = r * cosPhi;
      positions[i * 3 + 2] = r * sinPhi * Math.sin(theta);
      const c = palette[Math.floor(rng() * palette.length)];
      const b = randRange(rng, 0.35, 1.0);
      colors[i * 3] = c[0] * b;
      colors[i * 3 + 1] = c[1] * b;
      colors[i * 3 + 2] = c[2] * b;
      sizes[i] = randRange(rng, 0.5, 1.3) * size;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) }
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uPixelRatio;
        attribute float size;
        attribute vec3 color;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float tw = 0.55 + 0.45 * sin(uTime * (0.8 + fract(position.x * 0.13) * 2.0) + position.y * 0.7);
          vAlpha = tw;
          vColor = color;
          gl_PointSize = size * uPixelRatio * (120.0 / max(-mv.z, 1.0)) * 3.5;
          gl_PointSize = clamp(gl_PointSize, 1.0, 10.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float a = pow(1.0 - d, 2.2) * vAlpha;
          gl_FragColor = vec4(vColor * 1.4, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.starField = new THREE.Points(geo, mat);
    this.starField.frustumCulled = false;
    this.starField.renderOrder = -10;
    this.scene.add(this.starField);
  }

  // 树顶星芒：一个发光 Sprite + 十字星芒（始终面向摄像机，尺寸随相机距离变化）
  _createTopStarGlow() {
    const { baseY, height } = CONFIG.tree;
    const starY = baseY + height + 0.85;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array([0, 0, 0]);
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) } },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uPixelRatio;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // 基准 14.2 相机距离下半径约 95px，随距离缩放
          gl_PointSize = clamp(44.0 * uPixelRatio * (14.2 / max(-mv.z, 0.1)), 8.0, 220.0) * (1.0 + 0.06 * sin(uTime * 2.3));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        void main() {
          vec2 p = gl_PointCoord - vec2(0.5);
          float d = length(p) * 2.0;
          if (d > 1.0) discard;
          float glow = pow(max(0.0, 1.0 - d), 3.2) * 0.95;
          // 柔和的十字星芒（参考图树顶是暖金星，不要过曝成大白团）
          float rayH = exp(-abs(p.y) * 70.0) * max(0.0, 1.0 - abs(p.x) * 2.0);
          float rayV = exp(-abs(p.x) * 70.0) * max(0.0, 1.0 - abs(p.y) * 2.0);
          float diag = exp(-abs(p.x - p.y) * 95.0) * max(0.0, 1.0 - abs(p.x + p.y) * 2.4)
                     + exp(-abs(p.x + p.y) * 95.0) * max(0.0, 1.0 - abs(p.x - p.y) * 2.4);
          float rays = (rayH + rayV + 0.2 * diag) * (0.8 + 0.2 * sin(uTime * 2.3));
          float a = clamp(glow + rays * 0.5, 0.0, 0.95);
          vec3 col = mix(vec3(1.0, 0.74, 0.28), vec3(1.0, 0.92, 0.68), clamp(glow * 0.9, 0.0, 1.0));
          gl_FragColor = vec4(col * 1.5, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending
    });
    this.topStar = new THREE.Points(geo, mat);
    this.topStar.position.set(0, starY, 0);
    this.topStar.renderOrder = 5;
    this.topStar.frustumCulled = false;
    this.scene.add(this.topStar);
  }

  _createComposer() {
    const size = this.renderer.getSize(new THREE.Vector2());
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(size.x || 1280, size.y || 720),
      CONFIG.bloom.strength,
      CONFIG.bloom.radius,
      CONFIG.bloom.threshold
    );
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  setTopStarVisible(visible) {
    if (this.topStar) this.topStar.visible = visible;
  }

  /**
   * @param {number} dt
   * @param {number} elapsed
   * @param {boolean} [starPulse] 树顶星是否显示
   */
  update(dt, elapsed, starPulse = true) {
    this.clockTime = elapsed;
    this.bgMaterial.uniforms.uTime.value = elapsed;
    this.starField.material.uniforms.uTime.value = elapsed;
    if (this.topStar) {
      this.topStar.material.uniforms.uTime.value = elapsed;
      this.topStar.visible = starPulse;
    }
  }

  render() {
    this.composer.render();
  }

  resize(width, height, pixelRatio) {
    const pr = Math.min(pixelRatio || window.devicePixelRatio || 1, 2);
    this._updateBackgroundScale();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
    this.starField.material.uniforms.uPixelRatio.value = pr;
    if (this.topStar) this.topStar.material.uniforms.uPixelRatio.value = pr;
  }

  dispose() {
    this.bgMesh.geometry.dispose();
    this.bgMaterial.dispose();
    this.starField.geometry.dispose();
    this.starField.material.dispose();
    if (this.topStar) {
      this.topStar.geometry.dispose();
      this.topStar.material.dispose();
    }
    this.bloomPass.dispose();
    this.composer.dispose();
  }
}
