import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
import { resolveDataDir, resolvePluginDir, writeJsonAtomic } from './prelaunch-apply.mjs';
import {
  AGY_BUDDY_BEGIN,
  AGY_BUDDY_END,
  buildMainBridgeBlock,
  buildPreloadWidgetBlock,
} from './workbench-widget.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

export function parseArgs(argv) {
  let uninstall = false;
  let skipBuild = false;
  let skipPlugin = false;
  let skipWidget = false;
  let noWatcher = false;
  let forceAsar = false;
  let appDir;
  let appAsar;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--uninstall') uninstall = true;
    else if (arg === '--skip-build') skipBuild = true;
    else if (arg === '--skip-plugin') skipPlugin = true;
    else if (arg === '--skip-widget') skipWidget = true;
    else if (arg === '--no-watcher') noWatcher = true;
    else if (arg === '--force-asar') forceAsar = true;
    else if (arg === '--app-dir' && argv[i + 1]) {
      appDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--app-dir=')) {
      appDir = arg.slice('--app-dir='.length);
    } else if (arg === '--app-asar' && argv[i + 1]) {
      appAsar = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--app-asar=')) {
      appAsar = arg.slice('--app-asar='.length);
    }
  }

  return { uninstall, skipBuild, skipPlugin, skipWidget, noWatcher, forceAsar, appDir, appAsar };
}

function detectCoexistingMarkers(text) {
  const markers = [];
  if (text.includes('GEMINI_NEKO_HUD_BEGIN')) markers.push('antigravity-observer');
  if (text.includes('HAKIMI_STICKERS')) markers.push('agy-meme-stickers');
  if (text.includes('AG_ZH')) markers.push('AG_ZH');
  return markers;
}

function resolveExplicitAppAsar(appAsar) {
  const resolved = path.resolve(appAsar);
  if (!fs.existsSync(resolved)) {
    throw new Error(`指定的 --app-asar 路径不存在: ${resolved}`);
  }
  const st = fs.lstatSync(resolved);
  if (!st.isSymbolicLink() && st.isFile()) {
    return resolved;
  }
  const found = findAntigravityAppAsar({ appDir: resolved });
  if (!found) {
    throw new Error(`在指定目录中未找到 app.asar: ${resolved}`);
  }
  return found;
}

export function detectRunningAntigravityTarget() {
  if (process.platform === 'win32') {
    try {
      const psScript = [
        "$ProgressPreference = 'SilentlyContinue'",
        "$procs = @(Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine)",
        "if ($procs.Count -eq 0) { return }",
        "$main = $procs | Where-Object { $_.CommandLine -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1",
        "if (-not $main) { $main = $procs | Select-Object -First 1 }",
        "$parent = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $main.ParentProcessId) -ErrorAction SilentlyContinue | Select-Object Name,ProcessId,ExecutablePath",
        "$json = [pscustomobject]@{ exePath = $main.ExecutablePath; commandLine = $main.CommandLine; parentName = $parent.Name; parentPath = $parent.ExecutablePath } | ConvertTo-Json -Compress",
        '[Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json))',
      ].join('\n');
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      const b64Out = execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        timeout: 15000,
      }).trim();
      if (!b64Out) return null;
      const info = JSON.parse(Buffer.from(b64Out, 'base64').toString('utf8'));
      const exePath = typeof info?.exePath === 'string' ? info.exePath.trim() : '';
      if (!exePath || !fs.existsSync(exePath)) return null;
      const candidateAsar = path.join(path.dirname(exePath), 'resources', 'app.asar');
      if (!fs.existsSync(candidateAsar)) return null;
      return {
        exePath,
        asarPath: candidateAsar,
        commandLine: typeof info?.commandLine === 'string' ? info.commandLine : '',
        launcherParentName: typeof info?.parentName === 'string' ? info.parentName : '',
        launcherParentPath: typeof info?.parentPath === 'string' ? info.parentPath : '',
      };
    } catch {
      return null;
    }
  }

  try {
    const raw = execFileSync('ps', ['-eo', 'args='], { encoding: 'utf8', timeout: 4000 });
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/--app-path=("([^"]+)"|([^\s]+))/);
      const rawAsar = m ? (m[2] || m[3] || '').trim() : '';
      if (rawAsar && rawAsar.endsWith('app.asar') && fs.existsSync(rawAsar)) {
        return {
          exePath: '',
          asarPath: rawAsar,
          commandLine: line.trim(),
          launcherParentName: '',
          launcherParentPath: '',
        };
      }
    }
  } catch {
    // Ignore ps failures on minimal environments.
  }
  return null;
}

