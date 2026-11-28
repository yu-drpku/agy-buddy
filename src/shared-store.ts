import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ActivityEntry } from './stream-parser.js';

export type PersistedTaskStatus =
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  | 'interrupted';

export interface TaskUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  [key: string]: unknown;
}

export interface PersistedTaskRecord {
  task_id: string;
  status: PersistedTaskStatus;
  mode: 'readonly' | 'write';
  cwd: string;
  session_id?: string;
  model?: string;
  requested_model?: string;
  prompt_preview: string;
  created_at: string;
  updated_at: string;
  finished_at?: string;
  elapsed_ms: number;
  pid?: number;
  num_turns?: number;
  credits?: number | null;
  credit_status?: string;
  usage?: TaskUsage;
  recent_activities: ActivityEntry[];
  latest_text_preview?: string;
  result?: string;
  permission_denials?: unknown[];
  exit_code?: number | null;
  error?: string;
  stderr_tail?: string;
}

export interface PinnedProject {
  path: string;
  label?: string;
  defaultMode?: 'readonly' | 'write';
  pinnedAt: string;
}

export interface PluginPrefs {
  defaultModel?: string;
  modelNotes: Record<string, string>;
  pinnedProjects: PinnedProject[];
  updatedAt?: string;
}

export interface ModelUsageStat {
  model: string;
  taskCount: number;
  completedCount: number;
  failedCount: number;
  totalCredits: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  avgDurationMs: number;
  lastUsedAt: string;
}

export interface ModelUsageSummary {
  totalTasks: number;
  runningTasks: number;
  completedTasks: number;
  failedTasks: number;
  totalCredits: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  byModel: ModelUsageStat[];
}

const MAX_PERSISTED_TASKS = 100;

export function resolvePluginDataDir(): string {
  const fromEnv = process.env.PLUGIN_DATA?.trim();
  if (fromEnv) return fromEnv;
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-buddy');
}

function getTasksFilePath(dataDir: string): string {
  return path.join(dataDir, 'tasks.json');
}

function getPrefsFilePath(dataDir: string): string {
  return path.join(dataDir, 'prefs.json');
}

function getCancelFlagPath(taskId: string, dataDir: string): string {
  const safeId = taskId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(dataDir, 'cancel-flags', `${safeId}.flag`);
}

export function writeJsonAtomic(filePath: string, data: unknown, mode?: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  const content = `${JSON.stringify(data, null, 2)}\n`;
  fs.writeFileSync(tmpPath, content, {
    encoding: 'utf8',
    ...(mode !== undefined ? { mode } : {}),
  });
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs.copyFileSync(tmpPath, filePath);
    } finally {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore temp cleanup failure.
      }
    }
  }
}

export function isPidAlive(pid: number | undefined): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    return code === 'EPERM';
  }
}

export function killPidTree(pid: number | undefined): void {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {
        // Ignore if process already exited.
      });
    } catch {
      // Ignore spawn failure.
    }
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Ignore if already exited.
  }
}

export function loadTasks(dataDir = resolvePluginDataDir()): PersistedTaskRecord[] {
  const filePath = getTasksFilePath(dataDir);
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PersistedTaskRecord =>
        Boolean(item && typeof item === 'object' && typeof item.task_id === 'string'),
    );
  } catch {
    return [];
  }
}

function saveTasks(tasks: PersistedTaskRecord[], dataDir: string): void {
  const sorted = [...tasks].sort((a, b) =>
    String(b.created_at || '').localeCompare(String(a.created_at || '')),
  );
  let trimmed = sorted;
  if (sorted.length > MAX_PERSISTED_TASKS) {
    const running = sorted.filter((t) => t.status === 'running');
    const finished = sorted
      .filter((t) => t.status !== 'running')
      .slice(0, Math.max(0, MAX_PERSISTED_TASKS - running.length));
    trimmed = [...running, ...finished].sort((a, b) =>
      String(b.created_at || '').localeCompare(String(a.created_at || '')),
    );
  }
  writeJsonAtomic(getTasksFilePath(dataDir), trimmed);
}

