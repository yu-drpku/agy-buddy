---
name: buddy-delegate
description: 当需要将编码、重构、长代码库只读分析、交叉 Code Review 或本地脚本任务委派给本机 WorkBuddy / CodeBuddy CLI 子代理执行时使用。
---

# AGY Buddy 子代理协作 SOP

本技能指导 Antigravity 如何通过 `buddy` MCP 工具（`buddy_health_check`、`buddy_model_catalog`、`buddy_start_task`、`buddy_task_status`、`buddy_cancel_task`、`buddy_list_tasks`）、内置子代理 `buddy-runner` 及右侧光学看板高效指挥本机 `codebuddy` CLI。

---

## 第一步：环境与动态模型检查

1. 首次调用或怀疑异常时，调用 `buddy_health_check`（必要时传 `probe_auth: true` 做零积分实时连通探测）。
2. 若返回 `ready: false`：
   - **未安装 CLI (`installed: false`)**：用通俗中文引导用户在终端执行：
     1. `npm install -g @tencent-ai/codebuddy-code`
     2. `codebuddy --version`
     3. `codebuddy`（按提示扫码登录 WorkBuddy / 腾讯云账号）
   - **已安装但未登录 (`loginDetected: false`)**：提示用户运行 `codebuddy` 完成登录后重试。
3. 需要选型或对比积分倍率时，调用 `buddy_model_catalog` 获取本机实时同步的模型列表、当前实时倍率（含限时免费活动）、用户设定的默认模型及各模型实测累计消耗。

---

## 第二步：确定权限模式、模型与执行通道

1. **权限模式 `mode`**：
   - `readonly`（**默认**）：仅开放 `Read`、`Glob`、`Grep`、`LSP`、`WebFetch`、`WebSearch`、`ViewImage`，Hook `PreToolUse` 自动放行。
   - `write`：**仅在用户明确允许改文件或运行命令时启用**；触发 Hook `PreToolUse` 的宿主二次确认（`force_ask`），并需在提示词里严控改动范围。
2. **模型选择 `model`**：
   - **默认留空**：优先使用用户在右侧看板设置的 `defaultModel`，未设置则跟随账号默认。
   - **轻量/零积分扫描**：优先选 `hy4flash-free`（或目录中实时倍率为 `0x` 的模型）。
   - **高难重构/深度 Review**：按用户需求选用 `deepseek-v4-pro`、`glm-5.4`、`kimi-k3.1-pro` 等强模型。
3. **直调 vs 通过 `buddy-runner` 子代理**：
   - 快速只读小任务（预计 10 秒内完成）：直接调用 `buddy_start_task(wait_seconds=10)`。
   - 复杂重构、全仓扫描等长任务：可用 `invoke_subagent` 派发 `buddy-runner`（推荐传 `Model: "flash"`）代为执行与轮询，节省主对话上下文 Token。

---

## 第三步：结构化交接模板（Handoff Template）

```markdown
## 目标 (Goal)
一句话说明要完成什么任务。

## 范围与目标文件 (Scope & Files)
明确需要重点查看或修改的目录/文件路径；超出范围的文件不要擅动。

## 硬性约束 (Constraints)
- 技术栈、代码风格、兼容性要求
- 禁止事项（如：不要删除现有注释、不要升级无关依赖、只读模式勿尝试写入）

## 验收标准与输出格式 (Acceptance Criteria)
- 需要验证哪些命令/测试
- 最终汇报需列出：结论摘要、涉及的文件路径与行号、已运行的检查命令及结果
```

---

## 第四步：异步派发、防早退与可视看板

1. 启动任务：`buddy_start_task({ prompt, cwd, mode, wait_seconds: 10 })`。
2. 若返回 `status: "running"`，记录 `task_id` 与 `session_id`，循环调用 `buddy_task_status({ task_id, wait_seconds: 15 })` 直到终态；异常时调 `buddy_cancel_task`。
3. 插件内置 `Stop` 钩子会在仍有 `running` 任务时自动阻止主 Agent 提前结束回合；若任务返回 `spill_path`（超长输出自动落盘于系统临时目录 `os.tmpdir()`），请按需分段读取 `spill_path`，勿把整份长日志拉入主对话上下文。
4. 用户如需实时盯进度、查看各模型消耗统计或管理收藏项目，可顺便给出侧边栏入口 `[打开 AGY Buddy 光学看板](sidecar://agy-buddy/dashboard/)`。

---

## 第五步：多轮续接与写后必复核

1. **同一任务多轮追问（省积分）**：把上轮返回的 `session_id` 传给新的 `buddy_start_task`，避免子代理重复全仓扫描。
2. **写模式验收闭环**：`mode: "write"` 任务完成后，Antigravity **必须亲自检查改动文件或 `git diff` 并验证测试**，确认无误后再向用户交付。
