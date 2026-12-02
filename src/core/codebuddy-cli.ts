import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  assertArgsSafeForExecutable,
  isFile,
  resolveCodebuddyExecutable,
  type ResolvedExecutable,
} from './cli-exec.js';
import { buildSafeChildEnv } from './env-filter.js';
import { readDynamicModelCatalog } from './local-catalog.js';

export {
  assertArgsSafeForExecutable,
  resolveCodebuddyExecutable,
  type ResolvedExecutable,
};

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
  dashboardUri?: string;
  modelsWithMultipliers?: ModelMultiplierSummary[];
  authProbe?: {
    ok: boolean;
    durationMs: number;
    error?: string;
  };
  setupGuide?: string;
}

const SETUP_GUIDE = [
  'Local CodeBuddy CLI is not ready (shares account and credits with WorkBuddy). Complete setup:',
  '1. Install CLI (Node.js >= 18.0.0): npm install -g @tencent-ai/codebuddy-code',
  '2. Verify installation: codebuddy --version',
  '3. Sign in: run `codebuddy` in your terminal and complete account authentication',
  '4. Re-run the environment check once signed in.',
].join('\n');

function parseProbeResult(stdout: string): { isError: boolean; resultText?: string } {
  let isError = false;
  let resultText: string | undefined;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    try {
      const ev = JSON.parse(trimmed) as { type?: string; is_error?: boolean; result?: string };
      if (ev.type === 'result') {
        isError = Boolean(ev.is_error);
        if (typeof ev.result === 'string') resultText = ev.result;
      }
    } catch {
      // Ignore non-JSON lines.
    }
  }
  return { isError, resultText };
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

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  error?: string;
}

export function runExecCapture(
  resolved: ResolvedExecutable,
  args: string[],
  options?: { stdinText?: string; timeoutMs?: number; cwd?: string },
): Promise<ExecResult> {
  assertArgsSafeForExecutable(resolved, args);
  const timeoutMs = options?.timeoutMs ?? 10_000;
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const child = spawn(resolved.command, [...resolved.prefixArgs, ...args], {
      ...(options?.cwd ? { cwd: options.cwd } : {}),
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildSafeChildEnv(),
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

export function detectLocalLoginFiles(): boolean {
  const codebuddyDir = path.join(os.homedir(), '.codebuddy');
  return (
    isFile(path.join(codebuddyDir, 'user-state.json')) ||
    isFile(path.join(codebuddyDir, 'settings.json'))
  );
}

/**
 * Checks local `codebuddy` CLI availability, available models, login state,
 * and optionally runs a 0-credit live auth probe with `hy4flash-free`.
 * Performs zero autonomous outbound update/telemetry requests.
 */
export async function checkCodebuddyHealth(options?: {
  probeAuth?: boolean;
  timeoutMs?: number;
  defaultModel?: string;
  dashboardUri?: string;
}): Promise<HealthCheckResult> {
  const executable = resolveCodebuddyExecutable();
  if (!executable) {
    const catalog = readDynamicModelCatalog([]);
    return {
      ready: false,
      installed: false,
      loginDetected: false,
      availableModels: [],
      catalogSyncedAt: catalog.syncedAt,
      ...(options?.defaultModel ? { defaultModel: options.defaultModel } : {}),
      ...(options?.dashboardUri ? { dashboardUri: options.dashboardUri } : {}),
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
    const parsed = parseProbeResult(probeRes.stdout);
    const ok = probeRes.code === 0 && !probeRes.timedOut && !parsed.isError;

    authProbe = {
      ok,
      durationMs: Date.now() - start,
      ...(ok
        ? {}
        : {
            error:
              probeRes.error ||
              parsed.resultText ||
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
    ...(options?.defaultModel ? { defaultModel: options.defaultModel } : {}),
    ...(options?.dashboardUri ? { dashboardUri: options.dashboardUri } : {}),
    modelsWithMultipliers,
    ...(authProbe ? { authProbe } : {}),
    ...(ready
      ? {}
      : {
          setupGuide:
            'codebuddy CLI detected, but login state was not found or probe failed. Run `codebuddy` in your terminal to sign in and retry.',
        }),
  };
}
