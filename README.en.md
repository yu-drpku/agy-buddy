# AGY Buddy

[中文文档](./README.md) | [Changelog](./CHANGELOG.md)

`agy-buddy` is a lightweight sub-agent delegation plugin for **Google Antigravity**: it delegates codebase search, cross-model review, and scoped engineering tasks to your local **CodeBuddy CLI** (`@tencent-ai/codebuddy-code`, sharing your WorkBuddy account and credits), prioritizing low-multiplier and `0x` free models (`hy4flash-free`) to cut main-conversation token consumption.

---

## What's New in v0.4.0 (vs. v0.3.0)

- **One-Command Unified Setup & In-Window Popover**: Added `node scripts/setup.mjs` to build, deploy to `~/.gemini/config/plugins/agy-buddy/`, and losslessly mount an inline `AGY Buddy` trigger pill and expandable control popover below the Antigravity input box (with `.agy-buddy.bak` backup, `--uninstall` removal, and coexistence with `antigravity-observer` & `AG_ZH`).
- **Core / Host Separation**: Decoupled platform-agnostic CLI execution into `src/core/` and Antigravity MCP/Hooks/Sidecar adapters into `src/antigravity/`.
- **Agensi.io Standalone Skill Package**: Physically isolated `packages/codebuddy-cli-delegate/` with unminified, readable, single-file standalone ESM scripts (`inspect-buddy.mjs` / `run-buddy.mjs`) and automated compliance checks in `npm run pack:skills`.
- **Cross-Site & Loopback Hardening**: Enforced `Sec-Fetch-Site` cross-site blocking on `/api/healthz` and all `/api/*` routes alongside `Host`, `Origin`, and `X-Sidecar-Token` verification.
- **Dual-Format Release Artifacts**: `npm run pack:release` emits both `.tar.gz` and `.zip` bundles (with `.sha256`), while `npm run pack:skills` outputs the Agensi.io `.zip`.

---

## Quick Installation

### Prerequisites
1. **Node.js >= 18.0.0**
2. **Install and sign in to CodeBuddy CLI**:
   ```bash
   npm install -g @tencent-ai/codebuddy-code
   codebuddy --version
   codebuddy
   ```

### Option 1: One-Sentence Auto Setup via Agent (Recommended)

Send this prompt to your Antigravity agent:

> **Install agy-buddy from https://github.com/yu-drpku/agy-buddy**

Standard setup steps executed by the agent:
```bash
git clone https://github.com/yu-drpku/agy-buddy.git
cd agy-buddy
npm install
node scripts/setup.mjs
```
- **Windows In-App Note**: Windows locks `app.asar` while Antigravity is running; `setup.mjs` completes plugin deployment and stages the patched archive so you can double-click **`双击完成小窗挂载.bat`** at the repo root to close Antigravity, apply the patch, verify, and relaunch.
- **Uninstall In-Window Widget** (keeps main plugin and coexisting patches intact):
  ```bash
  node scripts/setup.mjs --uninstall
  ```

### Option 2: AGY Market or Standalone Skill

- **AGY Market (Main Plugin Only)**: Open AGY Market in Antigravity, click **Add URL**, and paste `https://github.com/yu-drpku/agy-buddy`, or run:
  ```bash
  npx agy-market add https://github.com/yu-drpku/agy-buddy
  ```
- **Agensi.io / Claude Code / Cursor / Codex CLI Standalone Skill**: See [packages/codebuddy-cli-delegate/](./packages/codebuddy-cli-delegate/README.md) (zero MCP, zero host injection, explicit `--cwd` required).

### Opening the Dashboard
- **In-Window Popover**: Click the compact **`AGY Buddy`** pill below the chat input box to expand/collapse the inline control panel backed by loopback `127.0.0.1` (lazy-starting the Sidecar if needed).
- **Native Sidebar / Slash Command**: Pin via top-right **`+ → Plugins → AGY Buddy`**, or invoke `/buddy-panel`.

---

## Key Features & MCP Tools

- **Async Execution & Session Resume**: Truncates oversized outputs inline while spilling full text to `os.tmpdir()`; supports `session_id` continuation across turns.
- **Dynamic Model Catalog & Usage Stats**: Scans read-only `~/.codebuddy` / `~/.workbuddy` local cache files for real-time multipliers and `0x` free models, tracks measured credits and cache hit rates, and supports local reference budget calibration.
- **Workspace Management**: Pins project folders with default read/write modes and browses read-only `~/.codebuddy` history and recent session IDs.

| Tool | Purpose |
| :--- | :--- |
| `buddy_health_check` | Checks `codebuddy` CLI availability, login files, multiplier summary, and optional 0-credit live probe |
| `buddy_model_catalog` | Reads dynamic local model catalog, multipliers, active promotions, default model, and usage stats |
| `buddy_start_task` | Starts an async sub-agent task (`readonly` default, `session_id` resume, default model preference) |
| `buddy_task_status` | Polls or bounded-waits on task progress, recent activities, measured credits, and final output |
| `buddy_cancel_task` | Terminates a running sub-agent task and its process tree |
| `buddy_list_tasks` | Lists persisted active and historical task summaries and `session_id`s |

---

## Security & Minimal Permissions

- **One-Way Delegation & Env Stripping**: Strictly `Host Agent -> local codebuddy CLI`; child processes receive only OS essentials, proxy vars, and `CODEBUDDY_*` / `WORKBUDDY_*` / `TENCENT_*` config vars, stripping all host/cloud credentials.
- **Lifecycle Hooks (`hooks.json`)**: `SessionStart` injects a zero-token quick link; `PreToolUse` auto-allows strict `readonly` and enforces Fail-Closed `force_ask` confirmation on `write` or malformed arguments; `Stop` prevents premature turn exit while tasks are running.
- **Loopback Server & UI Hardening**: Sidecar binds strictly to `127.0.0.1`, validates `Host`, `Origin`, `Sec-Fetch-Site`, and `X-Sidecar-Token`; dashboard and inline widget use zero `innerHTML`, zero inline handlers, and strict CSP.
- **Outbound Endpoints**: Only manual update checks in Settings query `registry.npmjs.org/@tencent-ai/codebuddy-code/latest` and `api.github.com/repos/yu-drpku/agy-buddy/releases/latest`; standalone Skill scripts make zero network requests.

---

## Testing & Dual-Track Packaging

```bash
# Typecheck, build, run unit + security + ASAR tests, and run real MCP E2E tests
npm test

# All-in-one build, plugin deploy, and in-window widget mount
node scripts/setup.mjs

# Package Antigravity plugin archives (.tar.gz / .zip + .sha256)
npm run pack:release

# Package Agensi.io standalone Skill zip (.zip + .sha256)
npm run pack:skills
```

## License

[MIT](./LICENSE)
