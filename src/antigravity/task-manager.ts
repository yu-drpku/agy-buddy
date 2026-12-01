import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  buildCodebuddyArgs,
  type EffortLevel,
  type WorkbuddyMode,
} from '../core/args-builder.js';
import {
  assertArgsSafeForExecutable,
  resolveCodebuddyExecutable,
} from '../core/codebuddy-cli.js';
import { buildSafeChildEnv } from '../core/env-filter.js';
import { boundResultText, type BoundedResultOutput } from '../core/result-spill.js';
import { CodebuddyStreamParser, type ActivityEntry } from '../core/stream-parser.js';
import {
  consumeCancelFlag,
  killPidTree,
  loadPrefs,
  reconcileStaleRunningTasks,
  resolvePluginDataDir,
  upsertTaskRecord,
  type PersistedTaskRecord,
  type PersistedTaskStatus,
  type TaskUsage,
} from './shared-store.js';

export type TaskStatus = PersistedTaskStatus;

export interface StartTaskInput {
  prompt: string;
  cwd: string;
  mode?: WorkbuddyMode;
  sessionId?: string;
  model?: string;
  fallbackModel?: string;
  effort?: EffortLevel;
  maxTurns?: number;
  addDirs?: string[];
  appendSystemPrompt?: string;
  noSessionPersistence?: boolean;
  timeoutSeconds?: number;
  waitSeconds?: number;
}

export interface TaskView {
  task_id: string;
  status: TaskStatus;
  mode: WorkbuddyMode;
  cwd: string;
  session_id?: string;
  model?: string;
  elapsed_ms: number;
  num_turns?: number;
  credits?: number | null;
  usage?: Record<string, unknown>;
  recent_activities: ActivityEntry[];
  latest_text_preview?: string;
  result?: string;
  spill_path?: string;
  permission_denials?: unknown[];
  exit_code?: number | null;
  error?: string;
  stderr_tail?: string;
}

export interface TaskSummary {
  task_id: string;
  status: TaskStatus;
  mode: WorkbuddyMode;
  cwd: string;
  session_id?: string;
  model?: string;
  elapsed_ms: number;
  credits?: number | null;
  prompt_preview: string;
}

interface ManagedTask {
  id: string;
  status: TaskStatus;
  mode: WorkbuddyMode;
  cwd: string;
  promptPreview: string;
  requestedModel?: string;
  requestedSessionId?: string;
  createdAtMs: number;
  finishedAtMs?: number;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  error?: string;
  stderrTail: string;
  parser: CodebuddyStreamParser;
  cachedBoundedResult?: BoundedResultOutput;
  child?: ChildProcessWithoutNullStreams;
  timeoutTimer?: NodeJS.Timeout;
  killFallbackTimer?: NodeJS.Timeout;
  persistTimer?: NodeJS.Timeout;
  waiters: Set<() => void>;
}

const MAX_HISTORY = 50;
const MAX_STDERR_CHARS = 16_384;
const MAX_WAIT_SECONDS = 25;
const DEFAULT_TIMEOUT_SECONDS = 600;
const MAX_TIMEOUT_SECONDS = 1800;
const PERSIST_POLL_INTERVAL_MS = 1000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function appendRingBuffer(existing: string, addition: string, maxChars: number): string {
  const combined = existing + addition;
  if (combined.length <= maxChars) return combined;
  return combined.slice(combined.length - maxChars);
}

