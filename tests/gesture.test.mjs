// 手势识别核心逻辑单元测试（node --test）
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFeatures,
  classifyFrame,
  GestureStateMachine,
  GESTURE,
  LM
} from '../src/gesture/GestureRecognizer.js';
import { OneEuroFilter } from '../src/gesture/GestureSmoother.js';

// 构造合成手部关键点（归一化坐标，y 向下）
// 坐标系：腕部在 (cx, cy)，手指向下方（y 增大）
function makeHand({
  cx = 0.5,
  cy = 0.55,
  scale = 0.16,
  fingersExtended = [true, true, true, true],
  pinch = false
} = {}) {
  // 手掌：腕 (0,0)，MCP 在 y=0.5*scale
  const mcpY = 0.5;
  const lms = new Array(21).fill(null).map(() => ({ x: cx, y: cy }));
  // 腕
  lms[LM.WRIST] = { x: cx, y: cy };
  // 四个 MCP：x 方向 -0.3, -0.1, 0.1, 0.3（相对 scale），y = 0.5*scale
  const xs = [-0.3, -0.1, 0.1, 0.3];
  const mcpIdx = [LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];
  const pipIdx = [LM.INDEX_PIP, LM.MIDDLE_PIP, LM.RING_PIP, LM.PINKY_PIP];
  const dipIdx = [LM.INDEX_DIP, LM.MIDDLE_DIP, LM.RING_DIP, LM.PINKY_DIP];
  const tipIdx = [LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP];

  for (let f = 0; f < 4; f++) {
    const x = cx + xs[f] * scale;
    const yMcp = cy + mcpY * scale;
    lms[mcpIdx[f]] = { x, y: yMcp };
    if (fingersExtended[f]) {
      // 伸直：PIP 在 0.95, DIP 在 1.35, TIP 在 1.75（y 距离相对腕）
      lms[pipIdx[f]] = { x, y: cy + 0.95 * scale };
      lms[dipIdx[f]] = { x, y: cy + 1.35 * scale };
      lms[tipIdx[f]] = { x, y: cy + 1.75 * scale };
    } else {
      // 弯曲：PIP 在 0.95, DIP 折回 0.75, TIP 收到掌心 0.55（靠近腕）
      lms[pipIdx[f]] = { x, y: cy + 0.95 * scale };
      lms[dipIdx[f]] = { x, y: cy + 0.75 * scale };
      lms[tipIdx[f]] = { x, y: cy + 0.55 * scale };
    }
  }

  // 拇指
  lms[LM.THUMB_CMC] = { x: cx - 0.25 * scale, y: cy + 0.2 * scale };
  lms[LM.THUMB_MCP] = { x: cx - 0.45 * scale, y: cy + 0.35 * scale };
  lms[LM.THUMB_IP] = { x: cx - 0.55 * scale, y: cy + 0.5 * scale };
  // 默认拇指张开（远离食指）：横向 -0.75 scale，纵向 0.9 scale
  lms[LM.THUMB_TIP] = { x: cx - 0.75 * scale, y: cy + 0.9 * scale };

  if (pinch) {
    // 捏合：拇指尖移动到食指尖附近
    const indexTip = lms[LM.INDEX_TIP];
    lms[LM.THUMB_TIP] = { x: indexTip.x - 0.05 * scale, y: indexTip.y + 0.02 * scale };
  }

  return lms;
}

const CFG = {
  fistFrames: 6,
  palmFrames: 6,
  pinchFrames: 6,
  noneFrames: 4,
  actionCooldownMs: 1100,
  lostTimeoutMs: 600,
  nebulaWindowMs: 2500
};

test('张手：四指伸直 → palm，且手势分类正确', () => {
  const lms = makeHand({ fingersExtended: [true, true, true, true], pinch: false });
  const f = computeFeatures(lms);
  assert.equal(f.extendedCount, 4);
  assert.equal(classifyFrame(f), GESTURE.PALM);
});

test('握拳：四指弯曲 → fist', () => {
  const lms = makeHand({ fingersExtended: [false, false, false, false], pinch: false });
  const f = computeFeatures(lms);
  assert.equal(f.extendedCount, 0);
  assert.equal(classifyFrame(f), GESTURE.FIST);
});

test('握拳：一根手指伸直仍判为 fist', () => {
  const lms = makeHand({ fingersExtended: [true, false, false, false], pinch: false });
  assert.equal(classifyFrame(computeFeatures(lms)), GESTURE.FIST);
});

