import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { checkCodebuddyHealth } from '../core/codebuddy-cli.js';
import { readDynamicModelCatalog } from '../core/local-catalog.js';
import {
  computeModelUsageStats,
  loadPrefs,
  reconcileStaleRunningTasks,
  resolvePluginDataDir,
} from './shared-store.js';
import { ensureWindowsSidecarNodePath } from './sidecar-bootstrap.js';
import { TaskManager } from './task-manager.js';

function resolvePluginRoot(): string {
  const fromEnv = process.env.PLUGIN_ROOT?.trim();
  if (fromEnv) return fromEnv;
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

const dataDir = resolvePluginDataDir();
const taskManager = new TaskManager(dataDir);

function jsonResult(payload: unknown, isError = false) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
    ...(isError ? { isError: true } : {}),
  };
}

function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return jsonResult({ error: message }, true);
}

const server = new McpServer({
  name: 'agy-buddy',
  version: '0.4.3',
});

server.registerTool(
  'buddy_health_check',
  {
    title: 'AGY Buddy 环境自检',
    description:
      '检查本机 codebuddy CLI 是否已安装、是否检测到登录态以及支持的模型列表与实时倍率摘要；可选运行零积分实时连通探测（probe_auth）。',
    inputSchema: {
      probe_auth: z
        .boolean()
        .optional()
        .describe('是否使用免费模型 hy4flash-free 执行一次真实连通与鉴权探测（默认 false）。'),
    },
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async ({ probe_auth }) => {
    try {
      const prefs = loadPrefs(dataDir);
      const health = await checkCodebuddyHealth({
        probeAuth: Boolean(probe_auth),
        defaultModel: prefs.defaultModel,
        dashboardUri: 'sidecar://agy-buddy/dashboard/',
      });
      return jsonResult(health, !health.ready);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.registerTool(
  'buddy_model_catalog',
  {
    title: 'AGY Buddy 模型目录与实时积分倍率',
    description:
      '读取本机动态同步的 CodeBuddy / WorkBuddy 官方模型目录、实时积分倍率、限时免费活动、当前用户默认模型以及按模型的累计实测消耗统计。',
    inputSchema: {
      include_usage_stats: z
        .boolean()
        .optional()
        .describe('是否附带按模型统计的累计实测积分与 Token 消耗（默认 true）。'),
    },
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async ({ include_usage_stats }) => {
    try {
      const prefs = loadPrefs(dataDir);
      const health = await checkCodebuddyHealth({
        probeAuth: false,
        defaultModel: prefs.defaultModel,
        dashboardUri: 'sidecar://agy-buddy/dashboard/',
      });
      const catalog = readDynamicModelCatalog(health.availableModels);
      const includeStats = include_usage_stats ?? true;
      const usageStats = includeStats
        ? computeModelUsageStats(reconcileStaleRunningTasks(dataDir))
        : undefined;

      return jsonResult({
        dashboardUri: 'sidecar://agy-buddy/dashboard/',
        source: catalog.source,
        syncedAt: catalog.syncedAt,
        defaultModel: prefs.defaultModel ?? null,
        modelNotes: prefs.modelNotes,
        activePromotions: catalog.activePromotions,
        models: catalog.models,
        ...(usageStats ? { usageStats } : {}),
      });
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.registerTool(
  'buddy_start_task',
  {
    title: '派发 AGY Buddy 子代理任务',
    description:
      '异步启动一个本地 codebuddy 子代理任务。默认只读（readonly），仅在明确需要改文件或运行命令时才设为 write。支持传入 session_id 续接多轮上下文，并通过 wait_seconds 短等待后返回 task_id 供 buddy_task_status 轮询。',
    inputSchema: {
      prompt: z.string().min(1).describe('派发给 AGY Buddy 子代理的任务指令与验收要求。'),
      cwd: z.string().min(1).describe('子代理运行的工作目录绝对路径。'),
      mode: z
        .enum(['readonly', 'write'])
        .optional()
        .describe('权限模式：readonly（默认，仅只读检索与分析）或 write（允许修改文件与执行命令）。'),
      session_id: z
        .string()
        .optional()
        .describe('可选，传入上一轮返回的 session_id 以继续同一会话上下文并节省积分。'),
      model: z
        .string()
        .optional()
        .describe('可选，指定模型 ID（如 hy4flash-free、glm-5.4、deepseek-v4-pro），不传则用默认模型配置或账号默认。'),
      fallback_model: z.string().optional().describe('可选，默认模型过载时的回退模型 ID。'),
      effort: z
        .enum(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
        .optional()
        .describe('可选，推理深度级别。'),
      max_turns: z.number().int().min(1).max(100).optional().describe('可选，限制最大代理轮数。'),
      add_dirs: z.array(z.string().min(1)).optional().describe('可选，额外允许访问的目录列表。'),
      append_system_prompt: z.string().optional().describe('可选，追加到子代理系统提示词的补充约束。'),
      timeout_seconds: z
        .number()
        .int()
        .min(10)
        .max(1800)
        .optional()
        .describe('可选，任务超时时间（秒），默认 600，最大 1800。'),
      wait_seconds: z
        .number()
        .min(0)
        .max(25)
        .optional()
        .describe('可选，启动后最多等待多少秒再返回当前状态（0-25 秒，建议 10 秒）。'),
    },
    annotations: {
      destructiveHint: true,
      openWorldHint: true,
    },
  },
  async (args) => {
    try {
      const view = await taskManager.startTask({
        prompt: args.prompt,
        cwd: args.cwd,
        mode: args.mode,
        sessionId: args.session_id,
        model: args.model,
        fallbackModel: args.fallback_model,
        effort: args.effort,
        maxTurns: args.max_turns,
        addDirs: args.add_dirs,
        appendSystemPrompt: args.append_system_prompt,
        timeoutSeconds: args.timeout_seconds,
        waitSeconds: args.wait_seconds,
      });
      return jsonResult(view, view.status === 'failed' || view.status === 'timed_out');
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.registerTool(
  'buddy_task_status',
  {
    title: '查询或轮询 AGY Buddy 任务状态',
    description:
      '查询已派发任务的最新进度、工具活动、积分消耗与最终结果；当任务仍在运行且 wait_seconds > 0 时会阻塞等待直到完成或达到等待上限（最多 25 秒）。',
    inputSchema: {
      task_id: z.string().min(1).describe('buddy_start_task 返回的 task_id。'),
      wait_seconds: z
        .number()
        .min(0)
        .max(25)
        .optional()
        .describe('可选，最多等待多少秒再返回（默认 10 秒，上限 25 秒）。'),
    },
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
    },
  },
  async ({ task_id, wait_seconds }) => {
    try {
      const view = await taskManager.getTaskStatus(task_id, wait_seconds ?? 10);
      return jsonResult(view, view.status === 'failed' || view.status === 'timed_out');
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.registerTool(
  'buddy_cancel_task',
  {
    title: '取消正在运行的 AGY Buddy 任务',
    description: '安全终止仍在运行的 AGY Buddy 子代理进程及其子进程树。',
    inputSchema: {
      task_id: z.string().min(1).describe('要终止的 task_id。'),
    },
    annotations: {
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async ({ task_id }) => {
    try {
      const view = taskManager.cancelTask(task_id);
      return jsonResult(view);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.registerTool(
  'buddy_list_tasks',
  {
    title: '列出近期 AGY Buddy 任务',
    description: '列出当前及历史持久化记录的 AGY Buddy 子代理任务摘要，方便追踪或获取 session_id。',
    inputSchema: {
      status: z
        .enum(['all', 'running', 'completed', 'failed', 'cancelled', 'timed_out', 'interrupted'])
        .optional()
        .describe('可选，按状态筛选，默认 all。'),
      limit: z.number().int().min(1).max(50).optional().describe('可选，最多返回条数，默认 20。'),
    },
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async ({ status, limit }) => {
    try {
      const tasks = taskManager.listTasks(status ?? 'all', limit ?? 20);
      return jsonResult({ count: tasks.length, tasks });
    } catch (err) {
      return errorResult(err);
    }
  },
);

let shuttingDown = false;
function handleShutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  taskManager.shutdownAll();
  process.exit(0);
}

process.once('SIGINT', handleShutdown);
process.once('SIGTERM', handleShutdown);
process.once('beforeExit', () => {
  taskManager.shutdownAll();
});

async function main(): Promise<void> {
  ensureWindowsSidecarNodePath(resolvePluginRoot());
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[agy-buddy] Fatal MCP server error:', err);
  taskManager.shutdownAll();
  process.exit(1);
});
