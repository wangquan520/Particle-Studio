// 手势识别核心（纯逻辑，无 DOM / MediaPipe 依赖，便于单元测试）
// 输入 21 个手部关键点（归一化坐标 x,y ∈ [0,1]），输出当前手势分类、手掌度量与动作事件

// MediaPipe Hands 关键点索引
export const LM = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20
};

export const GESTURE = {
  NONE: 'none',
  FIST: 'fist',
  PALM: 'palm',
  PINCH: 'pinch'
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * 计算手掌中心、手部尺度、手指伸直状态、捏合距离等原始特征
 * @param {Array<{x:number,y:number,z?:number}>} lms
 */
export function computeFeatures(lms) {
  const wrist = lms[LM.WRIST];
  const middleMcp = lms[LM.MIDDLE_MCP];
  const indexMcp = lms[LM.INDEX_MCP];
  const pinkyMcp = lms[LM.PINKY_MCP];

  // 手部尺寸：腕到中指根的归一化距离，用作捏合判断基准（与手本身大小无关）
  const handSize = Math.max(dist(wrist, middleMcp), 1e-4);

  // 掌心中心：腕 + 四个掌指关节的平均
  const palmCenter = {
    x: (wrist.x + indexMcp.x + middleMcp.x + lms[LM.RING_MCP].x + pinkyMcp.x) / 5,
    y: (wrist.y + indexMcp.y + middleMcp.y + lms[LM.RING_MCP].y + pinkyMcp.y) / 5
  };

  // 四指伸直判断：指尖比 PIP 更远离腕部（握拳时指尖会收回靠近腕/掌）
  // PIP 距离作为参考，MCP 作为下限保护，避免手掌侧向时的误判
  const fingers = [
    [LM.INDEX_TIP, LM.INDEX_PIP, LM.INDEX_MCP],
    [LM.MIDDLE_TIP, LM.MIDDLE_PIP, LM.MIDDLE_MCP],
    [LM.RING_TIP, LM.RING_PIP, LM.RING_MCP],
    [LM.PINKY_TIP, LM.PINKY_PIP, LM.PINKY_MCP]
  ];
  const extended = fingers.map(([tip, pip, mcp]) => {
    const dTip = dist(lms[tip], wrist);
    const dPip = dist(lms[pip], wrist);
    const dMcp = dist(lms[mcp], wrist);
    return dTip > dPip * 1.06 && dTip > dMcp * 1.15;
  });

  // 拇指与食指指尖距离，相对手部尺寸归一化
  const pinchDist = dist(lms[LM.THUMB_TIP], lms[LM.INDEX_TIP]);
  const pinchRatio = pinchDist / handSize;

  // 拇指尖 / 食指尖到腕部的距离（归一化）：
  // 握拳时两指都折回掌心（距腕近）；真正捏合时两指在掌心前方交汇（距腕明显更远）
  const indexTipRatio = dist(lms[LM.INDEX_TIP], wrist) / handSize;
  const thumbTipRatio = dist(lms[LM.THUMB_TIP], wrist) / handSize;
  const pinchReach = (indexTipRatio + thumbTipRatio) / 2;

  // 拇指与食指是否接近（捏合候选）
  const isPinch = pinchRatio < 0.36;

  const extendedCount = extended.filter(Boolean).length;

  return {
    palmCenter,
    handSize,
    extended,
    extendedCount,
    pinchRatio,
    pinchDist,
    indexTipRatio,
    thumbTipRatio,
    pinchReach,
    isPinch
  };
}

/**
 * 单帧分类（不含时序稳定）
 * - 握拳：至多 1 根手指伸直（重叠保护：拇指搭在食指上时两指尖在掌心内，仍判为握拳）
 * - 捏合：拇指尖端与食指尖端靠近（距离 < 0.36 * 手部尺寸），且交汇点在掌心前方
 *   （收拢成拳的过程中拇食指可能在掌心内相碰，此时不判捏合，避免误触发爱心/星云）
 * - 张手：至少 3 根手指伸直（伸开的五指，拇指食指自然距离较远）
 * - 其余（两指伸出等）为 none
 */
export function classifyFrame(features) {
  const { extendedCount, isPinch, pinchReach } = features;

  const curledFist = extendedCount <= 1;
  // 握拳时拇指尖与食指尖虽可能相碰，但都在掌心内（距腕 ≈ 0.6~0.8 倍手部尺寸）；
  // 真正捏合时交汇点在掌心前方（距腕 ≈ 1.2~1.8 倍手部尺寸）
  const tipsInsidePalm = (pinchReach ?? 2) < 0.95;

  if (curledFist && tipsInsidePalm) return GESTURE.FIST;
  if (isPinch && !tipsInsidePalm) return GESTURE.PINCH;
  if (extendedCount >= 3) return GESTURE.PALM;
  if (curledFist) return GESTURE.FIST;
  return GESTURE.NONE;
}

/**
 * 手势状态机：连续帧稳定 + 冷却 + 消失超时 + 张手后捏合组合（星云）
 */
export class GestureStateMachine {
  /**
   * @param {object} cfg CONFIG.gesture
   */
  constructor(cfg) {
    this.cfg = cfg;
    this.reset();
  }

  reset() {
    this.candidate = GESTURE.NONE;
    this.candidateFrames = 0;
    this.stableGesture = GESTURE.NONE;
    this.stableStartTime = -Infinity;
    this.lastActionTime = -Infinity;
    this.lastSeenTime = -Infinity;
    this.lastPalmTime = -Infinity;
    this.present = false;
    this.events = [];
    // 防重复触发：每个手势触发一次后锁定，直到稳定手势发生变化（如手势切换或手离开）
    this._armed = true;
    this._lastFiredGesture = GESTURE.NONE;
  }

  /**
   * 处理一帧特征
   * @param {ReturnType<typeof computeFeatures>|null} features 手部不在画面中时传 null
   * @param {number} now 毫秒时间戳
   * @returns {{stable:string, present:boolean, candidate:string, candidateFrames:number, lastSeenAge:number, events:Array<{type:string,gesture?:string,action?:string}>}}
   */
  update(features, now) {
    const cfg = this.cfg;
    this.events = [];

    if (!features) {
      // 手短暂离开摄像头：超过 lostTimeoutMs 才清空稳定状态，避免瞬间误触发
      if (this.present && now - this.lastSeenTime > cfg.lostTimeoutMs) {
        this.present = false;
        this.stableGesture = GESTURE.NONE;
        this.candidate = GESTURE.NONE;
        this.candidateFrames = 0;
        this.lastPalmTime = -Infinity;
        this._armed = true;
        this._lastFiredGesture = GESTURE.NONE;
        this.events.push({ type: 'lost' });
      }
      return this.snapshot(now);
    }

    // 重新出现
    this.present = true;
    this.lastSeenTime = now;

    const raw = classifyFrame(features);

    if (raw === this.candidate) {
      this.candidateFrames++;
    } else {
      this.candidate = raw;
      this.candidateFrames = 1;
    }

    // 连续帧阈值
    const needFrames =
      raw === GESTURE.FIST
        ? cfg.fistFrames
        : raw === GESTURE.PALM
          ? cfg.palmFrames
          : raw === GESTURE.PINCH
            ? cfg.pinchFrames
            : 1;

    // NONE 需要连续多帧才视为稳定，避免单帧噪声解除锁定
    const shellNeed = needFrames === 1 ? Math.max(1, cfg.noneFrames || 3) : needFrames;

    if (this.candidateFrames >= shellNeed && raw !== this.stableGesture) {
      this.stableGesture = raw;
      this.stableStartTime = now;
      this.events.push({ type: 'stable', gesture: raw });
      // 稳定手势发生变化（切换、放松、消失）后重新允许触发
      if (raw !== this._lastFiredGesture) this._armed = true;
    }

    const cooldownOk = now - this.lastActionTime >= cfg.actionCooldownMs;

    if (this.stableGesture === GESTURE.PALM && raw === GESTURE.PALM) {
      this.lastPalmTime = now;
    }

    // 动作触发：手势稳定且已解锁且不在冷却期；触发后锁定，避免同一手势持续重复触发
    if (cooldownOk && this._armed && raw !== GESTURE.NONE && this.stableGesture === raw) {
      if (raw === GESTURE.FIST) {
        this._fire('fist', now, 'tree');
      } else if (raw === GESTURE.PALM) {
        this._fire('palm', now, 'explode');
      } else if (raw === GESTURE.PINCH) {
        // 张手后 2.5 秒内捏合 → 星云；否则 → 爱心
        const recentPalm = now - this.lastPalmTime < cfg.nebulaWindowMs;
        this._fire('pinch', now, recentPalm ? 'nebula' : 'heart');
      }
      this._armed = false;
      this._lastFiredGesture = raw;
    }

    return this.snapshot(now);
  }

  _fire(gesture, now, action) {
    this.lastActionTime = now;
    this.events.push({ type: 'action', gesture, action });
  }

  snapshot(now) {
    return {
      stable: this.stableGesture,
      present: this.present,
      candidate: this.candidate,
      candidateFrames: this.candidateFrames,
      lastSeenAge: this.present ? now - this.lastSeenTime : Infinity,
      events: this.events
    };
  }

  /** 供外部手动触发后同步冷却（例如按钮切换模式） */
  markAction(now) {
    this.lastActionTime = now;
  }
}
