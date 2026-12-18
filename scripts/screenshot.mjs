// 无头浏览器验收脚本：启动 vite preview，打开页面，截图各形态并验证交互
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'screenshots');
mkdirSync(outDir, { recursive: true });

const PORT = 4173;
const URL = `http://localhost:${PORT}/?debug=1&rotate=0.0`;
const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
];

import { existsSync } from 'node:fs';

function startServer() {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32'
    });
    let settled = false;
    const onData = (buf) => {
      const s = buf.toString();
      if (!settled && (s.includes('Local:') || s.includes(String(PORT)))) {
        settled = true;
        resolve(proc);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', (e) => !settled && reject(e));
    setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(proc);
      }
    }, 4000);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const browserPath = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!browserPath) throw new Error('未找到 Chrome / Edge 可执行文件');
  console.log('使用浏览器:', browserPath);

  const server = await startServer();
  await sleep(1500);

  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: 'new',
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
      '--window-size=1440,900',
      '--no-sandbox',
      '--disable-dev-shm-usage'
    ],
    defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 }
  });

  const page = await browser.newPage();
  const errors = [];
  const logs = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (msg) => {
    logs.push(`[${msg.type()}] ${msg.text()}`);
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => !!window.__CHRISTMAS_TREE__, { timeout: 30000 });
  await sleep(2800); // 等入场聚合动画稳定

  const shot = async (name) => {
    await page.screenshot({ path: path.join(outDir, `${name}.png`) });
    console.log('已截图:', name);
  };

  // 1. 圣诞树
  await shot('01-tree');

  // 2. 爆炸
  await page.evaluate(() => window.__CHRISTMAS_TREE__.selectMode('explode'));
  await sleep(1600);
  await shot('02-explode');

  // 3. 星云
  await page.evaluate(() => window.__CHRISTMAS_TREE__.selectMode('nebula'));
  await sleep(2600);
  await shot('03-nebula');

  // 4. 爱心
  await page.evaluate(() => window.__CHRISTMAS_TREE__.selectMode('heart'));
  await sleep(2600);
  await shot('04-heart');

  // 5. 回到圣诞树 + 模拟手掌平移旋转/缩放
  await page.evaluate(() => window.__CHRISTMAS_TREE__.selectMode('tree'));
  await sleep(2800);
  const before = await page.evaluate(() => window.__CHRISTMAS_TREE__.getState());
  // 模拟手在画面右侧、靠近摄像头
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) {
      window.__CHRISTMAS_TREE__.simulateMetrics({ x: 0.85, y: 0.5, size: 0.36, xSlow: 0.85, sizeSlow: 0.36 });
    }
  });
  await sleep(1200);
  const afterRot = await page.evaluate(() => window.__CHRISTMAS_TREE__.getState());
  await shot('05-rotated-zoomed');
  // 模拟手远离：恢复默认距离
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) {
      window.__CHRISTMAS_TREE__.simulateMetrics({ x: 0.5, y: 0.5, size: 0.14, xSlow: 0.5, sizeSlow: 0.14 });
    }
  });
  await sleep(900);
  const afterZoomOut = await page.evaluate(() => window.__CHRISTMAS_TREE__.getState());

  // 6. 点击手动按钮：自动旋转开关、重置、模式按钮
  const autoBefore = await page.evaluate(() => window.__CHRISTMAS_TREE__.getState().autoRotate);
  await page.click('#btn-autorotate');
  await sleep(150);
  const autoAfter = await page.evaluate(() => window.__CHRISTMAS_TREE__.getState().autoRotate);
  await page.click('[data-mode="heart"]');
  await sleep(200);
  const modeAfterClick = await page.evaluate(() => window.__CHRISTMAS_TREE__.getState().mode);
  await page.click('#btn-reset');
  await sleep(400);
  const afterReset = await page.evaluate(() => window.__CHRISTMAS_TREE__.getState());

  // 7. 启用摄像头（无摄像头环境应优雅提示，不崩溃）
  await page.click('#btn-camera');
  await sleep(2500);
  const camState = await page.evaluate(() => ({
    state: window.__CHRISTMAS_TREE__.getState().camState,
    status: document.getElementById('camera-status-text').textContent
  }));
  await shot('06-camera-attempt');

  // 8. 移动端视口检查
  await page.setViewport({ width: 420, height: 860, deviceScaleFactor: 1 });
  await sleep(900);
  await shot('07-mobile');

  console.log('\n===== 验证结果 =====');
  console.log('旋转前 rotationY:', before.rotationY.toFixed(3), '距离:', before.distance.toFixed(2));
  console.log('手掌平移到右侧后 rotationY:', afterRot.rotationY.toFixed(3), '距离(手靠近):', afterRot.distance.toFixed(2));
  console.log('手掌远离后距离:', afterZoomOut.distance.toFixed(2));
  console.log('自动旋转开关:', autoBefore, '→', autoAfter);
  console.log('按钮切换模式结果:', modeAfterClick);
  console.log('重置后状态:', JSON.stringify(afterReset));
  console.log('摄像头尝试:', JSON.stringify(camState));
  console.log('控制台错误数:', errors.length);
  if (errors.length) console.log('错误列表:\n' + errors.slice(0, 20).join('\n'));
  if (logs.length) console.log('日志尾部:\n' + logs.slice(-8).join('\n'));

  await browser.close();
  server.kill();
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(server.pid), '/f', '/t']);
    } catch {
      /* ignore */
    }
  }
  process.exit(errors.length ? 2 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
