# Changelog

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