test('捏合：拇指食指靠近 → pinch（即使其余手指弯曲）', () => {
  const lms = makeHand({ fingersExtended: [true, false, false, false], pinch: true });
  const f = computeFeatures(lms);
  assert.ok(f.pinchRatio < 0.36, `pinchRatio=${f.pinchRatio}`);
  assert.equal(classifyFrame(f), GESTURE.PINCH);
});

test('捏合：拇指食指靠近但四指全伸 → pinch 优先（捏合手势）', () => {
  const lms = makeHand({ fingersExtended: [true, true, true, true], pinch: true });
  assert.equal(classifyFrame(computeFeatures(lms)), GESTURE.PINCH);
});

test('两指伸出且未捏合 → none（不误判为张手）', () => {
  const lms = makeHand({ fingersExtended: [true, true, false, false], pinch: false });
  assert.equal(classifyFrame(computeFeatures(lms)), GESTURE.NONE);
});

test('特征与尺度无关：手在小尺寸时判断一致', () => {
  const small = makeHand({ scale: 0.08, fingersExtended: [false, false, false, false], pinch: false });
  const big = makeHand({ scale: 0.32, fingersExtended: [false, false, false, false], pinch: false });
  assert.equal(classifyFrame(computeFeatures(small)), GESTURE.FIST);
  assert.equal(classifyFrame(computeFeatures(big)), GESTURE.FIST);
});

test('稳定机制：连续帧不足不触发动作，达到阈值后只触发一次', () => {
  const sm = new GestureStateMachine(CFG);
  const palmLms = makeHand({ fingersExtended: [true, true, true, true], pinch: false });
  const features = computeFeatures(palmLms);
  const actions = [];
  let now = 0;
  for (let i = 0; i < 5; i++) {
    now += 33;
    const out = sm.update(features, now);
    for (const ev of out.events) if (ev.type === 'action') actions.push(ev);
  }
  assert.equal(actions.length, 0, '不足 6 帧不应触发');

  let out;
  for (let i = 0; i < 10; i++) {
    now += 33;
    out = sm.update(features, now);
    for (const ev of out.events) if (ev.type === 'action') actions.push(ev);
  }
  assert.equal(actions.length, 1, '冷却+同手势持续只应触发一次');
  assert.equal(actions[0].action, 'explode');
  assert.equal(out.stable, GESTURE.PALM);
});

test('冷却机制：冷却期内切换手势不触发，冷却后触发', () => {
  const sm = new GestureStateMachine(CFG);
  const palm = computeFeatures(makeHand({ fingersExtended: [true, true, true, true], pinch: false }));
  const fist = computeFeatures(makeHand({ fingersExtended: [false, false, false, false], pinch: false }));
  let now = 0;
  let actions = [];
  for (let i = 0; i < 8; i++) {
    now += 33;
    for (const ev of sm.update(palm, now).events) if (ev.type === 'action') actions.push(ev);
  }
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, 'explode');
  const palmTime = now;

  // 冷却期内立即切握拳
  for (let i = 0; i < 8; i++) {
    now += 33;
    for (const ev of sm.update(fist, now).events) if (ev.type === 'action') actions.push(ev);
  }
  assert.equal(actions.length, 1, '冷却期内不应触发');
  assert.equal(sm.stableGesture, GESTURE.FIST);

  // 冷却结束后仍保持握拳 → 触发一次
  for (let i = 0; i < 30; i++) {
    now += 33;
    for (const ev of sm.update(fist, now).events) if (ev.type === 'action') actions.push(ev);
  }
  assert.ok(now - palmTime > CFG.actionCooldownMs);
  assert.equal(actions.length, 2);
  assert.equal(actions[1].action, 'tree');
});

test('消失超时：手短暂离开不丢状态，超过 lostTimeoutMs 才清空', () => {
  const sm = new GestureStateMachine(CFG);
  const fist = computeFeatures(makeHand({ fingersExtended: [false, false, false, false], pinch: false }));
  let now = 0;
  for (let i = 0; i < 8; i++) {
    now += 33;
    sm.update(fist, now);
  }
  assert.equal(sm.present, true);
  const tLast = now;

  // 离开 300ms：仍视为短暂离开
  now += 300;
  let out = sm.update(null, now);
  assert.equal(sm.present, true, '短暂离开应保持 present');
  assert.equal(out.stable, GESTURE.FIST);

  // 再超过 lostTimeoutMs
  now += 500;
  out = sm.update(null, now);
  assert.equal(sm.present, false);
  assert.equal(out.stable, GESTURE.NONE);
  assert.ok(out.events.some((e) => e.type === 'lost'));
  assert.ok(now - tLast > CFG.lostTimeoutMs);
});

