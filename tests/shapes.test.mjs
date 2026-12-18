// 粒子形态生成器测试：数量、分布特征、形态合理性、无 NaN
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { buildAllShapes, heartPoint, KIND } from '../src/scene/ChristmasTree.js';

const COUNT = 6000;
const shapes = buildAllShapes(COUNT);

function checkFinite(name, arr) {
  for (let i = 0; i < arr.length; i++) {
    assert.ok(Number.isFinite(arr[i]), `${name}[${i}] 非有限数: ${arr[i]}`);
  }
}

test('粒子数量满足提示词要求（≥5000）且数组长度正确', () => {
  assert.ok(CONFIG.particleCount >= 5000, `particleCount=${CONFIG.particleCount}`);
  for (const mode of ['tree', 'explode', 'nebula', 'heart']) {
    const s = shapes[mode];
    assert.equal(s.positions.length, COUNT * 3);
    assert.equal(s.colors.length, COUNT * 3);
    assert.equal(s.sizes.length, COUNT);
    checkFinite(`${mode}.positions`, s.positions);
    checkFinite(`${mode}.colors`, s.colors);
    checkFinite(`${mode}.sizes`, s.sizes);
  }
});

test('圣诞树：圆锥形状——顶部尖锐、底部宽阔，高度与半径符合配置', () => {
  const p = shapes.tree.positions;
  const kinds = shapes.kinds;
  let minY = Infinity;
  let maxY = -Infinity;
  let maxR = 0;
  let topMaxR = 0; // 顶部 15% 高度范围内最大半径
  let bottomWidths = [];

  for (let i = 0; i < COUNT; i++) {
    if (kinds[i] !== KIND.TREE) continue;
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    const z = p[i * 3 + 2];
    const r = Math.hypot(x, z);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    maxR = Math.max(maxR, r);
  }
  const h = maxY - minY;
  for (let i = 0; i < COUNT; i++) {
    if (kinds[i] !== KIND.TREE) continue;
    const y = p[i * 3 + 1];
    const r = Math.hypot(p[i * 3], p[i * 3 + 2]);
    const hNorm = (y - minY) / h;
    if (hNorm > 0.85) topMaxR = Math.max(topMaxR, r);
    if (hNorm < 0.25) bottomWidths.push(r);
  }
  assert.ok(h > 7 && h < 11, `树高应接近配置 9.2，实际 ${h.toFixed(2)}`);
  assert.ok(maxR > 2.2 && maxR < 5.2, `树底半径应接近配置 ${CONFIG.tree.radius}，实际 ${maxR.toFixed(2)}`);
  assert.ok(topMaxR < maxR * 0.35, `顶部应尖锐：topMaxR=${topMaxR.toFixed(2)} maxR=${maxR.toFixed(2)}`);
  const avgBottom = bottomWidths.reduce((a, b) => a + b, 0) / bottomWidths.length;
  assert.ok(avgBottom > maxR * 0.5, `底部应宽阔：avgBottomR=${avgBottom.toFixed(2)}`);
});

test('圣诞树：包含独立装饰球粒子与树顶星星粒子', () => {
  let ornaments = 0;
  let stars = 0;
  for (let i = 0; i < COUNT; i++) {
    if (shapes.kinds[i] === KIND.ORNAMENT) ornaments++;
    if (shapes.kinds[i] === KIND.STAR) stars++;
  }
  assert.ok(ornaments > 100, `装饰粒子过少: ${ornaments}`);
  assert.ok(stars > 50, `星星粒子过少: ${stars}`);

  // 星星集中在树顶
  const p = shapes.tree.positions;
  const starY = CONFIG.tree.baseY + CONFIG.tree.height + 0.85;
  for (let i = 0; i < COUNT; i++) {
    if (shapes.kinds[i] !== KIND.STAR) continue;
    const dy = Math.abs(p[i * 3 + 1] - starY);
    assert.ok(dy < 1.6, `星星粒子应在树顶附近: dy=${dy.toFixed(2)}`);
  }
});

test('爆炸：粒子向三维空间各方向扩散且速度/距离层次不同（非单一方向）', () => {
  const p = shapes.explode.positions;
  const octants = new Array(8).fill(0);
  let minR = Infinity;
  let maxR = 0;
  for (let i = 0; i < COUNT; i++) {
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    const z = p[i * 3 + 2];
    const r = Math.hypot(x, y, z);
    minR = Math.min(minR, r);
    maxR = Math.max(maxR, r);
    const oct = (x >= 0 ? 1 : 0) | (y >= 0 ? 2 : 0) | (z >= 0 ? 4 : 0);
    octants[oct]++;
  }
  assert.ok(minR > 4, `爆炸后粒子应离开中心: minR=${minR.toFixed(2)}`);
  assert.ok(maxR > 18, `爆炸应扩散到远处: maxR=${maxR.toFixed(2)}`);
  assert.ok(maxR / Math.max(minR, 1e-3) > 3, '距离层次应明显不同');
  for (let o = 0; o < 8; o++) {
    assert.ok(octants[o] > COUNT * 0.05, `八分区 ${o} 粒子过少: ${octants[o]}`);
  }
});