export function resolveTargetPaths({ appAsar, appDir, homeDir } = {}) {
  if (appAsar) {
    const asarPath = resolveExplicitAppAsar(appAsar);
    const candidateExe =
      process.platform === 'win32'
        ? path.join(path.dirname(path.dirname(asarPath)), 'Antigravity.exe')
        : '';
    return {
      asarPath,
      exePath: candidateExe && fs.existsSync(candidateExe) ? candidateExe : '',
      liveTarget: null,
    };
  }

  const liveTarget = appDir ? null : detectRunningAntigravityTarget();
  if (liveTarget) {
    return {
      asarPath: liveTarget.asarPath,
      exePath: liveTarget.exePath || '',
      liveTarget,
    };
  }

  const asarPath = findAntigravityAppAsar({ appDir, homeDir });
  let exePath = '';
  if (asarPath && process.platform === 'win32') {
    const candidateExe = path.join(path.dirname(path.dirname(asarPath)), 'Antigravity.exe');
    if (fs.existsSync(candidateExe)) exePath = candidateExe;
  }
  return { asarPath, exePath, liveTarget: null };
}

function stopExitWatcherIfRunning(dataDir) {
  const watcherFile = path.join(dataDir, 'exit-watcher.json');
  if (!fs.existsSync(watcherFile)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(watcherFile, 'utf8'));
    if (parsed && typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0) {
      try {
        process.kill(parsed.pid, 'SIGTERM');
      } catch {
        // Already exited or inaccessible.
      }
    }
  } catch {
    // Ignore corrupt watcher state.
  }
  try {
    fs.unlinkSync(watcherFile);
  } catch {
    // Ignore cleanup error.
  }
}

export function cleanupResidualStateFiles({ dataDir, asarPath, removeBackup = false } = {}) {
  const removed = [];
  if (dataDir) {
    stopExitWatcherIfRunning(dataDir);
    for (const fileName of ['launcher-target.json', 'last-patch-result.json', 'exit-watcher.json']) {
      const target = path.join(dataDir, fileName);
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
        removed.push(target);
      }
    }
  }
  if (asarPath) {
    const staged = `${asarPath}.agy-buddy.staged`;
    if (fs.existsSync(staged)) {
      fs.unlinkSync(staged);
      removed.push(staged);
    }
    const bak = `${asarPath}.agy-buddy.bak`;
    if (removeBackup && fs.existsSync(bak)) {
      fs.unlinkSync(bak);
      removed.push(bak);
    }
  }
  return removed;
}

export function uninstallWidget({ appAsar, appDir, homeDir } = {}) {
  const dataDir = resolveDataDir(homeDir);
  const { asarPath } = resolveTargetPaths({ appAsar, appDir, homeDir });
  if (!asarPath) {
    const cleaned = cleanupResidualStateFiles({ dataDir, removeBackup: false });
    console.log('[setup --uninstall] 未检测到本机 Antigravity app.asar，已清理残留状态文件。');
    return { restored: false, asarPath: null, cleaned };
  }

  const archive = readAsarArchive(asarPath);
  let changed = false;

  for (const relPath of ['dist/main.js', 'dist/preload.js']) {
    const text = getAsarEntryText(archive, relPath);
    if (text && text.includes(AGY_BUDDY_BEGIN)) {
      const cleanedText = removeMarkedBlock(text, AGY_BUDDY_BEGIN, AGY_BUDDY_END);
      setAsarEntryText(archive, relPath, cleanedText);
      changed = true;
    }
  }

  if (changed) {
    writeAsarArchive(asarPath, archive, { createBackup: false });
  }

  const verified = readAsarArchive(asarPath);
  const preloadAfter = getAsarEntryText(verified, 'dist/preload.js') || '';
  const mainAfter = getAsarEntryText(verified, 'dist/main.js') || '';
  const stillHasMarkers = mainAfter.includes(AGY_BUDDY_BEGIN) || preloadAfter.includes(AGY_BUDDY_BEGIN);
  const coexisting = [...new Set([...detectCoexistingMarkers(mainAfter), ...detectCoexistingMarkers(preloadAfter)])];

  const cleaned = cleanupResidualStateFiles({
    dataDir,
    asarPath,
    removeBackup: !stillHasMarkers,
  });

  if (changed) {
    console.log(`[setup --uninstall] 已从 ${asarPath} 完整移除 AGY Buddy 挂载区块。`);
  } else {
    console.log(`[setup --uninstall] ${asarPath} 中未发现 AGY Buddy 挂载区块。`);
  }
  if (cleaned.length > 0) {
    console.log(`[setup --uninstall] 已清理 ${cleaned.length} 个残留状态/缓存文件。`);
  }
  if (coexisting.length > 0) {
    console.log(`[setup --uninstall] 已完整保留共存补丁: ${coexisting.join(', ')}`);
  }

  return { restored: changed, asarPath, cleaned, coexisting };
}

