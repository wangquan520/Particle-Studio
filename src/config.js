// 全局配置：粒子、场景、手势与模式参数集中管理
export const CONFIG = {
  // 粒子数量（提示词要求至少 5000，这里取 16000 兼顾视觉密度与性能）
  particleCount: 16000,

  // 圣诞树尺寸（铺满画面高度：树体高约 740px / 900px，星顶贴近画面上沿）
  tree: {
    height: 10.4,
    radius: 4.7,
    baseY: -4.7,
    ornaments: 1000, // 独立装饰球粒子数量（红 / 蓝 / 白等点缀）
    starParticles: 260, // 树顶星星粒子
    starSize: 0.7
  },

  // 颜色（sRGB 十六进制）
  // 参考图：树体由高密度暖金 / 橙金色发光粒子构成，红、蓝、白装饰点穿插其中
  colors: {
    goldLight: 0xffd77a, // 最亮的金黄高光
    gold: 0xffbf3c, // 主金色
    goldWarm: 0xff9616, // 暖橙金
    goldDeep: 0xd9640f, // 橙褐暗部（内部体积）
    white: 0xfff3d6,
    red: 0xff2b52,
    blue: 0x1b63ff,
    blueDeep: 0x1654e6,
    pink: 0xff5c9a,
    greenDeep: 0x0f6b3a,
    greenBright: 0x3fd07d,
    star: 0xffe9a0
  },

  // 粒子视觉
  particle: {
    // 不同用途使用不同基础尺寸：高密度金色发光点（点核心 5~8px）+ 更大的装饰球 / 树顶星
    treeBaseSize: 0.16,
    ornamentBaseSize: 0.24,
    starBaseSize: 0.19,
    pixelRatioCap: 2,
    springFrequency: 2.1, // 弹簧固有频率（越大聚得越快）
    springDamping: 0.78 // 阻尼比（<1 有自然回弹）
  },

  // 摄像机（看向树体中心高度 targetY，使树体 + 树顶星尽量铺满画面高度）
  camera: {
    fov: 48,
    position: [0, 1.0, 14.2],
    targetY: 1.0,
    near: 0.1,
    far: 220,
    minDistance: 8.5,
    maxDistance: 28
  },

  // 后期 Bloom（暖金粒子需要较强的辉光把黑底“点燃”，阈值为线性 HDR 值）
  bloom: {
    strength: 0.56,
    radius: 0.55,
    threshold: 0.41
  },

  // 雪花（少量稀疏光点，亮度压到阈值以下，避免污染黑底与色相统计）
  snow: {
    count: 220,
    areaX: 34,
    areaZ: 22,
    topY: 15,
    bottomY: -9,
    size: 0.085,
    speed: 1.0
  },

  // 远景星光（暗淡稀疏，不抢树体主体）
  stars: {
    count: 420,
    radiusMin: 40,
    radiusMax: 95,
    size: 0.6
  },

  // 自动旋转
  autoRotate: {
    speed: 0.22 // rad/s
  },

  // 缩放映射（手掌大小 → 摄像机距离）
  // handSize = 腕到中指根（MCP）的归一化距离：正常坐姿(~60cm)约 0.15~0.20，手靠近镜头可到 0.3+
  zoom: {
    handSizeMin: 0.07, // 手很小（远离）
    handSizeMax: 0.24, // 手很大（靠近）
    invert: false // false: 手靠近 → 放大；true: 反转
  },

  // 旋转映射（手掌 X → 旋转速度）
  rotate: {
    deadZone: 0.07,
    maxSpeed: 2.6 // rad/s
  },

  // 手势识别参数（可被 URL 参数覆盖，便于测试；同时导出实例 __CHRISTMAS_TREE__ 供调试）
  gesture: {
    wasmBase: './mediapipe/wasm',
    modelUrl: './models/hand_landmarker.task',
    // 连续识别帧数 / 时间阈值
    fistFrames: 6,
    palmFrames: 6,
    pinchFrames: 6,
    // 非手势状态连续帧数阈值（用于解除同一手势的触发锁）
    noneFrames: 4,
    // 冷却时间（毫秒）
    actionCooldownMs: 1100,
    // 手离开摄像头多久后视为消失
    lostTimeoutMs: 600,
    // 组合手势：张手后该时间窗口内捏合 → 星云，否则捏合 → 爱心
    nebulaWindowMs: 2500,
    // 识别循环节流
    maxDetectFps: 30
  },

  // 模式定义
  modes: {
    tree: { id: 'tree', label: '圣诞树', key: '1', desc: '握拳聚合' },
    explode: { id: 'explode', label: '粒子爆炸', key: '2', desc: '张开手掌' },
    nebula: { id: 'nebula', label: '星云', key: '3', desc: '张手 + 捏合' },
    heart: { id: 'heart', label: '爱心', key: '4', desc: '拇指与食指捏合' }
  },

  modeOrder: ['tree', 'explode', 'nebula', 'heart'],

  // URL 参数覆盖（例如 ?mute=1&count=4000）已移除静音功能，仅保留粒子数
  debug: false
};

// 解析 URL 参数，覆盖部分配置（便于自动化测试）
export function applyUrlOverrides(search = window.location.search) {
  const params = new URLSearchParams(search);
  if (params.has('count')) {
    const n = parseInt(params.get('count'), 10);
    if (Number.isFinite(n) && n >= 1000 && n <= 60000) CONFIG.particleCount = n;
  }
  if (params.has('rotate')) {
    const v = parseFloat(params.get('rotate'));
    if (Number.isFinite(v) && v >= 0) CONFIG.autoRotate.speed = v;
  }
  if (params.has('invertZoom')) {
    CONFIG.zoom.invert = params.get('invertZoom') === '1';
  }
  if (params.has('debug')) {
    CONFIG.debug = params.get('debug') === '1';
  }
}
