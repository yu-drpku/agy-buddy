#!/usr/bin/env node
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENARIO_NAMES, createScenarioState, recomputeStats } from './mocks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_HTML_PATH = path.resolve(__dirname, '..', 'index.html');
const PREVIEW_TOKEN = randomBytes(32).toString('hex');
const MAX_BODY_BYTES = 256 * 1024;
const SCENARIO_COOKIE = 'agy_preview_scenario';
const HOST_THEMES = ['none', 'poison', 'obsidian', 'crystal', 'warm', 'alabaster'];
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const PRELOAD_SHIM_JS = `(function() {
  var params = new URLSearchParams(window.location.search);
  var boot = window.__SIDECAR_BOOT__ || {};
  var token = params.get('token') || boot.token || '';
  var conversationId = params.get('conversationId') || boot.conversationId || '';
  var hostTheme = params.get('hostTheme') || boot.hostTheme || 'none';
  var workspaceUris = [];
  var wsListeners = new Set();
  var hasOwn = Object.prototype.hasOwnProperty;
  var SAFE_CSS_VAR_RE = /^--(?!bp-)[a-zA-Z0-9_-]+$/;

  function isAllowedEventOrigin(origin) {
    if (!origin || typeof origin !== 'string') return false;
    if (origin === window.location.origin) return true;
    if (/^vscode-webview:\\/\\/[a-zA-Z0-9._-]+$/i.test(origin)) return true;
    if (/^plugin:\\/\\/[a-zA-Z0-9._-]+$/i.test(origin)) return true;
    if (/^https?:\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\])(:\\d+)?$/i.test(origin)) return true;
    return false;
  }

  window.addEventListener('message', function(event) {
    if (!event || !event.data || typeof event.data !== 'object') return;
    if (event.source && event.source !== window && event.source !== window.parent) return;
    if (!isAllowedEventOrigin(event.origin)) return;
    if (event.data.type === 'theme-change') {
      var payload = event.data.payload;
      if (!payload || typeof payload !== 'object') return;
      var vars = payload.cssVariables;
      if (vars && typeof vars === 'object') {
        Object.keys(vars).forEach(function(k) {
          if (!hasOwn.call(vars, k) || !SAFE_CSS_VAR_RE.test(k)) return;
          if (typeof vars[k] !== 'string') return;
          document.documentElement.style.setProperty(k, vars[k]);
        });
      }
      if (typeof payload.theme === 'string' && payload.theme.trim()) {
        document.documentElement.setAttribute('data-theme', payload.theme);
      }
      window.dispatchEvent(new CustomEvent('agy-buddy-theme', { detail: payload }));
    } else if (event.data.type === 'workspace-change') {
      var wsPayload = event.data.payload;
      var list = (wsPayload && wsPayload.workspaceUris) || [];
      workspaceUris = Array.isArray(list) ? list.slice() : [];
      wsListeners.forEach(function(fn) { try { fn(workspaceUris.slice()); } catch (_) {} });
    }
  });

  var HOST_SIM_PRESETS = {
    poison: {
      vscodeVars: {
        '--vscode-sideBar-background': '#050608',
        '--vscode-editor-background': '#ffffff',
        '--vscode-editor-foreground': '#f2f2f5',
        '--vscode-descriptionForeground': '#8a8a98',
        '--vscode-panel-border': 'rgba(255,255,255,0.08)',
        '--vscode-button-background': '#d946ef'
      },
      payload: {
        theme: 'prism-crystal',
        themeType: 'light',
        cssVariables: {
          '--background': '#F4F7FB',
          '--card': '#FFFFFF',
          '--foreground': '#0F172A',
          '--border': 'rgba(15,23,42,0.11)',
          '--accent': '#2563EB'
        }
      }
    },
    obsidian: {
      payload: {
        theme: 'prism-obsidian',
        themeType: 'dark',
        cssVariables: { '--background': '#0B0B0E', '--card': '#141418', '--foreground': '#F2F2F5' }
      }
    },
    crystal: {
      payload: {
        theme: 'prism-crystal',
        themeType: 'light',
        cssVariables: { '--background': '#F4F7FB', '--card': '#FFFFFF', '--foreground': '#0F172A' }
      }
    },
    warm: {
      payload: {
        theme: 'prism-warm',
        themeType: 'dark',
        cssVariables: { '--background': '#141413', '--card': '#1B1A18', '--foreground': '#F2EFE9' }
      }
    },
    alabaster: {
      payload: {
        theme: 'prism-alabaster',
        themeType: 'light',
        cssVariables: { '--background': '#F6F4EE', '--card': '#FFFFFF', '--foreground': '#1C1814' }
      }
    }
  };

  var simPreset = hasOwn.call(HOST_SIM_PRESETS, hostTheme) ? HOST_SIM_PRESETS[hostTheme] : null;
  if (simPreset) {
    if (simPreset.vscodeVars) {
      Object.keys(simPreset.vscodeVars).forEach(function(k) {
        if (!hasOwn.call(simPreset.vscodeVars, k) || !SAFE_CSS_VAR_RE.test(k)) return;
        var val = simPreset.vscodeVars[k];
        if (typeof val === 'string') {
          document.documentElement.style.setProperty(k, val);
        }
      });
    }
    setTimeout(function() {
      var selfOrigin = window.location.origin;
      if (selfOrigin && selfOrigin !== 'null') {
        window.postMessage({ type: 'theme-change', payload: simPreset.payload }, selfOrigin);
      }
    }, 30);
  }

  function secureFetch(url, options) {
    var init = Object.assign({}, options || {});
    var headers = new Headers(init.headers || {});
    if (token) headers.set('X-Sidecar-Token', token);
    if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    init.headers = headers;
    return window.fetch(url, init);
  }

  function resolveParentTargetOrigin() {
    if (document.referrer) {
      try {
        var refOrigin = new URL(document.referrer).origin;
        if (isAllowedEventOrigin(refOrigin)) return refOrigin;
      } catch (_) {}
    }
    var ownOrigin = window.location.origin;
    return ownOrigin && ownOrigin !== 'null' ? ownOrigin : '';
  }

  function createUiFallback() {
    return {
      toggleAuxPane: function(request) {
        try {
          if (window.parent && window.parent !== window) {
            var targetOrigin = resolveParentTargetOrigin();
            if (targetOrigin) {
              window.parent.postMessage({ type: 'toggle-aux-pane', payload: request || {} }, targetOrigin);
            }
          }
        } catch (_) {}
      }
    };
  }

  if (!window.sidecar) {
    window.sidecar = {
      conversationId: conversationId,
      fetch: secureFetch,
      getWorkspaceUris: function() { return Promise.resolve(workspaceUris.slice()); },
      onWorkspaceChange: function(fn) {
        if (typeof fn !== 'function') return function() {};
        wsListeners.add(fn);
        return function() { wsListeners.delete(fn); };
      },
      ui: createUiFallback()
    };
  } else {
    var origFetch = window.sidecar.fetch ? window.sidecar.fetch.bind(window.sidecar) : window.fetch.bind(window);
    window.sidecar.__buddyFetch = function(url, options) {
      var init = Object.assign({}, options || {});
      var headers = new Headers(init.headers || {});
      if (token) headers.set('X-Sidecar-Token', token);
      if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      init.headers = headers;
      return origFetch(url, init);
    };
    if (!window.sidecar.ui) {
      window.sidecar.ui = createUiFallback();
    } else if (typeof window.sidecar.ui.toggleAuxPane !== 'function') {
      window.sidecar.ui.toggleAuxPane = createUiFallback().toggleAuxPane;
    }
  }
})();`;

