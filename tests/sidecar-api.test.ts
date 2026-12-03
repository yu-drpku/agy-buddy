import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadTasks, upsertTaskRecord } from '../src/antigravity/shared-store.js';
import { createBuddySidecarServer } from '../src/antigravity/sidecar-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

test('Sidecar dashboard HTTP server serves hardened HTML, enforces token CSRF auth, manages prefs/projects, and clears finished tasks', async () => {
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-sidecar-'));

  upsertTaskRecord(
    {
      task_id: 'buddy_done_1',
      status: 'completed',
      mode: 'readonly',
      cwd: repoRoot,
      model: 'hy4flash-free',
      prompt_preview: 'Done task',
      created_at: new Date(Date.now() - 5000).toISOString(),
      updated_at: new Date().toISOString(),
      elapsed_ms: 1200,
      credits: 0,
      usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 40 },
      recent_activities: [],
      result: 'OK',
    },
    tempDataDir,
  );
  upsertTaskRecord(
    {
      task_id: 'buddy_run_1',
      status: 'running',
      mode: 'readonly',
      cwd: repoRoot,
      model: 'hy4flash-free',
      prompt_preview: 'Active task',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      elapsed_ms: 500,
      pid: process.pid,
      recent_activities: [],
    },
    tempDataDir,
  );

  const instance = await createBuddySidecarServer({
    port: 0,
    dataDir: tempDataDir,
    pluginRoot: repoRoot,
    sideToken: 'test-sidecar-token-1234',
  });

  try {
    // 1. Console HTML + injected boot payload + preload script + nonce CSP
    const htmlRes = await fetch(`${instance.origin}/?conversationId=conv-1`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(htmlRes.headers.get('content-security-policy')?.includes("'nonce-"));
    const htmlText = await htmlRes.text();
    assert.ok(htmlText.includes('window.__SIDECAR_BOOT__='));
    assert.ok(!htmlText.includes('/preload.js?token='));
    assert.ok(htmlText.includes('src="/preload.js"'));
    assert.ok(htmlText.includes('brand-mark'));
    assert.ok(htmlText.includes('cache-meter-fill'));

    const preloadRes = await fetch(`${instance.origin}/preload.js`);
    assert.equal(preloadRes.status, 200);
    assert.equal(preloadRes.headers.get('x-content-type-options'), 'nosniff');
    const preloadText = await preloadRes.text();
    assert.ok(preloadText.includes('window.sidecar'));
    assert.ok(preloadText.includes('agy-buddy-theme'));

    // 2. Overview & healthz enforce cross-site / Origin / X-Sidecar-Token protections
    const crossSiteHealth = await fetch(`${instance.origin}/api/healthz`, {
      headers: { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://evil.example' },
    });
    assert.equal(crossSiteHealth.status, 403);

    const crossSiteOverview = await fetch(`${instance.origin}/api/overview`, {
      headers: { 'Sec-Fetch-Site': 'cross-site', 'X-Sidecar-Token': instance.token },
    });
    assert.equal(crossSiteOverview.status, 403);

    const crossSitePrefs = await fetch(`${instance.origin}/api/prefs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
        'X-Sidecar-Token': instance.token,
      },
      body: JSON.stringify({ defaultModel: 'hy4flash-free' }),
    });
    assert.equal(crossSitePrefs.status, 403);

    const unauthOverview = await fetch(`${instance.origin}/api/overview`);
    assert.equal(unauthOverview.status, 403);

    const ovRes = await fetch(`${instance.origin}/api/overview`, {
      headers: { 'X-Sidecar-Token': instance.token },
    });
    assert.equal(ovRes.status, 200);
    const ov = (await ovRes.json()) as {
      pluginVersion: string;
      dashboardUri: string;
      customizationUri: string;
      catalog: { models: unknown[] };
      tasks: Array<{ task_id: string }>;
      stats: { totalTasks: number; runningTasks: number; totalCacheReadTokens: number };
    };
    assert.equal(ov.pluginVersion, '0.4.3');
    assert.equal(ov.dashboardUri, 'sidecar://agy-buddy/dashboard/');
    assert.equal(ov.customizationUri, 'customization://agy-buddy');
    assert.ok(Array.isArray(ov.catalog.models));
    assert.equal(ov.stats.totalTasks, 2);
    assert.equal(ov.stats.runningTasks, 1);
    assert.equal(ov.stats.totalCacheReadTokens, 40);

    // 3. Token enforcement on mutating endpoints
    const unauthRes = await fetch(`${instance.origin}/api/prefs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultModel: 'hy4flash-free' }),
    });
    assert.equal(unauthRes.status, 403);

    // 4. Valid prefs update + pin project
    const prefsRes = await fetch(`${instance.origin}/api/prefs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidecar-Token': instance.token,
      },
      body: JSON.stringify({
        defaultModel: 'hy4flash-free',
        modelNotes: { 'hy4flash-free': '零积分测试首选' },
      }),
    });
    assert.equal(prefsRes.status, 200);
    const prefsBody = (await prefsRes.json()) as {
      ok: boolean;
      prefs: { defaultModel?: string; modelNotes: Record<string, string> };
    };
    assert.equal(prefsBody.ok, true);
    assert.equal(prefsBody.prefs.defaultModel, 'hy4flash-free');
    assert.equal(prefsBody.prefs.modelNotes['hy4flash-free'], '零积分测试首选');

    const pinRes = await fetch(`${instance.origin}/api/projects/pin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidecar-Token': instance.token,
      },
      body: JSON.stringify({ path: repoRoot, label: 'Repo Root', defaultMode: 'readonly' }),
    });
    assert.equal(pinRes.status, 200);
    const pinBody = (await pinRes.json()) as {
      exists: boolean;
      prefs: { pinnedProjects: Array<{ path: string; label?: string }> };
    };
    assert.equal(pinBody.exists, true);
    assert.equal(pinBody.prefs.pinnedProjects.length, 1);

    // 5. Clear finished tasks keeps running task
    const clearRes = await fetch(`${instance.origin}/api/tasks/clear-finished`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidecar-Token': instance.token,
      },
      body: '{}',
    });
    assert.equal(clearRes.status, 200);
    const remaining = loadTasks(tempDataDir);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].task_id, 'buddy_run_1');
  } finally {
    await instance.close();
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
});
