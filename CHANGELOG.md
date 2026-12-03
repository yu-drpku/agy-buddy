# Changelog

## [0.4.3] - 2026-12-03

### 架构升级与开源通用化（Thin Loader + 独立兜底挂载 + 单一指针委托）
- **`app.asar` 瘦身为 17 行 Thin Loader + 外部 `dock-widget.js` 热更新解耦**：
  - 主进程桥接新增 `agy-buddy:get-dock-widget`（受 `isNonSymlinkFile` 校验），`dist/preload.js` 仅保留 ~17 行静态加载块（`AGY_BUDDY_WIDGET_BEGIN/END`），完整 UI 与交互迁至 `~/.gemini/config/plugins/agy-buddy/dock-widget.js`，后续升级小窗无需再修改 `app.asar`。
- **纯净宿主独立挂载兜底（脱离伴生插件依赖）**：
  - 保留与 `#gemini-neko-stats-bar` 等共存组件的无损并排；若目标机器未安装任何观察窗插件，自动挂载到 `[data-testid="agent-input-box"]` / 输入容器下方；在欢迎页或无输入容器视图中自动退避挂载至右下角克制悬浮入口（`.is-floating-fallback`），并在输入框出现后无缝迁移回内联位置。
- **单一捕获阶段指针事件委托 & 零子节点替换**：
  - 触发按钮带 `data-agy-buddy-trigger="1"`（子元素加 `pointer-events: none`，仅原地更新 `.ab-meta` `textContent`，禁止调用 `replaceChildren()`），弹窗带 `data-agy-buddy-popover="1"`；由 `window.__AGY_BUDDY_DOCK_ABORT__` 管控单一 `document` 捕获 `pointerdown` 与 `click` 拦截器，`setOpen(next)` 纯同步切显隐（`z-index: 2147483200`，支持 `Esc`），Sidecar 探活全部在展开后异步执行。
- **跨平台通用装配、直启默认闭环与可选启动器包装器**：
  - 彻底移除中文名 `.bat`；`scripts/setup.mjs` 支持跨平台（Windows / macOS / Linux）进程与默认路径探测及显式 `--app-asar <path>`；客户端运行锁文件时自动生成 `.staged` 并拉起纯 ASCII 退出守卫（`scripts/apply-asar-on-exit.mjs`），用户正常关闭重开客户端即可生效。
  - Windows 下按需在本机插件运行目录生成可选 `agy-buddy-launch.cmd` 与零依赖 `prelaunch-apply.mjs`（不提交进 Git 仓库），供第三方启动器按需配置透传（`-- %*`）并写 `last-patch-result.json`。
  - 增强 `node scripts/setup.mjs --uninstall`，无损还原 `app.asar` 并彻底清理 `.staged`、`.bak`、`launcher-target.json`、`last-patch-result.json` 与 `exit-watcher.json`。
- **单元测试补强**：新增无 `#gemini-neko-stats-bar` 纯净宿主（含无输入容器退避挂载与迁移）、`--app-asar` 参数与 `--uninstall` 状态文件全清、以及前置启动/退出自动合入校验测试。

## [0.4.2] - 2026-12-03

### 修复与架构重构（Dock Interaction Rewrite）
- **版本与构建指纹可见性校验**：在注入脚本（主进程与渲染进程）及弹窗底栏/按钮悬浮提示中写入版本号与 8 位构建哈希指纹（`v0.4.2 · build <hash>`），并在控制台输出 `[AGY Buddy Dock] loaded v0.4.2 (<hash>)` / `[AGY Buddy Main] loaded v0.4.2 (<hash>)` 单行启动日志，便于重装/重启后核验真实重载状态。
- **单一状态源 + 同步乐观切换 (`createDockController`)**：
  - 废除等待 Sidecar 探活完成后再展开的旧写法；建立单一 `isOpen` 状态源与 `setOpen(nextOpen)` / `toggleOpen()` 入口，点击按钮当前帧立即同步展开/收起，异步请求通过递增 `openToken` 隔离校验，杜绝关窗后过期回调重新弹开或旧请求阻塞重开。