test('组合手势：张手后 2.5 秒内捏合 → nebula；否则捏合 → heart', () => {
  const sm = new GestureStateMachine(CFG);
  const palm = computeFeatures(makeHand({ fingersExtended: [true, true, true, true], pinch: false }));
  const pinch = computeFeatures(makeHand({ fingersExtended: [true, false, false, false], pinch: true }));
  let now = 0;
  let actions = [];
  const run = (features, frames) => {
    for (let i = 0; i < frames; i++) {
      now += 33;
      for (const ev of sm.update(features, now).events) if (ev.type === 'action') actions.push(ev);
    }
  };

  // 先张手触发爆炸
  run(palm, 8);
  assert.equal(actions.at(-1)?.action, 'explode');

  // 冷却后再捏合（仍在 2.5s 窗口？当前耗时约 8*33 + 8*33 = 528ms，加冷却 1.1s → 需要等到 >1100ms）
  // 等冷却结束
  run(null, 0);
  now = 1400;
  run(pinch, 8);
  assert.equal(actions.at(-1)?.action, 'nebula', '张手后窗口内捏合应触发星云');

  // 等冷却结束并超过窗口后，再捏合 → heart
  const tAfterNebula = now;
  now = tAfterNebula + 3000;
  // 让 candidate 重新计数：先 none 一帧再 pinch
  sm.update(null, now);
  run(pinch, 8);
  assert.equal(actions.at(-1)?.action, 'heart', '窗口外捏合应触发爱心');
});

test('防重复触发：同一手势长时间保持只触发一次，放松后再次做同手势才再次触发', () => {
  const sm = new GestureStateMachine(CFG);
  const palm = computeFeatures(makeHand({ fingersExtended: [true, true, true, true], pinch: false }));
  const none = computeFeatures(makeHand({ fingersExtended: [true, true, false, false], pinch: false }));
  let now = 0;
  const actions = [];
  const run = (features, frames) => {
    for (let i = 0; i < frames; i++) {
      now += 33;
      for (const ev of sm.update(features, now).events) if (ev.type === 'action') actions.push(ev);
    }
  };
  // 连续做张手 3 秒（远超冷却 1.1 秒），但保持不放松
  run(palm, 90);
  assert.equal(actions.length, 1, `同一手势持续应只触发一次，实际 ${actions.length}`);

  // 短暂放松（不足 noneFrames，不应解锁）
  run(palm, 1);
  run(none, 2);
  run(palm, 40);
  assert.equal(actions.length, 1, '不足 noneFrames 的短暂放松不应解锁');

  // 充分放松后再做张手 → 重新触发
  run(none, 6);
  run(palm, 10);
  assert.equal(actions.length, 2, '放松后同一手势应可再次触发');
});

test('OneEuroFilter：首帧透传，静止噪声被抑制，快速移动跟随', () => {
  const f = new OneEuroFilter({ minCutoff: 1.0, beta: 0.01 });
  let t = 0;
  const first = f.filter(0.5, t);
  assert.equal(first, 0.5);
  // 静止输入叠加 ±0.01 噪声，输出方差应明显小于输入
  let out = 0.5;
  const ins = [];
  for (let i = 0; i < 60; i++) {
    t += 1 / 60;
    const noisy = 0.5 + (i % 2 === 0 ? 0.01 : -0.01);
    ins.push(noisy);
    out = f.filter(noisy, t);
  }
  assert.ok(Math.abs(out - 0.5) < 0.01, `静止时输出应收敛：${out}`);

  // 快速阶跃：应在有限时间内跟随到新值附近
  for (let i = 0; i < 30; i++) {
    t += 1 / 60;
    out = f.filter(0.9, t);
  }
  assert.ok(out > 0.75, `快速移动应跟随：${out}`);
});

// ============ 回归测试：真实坐标系（y 向下，手指朝上）下的手势分类与动作名 ============