function spawnDetachedExitWatcher(watcherScriptPath, asarPath) {
  if (!fs.existsSync(watcherScriptPath)) return null;
  if (process.platform === 'win32') {
    try {
      const esc = (s) => s.replace(/'/g, "''");
      const cmdLine = `"${process.execPath}" "${watcherScriptPath}" --asar "${asarPath}"`;
      const psScript = [
        "$ProgressPreference = 'SilentlyContinue'",
        `$cmd = '${esc(cmdLine)}'`,
        '$res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }',
        'if ($res.ReturnValue -eq 0) { Write-Output $res.ProcessId }',
      ].join('\n');
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-EncodedCommand', encoded],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 10000 },
      ).trim();
      const pid = Number.parseInt(out, 10);
      if (Number.isInteger(pid) && pid > 0) return pid;
    } catch {
      // Fallback to standard Node detached spawn below.
    }
  }
  const child = spawn(process.execPath, [watcherScriptPath, '--asar', asarPath], {
    cwd: path.dirname(watcherScriptPath),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  return child.pid || null;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.uninstall) {
    try {
      uninstallWidget({ appAsar: opts.appAsar, appDir: opts.appDir });
    } catch (err) {
      if (err && typeof err === 'object' && err.code === 'ASAR_LOCKED') {
        cleanupResidualStateFiles({ dataDir: resolveDataDir(os.homedir()), removeBackup: false });
        console.error(`[setup --uninstall] ⚠ ${err.message}`);
        console.error('[setup --uninstall] 请先完全退出 Antigravity 释放文件锁后，再次运行 node scripts/setup.mjs --uninstall。');
        process.exit(1);
      }
      throw err;
    }
    process.exit(0);
  }

  // Step 1: Build main plugin + external dock-widget.js + standalone skill scripts
  if (!opts.skipBuild) {
    console.log('[setup 1/4] 正在构建 AGY Buddy 主插件与独立 Skill 脚本...');
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'build.mjs')], {
      cwd: repoRoot,
      stdio: 'inherit',
      windowsHide: true,
    });
  }

  // Step 2: Deploy main plugin + dock-widget.js to ~/.gemini/config/plugins/agy-buddy/
  let deployResult = null;
  if (!opts.skipPlugin) {
    console.log('[setup 2/4] 正在部署主插件到 ~/.gemini/config/plugins/agy-buddy/...');
    deployResult = deployPluginLocal();
    console.log(`[setup 2/4] 已部署 ${deployResult.fileCount} 个文件 -> ${deployResult.targetDir}`);
  }

  // Step 3: Losslessly mount Thin Loader into Antigravity app.asar
  const targetInfo = resolveTargetPaths({ appAsar: opts.appAsar, appDir: opts.appDir });
  const asarPath = targetInfo.asarPath;
  const exePath = targetInfo.exePath;
  const liveTarget = targetInfo.liveTarget;
  let coexistingFound = [];
  let widgetMounted = false;

  const dataDir = deployResult?.dataDir ?? resolveDataDir(os.homedir());
  if (asarPath || exePath) {
    writeJsonAtomic(path.join(dataDir, 'launcher-target.json'), {
      exePath: exePath || '',
      asarPath: asarPath || '',
      launcherParentName: liveTarget?.launcherParentName || '',
      launcherParentPath: liveTarget?.launcherParentPath || '',
      commandLine: liveTarget?.commandLine || '',
      updatedAt: new Date().toISOString(),
    });
  }

  if (!opts.skipWidget) {
    if (!asarPath) {
      console.log('[setup 3/4] 未检测到本机 Antigravity app.asar（可通过 --app-asar <path> 或 --app-dir <dir> 指定），跳过 Thin Loader 挂载。');
    } else {
      console.log(`[setup 3/4] 检测到 Antigravity app.asar: ${asarPath}`);
      if (liveTarget?.launcherParentName) {
        console.log(`[setup 3/4] 检测到当前父进程: ${liveTarget.launcherParentName}`);
      }
      const archive = readAsarArchive(asarPath);
      const mainText = getAsarEntryText(archive, 'dist/main.js');
      const preloadText = getAsarEntryText(archive, 'dist/preload.js');
      if (!mainText || !preloadText) {
        throw new Error(`app.asar 缺少 dist/main.js 或 dist/preload.js: ${asarPath}`);
      }

      coexistingFound = [
        ...new Set([...detectCoexistingMarkers(mainText), ...detectCoexistingMarkers(preloadText)]),
      ];

      const thinLoaderReady =
        mainText.includes('agy-buddy:get-dock-widget') &&
        preloadText.includes('__AGY_BUDDY_THIN_LOADER__');

      if (!opts.forceAsar && thinLoaderReady) {
        const staleStaged = `${asarPath}.agy-buddy.staged`;
        if (fs.existsSync(staleStaged)) {
          try { fs.unlinkSync(staleStaged); } catch {}
        }
        stopExitWatcherIfRunning(dataDir);
        widgetMounted = true;
        console.log('[setup 3/4] ✓ app.asar 已挂载 Thin Loader，仅热更新外部 dock-widget.js，无需重打 app.asar。');
      } else {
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
            const pluginRoot = deployResult?.targetDir || resolvePluginDir(os.homedir());
            const installedWatcher = path.join(pluginRoot, 'apply-asar-on-exit.mjs');
            const watcherScript = fs.existsSync(installedWatcher)
              ? installedWatcher
              : path.join(__dirname, 'apply-asar-on-exit.mjs');
            const watcherPid = opts.noWatcher ? null : spawnDetachedExitWatcher(watcherScript, asarPath);

            console.error(`[setup 3/4] ⚠ ${err.message}`);
            console.error(`[setup 3/4]   ✓ 已提前生成 Thin Loader 校验暂存包: ${staged.stagedPath}`);
            if (coexistingFound.length > 0) {
              console.error(`[setup 3/4]   ✓ 将 100% 保留共存补丁: ${coexistingFound.join(', ')}`);
            }
            if (watcherPid) {
              console.error(`[setup 3/4]   ✓ 已自动拉起后台退出守卫 (PID ${watcherPid})：正常关闭并重新打开 Antigravity 即可自动完成合并（不会私自重启客户端）。`);
            } else {
              console.error(`[setup 3/4]   → 退出 Antigravity 后运行一次 node scripts/apply-asar-on-exit.mjs 或重新执行 node scripts/setup.mjs --skip-build --skip-plugin 即可完成合并。`);
            }
            if (process.platform === 'win32' && deployResult?.launcherCmdPath) {
              console.error(`[setup 3/4]   ℹ 可选（如使用第三方启动器）：可将启动目标设为 ${deployResult.launcherCmdPath}`);
            }
            process.exit(2);
          }
          throw err;
        }
      }
    }
  }

  // Step 4: Self-check verification
  console.log('[setup 4/4] 正在执行自检验收...');
  if (deployResult) {
    const requiredInstalled = [
      'plugin.json',
      'dock-widget.js',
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
    console.log(`[setup 4/4] ✓ 主插件与外部 dock-widget.js 已就绪: ${deployResult.targetDir}`);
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
    console.log(`[setup 4/4] ✓ 19 行 Thin Loader 已无损挂载至: ${asarPath}`);
    console.log(`[setup 4/4] ✓ 备份文件: ${asarPath}.agy-buddy.bak`);
    if (coexistingFound.length > 0) {
      console.log(`[setup 4/4] ✓ 已无损保留共存补丁: ${coexistingFound.join(', ')}`);
    }
    console.log('[setup 4/4] 提示：后续弹窗升级只替换外部 dock-widget.js，无需重打 app.asar（卸载请运行 node scripts/setup.mjs --uninstall）。');
  }
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
