// 四种粒子形态的目标坐标 / 颜色 / 大小 生成器
// 每个形态一次性预计算，运行时粒子系统通过弹簧平滑过渡
import { CONFIG } from '../config.js';
import {
  TAU,
  clamp,
  createRng,
  gaussian,
  hexToLinear,
  lerp,
  lerpColor,
  randRange
} from '../utils/helpers.js';

// 粒子类别（用于控制各形态下的颜色和粒子大小）
export const KIND = {
  TREE: 0,
  ORNAMENT: 1,
  STAR: 2
};

const FALLBACK_COLORS = ['#ff3b4e', '#ffc94a', '#4aa8ff', '#ffffff', '#ff6fa8'];
function loadOrnamentColors() {
  if (typeof document !== 'undefined') {
    const probe = document.createElement('canvas').getContext('2d');
    if (probe) {
      return FALLBACK_COLORS.map((css) => {
        probe.fillStyle = css;
        return probe.fillStyle;
      });
    }
  }
  return FALLBACK_COLORS;
}

function toLinear(hex) {
  return hexToLinear(hex);
}

function setColor(arr, i, c) {
  arr[i * 3] = c[0];
  arr[i * 3 + 1] = c[1];
  arr[i * 3 + 2] = c[2];
}

function jitter(rng, x, y, z, amount) {
  return {
    x: x + gaussian(rng) * amount,
    y: y + gaussian(rng) * amount,
    z: z + gaussian(rng) * amount
  };
}