- **统一指针事件模型与防重绑防竞态**：
  - 触发按钮统一在主键 `pointerdown`（`button === 0`）执行 `preventDefault()` + `stopPropagation()` 瞬时切换（并兼容 `detail === 0` 键盘回车触发）；`window` 捕获阶段全局外部点击关闭通过 `event.composedPath()` 显式排除触发按钮与弹窗自身，消除先关后开竞态。
  - 引入 `window.__AGY_BUDDY_DOCK_CONTROLLER__` 单例与 `AbortController` 生命周期管理，`MutationObserver` 仅在宿主 DOM 销毁重绘时重新挂载节点，绝不重复注册全局监听器；同步维护按钮 `aria-expanded` 与激活高亮样式，支持 `Esc` 一键收起。
- **常驻保活 + 平滑 CSS 过渡**：收起时保留弹窗 DOM 不销毁，采用固定顶层（`z-index: 2147483200`）的 `opacity`、`transform`、`visibility` 与 `pointer-events: none` 过渡动画（`160ms cubic-bezier(0.2, 0, 0, 1)`，支持 `prefers-reduced-motion`），展开前与 `resize` 时按视口边界自动重算坐标。
- **交互状态机单元测试**：在 `tests/workbench-setup.test.ts` 中新增针对连续开关、自身点击抗外部关闭竞争、外部/Esc 收起与 DOM 保活、`openToken` 异步回调丢弃及重复初始化去重的完整状态机测试。

## [0.4.1] - 2026-12-03

### 修复（Bug Fixes）
- **冷启动点击控制小窗无反应回归修复**：
  - **陈旧 `sidecar-runtime.json` 验活与自动清理**：主进程桥接 `readRuntime()` / `ensureSidecarRunning()` 新增 PID 存活检查（`isPidAlive`）与 `/api/healthz` 探活；发现死 PID、失效状态文件或不可达端口时立即清理陈旧 `sidecar-runtime.json` 并重置 `cachedBootToken`，防止冷启动轮询持续命中旧端口或缓存失效 Token。
  - **进程拉起诊断与无静默失败**：捕获 Sidecar 启动前 stderr 摘要，修复主 `node` 进程非 `ENOENT` 早退时未回退/空转等待的缺陷；移除小窗点击、模型切换、任务中止、独立窗打开及 `boot` 路径的静默失败，改在按钮及弹窗内展示清晰错误提示与 **「重试」** 按钮，拉起期间显示 `连接中...` 状态。
  - **弹窗顶层隔离、防脱离与视口定位裁剪**：将 `#agy-buddy-popover` 提升至顶层 `z-index: 2147483200`，在 `togglePopover()` / `renderPopover()` 中引入 `ensurePopoverMounted()` 保证随时挂载回 `document.body`；为按钮绑定幂等去重标识（`dataset.abBound`）防止 DOM 重建后失效或重复绑定；重构 `positionPopover()` 自动根据上下空间与视口边界（`12px` 安全边距）定位，避免极端窗口高度下弹窗被裁出视口顶部。
- **回归测试补强**：在 `tests/workbench-setup.test.ts` 中新增 `createSidecarLifecycleManager` 单元测试，覆盖缺失 `sidecar-runtime.json`、死 PID 清理、不可达端口与 Token 刷新、并发防重入锁及早退 stderr 透传场景。

## [0.4.0] - 2026-12-02