function parseCliArgs(argv) {
  let port = Number.parseInt(process.env.PORT || '4173', 10);
  if (!Number.isFinite(port) || port < 0) port = 4173;
  let scenario = 'running';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 0) port = parsed;
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number.parseInt(arg.slice('--port='.length), 10);
      if (Number.isFinite(parsed) && parsed >= 0) port = parsed;
    } else if (arg === '--scenario' && argv[i + 1]) {
      if (SCENARIO_NAMES.includes(argv[i + 1])) scenario = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--scenario=')) {
      const val = arg.slice('--scenario='.length);
      if (SCENARIO_NAMES.includes(val)) scenario = val;
    }
  }
  return { port, scenario };
}

function injectBootIntoHtml(rawHtml, payload) {
  const bootJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const bootScript = `<script>window.__SIDECAR_BOOT__=${bootJson};</script>`;
  const preloadRe = /<script\b[^>]*\bsrc=(["'])\/preload\.js\1[^>]*>/i;
  let html;
  if (preloadRe.test(rawHtml)) {
    html = rawHtml.replace(preloadRe, (match) => `${bootScript}\n  ${match}`);
  } else if (rawHtml.includes('</head>')) {
    html = rawHtml.replace('</head>', `${bootScript}\n</head>`);
  } else {
    html = `${bootScript}\n${rawHtml}`;
  }
  return html;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function safeCompareTokens(candidate, expected) {
  if (!candidate || !expected) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function isLoopbackHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false;
  const normalized = hostHeader.trim().toLowerCase();
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(normalized);
}

function isAllowedOriginHeader(originHeader) {
  if (!originHeader) return true;
  if (typeof originHeader !== 'string') return false;
  const trimmed = originHeader.trim();
  if (!trimmed) return true;
  return /^(https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?|vscode-webview:\/\/[a-z0-9._-]+|plugin:\/\/[a-z0-9._-]+)$/i.test(trimmed);
}

function parseCookies(cookieHeader) {
  const out = Object.create(null);
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (!key || RESERVED_KEYS.has(key)) continue;
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function normalizeFsPath(p) {
  const trimmed = p.trim();
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

function initScenarioEntry(name) {
  const state = createScenarioState(name);
  const now = Date.now();
  const baseElapsedById = new Map();
  for (const task of state.overview.tasks) {
    baseElapsedById.set(task.task_id, typeof task.elapsed_ms === 'number' ? task.elapsed_ms : 0);
  }
  return {
    name,
    bootWallMs: now,
    baseElapsedById,
    overview: state.overview,
    updateResult: state.updateResult,
  };
}

function serializeOverview(entry) {
  const deltaMs = Math.max(0, Date.now() - entry.bootWallMs);
  for (const task of entry.overview.tasks) {
    if (task.status === 'running') {
      const base = entry.baseElapsedById.get(task.task_id) ?? 0;
      task.elapsed_ms = base + deltaMs;
      task.updated_at = new Date().toISOString();
    }
  }
  entry.overview.stats = recomputeStats(entry.overview.tasks);
  entry.overview.generatedAt = new Date().toISOString();
  return entry.overview;
}

const config = parseCliArgs(process.argv.slice(2));
const scenarioStore = new Map();
let lastScenario = config.scenario;

function getOrCreateScenario(name, forceReset = false) {
  const valid = SCENARIO_NAMES.includes(name) ? name : config.scenario;
  if (forceReset || !scenarioStore.has(valid)) {
    scenarioStore.set(valid, initScenarioEntry(valid));
  }
  return scenarioStore.get(valid);
}

function resolveApiScenario(req) {
  const referer = req.headers.referer;
  if (referer) {
    try {
      const refUrl = new URL(referer);
      const refScenario = refUrl.searchParams.get('scenario');
      if (refScenario && SCENARIO_NAMES.includes(refScenario)) {
        return refScenario;
      }
    } catch {
      // Ignore invalid Referer URL.
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SCENARIO_COOKIE] && SCENARIO_NAMES.includes(cookies[SCENARIO_COOKIE])) {
    return cookies[SCENARIO_COOKIE];
  }
  return lastScenario;
}

const server = http.createServer(async (req, res) => {
  try {
    if (!isLoopbackHostHeader(req.headers.host)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden: non-loopback Host header' });
      return;
    }

    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if ((pathname.startsWith('/api/') || pathname.startsWith('/_dev/')) && !isAllowedOriginHeader(req.headers.origin)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden: disallowed Origin header' });
      return;
    }

    if (method === 'GET' && pathname === '/api/healthz') {
      sendJson(res, 200, { ok: true, pid: process.pid, preview: true, scenarios: SCENARIO_NAMES });
      return;
    }

    if (method === 'GET' && pathname === '/preload.js') {
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(PRELOAD_SHIM_JS);
      return;
    }

    if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const reqScenario = urlObj.searchParams.get('scenario');
      const validScenario = reqScenario && SCENARIO_NAMES.includes(reqScenario)
        ? reqScenario
        : config.scenario;
      const resetFlag = urlObj.searchParams.get('reset') === '1';
      const switched = Boolean(reqScenario && validScenario !== lastScenario);
      const entry = getOrCreateScenario(validScenario, resetFlag || switched);
      lastScenario = validScenario;

      const rawHtml = fs.existsSync(DASHBOARD_HTML_PATH)
        ? fs.readFileSync(DASHBOARD_HTML_PATH, 'utf8')
        : '<!doctype html><html><body><div>Missing sidecars/dashboard/index.html</div></body></html>';

      const convId = urlObj.searchParams.get('conversationId') || 'preview-conv';
      const reqHostTheme = urlObj.searchParams.get('hostTheme') || 'none';
      const validHostTheme = HOST_THEMES.includes(reqHostTheme) ? reqHostTheme : 'none';
      const html = injectBootIntoHtml(rawHtml, {
        token: PREVIEW_TOKEN,
        conversationId: convId,
        pluginVersion: entry.overview.pluginVersion || '0.4.3',
        hostTheme: validHostTheme,
      });

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Set-Cookie': `${SCENARIO_COOKIE}=${encodeURIComponent(validScenario)}; Path=/; HttpOnly; SameSite=Lax`,
      });
      res.end(html);
      return;
    }

    const scenarioName = resolveApiScenario(req);
    const entry = getOrCreateScenario(scenarioName, false);

    if (method === 'GET' && pathname === '/api/overview') {
      sendJson(res, 200, serializeOverview(entry));
      return;
    }

    if (method === 'POST' || method === 'DELETE') {
      const reqToken = typeof req.headers['x-sidecar-token'] === 'string'
        ? req.headers['x-sidecar-token'].trim()
        : '';
      if (!safeCompareTokens(reqToken, PREVIEW_TOKEN)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden: invalid or missing X-Sidecar-Token' });
        return;
      }
    }

    if (method === 'POST' && pathname === '/_dev/reset') {
      const fresh = getOrCreateScenario(scenarioName, true);
      sendJson(res, 200, { ok: true, scenario: scenarioName, overview: serializeOverview(fresh) });
      return;
    }

    if (method === 'POST' && pathname === '/api/refresh') {
      const body = await readJsonBody(req);
      const probeAuth = Boolean(body.probeAuth);
      if (probeAuth) {
        entry.overview.health.authProbe = scenarioName === 'error'
          ? { ok: false, durationMs: 1420, error: 'Authentication expired' }
          : { ok: true, durationMs: 312 };
      }
      sendJson(res, 200, { ok: true, ...serializeOverview(entry) });
      return;
    }

    const cancelMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
    if (method === 'POST' && cancelMatch?.[1]) {
      let taskId;
      try {
        taskId = decodeURIComponent(cancelMatch[1]);
      } catch {
        sendJson(res, 400, { ok: false, error: 'Invalid task id encoding' });
        return;
      }
      const task = entry.overview.tasks.find((t) => t.task_id === taskId);
      if (!task) {
        sendJson(res, 404, { ok: false, error: `Task not found: ${taskId}` });
        return;
      }
      const nowIso = new Date().toISOString();
      if (task.status === 'running') {
        task.status = 'cancelled';
        task.updated_at = nowIso;
        task.finished_at = nowIso;
        task.error = 'Cancelled from AGY Buddy dashboard';
      }
      entry.overview.stats = recomputeStats(entry.overview.tasks);
      sendJson(res, 200, { ok: true, task });
      return;
    }

    if (method === 'POST' && pathname === '/api/tasks/clear-finished') {
      entry.overview.tasks = entry.overview.tasks.filter((t) => t.status === 'running');
      entry.overview.stats = recomputeStats(entry.overview.tasks);
      sendJson(res, 200, { ok: true, remaining: entry.overview.tasks });
      return;
    }

    if (method === 'POST' && pathname === '/api/prefs') {
      const body = await readJsonBody(req);
      const prefs = entry.overview.prefs;
      if ('defaultModel' in body) {
        const nextDefault = typeof body.defaultModel === 'string' ? body.defaultModel.trim() : '';
        if (nextDefault) {
          prefs.defaultModel = nextDefault;
          entry.overview.health.defaultModel = nextDefault;
        } else {
          delete prefs.defaultModel;
          delete entry.overview.health.defaultModel;
        }
      }
      if (body.modelNotes && typeof body.modelNotes === 'object' && !Array.isArray(body.modelNotes)) {
        const cleanNotes = Object.create(null);
        for (const [k, v] of Object.entries(body.modelNotes)) {
          if (RESERVED_KEYS.has(k)) continue;
          if (typeof v === 'string' && v.trim()) {
            cleanNotes[k] = v.trim();
          }
        }
        prefs.modelNotes = cleanNotes;
      }
      if (Array.isArray(body.pinnedProjects)) {
        prefs.pinnedProjects = body.pinnedProjects
          .filter((p) => p && typeof p === 'object' && typeof p.path === 'string')
          .map((p) => ({
            path: p.path.trim(),
            ...(typeof p.label === 'string' && p.label.trim() ? { label: p.label.trim() } : {}),
            ...(p.defaultMode === 'readonly' || p.defaultMode === 'write'
              ? { defaultMode: p.defaultMode }
              : {}),
            pinnedAt: typeof p.pinnedAt === 'string' ? p.pinnedAt : new Date().toISOString(),
            exists: !p.path.toLowerCase().includes('missing') && !p.path.toLowerCase().includes('not-found'),
          }));
      }
      prefs.updatedAt = new Date().toISOString();
      sendJson(res, 200, { ok: true, prefs });
      return;
    }

    if (method === 'POST' && pathname === '/api/projects/pin') {
      const body = await readJsonBody(req);
      const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
      if (!rawPath) {
        sendJson(res, 400, { ok: false, error: 'Project path is required' });
        return;
      }
      const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim() : undefined;
      const defaultMode =
        body.defaultMode === 'readonly' || body.defaultMode === 'write' ? body.defaultMode : undefined;
      const normTarget = normalizeFsPath(rawPath);
      const exists = !rawPath.toLowerCase().includes('missing') && !rawPath.toLowerCase().includes('not-found');
      const nextList = entry.overview.prefs.pinnedProjects.filter(
        (p) => normalizeFsPath(p.path) !== normTarget,
      );
      nextList.unshift({
        path: rawPath,
        ...(label ? { label } : {}),
        ...(defaultMode ? { defaultMode } : {}),
        pinnedAt: new Date().toISOString(),
        exists,
      });
      entry.overview.prefs.pinnedProjects = nextList;
      sendJson(res, 200, { ok: true, exists, prefs: entry.overview.prefs });
      return;
    }

    if (method === 'DELETE' && pathname === '/api/projects/pin') {
      const queryPath = (urlObj.searchParams.get('path') || '').trim();
      let targetPath = queryPath;
      if (!targetPath) {
        const body = await readJsonBody(req);
        if (typeof body.path === 'string') targetPath = body.path.trim();
      }
      if (!targetPath) {
        sendJson(res, 400, { ok: false, error: 'Project path is required' });
        return;
      }
      const normTarget = normalizeFsPath(targetPath);
      entry.overview.prefs.pinnedProjects = entry.overview.prefs.pinnedProjects.filter(
        (p) => normalizeFsPath(p.path) !== normTarget,
      );
      sendJson(res, 200, { ok: true, prefs: entry.overview.prefs });
      return;
    }

    if (method === 'POST' && pathname === '/api/check-updates') {
      sendJson(res, 200, { ...entry.updateResult, checkedAt: new Date().toISOString() });
      return;
    }

    sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { ok: false, error: message });
  }
});

server.listen(config.port, '127.0.0.1', () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : config.port;
  console.log(`[agy-buddy/preview] http://127.0.0.1:${actualPort}/?scenario=${config.scenario}`);
  console.log(`[agy-buddy/preview] Available scenarios: ${SCENARIO_NAMES.join(', ')}`);
});
