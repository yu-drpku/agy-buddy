export const AGY_BUDDY_BEGIN = '// ===== AGY_BUDDY_WIDGET_BEGIN =====';
export const AGY_BUDDY_END = '// ===== AGY_BUDDY_WIDGET_END =====';

export function buildMainBridgeBlock() {
  return `(function () {
  try {
    const electron = require('electron');
    const ipcMain = electron && electron.ipcMain;
    const app = electron && electron.app;
    const shell = electron && electron.shell;
    if (!ipcMain || globalThis.__AGY_BUDDY_MAIN_BRIDGE__) return;
    globalThis.__AGY_BUDDY_MAIN_BRIDGE__ = true;

    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const http = require('http');
    const { spawn } = require('child_process');

    const DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-buddy');
    const PLUGIN_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-buddy');
    const SAFE_ENV_KEYS = new Set([
      'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
      'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'PATH', 'PATHEXT', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
      'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)', 'PROGRAMDATA', 'PUBLIC', 'OS',
      'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR',
      'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'COLORTERM', 'TZ', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME',
      'XDG_DATA_HOME', 'XDG_RUNTIME_DIR', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
      'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR'
    ]);

    let ownedChild = null;
    let inFlightEnsure = null;
    let cachedBootToken = { origin: '', token: '' };

    function isNonSymlinkFile(p) {
      try {
        const st = fs.lstatSync(p);
        return !st.isSymbolicLink() && st.isFile();
      } catch {
        return false;
      }
    }

    function isPidAlive(pid) {
      if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch (err) {
        return Boolean(err && err.code === 'EPERM');
      }
    }

    function parseLoopbackOrigin(raw) {
      if (typeof raw !== 'string') return null;
      const m = raw.trim().match(/^http:\\/\\/127\\.0\\.0\\.1:(\\d+)$/);
      if (!m) return null;
      const port = Number.parseInt(m[1], 10);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
      return { origin: 'http://127.0.0.1:' + port, port };
    }

    function readRuntime() {
      try {
        const filePath = path.join(DATA_DIR, 'sidecar-runtime.json');
        if (!fs.existsSync(filePath)) return null;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return parseLoopbackOrigin(parsed && parsed.origin);
      } catch {
        return null;
      }
    }

    function buildSafeEnv() {
      const out = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (typeof v === 'string' && SAFE_ENV_KEYS.has(k.toUpperCase())) {
          out[k] = v;
        }
      }
      out.PLUGIN_DATA = DATA_DIR;
      return out;
    }

    function loopbackRequest(port, method, reqPath, headers, bodyStr, timeoutMs) {
      return new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: reqPath,
            method,
            headers: headers || {},
            timeout: timeoutMs || 5000,
          },
          (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
              resolve({
                status: res.statusCode || 0,
                text: Buffer.concat(chunks).toString('utf8'),
              });
            });
          }
        );
        req.on('timeout', () => {
          req.destroy(new Error('Sidecar request timeout'));
        });
        req.on('error', reject);
        if (bodyStr) req.write(bodyStr);
        req.end();
      });
    }

    async function probeHealth(rt) {
      if (!rt) return false;
      try {
        const res = await loopbackRequest(rt.port, 'GET', '/api/healthz', {}, null, 800);
        if (res.status !== 200) return false;
        const json = JSON.parse(res.text);
        return Boolean(json && json.ok === true);
      } catch {
        return false;
      }
    }

    function killOwnedSidecar() {
      const child = ownedChild;
      ownedChild = null;
      if (!child || child.exitCode !== null || child.killed) return;
      const pid = child.pid;
      if (process.platform === 'win32' && pid) {
        try {
          const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          killer.on('error', () => { try { child.kill(); } catch {} });
          return;
        } catch {}
      }
      try { child.kill('SIGTERM'); } catch {}
    }

    if (app && typeof app.on === 'function') {
      app.on('will-quit', killOwnedSidecar);
    }

    function sleep(ms) {
      return new Promise((r) => setTimeout(r, ms));
    }

    async function ensureSidecarRunning() {
      if (inFlightEnsure) return inFlightEnsure;
      inFlightEnsure = (async () => {
        const current = readRuntime();
        if (current && (await probeHealth(current))) {
          return current;
        }

        const mainPath = path.join(PLUGIN_DIR, 'sidecars', 'dashboard', 'main.mjs');
        const bundlePath = path.join(PLUGIN_DIR, 'dist', 'sidecar.mjs');
        if (!isNonSymlinkFile(mainPath) || !isNonSymlinkFile(bundlePath)) {
          throw new Error('未检测到已部署的 AGY Buddy Sidecar，请先运行 node scripts/setup.mjs。');
        }

        const spawnWithNode = (useElectronAsNode) => {
          const env = buildSafeEnv();
          if (useElectronAsNode) env.ELECTRON_RUN_AS_NODE = '1';
          const cmd = useElectronAsNode ? process.execPath : 'node';
          return spawn(cmd, [mainPath], {
            cwd: PLUGIN_DIR,
            env,
            windowsHide: true,
            stdio: 'ignore',
          });
        };

        let child = spawnWithNode(false);
        let fallbackTried = false;
        let spawnErr = null;
        let exitedEarly = false;

        const wireChild = (proc) => {
          ownedChild = proc;
          proc.once('error', (err) => {
            if (!fallbackTried && err && err.code === 'ENOENT') {
              fallbackTried = true;
              try {
                wireChild(spawnWithNode(true));
                return;
              } catch (e2) {
                spawnErr = e2;
              }
            } else {
              spawnErr = err;
            }
            if (ownedChild === proc) ownedChild = null;
          });
          proc.once('exit', () => {
            exitedEarly = true;
            if (ownedChild === proc) ownedChild = null;
          });
        };
        wireChild(child);

        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          if (spawnErr) throw spawnErr;
          const nextRt = readRuntime();
          if (nextRt && (await probeHealth(nextRt))) {
            return nextRt;
          }
          if (exitedEarly && fallbackTried) {
            throw new Error('AGY Buddy Sidecar 进程未能保持运行');
          }
          await sleep(150);
        }
        throw new Error('等待 AGY Buddy Sidecar 启动超时');
      })().finally(() => {
        inFlightEnsure = null;
      });
      return inFlightEnsure;
    }

    async function getBootToken(rt) {
      if (cachedBootToken.origin === rt.origin && cachedBootToken.token) {
        return cachedBootToken.token;
      }
      const res = await loopbackRequest(rt.port, 'GET', '/', {}, null, 3000);
      if (res.status !== 200) {
        throw new Error('Sidecar 首页返回异常: HTTP ' + res.status);
      }
      const m = res.text.match(/window\\.__SIDECAR_BOOT__=(\\{[^<]+\\});/);
      if (!m || !m[1]) {
        throw new Error('无法读取 Sidecar 鉴权令牌');
      }
      const payload = JSON.parse(m[1]);
      const tok = payload && typeof payload.token === 'string' ? payload.token : '';
      if (!tok) throw new Error('Sidecar 鉴权令牌为空');
      cachedBootToken = { origin: rt.origin, token: tok };
      return tok;
    }

    async function callSidecarApi(method, reqPath, bodyObj) {
      const rt = await ensureSidecarRunning();
      const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const token = await getBootToken(rt);
        const headers = { 'X-Sidecar-Token': token };
        if (bodyStr !== null) headers['Content-Type'] = 'application/json';
        const res = await loopbackRequest(rt.port, method, reqPath, headers, bodyStr, 15000);
        if (res.status === 403 && attempt === 0) {
          cachedBootToken = { origin: '', token: '' };
          continue;
        }
        const parsed = res.text ? JSON.parse(res.text) : {};
        if (res.status < 200 || res.status >= 300) {
          throw new Error((parsed && parsed.error) || ('HTTP ' + res.status));
        }
        return { origin: rt.origin, data: parsed };
      }
      throw new Error('Sidecar 鉴权失败');
    }

    ipcMain.handle('agy-buddy:get-badge', async () => {
      let running = 0;
      let total = 0;
      let defaultModel = '';
      try {
        const tasksFile = path.join(DATA_DIR, 'tasks.json');
        if (fs.existsSync(tasksFile)) {
          const list = JSON.parse(fs.readFileSync(tasksFile, 'utf8'));
          if (Array.isArray(list)) {
            for (const t of list) {
              if (!t || typeof t !== 'object' || typeof t.task_id !== 'string') continue;
              total += 1;
              if (t.status === 'running') {
                if (typeof t.pid === 'number' && t.pid > 0) {
                  if (isPidAlive(t.pid)) running += 1;
                } else {
                  running += 1;
                }
              }
            }
          }
        }
      } catch {}
      try {
        const prefsFile = path.join(DATA_DIR, 'prefs.json');
        if (fs.existsSync(prefsFile)) {
          const prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf8'));
          if (prefs && typeof prefs.defaultModel === 'string') {
            defaultModel = prefs.defaultModel.trim();
          }
        }
      } catch {}
      const rt = readRuntime();
      return { ok: true, running, total, defaultModel, sidecarOnline: Boolean(rt) };
    });

    ipcMain.handle('agy-buddy:get-overview', async (_ev, opts) => {
      const o = opts && typeof opts === 'object' ? opts : {};
      if (o.refresh || o.probeAuth) {
        return callSidecarApi('POST', '/api/refresh', { probeAuth: Boolean(o.probeAuth) });
      }
      return callSidecarApi('GET', '/api/overview');
    });

    ipcMain.handle('agy-buddy:set-default-model', async (_ev, defaultModel) => {
      return callSidecarApi('POST', '/api/prefs', {
        defaultModel: typeof defaultModel === 'string' ? defaultModel : '',
      });
    });

    ipcMain.handle('agy-buddy:cancel-task', async (_ev, taskId) => {
      if (typeof taskId !== 'string' || !taskId.trim()) {
        throw new Error('Invalid taskId');
      }
      return callSidecarApi('POST', '/api/tasks/' + encodeURIComponent(taskId.trim()) + '/cancel', {});
    });

    ipcMain.handle('agy-buddy:open-browser', async () => {
      const rt = await ensureSidecarRunning();
      const target = rt.origin + '/';
      if (!/^http:\\/\\/127\\.0\\.0\\.1:\\d+\\/$/.test(target)) {
        throw new Error('Blocked non-loopback origin');
      }
      if (shell && typeof shell.openExternal === 'function') {
        await shell.openExternal(target);
      }
      return { ok: true, url: target };
    });
  } catch (err) {
    try { console.error('[AGY-Buddy-Widget] main bridge error:', err); } catch {}
  }
})();`;
}

