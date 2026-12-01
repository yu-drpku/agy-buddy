import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateHookPayload } from '../src/antigravity/hook-guard.js';
import { loadTasks, upsertTaskRecord } from '../src/antigravity/shared-store.js';

test('SessionStart hook injects zero-token user_markdown pill with agy-buddy links', () => {
  const result = evaluateHookPayload({
    hookEventName: 'SessionStart',
  }) as {
    injectSteps?: Array<{
      systemMessage?: {
        systemMessage?: string;
        metadata?: { user_markdown?: string };
      };
    }>;
  };

  assert.ok(Array.isArray(result.injectSteps) && result.injectSteps.length === 1);
  const sysMsg = result.injectSteps[0].systemMessage;
  assert.equal(sysMsg?.systemMessage, '');
  assert.ok(sysMsg?.metadata?.user_markdown?.includes('sidecar://agy-buddy/dashboard/'));
  assert.ok(sysMsg?.metadata?.user_markdown?.includes('customization://agy-buddy'));
  assert.ok(sysMsg?.metadata?.user_markdown?.includes('/buddy-panel'));
});

test('PreToolUse hook enforces force_ask on mode=write and auto-allows readonly', () => {
  const writeDecision = evaluateHookPayload({
    hookEventName: 'PreToolUse',
    toolCall: {
      name: 'call_mcp_tool',
      args: {
        ServerName: 'agy-buddy_buddy',
        ToolName: 'buddy_start_task',
        Arguments: {
          prompt: 'Refactor module',
          cwd: '/workspace/demo-app',
          mode: 'write',
        },
      },
    },
  });
  assert.equal(writeDecision.decision, 'force_ask');
  assert.ok(String(writeDecision.reason).includes('mode=write'));

  const directWriteDecision = evaluateHookPayload({
    hookEventName: 'PreToolUse',
    toolCall: {
      name: 'mcp_agy-buddy_buddy_buddy_start_task',
      args: {
        prompt: 'Edit config',
        cwd: '/workspace/demo-app',
        mode: 'write',
      },
    },
  });
  assert.equal(directWriteDecision.decision, 'force_ask');

  const readonlyDecision = evaluateHookPayload({
    hookEventName: 'PreToolUse',
    toolCall: {
      name: 'call_mcp_tool',
      args: {
        ServerName: 'agy-buddy_buddy',
        ToolName: 'buddy_start_task',
        Arguments: {
          prompt: 'Inspect repo',
          cwd: '/workspace/demo-app',
          mode: 'readonly',
        },
      },
    },
  });
  assert.equal(readonlyDecision.decision, 'allow');

  const unrelatedDecision = evaluateHookPayload({
    hookEventName: 'PreToolUse',
    toolCall: {
      name: 'call_mcp_tool',
      args: {
        ServerName: 'other_server',
        ToolName: 'search',
        Arguments: { query: 'hello' },
      },
    },
  });
  assert.deepEqual(unrelatedDecision, {});

  const spoofedServerDecision = evaluateHookPayload({
    hookEventName: 'PreToolUse',
    toolCall: {
      name: 'call_mcp_tool',
      args: {
        ServerName: 'other_server',
        ToolName: 'buddy_start_task',
        Arguments: { prompt: 'hello', cwd: '/workspace/a', mode: 'write' },
      },
    },
  });
  assert.deepEqual(spoofedServerDecision, {});

  const malformedDecision = evaluateHookPayload({
    hookEventName: 'PreToolUse',
    toolCall: {
      name: 'call_mcp_tool',
      args: {
        ServerName: 'agy-buddy_buddy',
        ToolName: 'buddy_start_task',
        Arguments: '{broken-json',
      },
    },
  });
  assert.equal(malformedDecision.decision, 'force_ask');

  const uppercaseModeDecision = evaluateHookPayload({
    hookEventName: 'PreToolUse',
    toolCall: {
      name: 'call_mcp_tool',
      args: {
        ServerName: 'agy-buddy_buddy',
        ToolName: 'buddy_start_task',
        Arguments: {
          prompt: 'Edit',
          cwd: '/workspace/demo-app',
          mode: 'WRITE',
          add_dirs: ['/workspace/extra-dir'],
        },
      },
    },
  });
  assert.equal(uppercaseModeDecision.decision, 'force_ask');
  assert.ok(String(uppercaseModeDecision.reason).includes('/workspace/extra-dir'));
});

test('Stop hook blocks premature termination while alive tasks run, avoids loops, and reconciles dead PIDs', () => {
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-hook-'));
  try {
    upsertTaskRecord(
      {
        task_id: 'buddy_alive_task',
        status: 'running',
        mode: 'readonly',
        cwd: tempDataDir,
        prompt_preview: 'Running check',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        elapsed_ms: 1000,
        pid: process.pid,
        recent_activities: [],
      },
      tempDataDir,
    );

    const stopBlocked = evaluateHookPayload(
      {
        hookEventName: 'Stop',
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
      },
      tempDataDir,
    );
    assert.equal(stopBlocked.decision, 'continue');
    assert.ok(String(stopBlocked.reason).includes('buddy_alive_task'));

    const loopGuard = evaluateHookPayload(
      {
        hookEventName: 'Stop',
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: true,
      },
      tempDataDir,
    );
    assert.deepEqual(loopGuard, {});

    upsertTaskRecord(
      {
        task_id: 'buddy_alive_task',
        status: 'running',
        mode: 'readonly',
        cwd: tempDataDir,
        prompt_preview: 'Dead check',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        elapsed_ms: 2000,
        pid: 999_999_991,
        recent_activities: [],
      },
      tempDataDir,
    );

    const stopAfterReconcile = evaluateHookPayload(
      {
        hookEventName: 'Stop',
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
      },
      tempDataDir,
    );
    assert.deepEqual(stopAfterReconcile, {});

    const persisted = loadTasks(tempDataDir);
    assert.equal(persisted[0].status, 'interrupted');
  } finally {
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
});
