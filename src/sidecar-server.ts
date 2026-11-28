import crypto, { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkCliLatestVersion,
  checkCodebuddyHealth,
  type HealthCheckResult,
} from './codebuddy-cli.js';
import {
  readDynamicModelCatalog,
  readLocalCodebuddyProjects,
  type LocalProjectsSnapshot,
} from './local-catalog.js';
import {
  clearFinishedTasks,
  computeModelUsageStats,
  killPidTree,
  loadPrefs,
  reconcileStaleRunningTasks,
  resolvePluginDataDir,
  savePrefs,
  upsertTaskRecord,
  writeCancelFlag,
  writeJsonAtomic,
  type PersistedTaskRecord,
  type PinnedProject,
} from './shared-store.js';

export interface SidecarServerOptions {
  port?: number;
  dataDir?: string;
  pluginRoot?: string;
  htmlPath?: string;
  sideToken?: string;
}

export interface SidecarServerInstance {
  server: http.Server;
  host: string;
  port: number;
  origin: string;
  token: string;
  close: () => Promise<void>;
}

const MAX_BODY_BYTES = 256 * 1024;
const HEALTH_CACHE_TTL_MS = 60_000;
const PROJECTS_CACHE_TTL_MS = 15_000;

const PRELOAD_SHIM_JS = `(function() {
  var params = new URLSearchParams(window.location.search);
  var boot = window.__SIDECAR_BOOT__ || {};
  var token = params.get('token') || boot.token || '';
  var conversationId = params.get('conversationId') || boot.conversationId || '';
  var workspaceUris = [];
  var wsListeners = new Set();

  window.addEventListener('message', function(event) {
    if (!event.data || typeof event.data !== 'object') return;
    if (event.data.type === 'theme-change') {
      var vars = (event.data.payload && event.data.payload.cssVariables) || {};
      Object.keys(vars).forEach(function(k) {
        document.documentElement.style.setProperty(k, vars[k]);
      });
      if (event.data.payload && event.data.payload.theme) {
        document.documentElement.setAttribute('data-theme', event.data.payload.theme);
      }
      window.dispatchEvent(new CustomEvent('agy-buddy-theme', { detail: event.data.payload || {} }));
    } else if (event.data.type === 'workspace-change') {
      var list = (event.data.payload && event.data.payload.workspaceUris) || [];
      workspaceUris = Array.isArray(list) ? list.slice() : [];
      wsListeners.forEach(function(fn) { try { fn(workspaceUris.slice()); } catch (_) {} });
    }
  });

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

  function createUiFallback() {
    return {
      toggleAuxPane: function(request) {
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'toggle-aux-pane', payload: request || {} }, '*');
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

function resolveDefaultPluginRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '..'),
    path.resolve(here, '..', '..'),
    here,
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'plugin.json'))) {
      return dir;
    }
  }
  return path.resolve(here, '..');
}

function safeCompareTokens(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function isAllowedOriginHeader(originHeader: string | undefined): boolean {
  if (!originHeader || originHeader === 'null') return true;
  const orig = String(originHeader).trim().toLowerCase();
  if (orig.startsWith('vscode-webview://')) return true;
  if (orig.startsWith('plugin://')) return true;
  try {
    const parsed = new URL(orig);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    );
  } catch {
    return false;
  }
}

function injectBootIntoHtml(
  rawHtml: string,
  payload: { token: string; conversationId: string; pluginVersion: string },
): string {
  const bootJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const bootScript = `<script>window.__SIDECAR_BOOT__=${bootJson};</script>`;
  const preloadRe = /<script\b[^>]*\bsrc=(["'])\/preload\.js\1[^>]*>/i;
  let html: string;
  if (preloadRe.test(rawHtml)) {
    html = rawHtml.replace(preloadRe, (match) => `${bootScript}\n  ${match}`);
  } else if (rawHtml.includes('</head>')) {
    html = rawHtml.replace('</head>', `${bootScript}\n</head>`);
  } else {
    html = `${bootScript}\n${rawHtml}`;
  }
  if (payload.token) {
    html = html.replace(
      /src=(["'])\/preload\.js\1/g,
      `src=$1/preload.js?token=${encodeURIComponent(payload.token)}$1`,
    );
  }
  return html;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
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
        resolve(
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {},
        );
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function readPluginManifest(pluginRoot: string): {
  version: string;
  repositoryUrl?: string;
} {
  try {
    const manifestPath = path.join(pluginRoot, 'plugin.json');
    if (!fs.existsSync(manifestPath)) return { version: '0.3.0' };
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      version?: unknown;
      repository?: unknown;
    };
    const version =
      typeof parsed.version === 'string' && parsed.version.trim()
        ? parsed.version.trim()
        : '0.3.0';
    let repositoryUrl: string | undefined;
    if (typeof parsed.repository === 'string' && parsed.repository.trim()) {
      repositoryUrl = parsed.repository.trim();
    } else if (
      parsed.repository &&
      typeof parsed.repository === 'object' &&
      typeof (parsed.repository as { url?: unknown }).url === 'string'
    ) {
      repositoryUrl = String((parsed.repository as { url: string }).url).trim();
    }
    return { version, repositoryUrl };
  } catch {
    return { version: '0.3.0' };
  }
}

function parseGithubSlug(repoUrl?: string): { owner: string; repo: string } | null {
  if (!repoUrl) return null;
  const match = repoUrl.match(/github\.com[/:]([^/]+)\/([^/.]+)(?:\.git)?/i);
  if (!match?.[1] || !match?.[2]) return null;
  return { owner: match[1], repo: match[2] };
}

function compareSemver(current?: string, latest?: string): boolean {
  if (!current || !latest) return false;
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(current);
  const b = parse(latest);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (bv > av) return true;
    if (bv < av) return false;
  }
  return false;
}

async function checkGithubPluginLatest(repoUrl?: string): Promise<{
  githubConfigured: boolean;
  repository?: string;
  latestVersion?: string;
  releaseUrl?: string;
  error?: string;
}> {
  const slug = parseGithubSlug(repoUrl);
  if (!slug) {
    return { githubConfigured: false };
  }
  const repoFull = `${slug.owner}/${slug.repo}`;
  try {
    const relRes = await fetch(
      `https://api.github.com/repos/${slug.owner}/${slug.repo}/releases/latest`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'agy-buddy' },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (relRes.ok) {
      const json = (await relRes.json()) as { tag_name?: string; html_url?: string };
      return {
        githubConfigured: true,
        repository: repoFull,
        latestVersion: json.tag_name?.replace(/^v/i, ''),
        releaseUrl: json.html_url,
      };
    }
    const tagsRes = await fetch(
      `https://api.github.com/repos/${slug.owner}/${slug.repo}/tags?per_page=1`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'agy-buddy' },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (tagsRes.ok) {
      const tags = (await tagsRes.json()) as Array<{ name?: string }>;
      return {
        githubConfigured: true,
        repository: repoFull,
        latestVersion: tags[0]?.name?.replace(/^v/i, ''),
      };
    }
    return {
      githubConfigured: true,
      repository: repoFull,
      error: `GitHub API returned HTTP ${relRes.status}`,
    };
  } catch (err) {
    return {
      githubConfigured: true,
      repository: repoFull,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function normalizeFsPath(p: string): string {
  const trimmed = p.trim();
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

/**
 * Creates and starts the loopback Sidecar HTTP server powering AGY WorkBuddy's right-sidebar UI.
 */
export async function createWorkbuddySidecarServer(
  options: SidecarServerOptions = {},
): Promise<SidecarServerInstance> {
  const pluginRoot = options.pluginRoot ?? resolveDefaultPluginRoot();
  const dataDir = options.dataDir ?? resolvePluginDataDir();
  const htmlPath =
    options.htmlPath ?? path.join(pluginRoot, 'sidecars', 'dashboard', 'index.html');

  fs.mkdirSync(dataDir, { recursive: true });

  const generatedToken = options.sideToken || crypto.randomBytes(32).toString('hex');
  const hostEnvToken = String(
    process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN ||
      process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN ||
      process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN ||
      '',
  ).trim();
  const validTokens = [generatedToken, hostEnvToken].filter(Boolean);

  const envPort = Number.parseInt(
    process.env.ANTIGRAVITY_SIDECAR_WEB_PORT ||
      process.env.ANTIGRAVITY_SIDECAR_PORT ||
      process.env.PORT ||
      '',
    10,
  );
  const listenPort =
    options.port !== undefined ? options.port : Number.isFinite(envPort) ? envPort : 0;

  let cachedHealth: { value: HealthCheckResult; fetchedAt: number } | null = null;
  let cachedProjects: { value: LocalProjectsSnapshot; fetchedAt: number } | null = null;

  async function getHealth(forceRefresh = false, probeAuth = false): Promise<HealthCheckResult> {
    const now = Date.now();
    if (!forceRefresh && !probeAuth && cachedHealth && now - cachedHealth.fetchedAt < HEALTH_CACHE_TTL_MS) {
      return cachedHealth.value;
    }
    const fresh = await checkCodebuddyHealth({ probeAuth, dataDir });
    cachedHealth = { value: fresh, fetchedAt: Date.now() };
    return fresh;
  }

  function getProjects(forceRefresh = false): LocalProjectsSnapshot {
    const now = Date.now();
    if (!forceRefresh && cachedProjects && now - cachedProjects.fetchedAt < PROJECTS_CACHE_TTL_MS) {
      return cachedProjects.value;
    }
    const fresh = readLocalCodebuddyProjects();
    cachedProjects = { value: fresh, fetchedAt: Date.now() };
    return fresh;
  }

  async function buildOverview({
    forceRefresh = false,
    probeAuth = false,
  }: { forceRefresh?: boolean; probeAuth?: boolean } = {}) {
    const manifest = readPluginManifest(pluginRoot);
    const health = await getHealth(forceRefresh, probeAuth);
    const catalog = readDynamicModelCatalog(health.availableModels);
    const prefs = loadPrefs(dataDir);
    const tasks = reconcileStaleRunningTasks(dataDir);
    const stats = computeModelUsageStats(tasks);
    const localProjects = getProjects(forceRefresh);

    const pinnedWithExistence = prefs.pinnedProjects.map((proj) => ({
      ...proj,
      exists: fs.existsSync(proj.path),
    }));

    return {
      pluginVersion: manifest.version,
      pluginDataDir: dataDir,
      dashboardUri: 'sidecar://agy-buddy/dashboard/',
      customizationUri: 'customization://agy-buddy',
      themeHint: 'obsidian',
      health,
      catalog,
      prefs: {
        ...prefs,
        pinnedProjects: pinnedWithExistence,
      },
      tasks,
      stats,
      localProjects,
      generatedAt: new Date().toISOString(),
    };
  }

  function verifyMutationAuth(req: IncomingMessage): { ok: true } | { ok: false; status: number; error: string } {
    if (!isAllowedOriginHeader(req.headers.origin)) {
      return { ok: false, status: 403, error: 'Forbidden: disallowed Origin header' };
    }
    const reqToken =
      typeof req.headers['x-sidecar-token'] === 'string'
        ? req.headers['x-sidecar-token'].trim()
        : '';
    const matched = validTokens.some((expected) => safeCompareTokens(reqToken, expected));
    if (!matched) {
      return { ok: false, status: 403, error: 'Forbidden: invalid or missing X-Sidecar-Token' };
    }
    return { ok: true };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = urlObj.pathname;
      const method = (req.method || 'GET').toUpperCase();

      if (method === 'GET' && pathname === '/api/healthz') {
        const manifest = readPluginManifest(pluginRoot);
        sendJson(res, 200, { ok: true, pid: process.pid, version: manifest.version });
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
        const manifest = readPluginManifest(pluginRoot);
        const rawHtml = fs.existsSync(htmlPath)
          ? fs.readFileSync(htmlPath, 'utf8')
          : '<!doctype html><html><body><div>Missing sidecars/dashboard/index.html</div></body></html>';
        const convId = urlObj.searchParams.get('conversationId') || '';
        const queryTok = (urlObj.searchParams.get('token') || '').trim();
        const headerTok =
          typeof req.headers['x-sidecar-token'] === 'string'
            ? req.headers['x-sidecar-token'].trim()
            : '';
        const verifiedReqTok =
          [queryTok, headerTok].find(
            (tk) => tk && validTokens.some((expected) => safeCompareTokens(tk, expected)),
          ) || '';
        const bootToken = hostEnvToken || verifiedReqTok || generatedToken;
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(
          injectBootIntoHtml(rawHtml, {
            token: bootToken,
            conversationId: convId,
            pluginVersion: manifest.version,
          }),
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/overview') {
        const forceRefresh = urlObj.searchParams.get('refresh') === '1';
        const overview = await buildOverview({ forceRefresh });
        sendJson(res, 200, overview);
        return;
      }

      if (method === 'POST' || method === 'DELETE') {
        const auth = verifyMutationAuth(req);
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error });
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/refresh') {
        const body = await readJsonBody(req);
        const probeAuth = Boolean(body.probeAuth);
        const overview = await buildOverview({ forceRefresh: true, probeAuth });
        sendJson(res, 200, { ok: true, ...overview });
        return;
      }

      const cancelMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
      if (method === 'POST' && cancelMatch?.[1]) {
        const taskId = decodeURIComponent(cancelMatch[1]);
        const tasks = reconcileStaleRunningTasks(dataDir);
        const existing = tasks.find((t) => t.task_id === taskId);
        if (!existing) {
          sendJson(res, 404, { ok: false, error: `Task not found: ${taskId}` });
          return;
        }
        writeCancelFlag(taskId, dataDir);
        if (existing.status === 'running' && existing.pid) {
          killPidTree(existing.pid);
        }
        const nowIso = new Date().toISOString();
        const updated: PersistedTaskRecord = {
          ...existing,
          status: existing.status === 'running' ? 'cancelled' : existing.status,
          updated_at: nowIso,
          ...(existing.status === 'running'
            ? { finished_at: nowIso, error: 'Cancelled from AGY Buddy dashboard' }
            : {}),
        };
        upsertTaskRecord(updated, dataDir);
        sendJson(res, 200, { ok: true, task: updated });
        return;
      }

      if (method === 'POST' && pathname === '/api/tasks/clear-finished') {
        const remaining = clearFinishedTasks(dataDir);
        sendJson(res, 200, { ok: true, remaining });
        return;
      }

      if (method === 'POST' && pathname === '/api/prefs') {
        const body = await readJsonBody(req);
        const patch: {
          defaultModel?: string;
          modelNotes?: Record<string, string>;
          pinnedProjects?: PinnedProject[];
        } = {};

        if ('defaultModel' in body) {
          patch.defaultModel = typeof body.defaultModel === 'string' ? body.defaultModel : '';
        }
        if (body.modelNotes && typeof body.modelNotes === 'object' && !Array.isArray(body.modelNotes)) {
          const cleanNotes: Record<string, string> = {};
          for (const [k, v] of Object.entries(body.modelNotes as Record<string, unknown>)) {
            if (typeof v === 'string' && v.trim()) {
              cleanNotes[k] = v.trim();
            }
          }
          patch.modelNotes = cleanNotes;
        }
        if (Array.isArray(body.pinnedProjects)) {
          patch.pinnedProjects = body.pinnedProjects
            .filter(
              (p): p is PinnedProject =>
                Boolean(p && typeof p === 'object' && typeof (p as PinnedProject).path === 'string'),
            )
            .map((p) => ({
              path: p.path.trim(),
              ...(typeof p.label === 'string' && p.label.trim() ? { label: p.label.trim() } : {}),
              ...(p.defaultMode === 'readonly' || p.defaultMode === 'write'
                ? { defaultMode: p.defaultMode }
                : {}),
              pinnedAt: typeof p.pinnedAt === 'string' ? p.pinnedAt : new Date().toISOString(),
            }));
        }

        const prefs = savePrefs(patch, dataDir);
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
          body.defaultMode === 'readonly' || body.defaultMode === 'write'
            ? body.defaultMode
            : undefined;
        const prefs = loadPrefs(dataDir);
        const normTarget = normalizeFsPath(rawPath);
        const nextList = prefs.pinnedProjects.filter(
          (p) => normalizeFsPath(p.path) !== normTarget,
        );
        nextList.unshift({
          path: rawPath,
          ...(label ? { label } : {}),
          ...(defaultMode ? { defaultMode } : {}),
          pinnedAt: new Date().toISOString(),
        });
        const updatedPrefs = savePrefs({ pinnedProjects: nextList }, dataDir);
        sendJson(res, 200, {
          ok: true,
          exists: fs.existsSync(rawPath),
          prefs: {
            ...updatedPrefs,
            pinnedProjects: updatedPrefs.pinnedProjects.map((p) => ({
              ...p,
              exists: fs.existsSync(p.path),
            })),
          },
        });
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
        const prefs = loadPrefs(dataDir);
        const normTarget = normalizeFsPath(targetPath);
        const updatedPrefs = savePrefs(
          {
            pinnedProjects: prefs.pinnedProjects.filter(
              (p) => normalizeFsPath(p.path) !== normTarget,
            ),
          },
          dataDir,
        );
        sendJson(res, 200, {
          ok: true,
          prefs: {
            ...updatedPrefs,
            pinnedProjects: updatedPrefs.pinnedProjects.map((p) => ({
              ...p,
              exists: fs.existsSync(p.path),
            })),
          },
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/check-updates') {
        const manifest = readPluginManifest(pluginRoot);
        const [health, cliLatest, githubPlugin] = await Promise.all([
          getHealth(true, false),
          checkCliLatestVersion(),
          checkGithubPluginLatest(manifest.repositoryUrl),
        ]);

        const cliUpdateAvailable = compareSemver(health.version, cliLatest.latestVersion);
        const pluginUpdateAvailable = compareSemver(manifest.version, githubPlugin.latestVersion);

        sendJson(res, 200, {
          ok: true,
          checkedAt: new Date().toISOString(),
          cli: {
            packageName: '@tencent-ai/codebuddy-code',
            currentVersion: health.version ?? null,
            latestVersion: cliLatest.latestVersion ?? null,
            updateAvailable: cliUpdateAvailable,
            updateCommand: 'npm install -g @tencent-ai/codebuddy-code@latest',
            ...(cliLatest.error ? { error: cliLatest.error } : {}),
          },
          plugin: {
            currentVersion: manifest.version,
            updateAvailable: pluginUpdateAvailable,
            ...githubPlugin,
          },
        });
        return;
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { ok: false, error: message });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;
  const origin = `http://127.0.0.1:${actualPort}`;
  const runtimePath = path.join(dataDir, 'sidecar-runtime.json');

  try {
    writeJsonAtomic(
      runtimePath,
      {
        pid: process.pid,
        port: actualPort,
        origin,
        startedAt: new Date().toISOString(),
      },
      0o600,
    );
  } catch {
    // Non-fatal if runtime info cannot be written.
  }

  return {
    server,
    host: '127.0.0.1',
    port: actualPort,
    origin,
    token: hostEnvToken || generatedToken,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

export const createBuddySidecarServer = createWorkbuddySidecarServer;