function normalizePreview(text: string, maxChars = 120): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars - 3)}...`;
}

function forceKillProcessTree(child: ChildProcessWithoutNullStreams): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    killPidTree(child.pid);
    return;
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // Ignore if already exited.
  }
}

function persistedToTaskView(record: PersistedTaskRecord): TaskView {
  const isRunning = record.status === 'running';
  return {
    task_id: record.task_id,
    status: record.status,
    mode: record.mode,
    cwd: record.cwd,
    ...(record.session_id ? { session_id: record.session_id } : {}),
    ...(record.model ? { model: record.model } : {}),
    elapsed_ms: record.elapsed_ms,
    ...(record.num_turns !== undefined ? { num_turns: record.num_turns } : {}),
    ...(record.credits !== undefined ? { credits: record.credits } : {}),
    ...(record.usage ? { usage: record.usage } : {}),
    recent_activities: record.recent_activities ?? [],
    ...(isRunning && record.latest_text_preview
      ? { latest_text_preview: record.latest_text_preview }
      : {}),
    ...(!isRunning && record.result !== undefined ? { result: record.result } : {}),
    ...(!isRunning && record.spill_path ? { spill_path: record.spill_path } : {}),
    ...(record.permission_denials?.length
      ? { permission_denials: record.permission_denials }
      : {}),
    ...(record.exit_code !== undefined ? { exit_code: record.exit_code } : {}),
    ...(record.error ? { error: record.error } : {}),
    ...(record.stderr_tail ? { stderr_tail: record.stderr_tail } : {}),
  };
}

/**
 * Manages asynchronous `codebuddy` sub-agent processes, NDJSON stream parsing,
 * bounded wait polling, shared `${PLUGIN_DATA}` persistence, and cross-process cancelation.
 */
export class TaskManager {
  private readonly tasks = new Map<string, ManagedTask>();

  constructor(private readonly dataDir = resolvePluginDataDir()) {}

  async startTask(input: StartTaskInput): Promise<TaskView> {
    if (!input.prompt || !input.prompt.trim()) {
      throw new Error('prompt 不能为空。');
    }

    let cwdStat: fs.Stats;
    try {
      cwdStat = fs.statSync(input.cwd);
    } catch {
      throw new Error(`工作目录不存在或无法访问: ${input.cwd}`);
    }
    if (!cwdStat.isDirectory()) {
      throw new Error(`cwd 不是有效的目录: ${input.cwd}`);
    }

    if (input.addDirs?.length) {
      for (const dir of input.addDirs) {
        const cleaned = typeof dir === 'string' ? dir.trim() : '';
        if (!cleaned) continue;
        let dirStat: fs.Stats;
        try {
          dirStat = fs.statSync(cleaned);
        } catch {
          throw new Error(`add_dirs 目录不存在或无法访问: ${cleaned}`);
        }
        if (!dirStat.isDirectory()) {
          throw new Error(`add_dirs 不是有效目录: ${cleaned}`);
        }
      }
    }

    const executable = resolveCodebuddyExecutable();
    if (!executable) {
      throw new Error(
        '未检测到本机 codebuddy CLI。请先运行 npm install -g @tencent-ai/codebuddy-code 并在终端执行 codebuddy 完成登录，再调用 buddy_health_check 验证。',
      );
    }

    this.evictIfNeeded();

    const mode: WorkbuddyMode = input.mode ?? 'readonly';
    const prefs = loadPrefs(this.dataDir);
    const effectiveModel = input.model?.trim() || prefs.defaultModel?.trim() || undefined;
    const taskId = `buddy_${crypto.randomBytes(6).toString('hex')}`;
    const timeoutSeconds = clamp(
      input.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS,
      10,
      MAX_TIMEOUT_SECONDS,
    );
    const waitSeconds = clamp(input.waitSeconds ?? 0, 0, MAX_WAIT_SECONDS);

    const cliArgs = buildCodebuddyArgs({
      mode,
      sessionId: input.sessionId,
      model: effectiveModel,
      fallbackModel: input.fallbackModel,
      effort: input.effort,
      maxTurns: input.maxTurns,
      addDirs: input.addDirs,
      appendSystemPrompt: input.appendSystemPrompt,
      noSessionPersistence: input.noSessionPersistence,
    });
    assertArgsSafeForExecutable(executable, cliArgs);

    const task: ManagedTask = {
      id: taskId,
      status: 'running',
      mode,
      cwd: input.cwd,
      promptPreview: normalizePreview(input.prompt),
      requestedModel: effectiveModel,
      requestedSessionId: input.sessionId,
      createdAtMs: Date.now(),
      exitCode: null,
      signal: null,
      stderrTail: '',
      parser: new CodebuddyStreamParser(),
      waiters: new Set(),
    };
    this.tasks.set(taskId, task);

    const child = spawn(executable.command, [...executable.prefixArgs, ...cliArgs], {
      cwd: input.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      env: buildSafeChildEnv(),
    });
    task.child = child;
    this.persistTask(task);

    child.stdin.on('error', () => {
      // Prevent unhandled EPIPE if child exits before consuming stdin.
    });
    child.stdin.write(input.prompt, 'utf8');
    child.stdin.end();

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      task.parser.feed(chunk);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      task.stderrTail = appendRingBuffer(task.stderrTail, chunk, MAX_STDERR_CHARS);
    });

    task.persistTimer = setInterval(() => {
      if (task.status !== 'running') return;
      if (consumeCancelFlag(task.id, this.dataDir)) {
        this.cancelTask(task.id);
        return;
      }
      this.persistTask(task);
    }, PERSIST_POLL_INTERVAL_MS);
    task.persistTimer.unref();

    task.timeoutTimer = setTimeout(() => {
      if (task.status !== 'running') return;
      task.status = 'timed_out';
      task.error = `Task exceeded timeout of ${timeoutSeconds}s`;
      this.persistTask(task);
      this.terminateProcessTree(task);
    }, timeoutSeconds * 1000);
    task.timeoutTimer.unref();

    child.once('error', (err) => {
      this.clearTaskTimers(task);
      task.finishedAtMs = Date.now();
      if (task.status === 'running') {
        task.status = 'failed';
        task.error = `Failed to spawn codebuddy CLI: ${err.message}`;
      }
      this.persistTask(task);
      this.notifyWaiters(task);
    });

    child.once('close', (code, signal) => {
      this.clearTaskTimers(task);
      task.parser.flush();
      task.exitCode = code;
      task.signal = signal;
      task.finishedAtMs = Date.now();

      const snap = task.parser.getSnapshot();
      if (task.status === 'running') {
        if (code === 0 && !snap.finalResult?.isError) {
          task.status = 'completed';
        } else {
          task.status = 'failed';
          task.error =
            snap.finalResult?.resultText ||
            task.stderrTail.trim() ||
            snap.nonJsonStdout.trim() ||
            `codebuddy exited with code ${code}${signal ? ` (${signal})` : ''}`;
        }
      }

      this.persistTask(task);
      this.notifyWaiters(task);
    });

    if (waitSeconds > 0) {
      await this.waitForTask(taskId, waitSeconds * 1000);
    }

    return this.buildTaskView(task);
  }

  async getTaskStatus(taskId: string, waitSeconds = 10): Promise<TaskView> {
    const task = this.tasks.get(taskId);
    if (!task) {
      const persisted = reconcileStaleRunningTasks(this.dataDir).find((t) => t.task_id === taskId);
      if (persisted) {
        return persistedToTaskView(persisted);
      }
      throw new Error(`未找到任务: ${taskId}`);
    }

    const boundedWait = clamp(waitSeconds, 0, MAX_WAIT_SECONDS);
    if (task.status === 'running' && boundedWait > 0) {
      await this.waitForTask(taskId, boundedWait * 1000);
    }

    return this.buildTaskView(task);
  }

  cancelTask(taskId: string): TaskView {
    const task = this.tasks.get(taskId);
    if (!task) {
      const persisted = reconcileStaleRunningTasks(this.dataDir).find((t) => t.task_id === taskId);
      if (!persisted) {
        throw new Error(`未找到任务: ${taskId}`);
      }
      if (persisted.status === 'running') {
        killPidTree(persisted.pid);
        const nowIso = new Date().toISOString();
        const cancelledRecord: PersistedTaskRecord = {
          ...persisted,
          status: 'cancelled',
          updated_at: nowIso,
          finished_at: nowIso,
          error: 'Task cancelled by caller',
        };
        upsertTaskRecord(cancelledRecord, this.dataDir);
        return persistedToTaskView(cancelledRecord);
      }
      return persistedToTaskView(persisted);
    }

    if (task.status === 'running') {
      task.status = 'cancelled';
      task.error = 'Task cancelled by caller';
      task.finishedAtMs = Date.now();
      if (task.timeoutTimer) clearTimeout(task.timeoutTimer);
      if (task.persistTimer) clearInterval(task.persistTimer);
      this.persistTask(task);
      this.terminateProcessTree(task);
    }

    return this.buildTaskView(task);
  }

  listTasks(filterStatus: TaskStatus | 'all' = 'all', limit = 20): TaskSummary[] {
    const maxItems = clamp(limit, 1, MAX_HISTORY);
    const merged = new Map<string, TaskSummary & { createdAtMs: number }>();

    for (const record of reconcileStaleRunningTasks(this.dataDir)) {
      merged.set(record.task_id, {
        task_id: record.task_id,
        status: record.status,
        mode: record.mode,
        cwd: record.cwd,
        ...(record.session_id ? { session_id: record.session_id } : {}),
        ...(record.model ? { model: record.model } : {}),
        elapsed_ms: record.elapsed_ms,
        credits: record.credits,
        prompt_preview: record.prompt_preview,
        createdAtMs: Date.parse(record.created_at) || 0,
      });
    }

    for (const task of this.tasks.values()) {
      const snap = task.parser.getSnapshot();
      merged.set(task.id, {
        task_id: task.id,
        status: task.status,
        mode: task.mode,
        cwd: task.cwd,
        session_id: snap.sessionId ?? task.requestedSessionId,
        model: snap.model ?? task.requestedModel,
        elapsed_ms: (task.finishedAtMs ?? Date.now()) - task.createdAtMs,
        credits: snap.credits,
        prompt_preview: task.promptPreview,
        createdAtMs: task.createdAtMs,
      });
    }

    const items = [...merged.values()].sort((a, b) => b.createdAtMs - a.createdAtMs);
    const filtered =
      filterStatus === 'all' ? items : items.filter((task) => task.status === filterStatus);

    return filtered.slice(0, maxItems).map(({ createdAtMs: _ts, ...summary }) => summary);
  }

  shutdownAll(): void {
    for (const task of this.tasks.values()) {
      this.clearTaskTimers(task);
      if (task.status === 'running') {
        task.status = 'cancelled';
        task.finishedAtMs = Date.now();
        task.error = 'MCP server shutting down';
        this.persistTask(task);
      }
      if (task.child) {
        try {
          task.child.kill('SIGTERM');
        } catch {
          // Ignore errors during shutdown.
        }
        forceKillProcessTree(task.child);
      }
      this.notifyWaiters(task);
    }
  }

  private clearTaskTimers(task: ManagedTask): void {
    if (task.timeoutTimer) {
      clearTimeout(task.timeoutTimer);
      task.timeoutTimer = undefined;
    }
    if (task.killFallbackTimer) {
      clearTimeout(task.killFallbackTimer);
      task.killFallbackTimer = undefined;
    }
    if (task.persistTimer) {
      clearInterval(task.persistTimer);
      task.persistTimer = undefined;
    }
  }

  private evictIfNeeded(): void {
    if (this.tasks.size < MAX_HISTORY) return;
    for (const [id, task] of this.tasks.entries()) {
      if (task.status !== 'running') {
        this.tasks.delete(id);
        if (this.tasks.size < MAX_HISTORY) break;
      }
    }
  }

  private terminateProcessTree(task: ManagedTask): void {
    const child = task.child;
    if (!child) return;

    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore if already exited.
    }

    if (task.killFallbackTimer) clearTimeout(task.killFallbackTimer);
    task.killFallbackTimer = setTimeout(() => {
      forceKillProcessTree(child);
    }, 1500);
    task.killFallbackTimer.unref();
  }

  private waitForTask(taskId: string, waitMs: number): Promise<void> {
    const task = this.tasks.get(taskId);
    if (!task || task.status !== 'running' || waitMs <= 0) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const done = () => {
        if (timer) clearTimeout(timer);
        task.waiters.delete(done);
        resolve();
      };
      timer = setTimeout(done, waitMs);
      timer.unref();
      task.waiters.add(done);
    });
  }

  private notifyWaiters(task: ManagedTask): void {
    for (const done of [...task.waiters]) {
      done();
    }
  }

  private getTerminalBoundedResult(task: ManagedTask, rawResult: string): BoundedResultOutput {
    if (task.cachedBoundedResult && task.cachedBoundedResult.fullLength === rawResult.length) {
      return task.cachedBoundedResult;
    }
    const bounded = boundResultText(rawResult, task.id);
    task.cachedBoundedResult = bounded;
    return bounded;
  }

  private persistTask(task: ManagedTask): void {
    try {
      upsertTaskRecord(this.toPersistedRecord(task), this.dataDir);
    } catch {
      // Persistence failure should not crash active MCP task execution.
    }
  }

  private toPersistedRecord(task: ManagedTask): PersistedTaskRecord {
    const snap = task.parser.getSnapshot();
    const isRunning = task.status === 'running';
    const isFailure = !isRunning && task.status !== 'completed';
    const rawResult = snap.finalResult?.resultText || snap.latestAssistantText || '';
    const bounded = !isRunning ? this.getTerminalBoundedResult(task, rawResult) : undefined;
    const nowIso = new Date().toISOString();

    return {
      task_id: task.id,
      status: task.status,
      mode: task.mode,
      cwd: task.cwd,
      session_id: snap.sessionId ?? task.requestedSessionId,
      model: snap.model ?? task.requestedModel,
      ...(task.requestedModel ? { requested_model: task.requestedModel } : {}),
      prompt_preview: task.promptPreview,
      created_at: new Date(task.createdAtMs).toISOString(),
      updated_at: nowIso,
      ...(task.finishedAtMs ? { finished_at: new Date(task.finishedAtMs).toISOString() } : {}),
      elapsed_ms: (task.finishedAtMs ?? Date.now()) - task.createdAtMs,
      ...(task.child?.pid ? { pid: task.child.pid } : {}),
      ...(snap.finalResult?.numTurns !== undefined ? { num_turns: snap.finalResult.numTurns } : {}),
      ...(snap.credits !== undefined ? { credits: snap.credits } : {}),
      ...(snap.creditStatus ? { credit_status: snap.creditStatus } : {}),
      ...(snap.usage ? { usage: snap.usage as TaskUsage } : {}),
      recent_activities: snap.recentActivities,
      ...(isRunning && snap.latestAssistantText
        ? { latest_text_preview: normalizePreview(snap.latestAssistantText, 400) }
        : {}),
      ...(!isRunning && bounded ? { result: bounded.text } : {}),
      ...(!isRunning && bounded?.spillPath ? { spill_path: bounded.spillPath } : {}),
      ...(snap.finalResult?.permissionDenials?.length
        ? { permission_denials: snap.finalResult.permissionDenials }
        : {}),
      ...(task.exitCode !== null ? { exit_code: task.exitCode } : {}),
      ...(task.error ? { error: task.error } : {}),
      ...(isFailure && task.stderrTail.trim() ? { stderr_tail: task.stderrTail.trim() } : {}),
    };
  }

  private buildTaskView(task: ManagedTask): TaskView {
    const snap = task.parser.getSnapshot();
    const isRunning = task.status === 'running';
    const isFailure = task.status !== 'running' && task.status !== 'completed';
    const rawResult = snap.finalResult?.resultText || snap.latestAssistantText || '';
    const bounded = !isRunning ? this.getTerminalBoundedResult(task, rawResult) : undefined;

    return {
      task_id: task.id,
      status: task.status,
      mode: task.mode,
      cwd: task.cwd,
      session_id: snap.sessionId ?? task.requestedSessionId,
      model: snap.model ?? task.requestedModel,
      elapsed_ms: (task.finishedAtMs ?? Date.now()) - task.createdAtMs,
      num_turns: snap.finalResult?.numTurns,
      credits: snap.credits,
      usage: snap.usage,
      recent_activities: snap.recentActivities,
      ...(isRunning && snap.latestAssistantText
        ? { latest_text_preview: normalizePreview(snap.latestAssistantText, 400) }
        : {}),
      ...(!isRunning && bounded ? { result: bounded.text } : {}),
      ...(!isRunning && bounded?.spillPath ? { spill_path: bounded.spillPath } : {}),
      ...(snap.finalResult?.permissionDenials?.length
        ? { permission_denials: snap.finalResult.permissionDenials }
        : {}),
      ...(task.exitCode !== null ? { exit_code: task.exitCode } : {}),
      ...(task.error ? { error: task.error } : {}),
      ...(isFailure && task.stderrTail.trim() ? { stderr_tail: task.stderrTail.trim() } : {}),
    };
  }
}
