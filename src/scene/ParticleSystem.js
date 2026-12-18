// 粒子系统：BufferGeometry + ShaderMaterial + 每粒子弹簧/漂浮/闪烁
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { buildAllShapes } from './ChristmasTree.js';
import { TAU, createRng, randRange } from '../utils/helpers.js';

const vertexShader = /* glsl */ `
uniform float uTime;
uniform float uSize;
uniform float uPixelRatio;

attribute vec3 aColor;
attribute float aSize;
attribute float aSeed;

varying vec3 vColor;
varying float vTwinkle;
varying float vSeed;

void main() {
  vec3 pos = position;
  // 柔和的缓慢动态效果：整体呼吸 + 垂直起伏 + 微幅水平摆动
  float breathe = 1.0 + 0.018 * sin(uTime * 0.7 + pos.y * 0.35);
  pos.y += 0.07 * sin(uTime * 0.55 + aSeed * 6.2831853);
  pos.xz *= breathe;
  pos.x += 0.045 * sin(uTime * 0.9 + aSeed * 6.2831853 * 3.0);
  pos.z += 0.045 * cos(uTime * 0.8 + aSeed * 6.2831853 * 2.0);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  // 每粒子闪烁（树顶星、装饰球更明显）
  float tw = 0.82 + 0.18 * sin(uTime * (1.6 + aSeed * 2.2) + aSeed * 31.4159);
  vTwinkle = tw;
  vColor = aColor;
  vSeed = aSeed;

  float attenuation = 320.0 / max(-mvPosition.z, 0.1);
  gl_PointSize = aSize * uSize * uPixelRatio * attenuation;
  gl_PointSize = clamp(gl_PointSize, 1.0, 56.0);
}
`;

const fragmentShader = /* glsl */ `
uniform float uOpacity;
uniform float uTime;

varying vec3 vColor;
varying float vTwinkle;
varying float vSeed;

void main() {
  vec2 c = gl_PointCoord - vec2(0.5);
  float d = length(c) * 2.0;
  if (d > 1.0) discard;

  // 发光点：实心暖色核心 + 柔和外晕（粒子密集重叠形成成片高亮，同时保留金色色相）
  float core = smoothstep(0.58, 0.0, d);
  float halo = pow(1.0 - d, 2.8);
  float alpha = (core * 0.86 + halo * 0.4) * vTwinkle * uOpacity;

  // 几乎不提白：保持原始金色色相（参考图高亮区 gold 占 ~77%，白色高光仅 ~12%）
  vec3 col = vColor * (1.0 + 0.18 * halo);
  gl_FragColor = vec4(col, alpha);
}
`;

export class ParticleSystem {
  /**
   * @param {number} count 粒子数量
   */
  constructor(count = CONFIG.particleCount) {
    this.count = count;
    this.shapes = buildAllShapes(count);
    this.currentMode = 'tree';
    this.group = new THREE.Group();
    this.group.name = 'ParticleSystem';

    // 当前状态数组
    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.targets = new Float32Array(count * 3);
    this.colors = new Float32Array(count * 3);
    this.targetColors = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);
    this.targetSizes = new Float32Array(count);
    this.seeds = new Float32Array(count);

    // 每粒子随机漂移参数
    this.driftPhase = new Float32Array(count * 3);
    this.driftFreq = new Float32Array(count * 3);
    this.driftAmp = new Float32Array(count * 3);
    this.explodeDrift = new Float32Array(count); // 爆炸形态漂浮幅度
    this.kinds = this.shapes.kinds;

    const rng = createRng(777);
    for (let i = 0; i < count; i++) {
      this.seeds[i] = rng();
      for (let a = 0; a < 3; a++) {
        this.driftPhase[i * 3 + a] = rng() * TAU;
        this.driftFreq[i * 3 + a] = randRange(rng, 0.25, 0.9);
        this.driftAmp[i * 3 + a] = randRange(rng, 0.04, 0.16);
      }
      this.explodeDrift[i] = randRange(rng, 0.35, 1.5);
    }

    // 初始化：从树形态开始（带一点向外散布，形成“聚合”入场动画）
    const tree = this.shapes.tree;
    for (let i = 0; i < count * 3; i++) {
      this.positions[i] = tree.positions[i] * 2.2;
      this.targets[i] = tree.positions[i];
      this.velocities[i] = 0;
      this.colors[i] = tree.colors[i];
      this.targetColors[i] = tree.colors[i];
    }
    for (let i = 0; i < count; i++) {
      this.sizes[i] = tree.sizes[i];
      this.targetSizes[i] = tree.sizes[i];
    }

    // BufferGeometry
    const geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(this.positions, 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.BufferAttribute(this.colors, 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);

    geometry.setAttribute('position', this.positionAttr);
    geometry.setAttribute('aColor', this.colorAttr);
    geometry.setAttribute('aSize', this.sizeAttr);
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(this.seeds, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 80);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSize: { value: 1.0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, CONFIG.particle.pixelRatioCap) },
        uOpacity: { value: 1.0 }
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.group.add(this.points);

    this.modeTargets = {
      tree: this.shapes.tree,
      explode: this.shapes.explode,
      nebula: this.shapes.nebula,
      heart: this.shapes.heart
    };

