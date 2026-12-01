# AGY Buddy · Antigravity 子代理插件

[English README](./README.en.md) | [更新日志](./CHANGELOG.md)

`agy-buddy`（**AGY Buddy**）是一个面向 **Google Antigravity** 的标准社区插件，让 Antigravity 能够把代码分析、交叉审查（Review）及受控开发任务委派给本机腾讯 **CodeBuddy CLI**（`@tencent-ai/codebuddy-code`）执行，并与 **WorkBuddy 桌面端共享同一套账号与积分额度**。

---

## 核心特性

1. **右侧光学集中看板（Sidecar UI，零改动宿主）**：
   - **零污染 `--bp-*` 光学视觉与四套 Obsidian Prism 调色板**：独立语义变量隔离宿主 `--vscode-*` 冲突；提供「自动 / 曜石 / 晶透」三态切换，`自动`态实时匹配宿主深浅与 Obsidian Prism 四套调色板（`obsidian` 曜石暗、`crystal` 晶透亮、`warm` 暖曜石、`alabaster` 雪花石膏）。
   - **整合式光学遥测 HUD 与清晰字阶**：正文 `13.5px`（中文行高 `1.58`）、全数值 `tabular-nums` 等宽对齐、带 `25%` 刻度线的光学缓存命中率计量条、光谱激活环，以及带纯 CSS 滑动指示条、ARIA 键盘导航和角标的 4-Tab 切换栏。
   - **已连接账号与个性化积分管控**：支持在「模型积分」Tab 快捷切换默认模型、一键切至 `0x` 免费模型（如 `hy4flash-free`）、查看今日 / 近 7 日 / 累计实测积分与免耗任务账本，并支持录入本地参考余额与预警百分比推算余量（云端账号总余额无本地 CLI 查询接口，仅作本地基线推算）。
   - **实时连接与零积分实测**：显示本机 `codebuddy` CLI 版本、登录态，支持一键零积分实测与异常态内联安装/登录引导卡（一键复制排查命令）。
   - **自适应轮询与实时任务监控**：运行中 `1.5s` / 空闲 `8s` / 页面隐藏暂停 / 异常退避轮询，按 key 增量更新 DOM 保持输入框焦点与滚动位；运行中任务支持 1 秒客户端平滑计时与一键中止，历史任务支持关键词实时搜索、状态筛选与 `session_id` 续接。
   - **项目文件夹管理 & 检查更新**：收藏常用目录（含默认读写模式与路径有效性检查）、只读浏览本机历史项目与近期会话 ID，并支持检查 CLI（npm）与插件 GitHub Release 更新。
2. **免额度快捷入口 & 原生调度器联动**：
   - **右侧栏常驻 & 独立窗**：通过 Antigravity 右上角 **`+ → Plugins → AGY Buddy`** 常驻打开（免对话零 Token），也可点击看板顶部 **`独立窗`** 在独立浏览器窗口查看。
   - **`SessionStart` 零 Token 顶部胶囊 & `/buddy-panel`**：开新对话自动出现一键打开看板与插件设置的胶囊，或通过 `/buddy-panel` 快速呼出。
   - **`hooks.json` 生命周期硬护栏**：`PreToolUse` 在 `mode: "write"` 时强制触发宿主确认弹窗（`readonly` 自动放行）；`Stop` 钩子在后台仍有运行中任务时阻止提前结束回合。
   - **`buddy-runner` 省 Token 子代理**：内置轻量级 Antigravity 子代理专门负责发起与轮询长任务，避免轮询过程膨胀主对话上下文。
3. **前端安全加固与开发预览工装**：
   - 看板前端全面采用安全 DOM 构建器与单一事件委托（零 `innerHTML`、零内联事件/样式）、基线 `<meta>` CSP（拦截外部域加载，同时保留 `'unsafe-inline'` 以兼容服务端注入启动负载）与 URL 协议白名单校验；内置零依赖本地多场景预览工装（`node sidecars/dashboard/dev/preview.mjs`，不进入发布打包白名单）。
   - 源码与 Release 归档保持通用配置、不含任何本机或个人路径；安装及运行时会在 Windows 上自动将已安装插件的 `sidecar.json` 绑定到当前 `node.exe`，不修改 Antigravity 宿主本身。

---

## 前置条件

1. **Node.js >= 18.0.0**（推荐 `18.20+`，与 `package.json` 一致）
2. **安装并登录 CodeBuddy CLI**（与 WorkBuddy 桌面端共用腾讯账号和积分）：
   ```bash
   npm install -g @tencent-ai/codebuddy-code
   codebuddy --version
   codebuddy
   ```
   首次运行 `codebuddy` 按终端提示完成扫码登录即可。

---

## 安装方式

### 方式一：通过 AGY Market 安装（推荐）
在 Antigravity 中打开 **AGY Market** 侧边栏，点击顶部「**链接添加**」，粘贴 `https://github.com/yu-drpku/agy-buddy`；或运行：
```bash
npx agy-market add https://github.com/yu-drpku/agy-buddy
```

### 方式二：源码本机安装
```bash
git clone https://github.com/yu-drpku/agy-buddy.git
cd agy-buddy
npm install
npm run install:local
```
安装脚本会把运行时文件复制到 `~/.gemini/config/plugins/agy-buddy/`，Antigravity 会在下一轮对话自动加载；点击 `[AGY Buddy](customization://agy-buddy)` 可管理插件，或通过右上角 `+ → Plugins → AGY Buddy` / `/buddy-panel` / `[AGY Buddy 光学看板](sidecar://agy-buddy/dashboard/)` 打开右侧看板。

