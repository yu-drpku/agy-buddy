export const SCENARIO_NAMES = ['running', 'empty', 'heavy', 'error', 'xss'];

let scenarioBaseMs = Date.now();

function isoOffset(deltaMs) {
  return new Date(scenarioBaseMs + deltaMs).toISOString();
}

function asNumber(val) {
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

export function recomputeStats(tasks) {
  const byModelMap = new Map();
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

  const byModel = [...byModelMap.entries()]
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

function makeBaseCatalog() {
  const promoHy4 = {
    id: 'promo-hy4-free',
    label: '限时 0x',
    color: '#34a853',
    discountedCredits: '0x',
    factor: 0,
    validFrom: isoOffset(-86_400_000),
    validUntil: isoOffset(86_400_000 * 7),
    active: true,
    textZh: 'hy4flash-free 全量只读与轻量脚本分析限时免积分',
  };

  return {
    source: 'codebuddy-cache',
    syncedAt: isoOffset(-120_000),
    cacheFileCount: 3,
    activePromotions: [promoHy4],
    models: [
      {
        id: 'hy4flash-free',
        name: 'Hunyuan 4 Flash',
        vendor: 'Tencent',
        cliSupported: true,
        creditsText: '0.10x',
        baseMultiplier: 0.1,
        effectiveMultiplier: 0,
        effectiveCreditsLabel: '0x 限时 0x',
        promotion: promoHy4,
        maxInputTokens: 256000,
        maxOutputTokens: 16000,
        supportsImages: false,
        supportsToolCall: true,
      },
      {
        id: 'deepseek-v4-pro',
        name: 'DeepSeek V4 Pro',
        vendor: 'DeepSeek',
        cliSupported: true,
        creditsText: '0.50x',
        baseMultiplier: 0.5,
        effectiveMultiplier: 0.5,
        effectiveCreditsLabel: '0.50x',
        maxInputTokens: 128000,
        maxOutputTokens: 32000,
        supportsImages: false,
        supportsToolCall: true,
      },
      {
        id: 'glm-5.4',
        name: 'GLM 5.4',
        vendor: 'Zhipu',
        cliSupported: true,
        creditsText: '0.80x',
        baseMultiplier: 0.8,
        effectiveMultiplier: 0.8,
        effectiveCreditsLabel: '0.80x',
        maxInputTokens: 200000,
        maxOutputTokens: 16000,
        supportsImages: true,
        supportsToolCall: true,
      },
      {
        id: 'hunyuan-vision-studio',
        name: 'Hunyuan Vision Studio',
        vendor: 'Tencent',
        cliSupported: false,
        creditsText: '1.20x',
        baseMultiplier: 1.2,
        effectiveMultiplier: 1.2,
        effectiveCreditsLabel: '1.20x',
        maxInputTokens: 128000,
        maxOutputTokens: 8000,
        supportsImages: true,
        supportsToolCall: false,
      },
    ],
  };
}

function buildRunningScenario() {
  const tasks = [
    {
      task_id: 'buddy_run_nebula_01',
      status: 'running',
      mode: 'readonly',
      cwd: '/workspace/nebula-web',
      session_id: 'sess-nebula-20261128-01',
      model: 'deepseek-v4-pro',
      requested_model: 'deepseek-v4-pro',
      prompt_preview: '扫描 src/components 下的表单输入组件，检查是否存在未转义的 DOM 拼接或事件绑定隐患。',
      created_at: isoOffset(-42_000),
      updated_at: isoOffset(-2_000),
      elapsed_ms: 42_000,
      num_turns: 3,
      credits: 0.42,
      usage: { input_tokens: 18400, output_tokens: 1920, cache_read_input_tokens: 14200 },
      latest_text_preview: '已完成 14/18 个组件文件扫描，发现 2 处可直接收敛为安全 DOM 构建器的局部模式，正在生成逐行证据清单...',
      recent_activities: [
        { tool: 'Glob', summary: 'pattern: src/components/**/*.{ts,tsx}', timestamp: isoOffset(-38_000) },
        { tool: 'Grep', summary: 'pattern: innerHTML|insertAdjacentHTML', timestamp: isoOffset(-24_000) },
        { tool: 'Read', summary: 'file_path: src/components/RichPreview.tsx', timestamp: isoOffset(-11_000) },
        { tool: 'Read', summary: 'file_path: src/components/ActivityLog.tsx', timestamp: isoOffset(-3_000) },
      ],
    },
    {
      task_id: 'buddy_run_orbit_02',
      status: 'running',
      mode: 'write',
      cwd: 'D:\\Projects\\prism-studio',
      session_id: 'sess-prism-20261128-02',
      model: 'hy4flash-free',
      requested_model: 'hy4flash-free',
      prompt_preview: '为 sidecar 客户端封装请求重试与超时中止辅助函数，并补充边界单元测试。',
      created_at: isoOffset(-18_000),
      updated_at: isoOffset(-1_000),
      elapsed_ms: 18_000,
      num_turns: 2,
      credits: 0,
      usage: { input_tokens: 9600, output_tokens: 860, cache_read_input_tokens: 7200 },
      latest_text_preview: '正在校验 AbortController 信号透传与定时器清理路径。',
      recent_activities: [
        { tool: 'Read', summary: 'file_path: lib/http-client.ts', timestamp: isoOffset(-15_000) },
        { tool: 'Edit', summary: 'file_path: lib/http-client.ts', timestamp: isoOffset(-6_000) },
      ],
    },
    {
      task_id: 'buddy_done_03',
      status: 'completed',
      mode: 'readonly',
      cwd: '/workspace/nebula-web',
      session_id: 'sess-nebula-prev-03',
      model: 'glm-5.4',
      prompt_preview: '梳理前端主题变量与宿主 theme-change 通信契约，输出字段说明。',
      created_at: isoOffset(-320_000),
      updated_at: isoOffset(-295_000),
      finished_at: isoOffset(-295_000),
      elapsed_ms: 25_000,
      num_turns: 4,
      credits: 0.78,
      usage: { input_tokens: 24500, output_tokens: 3100, cache_read_input_tokens: 19800 },
      recent_activities: [
        { tool: 'Read', summary: 'file_path: styles/tokens.css', timestamp: isoOffset(-312_000) },
        { tool: 'Grep', summary: 'pattern: theme-change', timestamp: isoOffset(-304_000) },
      ],
      result: '主题通信包含 data-theme（dark/light）与 cssVariables 映射；建议固定自有光学色板，避免按钮高光被宿主覆盖。',
    },
    {
      task_id: 'buddy_fail_04',
      status: 'failed',
      mode: 'write',
      cwd: '/srv/orbit-api',
      session_id: 'sess-orbit-04',
      model: 'deepseek-v4-pro',
      prompt_preview: '运行全量集成测试并收集覆盖率报告。',
      created_at: isoOffset(-640_000),
      updated_at: isoOffset(-612_000),
      finished_at: isoOffset(-612_000),
      elapsed_ms: 28_000,
      credits: 0.35,
      usage: { input_tokens: 11200, output_tokens: 640, cache_read_input_tokens: 5100 },
      recent_activities: [
        { tool: 'Bash', summary: 'command: npm run test:integration', timestamp: isoOffset(-625_000) },
      ],
      error: 'Exit code 1: ECONNREFUSED 127.0.0.1:5432 (local test database not running)',
    },
    {
      task_id: 'buddy_timeout_05',
      status: 'timed_out',
      mode: 'readonly',
      cwd: '/workspace/monolith-core',
      model: 'hy4flash-free',
      prompt_preview: '递归分析全仓遗留模块的循环依赖图。',
      created_at: isoOffset(-1_200_000),
      updated_at: isoOffset(-600_000),
      finished_at: isoOffset(-600_000),
      elapsed_ms: 600_000,
      credits: 0,
      usage: { input_tokens: 41000, output_tokens: 1200, cache_read_input_tokens: 30000 },
      recent_activities: [
        { tool: 'Glob', summary: 'pattern: packages/**/src/*.ts', timestamp: isoOffset(-900_000) },
      ],
      error: 'Task exceeded timeout_seconds=600',
    },
    {
      task_id: 'buddy_cancel_06',
      status: 'cancelled',
      mode: 'readonly',
      cwd: 'D:\\Projects\\prism-studio',
      session_id: 'sess-prism-06',
      model: 'hy4flash-free',
      prompt_preview: '对比两版 CSS 动画性能开销。',
      created_at: isoOffset(-1_800_000),
      updated_at: isoOffset(-1_785_000),
      finished_at: isoOffset(-1_785_000),
      elapsed_ms: 15_000,
      credits: 0,
      usage: { input_tokens: 5200, output_tokens: 310, cache_read_input_tokens: 3800 },
      recent_activities: [],
      error: 'Cancelled from AGY Buddy dashboard',
    },
    {
      task_id: 'buddy_interrupt_07',
      status: 'interrupted',
      mode: 'write',
      cwd: '/workspace/nebula-web',
      model: 'glm-5.4',
      prompt_preview: '批量规范化 SVG 图标 viewBox 属性。',
      created_at: isoOffset(-2_400_000),
      updated_at: isoOffset(-2_340_000),
      finished_at: isoOffset(-2_340_000),
      elapsed_ms: 60_000,
      credits: 0.24,
      usage: { input_tokens: 8800, output_tokens: 520, cache_read_input_tokens: 4900 },
      recent_activities: [],
      error: 'Process is no longer running (reconciled)',
    },
  ];

  const overview = {
    pluginVersion: '0.3.0',
    pluginDataDir: '/var/data/agy-buddy-dev',
    dashboardUri: 'sidecar://agy-buddy/dashboard/',
    customizationUri: 'customization://agy-buddy',
    themeHint: 'obsidian',
    health: {
      ready: true,
      installed: true,
      loginDetected: true,
      version: '2.4.1',
      availableModels: ['hy4flash-free', 'deepseek-v4-pro', 'glm-5.4'],
      catalogSyncedAt: isoOffset(-120_000),
      defaultModel: 'deepseek-v4-pro',
      dashboardUri: 'sidecar://agy-buddy/dashboard/',
    },
    catalog: makeBaseCatalog(),
    prefs: {
      defaultModel: 'deepseek-v4-pro',
      modelNotes: {
        'hy4flash-free': '快速只读检索与零积分探测首选',
        'deepseek-v4-pro': '核心组件与安全审查主力',
      },
      pinnedProjects: [
        {
          path: '/workspace/nebula-web',
          label: 'Nebula Web',
          defaultMode: 'readonly',
          pinnedAt: isoOffset(-3_600_000),
          exists: true,
        },
        {
          path: '/workspace/missing-archive',
          label: 'Archived Legacy',
          defaultMode: 'write',
          pinnedAt: isoOffset(-7_200_000),
          exists: false,
        },
      ],
    },
    tasks,
    stats: recomputeStats(tasks),
    localProjects: {
      projects: [
        {
          path: '/workspace/nebula-web',
          dirName: '-workspace-nebula-web',
          exists: true,
          sessionCount: 5,
          historyCount: 19,
          lastActiveAt: isoOffset(-42_000),
          lastPromptPreview: '扫描 src/components 下的表单输入组件...',
        },
        {
          path: 'D:\\Projects\\prism-studio',
          dirName: 'd-Projects-prism-studio',
          exists: true,
          sessionCount: 3,
          historyCount: 11,
          lastActiveAt: isoOffset(-180_000),
          lastPromptPreview: '为 sidecar 客户端封装请求重试与超时中止辅助函数',
        },
        {
          path: '/srv/orbit-api',
          dirName: '-srv-orbit-api',
          exists: false,
          sessionCount: 2,
          historyCount: 6,
          lastActiveAt: isoOffset(-640_000),
          lastPromptPreview: '运行全量集成测试并收集覆盖率报告',
        },
      ],
      recentSessions: [
        {
          sessionId: 'sess-nebula-20261128-01',
          projectPath: '/workspace/nebula-web',
          fileName: 'sess-nebula-20261128-01.jsonl',
          sizeBytes: 48290,
          updatedAt: isoOffset(-42_000),
        },
        {
          sessionId: 'sess-prism-20261128-02',
          projectPath: 'D:\\Projects\\prism-studio',
          fileName: 'sess-prism-20261128-02.jsonl',
          sizeBytes: 21840,
          updatedAt: isoOffset(-180_000),
        },
        {
          sessionId: 'sess-orbit-04',
          projectPath: '/srv/orbit-api',
          fileName: 'sess-orbit-04.jsonl',
          sizeBytes: 15420,
          updatedAt: isoOffset(-612_000),
        },
      ],
    },
    generatedAt: isoOffset(0),
  };

  const updateResult = {
    ok: true,
    checkedAt: isoOffset(0),
    cli: {
      packageName: '@tencent-ai/codebuddy-code',
      currentVersion: '2.4.1',
      latestVersion: '2.5.0',
      updateAvailable: true,
      updateCommand: 'npm install -g @tencent-ai/codebuddy-code@latest',
    },
    plugin: {
      currentVersion: '0.3.0',
      updateAvailable: false,
      githubConfigured: true,
      repository: 'acme-studio/agy-buddy',
      latestVersion: '0.3.0',
      releaseUrl: 'https://github.com/acme-studio/agy-buddy/releases/tag/v0.3.0',
    },
  };

  return { overview, updateResult };
}

function buildEmptyScenario() {
  const tasks = [];
  return {
    overview: {
      pluginVersion: '0.3.0',
      pluginDataDir: '/var/data/agy-buddy-empty',
      dashboardUri: 'sidecar://agy-buddy/dashboard/',
      customizationUri: 'customization://agy-buddy',
      themeHint: 'obsidian',
      health: {
        ready: true,
        installed: true,
        loginDetected: true,
        version: '2.4.1',
        availableModels: ['hy4flash-free'],
        catalogSyncedAt: null,
        dashboardUri: 'sidecar://agy-buddy/dashboard/',
      },
      catalog: {
        source: 'cli-help-fallback',
        syncedAt: null,
        cacheFileCount: 0,
        activePromotions: [],
        models: [
          {
            id: 'hy4flash-free',
            name: 'hy4flash-free',
            cliSupported: true,
            baseMultiplier: 0,
            effectiveMultiplier: 0,
            effectiveCreditsLabel: '0x 免费',
          },
        ],
      },
      prefs: {
        modelNotes: {},
        pinnedProjects: [],
      },
      tasks,
      stats: recomputeStats(tasks),
      localProjects: {
        projects: [],
        recentSessions: [],
      },
      generatedAt: isoOffset(0),
    },
    updateResult: {
      ok: true,
      checkedAt: isoOffset(0),
      cli: {
        packageName: '@tencent-ai/codebuddy-code',
        currentVersion: '2.4.1',
        latestVersion: '2.4.1',
        updateAvailable: false,
        updateCommand: 'npm install -g @tencent-ai/codebuddy-code@latest',
      },
      plugin: {
        currentVersion: '0.3.0',
        updateAvailable: false,
        githubConfigured: false,
      },
    },
  };
}

function buildHeavyScenario() {
  const modelIds = [
    'hy4flash-free',
    'deepseek-v4-pro',
    'glm-5.4',
    'kimi-k3.1-pro',
    'qwen-3.5-coder',
    'claude-sonnet-proxy',
    'gemini-flash-lite',
    'hunyuan-turbo-s',
    'deepseek-r2-reasoner',
    'vision-studio-preview',
  ];
  const statuses = ['completed', 'completed', 'completed', 'failed', 'timed_out', 'cancelled', 'interrupted'];
  const tasks = [];

  for (let i = 1; i <= 3; i += 1) {
    tasks.push({
      task_id: `heavy_run_${i}`,
      status: 'running',
      mode: i % 2 === 0 ? 'write' : 'readonly',
      cwd: `/workspace/cluster-service-${i}/packages/frontend/src/modules/dashboard`,
      session_id: `sess-heavy-run-${i}`,
      model: modelIds[i - 1],
      prompt_preview: `[运行中 #${i}] 执行多模块静态依赖分析、性能基线采样与超长路径文本折行压力测试：${'module-audit-segment/'.repeat(6)}`,
      created_at: isoOffset(-i * 15_000),
      updated_at: isoOffset(-1_000),
      elapsed_ms: i * 15_000,
      credits: i === 1 ? 0 : Number((i * 0.19).toFixed(2)),
      usage: { input_tokens: 14000 * i, output_tokens: 1100 * i, cache_read_input_tokens: 9500 * i },
      latest_text_preview: `流式输出预览 #${i}：已处理 ${i * 27} 个文件，等待子步骤完成。`,
      recent_activities: [
        { tool: 'Glob', summary: `pattern: packages/mod-${i}/**/*.ts`, timestamp: isoOffset(-12_000) },
        { tool: 'Read', summary: `file_path: packages/mod-${i}/index.ts`, timestamp: isoOffset(-4_000) },
      ],
    });
  }

  for (let i = 1; i <= 38; i += 1) {
    const status = statuses[i % statuses.length];
    const model = modelIds[i % 9];
    const credits = model === 'hy4flash-free' ? 0 : Number(((i % 7) * 0.18 + 0.05).toFixed(2));
    tasks.push({
      task_id: `heavy_hist_${String(i).padStart(2, '0')}`,
      status,
      mode: i % 4 === 0 ? 'write' : 'readonly',
      cwd: `/workspace/monorepo-alpha/apps/panel-${String(i).padStart(2, '0')}/subpath/very/long/directory/name`,
      session_id: `sess-heavy-hist-${i}`,
      model,
      prompt_preview: `历史压力测试任务 #${i}（状态 ${status}）：验证超过 30 条上限截断、状态筛选器切换与卡片展开详情的渲染稳定性和滚动保持。`,
      created_at: isoOffset(-(i + 5) * 60_000),
      updated_at: isoOffset(-(i + 5) * 60_000 + 18_000),
      finished_at: isoOffset(-(i + 5) * 60_000 + 18_000),
      elapsed_ms: 8000 + i * 1700,
      credits,
      usage: {
        input_tokens: 4000 + i * 750,
        output_tokens: 450 + i * 95,
        cache_read_input_tokens: 2800 + i * 520,
      },
      recent_activities: [
        { tool: 'Grep', summary: `pattern: handler_${i}`, timestamp: isoOffset(-(i + 5) * 60_000 + 5_000) },
        { tool: 'Read', summary: `file_path: src/handlers/h_${i}.ts`, timestamp: isoOffset(-(i + 5) * 60_000 + 11_000) },
      ],
      ...(status === 'completed'
        ? { result: `任务 #${i} 完成摘要：检查通过 12 项规则，无阻塞错误。` }
        : { error: `任务 #${i} 异常信息 (${status})：模拟长日志错误输出以验证折行与滚动容器表现。` }),
    });
  }

  const catalog = makeBaseCatalog();
  for (let i = catalog.models.length; i < modelIds.length; i += 1) {
    const id = modelIds[i];
    const mult = Number((0.15 * (i - 1)).toFixed(2));
    catalog.models.push({
      id,
      name: id.toUpperCase(),
      vendor: 'Partner',
      cliSupported: i < 9,
      creditsText: `${mult.toFixed(2)}x`,
      baseMultiplier: mult,
      effectiveMultiplier: mult,
      effectiveCreditsLabel: `${mult.toFixed(2)}x`,
      maxInputTokens: 128000,
      maxOutputTokens: 16000,
      supportsImages: i % 2 === 0,
      supportsToolCall: true,
    });
  }

  const pinnedProjects = Array.from({ length: 8 }, (_, idx) => ({
    path: `/workspace/pinned-suite-${idx + 1}/frontend`,
    label: `Suite #${idx + 1}`,
    defaultMode: idx % 3 === 0 ? 'write' : 'readonly',
    pinnedAt: isoOffset(-(idx + 1) * 3_600_000),
    exists: idx !== 6,
  }));

  const localProjects = Array.from({ length: 18 }, (_, idx) => ({
    path: `/workspace/discovered-project-${idx + 1}`,
    dirName: `-workspace-discovered-project-${idx + 1}`,
    exists: idx % 5 !== 0,
    sessionCount: (idx % 6) + 1,
    historyCount: (idx + 1) * 4,
    lastActiveAt: isoOffset(-(idx + 1) * 900_000),
    lastPromptPreview: `发现项目 #${idx + 1} 最近指令预览：执行结构化检查并导出摘要。`,
  }));

  const recentSessions = Array.from({ length: 15 }, (_, idx) => ({
    sessionId: `sess-heavy-recent-${String(idx + 1).padStart(2, '0')}`,
    projectPath: `/workspace/discovered-project-${(idx % 12) + 1}`,
    fileName: `sess-heavy-recent-${idx + 1}.jsonl`,
    sizeBytes: 12000 + idx * 4321,
    updatedAt: isoOffset(-(idx + 1) * 420_000),
  }));

  return {
    overview: {
      pluginVersion: '0.3.0',
      pluginDataDir: '/var/data/agy-buddy-heavy',
      dashboardUri: 'sidecar://agy-buddy/dashboard/',
      customizationUri: 'customization://agy-buddy',
      themeHint: 'obsidian',
      health: {
        ready: true,
        installed: true,
        loginDetected: true,
        version: '2.4.1',
        availableModels: modelIds.slice(0, 9),
        catalogSyncedAt: isoOffset(-60_000),
        defaultModel: 'hy4flash-free',
        dashboardUri: 'sidecar://agy-buddy/dashboard/',
      },
      catalog,
      prefs: {
        defaultModel: 'hy4flash-free',
        modelNotes: {
          'hy4flash-free': '大批量扫描零积分主力',
          'deepseek-v4-pro': '核心逻辑审查',
        },
        pinnedProjects,
      },
      tasks,
      stats: recomputeStats(tasks),
      localProjects: {
        projects: localProjects,
        recentSessions,
      },
      generatedAt: isoOffset(0),
    },
    updateResult: buildRunningScenario().updateResult,
  };
}

function buildErrorScenario() {
  const tasks = [
    {
      task_id: 'err_task_auth_01',
      status: 'failed',
      mode: 'readonly',
      cwd: '/workspace/nebula-web',
      session_id: 'sess-err-01',
      model: 'deepseek-v4-pro',
      prompt_preview: '尝试执行远端鉴权并拉取模型上下文配额信息。',
      created_at: isoOffset(-90_000),
      updated_at: isoOffset(-88_000),
      finished_at: isoOffset(-88_000),
      elapsed_ms: 1420,
      credits: 0,
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 },
      recent_activities: [
        { tool: 'Auth', summary: 'probe: session token validation', timestamp: isoOffset(-89_000) },
      ],
      error: 'Authentication expired\nLine 2: Please run `codebuddy` in terminal to re-authenticate.\nLine 3: HTTP 401 Unauthorized from gateway',
    },
    {
      task_id: 'err_task_timeout_02',
      status: 'timed_out',
      mode: 'write',
      cwd: '/srv/orbit-api',
      model: 'glm-5.4',
      prompt_preview: '执行端到端浏览器回归检查。',
      created_at: isoOffset(-300_000),
      updated_at: isoOffset(-120_000),
      finished_at: isoOffset(-120_000),
      elapsed_ms: 180_000,
      credits: 0.12,
      usage: { input_tokens: 3400, output_tokens: 180, cache_read_input_tokens: 900 },
      recent_activities: [],
      error: 'ETIMEDOUT: Upstream CLI did not emit final result within 180s',
    },
  ];

  return {
    overview: {
      pluginVersion: '0.3.0',
      pluginDataDir: '/var/data/agy-buddy-error',
      dashboardUri: 'sidecar://agy-buddy/dashboard/',
      customizationUri: 'customization://agy-buddy',
      themeHint: 'obsidian',
      health: {
        ready: false,
        installed: false,
        loginDetected: false,
        availableModels: [],
        catalogSyncedAt: null,
        dashboardUri: 'sidecar://agy-buddy/dashboard/',
        authProbe: {
          ok: false,
          durationMs: 1420,
          error: 'Authentication expired',
        },
      },
      catalog: {
        source: 'cli-help-fallback',
        syncedAt: null,
        cacheFileCount: 0,
        activePromotions: [],
        models: [],
      },
      prefs: {
        modelNotes: {},
        pinnedProjects: [
          {
            path: '/workspace/not-found-dir',
            label: 'Missing Workspace',
            defaultMode: 'readonly',
            pinnedAt: isoOffset(-1_000_000),
            exists: false,
          },
        ],
      },
      tasks,
      stats: recomputeStats(tasks),
      localProjects: {
        projects: [],
        recentSessions: [],
      },
      generatedAt: isoOffset(0),
    },
    updateResult: {
      ok: true,
      checkedAt: isoOffset(0),
      cli: {
        packageName: '@tencent-ai/codebuddy-code',
        currentVersion: null,
        latestVersion: null,
        updateAvailable: false,
        updateCommand: 'npm install -g @tencent-ai/codebuddy-code@latest',
        error: 'npm view timed out: unable to reach registry',
      },
      plugin: {
        currentVersion: '0.3.0',
        updateAvailable: false,
        githubConfigured: false,
      },
    },
  };
}

function buildXssScenario() {
  const P1 = '<script>window.__XSS_HIT__=1</script>';
  const P2 = '"><img src=x onerror=window.__XSS_HIT__=2>';
  const P3 = 'evil"][data-x="1"><svg onload=window.__XSS_HIT__=3>';
  const P4 = 'javascript:alert(1)';

  const tasks = [
    {
      task_id: `xss_run_${P2}`,
      status: 'running',
      mode: 'readonly',
      cwd: `/workspace/${P3}`,
      session_id: `sess-${P1}`,
      model: P3,
      prompt_preview: `${P1} ${P2} ${P4}`,
      created_at: isoOffset(-12_000),
      updated_at: isoOffset(-1_000),
      elapsed_ms: 12_000,
      credits: 0,
      usage: { input_tokens: 1500, output_tokens: 250, cache_read_input_tokens: 1000 },
      latest_text_preview: `Live stream: ${P1} ${P2}`,
      recent_activities: [
        { tool: P1, summary: `${P2} ${P4}`, timestamp: isoOffset(-5_000) },
      ],
    },
    {
      task_id: `xss_done_${P3}`,
      status: 'completed',
      mode: 'write',
      cwd: `D:\\Projects\\${P2}`,
      session_id: `${P2}-sess-id`,
      model: P3,
      prompt_preview: `Check DOM safety: ${P2} ${P1}`,
      created_at: isoOffset(-120_000),
      updated_at: isoOffset(-90_000),
      finished_at: isoOffset(-90_000),
      elapsed_ms: 30_000,
      credits: 0.25,
      usage: { input_tokens: 3200, output_tokens: 640, cache_read_input_tokens: 2400 },
      recent_activities: [
        { tool: P2, summary: P3, timestamp: isoOffset(-100_000) },
      ],
      result: `Result payload: ${P1}\n${P2}\n${P3}\n${P4}`,
      error: `Non-fatal warning: ${P2}`,
    },
    {
      task_id: 'toString',
      status: 'constructor',
      mode: 'readonly',
      cwd: '/workspace/proto-edge',
      session_id: 'valueOf',
      model: 'toString',
      prompt_preview: 'Prototype key edge case: toString / constructor',
      created_at: isoOffset(-60_000),
      updated_at: isoOffset(-50_000),
      finished_at: isoOffset(-50_000),
      elapsed_ms: 10_000,
      credits: 0.1,
      usage: { input_tokens: 800, output_tokens: 120, cache_read_input_tokens: 400 },
      recent_activities: [
        { tool: 'constructor', summary: 'hasOwnProperty proto guard check', timestamp: isoOffset(-55_000) },
      ],
      result: 'Prototype guard intact for toString and constructor.',
    },
  ];

  const promoXss = {
    id: `promo-${P3}`,
    label: `Promo ${P2}`,
    discountedCredits: '0x',
    factor: 0,
    validUntil: isoOffset(86_400_000),
    active: true,
    textZh: `Banner ${P1} ${P3}`,
  };

  return {
    overview: {
      pluginVersion: `0.3.0-${P2}`,
      pluginDataDir: `/var/data/${P1}`,
      dashboardUri: 'sidecar://agy-buddy/dashboard/',
      customizationUri: 'customization://agy-buddy',
      themeHint: 'obsidian',
      health: {
        ready: true,
        installed: true,
        loginDetected: true,
        version: `2.4.1-${P2}`,
        availableModels: [P3, P2, 'toString'],
        catalogSyncedAt: isoOffset(-60_000),
        defaultModel: P3,
        dashboardUri: 'sidecar://agy-buddy/dashboard/',
      },
      catalog: {
        source: `codebuddy-cache-${P2}`,
        syncedAt: isoOffset(-60_000),
        cacheFileCount: 1,
        activePromotions: [promoXss],
        models: [
          {
            id: P3,
            name: `Model ${P1}`,
            vendor: P2,
            cliSupported: true,
            creditsText: P4,
            baseMultiplier: 0,
            effectiveMultiplier: 0,
            effectiveCreditsLabel: `0x ${P2}`,
            promotion: promoXss,
            maxInputTokens: 128000,
            maxOutputTokens: 16000,
            supportsImages: true,
            supportsToolCall: true,
          },
          {
            id: P2,
            name: `Secondary ${P3}`,
            vendor: P1,
            cliSupported: false,
            creditsText: P2,
            baseMultiplier: 1.5,
            effectiveMultiplier: 1.5,
            effectiveCreditsLabel: P1,
            maxInputTokens: 64000,
            maxOutputTokens: 8000,
            supportsImages: false,
            supportsToolCall: false,
          },
          {
            id: 'toString',
            name: 'Proto Edge Model (toString)',
            vendor: 'PrototypeAudit',
            cliSupported: true,
            creditsText: '1x',
            baseMultiplier: 1,
            effectiveMultiplier: 1,
            effectiveCreditsLabel: '1x',
            maxInputTokens: 64000,
            maxOutputTokens: 8000,
            supportsImages: false,
            supportsToolCall: true,
          },
        ],
      },
      prefs: {
        defaultModel: P3,
        modelNotes: {
          [P3]: `Note ${P2} ${P1}`,
          toString: 'Prototype note guard verified',
        },
        pinnedProjects: [
          {
            path: `/workspace/pinned-${P2}`,
            label: `PinLabel ${P1}`,
            defaultMode: 'readonly',
            pinnedAt: isoOffset(-300_000),
            exists: true,
          },
        ],
      },
      tasks,
      stats: recomputeStats(tasks),
      localProjects: {
        projects: [
          {
            path: `/workspace/local-${P3}`,
            dirName: 'xss-local',
            exists: true,
            sessionCount: 1,
            historyCount: 2,
            lastActiveAt: isoOffset(-40_000),
            lastPromptPreview: `${P1} ${P2}`,
          },
        ],
        recentSessions: [
          {
            sessionId: `sess-${P2}`,
            projectPath: `/workspace/local-${P1}`,
            fileName: 'xss.jsonl',
            sizeBytes: 2048,
            updatedAt: isoOffset(-40_000),
          },
        ],
      },
      generatedAt: isoOffset(0),
    },
    updateResult: {
      ok: true,
      checkedAt: isoOffset(0),
      cli: {
        packageName: `@tencent-ai/${P2}`,
        currentVersion: `2.4.0-${P1}`,
        latestVersion: `2.5.0-${P3}`,
        updateAvailable: true,
        updateCommand: `npm install -g ${P2}`,
        error: `CLI error ${P1} ${P2}`,
      },
      plugin: {
        currentVersion: `0.3.0-${P2}`,
        updateAvailable: true,
        githubConfigured: true,
        repository: `acme/${P3}`,
        latestVersion: `0.4.0-${P1}`,
        releaseUrl: P4,
        error: `Plugin error ${P2}`,
      },
    },
  };
}

export function createScenarioState(name = 'running') {
  scenarioBaseMs = Date.now();
  switch (name) {
    case 'empty':
      return buildEmptyScenario();
    case 'heavy':
      return buildHeavyScenario();
    case 'error':
      return buildErrorScenario();
    case 'xss':
      return buildXssScenario();
    case 'running':
    default:
      return buildRunningScenario();
  }
}
