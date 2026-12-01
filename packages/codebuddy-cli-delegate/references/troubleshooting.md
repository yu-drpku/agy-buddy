# Troubleshooting Guide

## 1. `installed: false` (`codebuddy` CLI not found)
1. Install Node.js `>= 18.0.0` (`18.20+` recommended).
2. Install the official CLI globally:
   ```bash
   npm install -g @tencent-ai/codebuddy-code
   ```
3. Verify `codebuddy --version` works in a terminal. If installed in a non-standard directory, set `CODEBUDDY_BIN` to the executable path.

## 2. `loginDetected: false` or `authProbe.ok: false`
- Run `codebuddy` interactively once in your terminal and complete the Tencent Cloud / WorkBuddy QR sign-in flow.
- Re-run `node "<skill-dir>/scripts/inspect-buddy.mjs" --probe-auth` (uses 0 credits on `hy4flash-free`).
- Behind a corporate proxy, ensure `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / `NO_PROXY` are set in your environment (automatically forwarded to `codebuddy`).

## 3. Windows `.cmd` Metacharacter Rejection
- `run-buddy.mjs` automatically unwraps npm's `codebuddy.cmd` shim directly to `node.exe` + JS entrypoint so `shell: false` executes safely without `cmd.exe`.
- If a custom wrapper falls back to `cmd-fallback`, dynamic flags containing shell metacharacters (`& | < > ^ % ! "`) or newlines are blocked for safety. Reinstall `@tencent-ai/codebuddy-code` via standard npm or point `CODEBUDDY_BIN` to the JS/native binary.

## 4. Timeout or Oversized Output
- Increase `--timeout` (up to `1800` seconds) for deep repository audits.
- If `resultTruncated: true`, inspect the path in `fullResultPath` inside your OS temp directory (`os.tmpdir()`); nothing is written inside the project repository.