export function upsertTaskRecord(
  record: PersistedTaskRecord,
  dataDir = resolvePluginDataDir(),
): PersistedTaskRecord[] {
  const existing = loadTasks(dataDir);
  const filtered = existing.filter((item) => item.task_id !== record.task_id);
  filtered.unshift(record);
  saveTasks(filtered, dataDir);
  return filtered;
}

export function reconcileStaleRunningTasks(
  dataDir = resolvePluginDataDir(),
): PersistedTaskRecord[] {
  const tasks = loadTasks(dataDir);
  let changed = false;
  const nowIso = new Date().toISOString();

  const updated = tasks.map((task) => {
    if (task.status !== 'running') return task;
    if (typeof task.pid === 'number' && !isPidAlive(task.pid)) {
      changed = true;
      return {
        ...task,
        status: 'interrupted' as const,
        updated_at: nowIso,
        finished_at: nowIso,
        error: 'Process is no longer running (reconciled)',
      };
    }
    return task;
  });

  if (changed) {
    saveTasks(updated, dataDir);
  }
  return updated;
}

export function clearFinishedTasks(dataDir = resolvePluginDataDir()): PersistedTaskRecord[] {
  const tasks = reconcileStaleRunningTasks(dataDir);
  const remaining = tasks.filter((task) => task.status === 'running');
  if (remaining.length !== tasks.length) {
    saveTasks(remaining, dataDir);
  }
  return remaining;
}

export function writeCancelFlag(taskId: string, dataDir = resolvePluginDataDir()): void {
  const flagPath = getCancelFlagPath(taskId, dataDir);
  fs.mkdirSync(path.dirname(flagPath), { recursive: true });
  fs.writeFileSync(flagPath, `${new Date().toISOString()}\n`, 'utf8');
}

export function consumeCancelFlag(taskId: string, dataDir = resolvePluginDataDir()): boolean {
  const flagPath = getCancelFlagPath(taskId, dataDir);
  if (!fs.existsSync(flagPath)) return false;
  try {
    fs.unlinkSync(flagPath);
  } catch {
    // Ignore unlink race.
  }
  return true;
}

export function loadPrefs(dataDir = resolvePluginDataDir()): PluginPrefs {
  const filePath = getPrefsFilePath(dataDir);
  const fallback: PluginPrefs = {
    modelNotes: {},
    pinnedProjects: [],
  };
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object') return fallback;
    const obj = raw as Record<string, unknown>;
    const defaultModel =
      typeof obj.defaultModel === 'string' && obj.defaultModel.trim()
        ? obj.defaultModel.trim()
        : undefined;
    const modelNotes: Record<string, string> = {};
    if (obj.modelNotes && typeof obj.modelNotes === 'object' && !Array.isArray(obj.modelNotes)) {
      for (const [k, v] of Object.entries(obj.modelNotes as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) {
          modelNotes[k] = v.trim();
        }
      }
    }
    const pinnedProjects: PinnedProject[] = Array.isArray(obj.pinnedProjects)
      ? obj.pinnedProjects
          .filter(
            (p): p is PinnedProject =>
              Boolean(p && typeof p === 'object' && typeof (p as PinnedProject).path === 'string'),
          )
          .map((p) => ({
            path: p.path.trim(),
            ...(typeof p.label === 'string' && p.label.trim() ? { label: p.label.trim() } : {}),
            ...(p.defaultMode === 'readonly' || p.defaultMode === 'write'
              ? { defaultMode: p.defaultMode }
              : {}),
            pinnedAt: typeof p.pinnedAt === 'string' ? p.pinnedAt : new Date().toISOString(),
          }))
      : [];
    return {
      ...(defaultModel ? { defaultModel } : {}),
      modelNotes,
      pinnedProjects,
      ...(typeof obj.updatedAt === 'string' ? { updatedAt: obj.updatedAt } : {}),
    };
  } catch {
    return fallback;
  }
}