function makeRealHand({ curl = [false, false, false, false], pinch = false } = {}) {
  // 腕在下 (0.5, 0.8)，指尖朝上（y 减小），与真实 MediaPipe 关键点布局一致
  const lms = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8 }));
  lms[LM.WRIST] = { x: 0.5, y: 0.8 };
  const mx = [0.44, 0.49, 0.55, 0.6];
  const mcpY = 0.62;
  const mcp = [LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];
  const pip = [LM.INDEX_PIP, LM.MIDDLE_PIP, LM.RING_PIP, LM.PINKY_PIP];
  const dip = [LM.INDEX_DIP, LM.MIDDLE_DIP, LM.RING_DIP, LM.PINKY_DIP];
  const tip = [LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP];
  for (let f = 0; f < 4; f++) {
    const x = mx[f];
    lms[mcp[f]] = { x, y: mcpY };
    if (!curl[f]) {
      lms[pip[f]] = { x, y: mcpY - 0.09 };
      lms[dip[f]] = { x, y: mcpY - 0.15 };
      lms[tip[f]] = { x, y: mcpY - 0.2 };
    } else {
      lms[pip[f]] = { x, y: mcpY - 0.035 };
      lms[dip[f]] = { x, y: mcpY + 0.02 };
      lms[tip[f]] = { x, y: mcpY + 0.07 };
    }
  }
  lms[LM.THUMB_CMC] = { x: 0.4, y: 0.76 };
  lms[LM.THUMB_MCP] = { x: 0.34, y: 0.71 };
  lms[LM.THUMB_IP] = { x: 0.31, y: 0.67 };
  if (pinch) {
    // 真实捏合（OK 手势）：食指弯曲但指尖伸到掌心前方，拇指尖与食指尖相触
    lms[LM.INDEX_PIP] = { x: 0.44, y: mcpY - 0.11 };
    lms[LM.INDEX_DIP] = { x: 0.42, y: mcpY - 0.04 };
    lms[LM.INDEX_TIP] = { x: 0.38, y: mcpY + 0.03 };
    lms[LM.THUMB_TIP] = { x: 0.37, y: mcpY + 0.02 };
  } else {
    lms[LM.THUMB_TIP] = { x: 0.26, y: 0.67 };
  }
  return lms;
}

test('真实坐标：张手 / 握拳 / 捏合 分类正确', () => {
  assert.equal(classifyFrame(computeFeatures(makeRealHand({ curl: [false, false, false, false] }))), GESTURE.PALM);
  assert.equal(classifyFrame(computeFeatures(makeRealHand({ curl: [true, true, true, true] }))), GESTURE.FIST);
  assert.equal(
    classifyFrame(computeFeatures(makeRealHand({ curl: [true, false, false, false], pinch: true }))),
    GESTURE.PINCH
  );
});

test('握拳时拇指搭在食指上（两指尖在掌心内相碰）仍判为 fist 而不是 pinch', () => {
  const lms = makeRealHand({ curl: [true, true, true, true] });
  // 握拳时拇指搭在食指上：两指尖在掌心内相碰
  lms[LM.THUMB_TIP] = { x: lms[LM.INDEX_TIP].x + 0.01, y: lms[LM.INDEX_TIP].y + 0.01 };
  const f = computeFeatures(lms);
  assert.ok(f.pinchRatio < 0.36, '拇指食指确实靠近');
  assert.equal(classifyFrame(f), GESTURE.FIST, `extendedCount=${f.extendedCount} pinchRatio=${f.pinchRatio} reach=${f.pinchReach}`);
});

test('张手时拇指自然内收（拇食指略近）仍判为 palm', () => {
  const lms = makeRealHand({ curl: [false, false, false, false], pinch: false });
  // 拇指内收靠近食指根部（未真正捏合）
  lms[LM.THUMB_TIP] = { x: lms[LM.INDEX_PIP].x + 0.02, y: lms[LM.INDEX_PIP].y };
  const f = computeFeatures(lms);
  assert.equal(classifyFrame(f), GESTURE.PALM, `extendedCount=${f.extendedCount} pinchRatio=${f.pinchRatio}`);
});

test('状态机动作事件：握拳/张手/捏合 的 action 字段与模式对应（tree/explode/heart/nebula）', () => {
  const sm = new GestureStateMachine({ ...CFG, actionCooldownMs: 0 });
  const palm = computeFeatures(makeRealHand({ curl: [false, false, false, false] }));
  const fist = computeFeatures(makeRealHand({ curl: [true, true, true, true] }));
  const pinch = computeFeatures(makeRealHand({ curl: [true, true, true, true], pinch: true }));
  let now = 0;
  const actions = [];
  const run = (f, n) => {
    for (let i = 0; i < n; i++) {
      now += 33;
      for (const ev of sm.update(f, now).events) if (ev.type === 'action') actions.push(ev.action);
    }
  };
  run(palm, 8);
  run(fist, 8);
  run(pinch, 8);
  assert.equal(actions[0], 'explode');
  assert.equal(actions[1], 'tree');
  // 紧接张手后捏合 → nebula（窗口内）
  run(palm, 8);
  run(pinch, 8);
  assert.equal(actions.at(-1), 'nebula');
});
