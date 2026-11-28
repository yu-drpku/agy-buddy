import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const SCAN_DIRS = ['src', 'scripts', 'sidecars', 'skills', 'agents', 'rules', 'tests', 'dist'];
const SCAN_ROOT_FILES = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'package.json',
  'tsconfig.json',
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  'LICENSE',
];

function collectFiles(): string[] {
  const out: string[] = [];
  for (const name of SCAN_ROOT_FILES) {
    const full = path.join(repoRoot, name);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      out.push(full);
    }
  }
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(repoRoot, full).replace(/\\/g, '/');
        if (rel === 'tests/security-audit.test.ts') continue;
        out.push(full);
      }
    }
  };
  for (const dir of SCAN_DIRS) {
    walk(path.join(repoRoot, dir));
  }
  return out;
}

test('Repository and compiled bundles contain zero personal info, local paths, or credential leaks', () => {
  const userName = os.userInfo().username;
  const rules: Array<{ label: string; pattern: RegExp }> = [
    { label: 'hardcoded Windows Users path', pattern: /C:[\\/]Users[\\/]/i },
    { label: 'hardcoded Windows Program Files path', pattern: /C:[\\/]Program Files/i },
    { label: 'hardcoded local workspace path', pattern: /workbuddy[\\/]tools/i },
    { label: 'GitHub PAT leak', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
    { label: 'OpenAI/Anthropic style key leak', pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
    { label: 'AWS access key leak', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  ];

  if (userName && userName.length >= 2) {
    rules.push({
      label: 'local OS username',
      pattern: new RegExp(userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
    });
  }

  const findings: string[] = [];
  for (const file of collectFiles()) {
    const rel = path.relative(repoRoot, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    for (const rule of rules) {
      if (rule.pattern.test(content)) {
        findings.push(`${rel}: matched ${rule.label}`);
      }
    }
  }

  assert.deepEqual(findings, [], `Unexpected leaks found:\n${findings.join('\n')}`);
});

test('Repository sidecars/dashboard/sidecar.json keeps generic command "node"', () => {
  const sidecarJsonPath = path.join(repoRoot, 'sidecars', 'dashboard', 'sidecar.json');
  const parsed = JSON.parse(fs.readFileSync(sidecarJsonPath, 'utf8')) as { command?: string };
  assert.equal(parsed.command, 'node');
});
