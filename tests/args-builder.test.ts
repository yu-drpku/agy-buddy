import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCodebuddyArgs,
  HEADLESS_SYSTEM_APPEND,
  READONLY_DISALLOWED_TOOLS,
  READONLY_TOOLS,
  WRITE_DISALLOWED_TOOLS,
} from '../src/core/args-builder.js';

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx === -1 ? undefined : args[idx + 1];
}

test('buildCodebuddyArgs defaults to strict readonly mode without interactive or bypass flags', () => {
  const args = buildCodebuddyArgs();

  assert.equal(args[0], '-p');
  assert.equal(getFlagValue(args, '--output-format'), 'stream-json');
  assert.ok(args.includes('--verbose'));
  assert.equal(getFlagValue(args, '--tools'), READONLY_TOOLS.join(','));
  assert.equal(getFlagValue(args, '--allowedTools'), READONLY_TOOLS.join(','));
  assert.equal(getFlagValue(args, '--disallowedTools'), READONLY_DISALLOWED_TOOLS.join(','));
  assert.equal(getFlagValue(args, '--permission-mode'), 'dontAsk');

  assert.ok(!args.includes('-y'));
  assert.ok(!args.includes('bypassPermissions'));
  assert.equal(getFlagValue(args, '--append-system-prompt'), HEADLESS_SYSTEM_APPEND);
});

test('buildCodebuddyArgs configures write mode with bypassPermissions and blocked IM/interactive tools', () => {
  const args = buildCodebuddyArgs({ mode: 'write' });

  assert.equal(getFlagValue(args, '--permission-mode'), 'bypassPermissions');
  assert.ok(args.includes('-y'));
  assert.equal(getFlagValue(args, '--disallowedTools'), WRITE_DISALLOWED_TOOLS.join(','));
  assert.equal(getFlagValue(args, '--tools'), undefined);
  assert.equal(getFlagValue(args, '--allowedTools'), undefined);
});

test('buildCodebuddyArgs passes optional flags and keeps prompt out of argv', () => {
  const args = buildCodebuddyArgs({
    mode: 'readonly',
    sessionId: 'sess_abc123',
    model: 'hy4flash-free',
    fallbackModel: 'hy4flash',
    effort: 'medium',
    maxTurns: 8,
    addDirs: ['/workspace/repo-a', '/workspace/repo-b'],
    appendSystemPrompt: 'Only inspect src/',
    noSessionPersistence: true,
  });

  assert.equal(getFlagValue(args, '-r'), 'sess_abc123');
  assert.equal(getFlagValue(args, '--model'), 'hy4flash-free');
  assert.equal(getFlagValue(args, '--fallback-model'), 'hy4flash');
  assert.equal(getFlagValue(args, '--effort'), 'medium');
  assert.equal(getFlagValue(args, '--max-turns'), '8');
  assert.ok(args.includes('--no-session-persistence'));

  const addDirValues: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--add-dir' && args[i + 1]) {
      addDirValues.push(args[i + 1]);
    }
  }
  assert.deepEqual(addDirValues, ['/workspace/repo-a', '/workspace/repo-b']);

  const appendVal = getFlagValue(args, '--append-system-prompt');
  assert.ok(appendVal?.includes(HEADLESS_SYSTEM_APPEND));
  assert.ok(appendVal?.includes('Only inspect src/'));
  assert.ok(!args.includes('SECRET_PROMPT'));
});

test('buildCodebuddyArgs rejects flag-injection and control characters in identifiers', () => {
  assert.throws(() => buildCodebuddyArgs({ model: '--malicious-flag' }));
  assert.throws(() => buildCodebuddyArgs({ sessionId: '-evil' }));
  assert.throws(() => buildCodebuddyArgs({ addDirs: ['-bad-dir'] }));
  assert.throws(() => buildCodebuddyArgs({ appendSystemPrompt: 'line1\nline2' }));
});
