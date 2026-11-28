# Changelog

## v0.3.0 (2026-11-28)

### Added & Changed
- **Unified Brand & Identifier (`agy-buddy` / `AGY Buddy`)**:
  - Standardized plugin name (`agy-buddy`), MCP server (`buddy`), MCP tools (`buddy_health_check`, `buddy_model_catalog`, `buddy_start_task`, `buddy_task_status`, `buddy_cancel_task`, `buddy_list_tasks`), skills (`buddy-delegate`, `buddy-panel`), subagent (`buddy-runner`), and data directory (`plugin_data/agy-buddy`).
- **Fixed Windows Sidecar Startup Crash (Zero Host Modifications)**:
  - Root cause: Antigravity's Windows sidecar runner fails when `sidecar.json` declares bare `"command": "node"`.
  - Solution: Kept pure `"node"` in source & release tarballs, patched installed `sidecar.json` dynamically with `process.execPath` inside `scripts/install-local.mjs`, and added safe runtime self-healing (`src/sidecar-bootstrap.ts`) for AGY Market / GitHub installs on Windows.
- **Zero-Injection Quick Dashboard Entrypoints**:
  - Added `SessionStart` zero-token inline user pill (`metadata.user_markdown`) and `/buddy-panel` slash-command skill alongside the Auxiliary Pane `+` view.
- **Optical UI Redesign**:
  - Redesigned `sidecars/dashboard/index.html` and `assets/logo.svg` with Obsidian Dark & Daylight Crystal dual themes, specular glass highlights, conic prism activity indicator, and optical cache-hit telemetry vial.
- **Security & Privacy Audit**:
  - Scrubbed all machine/workspace-specific strings across source, UI, docs, and tests; added automated `tests/security-audit.test.ts` and installer-time migration from legacy `agy-workbuddy`.

## v0.2.0 (2026-11-27)

### Added
- Native right-sidebar dashboard (`sidecars/dashboard/`), dynamic local model catalog & credit multiplier parser (`src/local-catalog.ts`), shared `${PLUGIN_DATA}` persistence (`src/shared-store.ts`), lifecycle `hooks.json` guardrails, subagent runner, and AGY Market release packager.

## v0.1.0 (2026-11-27)

### Added
- Initial release with MCP stdio server, `readonly`/`write` isolation, and `session_id` multi-turn resume.
