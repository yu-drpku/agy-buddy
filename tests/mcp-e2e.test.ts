import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const serverBundle = path.join(repoRoot, 'dist', 'server.mjs');

function getInheritedEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }
  return { ...env, ...extra };
}

function parseJsonText(result: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
  assert.ok(Array.isArray(result.content), 'Expected tool result content array');
  const first = result.content[0] as { type?: string; text?: string } | undefined;
  assert.equal(first?.type, 'text');
  assert.ok(typeof first?.text === 'string');
  return JSON.parse(first.text) as Record<string, unknown>;
}

async function pollUntilTerminal(
  client: Client,
  initial: Record<string, unknown>,
  maxWaitMs = 90_000,
): Promise<Record<string, unknown>> {
  let current = initial;
  const deadline = Date.now() + maxWaitMs;
  while (current.status === 'running' && Date.now() < deadline) {
    const res = await client.callTool({
      name: 'buddy_task_status',
      arguments: {
        task_id: current.task_id,
        wait_seconds: 15,
      },
    });
    current = parseJsonText(res);
  }
  return current;
}

test('agy-buddy MCP server E2E: tools, health check, model catalog, readonly round-trip, session resume, and PLUGIN_DATA persistence', { timeout: 120_000 }, async () => {
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-e2e-'));

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverBundle],
    cwd: repoRoot,
    env: getInheritedEnv({ PLUGIN_DATA: tempDataDir }),
  });

  const client = new Client(
    { name: 'agy-buddy-e2e-test', version: '0.4.0' },
    { capabilities: {} },
  );

  await client.connect(transport);

  try {
    // 1. Verify all 6 tools are registered
    const listed = await client.listTools();
    const toolNames = listed.tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      'buddy_cancel_task',
      'buddy_health_check',
      'buddy_list_tasks',
      'buddy_model_catalog',
      'buddy_start_task',
      'buddy_task_status',
    ]);

    // 2. Verify buddy_health_check detects installed CLI, login state, and hy4flash-free
    const healthRes = await client.callTool({
      name: 'buddy_health_check',
      arguments: { probe_auth: false },
    });
    assert.ok(!healthRes.isError, 'Expected buddy_health_check to succeed');
    const health = parseJsonText(healthRes);
    assert.equal(health.ready, true);
    assert.equal(health.installed, true);
    assert.equal(health.dashboardUri, 'sidecar://agy-buddy/dashboard/');
    assert.ok(typeof health.version === 'string' && health.version.length > 0);
    assert.ok(
      Array.isArray(health.availableModels) && health.availableModels.includes('hy4flash-free'),
      'Expected availableModels to include hy4flash-free',
    );

    // 3. Verify buddy_model_catalog returns dynamic models and usageStats
    const catalogRes = await client.callTool({
      name: 'buddy_model_catalog',
      arguments: { include_usage_stats: true },
    });
    assert.ok(!catalogRes.isError, 'Expected buddy_model_catalog to succeed');
    const catalog = parseJsonText(catalogRes);
    assert.equal(catalog.dashboardUri, 'sidecar://agy-buddy/dashboard/');
    assert.ok(Array.isArray(catalog.models));
    assert.ok((catalog.models as Array<{ id?: string }>).some((m) => m.id === 'hy4flash-free'));
    assert.ok(catalog.usageStats && typeof catalog.usageStats === 'object');

    // 4. Real readonly sub-agent round-trip + multi-turn session_id resume (0 credits via hy4flash-free)
    const start1 = await client.callTool({
      name: 'buddy_start_task',
      arguments: {
        prompt: 'Reply with ONLY the exact token ALPHA42 and nothing else.',
        cwd: repoRoot,
        mode: 'readonly',
        model: 'hy4flash-free',
        wait_seconds: 20,
      },
    });
    const task1 = await pollUntilTerminal(client, parseJsonText(start1));
    assert.equal(task1.status, 'completed', `Task 1 failed: ${JSON.stringify(task1)}`);
    assert.ok(
      typeof task1.result === 'string' && task1.result.includes('ALPHA42'),
      `Expected task 1 result to include ALPHA42, got: ${String(task1.result)}`,
    );
    assert.ok(typeof task1.session_id === 'string' && task1.session_id.length > 0);

    const start2 = await client.callTool({
      name: 'buddy_start_task',
      arguments: {
        prompt: 'What exact code word did you reply with in our previous turn? Reply with ONLY that word.',
        cwd: repoRoot,
        mode: 'readonly',
        model: 'hy4flash-free',
        session_id: task1.session_id,
        wait_seconds: 20,
      },
    });
    const task2 = await pollUntilTerminal(client, parseJsonText(start2));
    assert.equal(task2.status, 'completed', `Task 2 failed: ${JSON.stringify(task2)}`);
    assert.ok(
      typeof task2.result === 'string' && task2.result.includes('ALPHA42'),
      `Expected resumed session to recall ALPHA42, got: ${String(task2.result)}`,
    );

    // 5. Verify buddy_list_tasks and isolated PLUGIN_DATA/tasks.json persistence
    const listRes = await client.callTool({
      name: 'buddy_list_tasks',
      arguments: { status: 'completed', limit: 10 },
    });
    const listedTasks = parseJsonText(listRes);
    assert.ok(typeof listedTasks.count === 'number' && listedTasks.count >= 2);
    assert.ok(Array.isArray(listedTasks.tasks));
    const taskIds = (listedTasks.tasks as Array<{ task_id?: string }>).map((t) => t.task_id);
    assert.ok(taskIds.includes(task1.task_id as string));
    assert.ok(taskIds.includes(task2.task_id as string));

    const persistedPath = path.join(tempDataDir, 'tasks.json');
    assert.ok(fs.existsSync(persistedPath), 'Expected tasks.json to persist in PLUGIN_DATA');
    const persistedTasks = JSON.parse(fs.readFileSync(persistedPath, 'utf8')) as Array<{ task_id?: string }>;
    assert.ok(persistedTasks.some((t) => t.task_id === task1.task_id));
    assert.ok(persistedTasks.some((t) => t.task_id === task2.task_id));
  } finally {
    await client.close();
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
});