### Added & Changed
- **Unified One-Command Setup & In-Window Control Popover**:
  - Added `scripts/setup.mjs` (plus `scripts/deploy-plugin.mjs`, `scripts/asar-patcher.mjs`, `scripts/workbench-widget.mjs`, and Windows helper `双击完成小窗挂载.bat`) to build, deploy to `~/.gemini/config/plugins/agy-buddy/`, and losslessly mount an inline `AGY Buddy` trigger pill and expandable control popover below the Antigravity chat input box.
  - Uses isolated `AGY_BUDDY_WIDGET_BEGIN` / `AGY_BUDDY_WIDGET_END` marker blocks, automatic `.agy-buddy.bak` backup, ASAR SHA-256 integrity recalculation, zero `innerHTML`, and `--uninstall` clean removal while preserving coexisting patches (`antigravity-observer`, `AG_ZH`, `agy-meme-stickers`).
- **Core / Host Layer Isolation & Agensi.io Standalone Skill**:
  - Split platform-independent runtime into `src/core/` (`args-builder`, `cli-exec`, `codebuddy-cli`, `env-filter`, `local-catalog`, `local-projects`, `result-spill`, `stream-parser`) and Antigravity adapter into `src/antigravity/`.
  - Added standalone zero-dependency Skill package at `packages/codebuddy-cli-delegate/` (`SKILL.md`, `references/`, unminified standalone `inspect-buddy.mjs` & `run-buddy.mjs`) and isolated `npm run pack:skills` packager.
- **Dashboard Refinement & Cross-Site Hardening**:
  - Simplified `sidecars/dashboard/index.html` copy and layout, fixed local `~/.codebuddy` workspace path encoding, and kept strict nonce CSP + zero `innerHTML`.
  - Hardened `src/antigravity/sidecar-server.ts` so `/api/healthz` and all `/api/*` endpoints reject `Sec-Fetch-Site: cross-site` and non-same-origin mutating requests alongside `X-Sidecar-Token` and loopback `Host` checks.
  - Updated `scripts/pack-release.mjs` to emit both `.tar.gz` and `.zip` release bundles alongside `.sha256` checksums.
- **Security & Compliance Test Coverage**:
  - Added `tests/core-security.test.ts`, `tests/workbench-setup.test.ts`, and Agensi.io compliance assertions in `tests/security-audit.test.ts` (non-minified ESM, zero host-injection leakage, isolated temp-dir `--help` execution, and zero local path/credential leaks).

## [0.3.0] - 2026-11-28

### Added & Changed
- **Unified Brand & Identifier (`agy-buddy` / `AGY Buddy`)**:
  - Standardized plugin name (`agy-buddy`), MCP server (`buddy`), MCP tools (`buddy_health_check`, `buddy_model_catalog`, `buddy_start_task`, `buddy_task_status`, `buddy_cancel_task`, `buddy_list_tasks`), skills (`buddy-delegate`, `buddy-panel`), subagent (`buddy-runner`), and data directory (`plugin_data/agy-buddy`).
- **Fixed Windows Sidecar Startup Crash (Zero Host Modifications)**:
  - Kept generic `"node"` in source & release tarballs, patched installed `sidecar.json` dynamically with `process.execPath` inside `scripts/install-local.mjs`, and added runtime self-healing (`sidecar-bootstrap.ts`) for AGY Market / GitHub installs on Windows.
- **Zero-Injection Quick Dashboard Entrypoints**:
  - Added `SessionStart` zero-token inline user pill (`metadata.user_markdown`) and `/buddy-panel` slash-command skill alongside the Auxiliary Pane `+` view.
- **Security & Privacy Audit**:
  - Scrubbed all machine/workspace-specific strings across source, UI, docs, and tests; added automated `tests/security-audit.test.ts` and installer-time migration from legacy `agy-workbuddy`.

## [0.2.0] - 2026-11-27

### Added
- Native right-sidebar dashboard (`sidecars/dashboard/`), dynamic local model catalog & credit multiplier parser (`local-catalog.ts`), shared `${PLUGIN_DATA}` persistence (`shared-store.ts`), lifecycle `hooks.json` guardrails, subagent runner, and AGY Market release packager.

## [0.1.0] - 2026-11-27

### Added
- Initial release with MCP stdio server, `readonly`/`write` isolation, and `session_id` multi-turn resume.