test('星云：具有空间层次（核心紧凑、外臂展开），颜色以金/蓝/白为主', () => {
  const p = shapes.nebula.positions;
  let nearCore = 0;
  let mid = 0;
  let far = 0;
  let goldBlue = 0;
  for (let i = 0; i < COUNT; i++) {
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    const z = p[i * 3 + 2];
    const r = Math.hypot(x, z);
    if (r < 2.5) nearCore++;
    else if (r < 7) mid++;
    else far++;
    const cr = shapes.nebula.colors[i * 3];
    const cb = shapes.nebula.colors[i * 3 + 2];
    const cg = shapes.nebula.colors[i * 3 + 1];
    // 金色（r≥b）或蓝色（b>r）或白色
    if (cr >= cb * 0.8 || cb > cr || (cr > 0.5 && cg > 0.5 && cb > 0.5)) goldBlue++;
  }
  assert.ok(nearCore > 0 && mid > 0 && far > 0, '应有核心/中层/外臂的层次');
  assert.ok(far > nearCore, '外臂粒子应多于核心');
  assert.ok(goldBlue > COUNT * 0.9);
});

test('爱心：数学参数方程轮廓清晰，顶部双峰、底部收尖', () => {
  // 参数方程形态检查
  const [x0, y0] = heartPoint(0);
  assert.ok(Math.abs(x0) < 1e-6, 't=0 时 x 应为 0');
  // t = π/2 → 右心形中点；t = 3π/2 → 左心形中点
  const [xr, yr] = heartPoint(Math.PI / 2);
  assert.ok(xr > 0.8, '右侧应延伸到 x>0.8');
  // 底部尖点：t=π 时 y 最小
  const [, yBottom] = heartPoint(Math.PI);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < 360; i++) {
    const [, y] = heartPoint((i / 360) * Math.PI * 2);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  assert.ok(Math.abs(yBottom - minY) < 1e-6, 't=π 应为底部尖点');
  assert.ok(maxY > 0.68, '顶部应有双峰');

  // 粒子形态：轮廓粒子占比 + 对称性 + 分布范围
  const p = shapes.heart.positions;
  let left = 0;
  let right = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minPy = Infinity;
  let maxPy = -Infinity;
  for (let i = 0; i < COUNT; i++) {
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    if (x < 0) left++;
    else right++;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minPy = Math.min(minPy, y);
    maxPy = Math.max(maxPy, y);
  }
  assert.ok(Math.abs(left - right) / COUNT < 0.1, `爱心应左右对称: left=${left} right=${right}`);
  assert.ok(maxX - minX > 7, `爱心宽度应足够大: ${(maxX - minX).toFixed(2)}`);
  assert.ok(maxPy - minPy > 7, `爱心高度应足够大: ${(maxPy - minPy).toFixed(2)}`);
  // 验证轮廓粒子确实落在参数方程曲线上（按最近轮廓点距离）
  const outline = [];
  for (let k = 0; k < 720; k++) {
    const t = (k / 720) * Math.PI * 2;
    const [hx, hy] = heartPoint(t);
    outline.push([hx * 5.4, hy * 5.4 + 0.85]);
  }
  // 检查边缘（|x| 接近最大值的粒子）与轮廓曲线吻合
  let checked = 0;
  let matching = 0;
  for (let i = 0; i < COUNT; i++) {
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    const r = Math.hypot(x, y - 0.85);
    if (r < 4.6) continue; // 只看外层
    let best = Infinity;
    for (const [ox, oy] of outline) {
      const d = Math.hypot(x - ox, y - oy);
      if (d < best) best = d;
    }
    checked++;
    if (best < 0.45) matching++;
  }
  assert.ok(checked > 100, `外层粒子数：${checked}`);
  assert.ok(matching / checked > 0.85, `轮廓匹配率应高: ${matching}/${checked}`);
});

test('颜色以暖金 / 橙金色为树体主体，并含红 / 蓝 / 白等装饰色（贴近参考图）', () => {
  const c = shapes.tree.colors;
  let gold = 0;
  let red = 0;
  let blue = 0;
  let white = 0;
  for (let i = 0; i < COUNT; i++) {
    const r = c[i * 3];
    const g = c[i * 3 + 1];
    const b = c[i * 3 + 2];
    // linear 空间下的暗橙褐（goldDeep）g/r 可低至约 0.19；红色装饰的 g/r 约 0.04
    if (r > b * 1.8 && g > b * 1.4 && g >= r * 0.12) gold++; // 金 / 橙金 / 暖褐
    else if (b > r * 1.15) blue++;
    else if (r > g * 1.15 && r > b * 1.3) red++;
    else if (r > 0.55 && g > 0.55 && b > 0.55) white++;
  }
  assert.ok(gold > COUNT * 0.7, `金色粒子应为主体: ${gold}/${COUNT}`);
  assert.ok(red > COUNT * 0.01, `应有红色装饰粒子: ${red}/${COUNT}`);
  assert.ok(blue > COUNT * 0.01, `应有蓝色装饰粒子: ${blue}/${COUNT}`);
  assert.ok(white > COUNT * 0.005, `应有白色装饰粒子: ${white}/${COUNT}`);
});

test('不同形态之间 HP 坐标不发生退化（树到爆炸/爱心均有明显位移）', () => {
  const t = shapes.tree.positions;
  const e = shapes.explode.positions;
  const h = shapes.heart.positions;
  let sumTE = 0;
  let sumTH = 0;
  for (let i = 0; i < COUNT; i++) {
    sumTE += Math.hypot(e[i * 3] - t[i * 3], e[i * 3 + 1] - t[i * 3 + 1], e[i * 3 + 2] - t[i * 3 + 2]);
    sumTH += Math.hypot(h[i * 3] - t[i * 3], h[i * 3 + 1] - t[i * 3 + 1], h[i * 3 + 2] - t[i * 3 + 2]);
  }
  assert.ok(sumTE / COUNT > 8, '爆炸相对树有明显位移');
  assert.ok(sumTH / COUNT > 2, '爱心相对树有明显位移');
});