// ---------- 形态 A：圣诞树 ----------
// 参考图特征：整棵树由高密度暖金 / 橙金色发光粒子堆叠成圆锥体，
// 表面有螺旋分层灯带与高光点，红、蓝、白色装饰球点穿插其中，顶部为金色五角星。
function buildTree(count, kinds, rng) {
  const { height, radius, baseY, starSize } = CONFIG.tree;
  const C = CONFIG.colors;
  const goldLight = toLinear(C.goldLight);
  const gold = toLinear(C.gold);
  const goldWarm = toLinear(C.goldWarm);
  const goldDeep = toLinear(C.goldDeep);
  const white = toLinear(C.white);
  const starCol = toLinear(C.star);
  const ornamentColors = loadOrnamentColors().map((css) => {
    // 解析 #rrggbb
    const hex = parseInt(css.replace('#', '').slice(0, 6), 16);
    return toLinear(hex);
  });

  // 金色色带采样：从橙褐暗部 → 暖橙金 → 主金 → 亮金高光
  const goldGradient = [goldDeep, goldWarm, gold, goldLight];
  const sampleGold = (t) => {
    const s = clamp(t, 0, 1) * (goldGradient.length - 1);
    const i0 = Math.floor(s);
    const i1 = Math.min(goldGradient.length - 1, i0 + 1);
    return lerpColor([0, 0, 0], goldGradient[i0], goldGradient[i1], s - i0);
  };

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const treeBase = CONFIG.particle.treeBaseSize;
  const ornBase = CONFIG.particle.ornamentBaseSize;
  const starBase = CONFIG.particle.starBaseSize;
  const baseSize = treeBase;

  const starY = baseY + height + 0.85;
  const starR = starSize * 1.15;
  const coneRadius = (hNorm) => radius * Math.pow(1 - hNorm, 0.94);

  for (let i = 0; i < count; i++) {
    const kind = kinds[i];
    let x;
    let y;
    let z;
    let col;
    let size = baseSize;

    if (kind === KIND.STAR) {
      // 五角星：外轮廓沿五角星折线采样 + 内部高光填充，尖角朝上、面朝摄像机
      const starInner = 0.44;
      const onEdge = rng() < 0.7;
      let r;
      let t;
      if (onEdge) {
        // 10 段折线：外顶点/内顶点交替，取一段边上的随机点
        const seg = Math.floor(rng() * 10);
        const outerA = Math.PI / 2 + (seg >> 1) * (TAU / 5);
        const innerA = outerA + TAU / 10;
        const a1 = seg % 2 === 0 ? outerA : innerA;
        const a2 = seg % 2 === 0 ? innerA : outerA;
        const r1 = (seg % 2 === 0 ? 1 : starInner) * starR;
        const r2 = (seg % 2 === 0 ? starInner : 1) * starR;
        const f = rng();
        x = lerp(Math.cos(a1) * r1, Math.cos(a2) * r2, f) + gaussian(rng) * 0.03;
        y = starY + lerp(Math.sin(a1) * r1, Math.sin(a2) * r2, f) + gaussian(rng) * 0.03;
        z = gaussian(rng) * 0.06;
        r = 1;
        t = 0;
      } else {
        // 内部填充：按星形轮廓半径函数取点
        t = rng() * TAU;
        const k = Math.abs(((((t - Math.PI / 2) / (TAU / 5)) % 1) + 1) % 1 - 0.5) * 2; // 0..1 三角波
        const shapeR = lerp(1.0, starInner, k);
        r = Math.pow(rng(), 0.55);
        x = Math.cos(t) * shapeR * starR * r + gaussian(rng) * 0.03;
        y = starY + Math.sin(t) * shapeR * starR * r + gaussian(rng) * 0.03;
        z = gaussian(rng) * 0.06;
      }
      // 外轮廓亮金，内部略暗（保持五角星轮廓清晰，不过曝成白块）
      const glow = onEdge ? 0.55 : 0.3 - r * 0.2;
      col = [0, 0, 0];
      col[0] = lerp(starCol[0] * 1.35, 1.5, glow);
      col[1] = lerp(starCol[1] * 1.15, 1.2, glow);
      col[2] = lerp(starCol[2] * 0.55, 0.55, glow);
      size = starBase * randRange(rng, 0.8, 1.35);
    } else if (kind === KIND.ORNAMENT) {
      // 装饰球：分布在圆锥表面（红 / 蓝为主，少量白、粉、亮金）
      const hNorm = Math.pow(rng(), 0.82) * 0.82;
      const surfaceTurns = 9.0;
      const angle = hNorm * surfaceTurns * TAU + randRange(rng, -0.3, 0.3);
      const rr = coneRadius(hNorm) * 1.06;
      const y0 = baseY + hNorm * height * 0.9;
      const p = jitter(rng, Math.cos(angle) * rr, y0, Math.sin(angle) * rr, 0.04);
      x = p.x;
      y = p.y;
      z = p.z;
      const palette = [
        ornamentColors[0], // 红
        ornamentColors[1], // 金
        ornamentColors[2], // 蓝
        ornamentColors[3], // 白
        ornamentColors[4] // 粉
      ];
      const w = rng();
      const cBase =
        w < 0.30 ? palette[0] : w < 0.38 ? palette[1] : w < 0.78 ? palette[2] : w < 0.94 ? palette[3] : palette[4];
      // 装饰球要高亮但不能被 Bloom 洗成白色：红/蓝通道各乘增强系数保持色相饱和度
      const bright = 0.9 + rng() * 0.5;
      let cr = cBase[0] * bright;
      let cg = cBase[1] * bright;
      let cb = cBase[2] * bright;
      if (cBase[2] > cBase[0] * 1.15) {
        // 蓝色：b 高、r/g 极低（叠加在金色上仍保持蓝色）；尺寸更大更醒目，但不过曝成白
        cr *= 0.006; cg *= 0.02; cb *= 1.6;
        size = ornBase * randRange(rng, 2.3, 3.0);
      } else if (cBase[0] > cBase[1] * 1.5) {
        // 红色：r 高、g/b 极低，叠加在金色之上仍能保持正红
        cr *= 0.95; cg *= 0.012; cb *= 0.008;
        size = ornBase * randRange(rng, 0.95, 1.3);
      } else if (cBase[0] > 0.5 && cBase[1] > 0.5 && cBase[2] > 0.5) {
        // 白色：暖白高光点，在金色树体中清晰可见
        cr *= 2.15; cg *= 2.0; cb *= 1.75;
        size = ornBase * randRange(rng, 1.5, 2.1);
      } else {
        size = ornBase * randRange(rng, 1.1, 1.6);
      }
      col = [cr, cg, cb];
    } else {
      // 普通树粒子：全部为金色系，按层次与噪声区分明暗
      const layer = rng();
      if (layer < 0.54) {
        // 螺旋堆积的枝叶表面（高密度）
        const hNorm = 1 - Math.sqrt(1 - rng());
        const turns = 10.0;
        const angle = hNorm * turns * TAU + gaussian(rng) * 0.3 + rng() * 0.15;
        const edge = randRange(rng, 0.86, 1.0);
        const rr = coneRadius(hNorm) * edge;
        const droop = randRange(rng, -0.16, 0.04);
        const p = jitter(rng, Math.cos(angle) * rr, baseY + hNorm * height + droop, Math.sin(angle) * rr, 0.055);
        x = p.x;
        y = p.y;
        z = p.z;
        // 表面中部最亮，边缘与顶部稍暗；螺旋相位带来明暗条纹
        const stripe = 0.5 + 0.5 * Math.sin(angle * 3.0 + hNorm * 42.0);
        const mixT = clamp(0.26 + hNorm * 0.22 + edge * 0.25 + stripe * 0.22 + gaussian(rng) * 0.12, 0, 0.95);
        col = sampleGold(mixT);
        const shade = randRange(rng, 0.85, 1.7);
        col = [col[0] * shade, col[1] * shade, col[2] * shade];
        size = baseSize * randRange(rng, 1.0, 1.65);
        // 更多高亮度金色闪烁点（参考图 v>160 占 9%、v>200 占 6%，需要成片高光）
        if (rng() < 0.09) {
          const hb = randRange(rng, 1.3, 2.0);
          col = [goldLight[0] * hb, goldLight[1] * hb * 0.88, goldLight[2] * hb * 0.5];
          size = baseSize * randRange(rng, 1.5, 2.3);
        }
      } else if (layer < 0.86) {
        // 内部体积填充（偏暗的橙褐色，增加体积感）
        const hNorm = 1 - Math.sqrt(1 - rng());
        const angle = rng() * TAU;
        const rr = coneRadius(hNorm) * Math.sqrt(rng()) * 0.92;
        const p = jitter(rng, Math.cos(angle) * rr, baseY + hNorm * height, Math.sin(angle) * rr, 0.06);
        x = p.x;
        y = p.y;
        z = p.z;
        const mixT = clamp(0.05 + Math.sqrt(hNorm) * 0.18 + rr / (coneRadius(hNorm) + 1e-4) * 0.14, 0, 0.48);
        col = sampleGold(mixT);
        const shade = randRange(rng, 0.4, 0.85);
        col = [col[0] * shade, col[1] * shade, col[2] * shade];
        size = baseSize * randRange(rng, 0.9, 1.3);
      } else {
        // 螺旋灯带 / 亮金高光（更亮、更大）
        const hNorm = rng();
        const turns = 13.0;
        const angle = hNorm * turns * TAU;
        const rr = coneRadius(hNorm) * 1.015;
        const p = jitter(rng, Math.cos(angle) * rr, baseY + hNorm * height * 0.97, Math.sin(angle) * rr, 0.03);
        x = p.x;
        y = p.y;
        z = p.z;
        const gmix = sampleGold(randRange(rng, 0.5, 0.9));
        const bright = randRange(rng, 1.05, 1.7);
        col = [gmix[0] * bright, gmix[1] * bright, gmix[2] * bright];
        size = baseSize * randRange(rng, 1.3, 2.0);
      }
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    setColor(colors, i, col);
    sizes[i] = size;
  }

  return { positions, colors, sizes };
}

// ---------- 形态 B：粒子爆炸 ----------
function buildExplode(count, kinds, baseColors, rng) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const baseSize = CONFIG.particle.treeBaseSize;

  for (let i = 0; i < count; i++) {
    // 球面均匀随机方向 + 不同半径层次
    const u = rng();
    const v = rng();
    const theta = TAU * u;
    const cosPhi = 2 * v - 1;
    const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
    const layer = rng();
    const r =
      layer < 0.22
        ? randRange(rng, 5.5, 10)
        : layer < 0.78
          ? randRange(rng, 10, 17)
          : randRange(rng, 17, 22);
    positions[i * 3] = r * sinPhi * Math.cos(theta);
    positions[i * 3 + 1] = r * cosPhi * 0.9 + 0.3;
    positions[i * 3 + 2] = r * sinPhi * Math.sin(theta);

    // 颜色由原始树颜色轻微变化（变亮、偏金/蓝/白）
    const r0 = baseColors[i * 3];
    const g0 = baseColors[i * 3 + 1];
    const b0 = baseColors[i * 3 + 2];
    const t = rng();
    const boost = 1.0 + rng() * 0.9;
    let r1 = r0 * boost;
    let g1 = g0 * boost;
    let b1 = b0 * boost;
    if (t < 0.25) {
      // 金色化
      r1 = lerp(r1, 1.0, 0.45);
      g1 = lerp(g1, 0.7, 0.45);
      b1 = lerp(b1, 0.22, 0.45);
    } else if (t < 0.45) {
      // 白色化
      r1 = lerp(r1, 1.0, 0.5);
      g1 = lerp(g1, 0.95, 0.5);
      b1 = lerp(b1, 0.85, 0.5);
    } else if (t < 0.58) {
      // 蓝色化
      r1 = lerp(r1, 0.3, 0.5);
      g1 = lerp(g1, 0.6, 0.5);
      b1 = lerp(b1, 1.0, 0.5);
    }
    colors[i * 3] = r1;
    colors[i * 3 + 1] = g1;
    colors[i * 3 + 2] = b1;
    sizes[i] = baseSize * (kinds[i] === KIND.TREE ? randRange(rng, 0.8, 1.5) : randRange(rng, 1.5, 2.6));
  }
  return { positions, colors, sizes };
}

