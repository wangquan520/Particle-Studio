# Particle Christmas Tree · 3D 粒子手势交互圣诞树

基于 **Vite + Three.js + MediaPipe Tasks Vision** 的 3D 粒子圣诞树交互作品。
用户授权摄像头后，可用真实手势实时控制 16000 个粒子组成的圣诞树：聚合成树、爆炸、星云、爱心，以及旋转与缩放。

> 摄像头画面与手部关键点**只在浏览器本地处理**，不上传任何服务器；MediaPipe WASM 与手部模型已内置在 `public/` 目录，离线可运行。

---

## 功能特性

### 粒子形态（16000 粒子，BufferGeometry + 自定义 ShaderMaterial）

| 形态 | 说明 | 触发手势 | 手动 |
| --- | --- | --- | --- |
| 圣诞树 | 圆锥螺旋枝叶 + 金色灯带 + 独立装饰球 + 树顶五角星 + 星芒光晕 | 握拳 | 按钮 1 |
| 粒子爆炸 | 全方向 3D 球面扩散，速度/距离分层，爆炸后持续漂浮 | 张开手掌 | 按钮 2 |
| 星云 | 三旋臂星云 + 核心亮团，金色/蓝色/白色为主，自带缓慢旋转 | 张手后 2.5 秒内捏合 | 按钮 3 |
| 爱心 | 3D 参数方程爱心（轮廓 + 体积 + 闪烁） | 拇指与食指捏合 | 按钮 4 |

所有形态切换均使用**弹簧积分（每粒子独立速度、位置）平滑过渡**，不瞬移；爆炸切换时叠加由内向外的瞬时冲量。

### 手势识别（MediaPipe HandLandmarker）

- 握拳 → 圣诞树
- 张开手掌 → 粒子爆炸
- 张手后 2.5 秒内捏合 → 星云
- 捏合（拇指与食指靠近） → 爱心
- 手掌左右移动 → 平滑控制场景旋转（One Euro 滤波 + 死区）
- 手掌靠近/远离（画面中尺寸变化） → 控制镜头缩放

识别稳定性处理：
- 连续帧稳定判断（握拳 / 张手 / 捏合均需连续 6 帧）
- 动作冷却（1.1 秒）
- 同一手势持续保持只触发一次，手势放松或切换后才可再次触发
- 手部短暂离开摄像头不立即丢状态（600ms 超时）
- One Euro 滤波器平滑手掌位置、尺寸，避免画面抖动
- 识别循环基于 `requestVideoFrameCallback` 独立运行，与渲染循环解耦
- 完整异常处理：权限拒绝、无摄像头设备、非安全上下文（非 HTTPS/localhost）、摄像头被占用、设备中途断开、模型加载失败、GPU delegate 降级 CPU

### 视觉与交互

- Bloom 后期辉光（UnrealBloomPass + OutputPass）、深蓝黑渐变背景、远景星空
- 独立雪花粒子系统（900 片，带摆动与循环）
- 树顶星芒（十字光芒 + 随呼吸脉动）
- 半透明玻璃质感控制面板、右下角摄像头预览窗与手部关键点绘制
- 手动控制：形态切换、自动旋转开关、场景重置、全屏切换
- 快捷键：`1/2/3/4` 切换形态，`R` 自动旋转，`0` 重置，`F` 全屏
- 响应式布局（桌面 / 平板 / 手机）

---

## 快速开始

环境要求：Node.js ≥ 18（开发时使用 Node 24），推荐 Chrome / Edge 最新版（需支持 WebGL2 与 WebAssembly SIMD）。

```bash
cd christmas-tree
npm install
npm run dev
```

打开终端提示的本地地址（默认 `http://localhost:5173`）。

> 摄像头要求安全上下文：请通过 `http://localhost` 访问，或部署到 HTTPS。
> 摄像头不可用（拒绝权限 / 无设备）时，仍可通过底部按钮与快捷键完整体验全部粒子动画。

### 其他命令

```bash
npm run build      # 生产构建（输出到 dist/）
npm run preview    # 预览生产构建
npm test           # 运行单元测试（手势识别 / 粒子形态 / 动画联动，共 32 项）
npm run screenshot # 使用本机 Chrome/Edge 无头运行并输出各形态截图到 screenshots/
```

