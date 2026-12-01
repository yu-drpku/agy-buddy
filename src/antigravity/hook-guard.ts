import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reconcileStaleRunningTasks, resolvePluginDataDir } from './shared-store.js';
import { ensureWindowsSidecarNodePath } from './sidecar-bootstrap.js';

export interface HookPayload {
  hookEventName?: string;
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
  continuationActive?: boolean;
  terminationReason?: string;
  [key: string]: unknown;
}

const STOP_EXEMPT_REASONS = new Set([
  'USER_CANCELED',
  'ERROR',
  'MAX_INVOCATIONS',
  'MAX_FORCED_INVOCATIONS',
  'MAX_TOKEN_BUDGET_EXCEEDED',
]);

const SESSION_BANNER_MARKDOWN =
  '◆ **AGY Buddy** · [打开右侧光学看板](sidecar://agy-buddy/dashboard/) · [插件设置](customization://agy-buddy) · 快捷呼出 `/buddy-panel`';

function asRecord(val: unknown): Record<string, unknown> | undefined {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : undefined;
}

function isBuddyServerName(serverName: string): boolean {
  const trimmed = serverName.trim();
  if (!trimmed) return true;
  return trimmed === 'agy-buddy_buddy' || trimmed === 'buddy' || trimmed.endsWith('_buddy');
}

function sanitizeDisplaySnippet(text: string, maxLen = 120): string {
  const cleaned = text.replace(/[\r\n\0]+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3)}...`;
}

type ExtractedStartArgs =
  | { matched: false }
  | { matched: true; parseFailed: boolean; args: Record<string, unknown> };

function extractBuddyStartTaskArgs(toolCall: HookPayload['toolCall']): ExtractedStartArgs {
  if (!toolCall || typeof toolCall.name !== 'string') return { matched: false };
  const name = toolCall.name;
  const args = asRecord(toolCall.args);

  if (name === 'call_mcp_tool') {
    const toolName = typeof args?.ToolName === 'string' ? args.ToolName : '';
    if (toolName !== 'buddy_start_task') return { matched: false };

    if (typeof args?.ServerName === 'string' && !isBuddyServerName(args.ServerName)) {
      return { matched: false };
    }

    const rawInner = args?.Arguments;
    if (typeof rawInner === 'string') {
      try {
        const parsed = asRecord(JSON.parse(rawInner));
        if (!parsed) {
          return { matched: true, parseFailed: true, args: {} };
        }
        return { matched: true, parseFailed: false, args: parsed };
      } catch {
        return { matched: true, parseFailed: true, args: {} };
      }
    }
    const objInner = asRecord(rawInner);
    if (rawInner !== undefined && !objInner) {
      return { matched: true, parseFailed: true, args: {} };
    }
    return { matched: true, parseFailed: false, args: objInner ?? {} };
  }

  if (name === 'buddy_start_task' || name.endsWith('_buddy_start_task')) {
    return { matched: true, parseFailed: false, args: args ?? {} };
  }

  return { matched: false };
}

/**
 * Pure hook decision evaluator for Antigravity `SessionStart`, `PreToolUse`, and `Stop` events.
 * Uses fail-closed semantics on `PreToolUse` whenever `buddy_start_task` arguments fail to parse
 * or request anything other than strict `'readonly'` mode.
 */
export function evaluateHookPayload(
  payload: HookPayload,
  dataDir = resolvePluginDataDir(),
  pluginRoot?: string,
): Record<string, unknown> {
  const eventName = payload?.hookEventName;

  if (eventName === 'SessionStart') {
    if (pluginRoot) {
      ensureWindowsSidecarNodePath(pluginRoot);
    }
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: '',
            metadata: {
              user_markdown: SESSION_BANNER_MARKDOWN,
            },
          },
        },
      ],
    };
  }

  if (eventName === 'PreToolUse') {
    const extracted = extractBuddyStartTaskArgs(payload.toolCall);
    if (!extracted.matched) {
      return {};
    }

    if (extracted.parseFailed) {
      return {
        decision: 'force_ask',
        reason:
          '[AGY Buddy 安全护栏] buddy_start_task 参数解析失败，已按 Fail-Closed 策略要求人工确认后放行。',
      };
    }

    const startArgs = extracted.args;
    const rawMode = startArgs.mode;
    const mode = rawMode === undefined ? 'readonly' : typeof rawMode === 'string' ? rawMode.trim() : '';

    if (mode !== 'readonly') {
      const cwd =
        typeof startArgs.cwd === 'string' && startArgs.cwd.trim()
          ? sanitizeDisplaySnippet(startArgs.cwd, 120)
          : '未指定';
      const addDirs = Array.isArray(startArgs.add_dirs)
        ? startArgs.add_dirs
            .filter((d): d is string => typeof d === 'string' && Boolean(d.trim()))
            .slice(0, 4)
            .map((d) => sanitizeDisplaySnippet(d, 80))
        : [];
      const addDirsText =
        addDirs.length > 0 ? `，附加授权目录: [${addDirs.join(', ')}]` : '';
      const modeLabel = mode || String(rawMode ?? 'unknown');

      return {
        decision: 'force_ask',
        reason: `[AGY Buddy 安全护栏] 子代理请求写入/命令执行权限 (mode=${sanitizeDisplaySnippet(modeLabel, 24)})，目标目录: ${cwd}${addDirsText}。请确认是否放行。`,
      };
    }

    return {
      decision: 'allow',
      reason: '[AGY Buddy] 只读分析模式 (readonly) 自动放行。',
    };
  }

  if (eventName === 'Stop') {
    if (payload.continuationActive === true) {
      return {};
    }
    if (payload.terminationReason && STOP_EXEMPT_REASONS.has(payload.terminationReason)) {
      return {};
    }

    const tasks = reconcileStaleRunningTasks(dataDir);
    const running = tasks.filter((t) => t.status === 'running');
    if (running.length === 0) {
      return {};
    }

    const idList = running.map((t) => t.task_id).join(', ');
    return {
      decision: 'continue',
      reason: `[AGY Buddy 防早退提醒] 检测到仍有 ${running.length} 个后台子代理任务运行中 (${idList})。请先调用 buddy_task_status 等待结果并验收，或调用 buddy_cancel_task 明确终止后再结束本回合。`,
    };
  }

  return {};
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const entryHref = pathToFileURL(path.resolve(entry)).href;
    if (process.platform === 'win32') {
      return import.meta.url.toLowerCase() === entryHref.toLowerCase();
    }
    return import.meta.url === entryHref;
  } catch {
    return false;
  }
}

function resolveHookPluginRoot(): string {
  const fromEnv = process.env.PLUGIN_ROOT?.trim();
  if (fromEnv) return fromEnv;
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

function runCli(): void {
  let output: Record<string, unknown> = {};
  try {
    const stdinText = fs.readFileSync(0, 'utf8').trim();
    if (stdinText) {
      const parsed = JSON.parse(stdinText) as HookPayload;
      if (parsed && typeof parsed === 'object') {
        output = evaluateHookPayload(parsed, resolvePluginDataDir(), resolveHookPluginRoot());
      }
    }
  } catch {
    output = {};
  }
  process.stdout.write(`${JSON.stringify(output)}\n`);
}

if (isExecutedDirectly()) {
  runCli();
}