// ---------- 形态 C：星云 ----------
function buildNebula(count, kinds, rng) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const C = CONFIG.colors;
  const gold = toLinear(C.gold);
  const goldWarm = toLinear(C.goldWarm);
  const blue = toLinear(C.blue);
  const blueDeep = toLinear(C.blueDeep);
  const white = toLinear(C.white);
  const pink = toLinear(C.pink);
  const baseSize = CONFIG.particle.treeBaseSize;
  const arms = 3;

  for (let i = 0; i < count; i++) {
    const layer = rng();
    let x;
    let y;
    let z;
    let col;
    let size = baseSize;

    if (layer < 0.16) {
      // 核心亮团
      const rr = Math.pow(rng(), 2.2) * 2.6;
      const u = rng();
      const v = rng();
      const theta = TAU * u;
      const cosPhi = 2 * v - 1;
      const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
      x = rr * sinPhi * Math.cos(theta);
      y = rr * cosPhi * 0.55;
      z = rr * sinPhi * Math.sin(theta);
      const w = rng();
      const c = w < 0.45 ? gold : w < 0.8 ? white : goldWarm;
      const bright = randRange(rng, 1.4, 2.3);
      col = [c[0] * bright, c[1] * bright, c[2] * bright];
      size = baseSize * randRange(rng, 1.2, 2.2);
    } else {
      // 旋臂
      const arm = i % arms;
      const t = Math.pow(rng(), 0.62); // 半径分布
      const r = 1.4 + t * 9.6;
      const angle = t * 4.6 + (arm / arms) * TAU + gaussian(rng) * 0.32;
      const spread = 0.35 + t * 1.1;
      const px = Math.cos(angle) * r + gaussian(rng) * spread;
      const pz = Math.sin(angle) * r + gaussian(rng) * spread;
      const py = gaussian(rng) * (0.55 + t * 0.25) * (1 - t * 0.35);
      x = px;
      y = py;
      z = pz;

      const w = rng();
      const c1 = w < 0.3 ? gold : w < 0.52 ? goldWarm : w < 0.78 ? blue : w < 0.92 ? white : blueDeep;
      const c2 = w < 0.54 ? goldWarm : blueDeep;
      const mixT = clamp(t * 1.1 + gaussian(rng) * 0.15, 0, 1);
      const mixed = lerpColor([0, 0, 0], c1, c2, mixT * 0.55);
      const bright = randRange(rng, 0.95, 1.9) * (1 - t * 0.25);
      col = [mixed[0] * bright, mixed[1] * bright, mixed[2] * bright];
      if (rng() < 0.03) {
        // 少量粉色星点
        const pb = randRange(rng, 1.3, 1.9);
        col = [pink[0] * pb, pink[1] * pb, pink[2] * pb];
        size = baseSize * randRange(rng, 1.6, 2.6);
      } else {
        size = baseSize * randRange(rng, 0.85, 1.65);
      }
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    setColor(colors, i, col);
    sizes[i] = size;
  }
  return { positions, colors, sizes };
}

