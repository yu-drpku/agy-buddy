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

function extractBuddyStartTaskArgs(
  toolCall: HookPayload['toolCall'],
): Record<string, unknown> | null {
  if (!toolCall || typeof toolCall.name !== 'string') return null;
  const name = toolCall.name;
  const args = asRecord(toolCall.args);

  if (name === 'call_mcp_tool') {
    const toolName = typeof args?.ToolName === 'string' ? args.ToolName : '';
    if (toolName !== 'buddy_start_task') return null;
    const rawInner = args?.Arguments;
    if (typeof rawInner === 'string') {
      try {
        return asRecord(JSON.parse(rawInner)) ?? {};
      } catch {
        return {};
      }
    }
    return asRecord(rawInner) ?? {};
  }

  if (name === 'buddy_start_task' || name.endsWith('_buddy_start_task')) {
    return args ?? {};
  }

  return null;
}

/**
 * Pure hook decision evaluator for Antigravity `SessionStart`, `PreToolUse`, and `Stop` events.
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
    const startArgs = extractBuddyStartTaskArgs(payload.toolCall);
    if (!startArgs) {
      return {};
    }

    const mode = typeof startArgs.mode === 'string' ? startArgs.mode.trim() : 'readonly';
    if (mode === 'write') {
      const cwd =
        typeof startArgs.cwd === 'string' && startArgs.cwd.trim() ? startArgs.cwd.trim() : '未指定';
      return {
        decision: 'force_ask',
        reason: `[AGY Buddy 安全护栏] 子代理请求写入/命令执行权限 (mode=write)，目标目录: ${cwd}。请确认是否放行。`,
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
