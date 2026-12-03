import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyStagedWithAudit, readLauncherTarget, writeJsonAtomic } from './prelaunch-apply.mjs';

function parseArgs(argv) {
  let asarPath = '';
  let pollMs = 1500;
  let maxWaitMs = 24 * 60 * 60 * 1000;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--asar' && argv[i + 1]) {
      asarPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--asar=')) {
      asarPath = arg.slice('--asar='.length);
    } else if (arg === '--poll-ms' && argv[i + 1]) {
      pollMs = Math.max(250, Number.parseInt(argv[i + 1], 10) || 1500);
      i += 1;
    } else if (arg === '--max-wait-ms' && argv[i + 1]) {
      maxWaitMs = Math.max(1000, Number.parseInt(argv[i + 1], 10) || maxWaitMs);
      i += 1;
    }
  }

  return { asarPath, pollMs, maxWaitMs };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAntigravityProcessAlive() {
  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      execFile(
        'tasklist',
        ['/FI', 'IMAGENAME eq Antigravity.exe', '/NH'],
        { windowsHide: true, timeout: 4000 },
        (err, stdout) => {
          if (err) {
            resolve(true);
            return;
          }
          resolve(typeof stdout === 'string' && /Antigravity\.exe/i.test(stdout));
        },
      );
    });
  }
  return new Promise((resolve) => {
    execFile('pgrep', ['-x', 'Antigravity'], { timeout: 3000 }, (err, stdout) => {
      if (!err) {
        resolve(Boolean(stdout && stdout.trim()));
        return;
      }
      // exit code 1 from pgrep means no matching process exists
      if (err && typeof err === 'object' && err.code === 1) {
        resolve(false);
        return;
      }
      resolve(false);
    });
  });
}

function isPidAlive(pid) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && typeof err === 'object' && err.code === 'EPERM');
  }
}

function claimWatcherSingleton(dataDir, asarPath) {
  const watcherFile = path.join(dataDir, 'exit-watcher.json');
  if (fs.existsSync(watcherFile)) {
    try {
      const prev = JSON.parse(fs.readFileSync(watcherFile, 'utf8'));
      if (prev && typeof prev.pid === 'number' && prev.pid !== process.pid && isPidAlive(prev.pid)) {
        try { process.kill(prev.pid, 'SIGTERM'); } catch {}
      }
    } catch {}
  }
  writeJsonAtomic(watcherFile, {
    pid: process.pid,
    asarPath,
    startedAt: new Date().toISOString(),
  });
  return watcherFile;
}

export async function waitAndApplyOnExit(options = {}) {
  const target = readLauncherTarget({
    dataDir: options.dataDir,
    homeDir: options.homeDir,
    asarPath: options.asarPath,
  });
  const asarPath = target.asarPath;
  if (!asarPath) {
    return { status: 'error', error: 'No target app.asar path configured' };
  }
  const stagedPath = `${asarPath}.agy-buddy.staged`;
  if (!fs.existsSync(stagedPath)) {
    return { status: 'noop', asarPath };
  }

  const watcherFile = claimWatcherSingleton(target.dataDir, asarPath);
  const pollMs = options.pollMs ?? 1500;
  const maxWaitMs = options.maxWaitMs ?? 24 * 60 * 60 * 1000;
  const deadline = Date.now() + maxWaitMs;
  const checkAlive = options.isProcessAlive ?? isAntigravityProcessAlive;

  try {
    while (Date.now() < deadline) {
      if (!fs.existsSync(stagedPath)) {
        return { status: 'noop_already_applied', asarPath };
      }

      const alive = await checkAlive();
      if (!alive) {
        const res = applyStagedWithAudit({
          dataDir: target.dataDir,
          asarPath,
          exePath: target.exePath,
          mode: 'on-exit',
        });
        if (res.status === 'applied' || res.status === 'noop') {
          return res;
        }
      }
      await sleep(pollMs);
    }
    return { status: 'timeout', asarPath };
  } finally {
    try {
      const cur = JSON.parse(fs.readFileSync(watcherFile, 'utf8'));
      if (cur && cur.pid === process.pid) {
        fs.unlinkSync(watcherFile);
      }
    } catch {}
  }
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  const opts = parseArgs(process.argv.slice(2));
  await waitAndApplyOnExit(opts);
}