// 2D 爱心参数方程（返回归一化后的 x,y，范围约 x∈[-1,1], y∈[-1,1.18]）
export function heartPoint(t) {
  const x = 16 * Math.pow(Math.sin(t), 3);
  const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
  return [x / 17, y / 17];
}

// ---------- 形态 D：3D 爱心 ----------
function buildHeart(count, kinds, rng) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const C = CONFIG.colors;
  const red = toLinear(C.red);
  const pink = toLinear(C.pink);
  const gold = toLinear(C.gold);
  const white = toLinear(C.white);
  const baseSize = CONFIG.particle.treeBaseSize;
  const scale = 5.4;
  const centerY = 0.85;

  for (let i = 0; i < count; i++) {
    const layer = rng();
    let x;
    let y;
    let z;
    let col;
    let size = baseSize;

    if (layer < 0.62) {
      // 轮廓粒子
      const t = rng() * TAU;
      const [hx, hy] = heartPoint(t);
      const j = gaussian(rng) * 0.035;
      x = hx * scale + j;
      y = hy * scale + centerY + gaussian(rng) * 0.035;
      // 略微 3D：边缘 z 较小
      z = gaussian(rng) * 0.22;
      const w = rng();
      const c = w < 0.55 ? red : w < 0.82 ? pink : w < 0.94 ? gold : white;
      const bright = randRange(rng, 1.15, 1.9);
      col = [c[0] * bright, c[1] * bright, c[2] * bright];
      if (w >= 0.94) size = baseSize * randRange(rng, 1.8, 2.8);
      else size = baseSize * randRange(rng, 1.0, 1.7);
    } else {
      // 内部体积（沿轮廓收缩 + z 厚度）
      const t = rng() * TAU;
      const [hx, hy] = heartPoint(t);
      const s = Math.pow(rng(), 0.55) * 0.9;
      x = hx * scale * s + gaussian(rng) * 0.06;
      y = hy * scale * s + centerY + gaussian(rng) * 0.06;
      const thick = 1.75 * Math.sqrt(Math.max(0, 1 - s * s));
      z = gaussian(rng) * (0.25 + thick * 0.6);
      // 内部颜色偏暗红/深粉，越深越暗
      const c = rng() < 0.72 ? red : pink;
      const depthShade = randRange(rng, 0.45, 1.0);
      col = [c[0] * depthShade, c[1] * depthShade, c[2] * depthShade];
      size = baseSize * randRange(rng, 0.8, 1.35);
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    setColor(colors, i, col);
    sizes[i] = size;
  }
  return { positions, colors, sizes };
}

