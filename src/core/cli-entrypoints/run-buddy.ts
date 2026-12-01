import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  buildCodebuddyArgs,
  type EffortLevel,
  type WorkbuddyMode,
} from '../args-builder.js';
import {
  assertArgsSafeForExecutable,
  resolveCodebuddyExecutable,
} from '../codebuddy-cli.js';
import { buildSafeChildEnv } from '../env-filter.js';
import { boundResultText, DEFAULT_MAX_INLINE_RESULT_CHARS } from '../result-spill.js';
import { CodebuddyStreamParser } from '../stream-parser.js';

const MAX_STDERR_CHARS = 16_384;
const EFFORT_LEVELS = new Set<EffortLevel>(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

interface ParsedCliOptions {
  help: boolean;
  cwd: string;
  mode: WorkbuddyMode;
  confirmWrite: boolean;
  prompt?: string;
  promptFile?: string;
  model?: string;
  fallbackModel?: string;
  sessionId?: string;
  effort?: EffortLevel;
  maxTurns?: number;
  addDirs: string[];
  appendSystemPrompt?: string;
  noSessionPersistence: boolean;
  timeoutSeconds: number;
  maxOutputChars: number;
}

function printHelp(): void {
  const lines = [
    'Usage: node <skill-dir>/scripts/run-buddy.mjs --cwd <project-dir> [options]',
    '',
    'Executes a headless CodeBuddy CLI task (strictly readonly by default).',
    'Zero autonomous outbound update/telemetry requests. Large results spill only to os.tmpdir().',
    '',
    'Required:',
    '  --cwd <dir>                   Target repository/workspace directory (explicit, never inferred from script path)',
    '',
    'Prompt input (one required):',
    '  --prompt <text>               Prompt string passed to CodeBuddy CLI via stdin',
    '  --prompt-file <file>          UTF-8 file containing the prompt',
    '  (or pipe prompt via stdin)',
    '',
    'Options:',
    '  --mode readonly|write         Permission mode (default: readonly)',
    '  --confirm-write               Required safety acknowledgement when --mode write',
    '  --model <id>                  Model ID (e.g. hy4flash-free, deepseek-v4-pro)',
    '  --fallback-model <id>         Fallback model ID if primary is busy',
    '  --session-id <id>             Resume an existing session_id to save credits',
    '  --effort <level>              minimal|low|medium|high|xhigh|max',
    '  --max-turns <n>               Max agent turns (1..100)',
    '  --add-dir <dir>               Additional directory access (repeatable)',
    '  --append-system-prompt <txt>  Extra system constraint appended cleanly',
    '  --no-session-persistence      Disable CodeBuddy session persistence',
    '  --timeout <seconds>           Timeout in seconds (10..1800, default: 300)',
    '  --max-output-chars <n>        Max inline result chars before temp-dir spill (default: 12000)',
    '  --help, -h                    Show this help message',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

function takeValue(argv: string[], index: number, flag: string): string {
  const val = argv[index + 1];
  if (val === undefined) {
    throw new Error(`Missing value for ${flag}`);
  }
  return val;
}

function parseCliArgs(argv: string[]): ParsedCliOptions {
  const opts: ParsedCliOptions = {
    help: false,
    cwd: '',
    mode: 'readonly',
    confirmWrite: false,
    addDirs: [],
    noSessionPersistence: false,
    timeoutSeconds: 300,
    maxOutputChars: DEFAULT_MAX_INLINE_RESULT_CHARS,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      return opts;
    }
    if (arg === '--confirm-write') {
      opts.confirmWrite = true;
    } else if (arg === '--no-session-persistence') {
      opts.noSessionPersistence = true;
    } else if (arg === '--cwd') {
      opts.cwd = takeValue(argv, i, arg);
      i += 1;
    } else if (arg.startsWith('--cwd=')) {
      opts.cwd = arg.slice('--cwd='.length);
    } else if (arg === '--mode') {
      const m = takeValue(argv, i, arg).trim();
      i += 1;
      if (m !== 'readonly' && m !== 'write') {
        throw new Error(`Invalid --mode "${m}". Expected "readonly" or "write".`);
      }
      opts.mode = m;
    } else if (arg.startsWith('--mode=')) {
      const m = arg.slice('--mode='.length).trim();
      if (m !== 'readonly' && m !== 'write') {
        throw new Error(`Invalid --mode "${m}". Expected "readonly" or "write".`);
      }
      opts.mode = m;
    } else if (arg === '--prompt') {
      opts.prompt = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === '--prompt-file') {
      opts.promptFile = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === '--model') {
      opts.model = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === '--fallback-model') {
      opts.fallbackModel = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === '--session-id') {
      opts.sessionId = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === '--effort') {
      const eff = takeValue(argv, i, arg).trim() as EffortLevel;
      i += 1;
      if (!EFFORT_LEVELS.has(eff)) {
        throw new Error(`Invalid --effort "${eff}".`);
      }
      opts.effort = eff;
    } else if (arg === '--max-turns') {
      const parsed = Number.parseInt(takeValue(argv, i, arg), 10);
      i += 1;
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        throw new Error('--max-turns must be an integer between 1 and 100.');
      }
      opts.maxTurns = parsed;
    } else if (arg === '--add-dir') {
      opts.addDirs.push(takeValue(argv, i, arg));
      i += 1;
    } else if (arg === '--append-system-prompt') {
      opts.appendSystemPrompt = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === '--timeout') {
      const sec = Number.parseInt(takeValue(argv, i, arg), 10);
      i += 1;
      if (!Number.isFinite(sec)) {
        throw new Error('--timeout must be an integer in seconds.');
      }
      opts.timeoutSeconds = Math.min(1800, Math.max(10, sec));
    } else if (arg === '--max-output-chars') {
      const chars = Number.parseInt(takeValue(argv, i, arg), 10);
      i += 1;
      if (!Number.isFinite(chars) || chars < 500) {
        throw new Error('--max-output-chars must be an integer >= 500.');
      }
      opts.maxOutputChars = chars;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

function appendRingBuffer(existing: string, addition: string, maxChars: number): string {
  const combined = existing + addition;
  if (combined.length <= maxChars) return combined;
  return combined.slice(combined.length - maxChars);
}

function killProcessTree(pid: number | undefined): void {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {});
    } catch {
      // Ignore cleanup failure.
    }
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Ignore cleanup failure.
  }
}

function resolvePromptText(opts: ParsedCliOptions): string {
  if (typeof opts.prompt === 'string' && opts.prompt.trim()) {
    return opts.prompt;
  }
  if (opts.promptFile) {
    return fs.readFileSync(opts.promptFile, 'utf8');
  }
  if (!process.stdin.isTTY) {
    return fs.readFileSync(0, 'utf8');
  }
  return '';
}

async function main(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  if (!opts.cwd.trim()) {
    throw new Error('Explicit --cwd <project-dir> is required so tasks never run inside the Skill folder.');
  }

  let cwdStat: fs.Stats;
  try {
    cwdStat = fs.statSync(opts.cwd);
  } catch {
    throw new Error(`Target --cwd does not exist or is inaccessible: ${opts.cwd}`);
  }
  if (!cwdStat.isDirectory()) {
    throw new Error(`Target --cwd is not a directory: ${opts.cwd}`);
  }

  for (const dir of opts.addDirs) {
    let dirStat: fs.Stats;
    try {
      dirStat = fs.statSync(dir);
    } catch {
      throw new Error(`--add-dir directory does not exist: ${dir}`);
    }
    if (!dirStat.isDirectory()) {
      throw new Error(`--add-dir path is not a directory: ${dir}`);
    }
  }

  if (opts.mode === 'write' && !opts.confirmWrite) {
    throw new Error(
      'Refusing --mode write without explicit --confirm-write safety acknowledgement.',
    );
  }

  const promptText = resolvePromptText(opts);
  if (!promptText || !promptText.trim()) {
    throw new Error('Prompt cannot be empty. Pass --prompt, --prompt-file, or pipe via stdin.');
  }

  const executable = resolveCodebuddyExecutable();
  if (!executable) {
    throw new Error(
      'codebuddy CLI not found. Install with `npm install -g @tencent-ai/codebuddy-code` and run `codebuddy` to sign in.',
    );
  }

  const cliArgs = buildCodebuddyArgs({
    mode: opts.mode,
    sessionId: opts.sessionId,
    model: opts.model,
    fallbackModel: opts.fallbackModel,
    effort: opts.effort,
    maxTurns: opts.maxTurns,
    addDirs: opts.addDirs,
    appendSystemPrompt: opts.appendSystemPrompt,
    noSessionPersistence: opts.noSessionPersistence,
  });

  assertArgsSafeForExecutable(executable, cliArgs);

  const runId = `skill_${crypto.randomBytes(6).toString('hex')}`;
  const startedAtMs = Date.now();
  const parser = new CodebuddyStreamParser();
  let stderrTail = '';
  let timedOut = false;
  let spawnError: string | undefined;

  const exitInfo = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    const child = spawn(executable.command, [...executable.prefixArgs, ...cliArgs], {
      cwd: opts.cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildSafeChildEnv(),
    });

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore.
      }
      setTimeout(() => killProcessTree(child.pid), 1500).unref();
    }, opts.timeoutSeconds * 1000);
    timeoutTimer.unref();

    child.stdin.on('error', () => {});
    child.stdin.write(promptText, 'utf8');
    child.stdin.end();

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      parser.feed(chunk);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderrTail = appendRingBuffer(stderrTail, chunk, MAX_STDERR_CHARS);
    });

    child.once('error', (err) => {
      clearTimeout(timeoutTimer);
      spawnError = err.message;
      resolve({ code: null, signal: null });
    });

    child.once('close', (code, signal) => {
      clearTimeout(timeoutTimer);
      resolve({ code, signal });
    });
  });

  parser.flush();
  const snap = parser.getSnapshot();
  const elapsedMs = Date.now() - startedAtMs;
  const rawResult = snap.finalResult?.resultText || snap.latestAssistantText || '';
  const bounded = boundResultText(rawResult, runId, { maxChars: opts.maxOutputChars });

  const ok = !spawnError && !timedOut && exitInfo.code === 0 && !snap.finalResult?.isError;
  const status = timedOut ? 'timed_out' : ok ? 'completed' : 'failed';

  const errorMessage = !ok
    ? spawnError ||
      (timedOut ? `Task exceeded timeout of ${opts.timeoutSeconds}s` : undefined) ||
      snap.finalResult?.resultText ||
      stderrTail.trim() ||
      snap.nonJsonStdout.trim() ||
      `codebuddy exited with code ${exitInfo.code}${exitInfo.signal ? ` (${exitInfo.signal})` : ''}`
    : undefined;

  const output = {
    ok,
    status,
    mode: opts.mode,
    cwd: opts.cwd,
    ...(snap.sessionId || opts.sessionId ? { sessionId: snap.sessionId ?? opts.sessionId } : {}),
    ...(snap.model || opts.model ? { model: snap.model ?? opts.model } : {}),
    elapsedMs,
    ...(snap.finalResult?.numTurns !== undefined ? { numTurns: snap.finalResult.numTurns } : {}),
    ...(snap.credits !== undefined ? { credits: snap.credits } : {}),
    ...(snap.creditStatus ? { creditStatus: snap.creditStatus } : {}),
    ...(snap.usage ? { usage: snap.usage } : {}),
    recentActivities: snap.recentActivities,
    result: bounded.text,
    resultTruncated: bounded.truncated,
    ...(bounded.spillPath ? { fullResultPath: bounded.spillPath } : {}),
    ...(snap.finalResult?.permissionDenials?.length
      ? { permissionDenials: snap.finalResult.permissionDenials }
      : {}),
    exitCode: exitInfo.code,
    ...(errorMessage ? { error: errorMessage } : {}),
    ...(!ok && stderrTail.trim() ? { stderrTail: stderrTail.trim() } : {}),
  };

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  if (!ok) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stdout.write(`${JSON.stringify({ ok: false, status: 'error', error: message }, null, 2)}\n`);
  process.exit(1);
});
