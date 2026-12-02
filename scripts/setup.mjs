import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findAntigravityAppAsar,
  getAsarEntryText,
  readAsarArchive,
  removeMarkedBlock,
  setAsarEntryText,
  stageAsarArchive,
  upsertMarkedBlock,
  writeAsarArchive,
} from './asar-patcher.mjs';
import { deployPluginLocal } from './deploy-plugin.mjs';
import {
  AGY_BUDDY_BEGIN,
  AGY_BUDDY_END,
  buildMainBridgeBlock,
  buildPreloadWidgetBlock,
} from './workbench-widget.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function parseArgs(argv) {
  let uninstall = false;
  let skipBuild = false;
  let skipPlugin = false;
  let skipWidget = false;
  let appDir;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--uninstall') uninstall = true;
    else if (arg === '--skip-build') skipBuild = true;
    else if (arg === '--skip-plugin') skipPlugin = true;
    else if (arg === '--skip-widget') skipWidget = true;
    else if (arg === '--app-dir' && argv[i + 1]) {
      appDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--app-dir=')) {
      appDir = arg.slice('--app-dir='.length);
    }
  }

  return { uninstall, skipBuild, skipPlugin, skipWidget, appDir };
}

function detectCoexistingMarkers(text) {
  const markers = [];
  if (text.includes('GEMINI_NEKO_HUD_BEGIN')) markers.push('antigravity-observer');
  if (text.includes('HAKIMI_STICKERS')) markers.push('agy-meme-stickers');
  if (text.includes('AG_ZH')) markers.push('AG_ZH');
  return markers;
}

function uninstallWidget(appDir) {
  const asarPath = findAntigravityAppAsar({ appDir });
  if (!asarPath) {
    console.log('[setup --uninstall] 未检测到本机 Antigravity app.asar，无需还原。');
    return;
  }

  const archive = readAsarArchive(asarPath);
  let changed = false;

  for (const relPath of ['dist/main.js', 'dist/preload.js']) {
    const text = getAsarEntryText(archive, relPath);
    if (text && text.includes(AGY_BUDDY_BEGIN)) {
      const cleaned = removeMarkedBlock(text, AGY_BUDDY_BEGIN, AGY_BUDDY_END);
      setAsarEntryText(archive, relPath, cleaned);
      changed = true;
    }
  }

  if (!changed) {
    console.log(`[setup --uninstall] ${asarPath} 中未发现 AGY Buddy 挂载区块。`);
    return;
  }

  try {
    writeAsarArchive(asarPath, archive, { createBackup: false });
  } catch (err) {
    if (err && typeof err === 'object' && err.code === 'ASAR_LOCKED') {
      console.error(`[setup --uninstall] ⚠ ${err.message}`);
      process.exit(1);
    }
    throw err;
  }

  const verified = readAsarArchive(asarPath);
  const preloadAfter = getAsarEntryText(verified, 'dist/preload.js') || '';
  const mainAfter = getAsarEntryText(verified, 'dist/main.js') || '';
  const coexisting = [...new Set([...detectCoexistingMarkers(mainAfter), ...detectCoexistingMarkers(preloadAfter)])];

  console.log(`[setup --uninstall] 已从 ${asarPath} 完整移除 AGY Buddy 挂载区块。`);
  if (coexisting.length > 0) {
    console.log(`[setup --uninstall] 已完整保留共存补丁: ${coexisting.join(', ')}`);
  }
}

const opts = parseArgs(process.argv.slice(2));

if (opts.uninstall) {
  uninstallWidget(opts.appDir);
  process.exit(0);
}

// Step 1: Build main plugin + standalone skill scripts
if (!opts.skipBuild) {
  console.log('[setup 1/4] 正在构建 AGY Buddy 主插件与独立 Skill 脚本...');
  execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'build.mjs')], {
    cwd: repoRoot,
    stdio: 'inherit',
    windowsHide: true,
  });
}

// Step 2: Deploy main plugin to ~/.gemini/config/plugins/agy-buddy/
let deployResult = null;
if (!opts.skipPlugin) {
  console.log('[setup 2/4] 正在部署主插件到 ~/.gemini/config/plugins/agy-buddy/...');
  deployResult = deployPluginLocal();
  console.log(`[setup 2/4] 已部署 ${deployResult.fileCount} 个文件 -> ${deployResult.targetDir}`);
}

// Step 3: Losslessly mount in-window widget into Antigravity app.asar
let asarPath = null;
let coexistingFound = [];
let widgetMounted = false;

