import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertArgsSafeForExecutable } from '../src/core/codebuddy-cli.js';
import { buildSafeChildEnv } from '../src/core/env-filter.js';
import { boundResultText } from '../src/core/result-spill.js';

test('buildSafeChildEnv preserves OS, proxy, and CodeBuddy auth vars while stripping host secrets', () => {
  const sampleEnv: NodeJS.ProcessEnv = {
    SystemRoot: 'C:\\Windows',
    COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
    USERPROFILE: 'C:\\DemoProfiles\\sample-user',
    APPDATA: 'C:\\DemoProfiles\\sample-user\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\DemoProfiles\\sample-user\\AppData\\Local',
    TEMP: 'C:\\Temp',
    TMP: 'C:\\Temp',
    PATH: '/usr/local/bin:/usr/bin',
    HOME: '/home/example',
    HTTP_PROXY: 'http://127.0.0.1:7890',
    HTTPS_PROXY: 'http://127.0.0.1:7890',
    ALL_PROXY: 'socks5://127.0.0.1:7891',
    NO_PROXY: 'localhost,127.0.0.1',
    CODEBUDDY_API_KEY: 'cb-auth-sample',
    WORKBUDDY_PROFILE: 'default',
    ANTIGRAVITY_SIDECAR_UI_TOKEN: 'host-secret-token',
    GOOGLE_API_KEY: 'google-secret',
    GEMINI_API_KEY: 'gemini-secret',
    AWS_SECRET_ACCESS_KEY: 'aws-secret',
    GITHUB_TOKEN: 'sample-ci-token-redacted',
  };

  const safe = buildSafeChildEnv(sampleEnv);

  assert.equal(safe.SystemRoot, 'C:\\Windows');
  assert.equal(safe.COMSPEC, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(safe.USERPROFILE, 'C:\\DemoProfiles\\sample-user');
  assert.equal(safe.APPDATA, 'C:\\DemoProfiles\\sample-user\\AppData\\Roaming');
  assert.equal(safe.LOCALAPPDATA, 'C:\\DemoProfiles\\sample-user\\AppData\\Local');
  assert.equal(safe.TEMP, 'C:\\Temp');
  assert.equal(safe.TMP, 'C:\\Temp');
  assert.equal(safe.HTTP_PROXY, 'http://127.0.0.1:7890');
  assert.equal(safe.HTTPS_PROXY, 'http://127.0.0.1:7890');
  assert.equal(safe.ALL_PROXY, 'socks5://127.0.0.1:7891');
  assert.equal(safe.NO_PROXY, 'localhost,127.0.0.1');
  assert.equal(safe.CODEBUDDY_API_KEY, 'cb-auth-sample');
  assert.equal(safe.WORKBUDDY_PROFILE, 'default');

  assert.equal(safe.ANTIGRAVITY_SIDECAR_UI_TOKEN, undefined);
  assert.equal(safe.GOOGLE_API_KEY, undefined);
  assert.equal(safe.GEMINI_API_KEY, undefined);
  assert.equal(safe.AWS_SECRET_ACCESS_KEY, undefined);
  assert.equal(safe.GITHUB_TOKEN, undefined);
});

test('boundResultText truncates oversized output and spills full text strictly to os.tmpdir()', () => {
  const longText = 'A'.repeat(2500);
  const res = boundResultText(longText, 'task_spill_test', { maxChars: 600 });

  assert.equal(res.truncated, true);
  assert.equal(res.fullLength, 2500);
  assert.ok(res.text.length < 1200);
  assert.ok(res.spillPath, 'Expected spillPath to be created');

  const resolvedSpill = path.resolve(res.spillPath!);
  const resolvedTmp = path.resolve(os.tmpdir());
  assert.ok(
    resolvedSpill.toLowerCase().startsWith(resolvedTmp.toLowerCase()),
    `Expected spillPath ${resolvedSpill} to reside inside os.tmpdir() ${resolvedTmp}`,
  );
  assert.equal(fs.readFileSync(resolvedSpill, 'utf8'), longText);
  fs.rmSync(resolvedSpill, { force: true });
});

test('assertArgsSafeForExecutable blocks cmd metacharacters on cmd-fallback', () => {
  assert.throws(() =>
    assertArgsSafeForExecutable(
      {
        command: 'cmd.exe',
        prefixArgs: ['/d', '/s', '/c', 'C:\\npm\\codebuddy.cmd'],
        displayPath: 'C:\\npm\\codebuddy.cmd',
        kind: 'cmd-fallback',
      },
      ['--append-system-prompt', 'hello & calc.exe'],
    ),
  );

  assert.doesNotThrow(() =>
    assertArgsSafeForExecutable(
      {
        command: process.execPath,
        prefixArgs: ['cli.js'],
        displayPath: 'cli.js',
        kind: 'npm-js',
      },
      ['--append-system-prompt', 'hello & world'],
    ),
  );
});
