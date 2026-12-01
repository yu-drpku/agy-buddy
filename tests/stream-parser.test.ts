import assert from 'node:assert/strict';
import test from 'node:test';
import { CodebuddyStreamParser } from '../src/core/stream-parser.js';

test('CodebuddyStreamParser parses split NDJSON chunks, tool activities, usage, credits, and final result', () => {
  const parser = new CodebuddyStreamParser();

  const lines = [
    'non-json banner line',
    JSON.stringify({
      type: 'system',
      subtype: 'init',
      session_id: '01a21b7e-c9d2-70b3-b92d-62766e617d07',
      model: 'hy4flash-free',
      permissionMode: 'dontAsk',
    }),
    JSON.stringify({
      type: 'assistant',
      session_id: '01a21b7e-c9d2-70b3-b92d-62766e617d07',
      __timestamp: '2026-11-27T05:33:46.000Z',
      message: {
        model: 'hy4-flash-free',
        content: [
          { type: 'thinking', thinking: 'Inspecting package.json' },
          { type: 'tool_use', name: 'Read', input: { file_path: '/workspace/demo-app/package.json' } },
        ],
      },
    }),
    JSON.stringify({
      type: 'system',
      subtype: 'usage_update',
      session_id: '01a21b7e-c9d2-70b3-b92d-62766e617d07',
      _meta: {
        'codebuddy.ai/contextUsed': 10366,
        'codebuddy.ai/turnUsage': {
          total: {
            usage: { input_tokens: 10366, output_tokens: 37 },
            credits: 0,
            creditStatus: 'known',
          },
        },
      },
    }),
    JSON.stringify({
      type: 'assistant',
      session_id: '01a21b7e-c9d2-70b3-b92d-62766e617d07',
      message: {
        content: [{ type: 'text', text: 'PONG' }],
      },
    }),
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'PONG',
      session_id: '01a21b7e-c9d2-70b3-b92d-62766e617d07',
      duration_ms: 2920,
      num_turns: 3,
      total_cost_usd: 0,
      permission_denials: [],
    }),
  ];

  const payload = lines.join('\n');
  const midpoint = Math.floor(payload.length / 2);
  parser.feed(payload.slice(0, midpoint));
  parser.feed(payload.slice(midpoint));
  parser.flush();

  const snap = parser.getSnapshot();
  assert.equal(snap.sessionId, '01a21b7e-c9d2-70b3-b92d-62766e617d07');
  assert.equal(snap.model, 'hy4flash-free');
  assert.equal(snap.permissionMode, 'dontAsk');
  assert.equal(snap.latestAssistantText, 'PONG');
  assert.equal(snap.credits, 0);
  assert.equal(snap.creditStatus, 'known');
  assert.equal(snap.contextUsed, 10366);
  assert.deepEqual(snap.usage, { input_tokens: 10366, output_tokens: 37 });
  assert.equal(snap.recentActivities.length, 1);
  assert.equal(snap.recentActivities[0].tool, 'Read');
  assert.ok(snap.recentActivities[0].summary.includes('package.json'));
  assert.equal(snap.nonJsonStdout, 'non-json banner line');
  assert.equal(snap.finalResult?.isError, false);
  assert.equal(snap.finalResult?.resultText, 'PONG');
  assert.equal(snap.finalResult?.numTurns, 3);
});