---

## 提供的 MCP 工具

| 工具名 | 说明 |
| :--- | :--- |
| `buddy_health_check` | 检查 `codebuddy` CLI 安装、登录态、模型倍率摘要及可选零积分实时探测 |
| `buddy_model_catalog` | 读取本机动态同步的模型目录、实时积分倍率、限时活动、默认模型与实测统计 |
| `buddy_start_task` | 启动异步子代理任务（默认 `readonly`，支持 `session_id` 续接与默认模型） |
| `buddy_task_status` | 阻塞等待或查询任务进度、最近工具调用、实测积分与最终结果 |
| `buddy_cancel_task` | 安全中止运行中的子代理任务及其子进程树 |
| `buddy_list_tasks` | 列出持久化的当前及历史任务摘要与 `session_id` |

---

## 跨平台独立 Skill（Agensi.io / Claude Code / Cursor / Copilot）

除了面向 Antigravity 的完整插件外，本仓库还在 [packages/codebuddy-cli-delegate/](./packages/codebuddy-cli-delegate/README.md) 提供可独立上架 **Agensi.io** 的跨平台单包 Skill（由同一套 `src/core/` 核心源码构建，零运行期第三方依赖）：

- **根结构严格合规**：`codebuddy-cli-delegate/SKILL.md` + `scripts/inspect-buddy.mjs` + `scripts/run-buddy.mjs` + `references/`
- **显式路径与工作区隔离**：脚本通过 `<skill-dir>/scripts/*.mjs` 绝对位置调用，强制要求显式传入 `--cwd <target-project-dir>`；超长终态结果自动截断并落盘至系统临时目录 `os.tmpdir()`（不写入用户项目目录）。
- **零自主外网请求**：独立 Skill 脚本内不含任何更新检查或遥测请求，仅通过本机已认证的 `codebuddy` CLI 单向执行任务。

---

## 安全边界与最小权限声明

- **单向调度 & 凭据隔离**：严格 `主 Agent -> 本地 codebuddy CLI` 单向控制；子进程仅透传关键 OS 变量（`SystemRoot`/`COMSPEC`/`USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TEMP`/`TMP`/`PATH`/`HOME`）、代理变量（`HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY`）及 `CODEBUDDY_*`/`WORKBUDDY_*`/`TENCENT_*` 变量，主动剥离宿主/云端密钥。
- **最小命令白名单**：独立 Skill 仅运行 `node "<skill-dir>/scripts/inspect-buddy.mjs"` 与 `node "<skill-dir>/scripts/run-buddy.mjs"`（内部只调用 `codebuddy`）；Antigravity 插件额外运行 `dist/server.mjs`、`sidecars/dashboard/main.mjs`、`dist/hook-guard.mjs` 及取消任务时的 `taskkill`（Windows）。
- **外网端点说明**：仅 Antigravity Sidecar 看板中的「检查更新」功能访问只读公共元数据端点 `https://registry.npmjs.org/@tencent-ai/codebuddy-code/latest` 与 `https://api.github.com/repos/yu-drpku/agy-buddy/releases/latest`；独立 Skill 零外网请求。

---

## 开发、测试与双轨打包

```bash
# 运行类型检查、全量打包、单元测试（含核心安全/Hooks/Sidecar/动态目录/隐私与Skill合规审计）及真实 MCP E2E 测试
npm test

# 1. 生成 Antigravity / AGY Market 插件归档 (.tar.gz + .sha256)
npm run pack:release

# 2. 生成 Agensi.io 跨平台独立 Skill 归档 (.zip + .sha256)
npm run pack:skills
```

---

## 目录结构

```text
agy-buddy/
├── plugin.json                        # Antigravity 插件清单
├── mcp_config.json                    # Stdio MCP 配置 (${PLUGIN_ROOT}/dist/server.mjs)
├── hooks.json                         # SessionStart 胶囊 / PreToolUse Fail-Closed 强确认 / Stop 防早退
├── assets/logo.svg                    # 光学棱镜图标
├── agents/buddy-runner.md             # Antigravity 省 Token 专职派单轮询子代理
├── rules/AGENTS.md                    # Antigravity 常驻调度与安全护栏规则
├── skills/                            # Antigravity 插件内技能 (buddy-delegate / buddy-panel)
├── packages/codebuddy-cli-delegate/   # Agensi.io 跨平台独立 Skill 单包 (SKILL.md / scripts / references / README.md)
├── sidecars/dashboard/                # 原生右侧光学看板 (sidecar.json / main.mjs / index.html / dev/)
├── src/
│   ├── core/                          # 平台无关核心层 (args-builder / codebuddy-cli / env-filter / result-spill / stream-parser / local-catalog / cli-entrypoints)
│   └── antigravity/                   # Antigravity 宿主适配层 (server / task-manager / hook-guard / sidecar-server / shared-store / update-checker)
├── dist/                              # Antigravity esbuild 产物 (server.mjs / sidecar.mjs / hook-guard.mjs)
├── scripts/                           # build.mjs / install-local.mjs / pack-release.mjs / pack-skills.mjs
└── tests/                             # 单元测试、核心安全审计、Skill 合规校验与真实 MCP E2E 测试
```

## License

[MIT](./LICENSE)
