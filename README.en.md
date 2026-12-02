# AGY Buddy · CodeBuddy CLI Sub-Agent Plugin

[中文文档](./README.md) | [Changelog](./CHANGELOG.md)

`agy-buddy` (**AGY Buddy**) is a **Google Antigravity** plugin that delegates codebase exploration, cross-model code reviews, and scoped engineering tasks to your local **CodeBuddy CLI** (`@tencent-ai/codebuddy-code`), sharing your **WorkBuddy / CodeBuddy** account and credits (including `0x` free models) to reduce main-conversation token usage.

---

## Key Capabilities

1. **Async Sub-Agent Delegation & Context Isolation**
   - Delegates long-running tasks via `buddy_start_task` / `buddy_task_status` or the built-in `buddy-runner` subagent so polling never bloats the main conversation window.
   - Supports multi-round `session_id` continuation to avoid re-scanning repositories; oversized terminal outputs are truncated inline and spilled to `os.tmpdir()` for on-demand inspection.
2. **`hooks.json` Lifecycle Guardrails**
   - `SessionStart`: Injects a zero-token top pill linking directly to the Sidecar Dashboard, plugin settings, and `/buddy-panel`.
   - `PreToolUse`: Automatically allows strict `readonly` tasks while enforcing Fail-Closed host confirmation (`force_ask`) for any non-readonly mode or malformed arguments.
   - `Stop`: Prevents premature turn completion while background sub-agent tasks remain `running`.
3. **Model Multipliers & Usage Management**
   - Scans read-only `~/.codebuddy` / `~/.workbuddy` local cache files to surface supported models, real-time credit multipliers, active promotions, and `0x` free models.
   - Supports one-click default model switching, prioritizing `0x` free models (`hy4flash-free`), viewing zero-credit runs and measured credit/token usage logs, and calibrating a local reference budget threshold.
4. **Native Sidecar Dashboard (`sidecars/dashboard/`)**
   - Isolated `--bp-*` CSS tokens protect contrast and layout from host `--vscode-*` variable collisions; supports Auto / Dark / Light switching plus fine-grained palette selection in Settings.
   - Adaptive polling (`1.5s` active / `8s` idle / hidden-tab pause / backoff) with keyed DOM reconciliation to preserve focus, drafts, and scroll positions, plus standalone browser pop-out support.
   - Zero `innerHTML`, zero inline event/style attributes, `<meta>` and per-response nonce CSP, loopback `Host` checks, and `X-Sidecar-Token` authentication.
5. **Cross-Platform Standalone Skill**
   - Includes [packages/codebuddy-cli-delegate/](./packages/codebuddy-cli-delegate/README.md) for **Agensi.io**, Claude Code, Cursor, GitHub Copilot, and Codex CLI with zero MCP dependencies.

---

## Quick Start

### Prerequisites
1. **Node.js >= 18.0.0** (recommended `18.20+`, matching `package.json`)
2. **Install and sign in to CodeBuddy CLI**:
   ```bash
   npm install -g @tencent-ai/codebuddy-code
   codebuddy --version
   codebuddy
   ```

### Installation

#### Option 1: Via AGY Market (Recommended)
Open **AGY Market** in Antigravity, click **Add URL**, and paste `https://github.com/yu-drpku/agy-buddy` — or run:
```bash
npx agy-market add https://github.com/yu-drpku/agy-buddy
```

#### Option 2: From Source
```bash
git clone https://github.com/yu-drpku/agy-buddy.git
cd agy-buddy
npm install
npm run install:local
```

### Opening the Dashboard (Zero Chat Tokens)
- Pin directly via Antigravity top-right **`+ → Plugins → AGY Buddy`** (or open a standalone browser window using **`独立窗`**).
- Click the zero-token `[打开控制台](sidecar://agy-buddy/dashboard/)` pill at session start, or invoke `/buddy-panel`.

---

## MCP Tools

