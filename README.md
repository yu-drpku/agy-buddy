# AGY Buddy

[English README](./README.en.md) | [更新日志](./CHANGELOG.md)

`agy-buddy` 是面向 **Google Antigravity** 的轻量子代理调度插件：将代码检索、交叉审查与受控开发任务委派给本机 **CodeBuddy CLI**（`@tencent-ai/codebuddy-code`，与 WorkBuddy 共用账号和积分），支持优先调度低倍率及 `0x` 免费模型（如 `hy4flash-free`），降低主对话上下文与 Token 消耗。

---

## v0.4.3 升级亮点（相比 v0.3.x）

- **Thin Loader 一次挂载 + 外部 `dock-widget.js` 热更新**：`app.asar` 内仅写入约 17 行静态 Thin Loader，完整按钮与控制小窗迁至 `~/.gemini/config/plugins/agy-buddy/dock-widget.js`；此后升级小窗交互无需反复重打 `app.asar`。
- **纯净宿主独立兜底挂载**：存在 `#gemini-neko-stats-bar` 等共存组件时无损并排；未安装任何观察窗插件或处于非对话视图时，自动回退挂载至原生底部输入区或右下角克制悬浮入口，确保全新干净的 Antigravity 开箱即用。
- **单一捕获阶段指针委托**：以 `window.__AGY_BUDDY_DOCK_ABORT__` 管控单一 `document` 捕获 `pointerdown` 与 `click` 拦截，原地更新固定子 `<span>` 文本不重建按钮 DOM，`z-index: 2147483200` 纯同步切换展开/收起（不阻塞等待 Sidecar 探活）。
- **跨平台通用装配与默认直启闭环**：`node scripts/setup.mjs` 自动识别运行进程与 Windows / macOS / Linux 默认安装路径（支持 `--app-asar <path>`）；文件锁定时自动生成校验暂存包并拉起跨平台后台退出守卫（`apply-asar-on-exit.mjs`），正常关闭并重开 Antigravity 即可自动生效；Windows 下按需在 `~/.gemini/config/plugins/agy-buddy/agy-buddy-launch.cmd` 提供可选的第三方启动器透传包装器（绝不入库）。
- **核心/宿主隔离与 Agensi.io 独立 Skill**：`src/core/` 与 `src/antigravity/` 物理分层；`packages/codebuddy-cli-delegate/` 独立打包零依赖、未压缩可读 ESM 脚本（`inspect-buddy.mjs` / `run-buddy.mjs`）。

---

## 快速安装

### 前置条件
1. **Node.js >= 18.0.0**
2. **安装并登录 CodeBuddy CLI**：
   ```bash
   npm install -g @tencent-ai/codebuddy-code
   codebuddy --version
   codebuddy
   ```

### 方式一：一句话交给 Agent 自动安装（推荐）

向 Antigravity 对话框发送以下口令：

> **安装 agy-buddy，地址 https://github.com/yu-drpku/agy-buddy**

Agent 执行的唯一标准化装配流程：
```bash
git clone https://github.com/yu-drpku/agy-buddy.git
cd agy-buddy
npm install
node scripts/setup.mjs
```
- **自定义安装目录**：若 Antigravity 安装在非默认位置，可传 `node scripts/setup.mjs --app-asar "<path/to/app.asar>"`（或 `--app-dir "<app-root>"`）。
- **直启用户（默认）**：若执行时客户端处于打开状态并锁定了 `app.asar`，脚本会自动部署主插件与外部 `dock-widget.js`、生成校验暂存包并拉起一次性后台退出守卫；你只需正常退出再重新打开 Antigravity 即可自动合并生效（不会私自强关/重启客户端）。之后小窗迭代只需重新部署 `dock-widget.js`，**无需再次修改 `app.asar`**。
- **Windows 第三方启动器用户（可选）**：如需由外部启动器统一拉起，本机插件目录已按需生成纯 ASCII 包装器 `~/.gemini/config/plugins/agy-buddy/agy-buddy-launch.cmd`，可在启动器中将其设为启动目标以透传参数（`-- %*`）并在启动前自动合入暂存包；合入校验结果写入 `~/.gemini/antigravity/plugin_data/agy-buddy/last-patch-result.json`。
- **纯净卸载主界面小窗**（无损还原 `app.asar`、保留主插件与共存补丁并清理 `.staged`/`.bak`/状态文件）：
  ```bash
  node scripts/setup.mjs --uninstall
  ```

### 方式二：通过 AGY Market 安装或使用独立 Skill

- **AGY Market 安装主插件**：在 Antigravity 中打开 AGY Market，点击「链接添加」并输入 `https://github.com/yu-drpku/agy-buddy`，或执行：
  ```bash
  npx agy-market add https://github.com/yu-drpku/agy-buddy
  ```
- **Agensi.io / Claude Code / Cursor / Codex CLI 独立 Skill**：参见 [packages/codebuddy-cli-delegate/](./packages/codebuddy-cli-delegate/README.md)（零 MCP、零宿主注入、强制显式 `--cwd`）。

