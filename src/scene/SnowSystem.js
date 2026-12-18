// 雪花系统：BufferGeometry 粒子，CPU 更新飘落，带轻微摆动与景深大小变化
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { createRng, randRange, TAU } from '../utils/helpers.js';

export class SnowSystem {
  constructor(count = CONFIG.snow.count) {
    this.count = count;
    const cfg = CONFIG.snow;
    const rng = createRng(9001);

    this.positions = new Float32Array(count * 3);
    this.speeds = new Float32Array(count);
    this.phases = new Float32Array(count);
    this.swayAmp = new Float32Array(count);
    this.radius = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      this.positions[i * 3] = randRange(rng, -cfg.areaX / 2, cfg.areaX / 2);
      this.positions[i * 3 + 1] = randRange(rng, cfg.bottomY, cfg.topY);
      this.positions[i * 3 + 2] = randRange(rng, -cfg.areaZ / 2, cfg.areaZ / 2);
      this.speeds[i] = randRange(rng, 0.5, 1.3) * cfg.speed;
      this.phases[i] = rng() * TAU;
      this.swayAmp[i] = randRange(rng, 0.15, 0.55);
      this.radius[i] = randRange(rng, 0.6, 1.5) * cfg.size;
    }

    const geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(this.positions, 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positionAttr);
    geometry.setAttribute('aRadius', new THREE.BufferAttribute(this.radius, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 50);

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uTime: { value: 0 }
      },
      vertexShader: /* glsl */ `
        uniform float uPixelRatio;
        uniform float uTime;
        attribute float aRadius;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aRadius * 120.0 * uPixelRatio / max(-mv.z, 1.0);
          gl_PointSize = clamp(gl_PointSize, 1.0, 20.0);
          vAlpha = 0.55 + 0.25 * sin(uTime * 2.0 + aRadius * 40.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float a = smoothstep(1.0, 0.25, d) * vAlpha;
          gl_FragColor = vec4(vec3(0.86, 0.92, 1.0), a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.geometry = geometry;
    this.material = material;
  }

  update(dt, elapsed) {
    const cfg = CONFIG.snow;
    const h = Math.min(dt, 0.05);
    const pos = this.positions;
    const span = cfg.topY - cfg.bottomY;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      pos[i3 + 1] -= this.speeds[i] * h;
      pos[i3] += Math.sin(elapsed * 0.8 + this.phases[i]) * this.swayAmp[i] * h;
      pos[i3 + 2] += Math.cos(elapsed * 0.6 + this.phases[i] * 1.3) * this.swayAmp[i] * 0.6 * h;
      if (pos[i3 + 1] < cfg.bottomY) {
        pos[i3 + 1] += span;
        pos[i3] = ((pos[i3] + cfg.areaX * 1.5) % cfg.areaX) - cfg.areaX / 2;
      }
    }
    this.positionAttr.needsUpdate = true;
    this.material.uniforms.uTime.value = elapsed;
  }

  resize(pixelRatio) {
    this.material.uniforms.uPixelRatio.value = Math.min(pixelRatio || 1, 2);
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