### URL 参数

| 参数 | 说明 | 示例 |
| --- | --- | --- |
| `count` | 粒子数量（1000 ~ 60000） | `?count=24000` |
| `rotate` | 自动旋转速度（rad/s，0 为关闭） | `?rotate=0` |
| `invertZoom` | 反转缩放方向（手靠近变小） | `?invertZoom=1` |
| `debug` | 显示调试面板（FPS、相机距离、识别信息） | `?debug=1` |

浏览器控制台可通过 `window.__CHRISTMAS_TREE__` 获取调试接口（`selectMode`、`resetScene`、`simulateMetrics`、`getState` 等）。

---

## 项目结构

```
christmas-tree/
├── index.html                 页面结构（顶部栏 / 预览窗 / 底部控制栏 / Toast / 调试面板）
├── package.json
├── vite.config.js
├── public/
│   ├── mediapipe/wasm/        MediaPipe Tasks Vision WASM（本地化）
│   └── models/hand_landmarker.task  手部识别模型（本地化）
├── scripts/
│   └── screenshot.mjs         无头浏览器验收脚本（截图 + 交互验证）
├── tests/
│   ├── gesture.test.mjs       手势特征/分类/状态机/滤波测试
│   ├── shapes.test.mjs        四种粒子形态分布与数学形状测试
│   └── animation.test.mjs     手势→旋转/缩放/模式/重置联动测试
├── docs/
│   └── development-progress.md 开发进度（四阶段记录）
└── src/
    ├── main.js                入口：组装场景、手势、动画、UI，导出调试接口
    ├── config.js              全局配置（粒子、相机、Bloom、手势阈值、色彩）
    ├── scene/
    │   ├── SceneManager.js    渲染器、相机、灯光、resize
    │   ├── ChristmasTree.js   四种形态目标点/颜色/大小生成器 + 爱心参数方程
    │   ├── ParticleSystem.js  粒子系统：弹簧插值、无 GC 漂浮、闪烁着色器
    │   ├── SnowSystem.js      雪花系统
    │   └── Effects.js         背景渐变、远景星空、树顶星芒、Bloom 后期
    ├── gesture/
    │   ├── GestureRecognizer.js 关键点特征计算、单帧分类、状态机（纯逻辑）
    │   ├── GestureSmoother.js   One Euro 滤波器与映射工具
    │   └── GestureManager.js    摄像头 + HandLandmarker 生命周期与识别循环
    ├── animation/
    │   └── AnimationManager.js  渲染循环、旋转/缩放控制、模式切换、重置
    ├── ui/
    │   ├── UIManager.js       按钮/快捷键绑定、状态与 Toast
    │   └── styles.css         玻璃拟态视觉与响应式布局
    └── utils/
        └── helpers.js         数学与通用工具
```

---

## 技术说明

- **渲染**：`THREE.Points` + `BufferGeometry`（动态 position/aColor/aSize）+ 自定义顶点/片元着色器（发光核心 + 光晕、逐粒子闪烁、GPU 端轻微呼吸与摆动），加法混合；`depthWrite: false` 避免透明排序问题。
- **粒子物理**：每粒子维护物理位置、速度、目标位置、当前/目标颜色与大小；每帧以固定 2 子步的半隐式欧拉积分弹簧力 `F = k·Δx − c·v`，不同帧率收敛一致。漂浮位移叠加在渲染坐标上，不污染物理位置，过程零临时对象分配。
- **手势**：`@mediapipe/tasks-vision` 的 `FilesetResolver` + `HandLandmarker`（VIDEO 模式，GPU 优先，失败自动降级 CPU）；融合取手中点、手指伸直、捏合比例等特征，全部离线本地运行。
- **验证**：`npm test` 32 项单元测试全部通过；`npm run screenshot` 无头浏览器实测无控制台错误，并验证了旋转/缩放/自动旋转/按钮切换/重置/摄像头异常提示/移动端布局。

## 已知说明

- 本仓库未内置音频素材；提示词中音效为可选功能，暂不包含。
- 手势识别阈值（`src/config.js` 中 `gesture`、`zoom`、`rotate`）已按通用场景设定，如实际使用中受光照或手型影响，可在配置中微调 `pinchRatio` 阈值、`handSizeMin/Max` 等参数。