// 爱心 2D 轮廓采样（供形状测试使用）
export function sampleHeartOutline(samples = 128) {
  const pts = [];
  for (let i = 0; i < samples; i++) {
    const t = (i / samples) * TAU;
    const [x, y] = heartPoint(t);
    pts.push([x, y]);
  }
  return pts;
}

/**
 * 生成所有形态数据
 * @param {number} count 粒子总数
 */
export function buildAllShapes(count) {
  const rng = createRng(20251225);
  const kinds = new Uint8Array(count);

  // 分配粒子类别：普通树粒子、装饰球、树顶星星
  const starCount = Math.min(CONFIG.tree.starParticles, Math.floor(count * 0.05));
  const ornamentCount = Math.min(CONFIG.tree.ornaments, Math.floor(count * 0.1));
  for (let i = 0; i < count; i++) {
    if (i < starCount) kinds[i] = KIND.STAR;
    else if (i < starCount + ornamentCount) kinds[i] = KIND.ORNAMENT;
    else kinds[i] = KIND.TREE;
  }

  const tree = buildTree(count, kinds, rng);
  const explode = buildExplode(count, kinds, tree.colors, rng);
  const nebula = buildNebula(count, kinds, rng);
  const heart = buildHeart(count, kinds, rng);

  return {
    kinds,
    tree,
    explode,
    nebula,
    heart
  };
}