export function savePrefs(
  patch: Partial<PluginPrefs>,
  dataDir = resolvePluginDataDir(),
): PluginPrefs {
  const current = loadPrefs(dataDir);
  const next: PluginPrefs = {
    modelNotes:
      patch.modelNotes !== undefined ? { ...patch.modelNotes } : { ...current.modelNotes },
    pinnedProjects:
      patch.pinnedProjects !== undefined ? [...patch.pinnedProjects] : [...current.pinnedProjects],
    updatedAt: new Date().toISOString(),
  };

  if (patch.defaultModel !== undefined) {
    const trimmed = patch.defaultModel.trim();
    if (trimmed) next.defaultModel = trimmed;
  } else if (current.defaultModel) {
    next.defaultModel = current.defaultModel;
  }

  writeJsonAtomic(getPrefsFilePath(dataDir), next);
  return next;
}

function asNumber(val: unknown): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

export function computeModelUsageStats(tasks: PersistedTaskRecord[]): ModelUsageSummary {
  const byModelMap = new Map<
    string,
    {
      taskCount: number;
      completedCount: number;
      failedCount: number;
      totalCredits: number;
      totalInputTokens: number;
      totalOutputTokens: number;
      totalCacheReadTokens: number;
      totalDurationMs: number;
      lastUsedAt: string;
    }
  >();

  let runningTasks = 0;
  let completedTasks = 0;
  let failedTasks = 0;
  let totalCredits = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCacheReadTokens = 0;

  for (const task of tasks) {
    if (task.status === 'running') runningTasks += 1;
    else if (task.status === 'completed') completedTasks += 1;
    else failedTasks += 1;

    const credits = asNumber(task.credits);
    const inputTokens = asNumber(task.usage?.input_tokens);
    const outputTokens = asNumber(task.usage?.output_tokens);
    const cacheReadTokens = asNumber(task.usage?.cache_read_input_tokens);

    totalCredits += credits;
    totalInputTokens += inputTokens;
    totalOutputTokens += outputTokens;
    totalCacheReadTokens += cacheReadTokens;

    const modelKey = task.model || task.requested_model || '(account-default)';
    const cur = byModelMap.get(modelKey) ?? {
      taskCount: 0,
      completedCount: 0,
      failedCount: 0,
      totalCredits: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalDurationMs: 0,
      lastUsedAt: task.created_at || '',
    };

    cur.taskCount += 1;
    if (task.status === 'completed') cur.completedCount += 1;
    else if (task.status !== 'running') cur.failedCount += 1;
    cur.totalCredits += credits;
    cur.totalInputTokens += inputTokens;
    cur.totalOutputTokens += outputTokens;
    cur.totalCacheReadTokens += cacheReadTokens;
    cur.totalDurationMs += asNumber(task.elapsed_ms);
    if ((task.created_at || '') > cur.lastUsedAt) {
      cur.lastUsedAt = task.created_at || '';
    }
    byModelMap.set(modelKey, cur);
  }

  const byModel: ModelUsageStat[] = [...byModelMap.entries()]
    .map(([model, agg]) => ({
      model,
      taskCount: agg.taskCount,
      completedCount: agg.completedCount,
      failedCount: agg.failedCount,
      totalCredits: Number(agg.totalCredits.toFixed(4)),
      totalInputTokens: agg.totalInputTokens,
      totalOutputTokens: agg.totalOutputTokens,
      totalCacheReadTokens: agg.totalCacheReadTokens,
      avgDurationMs: agg.taskCount > 0 ? Math.round(agg.totalDurationMs / agg.taskCount) : 0,
      lastUsedAt: agg.lastUsedAt,
    }))
    .sort((a, b) => b.totalCredits - a.totalCredits || b.taskCount - a.taskCount);

  return {
    totalTasks: tasks.length,
    runningTasks,
    completedTasks,
    failedTasks,
    totalCredits: Number(totalCredits.toFixed(4)),
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadTokens,
    byModel,
  };
}
