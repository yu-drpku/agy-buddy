---
name: codebuddy-cli-delegate
description: Delegate codebase analysis, cross-model code review, local model/credit inspection, and explicit-consent edits to a locally installed Tencent CodeBuddy / WorkBuddy CLI via zero-dependency Node scripts. Use when asked to delegate tasks to CodeBuddy or WorkBuddy, get a second-opinion review, inspect live 0x free models, or resume a previous session_id. Do NOT use for trivial single-line edits, browser automation, or when the user disables delegation.
---

# CodeBuddy CLI Delegate (Cross-Platform Skill)

Delegate coding analysis, independent code reviews, and explicitly authorized edits strictly **one-way** (`Host Agent -> local codebuddy CLI`) using the bundled zero-dependency Node.js scripts.

## Prerequisites

- **Node.js >= 18.0.0** (`node -v`).
- **Local CodeBuddy CLI** installed and signed in (`npm install -g @tencent-ai/codebuddy-code && codebuddy`).

## Path & Working Directory Rules (Mandatory)

- **Never assume your shell's current directory is this Skill folder.** Resolve `<skill-dir>` from the directory that holds this `SKILL.md`, and invoke scripts by full path:
  - `node "<skill-dir>/scripts/inspect-buddy.mjs"`
  - `node "<skill-dir>/scripts/run-buddy.mjs" --cwd "<target-project-dir>" ...`
- **Always pass `--cwd "<target-project-dir>"` explicitly** when calling `run-buddy.mjs`.

## Workflow

### Step 1: Check Environment & Pick a Model
Run the read-only inspector first (or before selecting a model):
```bash
node "<skill-dir>/scripts/inspect-buddy.mjs" --only-free
```
- Pass `--probe-auth` (uses `hy4flash-free` at 0 credits) to test live connectivity when troubleshooting.
- If `ready: false`, stop and instruct the user to install `@tencent-ai/codebuddy-code` and run `codebuddy` in a terminal to sign in.
- Remove `--only-free` to see all available models and their real-time credit multipliers from local CodeBuddy/WorkBuddy cache.

### Step 2: Run Readonly Analysis by Default
`run-buddy.mjs` defaults to `--mode readonly` (`--permission-mode dontAsk`, write/shell tools disabled, non-interactive `-p`, prompt passed via `stdin`):
```bash
node "<skill-dir>/scripts/run-buddy.mjs" \
  --cwd "<target-project-dir>" \
  --mode readonly \
  --model hy4flash-free \
  --prompt "Goal: ... Scope: ... Constraints: ... Output exact file paths and line numbers."
```
- For large prompts, prefer writing a temporary prompt file or piping via `stdin` (`--prompt-file <file>`).
- Pass `--session-id <id>` from the returned JSON to continue the same conversation and save credits.

### Step 3: Explicit-Consent Write Mode & Mandatory Verification
- **Only** use `--mode write` after explicit user approval, and include `--confirm-write` plus strict directory/file boundaries in the prompt:
  ```bash
  node "<skill-dir>/scripts/run-buddy.mjs" \
    --cwd "<target-project-dir>" \
    --mode write \
    --confirm-write \
    --prompt "..."
  ```
- After any `write` task completes, you **must** inspect `git diff` / modified files and run relevant tests yourself before reporting back.

### Step 4: Inspect Truncated Outputs Safely
- `run-buddy.mjs` caps inline `result` output (default `12000` chars) to protect your context window.
- If `resultTruncated: true`, the full output is saved to system temp storage (`fullResultPath` in `os.tmpdir()` — never inside the user's repo). Read only the relevant sections of `fullResultPath`.

## On-Demand References

Read these files inside `<skill-dir>/references/` only when needed:
- `cli-flags-and-modes.md`: Full CLI flags, permission tool lists, and JSON schemas.
- `models-and-credits.md`: Model multiplier discovery rules, 0x free selection, and account limits.
- `troubleshooting.md`: Installation, login, proxy, timeout, and Windows `.cmd` troubleshooting.
