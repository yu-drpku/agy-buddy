# AGY Buddy · CodeBuddy CLI 子代理插件

[English README](./README.en.md) | [更新日志](./CHANGELOG.md)

`agy-buddy`（**AGY Buddy**）是一个面向 **Google Antigravity** 的插件，将代码检索、交叉审查与受控开发任务委派给本地 **CodeBuddy CLI**（`@tencent-ai/codebuddy-code`，与 WorkBuddy 桌面端共享账号与积分，含 `0x` 免费模型），用于降低主对话上下文与 Token 消耗。

---

## 核心能力

1. **异步子代理委派与上下文隔离**
   - 主 Agent 通过 `buddy_start_task` / `buddy_task_status` 或内置轻量子代理 `buddy-runner` 异步派发和轮询长任务，避免轮询过程膨胀主对话上下文。
   - 支持 `session_id` 多轮续接以复用上下文、减少重复全仓扫描；超长终态结果自动截断内联输出，并将完整文本落盘至系统临时目录 `os.tmpdir()` 按需读取。
2. **`hooks.json` 生命周期安全护栏**
   - `SessionStart`：开新对话自动注入零 Token 顶部操作入口（打开控制台 / 插件设置 / `/buddy-panel`）。
   - `PreToolUse`：仅放行严格 `readonly` 模式，针对非只读请求与异常参数解析按 Fail-Closed 策略触发宿主二次确认（`force_ask`）。
   - `Stop`：检测到仍有运行中子代理任务时阻止主 Agent 提前结束回合。
3. **模型倍率与用量管理**
   - 动态扫描本机 `~/.codebuddy` / `~/.workbuddy` 只读缓存，展示可用模型、实时积分倍率、限时优惠与 `0x` 免费模型。
   - 支持一键切换默认模型或优先选用 `0x` 免费模型（如 `hy4flash-free`），统计今日 / 近 7 日 / 累计实测积分与零积分任务记录，并支持在本地录入参考余额与预警线以推算剩余额度。
4. **原生侧边栏控制台（`sidecars/dashboard/`）**
   - 独立 `--bp-*` CSS 变量隔离，避免宿主 `--vscode-*` 样式覆盖导致对比度异常；支持跟随宿主 / 深色 / 浅色切换与设置区细分配色。
   - 采用自适应轮询（运行中 `1.5s` / 空闲 `8s` / 页面隐藏暂停 / 异常退避）与按 key 增量 DOM 更新，保持输入焦点与滚动位置稳定，并支持在独立浏览器窗口打开。
   - 前端零 `innerHTML`、零内联事件/样式，配合 `<meta>` 及单次请求 `nonce` CSP 基线、回环 `Host` 与 `X-Sidecar-Token` 鉴权保护。
5. **跨平台独立 Skill**
   - 通过 [packages/codebuddy-cli-delegate/](./packages/codebuddy-cli-delegate/README.md) 提供兼容 **Agensi.io**、Claude Code、Cursor、GitHub Copilot 与 Codex CLI 的零 MCP 依赖单包 Skill。

---

## 快速开始

### 前置条件
1. **Node.js >= 18.0.0**（推荐 `18.20+`，与 `package.json` 一致）
2. **安装并登录 CodeBuddy CLI**（与 WorkBuddy 桌面端共用腾讯账号和积分）：
   ```bash
   npm install -g @tencent-ai/codebuddy-code
   codebuddy --version
   codebuddy
   ```
   首次运行 `codebuddy` 按终端提示完成扫码登录即可。

### 安装方式

#### 方式一：通过 AGY Market 安装（推荐）
在 Antigravity 中打开 **AGY Market** 侧边栏，点击「**链接添加**」，粘贴 `https://github.com/yu-drpku/agy-buddy`；或运行：
```bash
npx agy-market add https://github.com/yu-drpku/agy-buddy
```

#### 方式二：源码本机安装
```bash
git clone https://github.com/yu-drpku/agy-buddy.git
cd agy-buddy
npm install
npm run install:local
```

### 呼出控制台入口（零对话额度）
- 点击 Antigravity 右上角 **`+ → Plugins → AGY Buddy`** 常驻打开侧边栏控制台（也可在控制台顶部点击 **`独立窗`**）。
- 新对话顶部自动出现 `[打开控制台](sidecar://agy-buddy/dashboard/)` 与 `[插件设置](customization://agy-buddy)` 入口，也可在对话中输入 `/buddy-panel`。

---

## 提供的 MCP 工具

| 工具名 | 说明 |
| :--- | :--- |
| `buddy_health_check` | 检查 `codebuddy` CLI 安装、登录态、模型倍率摘要及可选零积分实时探测 |
| `buddy_model_catalog` | 读取本机动态同步的模型目录、实时积分倍率、限时活动、默认模型与用量统计 |
| `buddy_start_task` | 启动异步子代理任务（默认 `readonly`，支持 `session_id` 续接与默认模型） |
| `buddy_task_status` | 阻塞等待或查询任务进度、最近工具调用、实测积分与最终结果 |
| `buddy_cancel_task` | 安全中止运行中的子代理任务及其子进程树 |
| `buddy_list_tasks` | 列出持久化的当前及历史任务摘要与 `session_id` |

---

## 侧边栏控制台功能

