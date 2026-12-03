import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function resolveDataDir(homeDir = os.homedir()) {
  return path.join(homeDir, '.gemini', 'antigravity', 'plugin_data', 'agy-buddy');
}

export function resolvePluginDir(homeDir = os.homedir()) {
  return path.join(homeDir, '.gemini', 'config', 'plugins', 'agy-buddy');
}

export function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

export function writeJsonAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function readLauncherTarget(options = {}) {
  const dataDir = options.dataDir ?? resolveDataDir(options.homeDir);
  const targetFile = path.join(dataDir, 'launcher-target.json');
  let saved = {};
  if (fs.existsSync(targetFile)) {
    try {
      saved = JSON.parse(fs.readFileSync(targetFile, 'utf8')) || {};
    } catch {
      saved = {};
    }
  }
  const asarPath = options.asarPath || (typeof saved.asarPath === 'string' ? saved.asarPath : '');
  const exePath = options.exePath || (typeof saved.exePath === 'string' ? saved.exePath : '');
  return { dataDir, targetFile, asarPath, exePath, saved };
}

export function applyStagedWithAudit(options = {}) {
  const dataDir = options.dataDir ?? resolveDataDir(options.homeDir);
  const resultFile = path.join(dataDir, 'last-patch-result.json');
  const targetInfo = readLauncherTarget({
    dataDir,
    homeDir: options.homeDir,
    asarPath: options.asarPath,
    exePath: options.exePath,
  });
  const asarPath = targetInfo.asarPath;
  const mode = options.mode || 'prelaunch';

  if (!asarPath) {
    const res = {
      status: 'error',
      appliedAt: new Date().toISOString(),
      mode,
      asarPath: '',
      error: 'Missing target app.asar path in launcher-target.json',
    };
    writeJsonAtomic(resultFile, res);
    return res;
  }

  const stagedPath = `${asarPath}.agy-buddy.staged`;
  if (!fs.existsSync(stagedPath)) {
    return {
      status: 'noop',
      appliedAt: new Date().toISOString(),
      mode,
      asarPath,
      stagedExists: false,
      resultFile,
    };
  }

  const bakPath = `${asarPath}.agy-buddy.bak`;
  const oldSha256 = fs.existsSync(asarPath) ? sha256File(asarPath) : '';
  const expectedNewSha256 = sha256File(stagedPath);

  if (fs.existsSync(asarPath) && !fs.existsSync(bakPath)) {
    fs.copyFileSync(asarPath, bakPath);
  }

  try {
    fs.renameSync(stagedPath, asarPath);
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : '';
    const res = {
      status: code === 'EBUSY' || code === 'EPERM' ? 'locked' : 'error',
      appliedAt: new Date().toISOString(),
      mode,
      asarPath,
      stagedExists: fs.existsSync(stagedPath),
      oldSha256,
      expectedNewSha256,
      code: code || 'ERR_RENAME',
      error: err instanceof Error ? err.message : String(err),
    };
    writeJsonAtomic(resultFile, res);
    return res;
  }

  const verifiedSha256 = sha256File(asarPath);
  const shaVerified = verifiedSha256 === expectedNewSha256;
  const res = {
    status: shaVerified ? 'applied' : 'hash_mismatch',
    appliedAt: new Date().toISOString(),
    mode,
    asarPath,
    backupPath: fs.existsSync(bakPath) ? bakPath : '',
    stagedRemoved: !fs.existsSync(stagedPath),
    oldSha256,
    newSha256: verifiedSha256,
    shaVerified,
  };
  writeJsonAtomic(resultFile, res);
  return res;
}

export function launchTargetDetached(exePath, passArgs = []) {
  if (!exePath || !fs.existsSync(exePath)) {
    throw new Error(`Target executable not found: ${exePath || '(empty)'}`);
  }
  const child = spawn(exePath, passArgs, {
    cwd: path.dirname(exePath),
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    env: process.env,
  });
  child.unref();
  return child.pid || null;
}

function parseCliArgs(argv) {
  let asarPath = '';
  let exePath = '';
  let mode = 'prelaunch';
  let doLaunch = false;
  let dryRun = false;
  let passArgs = [];

  const dashDashIdx = argv.indexOf('--');
  const ownArgs = dashDashIdx >= 0 ? argv.slice(0, dashDashIdx) : argv;
  if (dashDashIdx >= 0) {
    passArgs = argv.slice(dashDashIdx + 1);
  }

  for (let i = 0; i < ownArgs.length; i += 1) {
    const arg = ownArgs[i];
    if (arg === '--asar' && ownArgs[i + 1]) {
      asarPath = ownArgs[i + 1];
      i += 1;
    } else if (arg.startsWith('--asar=')) {
      asarPath = arg.slice('--asar='.length);
    } else if (arg === '--exe' && ownArgs[i + 1]) {
      exePath = ownArgs[i + 1];
      i += 1;
    } else if (arg.startsWith('--exe=')) {
      exePath = arg.slice('--exe='.length);
    } else if (arg === '--mode' && ownArgs[i + 1]) {
      mode = ownArgs[i + 1];
      i += 1;
    } else if (arg === '--launch') {
      doLaunch = true;
      if (dashDashIdx < 0) {
        passArgs = ownArgs.slice(i + 1);
        break;
      }
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }

  return { asarPath, exePath, mode, doLaunch, dryRun, passArgs };
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  const parsed = parseCliArgs(process.argv.slice(2));
  const target = readLauncherTarget({ asarPath: parsed.asarPath, exePath: parsed.exePath });
  const patchResult = applyStagedWithAudit({
    dataDir: target.dataDir,
    asarPath: target.asarPath,
    exePath: target.exePath,
    mode: parsed.mode,
  });

  if (parsed.dryRun) {
    console.log(JSON.stringify({ patchResult, exePath: target.exePath, passArgs: parsed.passArgs }));
    process.exit(0);
  }

  if (parsed.doLaunch && target.exePath) {
    try {
      launchTargetDetached(target.exePath, parsed.passArgs);
    } catch (err) {
      writeJsonAtomic(path.join(target.dataDir, 'last-patch-result.json'), {
        ...patchResult,
        launchError: err instanceof Error ? err.message : String(err),
      });
      process.exit(1);
    }
  }
}
