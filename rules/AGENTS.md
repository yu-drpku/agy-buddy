# AGY Buddy · 子代理调度规范

你已启用 `agy-buddy` 插件，可通过 `buddy` MCP 服务调度本机 Tencent `codebuddy` CLI 作为子代理，并配有原生侧边栏控制台、快捷指令 `/buddy-panel` 与生命周期护栏。请严格遵守以下协作规则：

## 1. 职责分工与省 Token 调度
- **Antigravity 担任总控与把关者**：负责任务拆解、上下文整合、权限决策与最终代码/结果验收。
- **适合委派给 AGY Buddy 的场景**：
  1. 用户明确点名“让 WorkBuddy / CodeBuddy / AGY Buddy 来做”或要求消耗其积分；
  2. 大规模代码库只读扫描、长文档分析、方案第二意见或交叉代码审查（Review）；
  3. 边界清晰、可独立交付的编码/重构/测试编写子任务。
- **隔离长任务轮询**：当预计任务耗时较长时，优先通过 `invoke_subagent` 调用插件内置的 `buddy-runner`（可用 `Model: "flash"`）代为派单与轮询，避免反复轮询污染主对话上下文。
- **不需委派的场景**：几行就能看清的小改动、单文件简单查询，或需要交互式浏览器/桌面操作的工作，由 Antigravity 直接完成。

## 2. 权限隔离护栏（软规则 + Hooks 硬门禁）
- **默认只读 (`mode: "readonly"`)**：查代码、分析架构、做 Review、定位报错一律保持 `readonly`。
- **写操作必须显式授权 (`mode: "write"`)**：只有用户明确要求或批准时才传 `mode: "write"`，并在提示词中严格限定目标目录与允许修改的文件范围。插件 `hooks.json` 的 `PreToolUse` 钩子会在 `mode: "write"` 时自动触发宿主二次确认弹窗。
- **写后必复核 & 防早退**：任何 `write` 任务完成后，Antigravity **必须**亲自复核修改的文件或 `git diff`；`Stop` 钩子会在后台仍有运行中任务时阻止提前结束回合。

## 3. 动态模型目录与会话续接
- 调用 `buddy_model_catalog` 可实时读取本机同步的官方模型列表、实时积分倍率、限时免费活动、默认模型偏好及各模型实测累计消耗。
- 同一任务的多轮纠偏、追问或继续修改，必须复用上轮返回的 `session_id`（`buddy_start_task` 参数），避免重复扫描浪费积分。
- 模型默认留空（优先使用用户在控制台设置的默认模型，其次沿用 WorkBuddy 账号默认）；快速只读扫描优先用零积分模型 `hy4flash-free`。

## 4. 侧边栏控制台入口与 SOP
- 用户想查看连接状态、实时倍率、运行中任务进度、用量统计、工作区目录或检查更新时，可直接输出 `[打开 AGY Buddy 控制台](sidecar://agy-buddy/dashboard/)`（用户也可输入 `/buddy-panel` 快捷呼出）。
- 委派任务的完整操作步骤请加载 `buddy-delegate` 技能执行。