- **任务**：查看运行中任务实时耗时、最近工具活动与一键中止；历史任务支持关键词实时搜索、状态筛选、`session_id` 续接命令复制与清空已完成记录。
- **模型与积分**：切换默认模型或一键选用 `0x` 免费模型，查看零积分任务记录与实测积分/Token 用量排行，支持本地参考余额校准及预警线配置（注：云端总余额无本地 CLI 查询接口）。
- **工作区**：收藏常用项目目录（含默认读写模式与路径有效性校验），并只读浏览本机 `~/.codebuddy` 历史项目与近期原生会话 ID。
- **设置**：配置主题模式与细分配色（支持跟随宿主 / 默认深色 / 默认浅色 / 暖灰深色 / 柔和浅色），查看插件与 CLI 版本、数据目录，并按需检查 npm 与 GitHub Release 更新。

---

## 跨平台独立 Skill（Agensi.io / Claude Code / Cursor / Copilot）

除面向 Antigravity 的完整插件外，[packages/codebuddy-cli-delegate/](./packages/codebuddy-cli-delegate/README.md) 基于同一套 `src/core/` 源码提供独立单包 Skill（零第三方运行时依赖）：

- **开放规范结构**：根目录即为 `codebuddy-cli-delegate/SKILL.md`，搭配 `scripts/inspect-buddy.mjs`、`scripts/run-buddy.mjs` 与 `references/` 按需参考文档。
- **显式目录与路径隔离**：通过 `<skill-dir>/scripts/*.mjs` 调用且强制要求显式传入 `--cwd <target-project-dir>`；超长终态结果截断后写入系统临时目录 `os.tmpdir()`，不写入用户项目目录。
- **零自主外网请求**：独立 Skill 脚本内不含任何更新检查或遥测请求。

---

## 安全边界与最小权限声明

- **单向调度 & 凭据隔离**：严格 `主 Agent -> 本地 codebuddy CLI` 单向控制，不读取或透传 Google / Antigravity OAuth 凭据。子进程仅保留关键 OS 变量（`SystemRoot` / `COMSPEC` / `USERPROFILE` / `APPDATA` / `LOCALAPPDATA` / `TEMP` / `TMP` / `PATH` / `HOME`）、代理变量（`HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / `NO_PROXY`）与 `CODEBUDDY_*` / `WORKBUDDY_*` / `TENCENT_*` 配置变量，剥离宿主及云端密钥。
- **最小命令白名单**：独立 Skill 仅运行 `node "<skill-dir>/scripts/inspect-buddy.mjs"` 与 `node "<skill-dir>/scripts/run-buddy.mjs"`（内部只调用 `codebuddy`）；Antigravity 插件额外运行 `dist/server.mjs`、`sidecars/dashboard/main.mjs`、`dist/hook-guard.mjs` 及取消任务时的 `taskkill`（Windows）。
- **外网端点说明**：仅 Antigravity 控制台「设置」中的手动「检查更新」访问只读公共元数据端点 `https://registry.npmjs.org/@tencent-ai/codebuddy-code/latest` 与 `https://api.github.com/repos/yu-drpku/agy-buddy/releases/latest`；独立 Skill 零外网请求。
- **跨平台发行保护**：源码与发行归档不含本机或个人路径；安装及运行时会在 Windows 上自动将已安装插件的 `sidecar.json` 与 `hooks.json` 绑定到当前 `node.exe`，不修改 Antigravity 宿主本身。

---

## 开发、测试与目录结构

```bash
# 运行类型检查、全量打包、单元测试（含核心安全/Hooks/Sidecar/动态目录/隐私与Skill合规审计）及真实 MCP E2E 测试
npm test

# 1. 生成 Antigravity / AGY Market 插件归档 (.tar.gz + .sha256)
npm run pack:release

# 2. 生成 Agensi.io 跨平台独立 Skill 归档 (.zip + .sha256)
npm run pack:skills
```

```text
agy-buddy/
├── plugin.json                        # Antigravity 插件清单
├── mcp_config.json                    # Stdio MCP 配置 (${PLUGIN_ROOT}/dist/server.mjs)
├── hooks.json                         # SessionStart 入口 / PreToolUse Fail-Closed 强确认 / Stop 防早退
├── assets/logo.svg                    # 插件图标
├── agents/buddy-runner.md             # Antigravity 轻量轮询子代理
├── rules/AGENTS.md                    # Antigravity 常驻调度与安全护栏规则
├── skills/                            # Antigravity 插件内技能 (buddy-delegate / buddy-panel)
├── packages/codebuddy-cli-delegate/   # Agensi.io 跨平台独立 Skill 单包 (SKILL.md / scripts / references / README.md)
├── sidecars/dashboard/                # 原生侧边栏控制台 (sidecar.json / main.mjs / index.html / dev/)
├── src/
│   ├── core/                          # 平台无关核心层 (args-builder / codebuddy-cli / env-filter / result-spill / stream-parser / local-catalog / cli-entrypoints)
│   └── antigravity/                   # Antigravity 宿主适配层 (server / task-manager / hook-guard / sidecar-server / shared-store / update-checker)
├── dist/                              # Antigravity esbuild 产物 (server.mjs / sidecar.mjs / hook-guard.mjs)
├── scripts/                           # build.mjs / install-local.mjs / pack-release.mjs / pack-skills.mjs
└── tests/                             # 单元测试、核心安全审计、Skill 合规校验与真实 MCP E2E 测试
```

## License

[MIT](./LICENSE)
