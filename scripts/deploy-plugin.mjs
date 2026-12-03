import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..');

export const BUNDLE_FILES = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'LICENSE',
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  path.join('assets', 'logo.svg'),
  path.join('rules', 'AGENTS.md'),
  path.join('skills', 'buddy-delegate', 'SKILL.md'),
  path.join('skills', 'buddy-panel', 'SKILL.md'),
  path.join('agents', 'buddy-runner.md'),
  path.join('sidecars', 'dashboard', 'sidecar.json'),
  path.join('sidecars', 'dashboard', 'main.mjs'),
  path.join('sidecars', 'dashboard', 'index.html'),
  path.join('dist', 'server.mjs'),
  path.join('dist', 'sidecar.mjs'),
  path.join('dist', 'hook-guard.mjs'),
  path.join('dist', 'dock-widget.js'),
];

function sweepOldRetiredFiles(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      sweepOldRetiredFiles(full);
    } else if (/\.old\.\d+$/.test(entry.name)) {
      try {
        fs.unlinkSync(full);
      } catch {
        // Still locked by a running process; leave for next install.
      }
    }
  }
}

function copyLockSafe(srcPath, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  try {
    fs.copyFileSync(srcPath, destPath);
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : '';
    if (code === 'EBUSY' || code === 'EPERM') {
      const retired = `${destPath}.old.${Date.now()}`;
      fs.renameSync(destPath, retired);
      fs.copyFileSync(srcPath, destPath);
    } else {
      throw err;
    }
  }
}

function migrateLegacyData(legacyDataDir, newDataDir) {
  if (!fs.existsSync(legacyDataDir)) return;
  fs.mkdirSync(newDataDir, { recursive: true });
  for (const fileName of ['tasks.json', 'prefs.json']) {
    const src = path.join(legacyDataDir, fileName);
    const dst = path.join(newDataDir, fileName);
    if (fs.existsSync(src) && !fs.existsSync(dst)) {
      fs.copyFileSync(src, dst);
      console.log(`[install-local] Migrated legacy ${fileName} -> ${dst}`);
    }
  }
}

function retireLegacyDirRecursive(dir) {
  if (!fs.existsSync(dir)) return;
  if (fs.lstatSync(dir).isSymbolicLink()) {
    try {
      fs.unlinkSync(dir);
    } catch {
      // Ignore link unlink failure.
    }
    return;
  }

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      retireLegacyDirRecursive(full);
    } else {
      try {
        fs.unlinkSync(full);
      } catch (err) {
        const code = err && typeof err === 'object' ? err.code : '';
        if ((code === 'EBUSY' || code === 'EPERM') && entry.name === 'plugin.json') {
          try {
            fs.renameSync(full, `${full}.disabled.${Date.now()}`);
          } catch {
            // Ignore if locked.
          }
        }
      }
    }
  }

  try {
    if (fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
    }
  } catch {
    // Directory still has an active handle; will clear next run.
  }
}

