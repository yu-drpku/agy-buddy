# CLI Flags, Permission Modes & Output Schema

## `inspect-buddy.mjs`

```bash
node "<skill-dir>/scripts/inspect-buddy.mjs" [--only-free] [--probe-auth]
```

| Flag | Default | Description |
|---|---|---|
| `--only-free` | `false` | Return only models with `effectiveMultiplier === 0` |
| `--probe-auth` | `false` | Execute a live 0-credit connectivity test with `hy4flash-free` (no tools allowed) |

## `run-buddy.mjs`

```bash
node "<skill-dir>/scripts/run-buddy.mjs" --cwd "<target-project-dir>" [options]
```

| Flag | Default | Description |
|---|---|---|
| `--cwd <dir>` | Required | Explicit target workspace directory |
| `--mode readonly\|write` | `readonly` | Permission boundary |
| `--confirm-write` | `false` | Required acknowledgement whenever `--mode write` is used |
| `--prompt <text>` | — | Prompt string (piped to `codebuddy` stdin, never placed in argv) |
| `--prompt-file <path>` | — | UTF-8 prompt file (alternative to `--prompt` / `stdin`) |
| `--model <id>` | account default | Model ID (e.g., `hy4flash-free`, `deepseek-v4-pro`) |
| `--fallback-model <id>` | — | Fallback model ID if primary is overloaded |
| `--session-id <id>` | — | Resume previous CodeBuddy session to save credits |
| `--effort <level>` | — | `minimal \| low \| medium \| high \| xhigh \| max` |
| `--max-turns <1..100>` | CLI default | Cap agent turns |
| `--add-dir <dir>` | — | Extra accessible directory (repeatable, validated existing dir) |
| `--append-system-prompt <txt>` | — | Additional headless instruction appended safely |
| `--timeout <10..1800>` | `300` | Execution timeout in seconds (kills child process tree on expiry) |
| `--max-output-chars <n>` | `12000` | Inline result limit; excess spills strictly to `os.tmpdir()` |
| `--no-session-persistence` | `false` | Skip saving CodeBuddy session history |

## Mode Tool Enforcement

- **`readonly`**: Passes `--permission-mode dontAsk`, `--tools Read,Glob,Grep,LSP,WebFetch,WebSearch,ViewImage`, and explicitly blocks `Write`, `Edit`, `Bash`, `PowerShell`, `NotebookEdit`, `ComputerUse`, `REPL`, `Agent`, interactive question tools, and IM/push tools.
- **`write`**: Passes `--permission-mode bypassPermissions -y` while still blocking interactive/IM/push tools (`AskUserQuestion`, `AskUserForStructuredInput`, `WeChatReply`, `WeComReply`, `PushNotification`, `ComputerUse`).

## `run-buddy.mjs` JSON Output Fields

- `ok` (boolean), `status` (`completed | failed | timed_out | error`)
- `sessionId`, `model`, `elapsedMs`, `numTurns`, `credits`, `creditStatus`, `usage`
- `recentActivities` (up to 30 recent summarized tool calls)
- `result`, `resultTruncated` (boolean), `fullResultPath` (present inside `os.tmpdir()` only when truncated)
- `permissionDenials`, `exitCode`, `error`, `stderrTail` (bounded to 16 KB, error cases only)