### 呼出控制台入口
- **内置小窗**：点击聊天输入框下方 **`AGY Buddy`** 按钮原地展开/收起（直连本机 `127.0.0.1` Sidecar，未启动时自动按需拉起）。
- **原生侧边栏 / 对话命令**：点击右上角 **`+ → Plugins → AGY Buddy`**，或在对话中输入 `/buddy-panel`。

---

## 核心特性与 MCP 工具

- **异步任务与会话续接**：超长结果自动截断并转存 `os.tmpdir()`；支持 `session_id` 多轮续接以复用上下文缓存。
- **动态模型目录与用量统计**：只读扫描 `~/.codebuddy` / `~/.workbuddy` 本地缓存，展示实时积分倍率与 `0x` 免费模型，统计累计实测积分与缓存命中率，支持本地参考余额校准。
- **工作区目录管理**：收藏常用项目路径与默认读写模式，只读浏览本机 `~/.codebuddy` 历史项目与近期会话 ID。

| 工具名 | 用途 |
| :--- | :--- |
| `buddy_health_check` | 检查 `codebuddy` CLI 安装、登录态、模型倍率摘要及可选 `hy4flash-free` 零积分探测 |
| `buddy_model_catalog` | 读取本机动态模型目录、实时积分倍率、限时活动、默认模型与实测用量统计 |
| `buddy_start_task` | 启动异步子代理任务（默认 `readonly`，支持 `session_id` 续接与默认模型） |
| `buddy_task_status` | 阻塞等待或查询任务进度、最近工具调用、实测积分与最终结果 |
| `buddy_cancel_task` | 安全中止运行中的子代理任务及其子进程树 |
| `buddy_list_tasks` | 列出持久化的当前及历史任务摘要与 `session_id` |

---

## 安全与最小权限边界

- **单向调度与凭据隔离**：仅支持 `主 Agent -> 本地 codebuddy CLI` 单向控制；子进程仅保留基础 OS 变量、代理变量及 `CODEBUDDY_*` / `WORKBUDDY_*` / `TENCENT_*` 配置变量，剥离所有宿主与云端密钥。
- **Hooks 生命周期护栏（`hooks.json`）**：`SessionStart` 注入零 Token 快捷入口；`PreToolUse` 默认仅放行严格 `readonly`，非只读或异常参数按 Fail-Closed 触发 `force_ask` 二次确认；`Stop` 在仍有存活子代理任务时阻止提前结束。
- **本地服务与前端防护**：Sidecar HTTP 服务严格绑定 `127.0.0.1`，校验 `Host`、`Origin`、`Sec-Fetch-Site` 与 `X-Sidecar-Token`；控制台与内置小窗前端保持零 `innerHTML`、零内联事件与严格 CSP。
- **外网端点说明**：仅控制台「设置 → 检查更新」按需访问 `registry.npmjs.org/@tencent-ai/codebuddy-code/latest` 与 `api.github.com/repos/yu-drpku/agy-buddy/releases/latest`；独立 Skill 零外网请求。

---

## 开发、测试与双轨打包

```bash
# 类型检查、全量构建、单元测试（含安全与 ASAR 挂载审计）与真实 MCP E2E 测试
npm test

# 一体化构建、部署并挂载主界面控制小窗
node scripts/setup.mjs

# 生成 Antigravity 插件归档 (.tar.gz / .zip + .sha256)
npm run pack:release

# 生成 Agensi.io 跨平台独立 Skill 归档 (.zip + .sha256)
npm run pack:skills
```

```text
agy-buddy/
├── plugin.json                        # Antigravity 插件清单 (v0.4.3)
├── mcp_config.json                    # Stdio MCP 配置 (${PLUGIN_ROOT}/dist/server.mjs)
├── hooks.json                         # 生命周期护栏 (SessionStart / PreToolUse / Stop)
├── assets/logo.svg                    # 插件图标
├── agents/buddy-runner.md             # 轻量轮询子代理
├── rules/AGENTS.md                    # 调度规范与权限约束
├── skills/                            # Antigravity 内置技能 (buddy-delegate / buddy-panel)
├── packages/codebuddy-cli-delegate/   # Agensi.io 跨平台独立 Skill 单包
├── sidecars/dashboard/                # 侧边栏控制台 (sidecar.json / main.mjs / index.html / dev/)
├── src/
│   ├── core/                          # 平台无关核心层 (args-builder / cli-exec / codebuddy-cli / env-filter / result-spill / stream-parser / local-catalog / local-projects / cli-entrypoints)
│   └── antigravity/                   # Antigravity 宿主适配层 (server / task-manager / hook-guard / sidecar-server / sidecar-bootstrap / shared-store / update-checker)
├── dist/                              # Antigravity 构建产物 (server.mjs / sidecar.mjs / hook-guard.mjs / dock-widget.js)
├── scripts/                           # setup.mjs / build.mjs / deploy-plugin.mjs / prelaunch-apply.mjs / apply-asar-on-exit.mjs / asar-patcher.mjs / workbench-widget.mjs / pack-release.mjs / pack-skills.mjs
└── tests/                             # 单元测试、安全审计与 MCP E2E 测试
```

## License

[MIT](./LICENSE)
