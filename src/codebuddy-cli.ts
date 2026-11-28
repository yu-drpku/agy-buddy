import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readDynamicModelCatalog } from './local-catalog.js';
import { loadPrefs, resolvePluginDataDir } from './shared-store.js';
import { CodebuddyStreamParser } from './stream-parser.js';

export interface ResolvedExecutable {
  command: string;
  prefixArgs: string[];
  displayPath: string;
  kind: 'native' | 'npm-js' | 'cmd-fallback';
}

export interface ModelMultiplierSummary {
  id: string;
  name: string;
  cliSupported: boolean;
  effectiveCreditsLabel: string;
  effectiveMultiplier: number | null;
  activePromoLabel?: string;
}

export interface HealthCheckResult {
  ready: boolean;
  installed: boolean;
  loginDetected: boolean;
  executable?: ResolvedExecutable;
  version?: string;
  availableModels: string[];
  catalogSyncedAt?: string | null;
  defaultModel?: string;
  dashboardUri: string;
  modelsWithMultipliers?: ModelMultiplierSummary[];
  authProbe?: {
    ok: boolean;
    durationMs: number;
    error?: string;
  };
  setupGuide?: string;
}

const SETUP_GUIDE = [
  '本机尚未就绪 CodeBuddy CLI（与 WorkBuddy 共享账号和积分）。请按以下步骤完成配置：',
  '1. 安装 CLI（需要 Node.js >= 18.20）：npm install -g @tencent-ai/codebuddy-code',
  '2. 验证安装：codebuddy --version',
  '3. 登录账号：在终端运行 codebuddy，按提示扫码登录你的 WorkBuddy / 腾讯云账号',
  '4. 完成后回到 Antigravity 重新调用 buddy_health_check 即可。',
].join('\n');

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isExecutablePosix(filePath: string): boolean {
  try {
    if (!fs.statSync(filePath).isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function unwrapWindowsCmd(cmdPath: string): ResolvedExecutable {
  const dir = path.dirname(cmdPath);
  const standardJs = path.join(dir, 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy');
  if (isFile(standardJs)) {
    return {
      command: process.execPath,
      prefixArgs: [standardJs],
      displayPath: cmdPath,
      kind: 'npm-js',
    };
  }

  try {
    const content = fs.readFileSync(cmdPath, 'utf8');
    const match = content.match(/%dp0%[\\/]([^\s"']+\bcodebuddy(?:\.[cm]?js)?)/i);
    if (match?.[1]) {
      const candidate = path.resolve(dir, match[1].replace(/[\\/]+/g, path.sep));
      if (isFile(candidate)) {
        return {
          command: process.execPath,
          prefixArgs: [candidate],
          displayPath: cmdPath,
          kind: 'npm-js',
        };
      }
    }
  } catch {
    // Ignore read errors and fall back to cmd.exe wrapper.
  }

  return {
    command: process.env.ComSpec || 'cmd.exe',
    prefixArgs: ['/d', '/s', '/c', cmdPath],
    displayPath: cmdPath,
    kind: 'cmd-fallback',
  };
}

function getSearchDirs(): string[] {
  const rawPath = process.env.PATH || process.env.Path || '';
  const dirs = rawPath
    .split(path.delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);

  if (process.platform === 'win32' && process.env.APPDATA) {
    dirs.push(path.join(process.env.APPDATA, 'npm'));
  }

  return [...new Set(dirs)];
}

/**
 * Resolves local `codebuddy` CLI executable, unwrapping Windows npm `.cmd` shims
 * directly to `node.exe` + JS entrypoint so stdin piping works without `shell: true`.
 */
export function resolveCodebuddyExecutable(): ResolvedExecutable | null {
  const envBin = process.env.CODEBUDDY_BIN?.trim();
  if (envBin && isFile(envBin)) {
    const lower = envBin.toLowerCase();
    if (process.platform === 'win32' && (lower.endsWith('.cmd') || lower.endsWith('.bat'))) {
      return unwrapWindowsCmd(envBin);
    }
    if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
      return {
        command: process.execPath,
        prefixArgs: [envBin],
        displayPath: envBin,
        kind: 'npm-js',
      };
    }
    return {
      command: envBin,
      prefixArgs: [],
      displayPath: envBin,
      kind: 'native',
    };
  }

  const dirs = getSearchDirs();

  if (process.platform === 'win32') {
    for (const dir of dirs) {
      const exePath = path.join(dir, 'codebuddy.exe');
      if (isFile(exePath)) {
        return {
          command: exePath,
          prefixArgs: [],
          displayPath: exePath,
          kind: 'native',
        };
      }
    }
    for (const dir of dirs) {
      const cmdPath = path.join(dir, 'codebuddy.cmd');
      if (isFile(cmdPath)) {
        return unwrapWindowsCmd(cmdPath);
      }
    }
    return null;
  }

  for (const dir of dirs) {
    const binPath = path.join(dir, 'codebuddy');
    if (isExecutablePosix(binPath)) {
      return {
        command: binPath,
        prefixArgs: [],
        displayPath: binPath,
        kind: 'native',
      };
    }
  }

  return null;
}

/**
 * Extracts supported model IDs from `codebuddy --help` output.
 */
export function parseModelsFromHelp(helpText: string): string[] {
  const match = helpText.match(/Currently supported:\s*\(([^)]+)\)/i);
  if (!match?.[1]) return [];
  const models = match[1]
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return [...new Set(models)];
}

interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  error?: string;
}

function runExecCapture(
  resolved: ResolvedExecutable,
  args: string[],
  options?: { stdinText?: string; timeoutMs?: number },
): Promise<ExecResult> {
  const timeoutMs = options?.timeoutMs ?? 10_000;
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const child = spawn(resolved.command, [...resolved.prefixArgs, ...args], {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);

    const finish = (code: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, error });
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    child.stdin.on('error', () => {
      // Child may exit before consuming stdin.
    });

    child.once('error', (err) => {
      finish(null, err.message);
    });

    child.once('close', (code) => {
      finish(code);
    });

    if (options?.stdinText !== undefined) {
      child.stdin.write(options.stdinText, 'utf8');
    }
    child.stdin.end();
  });
}

function detectLocalLoginFiles(): boolean {
  const codebuddyDir = path.join(os.homedir(), '.codebuddy');
  return (
    isFile(path.join(codebuddyDir, 'user-state.json')) ||
    isFile(path.join(codebuddyDir, 'settings.json'))
  );
}

/**
 * Fetches latest published version of `@tencent-ai/codebuddy-code` from npm registry.
 */
export async function checkCliLatestVersion(
  timeoutMs = 6000,
): Promise<{ latestVersion?: string; error?: string }> {
  try {
    const res = await fetch('https://registry.npmjs.org/@tencent-ai/codebuddy-code/latest', {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { error: `npm registry returned HTTP ${res.status}` };
    }
    const json = (await res.json()) as { version?: unknown };
    if (typeof json?.version === 'string' && json.version.trim()) {
      return { latestVersion: json.version.trim() };
    }
    return { error: 'npm registry response missing version field' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Checks local `codebuddy` CLI availability, available models, login state,
 * and optionally runs a 0-credit live auth probe with `hy4flash-free`.
 */
export async function checkCodebuddyHealth(options?: {
  probeAuth?: boolean;
  timeoutMs?: number;
  dataDir?: string;
}): Promise<HealthCheckResult> {
  const dashboardUri = 'sidecar://agy-buddy/dashboard/';
  const prefs = loadPrefs(options?.dataDir ?? resolvePluginDataDir());
  const executable = resolveCodebuddyExecutable();
  if (!executable) {
    const catalog = readDynamicModelCatalog([]);
    return {
      ready: false,
      installed: false,
      loginDetected: false,
      availableModels: [],
      catalogSyncedAt: catalog.syncedAt,
      ...(prefs.defaultModel ? { defaultModel: prefs.defaultModel } : {}),
      dashboardUri,
      setupGuide: SETUP_GUIDE,
    };
  }

  const timeoutMs = options?.timeoutMs ?? 10_000;
  const [versionRes, helpRes] = await Promise.all([
    runExecCapture(executable, ['--version'], { timeoutMs }),
    runExecCapture(executable, ['--help'], { timeoutMs }),
  ]);

  const version = versionRes.code === 0 ? versionRes.stdout.trim().split(/\r?\n/)[0] : undefined;
  const availableModels = helpRes.code === 0 ? parseModelsFromHelp(helpRes.stdout) : [];
  const loginDetected = detectLocalLoginFiles();
  const catalog = readDynamicModelCatalog(availableModels);
  const modelsWithMultipliers: ModelMultiplierSummary[] = catalog.models
    .filter((m) => m.cliSupported)
    .map((m) => ({
      id: m.id,
      name: m.name,
      cliSupported: m.cliSupported,
      effectiveCreditsLabel: m.effectiveCreditsLabel,
      effectiveMultiplier: m.effectiveMultiplier,
      ...(m.promotion?.active ? { activePromoLabel: m.promotion.label } : {}),
    }));

  let authProbe: HealthCheckResult['authProbe'];
  if (options?.probeAuth) {
    const start = Date.now();
    const probeRes = await runExecCapture(
      executable,
      [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--model',
        'hy4flash-free',
        '--tools',
        '',
        '--permission-mode',
        'dontAsk',
        '--no-session-persistence',
      ],
      {
        stdinText: 'Reply with OK',
        timeoutMs: Math.max(timeoutMs, 20_000),
      },
    );
    const parser = new CodebuddyStreamParser();
    parser.feed(probeRes.stdout);
    parser.flush();
    const snap = parser.getSnapshot();
    const ok = probeRes.code === 0 && !probeRes.timedOut && !snap.finalResult?.isError;

    authProbe = {
      ok,
      durationMs: Date.now() - start,
      ...(ok
        ? {}
        : {
            error:
              probeRes.error ||
              snap.finalResult?.resultText ||
              probeRes.stderr.trim() ||
              `Probe exited with code ${probeRes.code}`,
          }),
    };
  }

  const ready = Boolean(version) && (options?.probeAuth ? Boolean(authProbe?.ok) : loginDetected);

  return {
    ready,
    installed: true,
    loginDetected,
    executable,
    version,
    availableModels,
    catalogSyncedAt: catalog.syncedAt,
    ...(prefs.defaultModel ? { defaultModel: prefs.defaultModel } : {}),
    dashboardUri,
    modelsWithMultipliers,
    ...(authProbe ? { authProbe } : {}),
    ...(ready
      ? {}
      : {
          setupGuide:
            '已检测到 codebuddy CLI，但尚未检测到登录态或探测失败。请在终端运行 codebuddy 完成账号登录后重试。',
        }),
  };
}