export function deployPluginLocal(options = {}) {
  const homeDir = options.homeDir ?? os.homedir();
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const pluginsRoot = path.join(homeDir, '.gemini', 'config', 'plugins');
  const targetDir = path.join(pluginsRoot, 'agy-buddy');
  const legacyPluginDir = path.join(pluginsRoot, 'agy-workbuddy');
  const pluginDataRoot = path.join(homeDir, '.gemini', 'antigravity', 'plugin_data');
  const legacyDataDir = path.join(pluginDataRoot, 'agy-workbuddy');
  const newDataDir = path.join(pluginDataRoot, 'agy-buddy');

  for (const relPath of BUNDLE_FILES) {
    const srcPath = path.join(repoRoot, relPath);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing required bundle file: ${srcPath}. Run "npm run build" first.`);
    }
  }

  if (fs.existsSync(targetDir) && fs.lstatSync(targetDir).isSymbolicLink()) {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
  fs.mkdirSync(targetDir, { recursive: true });
  sweepOldRetiredFiles(targetDir);

  for (const relPath of BUNDLE_FILES) {
    const srcPath = path.join(repoRoot, relPath);
    const destPath = path.join(targetDir, relPath);
    copyLockSafe(srcPath, destPath);
  }

  // Deploy top-level external dock widget & prelaunch helpers into ~/.gemini/config/plugins/agy-buddy/
  const dockWidgetSrc = path.join(repoRoot, 'dist', 'dock-widget.js');
  const dockWidgetDest = path.join(targetDir, 'dock-widget.js');
  copyLockSafe(dockWidgetSrc, dockWidgetDest);

  const prelaunchSrc = path.join(repoRoot, 'scripts', 'prelaunch-apply.mjs');
  const prelaunchDest = path.join(targetDir, 'prelaunch-apply.mjs');
  if (fs.existsSync(prelaunchSrc)) {
    copyLockSafe(prelaunchSrc, prelaunchDest);
  }

  const exitWatcherSrc = path.join(repoRoot, 'scripts', 'apply-asar-on-exit.mjs');
  const exitWatcherDest = path.join(targetDir, 'apply-asar-on-exit.mjs');
  if (fs.existsSync(exitWatcherSrc)) {
    copyLockSafe(exitWatcherSrc, exitWatcherDest);
  }

  const launcherCmdPath = process.platform === 'win32' ? path.join(targetDir, 'agy-buddy-launch.cmd') : null;
  if (launcherCmdPath) {
    const nodeBinary =
      path.basename(process.execPath).toLowerCase() === 'node.exe' &&
      fs.existsSync(process.execPath)
        ? `"${process.execPath}"`
        : 'node';
    const launcherCmdLines = [
      '@echo off',
      'chcp 65001 >nul',
      `${nodeBinary} "%~dp0prelaunch-apply.mjs" --launch -- %*`,
      'exit /b %ERRORLEVEL%',
      '',
    ];
    fs.writeFileSync(launcherCmdPath, launcherCmdLines.join('\r\n'), 'utf8');
  }

  if (
    process.platform === 'win32' &&
    path.basename(process.execPath).toLowerCase() === 'node.exe' &&
    fs.existsSync(process.execPath)
  ) {
    const installedSidecarJson = path.join(targetDir, 'sidecars', 'dashboard', 'sidecar.json');
    const sidecarCfg = JSON.parse(fs.readFileSync(installedSidecarJson, 'utf8'));
    sidecarCfg.command = process.execPath;
    fs.writeFileSync(installedSidecarJson, `${JSON.stringify(sidecarCfg, null, 2)}\n`, 'utf8');

    const installedHooksJson = path.join(targetDir, 'hooks.json');
    const installedHookScript = path.join(targetDir, 'dist', 'hook-guard.mjs');
    if (fs.existsSync(installedHooksJson) && fs.existsSync(installedHookScript)) {
      const hooksCfg = JSON.parse(fs.readFileSync(installedHooksJson, 'utf8'));
      const patchEntry = (entry) => {
        if (!entry || typeof entry !== 'object') return;
        if (typeof entry.command === 'string' && entry.command.includes('hook-guard.mjs')) {
          entry.command = `"${process.execPath}" "${installedHookScript}"`;
        }
        if (Array.isArray(entry.hooks)) {
          entry.hooks.forEach(patchEntry);
        }
      };
      for (const group of Object.values(hooksCfg)) {
        if (!group || typeof group !== 'object') continue;
        for (const list of Object.values(group)) {
          if (Array.isArray(list)) list.forEach(patchEntry);
        }
      }
      fs.writeFileSync(installedHooksJson, `${JSON.stringify(hooksCfg, null, 2)}\n`, 'utf8');
    }
  }

  migrateLegacyData(legacyDataDir, newDataDir);
  if (fs.existsSync(legacyPluginDir)) {
    retireLegacyDirRecursive(legacyPluginDir);
  }

  const destSidecar = path.join(targetDir, 'dist', 'sidecar.mjs');
  const now = new Date();
  fs.utimesSync(destSidecar, now, now);

  return {
    targetDir,
    dataDir: newDataDir,
    fileCount: BUNDLE_FILES.length + (launcherCmdPath ? 4 : 3),
    launcherCmdPath,
    dockWidgetPath: dockWidgetDest,
  };
}