- `buddy_health_check`: Checks CLI installation, login files, real-time multiplier summary, and optional 0-credit live auth probe.
- `buddy_model_catalog`: Returns dynamic local model catalog, real-time multipliers, active promotions, default model preference, and usage log.
- `buddy_start_task`: Launches an async sub-agent task (`readonly` default, `session_id` resume, default model preference).
- `buddy_task_status`: Polls or bounded-waits on a task (`wait_seconds` up to 25s) with live tool activities and final result.
- `buddy_cancel_task`: Terminates a running task and its process tree.
- `buddy_list_tasks`: Lists persisted current and historical task summaries.

---

## Sidecar Dashboard Features

- **Tasks**: Track live elapsed durations, recent tool activity, and task cancelation; search history by keyword, filter by status, copy `session_id` resume snippets, and clear finished records.
- **Models & Credits**: Switch default models or switch to a `0x` free model in one click, inspect zero-credit runs and measured credit/token rankings, and configure local reference balance thresholds (cloud account balance is not exposed by the CLI).
- **Workspaces**: Pin project folders with default read/write mode and directory validation, and browse read-only `~/.codebuddy` projects and recent session IDs.
- **Settings**: Switch theme modes and palettes (Auto / Dark / Soft Light / Warm Dark), inspect plugin/CLI versions and data paths, and manually check npm / GitHub Release updates.

---

## Standalone Cross-Platform Skill (Agensi.io / Claude Code / Cursor / Copilot)

Built from the same `src/core/` modules with zero runtime dependencies in [packages/codebuddy-cli-delegate/](./packages/codebuddy-cli-delegate/README.md):

- **Strict Open `SKILL.md` Layout**: `codebuddy-cli-delegate/SKILL.md`, `scripts/inspect-buddy.mjs`, `scripts/run-buddy.mjs`, and `references/`.
- **Explicit Skill Path & `--cwd`**: Resolves scripts from the Skill directory without assuming shell `cwd`, requires explicit `--cwd <target-project-dir>`, and spills oversized outputs exclusively to `os.tmpdir()`.
- **Zero Autonomous Outbound Network**: Standalone Skill scripts make zero `fetch()` calls.

---

## Security & Minimal Permissions

- **Strict One-Way Delegation & Env Isolation**: Only drives `Host Agent -> local codebuddy CLI`; never accesses host OAuth tokens. Subprocesses receive only essential OS variables (`SystemRoot` / `COMSPEC` / `USERPROFILE` / `APPDATA` / `LOCALAPPDATA` / `TEMP` / `TMP` / `PATH` / `HOME`), proxy settings (`HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / `NO_PROXY`), and `CODEBUDDY_*` / `WORKBUDDY_*` / `TENCENT_*` variables while stripping host and cloud secrets.
- **Minimal Command Allow List**: `node "<skill-dir>/scripts/inspect-buddy.mjs"` and `node "<skill-dir>/scripts/run-buddy.mjs"` (invoking local `codebuddy` only); the full Antigravity plugin additionally runs `dist/server.mjs`, `sidecars/dashboard/main.mjs`, `dist/hook-guard.mjs`, and Windows `taskkill` on explicit task cancelation.
- **Outbound Update Endpoints**: Only manual update checks inside the Antigravity Settings tab query read-only endpoints (`registry.npmjs.org/@tencent-ai/codebuddy-code/latest` and `api.github.com/repos/yu-drpku/agy-buddy/releases/latest`); standalone Skill scripts make zero outbound HTTP calls.
- **Cross-Platform Distribution**: Zero hardcoded machine paths in source or release archives; Windows `sidecar.json` and `hooks.json` self-heal cleanly inside the installed plugin directory without modifying Antigravity itself.

---

## Testing & Dual-Track Packaging

```bash
# Typecheck, build plugin + skill scripts, run unit tests + security/skill audits + real MCP E2E tests
npm test

# Build AGY-Market-compatible Antigravity plugin tarball (.tar.gz + .sha256)
npm run pack:release

# Build Agensi.io standalone cross-platform Skill zip (.zip + .sha256)
npm run pack:skills
```

## License

[MIT](./LICENSE)
