# codebuddy-cli-delegate

Cross-platform Agent Skill for safely delegating codebase analysis, second-opinion code reviews, model/credit inspection, and explicit-consent edits to a locally installed Tencent **CodeBuddy CLI** (`@tencent-ai/codebuddy-code`, sharing account & credits with **WorkBuddy**).

> 中文说明：`codebuddy-cli-delegate` 是遵循开放 `SKILL.md` 规范的跨平台独立 Skill，可直接在 Claude Code、Cursor、GitHub Copilot、Codex CLI、Gemini CLI 等主流 Agent 中安装使用；不绑定 Antigravity、不含自主外网请求、所有脚本均零第三方运行时依赖。

---

## Prerequisites / 前置依赖

1. **Node.js >= 18.0.0** (`18.20+` recommended)
2. **CodeBuddy CLI installed and authenticated**:
   ```bash
   npm install -g @tencent-ai/codebuddy-code
   codebuddy --version
   codebuddy   # sign in once interactively
   ```

---

## Cross-Platform Installation / 跨平台安装路径

Copy or extract the `codebuddy-cli-delegate/` folder directly so `<skills-root>/codebuddy-cli-delegate/SKILL.md` sits at the Skill root (no extra nested directory):

| Agent / Tool | Project-Scoped Path | User-Global Path |
|---|---|---|
| **Claude Code** | `.claude/skills/codebuddy-cli-delegate/` | `~/.claude/skills/codebuddy-cli-delegate/` |
| **Cursor** | `.cursor/skills/codebuddy-cli-delegate/` | `~/.cursor/skills/codebuddy-cli-delegate/` |
| **GitHub Copilot** | `.github/skills/codebuddy-cli-delegate/` | `~/.copilot/skills/codebuddy-cli-delegate/` |
| **OpenAI Codex CLI** | `.agents/skills/codebuddy-cli-delegate/` | `~/.codex/skills/codebuddy-cli-delegate/` |
| **Gemini CLI / AGY** | `.gemini/skills/codebuddy-cli-delegate/` | `~/.gemini/skills/codebuddy-cli-delegate/` |

---

## Security & Minimal Permission Declaration / 安全与最小权限声明

- **Strict One-Way Delegation**: Only drives `Host Agent -> local codebuddy CLI`. Never invokes host agents back (`agy -p`, etc.) and never reads or proxies host OAuth/API credentials.
- **Zero Autonomous Outbound Network Requests**: `scripts/inspect-buddy.mjs` and `scripts/run-buddy.mjs` contain **zero** HTTP update/telemetry calls (`fetch`). Only your locally authenticated `codebuddy` binary communicates with its configured backend when executing a task or `--probe-auth`.
- **Minimal Command Allow List**:
  - `node "<skill-dir>/scripts/inspect-buddy.mjs"` (read-only environment & local model cache check)
  - `node "<skill-dir>/scripts/run-buddy.mjs" --cwd "<project-dir>" ...` (default `--mode readonly`, prompts sent via `stdin`, `--mode write` blocked unless `--confirm-write` is explicitly supplied)
- **Minimal Environment Forwarding**: Child `codebuddy` processes receive only essential OS variables (`SystemRoot`/`COMSPEC`/`USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TEMP`/`TMP`/`PATH`/`HOME`), proxy variables (`HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY`), and `CODEBUDDY_*`/`WORKBUDDY_*`/`TENCENT_*` variables. Host secrets (`GOOGLE_*`, `GEMINI_*`, `AWS_*`, `GITHUB_TOKEN`, `ANTIGRAVITY_*`, etc.) are stripped.
- **Temp-Dir Output Spill**: When task output exceeds `--max-output-chars` (default `12000`), complete output is written strictly inside `os.tmpdir()` (`fullResultPath`), never inside the user's project directory.

---

## Typical Input & Output Examples / 典型输入输出示例

### 1. Inspect Local CLI & Free (`0x`) Models
```bash
node "<skill-dir>/scripts/inspect-buddy.mjs" --only-free
```
```json
{
  "ready": true,
  "installed": true,
  "loginDetected": true,
  "version": "2.4.1",
  "catalogSource": "codebuddy-cache",
  "recommendedFreeModels": [
    { "id": "hy4flash-free", "name": "Hy4 Flash", "label": "0x 免费" }
  ],
  "models": [
    {
      "id": "hy4flash-free",
      "name": "Hy4 Flash",
      "cliSupported": true,
      "effectiveCreditsLabel": "0x 免费",
      "effectiveMultiplier": 0
    }
  ]
}
```

### 2. Delegate a Readonly Architecture Review
```bash
node "<skill-dir>/scripts/run-buddy.mjs" \
  --cwd "/path/to/your/project" \
  --mode readonly \
  --model hy4flash-free \
  --prompt "Inspect src/auth/ and list potential edge cases with file paths and line numbers."
```
```json
{
  "ok": true,
  "status": "completed",
  "mode": "readonly",
  "cwd": "/path/to/your/project",
  "sessionId": "01a21b7e-c9d2-70b3-b92d-62766e617d07",
  "model": "hy4flash-free",
  "elapsedMs": 4120,
  "numTurns": 2,
  "credits": 0,
  "result": "...",
  "resultTruncated": false,
  "exitCode": 0
}
```

---

## Limitations & Unsupported Scenarios / 不支持场景与边界说明

- **No Cloud Credit Balance API**: Neither `codebuddy` CLI nor local cache exposes your live Tencent/WorkBuddy remaining account balance.
- **Requires Local Auth & Node >= 18**: Does not bundle `codebuddy` or login QR flows; run `codebuddy` once in a terminal first.
- **No Antigravity UI Sidecar**: Antigravity's visual right-sidebar dashboard (`sidecar://`), `SessionStart` pill, and `hooks.json` live only in the full `agy-buddy` Antigravity plugin, not in this standalone cross-platform Skill.
- **Write Mode Safety**: `write` mode invokes `codebuddy` with `--permission-mode bypassPermissions -y` and requires explicit `--confirm-write`; always verify `git diff` and tests afterward.