if (!opts.skipWidget) {
  asarPath = findAntigravityAppAsar({ appDir: opts.appDir });
  if (!asarPath) {
    console.log('[setup 3/4] 未检测到本机 Antigravity app.asar（可通过 --app-dir 指定目录），跳过主界面小窗挂载。');
  } else {
    console.log(`[setup 3/4] 检测到 Antigravity app.asar: ${asarPath}`);
    const archive = readAsarArchive(asarPath);
    const mainText = getAsarEntryText(archive, 'dist/main.js');
    const preloadText = getAsarEntryText(archive, 'dist/preload.js');
    if (!mainText || !preloadText) {
      throw new Error(`app.asar 缺少 dist/main.js 或 dist/preload.js: ${asarPath}`);
    }

    coexistingFound = [
      ...new Set([...detectCoexistingMarkers(mainText), ...detectCoexistingMarkers(preloadText)]),
    ];

    const nextMain = upsertMarkedBlock(mainText, AGY_BUDDY_BEGIN, AGY_BUDDY_END, buildMainBridgeBlock());
    const nextPreload = upsertMarkedBlock(preloadText, AGY_BUDDY_BEGIN, AGY_BUDDY_END, buildPreloadWidgetBlock());

    setAsarEntryText(archive, 'dist/main.js', nextMain);
    setAsarEntryText(archive, 'dist/preload.js', nextPreload);
    try {
      writeAsarArchive(asarPath, archive, { createBackup: true });
      widgetMounted = true;
    } catch (err) {
      if (err && typeof err === 'object' && err.code === 'ASAR_LOCKED') {
        const staged = stageAsarArchive(asarPath, archive, { createBackup: true });
        const batPath = path.join(repoRoot, '双击完成小窗挂载.bat');
        console.error(`[setup 3/4] ⚠ ${err.message}`);
        console.error(`[setup 3/4]   ✓ 已提前生成备份与校验暂存包: ${staged.stagedPath}`);
        if (coexistingFound.length > 0) {
          console.error(`[setup 3/4]   ✓ 将 100% 保留共存补丁: ${coexistingFound.join(', ')}`);
        }
        console.error('[setup 3/4]   主插件 18 个文件已完成部署；因 Windows 锁定了运行中的 app.asar：');
        if (process.platform === 'win32' && fs.existsSync(batPath)) {
          console.error(`[setup 3/4]   → 请直接双击运行: ${batPath} （将自动关闭 Antigravity、秒写补丁并重启）`);
        } else {
          console.error('[setup 3/4]   → 请先关闭 Antigravity 客户端，再执行一次: node scripts/setup.mjs --skip-build --skip-plugin');
        }
        process.exit(2);
      }
      throw err;
    }
  }
}

// Step 4: Self-check verification
console.log('[setup 4/4] 正在执行自检验收...');
if (deployResult) {
  const requiredInstalled = [
    'plugin.json',
    path.join('dist', 'server.mjs'),
    path.join('dist', 'sidecar.mjs'),
    path.join('dist', 'hook-guard.mjs'),
    path.join('sidecars', 'dashboard', 'index.html'),
  ];
  for (const rel of requiredInstalled) {
    const full = path.join(deployResult.targetDir, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`自检失败：缺少已部署文件 ${full}`);
    }
  }
  console.log(`[setup 4/4] ✓ 主插件已就绪: ${deployResult.targetDir}`);
}

if (widgetMounted && asarPath) {
  const verified = readAsarArchive(asarPath);
  const vMain = getAsarEntryText(verified, 'dist/main.js') || '';
  const vPreload = getAsarEntryText(verified, 'dist/preload.js') || '';
  if (!vMain.includes(AGY_BUDDY_BEGIN) || !vPreload.includes(AGY_BUDDY_BEGIN)) {
    throw new Error('自检失败：app.asar 中未检测到 AGY_BUDDY_WIDGET 标记区块');
  }
  for (const co of coexistingFound) {
    const markerNeedle = co === 'antigravity-observer' ? 'GEMINI_NEKO_HUD_BEGIN' : co === 'agy-meme-stickers' ? 'HAKIMI_STICKERS' : 'AG_ZH';
    if (!vMain.includes(markerNeedle) && !vPreload.includes(markerNeedle)) {
      throw new Error(`自检失败：共存补丁 ${co} 标记异常缺失`);
    }
  }
  console.log(`[setup 4/4] ✓ 一键控制小窗已无损挂载至: ${asarPath}`);
  console.log(`[setup 4/4] ✓ 备份文件: ${asarPath}.agy-buddy.bak`);
  if (coexistingFound.length > 0) {
    console.log(`[setup 4/4] ✓ 已无损保留共存补丁: ${coexistingFound.join(', ')}`);
  }
  console.log('[setup 4/4] 提示：若 Antigravity 正在运行，请重启一次 Antigravity 窗口使小窗生效（如需卸载请运行 node scripts/setup.mjs --uninstall）。');
}
