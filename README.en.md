# AGY Buddy · Antigravity Sub-Agent Plugin

[中文文档](./README.md) | [Changelog](./CHANGELOG.md)

`agy-buddy` (**AGY Buddy**) is a standard **Google Antigravity** plugin that delegates code analysis, cross-model reviews, and scoped engineering tasks to your local Tencent **CodeBuddy CLI** (`@tencent-ai/codebuddy-code`), sharing your existing **WorkBuddy / CodeBuddy** account and credits.

---

## Key Features

- **Native Right-Sidebar Optical Dashboard (`sidecars/dashboard/`)**:
  - **Zero-Pollution `--bp-*` Tokens & 4 Obsidian Prism Palettes**: Completely isolated from host `--vscode-*` overrides; 3-state theme switcher (`Auto / Obsidian / Crystal`) automatically tracking host `themeType` and Obsidian Prism palettes (`obsidian`, `crystal`, `warm`, `alabaster`).
  - **Unified Optical Telemetry HUD & Readable Typography**: `13.5px` base typography with `tabular-nums`, integrated optical cache-hit vial with 25% scale ticks, prismatic conic activity orb, and a sliding ARIA keyboard-navigable tab bar with live badges.
  - **Connected Account & Personalized Credit Controls**: Quick default model switcher, one-click switch to a `0x` free model (such as `hy4flash-free`), Today / 7-Day / Total measured credit & free-run ledger, and local reference balance / budget warning calibration (clearly noting cloud balance is not exposed by the local CLI).
  - **Live CLI Status, Auth Probe & Diagnostics**: Displays installed CLI version, login status, optional 0-credit live connectivity probes (`hy4flash-free`), and inline actionable setup guidance when CLI/login is missing.
  - **Adaptive Polling & Task Monitor**: `1.5s` active / `8s` idle / hidden-tab pause / backoff polling with keyed DOM reconciliation (preserving input focus, drafts, and scroll positions), 1s client elapsed ticker, live history search, cross-process cancellation, and `session_id` resume snippets.
  - **Project Folders & Update Checker**: Pinned project manager + read-only browser of local `~/.codebuddy` projects and recent sessions, plus npm/GitHub Release update checks.
- **Zero-Token Entrypoints & Native Guardrails**:
  - **Persistent Aux Pane & Pop-Out**: Pin directly via Antigravity top-right **`+ → Plugins → AGY Buddy`** (zero chat tokens) or open a standalone browser window with **`独立窗`**.
  - **`SessionStart` Zero-Token Pill & `/buddy-panel`**: Displays a clickable dashboard & settings pill at session start without consuming model tokens, plus `/buddy-panel`.
  - **`hooks.json` Guardrails**: `PreToolUse` requires host confirmation (`force_ask`) for `mode: "write"` (auto-allowing `readonly`), and `Stop` prevents ending a turn while tasks are still running.
  - **`buddy-runner` Subagent**: Lightweight Antigravity subagent that handles long polling loops outside the main conversation context to save tokens.
- **Frontend Security Hardening & Cross-Platform Distribution**:
  - Zero `innerHTML`, zero inline event/style attributes, baseline `<meta>` CSP (blocking external origins while retaining `'unsafe-inline'` for server-injected boot payloads), safe DOM builder & single event delegation, plus a zero-dependency dev preview harness (`node sidecars/dashboard/dev/preview.mjs`, excluded from release tarballs).
  - Zero hardcoded machine paths in source or release tarballs; Windows `sidecar.json` self-heals automatically to the user's `node.exe` during install or first run without modifying Antigravity itself.

---

## Prerequisites

1. **Node.js >= 18.0.0** (recommended `18.20+`, matching `package.json`)
2. **Install and sign in to CodeBuddy CLI**:
   ```bash
   npm install -g @tencent-ai/codebuddy-code
   codebuddy --version
   codebuddy
   ```

---

## Installation

### Option 1: Via AGY Market (Recommended)
Open **AGY Market** in Antigravity, click **Add URL**, and paste `https://github.com/yu-drpku/agy-buddy` — or run:
```bash
npx agy-market add https://github.com/yu-drpku/agy-buddy
```

### Option 2: From Source
```bash
git clone https://github.com/yu-drpku/agy-buddy.git
cd agy-buddy
npm install
npm run install:local
```

---

## MCP Tools

- `buddy_health_check`: Checks CLI installation, login files, real-time multiplier summary, and optional 0-credit live auth probe.
- `buddy_model_catalog`: Returns dynamic local model catalog, real-time multipliers, active promotions, default model preference, and measured usage stats.
- `buddy_start_task`: Launches an async sub-agent task (`readonly` default, `session_id` resume, default model preference).
- `buddy_task_status`: Polls or bounded-waits on a task (`wait_seconds` up to 25s) with live tool activities and final result.
- `buddy_cancel_task`: Terminates a running task and its process tree.
- `buddy_list_tasks`: Lists persisted current and historical task summaries.

---

## Standalone Cross-Platform Skill (Agensi.io / Claude Code / Cursor / Copilot)

Beyond the full Antigravity plugin, [packages/codebuddy-cli-delegate/](./packages/codebuddy-cli-delegate/README.md) packages a standalone cross-platform Skill built from the exact same `src/core/` source modules (zero runtime dependencies):

- **Strict Open `SKILL.md` Layout**: `codebuddy-cli-delegate/SKILL.md`, `scripts/inspect-buddy.mjs`, `scripts/run-buddy.mjs`, and `references/`.
- **Explicit Skill Path & `--cwd`**: Resolves scripts from the Skill directory without assuming shell `cwd`, requires explicit `--cwd <target-project-dir>`, and spills oversized outputs exclusively to `os.tmpdir()`.
- **Zero Autonomous Outbound Network**: Update checks stay strictly in the Antigravity Sidecar UI (`registry.npmjs.org` and `api.github.com` read-only checks); standalone Skill scripts make zero `fetch()` calls.

---

## Security & Minimal Permissions

- **Strict One-Way Delegation & Env Isolation**: Subprocesses inherit only minimal OS essentials (`SystemRoot`/`COMSPEC`/`USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TEMP`/`TMP`/`PATH`/`HOME`), proxy settings (`HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY`), and `CODEBUDDY_*`/`WORKBUDDY_*`/`TENCENT_*` variables while stripping host/cloud keys.
- **Minimal Command Allow List**: `node "<skill-dir>/scripts/inspect-buddy.mjs"` and `node "<skill-dir>/scripts/run-buddy.mjs"` (invoking local `codebuddy` only); the full Antigravity plugin additionally runs `dist/server.mjs`, `sidecars/dashboard/main.mjs`, `dist/hook-guard.mjs`, and Windows `taskkill` on explicit task cancelation.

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