    this.geometry = geometry;
    // 形态过渡进度（0~1，用于树顶星芒淡出等）
    this.transition = 1;
    this._time = 0;
    // 根据粒子数调整整体大小，保持视觉一致
    this._sizeScale = Math.sqrt(16000 / count) * 0.75 + 0.25;
  }

  /**
   * 设置目标形态并平滑过渡
   * @param {'tree'|'explode'|'nebula'|'heart'} mode
   * @param {{impulse?: number}} opts
   */
  setMode(mode, opts = {}) {
    const target = this.modeTargets[mode];
    if (!target) return;
    this.currentMode = mode;
    this.targets.set(target.positions);
    this.targetColors.set(target.colors);
    this.targetSizes.set(target.sizes);

    if (mode === 'explode') {
      // 爆炸时给粒子一个由内向外、速度各异的初速度
      const impulse = opts.impulse ?? 1.0;
      for (let i = 0; i < this.count; i++) {
        const p = this.positions;
        const i3 = i * 3;
        let dx = p[i3];
        let dy = p[i3 + 1] - 0.3;
        let dz = p[i3 + 2];
        const len = Math.hypot(dx, dy, dz) || 1;
        // 如果当前就在中心附近，随机方向
        if (len < 1.2) {
          const th = this.seeds[i] * TAU;
          const ph = (this.seeds[(i + 17) % this.count] - 0.5) * Math.PI;
          dx = Math.cos(th) * Math.cos(ph);
          dy = Math.sin(ph);
          dz = Math.sin(th) * Math.cos(ph);
        } else {
          dx /= len;
          dy /= len;
          dz /= len;
        }
        const speed = (5.5 + this.explodeDrift[i] * 7.5) * impulse;
        this.velocities[i3] += dx * speed;
        this.velocities[i3 + 1] += dy * speed;
        this.velocities[i3 + 2] += dz * speed;
      }
    }
    this.transition = 0;
  }

  /**
   * 每帧更新：弹簧向目标点收敛 + 漂浮运动
   * @param {number} dt 秒
   * @param {number} elapsed 秒
   */
  update(dt, elapsed) {
    this._time = elapsed;
    const clampedDt = Math.min(dt, 0.05);
    // 弹簧积分使用固定子步，保证不同帧率下行为一致
    const steps = 2;
    const h = clampedDt / steps;
    const omega = CONFIG.particle.springFrequency * (this.currentMode === 'explode' ? 3.2 : 4.6);
    const zeta = CONFIG.particle.springDamping;
    const k = omega * omega;
    const c = 2 * zeta * omega;

    const pos = this.positions;
    const vel = this.velocities;
    const tgt = this.targets;
    const mode = this.currentMode;
    const driftScale = mode === 'explode' ? 3.2 : mode === 'nebula' ? 1.25 : 0.8;
    const time = this._time;

    for (let step = 0; step < steps; step++) {
      for (let i = 0; i < this.count; i++) {
        const i3 = i * 3;
        for (let a = 0; a < 3; a++) {
          const idx = i3 + a;
          const dx = tgt[idx] - pos[idx];
          // 弹簧力 + 阻尼力
          const acc = k * dx - c * vel[idx];
          vel[idx] += acc * h;
          pos[idx] += vel[idx] * h;
        }
      }
    }

    // 漂浮运动：只影响渲染位置（叠加到 position 上），不污染物理位置
    // 为了简单且避免分配对象，直接在 position 上叠加微小的“偏移回写”会造成累积，
    // 因此拆分为：物理位置 this.positions，渲染位置 this.renderPositions
    if (!this.renderPositions) {
      this.renderPositions = new Float32Array(this.count * 3);
    }
    const rp = this.renderPositions;
    const phase = this.driftPhase;
    const freq = this.driftFreq;
    const amp = this.driftAmp;
    const expDrift = this.explodeDrift;

    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const speed = driftScale * (mode === 'explode' ? 0.8 + expDrift[i] : 1.0);
      rp[i3] = pos[i3] + Math.sin(time * freq[i3] + phase[i3]) * amp[i3] * speed;
      rp[i3 + 1] = pos[i3 + 1] + Math.cos(time * freq[i3 + 1] + phase[i3 + 1]) * amp[i3 + 1] * speed;
      rp[i3 + 2] = pos[i3 + 2] + Math.sin(time * freq[i3 + 2] + phase[i3 + 2]) * amp[i3 + 2] * speed;

      // 颜色平滑过渡到目标色
      const cv = 1 - Math.exp(-5.0 * clampedDt);
      this.colors[i3] += (this.targetColors[i3] - this.colors[i3]) * cv;
      this.colors[i3 + 1] += (this.targetColors[i3 + 1] - this.colors[i3 + 1]) * cv;
      this.colors[i3 + 2] += (this.targetColors[i3 + 2] - this.colors[i3 + 2]) * cv;

      // 大小平滑过渡
      const sv = 1 - Math.exp(-4.0 * clampedDt);
      this.sizes[i] += (this.targetSizes[i] - this.sizes[i]) * sv;
    }

    this.positionAttr.array = rp;
    this.positionAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;

    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uSize.value = this._sizeScale;
    this.material.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, CONFIG.particle.pixelRatioCap);

    if (this.transition < 1) {
      this.transition = Math.min(1, this.transition + clampedDt * 1.2);
    }
  }

  /** 将所有粒子收回到当前形态目标点（场景重置用） */
  reset() {
    const target = this.modeTargets[this.currentMode];
    this.positions.set(target.positions);
    this.velocities.fill(0);
    this.colors.set(target.colors);
    this.targetColors.set(target.colors);
    this.sizes.set(target.sizes);
    this.targetSizes.set(target.sizes);
    this.positionAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }

  /** 尺寸自适应 */
  resize(pixelRatio) {
    this.material.uniforms.uPixelRatio.value = Math.min(pixelRatio || 1, CONFIG.particle.pixelRatioCap);
  }

  /** 释放 GPU 资源 */
  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    this.group.remove(this.points);
  }
}
