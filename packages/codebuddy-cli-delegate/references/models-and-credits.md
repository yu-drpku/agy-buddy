# Models, Multipliers & Credit Rules

## Dynamic Catalog Source (Read-Only)

`inspect-buddy.mjs` scans local read-only cache files without sending outbound telemetry:
1. `~/.codebuddy/local_storage/*.info` (size-capped at 2 MB per file)
2. `~/.workbuddy/local_storage/*.info` (shared Tencent WorkBuddy/CodeBuddy account cache)
3. Falls back to `codebuddy --help` model IDs if no cache exists.

Sensitive fields such as `userId` or credentials are never read into output payloads.

## Choosing Models Cost-Effectively

- **0x Free / Exploration**: Run `inspect-buddy.mjs --only-free`. Models with `effectiveMultiplier === 0` (such as `hy4flash-free` or active 0x promotional models) consume zero account credits and are ideal for codebase discovery, file localization, and initial reviews.
- **Deep Refactoring / Hard Reviews**: Select stronger models shown in `inspect-buddy.mjs` only when complexity justifies credit usage.
- **Multi-Round Savings**: Always capture `sessionId` from `run-buddy.mjs` output and pass `--session-id <id>` on follow-up turns so `codebuddy` does not re-read the entire repository.

## Account Balance Boundary

Neither CodeBuddy CLI nor local cache files expose a live cloud credit balance query API. This Skill reports:
- Per-task `credits` and token `usage` emitted by `codebuddy` NDJSON output streams
- Active local promotional multipliers from cached `.info` metadata