export function buildPreloadWidgetBlock() {
  return `(function () {
  try {
    if (window.top !== window || globalThis.__AGY_BUDDY_PRELOAD_WIDGET__) return;
    globalThis.__AGY_BUDDY_PRELOAD_WIDGET__ = true;

    const { ipcRenderer } = require('electron');

    const IDS = {
      style: 'agy-buddy-widget-style',
      pill: 'agy-buddy-input-pill',
      popover: 'agy-buddy-popover',
    };

    function markNoTr(node) {
      if (!node || !node.setAttribute) return node;
      node.setAttribute('translate', 'no');
      node.setAttribute('data-no-translate', 'true');
      node.setAttribute('data-ag-localization-skip', 'true');
      node.setAttribute('data-agy-no-translate', 'true');
      node.setAttribute('data-antigravity-zh-skip', '1');
      return node;
    }

    function el(tag, opts, children) {
      const node = markNoTr(document.createElement(tag));
      if (opts) {
        if (opts.id) node.id = opts.id;
        if (opts.className) node.className = opts.className;
        if (opts.text !== undefined) node.textContent = String(opts.text);
        if (opts.title) node.title = String(opts.title);
        if (opts.type) node.type = String(opts.type);
        if (opts.value !== undefined) node.value = String(opts.value);
        if (opts.disabled !== undefined) node.disabled = Boolean(opts.disabled);
        if (opts.onClick) node.addEventListener('click', opts.onClick);
        if (opts.onChange) node.addEventListener('change', opts.onChange);
      }
      if (Array.isArray(children)) {
        for (const c of children) {
          if (c !== null && c !== undefined) {
            node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
          }
        }
      }
      return node;
    }

    const CSS = \`
#\${IDS.pill} {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: fit-content;
  max-width: calc(100% - 16px);
  height: 18px;
  margin: 7px auto 0;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--foreground, #94a3b8) 18%, transparent);
  background: color-mix(in srgb, var(--foreground, #94a3b8) 6%, transparent);
  color: var(--muted-foreground, #9ca3af);
  font-size: 10.5px;
  line-height: 16px;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  -webkit-app-region: no-drag;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
#\${IDS.pill}:hover {
  color: var(--foreground, #f3f4f6);
  border-color: rgba(56, 189, 248, 0.45);
  background: rgba(56, 189, 248, 0.1);
}
#\${IDS.pill} .ab-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #22c55e;
  flex-shrink: 0;
}
#\${IDS.pill}.is-running .ab-dot {
  background: #38bdf8;
  box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.25);
}
#\${IDS.pill} .ab-brand {
  font-weight: 600;
  color: var(--foreground, #e5e7eb);
}
#\${IDS.pill} .ab-meta {
  opacity: 0.85;
}
#\${IDS.popover} {
  position: fixed;
  width: 390px;
  max-width: calc(100vw - 24px);
  max-height: min(460px, calc(100vh - 80px));
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--border, rgba(148, 163, 184, 0.24));
  background: var(--card, #141821);
  color: var(--foreground, #e5e7eb);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
  font-size: 12px;
  z-index: 99990;
  -webkit-app-region: no-drag;
}
#\${IDS.popover}.is-hidden {
  display: none;
}
#\${IDS.popover} .ab-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
#\${IDS.popover} .ab-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
#\${IDS.popover} .ab-title {
  font-weight: 700;
  font-size: 13px;
}
#\${IDS.popover} .ab-pill-ver {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(56, 189, 248, 0.14);
  color: #38bdf8;
}
#\${IDS.popover} .ab-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
#\${IDS.popover} .ab-btn {
  border: 1px solid var(--border, rgba(148, 163, 184, 0.25));
  background: color-mix(in srgb, var(--foreground, #fff) 6%, transparent);
  color: inherit;
  border-radius: 6px;
  padding: 3px 7px;
  font-size: 11px;
  cursor: pointer;
}
#\${IDS.popover} .ab-btn:hover {
  background: color-mix(in srgb, var(--foreground, #fff) 13%, transparent);
}
#\${IDS.popover} .ab-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
#\${IDS.popover} .ab-status {
  font-size: 11px;
  color: var(--muted-foreground, #9ca3af);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
#\${IDS.popover} .ab-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
#\${IDS.popover} .ab-kpi {
  padding: 6px 7px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--foreground, #fff) 4%, transparent);
  border: 1px solid color-mix(in srgb, var(--foreground, #fff) 8%, transparent);
}
#\${IDS.popover} .ab-kpi-k {
  font-size: 10px;
  color: var(--muted-foreground, #9ca3af);
}
#\${IDS.popover} .ab-kpi-v {
  font-size: 13px;
  font-weight: 700;
  margin-top: 2px;
}
#\${IDS.popover} .ab-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
#\${IDS.popover} .ab-select {
  flex: 1 1 auto;
  min-width: 0;
  padding: 4px 6px;
  border-radius: 6px;
  border: 1px solid var(--border, rgba(148, 163, 184, 0.25));
  background: var(--background, #0f131a);
  color: var(--foreground, #e5e7eb);
  font-size: 11.5px;
}
#\${IDS.popover} .ab-tasks {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 220px;
}
#\${IDS.popover} .ab-task {
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--foreground, #fff) 10%, transparent);
  background: color-mix(in srgb, var(--foreground, #fff) 3%, transparent);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
#\${IDS.popover} .ab-task-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
}
#\${IDS.popover} .ab-task-prompt {
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
#\${IDS.popover} .ab-badge {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  font-weight: 600;
}
#\${IDS.popover} .ab-badge.run { background: rgba(56, 189, 248, 0.16); color: #38bdf8; }
#\${IDS.popover} .ab-badge.ok { background: rgba(34, 197, 94, 0.16); color: #22c55e; }
#\${IDS.popover} .ab-badge.err { background: rgba(239, 68, 68, 0.16); color: #ef4444; }
#\${IDS.popover} .ab-empty {
  padding: 12px 6px;
  text-align: center;
  color: var(--muted-foreground, #9ca3af);
  font-size: 11px;
}
\`;

    const widgetState = {
      open: false,
      loading: false,
      error: '',
      overview: null,
      badge: { running: 0, total: 0, defaultModel: '' },
      pollTimer: null,
    };

    function injectStyles() {
      if (document.getElementById(IDS.style)) return;
      const st = markNoTr(document.createElement('style'));
      st.id = IDS.style;
      st.textContent = CSS;
      (document.head || document.documentElement).appendChild(st);
    }

    function isVisibleEl(node) {
      if (!node || !node.getBoundingClientRect) return false;
      const r = node.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    function findInputBox() {
      const list = document.querySelectorAll('[data-testid="agent-input-box"]');
      for (const n of list) {
        if (isVisibleEl(n)) return n;
      }
      return list[0] || null;
    }

    function updatePillContent(pill) {
      if (!pill) return;
      const b = widgetState.badge;
      pill.classList.toggle('is-running', b.running > 0);
      const label = b.running > 0
        ? ('运行中 ' + b.running)
        : (b.defaultModel ? b.defaultModel : (b.total > 0 ? (b.total + ' 任务') : '控制小窗'));
      pill.replaceChildren(
        el('span', { className: 'ab-dot' }),
        el('span', { className: 'ab-brand', text: 'AGY Buddy' }),
        el('span', { className: 'ab-meta', text: '· ' + label }),
      );
    }

    function positionPopover(popover, pill) {
      if (!popover || !pill) return;
      const r = pill.getBoundingClientRect();
      const popW = Math.min(390, window.innerWidth - 24);
      const left = Math.max(12, Math.min(window.innerWidth - popW - 12, r.left + r.width / 2 - popW / 2));
      const bottom = Math.max(16, window.innerHeight - r.top + 8);
      popover.style.left = Math.round(left) + 'px';
      popover.style.bottom = Math.round(bottom) + 'px';
    }

    async function refreshOverview(opts) {
      if (widgetState.loading) return;
      widgetState.loading = true;
      widgetState.error = '';
      renderPopover();
      try {
        const res = await ipcRenderer.invoke('agy-buddy:get-overview', opts || {});
        widgetState.overview = res && res.data ? res.data : null;
        if (widgetState.overview && widgetState.overview.stats) {
          widgetState.badge = {
            running: widgetState.overview.stats.runningTasks || 0,
            total: widgetState.overview.stats.totalTasks || 0,
            defaultModel: (widgetState.overview.prefs && widgetState.overview.prefs.defaultModel) || '',
          };
          updatePillContent(document.getElementById(IDS.pill));
        }
      } catch (err) {
        widgetState.error = err && err.message ? err.message : String(err);
      } finally {
        widgetState.loading = false;
        renderPopover();
      }
    }

    function formatTaskStatus(status) {
      if (status === 'running') return ['run', '运行中'];
      if (status === 'completed') return ['ok', '已完成'];
      return ['err', status || '异常'];
    }

    function renderPopover() {
      const pop = document.getElementById(IDS.popover);
      if (!pop) return;
      pop.classList.toggle('is-hidden', !widgetState.open);
      if (!widgetState.open) return;

      const pill = document.getElementById(IDS.pill);
      if (pill) positionPopover(pop, pill);

      const ov = widgetState.overview;
      const health = (ov && ov.health) || {};
      const stats = (ov && ov.stats) || {};
      const prefs = (ov && ov.prefs) || {};
      const catalogModels = (ov && ov.catalog && Array.isArray(ov.catalog.models)) ? ov.catalog.models : [];
      const tasks = (ov && Array.isArray(ov.tasks)) ? ov.tasks.slice(0, 6) : [];

      const inTok = stats.totalInputTokens || 0;
      const cacheTok = stats.totalCacheReadTokens || 0;
      const cachePct = inTok > 0 ? Math.min(100, Math.round((cacheTok / inTok) * 100)) : 0;

      const head = el('div', { className: 'ab-head' }, [
        el('div', { className: 'ab-title-wrap' }, [
          el('span', { className: 'ab-title', text: 'AGY Buddy' }),
          el('span', { className: 'ab-pill-ver', text: 'v' + ((ov && ov.pluginVersion) || '0.4.0') }),
        ]),
        el('div', { className: 'ab-actions' }, [
          el('button', {
            className: 'ab-btn',
            type: 'button',
            text: widgetState.loading ? '同步中...' : '刷新',
            disabled: widgetState.loading,
            onClick: () => refreshOverview({ refresh: true }),
          }),
          el('button', {
            className: 'ab-btn',
            type: 'button',
            text: '0积分测',
            disabled: widgetState.loading,
            onClick: () => refreshOverview({ refresh: true, probeAuth: true }),
          }),
          el('button', {
            className: 'ab-btn',
            type: 'button',
            text: '独立窗',
            onClick: () => ipcRenderer.invoke('agy-buddy:open-browser').catch(() => {}),
          }),
          el('button', {
            className: 'ab-btn',
            type: 'button',
            text: '✕',
            onClick: () => togglePopover(false),
          }),
        ]),
      ]);

      const statusText = widgetState.error
        ? ('连接失败: ' + widgetState.error)
        : !ov
          ? '正在连接本地 Sidecar...'
          : !health.installed
            ? '未检测到 codebuddy CLI'
            : health.ready
              ? ('CLI v' + (health.version || '?') + ' · 已就绪' + (health.authProbe ? (health.authProbe.ok ? ' (实测正常)' : ' (实测失败)') : ''))
              : ('CLI v' + (health.version || '?') + ' · 未登录');

      const statusLine = el('div', { className: 'ab-status' }, [
        el('span', { text: statusText }),
      ]);

      const kpis = el('div', { className: 'ab-kpis' }, [
        el('div', { className: 'ab-kpi' }, [
          el('div', { className: 'ab-kpi-k', text: '运行中' }),
          el('div', { className: 'ab-kpi-v', text: String(stats.runningTasks || 0) }),
        ]),
        el('div', { className: 'ab-kpi' }, [
          el('div', { className: 'ab-kpi-k', text: '累计任务' }),
          el('div', { className: 'ab-kpi-v', text: String(stats.totalTasks || 0) }),
        ]),
        el('div', { className: 'ab-kpi' }, [
          el('div', { className: 'ab-kpi-k', text: '实测积分' }),
          el('div', { className: 'ab-kpi-v', text: String(stats.totalCredits || 0) }),
        ]),
        el('div', { className: 'ab-kpi' }, [
          el('div', { className: 'ab-kpi-k', text: '缓存命中' }),
          el('div', { className: 'ab-kpi-v', text: cachePct + '%' }),
        ]),
      ]);

      const modelSelect = el('select', {
        className: 'ab-select',
        onChange: async (ev) => {
          const val = ev.target ? ev.target.value : '';
          try {
            await ipcRenderer.invoke('agy-buddy:set-default-model', val);
            await refreshOverview({ refresh: false });
          } catch {}
        },
      });
      modelSelect.appendChild(el('option', { value: '', text: '默认模型：跟随账号默认' }));
      for (const m of catalogModels) {
        if (!m || !m.cliSupported) continue;
        const label = m.id + ' (' + (m.effectiveCreditsLabel || '未知') + ')';
        modelSelect.appendChild(el('option', { value: m.id, text: label }));
      }
      modelSelect.value = prefs.defaultModel || '';

      const modelRow = el('div', { className: 'ab-row' }, [
        el('span', { className: 'ab-kpi-k', text: '默认模型' }),
        modelSelect,
      ]);

      const taskListEl = el('div', { className: 'ab-tasks' });
      if (tasks.length === 0) {
        taskListEl.appendChild(el('div', { className: 'ab-empty', text: '暂无子代理任务记录' }));
      } else {
        for (const t of tasks) {
          const pair = formatTaskStatus(t.status);
          const metaParts = [t.model || t.requested_model || 'default'];
          if (typeof t.credits === 'number') metaParts.push(t.credits + ' 积分');
          if (typeof t.elapsed_ms === 'number') metaParts.push((t.elapsed_ms / 1000).toFixed(1) + 's');

          const rightControls = [];
          if (t.status === 'running') {
            rightControls.push(
              el('button', {
                className: 'ab-btn',
                type: 'button',
                text: '中止',
                onClick: async () => {
                  await ipcRenderer.invoke('agy-buddy:cancel-task', t.task_id).catch(() => {});
                  await refreshOverview({ refresh: false });
                },
              })
            );
          } else if (t.session_id) {
            rightControls.push(
              el('button', {
                className: 'ab-btn',
                type: 'button',
                text: '复制会话',
                onClick: () => {
                  try { navigator.clipboard.writeText(String(t.session_id)); } catch {}
                },
              })
            );
          }

          taskListEl.appendChild(
            el('div', { className: 'ab-task' }, [
              el('div', { className: 'ab-task-top' }, [
                el('span', { className: 'ab-badge ' + pair[0], text: pair[1] }),
                el('span', { className: 'ab-kpi-k', text: metaParts.join(' · ') }),
                ...rightControls,
              ]),
              el('div', { className: 'ab-task-prompt', text: t.prompt_preview || t.task_id }),
            ])
          );
        }
      }

      pop.replaceChildren(head, statusLine, kpis, modelRow, taskListEl);
    }

    function togglePopover(forceNext) {
      widgetState.open = typeof forceNext === 'boolean' ? forceNext : !widgetState.open;
      renderPopover();
      if (widgetState.open) {
        refreshOverview({ refresh: false });
      }
    }

    function mountControls() {
      injectStyles();
      const inputBox = findInputBox();
      if (!inputBox || !inputBox.parentElement) return;

      const statsSibling =
        inputBox.nextElementSibling && inputBox.nextElementSibling.id === 'gemini-neko-stats-bar'
          ? inputBox.nextElementSibling
          : null;
      const anchor = statsSibling || inputBox;

      let pill = document.getElementById(IDS.pill);
      if (!pill) {
        pill = el('button', {
          id: IDS.pill,
          type: 'button',
          title: '点击展开/收起 AGY Buddy 本地控制小窗',
          onClick: (ev) => {
            ev.stopPropagation();
            togglePopover();
          },
        });
        anchor.insertAdjacentElement('afterend', pill);
      } else if (pill.previousElementSibling !== anchor) {
        anchor.insertAdjacentElement('afterend', pill);
      }
      updatePillContent(pill);

      if (!document.getElementById(IDS.popover)) {
        const pop = el('div', { id: IDS.popover, className: 'is-hidden' });
        pop.addEventListener('click', (ev) => ev.stopPropagation());
        document.body.appendChild(pop);
      }
    }

    async function refreshBadge() {
      try {
        const res = await ipcRenderer.invoke('agy-buddy:get-badge');
        if (res && res.ok) {
          widgetState.badge = {
            running: res.running || 0,
            total: res.total || 0,
            defaultModel: res.defaultModel || '',
          };
          updatePillContent(document.getElementById(IDS.pill));
        }
      } catch {}
    }

    function boot() {
      mountControls();
      refreshBadge();

      let mountDebounce = null;
      const observer = new MutationObserver(() => {
        if (mountDebounce) return;
        mountDebounce = setTimeout(() => {
          mountDebounce = null;
          mountControls();
        }, 120);
      });
      observer.observe(document.body || document.documentElement, { childList: true, subtree: true });

      document.addEventListener('click', (ev) => {
        if (!widgetState.open) return;
        const pop = document.getElementById(IDS.popover);
        const pill = document.getElementById(IDS.pill);
        if (pop && pop.contains(ev.target)) return;
        if (pill && pill.contains(ev.target)) return;
        togglePopover(false);
      });

      document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && widgetState.open) {
          togglePopover(false);
        }
      });

      widgetState.pollTimer = setInterval(() => {
        if (document.hidden) return;
        refreshBadge();
        if (widgetState.open && !widgetState.loading) {
          refreshOverview({ refresh: false });
        }
      }, 4500);
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      boot();
    }
  } catch (err) {
    try { console.error('[AGY-Buddy-Widget] preload error:', err); } catch {}
  }
})();`;
}
